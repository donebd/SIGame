import { applyDraftQuestionMedia, getGeneratedRoundType } from '../src/services/CreatorPackCompiler';
import type { Question } from '../src/types';
import type { DraftQuestion } from '../src/services/ai/types';

function question(type: Question['type']): Question {
  return {
    id: 'q1', round: 'Round 1', type, category: 'Theme', score: 100, played: false,
  };
}

function draft(type: DraftQuestion['type'], mediaUrl: string): DraftQuestion {
  return { id: 'draft-q1', score: 100, type, question: 'Q', answer: 'A', mediaUrl };
}

describe('CreatorPackCompiler', () => {
  it('keeps generated rounds regular unless their name explicitly says final', () => {
    expect(getGeneratedRoundType({ isFinal: false })).toBe('regular');
    expect(getGeneratedRoundType({ isFinal: true })).toBe('final');
    // A name alone must never change the round semantics.
    expect(getGeneratedRoundType({ isFinal: undefined })).toBe('regular');
  });

  it('maps image media only to image fields', () => {
    const target = question('image');
    applyDraftQuestionMedia(target, draft('image', 'https://example.test/image.jpg'));

    expect(target.questionImageUrl).toBe('https://example.test/image.jpg');
    expect(target.audioUrl).toBeUndefined();
    expect(target.videoUrl).toBeUndefined();
  });

  it('maps audio and video media to both playback and question fields', () => {
    const audio = question('audio');
    applyDraftQuestionMedia(audio, draft('audio', 'https://example.test/audio.mp3'));
    expect(audio.questionAudioUrl).toBe('https://example.test/audio.mp3');
    expect(audio.audioUrl).toBe('https://example.test/audio.mp3');
    expect(audio.videoUrl).toBeUndefined();

    const video = question('video');
    applyDraftQuestionMedia(video, draft('video', 'https://example.test/video.mp4'));
    expect(video.questionVideoUrl).toBe('https://example.test/video.mp4');
    expect(video.videoUrl).toBe('https://example.test/video.mp4');
    expect(video.audioUrl).toBeUndefined();
  });
});
