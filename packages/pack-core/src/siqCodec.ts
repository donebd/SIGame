import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { optionParts } from './answerOptions';
import { sha256Bytes } from './hash';
import { createEntityId, StableIdGenerator } from './ids';
import { getExtensionFromName, getMimeFromExtension } from './magicBytes';
import type {
  AssetRef,
  CanonicalSpecialType,
  PackDocument,
  PackMeta,
  PackParseResult,
  PackQuestion,
  PackRound,
  PackSpecial,
  PackTheme,
  QuestionType,
  SiqBuildOptions,
  SiqParseOptions,
} from './types';
import {
  asArray,
  escapeXml,
  extractExtraAttrs,
  extractRawTopLevelSection,
  formatAttrs,
  getXmlText,
  isDirectMediaUrl,
  normalizeSearch,
} from './xml';

const DEFAULT_MAX_ENTRIES = 5000;
const DEFAULT_MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;

const KNOWN_PKG_ATTRS = new Set(['name', 'version', 'id', 'date', 'difficulty', 'language', 'xmlns', 'logo']);
const KNOWN_ROUND_ATTRS = new Set(['name', 'type']);
const KNOWN_THEME_ATTRS = new Set(['name']);
const KNOWN_QUESTION_ATTRS = new Set(['price', 'cost', 'value', 'Price', 'type']);

interface SiqRawItem {
  '@_type'?: string;
  '@_isRef'?: string;
  '#text'?: unknown;
  [key: string]: unknown;
}

interface SiqRawNode {
  [key: string]: unknown;
}

function getInfoComments(info: SiqRawNode | undefined): string | undefined {
  if (!info) return undefined;
  const comments = getXmlText(info.comments).trim();
  return comments || undefined;
}

function getInfoAuthors(info: SiqRawNode | undefined): string[] | undefined {
  if (!info?.authors) return undefined;
  const authorsNode = info.authors as SiqRawNode;
  const list = asArray(authorsNode.author).map(a => getXmlText(a).trim()).filter(Boolean);
  return list.length > 0 ? list : undefined;
}

function getInfoSources(info: SiqRawNode | undefined): string[] | undefined {
  if (!info?.sources) return undefined;
  const sourcesNode = info.sources as SiqRawNode;
  const list = asArray(sourcesNode.source).map(s => getXmlText(s).trim()).filter(Boolean);
  return list.length > 0 ? list : undefined;
}

function getPackageTags(pkg: SiqRawNode): string[] | undefined {
  if (!pkg.tags) return undefined;
  const tagsNode = pkg.tags as SiqRawNode;
  const list = asArray(tagsNode.tag).map(t => getXmlText(t).trim()).filter(Boolean);
  return list.length > 0 ? list : undefined;
}

function safeUncompressedSize(entry: JSZip.JSZipObject): number {
  const internal = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
  const sz = internal?.uncompressedSize;
  return typeof sz === 'number' && Number.isFinite(sz) && sz > 0 ? sz : 0;
}

function buildSpecial(q: SiqRawNode): PackSpecial | undefined {
  const qTypeRaw = q.type;
  let typeName = '';
  let typeSource: SiqRawNode | null = null;

  if (qTypeRaw) {
    typeSource = (Array.isArray(qTypeRaw) ? qTypeRaw[0] : qTypeRaw) as SiqRawNode;
    typeName = typeof typeSource === 'string'
      ? typeSource
      : String(typeSource?.['@_name'] ?? '');
  } else if (typeof q['@_type'] === 'string') {
    typeName = q['@_type'];
    typeSource = q;
  }

  if (!typeName) return undefined;
  const lower = typeName.toLowerCase();
  if (lower === 'mashup' || lower === 'simple') return undefined;

  const getParams = (): SiqRawNode[] => {
    const out: SiqRawNode[] = [];
    if (typeSource && typeof typeSource === 'object') {
      out.push(...asArray(typeSource.param as SiqRawNode | SiqRawNode[] | undefined));
      const nested = typeSource.params as SiqRawNode | undefined;
      if (nested?.param) {
        out.push(...asArray(nested.param as SiqRawNode | SiqRawNode[] | undefined));
      }
    }
    if (q !== typeSource && q.params && typeof q.params === 'object') {
      const qParams = q.params as SiqRawNode;
      out.push(...asArray(qParams.param as SiqRawNode | SiqRawNode[] | undefined));
    }
    return out;
  };

  const params = getParams();

  if (lower === 'bagcat' || lower === 'cat') {
    const themeParam = params.find(p => p['@_name'] === 'theme');
    const costParam = params.find(p => p['@_name'] === 'cost');
    const theme = getXmlText(themeParam).trim() || String(typeSource?.['@_theme'] ?? '').trim();
    const cost = getXmlText(costParam).trim() || String(typeSource?.['@_cost'] ?? '').trim();
    return {
      type: 'cat',
      theme: theme || undefined,
      cost: cost || undefined,
      description: `Тема: ${theme}, Стоимость: ${cost}`,
      rawTypeName: typeName,
    };
  }

  if (lower === 'sponsored') {
    return {
      type: 'sponsored',
      description: 'Вопрос со ставкой',
      rawTypeName: typeName,
    };
  }

  if (lower === 'stake' || lower === 'auction') {
    return {
      type: 'auction',
      description: 'Своя игра (Аукцион)',
      rawTypeName: typeName,
    };
  }

  if (lower === 'secret' || lower === 'secretpublicprice' || lower === 'secretnoconnect') {
    const modeParam = params.find(p => p['@_name'] === 'selectionMode');
    const mode = getXmlText(modeParam).trim() || undefined;
    let desc = 'Секретный вопрос';
    if (mode === 'current') desc = 'Секретный вопрос (Играть самому)';
    else if (mode === 'exceptCurrent') desc = 'Секретный вопрос (Отдать другому)';
    else if (mode === 'any') desc = 'Секретный вопрос (Выбор игрока)';
    return {
      type: 'secret',
      selectionMode: mode,
      description: desc,
      rawTypeName: typeName,
    };
  }

  return {
    type: 'secret',
    description: typeName,
    rawTypeName: typeName,
  };
}

function getRawTypeName(q: SiqRawNode): string {
  const qTypeRaw = q.type;
  if (qTypeRaw) {
    const source = (Array.isArray(qTypeRaw) ? qTypeRaw[0] : qTypeRaw) as SiqRawNode | string;
    return typeof source === 'string' ? source : String(source?.['@_name'] ?? '');
  }
  return typeof q['@_type'] === 'string' ? q['@_type'] : '';
}

function extractContentItems(
  q: SiqRawNode,
  target: 'question' | 'answer'
): Array<{ type: string; text: string; attrs?: Record<string, string> }> {
  const paramsNode = q.params as SiqRawNode | undefined;
  if (paramsNode?.param) {
    const params = asArray(paramsNode.param as SiqRawNode | SiqRawNode[]);
    const param = params.find(p => p['@_name'] === target);
    if (param?.item) {
      return asArray(param.item as SiqRawItem | SiqRawItem[]).map(item => ({
        type: String(item['@_type'] || 'text'),
        text: getXmlText(item),
        attrs: extractExtraAttrs(item, new Set(['type'])),
      }));
    }
  }

  if (target === 'question' && q.scenario && typeof q.scenario === 'object') {
    const scenario = q.scenario as SiqRawNode;
    if (scenario.atom) {
      return asArray(scenario.atom as SiqRawItem | SiqRawItem[]).map(atom => ({
        type: String(atom['@_type'] || 'text'),
        text: getXmlText(atom),
        attrs: extractExtraAttrs(atom, new Set(['type'])),
      }));
    }
  }

  return [];
}

function resolveZipFile(
  zipFileMap: Map<string, string>,
  baseNameMap: Map<string, string>,
  filename: string,
  folderType: 'Images' | 'Audio' | 'Video'
): string | undefined {
  if (!filename) return undefined;
  const rawName = filename.replace(/^@/, '');
  const cleanName = rawName.trim();
  const baseName = cleanName.split(/[/\\]/).pop() || cleanName;

  const candidates = new Set<string>([cleanName, baseName, rawName]);
  candidates.add(cleanName.normalize('NFC'));
  candidates.add(cleanName.normalize('NFD'));
  try { candidates.add(decodeURIComponent(cleanName)); } catch { /* ignore */ }
  try { candidates.add(decodeURIComponent(baseName)); } catch { /* ignore */ }
  try {
    candidates.add(
      encodeURIComponent(cleanName)
        .replace(/%2F/g, '/')
        .replace(/\(/g, '%28')
        .replace(/\)/g, '%29')
    );
  } catch { /* ignore */ }
  candidates.add(cleanName.replace(/\+/g, ' '));
  candidates.add(cleanName.replace(/ /g, '+'));
  candidates.add(cleanName.replace(/&amp;/g, '&').replace(/&quot;/g, '"'));

  const prefixes = ['', `${folderType}/`, 'Images/', 'Audio/', 'Video/', 'Texts/', `${folderType.toLowerCase()}/`];
  for (const prefix of prefixes) {
    for (const cand of candidates) {
      const actualPath = zipFileMap.get(normalizeSearch(prefix + cand));
      if (actualPath) return actualPath;
    }
  }

  for (const cand of candidates) {
    const normBase = normalizeSearch(cand.split(/[/\\]/).pop() || cand);
    const fallbackPath = baseNameMap.get(normBase);
    if (fallbackPath) return fallbackPath;
  }

  const targetBase = normalizeSearch(baseName);
  if (targetBase.length > 5) {
    for (const [key, actualPath] of baseNameMap.entries()) {
      if (key.includes(targetBase) || targetBase.includes(key)) {
        return actualPath;
      }
    }
  }

  return undefined;
}

export async function parseSiqBytes(
  bytes: Uint8Array,
  options: SiqParseOptions = {}
): Promise<PackParseResult> {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxUncompressedBytes = options.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const warnings: string[] = [];

  const zip = await JSZip.loadAsync(bytes);
  const allEntries = Object.values(zip.files);
  if (allEntries.length > maxEntries) {
    throw new Error(`Archive exceeds max entries limit (${allEntries.length} > ${maxEntries})`);
  }

  let estimatedTotalBytes = 0;
  for (const entry of allEntries) {
    if (!entry.dir) {
      estimatedTotalBytes += safeUncompressedSize(entry);
    }
  }
  if (estimatedTotalBytes > maxUncompressedBytes) {
    throw new Error(
      `Archive exceeds max uncompressed size limit (${estimatedTotalBytes} > ${maxUncompressedBytes} bytes)`
    );
  }

  const contentXmlFile = zip.file('content.xml');
  if (!contentXmlFile) {
    throw new Error('Invalid .siq file: content.xml not found');
  }
  const contentXml = await contentXmlFile.async('string');

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
  });
  const xmlObj = parser.parse(contentXml) as { package?: SiqRawNode };
  const pkg = xmlObj.package;
  if (!pkg) {
    throw new Error('Invalid .siq file: <package> root element not found');
  }

  // Index archive files for robust matching across SIQ quirks
  const zipFileMap = new Map<string, string>();
  const baseNameMap = new Map<string, string>();
  for (const [entryPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const normPath = normalizeSearch(entryPath);
    zipFileMap.set(normPath, entryPath);
    try {
      const decoded = normalizeSearch(decodeURIComponent(entryPath));
      if (decoded !== normPath) zipFileMap.set(decoded, entryPath);
    } catch { /* ignore */ }
    try {
      const encoded = normalizeSearch(encodeURIComponent(entryPath).replace(/%2F/g, '/'));
      if (encoded !== normPath) zipFileMap.set(encoded, entryPath);
    } catch { /* ignore */ }
    const bName = entryPath.split(/[/\\]/).pop() || entryPath;
    const normBase = normalizeSearch(bName);
    baseNameMap.set(normBase, entryPath);
    baseNameMap.set(normBase.replace(/\+/g, ' '), entryPath);
    baseNameMap.set(normBase.replace(/ /g, '+'), entryPath);
  }

  const docAssets: PackDocument['assets'] = {};
  const loadedBytesTotal = { value: 0 };

  const loadAssetRef = async (
    rawRef: string,
    folderType: 'Images' | 'Audio' | 'Video'
  ): Promise<AssetRef | undefined> => {
    const trimmed = rawRef.trim();
    if (!trimmed) return undefined;
    if (isDirectMediaUrl(trimmed)) {
      return { kind: 'url', url: trimmed };
    }
    const cleanName = trimmed.replace(/^@/, '').trim();
    const baseName = cleanName.split(/[/\\]/).pop() || cleanName;
    const actualPath = resolveZipFile(zipFileMap, baseNameMap, cleanName, folderType);
    if (!actualPath || !zip.files[actualPath]) {
      warnings.push(`Missing media file "${cleanName}" (${folderType})`);
      return undefined;
    }

    const fileBytes = await zip.files[actualPath].async('uint8array');
    loadedBytesTotal.value += fileBytes.length;
    if (loadedBytesTotal.value > maxUncompressedBytes) {
      throw new Error(`Extracted media exceeds max size limit (${maxUncompressedBytes} bytes)`);
    }

    const hash = sha256Bytes(fileBytes);
    if (!docAssets[hash]) {
      const actualBase = actualPath.split(/[/\\]/).pop() || baseName;
      const ext = getExtensionFromName(actualBase) || getExtensionFromName(baseName) || (
        folderType === 'Images' ? 'jpg' : folderType === 'Audio' ? 'mp3' : 'mp4'
      );
      docAssets[hash] = {
        hash,
        bytes: fileBytes,
        mimeType: getMimeFromExtension(ext),
        extension: ext,
        originalName: baseName,
        sizeBytes: fileBytes.length,
      };
    }
    return { kind: 'blob', hash, originalName: baseName };
  };

  const pkgInfo = pkg.info as SiqRawNode | undefined;
  const rawDifficulty = pkg['@_difficulty'];
  const parsedDifficulty = rawDifficulty !== undefined ? parseInt(String(rawDifficulty), 10) : undefined;
  const rawLogo = typeof pkg['@_logo'] === 'string' ? pkg['@_logo'] : undefined;
  const logoRef = rawLogo ? await loadAssetRef(rawLogo, 'Images') : undefined;

  const roundsStartIdx = contentXml.search(/<rounds[\s>]/i);
  const packageHeaderXml = roundsStartIdx >= 0 ? contentXml.slice(0, roundsStartIdx) : contentXml;

  const meta: PackMeta = {
    id: typeof pkg['@_id'] === 'string' && pkg['@_id'].trim()
      ? pkg['@_id'].trim()
      : createEntityId('p'),
    packageName: typeof pkg['@_name'] === 'string' && pkg['@_name'].trim()
      ? pkg['@_name'].trim()
      : (options.fallbackName || 'SIGame Package'),
    version: typeof pkg['@_version'] === 'string' ? pkg['@_version'] : '4',
    date: typeof pkg['@_date'] === 'string' ? pkg['@_date'] : undefined,
    difficulty: Number.isFinite(parsedDifficulty) ? parsedDifficulty : undefined,
    language: typeof pkg['@_language'] === 'string' ? pkg['@_language'] : undefined,
    xmlns: typeof pkg['@_xmlns'] === 'string' ? pkg['@_xmlns'] : undefined,
    authors: getInfoAuthors(pkgInfo),
    comments: getInfoComments(pkgInfo),
    tags: getPackageTags(pkg),
    logoRef,
    extraAttrs: extractExtraAttrs(pkg, KNOWN_PKG_ATTRS),
    rawInfoXml: extractRawTopLevelSection(packageHeaderXml, 'info'),
  };

  const rawGlobal = extractRawTopLevelSection(packageHeaderXml, 'global');
  if (rawGlobal) {
    meta.rawExtraChildrenXml = [rawGlobal];
  }

  const idGen = new StableIdGenerator();
  const roundsNode = pkg.rounds as SiqRawNode | undefined;
  const rawRounds = asArray(roundsNode?.round as SiqRawNode | SiqRawNode[] | undefined);
  const rounds: PackRound[] = [];

  for (let ri = 0; ri < rawRounds.length; ri++) {
    const r = rawRounds[ri];
    const roundName = typeof r['@_name'] === 'string' ? r['@_name'] : `Round ${ri + 1}`;
    const isFinal = r['@_type'] === 'final';
    const roundInfo = r.info as SiqRawNode | undefined;
    const roundId = idGen.deterministic('r', `${ri}|${roundName}|${isFinal ? 'final' : 'regular'}`);

    const themesNode = r.themes as SiqRawNode | undefined;
    const rawThemes = asArray(themesNode?.theme as SiqRawNode | SiqRawNode[] | undefined);
    const themes: PackTheme[] = [];

    for (let ti = 0; ti < rawThemes.length; ti++) {
      const t = rawThemes[ti];
      const themeName = typeof t['@_name'] === 'string' ? t['@_name'] : `Theme ${ti + 1}`;
      const themeInfo = t.info as SiqRawNode | undefined;
      const themeId = idGen.deterministic('t', `${roundId}|${ti}|${themeName}`);

      const qsNode = t.questions as SiqRawNode | undefined;
      const rawQuestions = asArray(qsNode?.question as SiqRawNode | SiqRawNode[] | undefined);
      const questions: PackQuestion[] = [];

      for (let qi = 0; qi < rawQuestions.length; qi++) {
        const q = rawQuestions[qi];
        let priceValue: unknown = q['@_price'] ?? q['@_cost'] ?? q['@_value'] ?? q['@_Price'];
        if (priceValue === undefined) {
          if (q.price !== undefined) priceValue = getXmlText(q.price);
          else if (q.cost !== undefined) priceValue = getXmlText(q.cost);
          else if (q.value !== undefined) priceValue = getXmlText(q.value);
        }
        const parsedScore = parseInt(String(priceValue ?? '0'), 10);
        const score = Number.isFinite(parsedScore) ? parsedScore : 0;

        let qItems = extractContentItems(q, 'question');
        let aItems = extractContentItems(q, 'answer');

        // Schema v4 uses <atom type="marker"/> inside <scenario> to separate
        // question media from answer media! Split at the first marker.
        if (aItems.length === 0) {
          const markerIdx = qItems.findIndex(item => item.type === 'marker');
          if (markerIdx !== -1) {
            aItems = qItems.slice(markerIdx + 1);
            qItems = qItems.slice(0, markerIdx);
          }
        }

        const isMashup = getRawTypeName(q).toLowerCase() === 'mashup';
        let detectedType: QuestionType = 'text';
        const qTextParts: string[] = [];
        const qImageRefs: AssetRef[] = [];
        let qAudioRef: AssetRef | undefined;
        let qVideoRef: AssetRef | undefined;
        const extraQuestionItems: PackQuestion['extraQuestionItems'] = [];

        for (const item of qItems) {
          switch (item.type) {
            case 'text':
            case 'say':
              if (item.text && !item.text.trim().startsWith('@')) {
                qTextParts.push(item.text);
              }
              if (item.type === 'say' || item.attrs) {
                extraQuestionItems.push(item);
              }
              break;
            case 'image':
              if (item.text) {
                const ref = await loadAssetRef(item.text, 'Images');
                if (ref) qImageRefs.push(ref);
                if (detectedType === 'text') detectedType = 'image';
              }
              break;
            case 'voice':
            case 'audio':
              if (item.text) {
                const ref = await loadAssetRef(item.text, 'Audio');
                if (ref) qAudioRef = ref;
                if (detectedType === 'text') detectedType = 'audio';
              }
              break;
            case 'video':
              if (item.text) {
                const ref = await loadAssetRef(item.text, 'Video');
                if (ref) qVideoRef = ref;
                detectedType = 'video';
              }
              break;
            default:
              extraQuestionItems.push(item);
              break;
          }
        }

        const aTextParts: string[] = [];
        let aImageRef: AssetRef | undefined;
        let aAudioRef: AssetRef | undefined;
        let aVideoRef: AssetRef | undefined;
        const extraAnswerItems: PackQuestion['extraAnswerItems'] = [];

        for (const item of aItems) {
          switch (item.type) {
            case 'text':
            case 'say':
              if (item.text && !item.text.trim().startsWith('@')) {
                aTextParts.push(item.text);
              }
              if (item.type === 'say' || item.attrs) {
                extraAnswerItems.push(item);
              }
              break;
            case 'image':
              if (item.text) aImageRef = await loadAssetRef(item.text, 'Images');
              break;
            case 'voice':
            case 'audio':
              if (item.text) aAudioRef = await loadAssetRef(item.text, 'Audio');
              break;
            case 'video':
              if (item.text) aVideoRef = await loadAssetRef(item.text, 'Video');
              break;
            default:
              extraAnswerItems.push(item);
              break;
          }
        }

        const rightNode = q.right as SiqRawNode | undefined;
        const rightAnswers = asArray(rightNode?.answer)
          .map(a => getXmlText(a).trim())
          .filter(Boolean);
        let answerText = rightAnswers[0] ?? '';
        const alternateAnswers = rightAnswers.length > 1 ? rightAnswers.slice(1) : undefined;

        const answerContentText = aTextParts.join('\n').trim();
        if (answerContentText && answerContentText !== answerText) {
          answerText = answerText ? `${answerText} (${answerContentText})` : answerContentText;
        }

        // Select options (Schema v5+)
        let choices: string[] | undefined;
        const paramsNode = q.params as SiqRawNode | undefined;
        const rawParams = paramsNode?.param
          ? asArray(paramsNode.param as SiqRawNode | SiqRawNode[])
          : [];
        const answerTypeParam = rawParams.find(p => p['@_name'] === 'answerType');
        if (answerTypeParam && getXmlText(answerTypeParam).trim() === 'select') {
          detectedType = 'select';
          const optionsGroup = rawParams.find(
            p => p['@_name'] === 'answerOptions' && p['@_type'] === 'group'
          );
          if (optionsGroup?.param) {
            choices = asArray(optionsGroup.param as SiqRawNode | SiqRawNode[]).map(opt => {
              let label = getXmlText(opt);
              if (!label && opt.item) {
                const items = asArray(opt.item);
                if (items.length > 0) label = getXmlText(items[0]);
              }
              const optName = String(opt['@_name'] ?? '').trim();
              const cleanLabel = label.trim();
              // Avoid doubling legacy Studio entries where key === label ("Сварщик: Сварщик")
              if (!optName || optName === cleanLabel) return cleanLabel;
              return `${optName}: ${cleanLabel}`;
            });
          }
        }

        if (detectedType === 'select' && answerText && choices && choices.length > 0) {
          const letter = answerText.trim().toLowerCase();
          const matched = choices.find(
            opt =>
              opt.toLowerCase().startsWith(letter + ':') ||
              opt.toLowerCase().startsWith(letter + ' ')
          );
          if (matched) answerText = matched;
        }

        const special = buildSpecial(q);
        const finalType: QuestionType = isMashup ? 'mashup' : detectedType;

        const assets: PackQuestion['assets'] = {};
        if (isMashup) {
          if (qAudioRef) assets.audio = qAudioRef;
          if (qImageRefs[0]) assets.music = qImageRefs[0];
          if (qImageRefs[1]) assets.text = qImageRefs[1];
        } else {
          if (qImageRefs[0]) assets.questionImage = qImageRefs[0];
          if (qAudioRef) {
            assets.audio = qAudioRef;
            assets.questionAudio = qAudioRef;
          }
          if (qVideoRef) {
            assets.video = qVideoRef;
            assets.questionVideo = qVideoRef;
          }
        }
        if (aImageRef) assets.answerImage = aImageRef;
        if (aAudioRef) assets.answerAudio = aAudioRef;
        if (aVideoRef) assets.answerVideo = aVideoRef;

        const extraChildrenXml: string[] = [];
        const wrongNode = q.wrong as SiqRawNode | undefined;
        if (wrongNode?.answer) {
          const wrongAnswers = asArray(wrongNode.answer)
            .map(a => getXmlText(a).trim())
            .filter(Boolean);
          if (wrongAnswers.length > 0) {
            extraChildrenXml.push(
              `<wrong>${wrongAnswers.map(w => `<answer>${escapeXml(w)}</answer>`).join('')}</wrong>`
            );
          }
        }

        const qInfo = q.info as SiqRawNode | undefined;
        const questionText = isMashup ? undefined : (qTextParts.join('\n').trim() || undefined);
        const idSeed = `${themeId}|${qi}|${score}|${finalType}|${questionText ?? ''}|${answerText}`;
        const questionId = idGen.deterministic('q', idSeed);

        questions.push({
          id: questionId,
          score,
          type: finalType,
          question: questionText,
          answer: answerText || undefined,
          alternateAnswers,
          choices,
          sources: getInfoSources(qInfo),
          comments: getInfoComments(qInfo),
          special,
          assets,
          extraAttrs: extractExtraAttrs(q, KNOWN_QUESTION_ATTRS),
          extraChildrenXml: extraChildrenXml.length > 0 ? extraChildrenXml : undefined,
          extraQuestionItems: extraQuestionItems.length > 0 ? extraQuestionItems : undefined,
          extraAnswerItems: extraAnswerItems.length > 0 ? extraAnswerItems : undefined,
        });
      }

      themes.push({
        id: themeId,
        themeName,
        comments: getInfoComments(themeInfo),
        questions,
        extraAttrs: extractExtraAttrs(t, KNOWN_THEME_ATTRS),
      });
    }

    rounds.push({
      id: roundId,
      roundName,
      isFinal,
      comments: getInfoComments(roundInfo),
      themes,
      extraAttrs: extractExtraAttrs(r, KNOWN_ROUND_ATTRS),
    });
  }

  return {
    doc: {
      meta,
      rounds,
      assets: docAssets,
    },
    warnings,
  };
}

function resolveSpecialTypeXml(special: PackSpecial | undefined, qType: QuestionType): string {
  if (special && special.type !== 'none') {
    if (special.type === 'cat') {
      const themeMatch =
        special.description?.match(/Тема:\s*(.*?),/i) ||
        special.description?.match(/theme:\s*(.*?),/i);
      const costMatch =
        special.description?.match(/Стоимость:\s*(.*)$/i) ||
        special.description?.match(/cost:\s*(.*)$/i);
      const theme = special.theme || (themeMatch ? themeMatch[1].trim() : 'Другая тема');
      const cost = special.cost || (costMatch ? costMatch[1].trim() : '100');
      const typeName = special.rawTypeName || 'cat';
      return [
        `              <type name="${escapeXml(typeName)}">`,
        `                <param name="theme">${escapeXml(theme)}</param>`,
        `                <param name="cost">${escapeXml(cost)}</param>`,
        `              </type>`,
      ].join('\n');
    }
    if (special.type === 'sponsored') {
      return `              <type name="sponsored" />`;
    }
    if (special.type === 'auction') {
      return `              <type name="stake" />`;
    }
    if (special.type === 'secret') {
      let mode = special.selectionMode || 'any';
      if (!special.selectionMode) {
        if (special.description?.includes('Играть самому')) mode = 'current';
        else if (special.description?.includes('Отдать другому')) mode = 'exceptCurrent';
      }
      const typeName = special.rawTypeName || 'secret';
      return [
        `              <type name="${escapeXml(typeName)}">`,
        `                <param name="selectionMode">${escapeXml(mode)}</param>`,
        `              </type>`,
      ].join('\n');
    }
  }
  if (qType === 'mashup') {
    return `              <type name="mashup" />`;
  }
  return '';
}

function renderSpecialSummary(special?: PackSpecial): CanonicalSpecialType {
  return special?.type ?? 'none';
}

export { renderSpecialSummary };

/**
 * Compile a PackDocument into a valid binary .siq ZIP archive.
 * Strictly deterministic & offline: NEVER fetches external URLs silently.
 */
export async function buildSiqBytes(
  doc: PackDocument,
  options: SiqBuildOptions = {}
): Promise<Uint8Array> {
  const zip = new JSZip();
  const { meta, rounds, assets } = doc;

  const pkgId = options.overridePackageId || meta.id || createEntityId('p');
  const version = meta.version || '4';
  const dateStr = meta.date || new Date().toLocaleDateString('ru-RU');
  const difficulty = meta.difficulty ?? 5;
  const xmlns = meta.xmlns || 'http://vladimirkhil.com/ygpackage3.0.xsd';

  const putBlob = (ref: AssetRef | undefined, folder: 'Images' | 'Audio' | 'Video', targetBaseName: string): string | undefined => {
    if (!ref) return undefined;
    if (ref.kind === 'url') return undefined;
    const asset = assets[ref.hash];
    if (!asset) return undefined;
    const ext = asset.extension || getExtensionFromName(ref.originalName || asset.originalName) || (
      folder === 'Images' ? 'jpg' : folder === 'Audio' ? 'mp3' : 'mp4'
    );
    const fileName = `${targetBaseName}.${ext}`;
    zip.file(`${folder}/${fileName}`, asset.bytes);
    return fileName;
  };

  let logoAttr = '';
  if (meta.logoRef) {
    if (meta.logoRef.kind === 'url') {
      logoAttr = ` logo="${escapeXml(meta.logoRef.url)}"`;
    } else {
      const logoName = putBlob(meta.logoRef, 'Images', 'logo');
      if (logoName) logoAttr = ` logo="@${escapeXml(logoName)}"`;
    }
  }

  const langAttr = meta.language ? ` language="${escapeXml(meta.language)}"` : '';
  const extraPkgAttrs = formatAttrs(meta.extraAttrs);

  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="utf-8"?>`);
  lines.push(
    `<package name="${escapeXml(meta.packageName || 'SIGame Package')}" version="${escapeXml(version)}" id="${escapeXml(pkgId)}" date="${escapeXml(dateStr)}" difficulty="${difficulty}"${langAttr}${logoAttr} xmlns="${escapeXml(xmlns)}"${extraPkgAttrs}>`
  );

  // Preserve package info / authors / comments
  if (meta.rawInfoXml) {
    lines.push(`  ${meta.rawInfoXml}`);
  } else if ((meta.authors && meta.authors.length > 0) || meta.comments) {
    lines.push(`  <info>`);
    if (meta.authors && meta.authors.length > 0) {
      lines.push(`    <authors>`);
      for (const author of meta.authors) {
        lines.push(`      <author>${escapeXml(author)}</author>`);
      }
      lines.push(`    </authors>`);
    }
    if (meta.comments) {
      lines.push(`    <comments>${escapeXml(meta.comments)}</comments>`);
    }
    lines.push(`  </info>`);
  }

  if (meta.tags && meta.tags.length > 0) {
    lines.push(`  <tags>`);
    for (const tag of meta.tags) {
      lines.push(`    <tag>${escapeXml(tag)}</tag>`);
    }
    lines.push(`  </tags>`);
  }

  if (meta.rawExtraChildrenXml) {
    for (const frag of meta.rawExtraChildrenXml) {
      lines.push(`  ${frag}`);
    }
  }

  lines.push(`  <rounds>`);

  for (const round of rounds) {
    const finalAttr = round.isFinal ? ' type="final"' : '';
    const extraRoundAttrs = formatAttrs(round.extraAttrs);
    lines.push(`    <round name="${escapeXml(round.roundName)}"${finalAttr}${extraRoundAttrs}>`);
    if (round.comments) {
      lines.push(`      <info><comments>${escapeXml(round.comments)}</comments></info>`);
    }
    lines.push(`      <themes>`);

    for (const theme of round.themes) {
      const extraThemeAttrs = formatAttrs(theme.extraAttrs);
      lines.push(`        <theme name="${escapeXml(theme.themeName)}"${extraThemeAttrs}>`);
      if (theme.comments) {
        lines.push(`          <info><comments>${escapeXml(theme.comments)}</comments></info>`);
      }
      lines.push(`          <questions>`);

      const sortedQuestions = [...theme.questions].sort((a, b) => a.score - b.score);
      for (const q of sortedQuestions) {
        const extraQAttrs = formatAttrs(q.extraAttrs);
        lines.push(`            <question price="${q.score}"${extraQAttrs}>`);

        if ((q.sources && q.sources.length > 0) || q.comments) {
          lines.push(`              <info>`);
          if (q.sources && q.sources.length > 0) {
            lines.push(`                <sources>`);
            for (const src of q.sources) {
              lines.push(`                  <source>${escapeXml(src)}</source>`);
            }
            lines.push(`                </sources>`);
          }
          if (q.comments) {
            lines.push(`                <comments>${escapeXml(q.comments)}</comments>`);
          }
          lines.push(`              </info>`);
        }

        const typeXml = resolveSpecialTypeXml(q.special, q.type);
        if (typeXml) lines.push(typeXml);

        const qAudioRef = q.assets.questionAudio || q.assets.audio;
        const qVideoRef = q.assets.questionVideo || q.assets.video;
        const qImageRef = q.assets.questionImage;
        const aImageRef = q.assets.answerImage;
        const aAudioRef = q.assets.answerAudio;
        const aVideoRef = q.assets.answerVideo;

        const safeQId = q.id.replace(/[^a-zA-Z0-9_-]/g, '_');

        lines.push(`              <params>`);
        lines.push(`                <param name="question" type="content">`);

        const scenarioAtoms: string[] = [];

        if (q.type === 'mashup') {
          const audName = putBlob(q.assets.audio, 'Audio', `${safeQId}_audio`);
          const musName = putBlob(q.assets.music, 'Images', `${safeQId}_music`);
          const txtName = putBlob(q.assets.text, 'Images', `${safeQId}_text`);

          if (audName) {
            lines.push(`                  <item type="voice">@${escapeXml(audName)}</item>`);
            scenarioAtoms.push(`                <atom type="voice">@${escapeXml(audName)}</atom>`);
          } else if (q.assets.audio?.kind === 'url') {
            lines.push(`                  <item type="voice" isRef="False">${escapeXml(q.assets.audio.url)}</item>`);
            scenarioAtoms.push(`                <atom type="voice">${escapeXml(q.assets.audio.url)}</atom>`);
          }
          if (musName) {
            lines.push(`                  <item type="image">@${escapeXml(musName)}</item>`);
          } else if (q.assets.music?.kind === 'url') {
            lines.push(`                  <item type="image" isRef="False">${escapeXml(q.assets.music.url)}</item>`);
          }
          if (txtName) {
            lines.push(`                  <item type="image">@${escapeXml(txtName)}</item>`);
          } else if (q.assets.text?.kind === 'url') {
            lines.push(`                  <item type="image" isRef="False">${escapeXml(q.assets.text.url)}</item>`);
          }
        } else {
          if (q.question) {
            lines.push(`                  <item type="text">${escapeXml(q.question)}</item>`);
            scenarioAtoms.push(`                <atom type="text">${escapeXml(q.question)}</atom>`);
          }

          const emitImage = () => {
            if (!qImageRef) return;
            const imgName = putBlob(qImageRef, 'Images', `${safeQId}_qimage`);
            if (imgName) {
              lines.push(`                  <item type="image">@${escapeXml(imgName)}</item>`);
              scenarioAtoms.push(`                <atom type="image">@${escapeXml(imgName)}</atom>`);
            } else if (qImageRef.kind === 'url') {
              lines.push(`                  <item type="image" isRef="False">${escapeXml(qImageRef.url)}</item>`);
              scenarioAtoms.push(`                <atom type="image">${escapeXml(qImageRef.url)}</atom>`);
            }
          };

          const emitAudio = () => {
            if (!qAudioRef) return;
            const audName = putBlob(qAudioRef, 'Audio', `${safeQId}_audio`);
            if (audName) {
              lines.push(`                  <item type="voice">@${escapeXml(audName)}</item>`);
              scenarioAtoms.push(`                <atom type="voice">@${escapeXml(audName)}</atom>`);
            } else if (qAudioRef.kind === 'url') {
              lines.push(`                  <item type="voice" isRef="False">${escapeXml(qAudioRef.url)}</item>`);
              scenarioAtoms.push(`                <atom type="voice">${escapeXml(qAudioRef.url)}</atom>`);
            }
          };

          const emitVideo = () => {
            if (!qVideoRef) return;
            const vidName = putBlob(qVideoRef, 'Video', `${safeQId}_video`);
            if (vidName) {
              lines.push(`                  <item type="video">@${escapeXml(vidName)}</item>`);
              scenarioAtoms.push(`                <atom type="video">@${escapeXml(vidName)}</atom>`);
            } else if (qVideoRef.kind === 'url') {
              lines.push(`                  <item type="video" isRef="False">${escapeXml(qVideoRef.url)}</item>`);
              scenarioAtoms.push(`                <atom type="video">${escapeXml(qVideoRef.url)}</atom>`);
            }
          };

          // Preserve question primary media type ordering so image+audio questions stay "image" on re-parse.
          if (q.type === 'image') {
            emitImage();
            emitAudio();
            emitVideo();
          } else if (q.type === 'video') {
            emitVideo();
            emitAudio();
            emitImage();
          } else {
            emitAudio();
            emitVideo();
            emitImage();
          }
        }

        if (q.extraQuestionItems) {
          for (const extra of q.extraQuestionItems) {
            if (extra.type !== 'say' && extra.type !== 'text') {
              lines.push(`                  <item type="${escapeXml(extra.type)}"${formatAttrs(extra.attrs)}>${escapeXml(extra.text)}</item>`);
            }
          }
        }

        lines.push(`                </param>`);

        const hasAnswerContent = Boolean(
          (q.answer || aImageRef || aAudioRef || aVideoRef) && q.type !== 'mashup'
        );
        if (hasAnswerContent) {
          lines.push(`                <param name="answer" type="content">`);
          if (q.answer) {
            lines.push(`                  <item type="text">${escapeXml(q.answer)}</item>`);
          }
          if (aImageRef) {
            const name = putBlob(aImageRef, 'Images', `${safeQId}_aimage`);
            if (name) {
              lines.push(`                  <item type="image">@${escapeXml(name)}</item>`);
            } else if (aImageRef.kind === 'url') {
              lines.push(`                  <item type="image" isRef="False">${escapeXml(aImageRef.url)}</item>`);
            }
          }
          if (aAudioRef) {
            const name = putBlob(aAudioRef, 'Audio', `${safeQId}_aaudio`);
            if (name) {
              lines.push(`                  <item type="voice">@${escapeXml(name)}</item>`);
            } else if (aAudioRef.kind === 'url') {
              lines.push(`                  <item type="voice" isRef="False">${escapeXml(aAudioRef.url)}</item>`);
            }
          }
          if (aVideoRef) {
            const name = putBlob(aVideoRef, 'Video', `${safeQId}_avideo`);
            if (name) {
              lines.push(`                  <item type="video">@${escapeXml(name)}</item>`);
            } else if (aVideoRef.kind === 'url') {
              lines.push(`                  <item type="video" isRef="False">${escapeXml(aVideoRef.url)}</item>`);
            }
          }
          lines.push(`                </param>`);
        }

        if (q.type === 'select' && q.choices && q.choices.length > 0) {
          lines.push(`                <param name="answerType" type="string">select</param>`);
          lines.push(`                <param name="answerOptions" type="group">`);
          q.choices.forEach((opt, idx) => {
            const [key, label] = optionParts(opt, idx);
            lines.push(`                  <param name="${escapeXml(key)}" type="string">${escapeXml(label)}</param>`);
          });
          lines.push(`                </param>`);
        }

        lines.push(`              </params>`);

        lines.push(`              <scenario>`);
        lines.push(...scenarioAtoms);
        lines.push(`              </scenario>`);

        lines.push(`              <right>`);
        lines.push(`                <answer>${escapeXml(q.answer || '')}</answer>`);
        if (q.alternateAnswers) {
          for (const alt of q.alternateAnswers) {
            if (alt.trim()) {
              lines.push(`                <answer>${escapeXml(alt)}</answer>`);
            }
          }
        }
        lines.push(`              </right>`);
        if (q.extraChildrenXml) {
          for (const childXml of q.extraChildrenXml) {
            lines.push(`              ${childXml}`);
          }
        }
        lines.push(`            </question>`);
      }

      lines.push(`          </questions>`);
      lines.push(`        </theme>`);
    }

    lines.push(`      </themes>`);
    lines.push(`    </round>`);
  }

  lines.push(`  </rounds>`);
  lines.push(`</package>`);

  zip.file('content.xml', lines.join('\n') + '\n');

  const compressionLevel = options.compressionLevel ?? 1;
  return zip.generateAsync({
    type: 'uint8array',
    compression: compressionLevel > 0 ? 'DEFLATE' : 'STORE',
    compressionOptions: compressionLevel > 0 ? { level: compressionLevel } : undefined,
  });
}
