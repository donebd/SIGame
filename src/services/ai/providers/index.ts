import { GeneratorConfig } from '../types';
import { ILlmProvider } from './ILlmProvider';
import { GeminiProvider } from './GeminiProvider';
import { OpenAiProvider } from './OpenAiProvider';
import { AnthropicProvider } from './AnthropicProvider';
import { OpenRouterProvider } from './OpenRouterProvider';

export { ILlmProvider } from './ILlmProvider';
export { BaseProvider } from './BaseProvider';
export { GeminiProvider } from './GeminiProvider';
export { OpenAiProvider } from './OpenAiProvider';
export { AnthropicProvider } from './AnthropicProvider';
export { OpenRouterProvider } from './OpenRouterProvider';

/**
 * Factory function — returns the appropriate ILlmProvider instance based on
 * config.providerText. Eliminates the if/else dispatch chain that previously
 * appeared in generatePack(), regenerateQuestion(), and generateAdditionalTheme().
 *
 * 'custom' maps to OpenAiProvider because custom endpoints are OpenAI-compatible.
 */
export function createProvider(config: Pick<GeneratorConfig, 'providerText'>): ILlmProvider {
  switch (config.providerText) {
    case 'gemini':
      return new GeminiProvider();
    case 'openai':
    case 'custom':
      return new OpenAiProvider();
    case 'anthropic':
      return new AnthropicProvider();
    case 'openrouter':
      return new OpenRouterProvider();
    default:
      throw new Error(`Unknown provider: ${(config as any).providerText}`);
  }
}
