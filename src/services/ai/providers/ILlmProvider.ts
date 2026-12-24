import { GeneratorConfig, Base64Image, FileInfo } from '../types';
import type { ChatMessage, ToolDeclaration, LlmResponse } from '../tools/types';

/**
 * Contract that every LLM provider must implement.
 * Separates provider-specific API logic from orchestration concerns.
 */
export interface ILlmProvider {
  /**
   * Full structured pack generation with files context and optional research facts.
   * Returns the raw text response from the model (to be parsed as JSON).
   */
  generatePack(
    config: GeneratorConfig & { _researchFacts?: string },
    base64Images: Base64Image[],
    filesList: FileInfo[]
  ): Promise<string>;

  /**
   * Raw system+user prompt call.
   * Used for single-card copilot, theme generation, and LLM research fallback.
   */
  generateRaw(config: GeneratorConfig, system: string, user: string, responseFormat?: 'text' | 'json'): Promise<string>;

  /**
   * Agentic tool-use call with structured chat messages and tool declarations.
   * Used by AgentOrchestrator for the research loop where LLM decides which tools to call.
   *
   * The provider maps our generic ToolDeclaration[] to its native format
   * (e.g. OpenAI `tools`, Gemini `functionDeclarations`, Anthropic `tools`).
   */
  generateWithTools(
    config: GeneratorConfig,
    messages: ChatMessage[],
    tools: ToolDeclaration[],
  ): Promise<LlmResponse>;
}
