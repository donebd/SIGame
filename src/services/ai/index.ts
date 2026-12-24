// Barrel export for src/services/ai/
// Consumers: import { AiGeneratorService, GeneratorConfig, ... } from './ai'

export type {
  GeneratorConfig,
  DraftQuestion,
  DraftTheme,
  DraftRound,
  GeneratedPack,
  Base64Image,
  FileInfo,
  ProgressLogger,
  ReviewIssue,
  ReviewReport,
  ReviewLayer,
  ReviewSeverity,
} from './types';

export { PromptBuilder } from './PromptBuilder';
export type { PackPromptParams, ThemePromptParams } from './PromptBuilder';

export { ResearchAgent } from './ResearchAgent';
export { MediaService } from './MediaService';
export { MockGeneratorService } from './MockGeneratorService';
export { ReviewerAgent } from './ReviewerAgent';
export { FactVerifier } from './FactVerifier';
export type { VerifyResult } from './FactVerifier';

export { createProvider } from './providers';
export type { ILlmProvider } from './providers';

// Agent tool-use system
export { AgentOrchestrator } from './AgentOrchestrator';
export type { AgentTask, AgentResult } from './AgentOrchestrator';
export { ToolRegistry, ResultCache } from './tools';
export type { ToolDeclaration, ToolCall, ChatMessage, LlmResponse, ITool } from './tools';
