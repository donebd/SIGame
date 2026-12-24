import { PromptBuilder } from '../src/services/ai/PromptBuilder';
import type { GeneratorConfig } from '../src/services/ai/types';
import type { ThemeTask } from '../src/services/ai/PlanTypes';

const task: ThemeTask = {
  roundIndex: 0, themeIndex: 0, themeName: 'Theme', concept: 'Concept',
  status: 'pending', reviewIterations: 0,
};

function config(overrides: Partial<GeneratorConfig> = {}): GeneratorConfig {
  return {
    providerText: 'openai', modelName: 'test', apiKey: 'key',
    providerImages: 'none', providerAudio: 'search', providerVideo: 'search',
    prompt: 'Topic', roundsCount: 1, themesCount: 1, questionsCount: 5,
    language: 'en', ...overrides,
  };
}

describe('theme generation prompt', () => {
  it('does not claim mandatory web research when tools are disabled', () => {
    const { system } = PromptBuilder.buildThemeQuestionsGenerationPrompt(
      task, '', new Set<string>(), config({ useSearch: false, useWikipedia: false })
    );
    expect(system).toContain('No research tools are available');
    expect(system).not.toContain('MANDATORY TOOL USAGE');
  });

  it('requests verification only when research tools are enabled', () => {
    const { system } = PromptBuilder.buildThemeQuestionsGenerationPrompt(
      task, '', new Set<string>(), config({ useWikipedia: true })
    );
    expect(system).toContain('use the available research tools');
  });
});
