/**
 * ReviewerAgent — performs a single-pass deterministic pipeline review of a generated quiz pack.
 *
 * Pipeline (5 steps):
 *   Step 1: STRUCTURAL CHECK  — count validation + missing theme generation (no loop)
 *   Step 2: DETERMINISTIC FIX — dedup removal, choices validation, difficulty reorder, spoiler check
 *   Step 3: QUALITY REPORT    — LLM quality check + semantic dedup (read-only, no auto-corrections)
 *   Step 4: FACT CHECK        — external source verification (read-only)
 *   Step 5: REPORT            — aggregate and return
 *
 * Key principle: NO LLM rewrites of questions during review.
 * Issues are reported; user fixes manually or via AI Copilot.
 */

import {
  GeneratedPack, DraftRound, DraftTheme, DraftQuestion,
  GeneratorConfig, ProgressLogger,
  ReviewIssue, ReviewReport,
} from './types';
import { validatePack } from './PackValidation';
import { createProvider } from './providers';
import type { ILlmProvider } from './providers';
import { extractFirstJSON, extractFirstArrayJSON } from './providers/BaseProvider';
import {
  buildRoundDeduplicationPrompt,
  buildThemeQuestionsQualityPrompt,
  buildThemeDifficultyRankPrompt,
  buildThemeSpoilerCheckPrompt,
  buildVideoRelevancePrompt,
  buildMissingThemeGenerationPrompt,
  buildMissingQuestionsPrompt,
  buildIssueFixPrompt
} from './ReviewerPromptBuilder';

// Import MediaService type-only for post-media check signature
import type { MediaService } from './MediaService';
import { DuplicateDetector } from './DuplicateDetector';
import { FactVerifier } from './FactVerifier';
import { ResultCache } from './tools/ResultCache';
import type { GenerationPlan, ThemeTask, PlanReviewResult, ThemeReviewResult } from './PlanTypes';
import { AgentOrchestrator } from './AgentOrchestrator';
import { ToolRegistry } from './tools/ToolRegistry';
import { WikipediaTool } from './tools/WikipediaTool';
import { MediaWikiTool } from './tools/MediaWikiTool';
import { WebSearchTool } from './tools/WebSearchTool';
import { UrlReaderTool } from './tools/UrlReaderTool';
import { PerplexityTool } from './tools/PerplexityTool';

export class ReviewerAgent {
  private readonly cache = new ResultCache();

  private buildRegistry(config: GeneratorConfig): ToolRegistry {
    const registry = new ToolRegistry();
    if (config.useWikipedia) {
      registry.register(new WikipediaTool(this.cache));
      registry.register(new MediaWikiTool(this.cache));
    }
    if (config.usePerplexity && PerplexityTool.isAvailable(config)) {
      registry.register(new PerplexityTool(config, this.cache));
    }
    if (config.useSearch) {
      registry.register(new WebSearchTool(config.searchApiKey || '', this.cache, config.jinaApiKey || ''));
    }
    if (config.useUrlReader !== false && (config.useSearch || config.useUrlReader)) {
      registry.register(new UrlReaderTool(this.cache, config.jinaApiKey || ''));
    }
    return registry;
  }

  private getTools(config: GeneratorConfig): string[] {
    const tools: string[] = [];
    if (config.useWikipedia) {
      tools.push('wikipedia_search', 'fandom_search');
    }
    if (config.usePerplexity && PerplexityTool.isAvailable(config)) {
      tools.push('perplexity_search');
    }
    if (config.useSearch) {
      tools.push('web_search');
    }
    if (config.useUrlReader !== false && (config.useSearch || config.useUrlReader)) {
      tools.push('read_url');
    }
    return tools;
  }

  private async executeAgentWithTools(
    system: string,
    user: string,
    config: GeneratorConfig,
    provider: ILlmProvider,
    log: ProgressLogger
  ): Promise<string> {
    const isRu = config.language === 'ru';
    if (config.useSearch || config.useWikipedia) {
      const registry = this.buildRegistry(config);
      const orchestrator = new AgentOrchestrator(registry);
      const allowedTools = this.getTools(config);

      log('🤖', isRu
        ? `Ищем дополнительные факты с инструментами [${allowedTools.join(', ')}]...`
        : `Searching for additional facts using tools [${allowedTools.join(', ')}]...`);

      try {
        const result = await orchestrator.run(provider, config, {
          systemPrompt: system,
          userPrompt: user,
          allowedTools,
          maxSteps: 4,
        }, log);
        return result.content;
      } catch (e: any) {
        log('⚠️', isRu ? `Поиск не удался: ${e.message}, используем прямую генерацию...` : `Search failed: ${e.message}, falling back to direct generation...`);
      }
    }
    
    return await provider.generateRaw(config, system, user, 'json');
  }

  // ---------------------------------------------------------------------------
  // Plan-and-Execute: Guard Review (plan-level validation)
  // ---------------------------------------------------------------------------

  /**
   * Quick high-level review of the plan before generation begins.
   * Checks: themes don't overlap, concepts are meaningful, coverage is sufficient.
   */
  async guardReviewPlan(
    plan: GenerationPlan,
    config: GeneratorConfig,
    log: ProgressLogger,
  ): Promise<PlanReviewResult> {
    const isRu = config.language === 'ru';
    const provider = createProvider(config);

    log('🛡️', isRu
      ? 'Guard review: проверяю план на пересечения и осмысленность...'
      : 'Guard review: checking plan for overlaps and coherence...');

    const planSummary = plan.rounds.map(r =>
      `Round "${r.roundName}" (concept: ${r.concept}):\n${r.themes.map(t =>
        `  - "${t.themeName}": ${t.concept}`
      ).join('\n')}`
    ).join('\n\n');

    const system = [
      `You are a quiz pack quality reviewer.`,
      `Analyze the following quiz pack plan and check for:`,
      `1. Theme overlap — do any themes cover the same content?`,
      `2. Concept coherence — are all themes in a round related to the round concept?`,
      `3. Theme narrowness — is each theme specific enough for ${config.questionsCount} unique questions?`,
      `4. Coverage — does the plan cover the topic "${plan.topic}" well?`,
      ``,
      `Return ONLY valid JSON:`,
      `{ "approved": true/false, "feedback": "explanation of issues (empty if approved)" }`,
    ].join('\n');

    const user = `Pack plan:\n${planSummary}\n\nReview this plan.`;

    try {
      const raw = await provider.generateRaw(config, system, user, 'json');
      const json = extractFirstJSON(raw);
      if (!json) {
        log('⚠️', isRu ? 'Guard review: не удалось распарсить ответ LLM' : 'Guard review: failed to parse LLM response');
        return { approved: true, feedback: '' };
      }

      const parsed = JSON.parse(json);
      if (parsed.approved) {
        log('✅', isRu ? 'Guard review: план одобрен' : 'Guard review: plan approved');
      } else {
        log('⚠️', isRu
          ? `Guard review: нужна корректировка — ${parsed.feedback}`
          : `Guard review: needs revision — ${parsed.feedback}`);
      }

      return { approved: !!parsed.approved, feedback: parsed.feedback || '' };
    } catch (e: any) {
      log('⚠️', isRu
        ? `Guard review ошибка: ${e.message}. Пропускаю.`
        : `Guard review error: ${e.message}. Skipping.`);
      return { approved: true, feedback: '' };
    }
  }

  // ---------------------------------------------------------------------------
  // Plan-and-Execute: Iterative per-theme review
  // ---------------------------------------------------------------------------

  /**
   * Reviews a single theme iteratively until convergence (no high issues) or limit.
   * Cycle: check → fix → re-check → ... → lock.
   */
  async reviewThemeUntilLocked(
    task: ThemeTask,
    plan: GenerationPlan,
    config: GeneratorConfig,
    log: ProgressLogger,
  ): Promise<ThemeReviewResult> {
    const isRu = config.language === 'ru';
    const maxIterations = config.maxReviewIterations ?? 3;
    const provider = createProvider(config);

    if (!task.questions || task.questions.length === 0) {
      return { approved: false, iterations: 0, issues: [], questions: [] };
    }

    // Build a temporary mini-pack for DuplicateDetector compatibility
    const buildMiniPack = (): import('./types').GeneratedPack => ({
      packageName: plan.packName,
      rounds: [{
        roundName: `Round ${task.roundIndex + 1}`,
        themes: [{ themeName: task.themeName, questions: task.questions! }],
      }],
    });

    let lastIssues: ReviewIssue[] = [];

    for (let iteration = 1; iteration <= maxIterations; iteration++) {
      log('🔍', isRu
        ? `Ревью темы «${task.themeName}» — итерация ${iteration}/${maxIterations}...`
        : `Review theme "${task.themeName}" — iteration ${iteration}/${maxIterations}...`);

      const issues: ReviewIssue[] = [];
      const miniPack = buildMiniPack();

      // ── Step A: Deterministic checks ──────────────────────────────────

      // Dedup within theme
      const dedupIssues = DuplicateDetector.autoRemoveDuplicates(miniPack, log, isRu);
      task.questions = miniPack.rounds[0].themes[0].questions;
      issues.push(...dedupIssues);

      // Cross-pack dedup: check against usedAnswers from other themes
      for (let qi = 0; qi < task.questions.length; qi++) {
        const rawAnswer = task.questions[qi].answer;
        const answerKey = DuplicateDetector.normalize(rawAnswer);
        
        let foundMatch = false;
        for (const usedRaw of Array.from(plan.usedAnswers)) {
          // Note: plan.usedAnswers now contains NORMALIZED answers because of our refreshUsedAnswers fix, 
          // but wait, plan.usedAnswers should contain original raw answers or normalized?
          // If refreshUsedAnswers does `plan.usedAnswers.add(DuplicateDetector.normalize(q.answer))`,
          // then plan.usedAnswers contains NORMALIZED answers.
          const usedKey = usedRaw; // It's already normalized
          
          if (answerKey === usedKey) {
            issues.push({
              layer: 2, severity: 'high',
              roundIndex: task.roundIndex, themeIndex: task.themeIndex, questionIndex: qi,
              description: isRu
                ? `Точный дубликат: ответ «${rawAnswer}» уже используется в другой теме (нормализованное совпадение)`
                : `Exact duplicate: answer "${rawAnswer}" already used in another theme (normalized match)`,
              autoFixed: false,
            });
            foundMatch = true;
            break;
          } else if (answerKey.length >= 4 && usedKey.length >= 4 && (answerKey.includes(usedKey) || usedKey.includes(answerKey))) {
            issues.push({
              layer: 2, severity: 'high',
              roundIndex: task.roundIndex, themeIndex: task.themeIndex, questionIndex: qi,
              description: isRu
                ? `Возможный дубликат: ответ «${rawAnswer}» пересекается с уже использованным ответом «${usedRaw}» (подстрока). Если это одно и то же, исправьте этот вопрос.`
                : `Possible duplicate: answer "${rawAnswer}" overlaps with used answer "${usedRaw}" (substring). If they refer to the same entity, fix this question.`,
              autoFixed: false,
            });
            foundMatch = true;
            break;
          }
        }
      }

      // Validate choices
      const choicesIssues = DuplicateDetector.validateChoices(miniPack, log, isRu);
      task.questions = miniPack.rounds[0].themes[0].questions;
      issues.push(...choicesIssues);

      // Generate missing questions if duplicates were removed
      const targetQCount = config.questionsCount || 5;
      if (task.questions.length < targetQCount) {
        const missingCount = targetQCount - task.questions.length;
        log('🔧', isRu
          ? `«${task.themeName}»: не хватает ${missingCount} вопросов (удалены дубли). Догенерирую...`
          : `"${task.themeName}": missing ${missingCount} questions (duplicates removed). Generating...`);

        try {
          const { system, user } = buildMissingQuestionsPrompt(
            plan.packName, task.themeName, task.questions, Array.from(plan.usedAnswers),
            missingCount, config.language, plan.researchFacts
          );
          const raw = await this.executeAgentWithTools(system, user, config, provider, log);
          const json = extractFirstArrayJSON(raw);
          if (json) {
            const parsed = JSON.parse(json);
            if (Array.isArray(parsed)) {
              const newQs = parsed.slice(0, missingCount).map((q: any) => ({
                id: `q-pe-miss-${Math.random().toString(36).substr(2, 9)}`,
                score: q.score ?? 0,
                type: q.type ?? 'text',
                question: q.question ?? '',
                answer: q.answer ?? '',
                specialType: 'none' as const,
                choices: q.choices,
                mediaUrl: q.mediaUrl,
                answerMediaUrl: q.answerMediaUrl,
              }));
              task.questions.push(...newQs);
              log('✅', isRu ? `Добавлено ${newQs.length} новых вопросов` : `Added ${newQs.length} new questions`);
            }
          }
        } catch (e) {
          console.warn('ReviewerAgent: failed to generate missing questions', e);
        }
      }

      // Normalize scores
      const step = task.questions.length > 0 ? Math.floor(500 / task.questions.length) : 100;
      task.questions.forEach((q, idx) => { q.score = (idx + 1) * (step || 100); });

      // ── Step B: LLM quality check ─────────────────────────────────────

      try {
        const theme = { themeName: task.themeName, questions: task.questions };
        const { system, user } = buildThemeQuestionsQualityPrompt(theme, 0, config.language, plan.researchFacts);
        const raw = await provider.generateRaw(config, system, user, 'json');
        const json = extractFirstArrayJSON(raw);
        if (json) {
          const parsed = JSON.parse(json);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (item.questionIndex === undefined) continue;
              issues.push({
                layer: 6, severity: 'high',
                roundIndex: task.roundIndex, themeIndex: task.themeIndex,
                questionIndex: item.questionIndex,
                description: item.problem,
                autoFixed: false,
              });
            }
          }
        }
      } catch (e) {
        console.warn('ReviewerAgent: quality check failed in iterative review', e);
      }

      // ── Step C: Difficulty ranking (on first iteration only) ──────────

      if (iteration === 1) {
        try {
          const theme = { themeName: task.themeName, questions: task.questions };
          const questionIdsBeforeSort = task.questions!.map(q => q.id);
          const { system, user } = buildThemeDifficultyRankPrompt(theme, 0, config.language);
          const raw = await provider.generateRaw(config, system, user, 'json');
          const json = extractFirstArrayJSON(raw);
          if (json) {
            const rankOrder: number[] = JSON.parse(json);
            if (
              Array.isArray(rankOrder) &&
              rankOrder.length === task.questions!.length &&
              new Set(rankOrder).size === rankOrder.length &&
              rankOrder.every(i => typeof i === 'number' && i >= 0 && i < task.questions!.length)
            ) {
              const sorted = rankOrder.map(i => task.questions![i]);
              const scores = task.questions!.map(q => q.score).sort((a, b) => a - b);
              sorted.forEach((q, idx) => { q.score = scores[idx]; });
              task.questions = sorted;
              const newIndexById = new Map(task.questions.map((q, idx) => [q.id, idx]));
              // Quality/dedup issues were collected before this reorder. Remap
              // their indices so auto-fix still targets the intended question.
              for (const issue of issues) {
                if (issue.questionIndex === undefined) continue;
                const questionId = questionIdsBeforeSort[issue.questionIndex];
                const newIndex = questionId ? newIndexById.get(questionId) : undefined;
                if (newIndex !== undefined) issue.questionIndex = newIndex;
              }
              log('⚖️', isRu
                ? `«${task.themeName}»: вопросы упорядочены по сложности`
                : `"${task.themeName}": questions reordered by difficulty`);
            }
          }
        } catch (e) {
          console.warn('ReviewerAgent: difficulty ranking failed', e);
        }
      }

      // ── Step D: Spoiler check ─────────────────────────────────────────

      const hasMedia = task.questions.some(q => q.mediaUrl || q.answerMediaUrl);
      if (hasMedia) {
        try {
          const theme = { themeName: task.themeName, questions: task.questions };
          const { system, user } = buildThemeSpoilerCheckPrompt(theme, 0, config.language);
          const raw = await provider.generateRaw(config, system, user, 'json');
          const json = extractFirstArrayJSON(raw);
          if (json) {
            const corrections = JSON.parse(json);
            for (const fix of corrections) {
              const q = task.questions[fix.questionIndex];
              if (!q) continue;
              (q as any)[fix.field] = fix.suggestedFix;
              log('🔧', isRu
                ? `«${task.themeName}» Q${fix.questionIndex + 1}: ${fix.description}`
                : `"${task.themeName}" Q${fix.questionIndex + 1}: ${fix.description}`);
              issues.push({
                layer: 3, severity: 'low',
                roundIndex: task.roundIndex, themeIndex: task.themeIndex,
                questionIndex: fix.questionIndex,
                description: fix.description,
                autoFixed: true,
              });
            }
          }
        } catch (e) {
          console.warn('ReviewerAgent: spoiler check failed', e);
        }
      }

      // ── Step E: Convergence check ─────────────────────────────────────

      const highIssues = issues.filter(i => i.severity === 'high' && !i.autoFixed);

      if (highIssues.length === 0) {
        log('✅', isRu
          ? `Тема «${task.themeName}» — LOCKED (ОК после ${iteration} итераций)`
          : `Theme "${task.themeName}" — LOCKED (OK after ${iteration} iterations)`);
        task.status = 'locked';
        task.reviewIterations = iteration;
        task.lastReviewIssues = issues;
        return { approved: true, iterations: iteration, issues, questions: task.questions };
      }

      // ── Step F: Auto-fix high issues ──────────────────────────────────

      log('⚠️', isRu
        ? `Найдено ${highIssues.length} проблем, исправляю...`
        : `Found ${highIssues.length} issues, fixing...`);

      const fixedQuestionIndices = new Set<number>();

      for (const issue of highIssues) {
        if (issue.questionIndex === undefined) continue;
        if (fixedQuestionIndices.has(issue.questionIndex)) {
          issue.autoFixed = true; // Implicitly fixed because the entire question was rewritten
          continue;
        }

        const question = task.questions[issue.questionIndex];
        if (!question) continue;

        log('🔧', isRu
          ? `Исправляю: Q${issue.questionIndex + 1} — ${issue.description.substring(0, 60)}...`
          : `Fixing: Q${issue.questionIndex + 1} — ${issue.description.substring(0, 60)}...`);

        const { system, user } = buildIssueFixPrompt(question, issue.description, config.language, plan.usedAnswers, plan.researchFacts);
        try {
          const raw = await this.executeAgentWithTools(system, user, config, provider, log);
          const jsonStr = extractFirstJSON(raw);
          if (jsonStr) {
            const parsed = JSON.parse(jsonStr);
            if (parsed.question) question.question = parsed.question;
            if (parsed.answer) question.answer = parsed.answer;
            if (parsed.choices) question.choices = parsed.choices;
            if (parsed.mediaUrl) question.mediaUrl = parsed.mediaUrl;
            if (parsed.answerMediaUrl) question.answerMediaUrl = parsed.answerMediaUrl;
            issue.autoFixed = true;
            fixedQuestionIndices.add(issue.questionIndex);
          }
        } catch (e) {
          console.warn('ReviewerAgent: auto-fix failed', e);
        }
      }

      lastIssues = issues;
    }

    // Iteration limit reached
    const remainingHigh = lastIssues.filter(i => i.severity === 'high' && !i.autoFixed);
    log('⚠️', isRu
      ? `Тема «${task.themeName}» — LOCKED (лимит ${maxIterations} итераций, ${remainingHigh.length} проблем осталось)`
      : `Theme "${task.themeName}" — LOCKED (limit ${maxIterations} iterations, ${remainingHigh.length} issues remaining)`);

    task.status = 'locked';
    task.reviewIterations = maxIterations;
    task.lastReviewIssues = lastIssues;

    return {
      approved: remainingHigh.length === 0,
      iterations: maxIterations,
      issues: lastIssues,
      questions: task.questions!,
    };
  }

  // ---------------------------------------------------------------------------
  // Main entry point — single-pass pipeline
  // ---------------------------------------------------------------------------

  /**
   * Runs a single-pass deterministic pipeline review of the generated pack.
   * Mutates the pack in-place (removes duplicates, fixes choices/scores, reorders questions).
   * Returns a ReviewReport for display in the UI.
   */
  async reviewPack(
    pack: GeneratedPack,
    config: GeneratorConfig,
    mainTopic: string,
    log: ProgressLogger,
    researchFacts = ''
  ): Promise<ReviewReport> {
    const isRu = config.language === 'ru';
    const provider = createProvider(config);
    const allIssues: ReviewIssue[] = [];

    // Shared cache & fact verifier for the entire review session
    const cache = new ResultCache();
    const verifier = new FactVerifier(cache, config.searchApiKey, config.jinaApiKey);

    log('🔍', isRu ? 'Reviewer Agent запущен — однопроходный pipeline...' : 'Reviewer Agent started — single-pass pipeline...');

    // ─────────────────────────────────────────────────────────────────────────
    // STEP 1: DETERMINISTIC DEDUPLICATION
    // ─────────────────────────────────────────────────────────────────────────
    log('🧹', isRu ? 'Шаг 1/5: Детерминированное удаление дубликатов...' : 'Step 1/5: Deterministic duplicate removal...');
    const dedupIssues = DuplicateDetector.autoRemoveDuplicates(pack, log, isRu);
    allIssues.push(...dedupIssues);

    // ─────────────────────────────────────────────────────────────────────────
    // STEP 2: STRUCTURAL CHECK & GAP FILLING (deterministic + LLM for missing content)
    // ─────────────────────────────────────────────────────────────────────────
    log('🛡️', isRu ? 'Шаг 2/5: Проверка структуры и заполнение пропусков...' : 'Step 2/5: Structure check & gap filling...');
    const structuralIssues = await this.runStructuralCheck(pack, config, mainTopic, provider, log);
    allIssues.push(...structuralIssues);

    // ─────────────────────────────────────────────────────────────────────────
    // STEP 3: DETERMINISTIC FIX & POLISHING (no LLM except difficulty ranking)
    // ─────────────────────────────────────────────────────────────────────────
    log('🔧', isRu ? 'Шаг 3/5: Валидация вариантов и упорядочивание...' : 'Step 3/5: Validation & ordering...');

    // 3a: Validate choices for test-type questions
    const choicesIssues = DuplicateDetector.validateChoices(pack, log, isRu);
    allIssues.push(...choicesIssues);

    // 3b: Score fix + difficulty reorder + spoiler media check
    log('⚖️', isRu ? 'Упорядочиваю вопросы по сложности и проверяю медиа на спойлеры...' : 'Reordering by difficulty & checking media for spoilers...');
    await this.runAllThemeFixes(pack, config, provider, allIssues, log);

    // ─────────────────────────────────────────────────────────────────────────
    // STEP 3: QUALITY REPORT (LLM, read-only — no auto-corrections)
    // ─────────────────────────────────────────────────────────────────────────
    log('🧐', isRu ? 'Шаг 3/5: Проверка качества вопросов (read-only)...' : 'Step 3/5: Question quality check (read-only)...');

    // 3a: Deterministic dedup detection (remaining near-exact / cross-theme — report only)
    const deterministicDups = DuplicateDetector.findAll(pack, log, isRu);
    allIssues.push(...deterministicDups);

    // 3b: Semantic deduplication via LLM (read-only — flags, doesn't fix)
    log('🔎', isRu ? 'Ищу семантические дубликаты...' : 'Scanning for semantic duplicates...');
    const roundIssueArrays = await Promise.all(
      pack.rounds.map((round, ri) => this.runRoundDeduplicationCheck(round, ri, config, provider, log))
    );
    for (const arr of roundIssueArrays) allIssues.push(...arr);

    // 3c: Question quality check (read-only)
    const qualityIssueArrays = await Promise.all(
      pack.rounds.flatMap((round, ri) =>
        round.themes.map((theme, ti) => this.runThemeQuestionsCheck(theme, ri, ti, config, provider, log))
      )
    );
    for (const arr of qualityIssueArrays) allIssues.push(...arr);

    // ─────────────────────────────────────────────────────────────────────────
    // STEP 4: FACT CHECK (tools + LLM, read-only)
    // ─────────────────────────────────────────────────────────────────────────
    const checkFacts = config.useFactCheck ?? Boolean(config.useWikipedia || config.useSearch || config.usePerplexity || researchFacts || config.presetFacts);
    if (checkFacts) {
      log('🔬', isRu ? 'Шаг 4/5: Фактчекинг по базе знаний и внешним источникам...' : 'Step 4/5: Fact checking against knowledge base & external sources...');
      const factIssues = await verifier.verifyAll(pack, config, provider, log, researchFacts || config.presetFacts || '');
      allIssues.push(...factIssues);
    } else {
      log('⏭️', isRu ? 'Шаг 4/5: Фактчекинг отключён' : 'Step 4/5: Fact checking disabled');
    }

    // ─────────────────────────────────────────────────────────────────────────
    // STEP 4.5: AUTONOMOUS REVIEW FIX (if enabled)
    // ─────────────────────────────────────────────────────────────────────────
    if (config.autonomousReview) {
      log('🤖', isRu ? 'Автономное исправление найденных проблем...' : 'Autonomous issue fixing...');
      
      const unresolvedIssues = allIssues.filter(i => !i.autoFixed && !i.unverified && i.severity !== 'info');
      for (let i = 0; i < unresolvedIssues.length; i++) {
        const issue = unresolvedIssues[i];
        log('🤖', isRu 
          ? `Исправляю [${i+1}/${unresolvedIssues.length}]: ${issue.description.substring(0, 40)}...` 
          : `Fixing [${i+1}/${unresolvedIssues.length}]: ${issue.description.substring(0, 40)}...`);
        
        const success = await this.fixSpecificIssue(pack, issue, config, provider, log, researchFacts);
        if (success) {
          issue.autoFixed = true;
          if (checkFacts && issue.roundIndex != null && issue.themeIndex != null && issue.questionIndex != null) {
            const q = pack.rounds[issue.roundIndex].themes[issue.themeIndex].questions[issue.questionIndex];
            const verdict = await verifier.verify(q.question, q.answer, config.language, provider, config, log, researchFacts);
            if (verdict.correct !== true) {
              allIssues.push({
                ...issue, layer: 7, autoFixed: false, unverified: verdict.correct === null,
                severity: verdict.correct === null ? 'low' : 'high',
                description: verdict.evidence || (isRu ? 'Исправленный ответ не проверен.' : 'Revised answer unverified.'),
              });
            }
          }
        }
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // STEP 5: AGGREGATE REPORT
    // ─────────────────────────────────────────────────────────────────────────
    allIssues.push(...validatePack(pack, config));
    const totalFixed = allIssues.filter(i => i.autoFixed).length;
    const totalRemaining = allIssues.filter(i => !i.autoFixed && i.severity !== 'info').length;
    const approved = allIssues.every(i => i.autoFixed || (!i.unverified && i.severity !== 'high'));

    const summaryEmoji = approved ? '✅' : '⚠️';
    log(summaryEmoji, isRu
      ? `Ревью завершено: ${totalFixed} исправлено, ${totalRemaining} осталось`
      : `Review complete: ${totalFixed} fixed, ${totalRemaining} remaining`);

    return { approved, issues: allIssues, totalFixed, totalRemaining, iterationsUsed: 1, pack };
  }

  // ---------------------------------------------------------------------------
  // Post-media check (called separately AFTER MediaService)
  // ---------------------------------------------------------------------------

  async runPostMediaCheck(
    pack: GeneratedPack,
    config: GeneratorConfig,
    mediaService: MediaService,
    log: ProgressLogger
  ): Promise<ReviewIssue[]> {
    const isRu = config.language === 'ru';
    const issues: ReviewIssue[] = [];

    log('🎬', isRu ? ' Проверка медиа-ссылок...' : ' Post-media URL validation...');

    const provider = createProvider(config);
    const checks: Promise<void>[] = [];

    pack.rounds.forEach((round, ri) => {
      round.themes.forEach((theme, ti) => {
        theme.questions.forEach((q, qi) => {
          if ((q.type === 'video' || q.type === 'audio') && q.mediaUrl?.includes('youtube.com')) {
            const p = (async () => {
              try {
                const videoId = q.mediaUrl!.match(/v=([a-zA-Z0-9_-]+)/)?.[1];
                if (!videoId) return;
                const meta = await mediaService.fetchYouTubeVideoMetadata(videoId);
                if (!meta) return;

                const { system, user } = buildVideoRelevancePrompt(q, meta.title, meta.description, config.language);
                const raw = await provider.generateRaw(config, system, user, 'json');
                const json = extractFirstJSON(raw);
                if (!json) return;
                const result = JSON.parse(json);

                if (result.relevant === false) {
                  log('⚠️', isRu
                    ? ` Видео не подходит для вопроса «${q.question}»: ${result.reason}`
                    : ` Video mismatch for "${q.question}": ${result.reason}`);
                  issues.push({
                    layer: 5,
                    severity: 'low',
                    roundIndex: ri,
                    themeIndex: ti,
                    questionIndex: qi,
                    description: result.reason || (isRu ? 'Видео не соответствует вопросу' : 'Video does not match question'),
                    autoFixed: false,
                  });
                  // No search query is retained after media resolution, so a
                  // silent re-search would be impossible here. Remove the
                  // broken asset and degrade the question to text instead of
                  // leaving a misleading or unplayable URL in the pack.
                  q.mediaUrl = '';
                  q.type = 'text';
                }
              } catch (e) {
                console.warn('ReviewerAgent: post-media check failed for question', qi, e);
              }
            })();
            checks.push(p);
          }
        });
      });
    });

    await Promise.all(checks);
    return issues;
  }

  // ---------------------------------------------------------------------------
  // Step 1 — Structural check
  // ---------------------------------------------------------------------------

  private async runStructuralCheck(
    pack: GeneratedPack,
    config: GeneratorConfig,
    mainTopic: string,
    provider: ILlmProvider,
    log: ProgressLogger
  ): Promise<ReviewIssue[]> {
    const isRu = config.language === 'ru';
    const issues: ReviewIssue[] = [];
    const targetRounds = config.presetPlan?.rounds.length ?? (config.roundsCount + Number(!!config.includeFinalRound));
    const targetThemes = config.themesCount;
    const targetQuestions = config.questionsCount;

    // Check rounds count
    if (pack.rounds.length < targetRounds) {
      log('🔧', isRu
        ? ` Раундов ${pack.rounds.length} из ${targetRounds} — генерирую недостающие раунды...`
        : ` Got ${pack.rounds.length}/${targetRounds} rounds — generating missing rounds...`);

      const missingRounds = targetRounds - pack.rounds.length;
      for (let r = 0; r < missingRounds; r++) {
        const newRoundIndex = pack.rounds.length;
        let roundName = isRu ? `Раунд ${newRoundIndex + 1}` : `Round ${newRoundIndex + 1}`;
        try {
          const system = isRu
            ? 'Ты генератор названий раундов для викторины. Выведи ТОЛЬКО название раунда (до 40 символов), без кавычек и лишних слов.'
            : 'You are a round name generator for a trivia game. Output ONLY the short name (up to 40 chars), no quotes, no extra words.';
          
          const existingNames = pack.rounds.map(r => r.roundName).join(', ');
          const user = isRu
            ? `Тема игры: "${mainTopic}". Уже есть раунды: [${existingNames}]. Всего нужно раундов: ${targetRounds}. Придумай оригинальное название для следующего (дополнительного) раунда.`
            : `Game topic: "${mainTopic}". Existing rounds: [${existingNames}]. Total target rounds: ${targetRounds}. Come up with a creative name for the next (additional) round.`;
          
          const generated = await provider.generateRaw(config, system, user);
          if (generated && generated.trim().length > 0 && generated.length < 80) {
             roundName = generated.trim().replace(/^["']|["']$/g, '');
          }
        } catch(e) {
          // fallback to default
        }

        const planned = config.presetPlan?.rounds[newRoundIndex];
        const isFinal = planned ? !!planned.isFinal : !!config.includeFinalRound && newRoundIndex === config.roundsCount;
        const newRound: DraftRound = {
          roundName: planned?.roundName || (isFinal ? (isRu ? 'Финал' : 'Final') : roundName),
          isFinal,
          themes: [],
        };
        
        // Generate themes for this round
        const themeCount = planned?.themes.length ?? (isFinal ? Math.max(5, targetThemes) : targetThemes);
        for (let t = 0; t < themeCount; t++) {
          try {
            const newTheme = await this.generateMissingTheme(pack, newRound, newRoundIndex, config, mainTopic, provider, log);
            if (newTheme) {
              newRound.themes.push(newTheme);
            }
          } catch (e) {
            console.warn('ReviewerAgent: failed to generate theme for new round', e);
          }
        }

        if (newRound.themes.length > 0) {
          pack.rounds.push(newRound);
          log('✅', isRu
            ? ` Сгенерирован раунд «${newRound.roundName}» (${newRound.themes.length} тем)`
            : ` Generated round "${newRound.roundName}" (${newRound.themes.length} themes)`);
          
          issues.push({
            layer: 0, severity: 'high',
            description: isRu ? `Отсутствовал раунд — сгенерирован автоматически` : `Missing round — auto-generated`,
            autoFixed: true,
          });
        } else {
          issues.push({
            layer: 0, severity: 'high',
            description: isRu ? `Не удалось сгенерировать недостающий раунд` : `Failed to generate missing round`,
            autoFixed: false,
          });
        }
      }
    }

    // Check each round for themes/questions counts
    for (let ri = 0; ri < pack.rounds.length; ri++) {
      const round = pack.rounds[ri];

      const targetThemes = config.presetPlan?.rounds[ri]?.themes.length
        ?? (round.isFinal ? Math.max(5, config.themesCount) : config.themesCount);
      if (round.themes.length < targetThemes) {
        log('🔧', isRu
          ? ` Раунд ${ri + 1}: тем ${round.themes.length}/${targetThemes} — догенерирую...`
          : ` Round ${ri + 1}: ${round.themes.length}/${targetThemes} themes — generating missing...`);

        const missing = targetThemes - round.themes.length;
        for (let m = 0; m < missing; m++) {
          try {
            const newTheme = await this.generateMissingTheme(pack, round, ri, config, mainTopic, provider, log);
            if (newTheme) {
              round.themes.push(newTheme);
              log('✅', isRu
                ? ` Добавлена тема «${newTheme.themeName}»`
                : ` Added theme "${newTheme.themeName}"`);
              issues.push({
                layer: 0, severity: 'high', roundIndex: ri,
                description: isRu ? `Отсутствовала тема — сгенерирована автоматически` : `Missing theme — auto-generated`,
                autoFixed: true,
              });
            }
          } catch (e) {
            console.warn('ReviewerAgent: failed to generate missing theme', e);
            issues.push({
              layer: 0, severity: 'high', roundIndex: ri,
              description: isRu ? `Не удалось добавить тему` : `Failed to add missing theme`,
              autoFixed: false,
            });
          }
        }
      }

      // Check questions per theme (Final Round themes have exactly 1 question!)
      const roundTargetQuestions = round.isFinal ? 1 : targetQuestions;
      for (let ti = 0; ti < round.themes.length; ti++) {
        const theme = round.themes[ti];
        if (theme.questions.length < roundTargetQuestions) {
          const missingCount = roundTargetQuestions - theme.questions.length;
          log('🔧', isRu
            ? ` Тема «${theme.themeName}»: не хватает ${missingCount} вопросов — догенерирую...`
            : ` Theme "${theme.themeName}": missing ${missingCount} questions — generating...`);

          try {
            const newQuestions = await this.generateMissingQuestions(
              pack, round, theme, ri, ti, missingCount, config, mainTopic, provider, log
            );
            if (newQuestions.length > 0) {
              theme.questions.push(...newQuestions.slice(0, missingCount));
              log('✅', isRu
                ? ` Добавлено ${newQuestions.length} вопросов в тему «${theme.themeName}»`
                : ` Added ${newQuestions.length} questions to theme "${theme.themeName}"`);
              issues.push({
                layer: 0, severity: 'high', roundIndex: ri, themeIndex: ti,
                description: isRu
                  ? `Недостающие вопросы сгенерированы автоматически`
                  : `Missing questions auto-generated`,
                autoFixed: true,
              });
            } else {
              issues.push({
                layer: 0, severity: 'high', roundIndex: ri, themeIndex: ti,
                description: isRu
                  ? `Не удалось сгенерировать недостающие вопросы`
                  : `Failed to generate missing questions`,
                autoFixed: false,
              });
            }
          } catch (e) {
            console.warn('ReviewerAgent: failed to handle missing questions', e);
          }
        } else if (theme.questions.length > roundTargetQuestions) {
          const extraCount = theme.questions.length - roundTargetQuestions;
          log('⚠️', isRu
            ? ` Тема «${theme.themeName}»: лишние вопросы (${theme.questions.length}/${roundTargetQuestions}) — обрезаю...`
            : ` Theme "${theme.themeName}": extra questions (${theme.questions.length}/${roundTargetQuestions}) — truncating...`);
          
          theme.questions = theme.questions.slice(0, roundTargetQuestions);
          issues.push({
            layer: 0, severity: 'high', roundIndex: ri, themeIndex: ti,
            description: isRu
              ? `Лишние вопросы удалены`
              : `Extra questions truncated`,
            autoFixed: true,
          });
        }

        theme.questions.forEach((q, idx) => {
          q.score = round.isFinal ? 1000 : (idx + 1) * 100;
        });
      }
    }

    if (issues.length === 0) {
      log('✅', isRu ? ' Структура в порядке' : ' Structure OK');
    }

    return issues;
  }

  // ---------------------------------------------------------------------------
  // Step 3b — Round-level semantic deduplication (read-only)
  // ---------------------------------------------------------------------------

  private async runRoundDeduplicationCheck(
    round: DraftRound,
    roundIndex: number,
    config: GeneratorConfig,
    provider: ILlmProvider,
    log: ProgressLogger
  ): Promise<ReviewIssue[]> {
    const isRu = config.language === 'ru';
    const issues: ReviewIssue[] = [];

    try {
      const { system, user } = buildRoundDeduplicationPrompt(round, roundIndex, config.language);
      const raw = await provider.generateRaw(config, system, user, 'json');
      const json = extractFirstArrayJSON(raw);
      if (!json) return [];

      const flagged: Array<{ themeIndex: number; questionIndex: number; severity: string; reason: string }> = JSON.parse(json);

      for (const flag of flagged) {
        const q = round.themes[flag.themeIndex]?.questions?.[flag.questionIndex];
        if (!q) continue;
        const desc = flag.reason || (isRu ? 'Дублирующийся вопрос' : 'Duplicate question');
        log('⚠️', `[${isRu ? 'Семантика' : 'Semantic'}] Раунд ${roundIndex + 1}: ${desc}`);
        issues.push({
          layer: 2,
          severity: (flag.severity === 'high' ? 'high' : 'low') as 'high' | 'low',
          roundIndex,
          themeIndex: flag.themeIndex,
          questionIndex: flag.questionIndex,
          description: desc,
          autoFixed: false,
        });
      }

      if (flagged.length === 0) {
        log('✅', isRu
          ? ` Раунд ${roundIndex + 1}: семантических дубликатов нет`
          : ` Round ${roundIndex + 1}: no semantic duplicates`);
      }
    } catch (e) {
      console.warn('ReviewerAgent: round deduplication failed for round', roundIndex, e);
    }

    return issues;
  }

  // ---------------------------------------------------------------------------
  // Step 2c — Theme-level fixes (difficulty reorder + spoiler check)
  // ---------------------------------------------------------------------------

  private async runAllThemeFixes(
    pack: GeneratedPack,
    config: GeneratorConfig,
    provider: ILlmProvider,
    allIssues: ReviewIssue[],
    log: ProgressLogger
  ): Promise<void> {
    const tasks: Promise<void>[] = [];

    pack.rounds.forEach((round, ri) => {
      round.themes.forEach((theme, ti) => {
        tasks.push(this.runThemeFixes(theme, ri, ti, config, provider, allIssues, log));
      });
    });

    await Promise.all(tasks);
  }

  private async runThemeFixes(
    theme: DraftTheme,
    roundIndex: number,
    themeIndex: number,
    config: GeneratorConfig,
    provider: ILlmProvider,
    allIssues: ReviewIssue[],
    log: ProgressLogger
  ): Promise<void> {
    const isRu = config.language === 'ru';

    // Difficulty ranking → reorder questions (only when theme has > 1 question)
    if (theme.questions.length > 1) {
      try {
        const { system, user } = buildThemeDifficultyRankPrompt(theme, themeIndex, config.language);
        const raw = await provider.generateRaw(config, system, user, 'json');
        const json = extractFirstArrayJSON(raw);

        if (json) {
          const rankOrder: number[] = JSON.parse(json);
          if (
            Array.isArray(rankOrder) &&
            rankOrder.length === theme.questions.length &&
            new Set(rankOrder).size === rankOrder.length &&  // no duplicate indices
            rankOrder.every(i => typeof i === 'number' && i >= 0 && i < theme.questions.length)
          ) {
            // Reorder questions according to difficulty rank
            const sorted = rankOrder.map(i => theme.questions[i]);
            // Preserve original scores but assign them by new position
            const scores = theme.questions.map(q => q.score).sort((a, b) => a - b);
            sorted.forEach((q, idx) => { q.score = scores[idx]; });
            theme.questions = sorted;

            log('⚖️', isRu
              ? ` «${theme.themeName}»: вопросы упорядочены по сложности`
              : ` "${theme.themeName}": questions reordered by difficulty`);

            allIssues.push({
              layer: 3, severity: 'info',
              roundIndex, themeIndex,
              description: isRu ? 'Вопросы переупорядочены по сложности (100=просто, 500=сложно)' : 'Questions reordered by difficulty (100=easy, 500=hard)',
              autoFixed: true,
            });
          }
        }
      } catch (e) {
        console.warn('ReviewerAgent: difficulty ranking failed for theme', theme.themeName, e);
      }
    }

    // Spoiler / media prompt check
    const hasMedia = theme.questions.some(q => q.mediaUrl || q.answerMediaUrl);
    if (!hasMedia) return;

    try {
      const { system, user } = buildThemeSpoilerCheckPrompt(theme, themeIndex, config.language);
      const raw = await provider.generateRaw(config, system, user, 'json');
      const json = extractFirstArrayJSON(raw);
      if (!json) return;

      const corrections: Array<{
        questionIndex: number;
        field: 'mediaUrl' | 'answerMediaUrl';
        problem: 'spoiler' | 'vague';
        suggestedFix: string;
        description: string;
      }> = JSON.parse(json);

      for (const fix of corrections) {
        const q = theme.questions[fix.questionIndex];
        if (!q) continue;

        log('🔧', isRu
          ? ` «${theme.themeName}» Q${fix.questionIndex + 1}: ${fix.description}`
          : ` "${theme.themeName}" Q${fix.questionIndex + 1}: ${fix.description}`);

        // Apply the suggested fix
        (q as any)[fix.field] = fix.suggestedFix;

        allIssues.push({
          layer: 3, severity: 'low',
          roundIndex, themeIndex, questionIndex: fix.questionIndex,
          description: fix.description,
          autoFixed: true,
        });
      }
    } catch (e) {
      console.warn('ReviewerAgent: spoiler check failed for theme', theme.themeName, e);
    }
  }

  // ---------------------------------------------------------------------------
  // Step 3c — Question quality check (READ-ONLY — no auto-corrections)
  // ---------------------------------------------------------------------------

  private async runThemeQuestionsCheck(
    theme: DraftTheme,
    roundIndex: number,
    themeIndex: number,
    config: GeneratorConfig,
    provider: ILlmProvider,
    log: ProgressLogger,
  ): Promise<ReviewIssue[]> {
    const isRu = config.language === 'ru';
    const issues: ReviewIssue[] = [];

    try {
      const { system, user } = buildThemeQuestionsQualityPrompt(theme, themeIndex, config.language, config.presetFacts);
      const raw = await provider.generateRaw(config, system, user, 'json');
      const json = extractFirstArrayJSON(raw);

      if (json) {
        const parsed = JSON.parse(json);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item.questionIndex === undefined) continue;

            const issue: ReviewIssue = {
              layer: 6,
              severity: 'high',
              roundIndex,
              themeIndex,
              questionIndex: item.questionIndex,
              description: item.problem,
              autoFixed: false,
              // Read-only: no correctedQuestion/correctedAnswer/correctedChoices
            };

            issues.push(issue);
          }
        }
      }
    } catch (e) {
      console.warn('ReviewerAgent: question quality check failed', e);
    }

    return issues;
  }

  // ---------------------------------------------------------------------------
  // Helper: generate a missing / replacement theme
  // ---------------------------------------------------------------------------

  private async generateMissingTheme(
    pack: GeneratedPack,
    round: DraftRound,
    roundIndex: number,
    config: GeneratorConfig,
    mainTopic: string,
    provider: ILlmProvider,
    log: ProgressLogger,
    excludeThemeNames: string[] = []
  ): Promise<DraftTheme | null> {
    const existingNames = round.themes.map(t => t.themeName).filter(n => !excludeThemeNames.includes(n));
    // Collect answers from ALL rounds to prevent cross-round duplicates
    const usedAnswers = [...new Set([
      ...pack.rounds.flatMap(r => r.themes.flatMap(t => t.questions.map(q => q.answer))),
      ...round.themes.flatMap(t => t.questions.map(q => q.answer)),
    ])];

    const count = round.isFinal ? 1 : config.questionsCount;
    const { system, user } = buildMissingThemeGenerationPrompt(
      mainTopic, round.roundName, existingNames, usedAnswers,
      count, config.language
    );

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const raw = await provider.generateRaw(config, system, user, 'json');
        const json = extractFirstJSON(raw);
        if (!json) continue;
        const parsed = JSON.parse(json);
        if (!parsed.themeName || !Array.isArray(parsed.questions)) continue;

        const scores = Array.from({ length: count }, (_, i) => round.isFinal ? 1000 : (i + 1) * 100);
        return {
          themeName: parsed.themeName,
          questions: parsed.questions.slice(0, count).map((q: any, i: number) => ({
            id: `q-rv-${Math.random().toString(36).substr(2, 9)}`,
            score: scores[i],
            type: q.type ?? 'text',
            question: q.question ?? '',
            answer: q.answer ?? '',
            specialType: 'none' as const,
            choices: q.choices,
            mediaUrl: q.mediaUrl,
            answerMediaUrl: q.answerMediaUrl,
          })),
        };
      } catch (e) {
        console.warn(`ReviewerAgent: generateMissingTheme attempt ${attempt + 1} failed`, e);
      }
    }
    return null;
  }

  private async generateMissingQuestions(
    pack: GeneratedPack,
    round: DraftRound,
    theme: DraftTheme,
    roundIndex: number,
    themeIndex: number,
    countToGenerate: number,
    config: GeneratorConfig,
    mainTopic: string,
    provider: ILlmProvider,
    log: ProgressLogger
  ): Promise<DraftQuestion[]> {
    const isRu = config.language === 'ru';
    // Collect answers from ALL rounds to prevent cross-theme duplicates
    const usedAnswers = [...new Set([
      ...pack.rounds.flatMap(r => r.themes.flatMap(t => t.questions.map(q => q.answer))),
      ...round.themes.flatMap(t => t.questions.map(q => q.answer)),
    ])];

    let presetFacts = '';
    if (config.sessionId) {
      try {
        const { MemoryManager } = await import('./MemoryManager');
        presetFacts = await MemoryManager.getFacts(config.sessionId);
      } catch(e) {}
    }

    const { system, user } = buildMissingQuestionsPrompt(
      mainTopic, theme.themeName, theme.questions, usedAnswers,
      countToGenerate, config.language, presetFacts
    );

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const raw = await this.executeAgentWithTools(system, user, config, provider, log);
        const json = extractFirstArrayJSON(raw);
        if (!json) continue;
        const parsed = JSON.parse(json);
        if (!Array.isArray(parsed)) continue;

        // Generate temporary scores starting after the last question's score
        const lastScore = theme.questions[theme.questions.length - 1]?.score || 0;
        
        return parsed.slice(0, countToGenerate).map((q: any, i: number) => ({
          id: `q-rv-missing-${Math.random().toString(36).substr(2, 9)}`,
          score: q.score ?? (lastScore + (i + 1) * 100),
          type: q.type ?? 'text',
          question: q.question ?? '',
          answer: q.answer ?? '',
          specialType: 'none' as const,
          choices: q.choices,
          mediaUrl: q.mediaUrl,
          answerMediaUrl: q.answerMediaUrl,
        }));
      } catch (e) {
        console.warn(`ReviewerAgent: generateMissingQuestions attempt ${attempt + 1} failed`, e);
      }
    }
    return [];
  }

  /**
   * Applies an AI fix to a specific question based on the issue description.
   * Modifies the pack in place.
   */
  async fixSpecificIssue(
    pack: GeneratedPack,
    issue: ReviewIssue,
    config: GeneratorConfig,
    provider: ILlmProvider,
    log: ProgressLogger,
    researchFacts = ''
  ): Promise<boolean> {
    if (issue.roundIndex === undefined || issue.themeIndex === undefined || issue.questionIndex === undefined) return false;
    
    const round = pack.rounds[issue.roundIndex];
    if (!round) return false;
    const theme = round.themes[issue.themeIndex];
    if (!theme) return false;
    const question = theme.questions[issue.questionIndex];
    if (!question) return false;

    const allAnswers = DuplicateDetector.collectAllAnswers(pack, question);
    const usedAnswersSet = new Set<string>();
    for (const ans of allAnswers) usedAnswersSet.add(DuplicateDetector.normalize(ans));
    
    // Fetch facts from memory or passed researchFacts
    let presetFacts = researchFacts || config.presetFacts || '';
    if (!presetFacts && config.sessionId) {
      try {
        const { MemoryManager } = await import('./MemoryManager');
        presetFacts = await MemoryManager.getFacts(config.sessionId);
      } catch(e) {}
    }

    const { system, user } = buildIssueFixPrompt(question, issue.description, config.language, usedAnswersSet, presetFacts);

    try {
      const raw = await this.executeAgentWithTools(system, user, config, provider, log);
      const jsonStr = extractFirstJSON(raw);
      if (!jsonStr) return false;
      const parsed = JSON.parse(jsonStr);

      if (!parsed.question && !parsed.answer && !parsed.choices && !parsed.mediaUrl && !parsed.answerMediaUrl) return false;
      const oldAnswer = question.answer;
      if (parsed.question) question.question = parsed.question;
      if (parsed.answer) question.answer = parsed.answer;
      if (parsed.choices) question.choices = parsed.choices;
      if (parsed.mediaUrl) {
        question.mediaUrl = parsed.mediaUrl;
      } else if (question.type === 'image' && parsed.answer && parsed.answer !== oldAnswer && question.mediaUrl?.startsWith('http')) {
        // Answer/subject changed on an image question without a new mediaUrl: reset to a search query so MediaService fetches a matching image
        question.mediaUrl = parsed.answer;
      }
      if (parsed.answerMediaUrl) question.answerMediaUrl = parsed.answerMediaUrl;

      return true;
    } catch (e) {
      console.warn(`ReviewerAgent: fixSpecificIssue failed`, e);
      return false;
    }
  }
}
