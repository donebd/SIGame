/**
 * PackOrchestrator — main coordinator for the Plan-and-Execute generation pipeline.
 *
 * Flow:
 *   1. Research (ResearchAgent — unchanged)
 *   2. Plan   (PlanAgent — generate round/theme skeleton)
 *   3. Guard  (ReviewerAgent.guardReviewPlan — optional plan-level check)
 *   4. Execute (ThemeGenerator — per-theme question generation with optional tool-use)
 *   5. Review (ReviewerAgent.reviewPack — one deterministic pack-level pass)
 *   6. Media  (MediaService — generate/search media assets)
 *   7. Report (aggregate results)
 *
 * Each theme is generated in isolation (separate LLM contexts), with
 * deduplication seeded from the shared `usedAnswers` set. Review is performed
 * once after assembly so indices remain stable and fact-checking sees the
 * complete pack.
 */

import { finalizeReview } from './PackValidation';
import type { GeneratorConfig, GeneratedPack, DraftRound, DraftTheme, ProgressLogger, ReviewReport } from './types';
import type { GenerationPlan } from './PlanTypes';
import { PlanAgent } from './PlanAgent';
import { ThemeGenerator } from './ThemeGenerator';
import { ReviewerAgent } from './ReviewerAgent';
import { MediaService } from './MediaService';
import { MemoryManager } from './MemoryManager';
import { DuplicateDetector } from './DuplicateDetector';

export class PackOrchestrator {
  private readonly planAgent = new PlanAgent();
  private readonly themeGenerator = new ThemeGenerator();
  private readonly reviewer = new ReviewerAgent();
  private readonly media = new MediaService();

  /**
   * Full Plan-and-Execute generation pipeline.
   * Returns the assembled pack and an aggregated review report.
   */
  async generate(
    researchFacts: string,
    config: GeneratorConfig,
    localFiles: File[],
    log: ProgressLogger,
    fullPackContext?: GeneratedPack | null
  ): Promise<{ pack: GeneratedPack; reviewReport?: ReviewReport }> {
    const isRu = config.language === 'ru';

    // ═══════ PHASE 1: PLANNING ═══════════════════════════════════════════════

    let plan: GenerationPlan;
    if (config.presetPlan && config.presetPlan.rounds && config.presetPlan.rounds.length > 0) {
      log('📋', isRu ? 'Использую утверждённый план раундов и тем...' : 'Using pre-approved round and theme plan...');
      plan = config.presetPlan;
      plan.researchFacts = researchFacts;
      plan.usedAnswers = plan.usedAnswers instanceof Set ? plan.usedAnswers : new Set();
      plan.usedMediaUrls = plan.usedMediaUrls instanceof Set ? plan.usedMediaUrls : new Set();
      plan.completedThemes = 0;
      let totalThemes = 0;
      plan.rounds.forEach((r, ri) => {
        r.roundIndex = ri;
        r.themes.forEach((t, ti) => {
          t.roundIndex = ri;
          t.themeIndex = ti;
          t.isFinalQuestion = Boolean(r.isFinal);
          t.status = 'pending';
          t.reviewIterations = 0;
          totalThemes++;
        });
      });
      plan.totalThemes = totalThemes;
    } else {
      log('📋', isRu ? 'Агент строит план пака...' : 'Agent building pack plan...');
      plan = await this.planAgent.buildPlan(researchFacts, config, log, fullPackContext);
    }

    // Seed used answers from existing pack context to prevent duplicates
    if (fullPackContext && fullPackContext.rounds) {
      for (const r of fullPackContext.rounds) {
        if (r.themes) {
          for (const t of r.themes) {
            if (t.questions) {
              for (const q of t.questions) {
                if (q.answer) {
                  plan.usedAnswers.add(DuplicateDetector.normalize(q.answer));
                }
                if (q.mediaUrl && q.mediaUrl.startsWith('http')) {
                  plan.usedMediaUrls?.add(q.mediaUrl);
                }
                if (q.answerMediaUrl && q.answerMediaUrl.startsWith('http')) {
                  plan.usedMediaUrls?.add(q.answerMediaUrl);
                }
              }
            }
          }
        }
      }
    }

    // Keep answers from the existing pack across plan revision and refreshes.
    // The plan agent creates a new plan during revision, so this context must
    // be carried separately from the mutable plan.usedAnswers set.
    const existingPackAnswers = new Set(plan.usedAnswers);

    // ═══════ PHASE 2: GUARD REVIEW (optional) ════════════════════════════════

    if (config.useReviewer && !config.presetPlan) {
      const guardResult = await this.reviewer.guardReviewPlan(plan, config, log);
      if (!guardResult.approved) {
        log('🔄', isRu
          ? 'Корректирую план по рекомендациям guard review...'
          : 'Revising plan based on guard review...');
        try {
          const revisedPlan = await this.planAgent.revisePlan(plan, guardResult.feedback, config, log);
          // Only accept the revised plan if it has themes
          if (revisedPlan.totalThemes > 0) {
            plan = revisedPlan;
            for (const answer of existingPackAnswers) {
              plan.usedAnswers.add(answer);
            }
            // Log revised plan
            for (const round of plan.rounds) {
              log('📋', isRu
                ? `(rev) Раунд ${round.roundIndex + 1}: «${round.roundName}» — ${round.themes.length} тем`
                : `(rev) Round ${round.roundIndex + 1}: "${round.roundName}" — ${round.themes.length} themes`);
              for (const theme of round.themes) {
                log('📋', isRu
                  ? `  Тема ${theme.roundIndex + 1}.${theme.themeIndex + 1}: «${theme.themeName}»`
                  : `  Theme ${theme.roundIndex + 1}.${theme.themeIndex + 1}: "${theme.themeName}"`);
              }
            }
          } else {
            log('⚠️', isRu
              ? 'Ревизия вернула пустой план, использую исходный'
              : 'Revision returned empty plan, keeping original');
          }
        } catch (e: any) {
          log('⚠️', isRu
            ? `Ревизия плана не удалась: ${e.message}. Использую исходный план.`
            : `Plan revision failed: ${e.message}. Using original plan.`);
        }
      }
    }

    // ═══════ PHASE 3: EXECUTE (theme by theme) ═════════════════════════════

    for (const round of plan.rounds) {
      log('📦', isRu
        ? `Раунд ${round.roundIndex + 1}/${plan.rounds.length}: «${round.roundName}»`
        : `Round ${round.roundIndex + 1}/${plan.rounds.length}: "${round.roundName}"`);

      for (const theme of round.themes) {
        // ── Generate questions for this theme ───────────────────────────
        theme.status = 'generating';
        log('🎯', isRu
          ? `Тема ${plan.completedThemes + 1}/${plan.totalThemes}: «${theme.themeName}»...`
          : `Theme ${plan.completedThemes + 1}/${plan.totalThemes}: "${theme.themeName}"...`);

        try {
          const questions = await this.themeGenerator.generateTheme(theme, plan, config, log);
          if (!questions.length) throw new Error(isRu ? 'Нет вопросов' : 'No questions returned');
          theme.questions = questions;
        } catch (e: any) {
          log('❌', isRu
            ? `Ошибка генерации темы «${theme.themeName}»: ${e.message}`
            : `Error generating theme "${theme.themeName}": ${e.message}`);
          theme.status = 'failed';
          plan.completedThemes++;
          continue;
        }

        // Review is intentionally deferred until the complete pack exists.
        // This prevents per-theme index drift and enables cross-theme facts and
        // duplicate checks in one consistent pass.
        theme.status = 'locked';

        // Refresh usedAnswers so later themes avoid answers already generated.
        this.refreshUsedAnswers(plan, existingPackAnswers);

        // ── Deterministic Memory & Media Tracking (Zero extra LLM calls) ──
        if (theme.questions && theme.questions.length > 0) {
          try {
            const summaryLines = theme.questions.map(q => `- Q: ${q.question.substring(0, 120)} → A: ${q.answer}`);
            for (const q of theme.questions) {
              if (q.mediaUrl && q.mediaUrl.startsWith('http')) {
                plan.usedMediaUrls?.add(q.mediaUrl);
              }
              if (q.answerMediaUrl && q.answerMediaUrl.startsWith('http')) {
                plan.usedMediaUrls?.add(q.answerMediaUrl);
              }
            }
            await MemoryManager.appendFacts(config.sessionId || '', `[Used in "${theme.themeName}"]\n${summaryLines.join('\n')}`);
          } catch (e) {
            console.warn('PackOrchestrator: failed to record theme memory', e);
          }
        }

        plan.completedThemes++;
        log('📊', isRu
          ? `Прогресс: ${plan.completedThemes}/${plan.totalThemes} тем залочено`
          : `Progress: ${plan.completedThemes}/${plan.totalThemes} themes locked`);
      }
    }

    // ═══════ PHASE 4: ASSEMBLE PACK ═════════════════════════════════════════

    log('🔧', isRu ? 'Собираю финальный пак...' : 'Assembling final pack...');
    const pack = this.assemblePack(plan);
    pack.sessionId = config.sessionId;

    // ═══════ PHASE 4: SINGLE PACK REVIEW ════════════════════════════════════

    let reviewReport: ReviewReport | undefined;
    if (config.useReviewer) {
      reviewReport = await this.reviewer.reviewPack(pack, config, config.prompt, log, plan.researchFacts);
    }

    // ═══════ PHASE 5: MEDIA GENERATION ══════════════════════════════════════

    log('🎬', isRu ? 'Генерация медиа-контента...' : 'Generating media assets...');
    await this.media.generateMediaAssets(pack, config, log, plan.usedMediaUrls);
    this.media.enrichAndMatchFiles(pack, localFiles);

    // ═══════ PHASE 6: POST-MEDIA REVIEW (optional) ══════════════════════════

    if (config.useReviewer && config.useLlmMediaAnalysis) {
      log('🎬', isRu ? 'Reviewer: проверяю медиа-ссылки...' : 'Reviewer: checking media URLs...');
      const postIssues = await this.reviewer.runPostMediaCheck(pack, config, this.media, log);
      if (reviewReport) {
        reviewReport.issues.push(...postIssues);
      }
    }

    // ═══════ PHASE 7: REPORT ═══════════════════════════════════════════════

    reviewReport = finalizeReview(pack, config, reviewReport);
    const totalQ = pack.rounds.reduce((a, r) => a + r.themes.reduce((b, t) => b + t.questions.length, 0), 0);
    const ready = !reviewReport || reviewReport.approved;
    log(ready ? '🎉' : '⚠️', isRu
      ? `${ready ? 'Готово' : 'Проверьте черновик'}. Раундов: ${pack.rounds.length}, вопросов: ${totalQ}`
      : `${ready ? 'Done' : 'Review draft'}. ${pack.rounds.length} rounds, ${totalQ} questions`);

    return { pack, reviewReport };
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────

  /**
   * Assembles a GeneratedPack from the completed GenerationPlan.
   */
  private assemblePack(plan: GenerationPlan): GeneratedPack {
    const rounds: DraftRound[] = plan.rounds.map(rp => {
      // Retain failed slots so repair targets the requested topic.
      const themes: DraftTheme[] = rp.themes.map(t => ({
        themeName: t.themeName,
        questions: t.questions ?? [],
      }));

      return {
        roundName: rp.roundName,
        isFinal: Boolean(rp.isFinal),
        themes,
      };
    });

    return {
      packageName: plan.packName,
      rounds,
    };
  }

  /**
   * Rebuilds the usedAnswers set from all locked themes in the plan.
   */
  private refreshUsedAnswers(plan: GenerationPlan, preservedAnswers: Set<string> = new Set()): void {
    plan.usedAnswers.clear();
    for (const answer of preservedAnswers) {
      plan.usedAnswers.add(answer);
    }
    for (const round of plan.rounds) {
      for (const theme of round.themes) {
        if (theme.questions) {
          for (const q of theme.questions) {
            plan.usedAnswers.add(DuplicateDetector.normalize(q.answer));
          }
        }
      }
    }
  }
}
