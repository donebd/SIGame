/**
 * AiGeneratorService — thin facade over the ai/ module.
 *
 * Public API is unchanged — all callers in app.ts continue to work without modification.
 * All implementation has been moved to:
 *   - src/services/ai/providers/  — per-provider LLM clients
 *   - src/services/ai/ResearchAgent.ts — Wikipedia / DDG / Gemini Search grounding
 *   - src/services/ai/MediaService.ts  — image / audio / video generation & search
 *   - src/services/ai/MockGeneratorService.ts — offline thematic pack generator
 *   - src/services/ai/PromptBuilder.ts — DRY system/user prompts
 */




import { GeneratorConfig, GeneratedPack, DraftRound, DraftTheme, DraftQuestion, Base64Image, ReviewReport } from './ai/types';
import type { GenerationPlan } from './ai/PlanTypes';
import { finalizeReview } from './ai/PackValidation';
import { PromptBuilder } from './ai/PromptBuilder';
import { ResearchAgent } from './ai/ResearchAgent';
import { PlanAgent } from './ai/PlanAgent';
import { MediaService } from './ai/MediaService';
import { MockGeneratorService } from './ai/MockGeneratorService';
import { ReviewerAgent } from './ai/ReviewerAgent';
import { PackOrchestrator } from './ai/PackOrchestrator';
import { createProvider } from './ai/providers';
import { extractFirstJSON } from './ai/providers/BaseProvider';
import { DevLogger } from './ai/DevLogger';
import { MemoryManager } from './ai/MemoryManager';

export class AiGeneratorService {
  private readonly research = new ResearchAgent();
  private readonly planAgent = new PlanAgent();
  private readonly media = new MediaService();
  private readonly mock = new MockGeneratorService();
  private readonly reviewer = new ReviewerAgent();
  private readonly orchestrator = new PackOrchestrator();

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  async researchTopic(
    config: GeneratorConfig,
    onProgress?: (emoji: string, msg: string) => void
  ): Promise<string> {
    if (!config.sessionId) {
      config.sessionId = Date.now().toString();
    }
    const log = (e: string, m: string) => {
      DevLogger.log(config.sessionId, 'UI Log', `${e} ${m}`);
      onProgress?.(e, m);
    };
    return this.research.researchTopic(config, log);
  }

  /**
   * Iteratively refines a knowledge base using the user's comment and any URLs they provided.
   * Called from the Review stage in app.ts when the user clicks "Refine via AI".
   */
  async refineFacts(
    currentFacts: string,
    userComment: string,
    config: GeneratorConfig,
    onProgress?: (emoji: string, msg: string) => void
  ): Promise<string> {
    if (!config.sessionId) {
      config.sessionId = Date.now().toString();
    }
    const log = (e: string, m: string) => {
      DevLogger.log(config.sessionId, 'UI Log', `${e} ${m}`);
      onProgress?.(e, m);
    };
    return this.research.refineFacts(currentFacts, userComment, config, log);
  }

  /**
   * Builds a structural generation plan (rounds, themes, archetypes, candidate answers)
   * from the collected research facts. Used by the interactive Plan Review checkpoint in UI.
   */
  async buildPlan(
    researchFacts: string,
    config: GeneratorConfig,
    onProgress?: (emoji: string, msg: string) => void,
    fullPackContext?: GeneratedPack | null
  ): Promise<GenerationPlan> {
    if (!config.sessionId) {
      config.sessionId = Date.now().toString();
    }
    const log = (e: string, m: string) => {
      DevLogger.log(config.sessionId, 'UI Log', `${e} ${m}`);
      onProgress?.(e, m);
    };
    return this.planAgent.buildPlan(researchFacts, config, log, fullPackContext);
  }

  /**
   * Main entrypoint for generating a complete pack structure.
   * Dispatches to one-shot or plan-and-execute based on config.generationMode.
   * Returns both the pack and an optional ReviewReport (if reviewer was enabled).
   */
  async generatePack(
    config: GeneratorConfig,
    localFiles: File[] = [],
    onProgress?: (emoji: string, msg: string) => void,
    fullPackContext?: GeneratedPack | null
  ): Promise<{ pack: GeneratedPack; reviewReport?: ReviewReport }> {
    const isRu = config.language === 'ru';
    
    if (!config.sessionId) {
      config.sessionId = Date.now().toString();
    }

    const log = (e: string, m: string) => {
      DevLogger.log(config.sessionId, 'UI Log', `${e} ${m}`);
      onProgress?.(e, m);
    };

    log('🚀', isRu ? 'Запуск AI Copilot...' : 'Launching AI Copilot...');

    // Mock shortcut — always one-shot
    if (config.providerText === 'mock') {
      return { pack: await this.mock.generateMockPack(config, localFiles) };
    }

    // Research phase (shared between both modes)
    let researchFacts = config.presetFacts ?? '';
    if (!researchFacts && (config.useSearch || config.useWikipedia || config.usePerplexity)) {
      researchFacts = await this.research.researchTopic(config, onProgress);
      if (researchFacts) {
        log('📚', isRu ? 'Факты собраны!' : 'Facts collected!');
      }
    } else if (researchFacts) {
      log('📚', isRu ? 'Использую подтверждённые факты из стадии ревью...' : 'Using pre-approved facts from review stage...');
    }

    if (researchFacts && config.sessionId) {
      const header = isRu ? '=== БАЗА ЗНАНИЙ ПАКА (Главные факты) ===' : '=== PACK KNOWLEDGE BASE (Main Facts) ===';
      MemoryManager.appendFacts(config.sessionId, `${header}\n${researchFacts}`).catch(e => console.warn(e));
    }

    // ── Dispatch based on generation mode ──────────────────────────────────
    const mode = config.generationMode || 'plan-and-execute';

    if (mode === 'plan-and-execute') {
      log('🎯', isRu
        ? '🎯 Качественный режим: генерация по темам...'
        : '🎯 Quality mode: per-theme generation...');
      return this.orchestrator.generate(researchFacts, config, localFiles, log, fullPackContext);
    }

    // ── One-shot mode (legacy) ─────────────────────────────────────────────
    return this.generatePackOneShot(researchFacts, config, localFiles, log);
  }

  /**
   * One-shot generation mode — single LLM call for the entire pack.
   * This is the original (fast) approach, preserved for backward compatibility.
   */
  private async generatePackOneShot(
    researchFacts: string,
    config: GeneratorConfig,
    localFiles: File[],
    log: (emoji: string, msg: string) => void,
  ): Promise<{ pack: GeneratedPack; reviewReport?: ReviewReport }> {
    const isRu = config.language === 'ru';
    const qCount = config.questionsCount || 5;

    // Prepare multimodal images
    const imageFiles = localFiles.filter(f => f.type.startsWith('image/')).slice(0, 10);
    const filesList = localFiles.map(f => ({ name: f.name, size: f.size, type: f.type }));
    let base64Images: Base64Image[] = [];

    if (imageFiles.length > 0) {
      log('🖼️', isRu ? `Анализирую ${imageFiles.length} изображений...` : `Analyzing ${imageFiles.length} images...`);
      base64Images = await Promise.all(
        imageFiles.map(async file => {
          const base64Data = await this.media.readFileAsBase64(file);
          const base64 = base64Data.split(',')[1] || base64Data;
          return { name: file.name, mimeType: file.type, base64 };
        })
      );
    }

    // Generate via provider
    log('🎯', isRu
      ? `⚡ Быстрый режим: генерирую ${config.roundsCount}×${config.themesCount}×${qCount} за один вызов...`
      : `⚡ Quick mode: generating ${config.roundsCount}×${config.themesCount}×${qCount} in one call...`);

    const enrichedConfig = { ...config, _researchFacts: researchFacts };
    const provider = createProvider(config);
    const responseText = await provider.generatePack(enrichedConfig, base64Images, filesList);

    log('✨', isRu ? 'Обрабатываю ответ ИИ...' : 'Processing AI response...');

    // Parse & post-process
    try {
      const cleanJson = extractFirstJSON(responseText);
      if (!cleanJson) throw new Error('No valid JSON object found in response');
      const parsed = JSON.parse(cleanJson) as GeneratedPack;

      // Pre-media Reviewer pass
      let reviewReport: ReviewReport | undefined;
      if (config.useReviewer) {
        log('🔍', isRu ? 'Запускаю Reviewer Agent...' : 'Running Reviewer Agent...');
        reviewReport = await this.reviewer.reviewPack(parsed, config, config.prompt, log, researchFacts);
      }

      // Media generation
      await this.media.generateMediaAssets(parsed, config, log);
      this.media.enrichAndMatchFiles(parsed, localFiles);

      // Post-media Reviewer pass (optional)
      if (config.useReviewer && config.useLlmMediaAnalysis) {
        log('🎬', isRu ? 'Reviewer: проверяю медиа-ссылки...' : 'Reviewer: checking media URLs...');
        const postIssues = await this.reviewer.runPostMediaCheck(parsed, config, this.media, log);
        if (reviewReport) {
          reviewReport.issues.push(...postIssues);
        }
      }

      reviewReport = finalizeReview(parsed, config, reviewReport);
      const totalQ = parsed.rounds.reduce((a, r) => a + r.themes.reduce((b, t) => b + t.questions.length, 0), 0);
      log(reviewReport?.approved === false ? '⚠️' : '🎉', isRu
        ? `Раундов: ${parsed.rounds.length}, вопросов: ${totalQ}`
        : `${parsed.rounds.length} rounds, ${totalQ} questions`);
      return { pack: parsed, reviewReport };
    } catch (err) {
      console.error('AiGeneratorService: Failed to parse LLM JSON response. Raw output was:', responseText, err);
      throw new Error(isRu
        ? 'Ошибка разбора ответа ИИ. Пожалуйста, попробуйте еще раз с более точным промптом.'
        : 'Failed to parse AI response. Please try again with a more specific prompt.');
    }
  }

  /**
   * Regenerate a single question based on user edits / copilot instructions.
   */
  async regenerateQuestion(
    question: DraftQuestion,
    instruction: string,
    config: GeneratorConfig,
    fullPackContext?: GeneratedPack,
    targetCoords?: { roundIndex: number; themeIndex: number; questionIndex: number }
  ): Promise<DraftQuestion> {
    if (config.providerText === 'mock') {
      return {
        ...question,
        question: `[AI Copilot: ${instruction}] ` + question.question,
        answer: question.answer + ' (обновлено ИИ)',
      };
    }

    let system = PromptBuilder.buildQuestionRegenerationSystemPrompt(instruction);
    
    let activeFacts = '';
    if (fullPackContext?.sessionId) {
      const learnedFacts = await MemoryManager.getFacts(fullPackContext.sessionId);
      if (learnedFacts) {
        activeFacts = learnedFacts;
      }
    }
    if (!activeFacts) {
      activeFacts = config.presetFacts || '';
    }
    
    if (activeFacts) {
      system += `\n\n=== VERIFIED FACTS TO USE ===\n${activeFacts}\n=== END FACTS ===\n`;
    }
    let user = `Current Question: ${JSON.stringify(question)}`;

    if (fullPackContext) {
      const serializedPack = PromptBuilder.serializePackForContext(fullPackContext, targetCoords);
      // Collect all existing answers in the entire pack to avoid duplicates
      const usedAnswers = fullPackContext.rounds
        .flatMap(r => r.themes.flatMap(t => t.questions.map(qq => qq.answer)))
        .filter(a => a !== question.answer);

      system += `\nAnalyze the full current pack context to avoid duplicating any questions, themes, answers, or concepts. Ensure the rewritten question fits the pack beautifully.`;
      if (usedAnswers.length > 0) {
        system += `\nDo NOT use any of these already-used answers from the game: ${usedAnswers.slice(0, 100).join(', ')}.`;
      }
      user = `=== FULL CURRENT PACK CONTEXT ===
${serializedPack}
=== END FULL PACK CONTEXT ===

Target Question to rewrite (marked with >>> [TARGET TO REWRITE] above):
${JSON.stringify(question)}`;
    }

    const provider = createProvider(config);
    const responseText = await provider.generateRaw({ ...config, prompt: instruction }, system, user, 'json');

    try {
      const cleanJson = extractFirstJSON(responseText);
      const parsed = cleanJson ? JSON.parse(cleanJson) : null;
      if (!parsed) throw new Error('no json');
      return {
        ...question,
        question: parsed.question || question.question,
        answer: parsed.answer || question.answer,
        type: parsed.type || question.type,
        choices: parsed.choices || question.choices,
        mediaUrl: parsed.mediaUrl || question.mediaUrl,
      };
    } catch {
      console.error('Failed to parse single question regeneration:', responseText);
      return question;
    }
  }

  /**
   * Generate one additional round and append it to an existing pack.
   */
  async generateAdditionalRound(
    config: GeneratorConfig,
    existingRoundCount: number,
    fullPackContext: GeneratedPack | null = null,
    onProgress?: (emoji: string, msg: string) => void
  ): Promise<DraftRound> {
    const isRu = config.language === 'ru';
    const log = (e: string, m: string) => onProgress?.(e, m);

    log('🎲', isRu
      ? `Генерирую дополнительный раунд ${existingRoundCount + 1}...`
      : `Generating extra round ${existingRoundCount + 1}...`);

    const { pack } = await this.generatePack({ ...config, roundsCount: 1 }, [], onProgress, fullPackContext);
    if (!pack.rounds?.length) {
      throw new Error(isRu ? 'Не удалось сгенерировать раунд' : 'Failed to generate round');
    }

    const round = pack.rounds[0];
    round.roundName = isRu ? `Раунд ${existingRoundCount + 1}` : `Round ${existingRoundCount + 1}`;
    log('✅', isRu ? `Раунд готов: ${round.themes.length} тем` : `Round ready: ${round.themes.length} themes`);
    return round;
  }

  /**
   * Enrich a newly-added theme with local file matches.
   * Call this after generateAdditionalTheme / generateAdditionalRound
   * to auto-link uploaded files to question and answer media slots.
   */
  enrichFilesInTheme(theme: DraftTheme, localFiles: File[]): void {
    if (!localFiles.length) return;
    theme.questions.forEach(q => this.media.matchFilesToQuestion(q, localFiles));
  }

  /**
   * Generate a single theme with N questions for insertion into an existing round.
   */
  async generateAdditionalTheme(
    config: GeneratorConfig,
    themePrompt: string,
    fullPackContext?: GeneratedPack,
    onProgress?: (emoji: string, msg: string) => void
  ): Promise<DraftTheme> {
    const isRu = config.language === 'ru';
    const log = (e: string, m: string) => onProgress?.(e, m);
    const qCount = config.questionsCount || 5;
    const scores = Array.from({ length: qCount }, (_, i) => (i + 1) * 100);

    log('🎯', isRu ? `Генерирую тему: «${themePrompt}»...` : `Generating theme: «${themePrompt}»...`);

    // Mock shortcut: generate a minimal theme locally
    if (config.providerText === 'mock') {
      return {
        themeName: themePrompt,
        questions: scores.map((score, i) => ({
          id: `q-mock-theme-${i}`,
          score,
          type: 'text' as const,
          question: isRu ? `Вопрос ${i + 1} по теме: ${themePrompt}` : `Question ${i + 1} on topic: ${themePrompt}`,
          answer: isRu ? 'Ответ...' : 'Answer...',
          specialType: 'none' as const,
        })),
      };
    }

    let researchFacts = '';
    if (fullPackContext?.sessionId) {
      const learnedFacts = await MemoryManager.getFacts(fullPackContext.sessionId);
      if (learnedFacts) {
        researchFacts = learnedFacts;
      }
    }
    if (!researchFacts) {
      researchFacts = config.presetFacts ?? '';
    }

    if (!researchFacts && (config.useSearch || config.useWikipedia)) {
      researchFacts = await this.research.researchTopic(
        { ...config, prompt: themePrompt, themesCount: 1, roundsCount: 1 },
        onProgress
      );
    }

    let system = PromptBuilder.buildThemeGenerationSystemPrompt({
      questionsCount: qCount,
      language: config.language,
      researchFacts,
    });

    if (fullPackContext) {
      const usedAnswers = fullPackContext.rounds
        .flatMap(r => r.themes.flatMap(t => t.questions.map(q => q.answer)))
        .filter(a => !!a);
      if (usedAnswers.length > 0) {
        system += `\n\n=== IMPORTANT CONSTRAINT ===\nDo NOT use any of these answers (they are already used in other themes of this pack):\n${usedAnswers.slice(0, 150).join(', ')}`;
      }
    }

    const user = `Theme topic: "${themePrompt}"`;

    const provider = createProvider(config);
    const responseText = await provider.generateRaw({ ...config, prompt: themePrompt }, system, user, 'json');

    const cleanJson = extractFirstJSON(responseText);
    if (!cleanJson) throw new Error(isRu ? 'Не удалось сгенерировать тему' : 'Failed to generate theme');

    const parsed = JSON.parse(cleanJson);
    const theme: DraftTheme = {
      themeName: parsed.themeName || themePrompt,
      questions: (parsed.questions || []).map((q: any, i: number) => ({
        id: `q-${Math.random().toString(36).substr(2, 9)}`,
        score: q.score || scores[i] || (i + 1) * 100,
        type: q.type || 'text',
        question: q.question || '',
        answer: q.answer || '',
        specialType: 'none' as const,
        choices: q.choices,
        mediaUrl: q.mediaUrl,
      })),
    };

    log('✅', isRu
      ? `Тема «${theme.themeName}» готова: ${theme.questions.length} вопросов`
      : `Theme ready: ${theme.questions.length} questions`);
    return theme;
  }

  /**
   * Generates or enriches media assets for all questions in the pack, matching uploaded local files.
   */
  async generateMediaForPack(
    pack: GeneratedPack,
    config: GeneratorConfig,
    localFiles: File[] = [],
    onProgress?: (emoji: string, msg: string) => void
  ): Promise<void> {
    const log = (e: string, m: string) => onProgress?.(e, m);
    const isRu = config.language === 'ru';
    
    log('🎬', isRu ? 'Сбор и генерация медиа-ссылок...' : 'Gathering and generating media assets...');
    await this.media.generateMediaAssets(pack, config, log);
    this.media.enrichAndMatchFiles(pack, localFiles);
  }

  /**
   * Manually runs the Reviewer Agent on an existing pack.
   */
  async reviewPack(
    pack: GeneratedPack,
    config: GeneratorConfig,
    onProgress?: (emoji: string, msg: string) => void
  ): Promise<ReviewReport> {
    const logger = onProgress || (() => {});
    return this.reviewer.reviewPack(pack, config, config.prompt || '', logger);
  }

  /**
   * Applies an AI fix to a specific question.
   */
  async fixSpecificIssue(
    pack: GeneratedPack,
    issue: import('./ai/types').ReviewIssue,
    config: GeneratorConfig,
    onProgress?: (emoji: string, msg: string) => void
  ): Promise<boolean> {
    const logger = onProgress || (() => {});
    const provider = createProvider(config);
    return this.reviewer.fixSpecificIssue(pack, issue, config, provider, logger);
  }
}
