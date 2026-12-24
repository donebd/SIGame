/**
 * ThemeGenerator — generates questions for a single theme in isolation.
 *
 * Uses the AgentOrchestrator for optional per-theme research (tool-calls).
 * For example, if the theme is "Продолжи строчку из песни", the agent
 * will search for actual song lyrics before generating questions.
 *
 * Each theme runs in its own LLM context — no cross-theme context pollution.
 */

import type { GeneratorConfig, DraftQuestion, ProgressLogger } from './types';
import type { GenerationPlan, ThemeTask } from './PlanTypes';
import { createProvider } from './providers';
import { AgentOrchestrator } from './AgentOrchestrator';
import { ToolRegistry } from './tools/ToolRegistry';
import { ResultCache } from './tools/ResultCache';
import { WikipediaTool } from './tools/WikipediaTool';
import { MediaWikiTool } from './tools/MediaWikiTool';
import { PerplexityTool } from './tools/PerplexityTool';
import { WebSearchTool } from './tools/WebSearchTool';
import { UrlReaderTool } from './tools/UrlReaderTool';
import { ImageSearchTool } from './tools/ImageSearchTool';
import { YouTubeTool } from './tools/YouTubeTool';
import { ITunesAudioTool } from './tools/ITunesAudioTool';
import { ImageSearchService } from './ImageSearchService';
import { YouTubeService } from './YouTubeService';
import { PromptBuilder } from './PromptBuilder';
import { extractFirstJSON } from './providers/BaseProvider';

export class ThemeGenerator {
  private readonly cache = new ResultCache();
  private readonly imageSearch = new ImageSearchService();
  private readonly youtubeSearch = new YouTubeService();

  /**
   * Generates questions for a single theme.
   *
   * If search/wikipedia/media tools are enabled, runs an agentic loop that can
   * perform additional research and media lookup specific to this theme before
   * generating the final set of questions.
   */
  async generateTheme(
    task: ThemeTask,
    plan: GenerationPlan,
    config: GeneratorConfig,
    log: ProgressLogger,
  ): Promise<DraftQuestion[]> {
    const isRu = config.language === 'ru';
    const qCount = task.isFinalQuestion ? 1 : (config.questionsCount || 5);

    log('🎯', isRu
      ? `Тема «${task.themeName}»: начинаю генерацию ${qCount} ${qCount === 1 ? 'финального вопроса' : 'вопросов'}...`
      : `Theme "${task.themeName}": generating ${qCount} question(s)...`);

    const availableTools = this.getTools(config, plan);
    if ((config.useToolsInThemeGen !== false) && availableTools.length > 0) {
      try {
        return await this.generateWithAgent(task, plan, config, log);
      } catch (e: any) {
        log('⚠️', isRu
          ? `Агентная генерация не удалась для «${task.themeName}»: ${e.message}. Переход к прямой генерации...`
          : `Agent generation failed for "${task.themeName}": ${e.message}. Falling back to direct generation...`);
      }
    }

    // Direct generation (no tool-use)
    return this.generateDirect(task, plan, config, log);
  }

  // ─── Private: Agentic generation (with tool-calls for per-theme research) ──

  private async generateWithAgent(
    task: ThemeTask,
    plan: GenerationPlan,
    config: GeneratorConfig,
    log: ProgressLogger,
  ): Promise<DraftQuestion[]> {
    const isRu = config.language === 'ru';
    const provider = createProvider(config);
    const registry = this.buildRegistry(config, plan);
    const orchestrator = new AgentOrchestrator(registry);

    const allowedTools = this.getTools(config, plan);

    log('🤖', isRu
      ? `Тема «${task.themeName}»: агентная генерация с инструментами [${allowedTools.join(', ')}]`
      : `Theme "${task.themeName}": agentic generation with tools [${allowedTools.join(', ')}]`);

    const { system, user } = PromptBuilder.buildThemeQuestionsGenerationPrompt(
      task, plan.researchFacts, plan.usedAnswers, config
    );

    const result = await orchestrator.run(provider, config, {
      systemPrompt: system,
      userPrompt: user,
      allowedTools,
      maxSteps: Math.min(config.maxResearchSteps || 10, 12),
    }, log);

    // Preserve any facts & media URLs discovered by tools during this theme's agentic loop
    // so FactVerifier knows about them AND fallback direct generation doesn't lose them!
    const validToolOutputs = result.toolLog
      .filter(entry => entry.fullResult && !/^(Error:|Notice:|No )/i.test(entry.fullResult))
      .map(entry => `[Tool ${entry.tool}(${JSON.stringify(entry.args)})]\n${entry.fullResult!.slice(0, 1200)}`);

    if (validToolOutputs.length > 0) {
      const discoveredBlock = `\n\n=== [Theme Research & Media for "${task.themeName}"] ===\n${validToolOutputs.join('\n\n')}`;
      plan.researchFacts += discoveredBlock;
    }

    // Parse questions from the agent's final output
    const questions = this.parseQuestions(result.content, task, config);

    if (questions.length > 0) {
      log('✅', isRu
        ? `Тема «${task.themeName}»: сгенерировано ${questions.length} вопросов за ${result.stepsUsed} шагов (${result.toolLog.length} tool calls)`
        : `Theme "${task.themeName}": generated ${questions.length} questions in ${result.stepsUsed} steps (${result.toolLog.length} tool calls)`);
      return questions;
    }

    // Agent returned text/notes instead of JSON — preserve its text and run a clean JSON pass!
    if (result.content && result.content.trim() && !result.content.trim().startsWith('{')) {
      plan.researchFacts += `\n[Agent Notes for "${task.themeName}"]: ${result.content.trim().slice(0, 1500)}`;
    }

    log('⚠️', isRu
      ? `Агент завершил поиск для «${task.themeName}», формирую финальный JSON вопросов с учётом найденных данных...`
      : `Agent finished research for "${task.themeName}", formatting final JSON with discovered data...`);
    return this.generateDirect(task, plan, config, log);
  }

  // ─── Private: Direct generation (single LLM call, no tools) ────────────────

  private async generateDirect(
    task: ThemeTask,
    plan: GenerationPlan,
    config: GeneratorConfig,
    log: ProgressLogger,
  ): Promise<DraftQuestion[]> {
    const isRu = config.language === 'ru';

    log('🤖', isRu
      ? `Тема «${task.themeName}»: прямая генерация (без инструментов)...`
      : `Theme "${task.themeName}": direct generation (no tools)...`);

    const { system, user } = PromptBuilder.buildThemeQuestionsGenerationPrompt(
      task, plan.researchFacts, plan.usedAnswers, config
    );

    const provider = createProvider(config);
    const raw = await provider.generateRaw(config, system, user, 'json');
    const questions = this.parseQuestions(raw, task, config);

    log('✅', isRu
      ? `Тема «${task.themeName}»: сгенерировано ${questions.length} вопросов`
      : `Theme "${task.themeName}": generated ${questions.length} questions`);

    return questions;
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private parseQuestions(
    raw: string,
    task: ThemeTask,
    config: GeneratorConfig,
  ): DraftQuestion[] {
    const qCount = task.isFinalQuestion ? 1 : (config.questionsCount || 5);
    const scores = task.isFinalQuestion ? [1000] : Array.from({ length: qCount }, (_, i) => (i + 1) * 100);

    try {
      const json = extractFirstJSON(raw);
      if (!json) return [];

      const parsed = JSON.parse(json);

      // Support both { questions: [...] } and direct array
      const questionsArray = Array.isArray(parsed) ? parsed : (parsed.questions || []);

      return questionsArray.slice(0, qCount).map((q: any, i: number) => ({
        id: `q-pe-${Math.random().toString(36).substr(2, 9)}`,
        score: q.score || scores[i] || (i + 1) * 100,
        type: q.type || 'text',
        question: q.question || '',
        answer: q.answer || '',
        specialType: q.specialType || 'none',
        choices: q.choices,
        mediaUrl: q.mediaUrl,
        answerMediaUrl: q.answerMediaUrl,
      }));
    } catch (e) {
      console.error('ThemeGenerator: Failed to parse questions JSON:', e);
      return [];
    }
  }

  private buildRegistry(config: GeneratorConfig, plan: GenerationPlan): ToolRegistry {
    const registry = new ToolRegistry();
    const isRu = config.language === 'ru';

    if (config.useWikipedia) {
      registry.register(new WikipediaTool(this.cache));
      registry.register(new MediaWikiTool(this.cache));
    }
    if (config.usePerplexity !== false) {
      const pplx = new PerplexityTool({
        perplexityApiKey: config.perplexityApiKey,
        providerText: config.providerText,
        mainApiKey: config.apiKey,
        customEndpoint: config.customEndpoint,
      }, this.cache);
      if (pplx.isAvailable()) {
        registry.register(pplx);
      }
    }
    if (config.useSearch) {
      registry.register(new WebSearchTool(config.searchApiKey || '', this.cache, config.jinaApiKey || ''));
    }
    if (config.useUrlReader !== false && (config.useSearch || config.useUrlReader)) {
      registry.register(new UrlReaderTool(this.cache, config.jinaApiKey || ''));
    }

    // Automatically attach Media-First search tools based on Stage 3 (Multimedia) settings!
    if (config.providerImages === 'unsplash') {
      const unsplashKey = config.imageApiKey && !config.imageApiKey.startsWith('sk-') ? config.imageApiKey : undefined;
      registry.register(new ImageSearchTool(this.imageSearch, unsplashKey, plan.usedMediaUrls, isRu));
    }
    if (!config.disableAudio && config.providerAudio === 'search') {
      registry.register(new ITunesAudioTool(plan.usedMediaUrls));
    }
    if ((!config.disableVideo && config.providerVideo === 'search') || (!config.disableAudio && config.providerAudio === 'search')) {
      registry.register(new YouTubeTool(this.youtubeSearch, plan.usedMediaUrls));
    }

    return registry;
  }

  private getTools(config: GeneratorConfig, plan: GenerationPlan): string[] {
    const tools: string[] = [];
    if (config.useWikipedia) {
      tools.push('wikipedia_search', 'fandom_search');
    }
    if (config.usePerplexity !== false) {
      const pplx = new PerplexityTool({
        perplexityApiKey: config.perplexityApiKey,
        providerText: config.providerText,
        mainApiKey: config.apiKey,
      }, this.cache);
      if (pplx.isAvailable()) {
        tools.push('perplexity_search');
      }
    }
    if (config.useSearch) {
      tools.push('web_search');
    }
    if (config.useUrlReader !== false && (config.useSearch || config.useUrlReader)) {
      tools.push('read_url');
    }

    // Media-First tools
    if (config.providerImages === 'unsplash') {
      tools.push('find_image');
    }
    if (!config.disableAudio && config.providerAudio === 'search') {
      tools.push('itunes_audio_search');
    }
    if ((!config.disableVideo && config.providerVideo === 'search') || (!config.disableAudio && config.providerAudio === 'search')) {
      tools.push('youtube_search');
    }

    return tools;
  }
}
