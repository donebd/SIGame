/**
 * File type detection utilities
 */

import { QuestionType } from '../types/index';

/**
 * Detect question type from files
 */
export function detectQuestionType(files: File[]): QuestionType {
  const fileNames = files.map((f) => f.name.toLowerCase());
  
  // Question-specific media (excluding answer media)
  const qAudio = files.filter((f) => /\.(mp3|wav|ogg|m4a|flac|aac|wma)$/i.test(f.name) && !f.name.toLowerCase().startsWith('answer'));
  const qVideo = files.filter((f) => /\.(mp4|webm|avi|mov|mkv|m4v|3gp)$/i.test(f.name) && !f.name.toLowerCase().startsWith('answer'));
  const qImages = files.filter((f) => /\.(jpg|jpeg|png|webp|jpe|gif|bmp|svg)$/i.test(f.name) && !f.name.toLowerCase().startsWith('answer'));

  const hasQuestion = fileNames.includes('question.txt');

  // Mashup: audio + 2+ images, no question.txt
  if (qAudio.length > 0 && qImages.length >= 2 && !hasQuestion) return 'mashup';
  
  // Video: has question video
  if (qVideo.length > 0) return 'video';
  
  // Audio: has question audio
  if (qAudio.length > 0) return 'audio';

  // Image: has question image
  if (qImages.length > 0) return 'image';
  
  // Default to text (which supports text questions and text questions with images)
  return 'text';
}

/**
 * Find audio file in files array
 */
export function findAudioFile(files: File[]): File | undefined {
  return files.find((f) => /\.(mp3|wav|ogg|m4a|flac|aac|wma)$/i.test(f.name));
}

/**
 * Find video file in files array
 */
export function findVideoFile(files: File[]): File | undefined {
  return files.find((f) => /\.(mp4|webm|avi|mov|mkv|m4v|3gp)$/i.test(f.name));
}

/**
 * Find image files in files array
 */
export function findImageFiles(files: File[]): File[] {
  return files.filter((f) => /\.(jpg|jpeg|png|webp|jpe|gif|bmp|svg)$/i.test(f.name));
}

/**
 * Find text file by name
 */
export function findTextFile(files: File[], fileName: string): File | undefined {
  return files.find((f) => f.name.toLowerCase() === fileName.toLowerCase());
}
