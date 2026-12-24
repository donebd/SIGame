import { parseOptions } from './answerOptions';
import { sha256Bytes } from './hash';
import { createEntityId, StableIdGenerator } from './ids';
import { getExtensionFromName, getMimeFromExtension } from './magicBytes';
import type {
  AssetRef,
  AssetSlot,
  CanonicalSpecialType,
  PackDocument,
  PackFactCheck,
  PackMeta,
  PackParseResult,
  PackQuestion,
  PackRound,
  PackSpecial,
  PackTheme,
  QuestionType,
} from './types';
import { decodeUtf8, encodeUtf8 } from './utf8';
import { sanitizeFileNameSegment } from './xml';

interface SerializedAssetMeta {
  slot: AssetSlot;
  kind: 'blob' | 'url';
  fileName?: string;
  url?: string;
  originalName?: string;
  durationSec?: number;
}

interface QuestionMetaFile {
  id?: string;
  themeId?: string;
  themeName?: string;
  score?: number;
  type?: QuestionType;
  alternateAnswers?: string[];
  sources?: string[];
  comments?: string;
  special?: PackSpecial;
  factCheck?: PackFactCheck;
  locked?: boolean;
  lockReason?: string;
  assets?: SerializedAssetMeta[];
  extraAttrs?: Record<string, string>;
  extraParamXml?: string[];
  extraChildrenXml?: string[];
  extraQuestionItems?: PackQuestion['extraQuestionItems'];
  extraAnswerItems?: PackQuestion['extraAnswerItems'];
}

interface RoundMetaFile {
  id?: string;
  roundName?: string;
  isFinal?: boolean;
  concept?: string;
  comments?: string;
  locked?: boolean;
  lockReason?: string;
  extraAttrs?: Record<string, string>;
  extraChildrenXml?: string[];
  themeOrder?: Array<{ id?: string; themeName: string; concept?: string; comments?: string; locked?: boolean; lockReason?: string; extraAttrs?: Record<string, string> }>;
}

interface PackMetaFile {
  id?: string;
  packageName?: string;
  version?: string;
  date?: string;
  difficulty?: number;
  language?: string;
  xmlns?: string;
  authors?: string[];
  comments?: string;
  tags?: string[];
  logoUrl?: string;
  logoFileName?: string;
  extraAttrs?: Record<string, string>;
  rawInfoXml?: string;
  rawExtraChildrenXml?: string[];
}

function toBytes(value: string | Uint8Array): Uint8Array {
  return typeof value === 'string' ? encodeUtf8(value) : value;
}

function sameBlob(a: AssetRef | undefined, b: AssetRef | undefined): boolean {
  return a?.kind === 'blob' && b?.kind === 'blob' && a.hash === b.hash;
}

function parseLegacySpecialTxt(text: string): PackSpecial | undefined {
  const lines = text.split(/\r?\n/);
  const first = lines[0]?.trim().toLowerCase();
  if (!first) return undefined;
  const desc = lines.slice(1).join('\n').trim() || undefined;
  let type: CanonicalSpecialType | undefined;
  if (first === 'cat' || first === 'bagcat') type = 'cat';
  else if (first === 'bet' || first === 'sponsored') type = 'sponsored';
  else if (first === 'auction' || first === 'stake') type = 'auction';
  else if (first === 'special' || first === 'secret') type = 'secret';
  if (!type) return undefined;

  const special: PackSpecial = { type, description: desc };
  if (type === 'cat' && desc) {
    const themeMatch = desc.match(/Тема:\s*(.*?),/i) || desc.match(/theme:\s*(.*?),/i);
    const costMatch = desc.match(/Стоимость:\s*(.*)$/i) || desc.match(/cost:\s*(.*)$/i);
    if (themeMatch) special.theme = themeMatch[1].trim() || undefined;
    if (costMatch) special.cost = costMatch[1].trim() || undefined;
  }
  if (type === 'secret' && desc) {
    if (desc.includes('Играть самому')) special.selectionMode = 'current';
    else if (desc.includes('Отдать другому')) special.selectionMode = 'exceptCurrent';
    else if (desc.includes('Выбор игрока')) special.selectionMode = 'any';
  }
  return special;
}

function legacySpecialFileTag(type: CanonicalSpecialType): string {
  switch (type) {
    case 'cat': return 'cat';
    case 'sponsored': return 'bet';
    case 'auction': return 'auction';
    case 'secret': return 'special';
    default: return 'none';
  }
}

export interface FolderExportResult {
  entries: Map<string, Uint8Array>;
  warnings: string[];
}

/**
 * Losslessly serialize a PackDocument into relative folder entries (UTF-8 texts + JSON metadata + raw media bytes).
 * Compatible with both browser FileService/JSZip and Node filesystem writers.
 */
export function exportPackToFolderEntries(doc: PackDocument): FolderExportResult {
  const entries = new Map<string, Uint8Array>();
  const warnings: string[] = [];

  const packMeta: PackMetaFile = {
    id: doc.meta.id,
    packageName: doc.meta.packageName,
    version: doc.meta.version,
    date: doc.meta.date,
    difficulty: doc.meta.difficulty,
    language: doc.meta.language,
    xmlns: doc.meta.xmlns,
    authors: doc.meta.authors,
    comments: doc.meta.comments,
    tags: doc.meta.tags,
    extraAttrs: doc.meta.extraAttrs,
    rawInfoXml: doc.meta.rawInfoXml,
    rawExtraChildrenXml: doc.meta.rawExtraChildrenXml,
  };

  if (doc.meta.logoRef?.kind === 'url') {
    packMeta.logoUrl = doc.meta.logoRef.url;
  } else if (doc.meta.logoRef?.kind === 'blob') {
    const asset = doc.assets[doc.meta.logoRef.hash];
    if (asset) {
      const fileName = `logo.${asset.extension || 'png'}`;
      entries.set(fileName, asset.bytes);
      packMeta.logoFileName = fileName;
    } else {
      warnings.push('Package logo blob is missing from asset store');
    }
  }

  entries.set('packageName.txt', toBytes(doc.meta.packageName || 'SIGame Package'));
  entries.set('pack.meta.json', toBytes(JSON.stringify(packMeta, null, 2) + '\n'));

  doc.rounds.forEach((round, rIdx) => {
    const roundDir = `${rIdx + 1}. ${sanitizeFileNameSegment(round.roundName)}`;
    entries.set(`${roundDir}/.round-type.txt`, toBytes(round.isFinal ? 'final\n' : 'regular\n'));

    const roundMeta: RoundMetaFile = {
      id: round.id,
      roundName: round.roundName,
      isFinal: round.isFinal,
      concept: round.concept,
      comments: round.comments,
      locked: round.locked,
      lockReason: round.lockReason,
      extraAttrs: round.extraAttrs,
      extraChildrenXml: round.extraChildrenXml,
      themeOrder: round.themes.map(t => ({
        id: t.id,
        themeName: t.themeName,
        concept: t.concept,
        comments: t.comments,
        locked: t.locked,
        lockReason: t.lockReason,
        extraAttrs: t.extraAttrs,
      })),
    };
    entries.set(`${roundDir}/round.meta.json`, toBytes(JSON.stringify(roundMeta, null, 2) + '\n'));

    const usedFolders = new Set<string>();

    for (const theme of round.themes) {
      for (const q of theme.questions) {
        let folderName = sanitizeFileNameSegment(`${theme.themeName} - ${q.score}`);
        let suffix = 2;
        while (usedFolders.has(folderName.toLowerCase())) {
          folderName = sanitizeFileNameSegment(`${theme.themeName} - ${q.score} (${suffix++})`);
        }
        usedFolders.add(folderName.toLowerCase());
        const basePath = `${roundDir}/${folderName}`;

        if (q.question) entries.set(`${basePath}/question.txt`, toBytes(q.question));
        if (q.answer) entries.set(`${basePath}/answer.txt`, toBytes(q.answer));
        if (q.type === 'select' && q.choices && q.choices.length > 0) {
          entries.set(`${basePath}/answerOptions.json`, toBytes(JSON.stringify(q.choices, null, 2) + '\n'));
        }
        if (q.special && q.special.type !== 'none') {
          entries.set(
            `${basePath}/special.txt`,
            toBytes(`${legacySpecialFileTag(q.special.type)}\n${q.special.description ?? ''}`)
          );
        }

        const serializedAssets: SerializedAssetMeta[] = [];
        const writeSlot = (slot: AssetSlot, prefix: string, defaultExt: string) => {
          const ref = q.assets[slot];
          if (!ref) return;
          if (ref.kind === 'url') {
            serializedAssets.push({ slot, kind: 'url', url: ref.url, originalName: ref.originalName });
            return;
          }
          const asset = doc.assets[ref.hash];
          if (!asset) {
            warnings.push(`Missing asset blob ${ref.hash} for ${basePath} (${slot})`);
            return;
          }
          const ext = asset.extension || defaultExt;
          const fileName = `${prefix}.${ext}`;
          entries.set(`${basePath}/${fileName}`, asset.bytes);
          serializedAssets.push({
            slot,
            kind: 'blob',
            fileName,
            originalName: ref.originalName || asset.originalName,
            durationSec: asset.durationSec,
          });
        };

        if (q.type === 'mashup') {
          writeSlot('audio', 'audio', 'mp3');
          writeSlot('music', 'image1', 'jpg');
          writeSlot('text', 'image2', 'jpg');
        } else {
          if (q.assets.audio) writeSlot('audio', 'audio', 'mp3');
          if (q.assets.video) writeSlot('video', 'video', 'mp4');
          if (q.assets.questionImage) writeSlot('questionImage', 'questionImage', 'jpg');
          if (q.assets.questionAudio && !sameBlob(q.assets.questionAudio, q.assets.audio)) {
            writeSlot('questionAudio', 'questionAudio', 'mp3');
          }
          if (q.assets.questionVideo && !sameBlob(q.assets.questionVideo, q.assets.video)) {
            writeSlot('questionVideo', 'questionVideo', 'mp4');
          }
        }
        writeSlot('answerImage', 'answerImage', 'jpg');
        writeSlot('answerAudio', 'answerAudio', 'mp3');
        writeSlot('answerVideo', 'answerVideo', 'mp4');

        const qMeta: QuestionMetaFile = {
          id: q.id,
          themeId: theme.id,
          themeName: theme.themeName,
          score: q.score,
          type: q.type,
          alternateAnswers: q.alternateAnswers,
          sources: q.sources,
          comments: q.comments,
          special: q.special,
          factCheck: q.factCheck,
          locked: q.locked,
          lockReason: q.lockReason,
          assets: serializedAssets.length > 0 ? serializedAssets : undefined,
          extraAttrs: q.extraAttrs,
          extraParamXml: q.extraParamXml,
          extraChildrenXml: q.extraChildrenXml,
          extraQuestionItems: q.extraQuestionItems,
          extraAnswerItems: q.extraAnswerItems,
        };
        entries.set(`${basePath}/meta.json`, toBytes(JSON.stringify(qMeta, null, 2) + '\n'));
      }
    }
  });

  return { entries, warnings };
}

function normalizeEntryPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/');
  for (const part of parts) {
    if (part === '..') {
      throw new Error(`Unsafe relative path in folder pack: ${rawPath}`);
    }
  }
  return normalized;
}

/**
 * Import a PackDocument from relative folder entries.
 * Supports both lossless meta.json folders and legacy plain-text folders.
 * Precedence: human-edited .txt / answerOptions.json / .round-type.txt override meta.json.
 */
export async function importPackFromFolderEntries(
  rawEntries: Map<string, Uint8Array>,
  fallbackName = 'SIGame Package'
): Promise<PackParseResult> {
  const warnings: string[] = [];
  const entries = new Map<string, Uint8Array>();
  for (const [k, v] of rawEntries.entries()) {
    entries.set(normalizeEntryPath(k), v);
  }

  const readUtf8 = (relPath: string): string | undefined => {
    const data = entries.get(relPath);
    return data ? decodeUtf8(data) : undefined;
  };

  const readJson = <T>(relPath: string): T | undefined => {
    const text = readUtf8(relPath);
    if (!text) return undefined;
    try {
      return JSON.parse(text) as T;
    } catch (err) {
      warnings.push(`Invalid JSON in "${relPath}": ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  };

  const assets: PackDocument['assets'] = {};
  const storeBlob = (bytes: Uint8Array, originalName: string, durationSec?: number): AssetRef => {
    const hash = sha256Bytes(bytes);
    if (!assets[hash]) {
      const ext = getExtensionFromName(originalName) || 'bin';
      assets[hash] = {
        hash,
        bytes,
        mimeType: getMimeFromExtension(ext),
        extension: ext,
        originalName,
        sizeBytes: bytes.length,
        durationSec,
      };
    } else if (durationSec !== undefined && assets[hash].durationSec === undefined) {
      assets[hash].durationSec = durationSec;
    }
    return { kind: 'blob', hash, originalName };
  };

  const packMetaJson = readJson<PackMetaFile>('pack.meta.json');
  const packageNameTxt = readUtf8('packageName.txt')?.trim();

  let logoRef: AssetRef | undefined;
  if (packMetaJson?.logoFileName && entries.has(packMetaJson.logoFileName)) {
    logoRef = storeBlob(entries.get(packMetaJson.logoFileName)!, packMetaJson.logoFileName);
  } else if (packMetaJson?.logoUrl) {
    logoRef = { kind: 'url', url: packMetaJson.logoUrl };
  }

  const meta: PackMeta = {
    id: packMetaJson?.id || createEntityId('p'),
    packageName: packageNameTxt || packMetaJson?.packageName || fallbackName,
    version: packMetaJson?.version || '4',
    date: packMetaJson?.date,
    difficulty: packMetaJson?.difficulty,
    language: packMetaJson?.language,
    xmlns: packMetaJson?.xmlns,
    authors: packMetaJson?.authors,
    comments: packMetaJson?.comments,
    tags: packMetaJson?.tags,
    logoRef,
    extraAttrs: packMetaJson?.extraAttrs,
    rawInfoXml: packMetaJson?.rawInfoXml,
    rawExtraChildrenXml: packMetaJson?.rawExtraChildrenXml,
  };

  // Group entries by roundDir -> questionDir
  const roundMap = new Map<string, Map<string, Map<string, Uint8Array>>>();
  const roundFiles = new Map<string, Map<string, Uint8Array>>();

  for (const [relPath, bytes] of entries.entries()) {
    const parts = relPath.split('/');
    if (parts.length < 2) continue;
    const roundDir = parts[0];
    if (!roundMap.has(roundDir)) {
      roundMap.set(roundDir, new Map());
      roundFiles.set(roundDir, new Map());
    }
    if (parts.length === 2) {
      roundFiles.get(roundDir)!.set(parts[1], bytes);
      continue;
    }
    const qDir = parts[1];
    const fileName = parts.slice(2).join('/');
    const qMap = roundMap.get(roundDir)!;
    if (!qMap.has(qDir)) qMap.set(qDir, new Map());
    qMap.get(qDir)!.set(fileName, bytes);
  }

  const sortedRoundDirs = Array.from(roundMap.keys()).sort((a, b) => {
    const numA = parseInt(a.match(/^\d+/)?.[0] || '999', 10);
    const numB = parseInt(b.match(/^\d+/)?.[0] || '999', 10);
    if (numA !== numB) return numA - numB;
    return a.localeCompare(b);
  });

  const idGen = new StableIdGenerator();
  const rounds: PackRound[] = [];

  for (let ri = 0; ri < sortedRoundDirs.length; ri++) {
    const rawRoundDir = sortedRoundDirs[ri];
    const rFiles = roundFiles.get(rawRoundDir)!;
    const rMetaBytes = rFiles.get('round.meta.json');
    let rMeta: RoundMetaFile | undefined;
    if (rMetaBytes) {
      try { rMeta = JSON.parse(decodeUtf8(rMetaBytes)) as RoundMetaFile; } catch {
        warnings.push(`Invalid JSON in "${rawRoundDir}/round.meta.json"`);
      }
    }

    const derivedRoundName = rawRoundDir.replace(/^\d+\.\s+/, '');
    const roundName = rMeta?.roundName || derivedRoundName;

    const roundTypeBytes = rFiles.get('.round-type.txt');
    let isFinal: boolean;
    if (roundTypeBytes) {
      isFinal = decodeUtf8(roundTypeBytes).trim().toLowerCase() === 'final';
    } else if (rMeta?.isFinal !== undefined) {
      isFinal = rMeta.isFinal;
    } else {
      isFinal = /(?:^|\s)(?:финал|final)(?:\s|$)/i.test(roundName);
    }

    const roundId = rMeta?.id || idGen.deterministic('r', `${ri}|${roundName}|${isFinal ? 'final' : 'regular'}`);
    idGen.reserve(roundId);

    const themeMap = new Map<string, PackTheme>();
    const themeOrder: string[] = [];

    if (rMeta?.themeOrder) {
      for (const tm of rMeta.themeOrder) {
        const tid = tm.id || idGen.deterministic('t', `${roundId}|${tm.themeName}`);
        idGen.reserve(tid);
        themeMap.set(tm.themeName, {
          id: tid,
          themeName: tm.themeName,
          concept: tm.concept,
          comments: tm.comments,
          locked: tm.locked,
          lockReason: tm.lockReason,
          extraAttrs: tm.extraAttrs,
          questions: [],
        });
        themeOrder.push(tm.themeName);
      }
    }

    const qDirs = roundMap.get(rawRoundDir)!;
    for (const [qDirName, filesMap] of qDirs.entries()) {
      const readQText = (name: string): string | undefined => {
        const matchKey = Array.from(filesMap.keys()).find(k => k.toLowerCase() === name.toLowerCase());
        return matchKey ? decodeUtf8(filesMap.get(matchKey)!) : undefined;
      };

      const qMetaText = readQText('meta.json');
      let qMeta: QuestionMetaFile | undefined;
      if (qMetaText) {
        try { qMeta = JSON.parse(qMetaText) as QuestionMetaFile; } catch {
          warnings.push(`Invalid JSON in "${rawRoundDir}/${qDirName}/meta.json"`);
        }
      }

      const dashIdx = qDirName.lastIndexOf(' - ');
      let themeName = qMeta?.themeName;
      let score = qMeta?.score;

      if (dashIdx !== -1) {
        if (!themeName) themeName = qDirName.slice(0, dashIdx).trim();
        if (score === undefined) {
          const parsed = parseInt(qDirName.slice(dashIdx + 3).trim(), 10);
          score = Number.isFinite(parsed) ? parsed : 100;
        }
      } else if (!themeName) {
        warnings.push(`Skipping folder without "Theme - Score" pattern: "${rawRoundDir}/${qDirName}"`);
        continue;
      }
      if (score === undefined) score = 100;

      const questionTxt = readQText('question.txt');
      const answerTxt = readQText('answer.txt');
      const specialTxt = readQText('special.txt');
      const optionsJson = readQText('answerOptions.json');

      let choices: string[] | undefined;
      if (optionsJson) {
        try {
          choices = parseOptions(optionsJson);
        } catch (err) {
          warnings.push(`Invalid answerOptions.json in "${rawRoundDir}/${qDirName}": ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      let special = qMeta?.special;
      if (specialTxt) {
        const parsedSpecial = parseLegacySpecialTxt(specialTxt);
        if (parsedSpecial) {
          special = special?.type === parsedSpecial.type
            ? { ...special, description: parsedSpecial.description ?? special.description, theme: parsedSpecial.theme ?? special.theme, cost: parsedSpecial.cost ?? special.cost, selectionMode: parsedSpecial.selectionMode ?? special.selectionMode }
            : parsedSpecial;
        }
      }

      // Restore media slots
      const qAssets: PackQuestion['assets'] = {};
      const fileKeys = Array.from(filesMap.keys());
      const findFile = (pattern: RegExp) => fileKeys.find(k => pattern.test(k));

      if (qMeta?.assets) {
        for (const am of qMeta.assets) {
          if (am.kind === 'url' && am.url) {
            qAssets[am.slot] = { kind: 'url', url: am.url, originalName: am.originalName };
          } else if (am.kind === 'blob' && am.fileName && filesMap.has(am.fileName)) {
            qAssets[am.slot] = storeBlob(
              filesMap.get(am.fileName)!,
              am.originalName || am.fileName,
              am.durationSec
            );
          }
        }
      }

      // Also scan standard filenames so manual file swaps/additions work even with meta.json present
      const audioFile = findFile(/^audio\./i);
      const videoFile = findFile(/^video\./i);
      const image1 = findFile(/^image1\./i);
      const image2 = findFile(/^image2\./i);
      const qImage = findFile(/^questionImage\./i);
      const qAudio = findFile(/^questionAudio\./i);
      const qVideo = findFile(/^questionVideo\./i);
      const aImage = findFile(/^answerImage\./i);
      const aAudio = findFile(/^answerAudio\./i);
      const aVideo = findFile(/^answerVideo\./i);

      if (audioFile) qAssets.audio = storeBlob(filesMap.get(audioFile)!, qAssets.audio?.originalName || audioFile);
      if (videoFile) qAssets.video = storeBlob(filesMap.get(videoFile)!, qAssets.video?.originalName || videoFile);
      if (image1) qAssets.music = storeBlob(filesMap.get(image1)!, qAssets.music?.originalName || image1);
      if (image2) qAssets.text = storeBlob(filesMap.get(image2)!, qAssets.text?.originalName || image2);
      if (qImage) qAssets.questionImage = storeBlob(filesMap.get(qImage)!, qAssets.questionImage?.originalName || qImage);
      if (qAudio) qAssets.questionAudio = storeBlob(filesMap.get(qAudio)!, qAssets.questionAudio?.originalName || qAudio);
      if (qVideo) qAssets.questionVideo = storeBlob(filesMap.get(qVideo)!, qAssets.questionVideo?.originalName || qVideo);
      if (aImage) qAssets.answerImage = storeBlob(filesMap.get(aImage)!, qAssets.answerImage?.originalName || aImage);
      if (aAudio) qAssets.answerAudio = storeBlob(filesMap.get(aAudio)!, qAssets.answerAudio?.originalName || aAudio);
      if (aVideo) qAssets.answerVideo = storeBlob(filesMap.get(aVideo)!, qAssets.answerVideo?.originalName || aVideo);

      // Keep audio/video mirrored with questionAudio/questionVideo for non-mashup legacy compatibility
      const isMashup = qMeta?.type === 'mashup' || Boolean(audioFile && image1 && image2 && !questionTxt);
      if (!isMashup) {
        if (qAssets.audio && !qAssets.questionAudio) qAssets.questionAudio = qAssets.audio;
        if (qAssets.video && !qAssets.questionVideo) qAssets.questionVideo = qAssets.video;
        if (qAssets.questionAudio && !qAssets.audio) qAssets.audio = qAssets.questionAudio;
        if (qAssets.questionVideo && !qAssets.video) qAssets.video = qAssets.questionVideo;
      }

      let qType: QuestionType;
      if (choices) qType = 'select';
      else if (qMeta?.type) qType = qMeta.type;
      else if (isMashup) qType = 'mashup';
      else if (videoFile || qVideo) qType = 'video';
      else if (audioFile || qAudio) qType = 'audio';
      else if (qImage) qType = 'image';
      else qType = 'text';

      if (!themeMap.has(themeName)) {
        const tid = qMeta?.themeId || idGen.deterministic('t', `${roundId}|${themeName}`);
        idGen.reserve(tid);
        themeMap.set(themeName, { id: tid, themeName, questions: [] });
        themeOrder.push(themeName);
      }

      const questionText = questionTxt !== undefined ? questionTxt.trim() || undefined : undefined;
      const answerText = answerTxt !== undefined ? answerTxt.trim() || undefined : undefined;
      const qId = qMeta?.id || idGen.deterministic('q', `${roundId}|${themeName}|${score}|${questionText ?? ''}|${answerText ?? ''}`);
      idGen.reserve(qId);

      themeMap.get(themeName)!.questions.push({
        id: qId,
        score,
        type: qType,
        question: questionText,
        answer: answerText,
        alternateAnswers: qMeta?.alternateAnswers,
        choices,
        sources: qMeta?.sources,
        comments: qMeta?.comments,
        special,
        assets: qAssets,
        factCheck: qMeta?.factCheck,
        locked: qMeta?.locked,
        lockReason: qMeta?.lockReason,
        extraAttrs: qMeta?.extraAttrs,
        extraParamXml: qMeta?.extraParamXml,
        extraChildrenXml: qMeta?.extraChildrenXml,
        extraQuestionItems: qMeta?.extraQuestionItems,
        extraAnswerItems: qMeta?.extraAnswerItems,
      });
    }

    const themes = themeOrder
      .map(name => themeMap.get(name)!)
      .filter(t => t.questions.length > 0 || (rMeta?.themeOrder?.some(o => o.themeName === t.themeName) ?? false));

    for (const theme of themes) {
      theme.questions.sort((a, b) => a.score - b.score);
    }

    rounds.push({
      id: roundId,
      roundName,
      isFinal,
      concept: rMeta?.concept,
      comments: rMeta?.comments,
      locked: rMeta?.locked,
      lockReason: rMeta?.lockReason,
      extraAttrs: rMeta?.extraAttrs,
      extraChildrenXml: rMeta?.extraChildrenXml,
      themes,
    });
  }

  return {
    doc: { meta, rounds, assets },
    warnings,
  };
}
