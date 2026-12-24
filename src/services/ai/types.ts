import { QuestionType } from '../../types';

export interface GeneratorConfig {
  providerText: 'mock' | 'gemini' | 'openai' | 'custom' | 'anthropic' | 'openrouter';
  modelName: string;
  apiKey: string;
  customEndpoint?: string;
  providerImages: 'unsplash' | 'gemini-imagen' | 'openai-dalle' | 'openrouter-images' | 'none';
  openrouterImageModel?: string;
  providerAudio: 'search' | 'openrouter-audio';
  openrouterAudioModel?: string;
  providerVideo: 'search' | 'openrouter-video';
  openrouterVideoModel?: string;
  imageApiKey?: string;
  prompt: string;
  roundsCount: number;
  themesCount: number;
  questionsCount: number;
  language: 'ru' | 'en';
  /** Whether Stage 1 (Research Agent + Fact Review screen) is enabled. */
  useResearch?: boolean;
  useSearch?: boolean;
  useWikipedia?: boolean;
  /** Whether Perplexity AI Search (via OpenRouter Sonar or direct Perplexity API key) is enabled. */
  usePerplexity?: boolean;
  /** Optional direct Perplexity API key (pplx-...). When omitted, uses OpenRouter key if providerText === 'openrouter'. */
  perplexityApiKey?: string;
  /** Whether URL Reader (read_url) tool is enabled during research. */
  useUrlReader?: boolean;
  /** Whether tools (Wikipedia/WebSearch/UrlReader) are also used during Stage 3 per-theme generation. */
  useToolsInThemeGen?: boolean;
  /** Whether external fact-checking (FactVerifier) runs during Stage 4 Review. */
  useFactCheck?: boolean;
  /** Pre-approved facts from the Review stage — skips researchTopic() if provided. */
  presetFacts?: string;
  /** Pre-approved/edited GenerationPlan from the interactive Review checkpoint — skips PlanAgent.buildPlan() if provided. */
  presetPlan?: import('./PlanTypes').GenerationPlan;
  useReviewer?: boolean;
  useLlmMediaAnalysis?: boolean;
  maxReviewIterations?: number;
  autonomousReview?: boolean;
  maxResearchSteps?: number;
  disableAudio?: boolean;
  disableVideo?: boolean;
  /** Whether to append a SIGame Final Round (theme-banning round with 1 question per theme). */
  includeFinalRound?: boolean;
  /** Generation mode: 'one-shot' for single LLM call (fast), 'plan-and-execute' for iterative per-theme generation (quality). */
  generationMode?: 'one-shot' | 'plan-and-execute';
  /** API key for Brave Search (optional, enables high-quality web search in agentic research). */
  searchApiKey?: string;
  /** Optional API key for Jina Reader (r.jina.ai) when reading external URLs without local dev server. */
  jinaApiKey?: string;
  /** Unique session ID for development logging. */
  sessionId?: string;
}

export interface DraftQuestion {
  id: string;
  score: number;
  type: QuestionType;
  question: string;
  answer: string;
  choices?: string[];
  mediaUrl?: string;
  answerMediaUrl?: string;
  specialType?: 'none' | 'cat' | 'auction' | 'secret' | 'sponsored';
  specialDescription?: string;
  catTheme?: string;
  catCost?: string;
  selectionMode?: string;
  specialRawTypeName?: string;
  alternateAnswers?: string[];
  comments?: string;
  sources?: string[];
  factCheck?: {
    status: 'confirmed' | 'contradicted' | 'unverified';
    evidenceQuote?: string;
    sourceUrl?: string;
    checkedAt?: string;
    notes?: string;
  };
  attachedFileName?: string;
  attachedAnswerFileName?: string;
  missingAttachment?: boolean;
  localFile?: File;
  localAnswerFile?: File;
  originalFiles?: any;
}

export interface DraftTheme {
  themeName: string;
  questions: DraftQuestion[];
}

export interface DraftRound {
  roundName: string;
  themes: DraftTheme[];
  /** Explicit final-round marker. Names are not semantic metadata. */
  isFinal?: boolean;
}

export interface GeneratedPack {
  packageName: string;
  rounds: DraftRound[];
  sessionId?: string;
}

/** Base64-encoded image for multimodal API calls. */
export interface Base64Image {
  name: string;
  mimeType: string;
  base64: string;
}

/** Lightweight file descriptor passed to providers (no binary data). */
export interface FileInfo {
  name: string;
  size: number;
  type: string;
}

/** Progress callback used throughout generation pipeline. */
export type ProgressLogger = (emoji: string, message: string) => void;

// ---------------------------------------------------------------------------
// Reviewer Agent types
// ---------------------------------------------------------------------------

export type ReviewLayer = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type ReviewSeverity = 'high' | 'low' | 'info';

/** A single issue found by the Reviewer Agent. */
export interface ReviewIssue {
  /** Which review layer detected this issue. */
  layer: ReviewLayer;
  severity: ReviewSeverity;
  roundIndex?: number;
  themeIndex?: number;
  questionIndex?: number;
  /** Human-readable description in the pack's language. */
  description: string;
  autoFixed: boolean;
  unverified?: boolean;
  correctedQuestion?: string;
  correctedAnswer?: string;
  correctedChoices?: string[];
}

/** Aggregated result returned by ReviewerAgent.reviewPack(). */
export interface ReviewReport {
  /** Approval requires no unresolved high-severity issues or unverified answers. */
  approved: boolean;
  issues: ReviewIssue[];
  totalFixed: number;
  totalRemaining: number;
  /** How many correction iterations were performed before early-exit or limit. */
  iterationsUsed: number;
  /** The updated pack. */
  pack?: GeneratedPack;
}
