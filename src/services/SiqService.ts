import JSZip from 'jszip';
import {
  ALL_ASSET_SLOTS,
  buildSiqBytes,
  createEntityId,
  exportPackToFolderEntries,
  getExtensionFromName,
  getMimeFromExtension,
  isDirectMediaUrl,
  parseSiqBytes,
  sha256Bytes,
  type AssetRef,
  type AssetSlot,
  type CanonicalSpecialType,
  type PackDocument,
  type PackQuestion,
  type PackRound,
  type PackTheme,
} from '@sigame/pack-core';
import { FileStorage, Question, SpecialType } from '../types';

function toLegacySpecialType(type: CanonicalSpecialType | undefined): SpecialType {
  switch (type) {
    case 'cat': return 'cat';
    case 'sponsored': return 'bet';
    case 'auction': return 'auction';
    case 'secret': return 'special';
    default: return null;
  }
}

function toCanonicalSpecialType(type: SpecialType | undefined): CanonicalSpecialType {
  switch (type) {
    case 'cat': return 'cat';
    case 'bet': return 'sponsored';
    case 'auction': return 'auction';
    case 'special': return 'secret';
    default: return 'none';
  }
}

async function readFileBytes(file: File | Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file bytes'));
    reader.readAsArrayBuffer(file);
  });
}

function blobBytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Browser adapter over @sigame/pack-core.
 * Owns browser-only File and URL.createObjectURL conversions while delegating
 * parsing, XML serialization, and folder exports to the shared zero-DOM core.
 */
export class SiqService {
  /**
   * Parse .siq file and convert to GameState questions + browser FileStorage.
   */
  async parseSiq(
    file: File
  ): Promise<{
    questions: Question[];
    fileStorage: FileStorage;
    roundTypes: Record<string, 'regular' | 'final'>;
    packageName?: string;
  }> {
    const rawBytes = await readFileBytes(file);
    const { doc, warnings } = await parseSiqBytes(rawBytes, {
      fallbackName: file.name.replace(/\.siq$/i, '') || 'SIGame Package',
    });

    for (const warning of warnings) {
      console.warn(`SiqService: ${warning}`);
    }

    const questions: Question[] = [];
    const fileStorage: FileStorage = {};
    const roundTypes: Record<string, 'regular' | 'final'> = {};

    const toBrowserFile = (ref: AssetRef | undefined): File | undefined => {
      if (!ref || ref.kind !== 'blob') return undefined;
      const asset = doc.assets[ref.hash];
      if (!asset) return undefined;
      const fileName = ref.originalName || asset.originalName || `${ref.hash.slice(0, 8)}.${asset.extension}`;
      const mimeType = asset.mimeType || getMimeFromExtension(fileName);
      return new File([blobBytesToArrayBuffer(asset.bytes)], fileName, { type: mimeType });
    };

    const toMediaUrl = (ref: AssetRef | undefined, browserFile: File | undefined): string | undefined => {
      if (browserFile) return URL.createObjectURL(browserFile);
      if (ref?.kind === 'url') return ref.url;
      return undefined;
    };

    for (const round of doc.rounds) {
      roundTypes[round.roundName] = round.isFinal ? 'final' : 'regular';

      for (const theme of round.themes) {
        for (const q of theme.questions) {
          const isMashup = q.type === 'mashup';
          const storageEntry: FileStorage[string] = {};
          const slotFiles: Partial<Record<AssetSlot, File>> = {};

          for (const slot of ALL_ASSET_SLOTS) {
            const f = toBrowserFile(q.assets[slot]);
            if (f) {
              slotFiles[slot] = f;
              storageEntry[slot] = f;
            }
          }

          if (Object.keys(storageEntry).length > 0) {
            fileStorage[q.id] = storageEntry;
          }

          const qAudioFile = slotFiles.questionAudio || slotFiles.audio;
          const qVideoFile = slotFiles.questionVideo || slotFiles.video;
          const mainAudioRef = q.assets.questionAudio || q.assets.audio;
          const mainVideoRef = q.assets.questionVideo || q.assets.video;

          questions.push({
            id: q.id,
            round: round.roundName,
            category: theme.themeName,
            score: q.score,
            played: false,
            type: q.type,
            question: isMashup ? undefined : q.question,
            answer: q.answer ?? '',
            answerOptions: q.choices && q.choices.length > 0 ? q.choices : undefined,
            specialType: toLegacySpecialType(q.special?.type),
            specialDescription: q.special?.description ?? '',
            catTheme: q.special?.theme,
            catCost: q.special?.cost,
            selectionMode: q.special?.selectionMode,
            specialRawTypeName: q.special?.rawTypeName,
            alternateAnswers: q.alternateAnswers && q.alternateAnswers.length > 0 ? [...q.alternateAnswers] : undefined,
            comments: q.comments,
            sources: q.sources && q.sources.length > 0 ? [...q.sources] : undefined,
            factCheck: q.factCheck ? { ...q.factCheck } : undefined,

            questionImageUrl: isMashup ? undefined : toMediaUrl(q.assets.questionImage, slotFiles.questionImage),
            questionAudioUrl: isMashup ? undefined : toMediaUrl(mainAudioRef, qAudioFile),
            questionVideoUrl: isMashup ? undefined : toMediaUrl(mainVideoRef, qVideoFile),

            answerImageUrl: toMediaUrl(q.assets.answerImage, slotFiles.answerImage),
            answerAudioUrl: toMediaUrl(q.assets.answerAudio, slotFiles.answerAudio),
            answerVideoUrl: toMediaUrl(q.assets.answerVideo, slotFiles.answerVideo),

            audioUrl: isMashup
              ? toMediaUrl(q.assets.audio, slotFiles.audio)
              : toMediaUrl(mainAudioRef, qAudioFile),
            videoUrl: toMediaUrl(mainVideoRef, qVideoFile),
            audioFileName: isMashup ? slotFiles.audio?.name : qAudioFile?.name,
            videoFileName: qVideoFile?.name,

            previewMusic: isMashup ? toMediaUrl(q.assets.music, slotFiles.music) : undefined,
            previewText: isMashup ? toMediaUrl(q.assets.text, slotFiles.text) : undefined,
          });
        }
      }
    }

    return { questions, fileStorage, roundTypes, packageName: doc.meta.packageName };
  }

  private async toPackDocument(
    questions: Question[],
    fileStorage: FileStorage,
    packageName: string,
    roundTypes: Record<string, 'regular' | 'final'> = {}
  ): Promise<PackDocument> {
    const assets: PackDocument['assets'] = {};
    const roundMap = new Map<string, Map<string, PackQuestion[]>>();
    const roundOrder: string[] = [];

    const storeFile = async (file: File | undefined): Promise<AssetRef | undefined> => {
      if (!file) return undefined;
      const bytes = await readFileBytes(file);
      const hash = sha256Bytes(bytes);
      if (!assets[hash]) {
        const ext = getExtensionFromName(file.name) || 'bin';
        assets[hash] = {
          hash,
          bytes,
          mimeType: file.type && file.type !== 'application/octet-stream'
            ? file.type
            : getMimeFromExtension(ext),
          extension: ext,
          originalName: file.name,
          sizeBytes: bytes.length,
        };
      }
      return { kind: 'blob', hash, originalName: file.name };
    };

    for (const q of questions) {
      if (!roundMap.has(q.round)) {
        roundMap.set(q.round, new Map<string, PackQuestion[]>());
        roundOrder.push(q.round);
      }
      const themeMap = roundMap.get(q.round)!;
      if (!themeMap.has(q.category)) {
        themeMap.set(q.category, []);
      }

      const files = fileStorage[q.id] || {};
      const qAssets: PackQuestion['assets'] = {};

      for (const slot of ALL_ASSET_SLOTS) {
        const ref = await storeFile(files[slot]);
        if (ref) qAssets[slot] = ref;
      }

      // Preserve direct external URLs when no binary File is attached
      const setUrlIfDirect = (slot: AssetSlot, url: string | undefined) => {
        if (!qAssets[slot] && url && isDirectMediaUrl(url)) {
          qAssets[slot] = { kind: 'url', url: url.trim() };
        }
      };
      setUrlIfDirect('questionImage', q.questionImageUrl);
      setUrlIfDirect('questionAudio', q.questionAudioUrl || q.audioUrl);
      setUrlIfDirect('audio', q.audioUrl || q.questionAudioUrl);
      setUrlIfDirect('questionVideo', q.questionVideoUrl || q.videoUrl);
      setUrlIfDirect('video', q.videoUrl || q.questionVideoUrl);
      setUrlIfDirect('answerImage', q.answerImageUrl);
      setUrlIfDirect('answerAudio', q.answerAudioUrl);
      setUrlIfDirect('answerVideo', q.answerVideoUrl);

      const canonicalSpecial = toCanonicalSpecialType(q.specialType);
      const special: PackQuestion['special'] = canonicalSpecial !== 'none'
        ? {
            type: canonicalSpecial,
            theme: q.catTheme,
            cost: q.catCost,
            selectionMode: q.selectionMode,
            description: q.specialDescription,
            rawTypeName: q.specialRawTypeName,
          }
        : undefined;

      themeMap.get(q.category)!.push({
        id: q.id || createEntityId('q'),
        score: q.score,
        type: q.type,
        question: q.question,
        answer: q.answer,
        alternateAnswers: q.alternateAnswers && q.alternateAnswers.length > 0 ? [...q.alternateAnswers] : undefined,
        choices: q.answerOptions && q.answerOptions.length > 0 ? [...q.answerOptions] : undefined,
        comments: q.comments,
        sources: q.sources && q.sources.length > 0 ? [...q.sources] : undefined,
        factCheck: q.factCheck ? { ...q.factCheck } : undefined,
        special,
        assets: qAssets,
      });
    }

    const rounds: PackRound[] = roundOrder.map(roundName => {
      const themeMap = roundMap.get(roundName)!;
      const themes: PackTheme[] = Array.from(themeMap.entries()).map(([themeName, themeQuestions]) => ({
        id: createEntityId('t'),
        themeName,
        questions: themeQuestions.sort((a, b) => a.score - b.score),
      }));
      return {
        id: createEntityId('r'),
        roundName,
        isFinal: roundTypes[roundName] === 'final',
        themes,
      };
    });

    return {
      meta: {
        id: createEntityId('p'),
        packageName: packageName || 'SIGame Package',
        version: '4',
        date: new Date().toLocaleDateString('ru-RU'),
        difficulty: 5,
      },
      rounds,
      assets,
    };
  }

  /**
   * Build .siq file from questions and browser FileStorage.
   */
  async buildSiq(
    questions: Question[],
    fileStorage: FileStorage,
    packageName: string,
    roundTypes: Record<string, 'regular' | 'final'>
  ): Promise<Blob> {
    const doc = await this.toPackDocument(questions, fileStorage, packageName, roundTypes);
    const siqBytes = await buildSiqBytes(doc);
    return new Blob([blobBytesToArrayBuffer(siqBytes)], { type: 'application/zip' });
  }

  /**
   * Export loaded game as a lossless human-friendly folder structure ZIP.
   */
  async exportToFolderZip(
    questions: Question[],
    fileStorage: FileStorage,
    packageName: string,
    roundTypes: Record<string, 'regular' | 'final'> = {}
  ): Promise<Blob> {
    const doc = await this.toPackDocument(questions, fileStorage, packageName, roundTypes);
    const { entries } = exportPackToFolderEntries(doc);
    const zip = new JSZip();
    for (const [relPath, content] of entries.entries()) {
      zip.file(relPath, content);
    }
    return zip.generateAsync({ type: 'blob' });
  }
}
