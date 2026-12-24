export type QuestionType = 'mashup' | 'audio' | 'video' | 'text' | 'select' | 'image';

/** Unified special-question type used by PackDocument and Studio drafts. */
export type CanonicalSpecialType = 'none' | 'cat' | 'auction' | 'secret' | 'sponsored';

/** Legacy game-engine special type used by src/types/index.ts. */
export type LegacySpecialType = 'cat' | 'bet' | 'auction' | 'special' | null;

export type AssetSlot =
  | 'audio'
  | 'video'
  | 'music'
  | 'text'
  | 'questionImage'
  | 'questionAudio'
  | 'questionVideo'
  | 'answerImage'
  | 'answerAudio'
  | 'answerVideo';

export const ALL_ASSET_SLOTS: readonly AssetSlot[] = [
  'audio',
  'video',
  'music',
  'text',
  'questionImage',
  'questionAudio',
  'questionVideo',
  'answerImage',
  'answerAudio',
  'answerVideo',
];

export type FactCheckStatus = 'confirmed' | 'contradicted' | 'unverified';

export interface PackFactCheck {
  status: FactCheckStatus;
  evidenceQuote?: string;
  sourceUrl?: string;
  checkedAt?: string;
  notes?: string;
}

export interface PackSpecial {
  type: CanonicalSpecialType;
  /** Target theme name for 'cat' / bagcat questions. */
  theme?: string;
  /** Price or cost string for 'cat' / bagcat questions. */
  cost?: string;
  /** Selection mode for 'secret' questions ('current' | 'exceptCurrent' | 'any' | custom). */
  selectionMode?: string;
  /** Display description (also preserved from legacy special.txt / game state). */
  description?: string;
  /** Raw XML attributes/params for lossless round-trip of unknown special types. */
  rawTypeName?: string;
  rawXml?: string;
}

export type AssetRef =
  | {
      kind: 'blob';
      hash: string;
      /** Original filename (used for spoiler checks and preserving extension). */
      originalName?: string;
    }
  | {
      kind: 'url';
      url: string;
      originalName?: string;
    };

export interface PackAsset {
  hash: string;
  bytes: Uint8Array;
  mimeType: string;
  extension: string;
  originalName: string;
  sizeBytes: number;
  /** Optional duration in seconds (populated by media inspection when known). */
  durationSec?: number;
}

export type PackAssetStore = Record<string, PackAsset>;

export interface PackMeta {
  id: string;
  packageName: string;
  version?: string;
  date?: string;
  difficulty?: number;
  language?: string;
  xmlns?: string;
  authors?: string[];
  comments?: string;
  tags?: string[];
  logoRef?: AssetRef;
  /** Extra XML attributes on <package> not covered above. */
  extraAttrs?: Record<string, string>;
  /** Raw inner XML fragments (e.g., <info>, <global>) preserved verbatim for lossless export. */
  rawInfoXml?: string;
  rawExtraChildrenXml?: string[];
}

export interface PackQuestion {
  id: string;
  score: number;
  type: QuestionType;
  question?: string;
  answer?: string;
  /** Alternate accepted answers (<right><answer> entries beyond the first). */
  alternateAnswers?: string[];
  /** Multiple-choice options for 'select' questions. */
  choices?: string[];
  /** Sources list (<info><sources><source>). */
  sources?: string[];
  comments?: string;
  special?: PackSpecial;
  assets: Partial<Record<AssetSlot, AssetRef>>;
  factCheck?: PackFactCheck;
  locked?: boolean;
  lockReason?: string;
  /** Extra XML attributes/children preserved for lossless SIQ round-trip. */
  extraAttrs?: Record<string, string>;
  extraParamXml?: string[];
  extraChildrenXml?: string[];
  /** Preserve original raw content item text sequence for non-standard items (markers, say, etc.). */
  extraQuestionItems?: Array<{ type: string; text: string; attrs?: Record<string, string> }>;
  extraAnswerItems?: Array<{ type: string; text: string; attrs?: Record<string, string> }>;
  /** Non-empty flag when an imported draft lost a binary attachment. */
  missingAttachment?: boolean;
}

export interface PackTheme {
  id: string;
  themeName: string;
  concept?: string;
  comments?: string;
  locked?: boolean;
  lockReason?: string;
  questions: PackQuestion[];
  extraAttrs?: Record<string, string>;
  extraChildrenXml?: string[];
}

export interface PackRound {
  id: string;
  roundName: string;
  isFinal: boolean;
  concept?: string;
  comments?: string;
  locked?: boolean;
  lockReason?: string;
  themes: PackTheme[];
  extraAttrs?: Record<string, string>;
  extraChildrenXml?: string[];
}

export interface PackDocument {
  meta: PackMeta;
  rounds: PackRound[];
  assets: PackAssetStore;
}

export interface PackParseResult {
  doc: PackDocument;
  warnings: string[];
}

export type IssueSeverity = 'error' | 'warning' | 'info';

export type CheckCategory =
  | 'structure'
  | 'duplicates'
  | 'content'
  | 'spoilers'
  | 'fact_status'
  | 'media';

export interface PackIssue {
  code: string;
  category: CheckCategory;
  severity: IssueSeverity;
  targetId?: string;
  /** Human-readable path like "Round 1 / Theme / 300". */
  path?: string;
  message: string;
  fixable: boolean;
  suggestedFix?: string;
  relatedIds?: string[];
}

export interface PackStats {
  roundsCount: number;
  themesCount: number;
  questionsCount: number;
  finalRoundsCount: number;
  lockedCount: number;
  byType: Record<QuestionType, number>;
  bySpecial: Record<CanonicalSpecialType, number>;
  byFactStatus: Record<FactCheckStatus | 'unchecked', number>;
  scoreDistribution: Record<string, number>;
  media: {
    embeddedAssetsCount: number;
    embeddedTotalBytes: number;
    embeddedTotalMB: number;
    externalRefsCount: number;
    orphanAssetsCount: number;
    bySlot: Partial<Record<AssetSlot, number>>;
  };
  estimatedPlaytimeMinutes: number;
  estimatedPlaytimeBreakdown: {
    questionsSec: number;
    audioVideoSec: number;
    finalSec: number;
    totalSec: number;
  };
}

export interface PackOutlineQuestion {
  id: string;
  score: number;
  type: QuestionType;
  special?: CanonicalSpecialType;
  locked?: boolean;
  hasQuestionText: boolean;
  hasAnswerText: boolean;
  mediaSlots: AssetSlot[];
  externalSlots: AssetSlot[];
  factStatus: FactCheckStatus | 'unchecked';
}

export interface PackOutline {
  meta: Omit<PackMeta, 'rawInfoXml' | 'rawExtraChildrenXml'>;
  stats: PackStats;
  rounds: Array<{
    id: string;
    roundName: string;
    isFinal: boolean;
    locked?: boolean;
    themesCount: number;
    questionsCount: number;
    themes: Array<{
      id: string;
      themeName: string;
      locked?: boolean;
      questionsCount: number;
      scores: number[];
      questions: PackOutlineQuestion[];
    }>;
  }>;
}

export interface QuestionSelector {
  questionId?: string;
  round?: string;
  theme?: string;
  score?: number;
}

export interface SiqParseOptions {
  /** Guard against zip bombs (default: 5000 entries). */
  maxEntries?: number;
  /** Guard against zip bombs (default: 512 MB uncompressed). */
  maxUncompressedBytes?: number;
  /** Custom fallback package name if XML lacks name attr. */
  fallbackName?: string;
}

export interface SiqBuildOptions {
  /** Optional XML package ID override (preserves doc.meta.id by default). */
  overridePackageId?: string;
  /** Compression level 0-9 (default: 1 for fast builds, media is already compressed). */
  compressionLevel?: number;
}

export interface ValidateOptions {
  categories?: CheckCategory[];
  maxQuestionChars?: number;
  maxImageBytes?: number;
  maxVideoBytes?: number;
}

export interface StatsOptions {
  secondsPerQuestion?: number;
  secondsPerFinalTheme?: number;
  defaultMediaDurationSec?: number;
}

export type PackOpKind =
  | 'meta'
  | 'round'
  | 'theme'
  | 'question'
  | 'lock'
  | 'copy_from'
  | 'fact_check'
  | 'auto_fix';

export interface QuestionInput {
  id?: string;
  score?: number;
  type?: QuestionType;
  question?: string;
  answer?: string;
  alternateAnswers?: string[];
  choices?: string[];
  sources?: string[];
  comments?: string;
  special?: PackSpecial | null;
  factCheck?: PackFactCheck | null;
  locked?: boolean;
  lockReason?: string;
  /** Optional external URLs per asset slot (for inline authoring). */
  assetUrls?: Partial<Record<AssetSlot, string>>;
}

export interface ThemeInput {
  id?: string;
  themeName: string;
  concept?: string;
  comments?: string;
  locked?: boolean;
  questions?: QuestionInput[];
}

export interface RoundInput {
  id?: string;
  roundName: string;
  isFinal?: boolean;
  concept?: string;
  comments?: string;
  locked?: boolean;
  themes?: ThemeInput[];
}

export interface PackOp {
  /** Optional client-assigned ID used for partial changeset apply. */
  opId?: string;
  kind: PackOpKind;
  action?: string;
  overrideLock?: boolean;

  // Target selectors
  targetId?: string;
  targetIds?: string[];
  targetType?: 'round' | 'theme' | 'question';
  roundId?: string;
  roundName?: string;
  themeId?: string;
  themeName?: string;
  questionId?: string;
  selector?: QuestionSelector;

  // meta fields
  packageName?: string;
  authors?: string[];
  difficulty?: number;
  comments?: string;
  language?: string;
  tags?: string[];
  date?: string;

  // round / theme / question payloads
  isFinal?: boolean;
  concept?: string;
  index?: number;
  orderedIds?: string[];
  round?: RoundInput;
  theme?: ThemeInput;
  themes?: ThemeInput[];
  question?: QuestionInput;
  questions?: QuestionInput[];
  patch?: Partial<QuestionInput>;

  // move / merge / split / reprice
  destRoundId?: string;
  destThemeId?: string;
  mergeIntoThemeId?: string;
  newThemeName?: string;
  questionIds?: string[];
  strategy?: 'linear_100' | 'round_multiplier' | 'custom_scores';
  step?: number;
  multiplier?: number;
  scores?: number[];

  // lock
  locked?: boolean;
  reason?: string;

  // copy_from
  sourcePackId?: string;

  // fact_check
  status?: FactCheckStatus;
  evidenceQuote?: string;
  sourceUrl?: string;
  notes?: string;

  // auto_fix
  fixes?: Array<
    | 'whitespace'
    | 'sync_types'
    | 'orphans'
    | 'select_choices'
    | 'duplicate_scores'
    | 'empty_containers'
    | 'exact_duplicates'
  >;
}

export interface OpDiffEntry {
  opId: string;
  kind: PackOpKind;
  action?: string;
  summary: string;
  targetId?: string;
  before?: unknown;
  after?: unknown;
}

export interface PackChangeset {
  changesetId: string;
  packId: string;
  baseRevision: number;
  label?: string;
  createdAt: string;
  ops: Array<PackOp & { opId: string }>;
}

export interface ChangesetPreview {
  changesetId: string;
  packId: string;
  baseRevision: number;
  currentRevision: number;
  stale: boolean;
  entries: OpDiffEntry[];
  errors: string[];
  issuesBeforeCount: number;
  issuesAfterCount: number;
  fixedIssues: PackIssue[];
  newIssues: PackIssue[];
  playtimeBeforeMin: number;
  playtimeAfterMin: number;
}

export interface HistoryEntry {
  revision: number;
  label: string;
  timestamp: string;
  isCheckpoint: boolean;
  checkpointName?: string;
}

export interface PackSessionSummary {
  packId: string;
  packageName: string;
  sourcePath?: string;
  revision: number;
  dirty: boolean;
  roundsCount: number;
  themesCount: number;
  questionsCount: number;
  stagedChangesetsCount: number;
}
