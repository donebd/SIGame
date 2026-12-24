/**
 * PlanTypes — types for the Plan-and-Execute generation pipeline.
 *
 * The plan is an in-memory structure that drives iterative, per-theme
 * question generation with deduplication guarantees.
 */

import { DraftQuestion, ReviewIssue } from './types';

// ─── Task Status ─────────────────────────────────────────────────────────────

/** Lifecycle state of a single ThemeTask in the generation plan. */
export type TaskStatus = 'pending' | 'generating' | 'reviewing' | 'locked' | 'failed';

/** Gameplay archetype for a theme in the plan. */
export type ThemeArchetype = 'standard' | 'visual' | 'audio' | 'video' | 'quotes' | 'select';

// ─── Theme Task ──────────────────────────────────────────────────────────────

/** One theme in the plan — the atomic unit of generation and review. */
export interface ThemeTask {
  roundIndex: number;
  themeIndex: number;
  themeName: string;
  /** Short concept description from PlanAgent — guides the ThemeGenerator. */
  concept: string;
  /** Theme gameplay archetype (standard, visual, audio, video, quotes, select). */
  archetype?: ThemeArchetype;
  /** Pre-allocated candidate answers/entities for this theme to prevent cross-theme overlap. */
  candidateAnswers?: string[];
  /** True if this theme belongs to the Final Round (generates 1 final question instead of N). */
  isFinalQuestion?: boolean;
  status: TaskStatus;
  /** How many review iterations have been performed. */
  reviewIterations: number;
  /** Generated questions (populated after execute phase). */
  questions?: DraftQuestion[];
  /** Issues from the last review iteration (for UI display and retry logic). */
  lastReviewIssues?: ReviewIssue[];
}

// ─── Round Plan ──────────────────────────────────────────────────────────────

/** One round in the plan. */
export interface RoundPlan {
  roundIndex: number;
  roundName: string;
  /** Concept that unifies all themes in this round. */
  concept: string;
  /** Explicit final-round marker (theme-banning round with 1 question per theme). */
  isFinal?: boolean;
  themes: ThemeTask[];
}

// ─── Generation Plan ─────────────────────────────────────────────────────────

/** Full in-memory plan for pack generation. */
export interface GenerationPlan {
  packName: string;
  topic: string;
  language: 'ru' | 'en';
  rounds: RoundPlan[];
  /** Research facts from ResearchAgent (shared across all themes). */
  researchFacts: string;
  /** All answers already used — for deduplication during generation. */
  usedAnswers: Set<string>;
  /** All media URLs already used — for media deduplication across themes. */
  usedMediaUrls: Set<string>;
  /** Progress tracking. */
  totalThemes: number;
  completedThemes: number;
}

// ─── Guard Review Result ─────────────────────────────────────────────────────

/** Result from the plan-level guard review. */
export interface PlanReviewResult {
  approved: boolean;
  /** Feedback for PlanAgent to revise the plan if not approved. */
  feedback: string;
}

// ─── Theme Review Result ─────────────────────────────────────────────────────

/** Result from the iterative per-theme review. */
export interface ThemeReviewResult {
  /** true = reviewer approved, theme is locked. */
  approved: boolean;
  /** How many review iterations were used. */
  iterations: number;
  /** Remaining issues after final iteration (if not approved). */
  issues: ReviewIssue[];
  /** Final version of questions (may have been modified by auto-fixes). */
  questions: DraftQuestion[];
}
