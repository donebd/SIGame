/**
 * PlanAgent — generates a high-level plan of rounds and themes for a pack.
 *
 * The plan is created in a single LLM call so the model itself ensures
 * themes don't overlap and round concepts are coherent.
 *
 * Usage:
 *   const agent = new PlanAgent();
 *   const plan = await agent.buildPlan(researchFacts, config, log);
 */

import type { GeneratorConfig, ProgressLogger } from './types';
import type { GenerationPlan, RoundPlan, ThemeTask, ThemeArchetype, PlanReviewResult } from './PlanTypes';
import { createProvider } from './providers';
import { extractFirstJSON } from './providers/BaseProvider';
import { PromptBuilder } from './PromptBuilder';

const VALID_ARCHETYPES = new Set<ThemeArchetype>(['standard', 'visual', 'audio', 'video', 'quotes', 'select']);

export class PlanAgent {
  /**
   * Generates a structured plan (rounds + themes with concepts, archetypes, and candidate answers) in a single LLM call.
   * Returns a GenerationPlan with no questions — only the skeleton.
   */
  async buildPlan(
    researchFacts: string,
    config: GeneratorConfig,
    log: ProgressLogger,
    fullPackContext?: any
  ): Promise<GenerationPlan> {
    const isRu = config.language === 'ru';

    log('📋', isRu
      ? `Формирую план пака: ${config.roundsCount} раундов × ${config.themesCount} тем...`
      : `Building pack plan: ${config.roundsCount} rounds × ${config.themesCount} themes...`);

    if (config.providerText === 'mock') {
      return this.buildMockPlan(researchFacts, config);
    }

    const { system, user } = PromptBuilder.buildPlanGenerationPrompt(researchFacts, config, fullPackContext);
    const provider = createProvider(config);
    const raw = await provider.generateRaw(config, system, user, 'json');

    const json = extractFirstJSON(raw);
    if (!json) {
      throw new Error(isRu
        ? 'Не удалось сгенерировать план пака — LLM вернул невалидный JSON.'
        : 'Failed to generate pack plan — LLM returned invalid JSON.');
    }

    const parsed = JSON.parse(json);
    const plan = this.parsePlan(parsed, researchFacts, config);

    // Log the generated plan structure
    for (const round of plan.rounds) {
      log('📋', isRu
        ? `Раунд ${round.roundIndex + 1}: «${round.roundName}» — ${round.themes.length} тем`
        : `Round ${round.roundIndex + 1}: "${round.roundName}" — ${round.themes.length} themes`);
      for (const theme of round.themes) {
        const archBadge = theme.archetype ? ` [${theme.archetype}]` : '';
        log('📋', isRu
          ? `  Тема ${theme.roundIndex + 1}.${theme.themeIndex + 1}: «${theme.themeName}»${archBadge} — ${theme.concept}`
          : `  Theme ${theme.roundIndex + 1}.${theme.themeIndex + 1}: "${theme.themeName}"${archBadge} — ${theme.concept}`);
      }
    }

    log('✅', isRu
      ? `План готов: ${plan.rounds.length} раундов, ${plan.totalThemes} тем`
      : `Plan ready: ${plan.rounds.length} rounds, ${plan.totalThemes} themes`);

    return plan;
  }

  /**
   * Revises a plan based on guard review feedback.
   * Re-generates the plan with additional constraints from the reviewer.
   */
  async revisePlan(
    plan: GenerationPlan,
    feedback: string,
    config: GeneratorConfig,
    log: ProgressLogger,
  ): Promise<GenerationPlan> {
    const isRu = config.language === 'ru';

    log('🔄', isRu
      ? `Корректирую план на основе ревью: ${feedback.substring(0, 80)}...`
      : `Revising plan based on review: ${feedback.substring(0, 80)}...`);

    const currentPlanJson = JSON.stringify({
      packageName: plan.packName,
      rounds: plan.rounds.map(r => ({
        roundName: r.roundName,
        concept: r.concept,
        themes: r.themes.map(t => ({
          themeName: t.themeName,
          concept: t.concept,
          archetype: t.archetype || 'standard',
          candidateAnswers: t.candidateAnswers || [],
        }))
      }))
    }, null, 2);

    const { system, user } = PromptBuilder.buildPlanRevisionPrompt(
      plan.researchFacts, config, currentPlanJson, feedback
    );

    const provider = createProvider(config);
    const raw = await provider.generateRaw(config, system, user, 'json');
    const json = extractFirstJSON(raw);
    if (!json) {
      log('⚠️', isRu ? 'Ревизия плана не удалась, оставляю исходный план' : 'Plan revision failed, keeping original');
      return plan;
    }

    try {
      const parsed = JSON.parse(json);
      const revised = this.parsePlan(parsed, plan.researchFacts, config);
      if (revised.totalThemes === 0) {
        log('⚠️', isRu ? 'Ревизия вернула пустой план, оставляю исходный' : 'Revision returned empty plan, keeping original');
        return plan;
      }
      return revised;
    } catch (e: any) {
      log('⚠️', isRu
        ? `Ошибка разбора ревизии: ${e.message}. Оставляю исходный план.`
        : `Revision parse error: ${e.message}. Keeping original plan.`);
      return plan;
    }
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────

  private buildMockPlan(researchFacts: string, config: GeneratorConfig): GenerationPlan {
    const isRu = config.language === 'ru';
    const roundsCount = config.roundsCount || 2;
    const themesCount = config.themesCount || 4;
    const archetypes: ThemeArchetype[] = ['standard', 'visual', 'audio', 'quotes', 'select'];
    const rounds: RoundPlan[] = [];
    let totalThemes = 0;

    for (let ri = 0; ri < roundsCount; ri++) {
      const themes: ThemeTask[] = [];
      for (let ti = 0; ti < themesCount; ti++) {
        const arch = archetypes[(ri + ti) % archetypes.length];
        themes.push({
          roundIndex: ri,
          themeIndex: ti,
          themeName: isRu ? `${config.prompt}: Тема ${ri + 1}.${ti + 1}` : `${config.prompt}: Theme ${ri + 1}.${ti + 1}`,
          concept: isRu ? `Вопросы по аспекту №${ti + 1} темы «${config.prompt}»` : `Questions on aspect #${ti + 1} of "${config.prompt}"`,
          archetype: arch,
          candidateAnswers: [],
          status: 'pending',
          reviewIterations: 0,
        });
        totalThemes++;
      }
      rounds.push({
        roundIndex: ri,
        roundName: isRu ? `Раунд ${ri + 1}` : `Round ${ri + 1}`,
        concept: isRu ? `Основные факты и история (Часть ${ri + 1})` : `Core facts and history (Part ${ri + 1})`,
        isFinal: false,
        themes,
      });
    }

    if (config.includeFinalRound) {
      const finalIdx = rounds.length;
      const finalThemesCount = Math.max(5, themesCount);
      const finalThemes: ThemeTask[] = [];
      for (let ti = 0; ti < finalThemesCount; ti++) {
        finalThemes.push({
          roundIndex: finalIdx,
          themeIndex: ti,
          themeName: isRu ? `Финальная тема ${ti + 1}` : `Final Theme ${ti + 1}`,
          concept: isRu ? `Финальный вопрос со ставкой по теме «${config.prompt}»` : `Final betting question on "${config.prompt}"`,
          archetype: 'standard',
          candidateAnswers: [],
          isFinalQuestion: true,
          status: 'pending',
          reviewIterations: 0,
        });
        totalThemes++;
      }
      rounds.push({
        roundIndex: finalIdx,
        roundName: isRu ? 'Финал' : 'Final Round',
        concept: isRu ? 'Отбрасывание тем (по 1 финальному вопросу в каждой теме)' : 'Theme banning (1 final question per theme)',
        isFinal: true,
        themes: finalThemes,
      });
    }

    return {
      packName: config.prompt || 'SIGame Pack',
      topic: config.prompt,
      language: config.language,
      rounds,
      researchFacts,
      usedAnswers: new Set(),
      usedMediaUrls: new Set(),
      totalThemes,
      completedThemes: 0,
    };
  }

  private parsePlan(
    parsed: any,
    researchFacts: string,
    config: GeneratorConfig,
  ): GenerationPlan {
    const rounds: RoundPlan[] = [];
    let totalThemes = 0;

    const rawRounds = parsed.rounds || [];
    for (let ri = 0; ri < rawRounds.length; ri++) {
      const rawRound = rawRounds[ri];
      const isFinalRound = rawRound.isFinal === true;
      const themes: ThemeTask[] = [];

      const rawThemes = rawRound.themes || [];
      for (let ti = 0; ti < rawThemes.length; ti++) {
        const rawT = rawThemes[ti] || {};
        let arch: ThemeArchetype = VALID_ARCHETYPES.has(rawT.archetype) ? rawT.archetype : 'standard';
        if (arch === 'audio' && config.disableAudio) arch = 'standard';
        if (arch === 'video' && config.disableVideo) arch = 'standard';
        if (arch === 'visual' && config.providerImages === 'none') arch = 'standard';

        const candidateAnswers = Array.isArray(rawT.candidateAnswers)
          ? rawT.candidateAnswers.map((a: any) => String(a || '').trim()).filter(Boolean)
          : [];

        themes.push({
          roundIndex: ri,
          themeIndex: ti,
          themeName: rawT.themeName || `Theme ${ti + 1}`,
          concept: rawT.concept || '',
          archetype: arch,
          candidateAnswers,
          isFinalQuestion: isFinalRound,
          status: 'pending',
          reviewIterations: 0,
        });
        totalThemes++;
      }

      rounds.push({
        roundIndex: ri,
        roundName: rawRound.roundName || (isFinalRound ? (config.language === 'ru' ? 'Финал' : 'Final Round') : `Round ${ri + 1}`),
        concept: rawRound.concept || '',
        isFinal: isFinalRound,
        themes,
      });
    }

    return {
      packName: parsed.packageName || config.prompt,
      topic: config.prompt,
      language: config.language,
      rounds,
      researchFacts,
      usedAnswers: new Set(),
      usedMediaUrls: new Set(),
      totalThemes,
      completedThemes: 0,
    };
  }
}
