import type { Question } from '../types';
import type { DraftQuestion, DraftRound } from './ai/types';

/**
 * AI generation produces ordinary rounds unless an explicit final-round flag
 * is present. A round name is presentation text and carries no semantics.
 */
export function getGeneratedRoundType(round: Pick<DraftRound, 'isFinal'>): 'regular' | 'final' {
  return round.isFinal === true ? 'final' : 'regular';
}

/** Map a draft question's single media URL to the matching game fields. */
export function applyDraftQuestionMedia(target: Question, draft: DraftQuestion): void {
  if (!draft.mediaUrl) return;

  switch (draft.type) {
    case 'image':
      target.questionImageUrl = draft.mediaUrl;
      break;
    case 'audio':
      target.questionAudioUrl = draft.mediaUrl;
      target.audioUrl = draft.mediaUrl;
      break;
    case 'video':
      target.questionVideoUrl = draft.mediaUrl;
      target.videoUrl = draft.mediaUrl;
      break;
  }
}
