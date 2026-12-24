import { optionParts } from '../utils/answerOptions';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { Question, FileStorage, QuestionType, SpecialType } from '../types';

interface SiqAtom {
    '@_type': string; // text, say, image, video, voice, marker, audio
    '#text'?: string;
    '@_time'?: string;
}

interface SiqItem {
    '@_type': string; // image, video, voice, text, audio
    '@_isRef'?: string;
    '#text'?: string;
}

interface SiqParam {
    '@_name': string;
    '@_type'?: string; // content
    item?: SiqItem | SiqItem[];
}

interface SiqScenario {
    atom: SiqAtom | SiqAtom[];
}

interface SiqAnswer {
    '#text': string;
}

interface SiqRight {
    answer: SiqAnswer | SiqAnswer[];
}

interface SiqQuestion {
    '@_price': string;
    scenario?: SiqScenario;
    right?: SiqRight;
    params?: { param: SiqParam[] | SiqParam };
}

interface SiqTheme {
    '@_name': string;
    questions?: { question: SiqQuestion[] | SiqQuestion };
}

interface SiqRound {
    '@_name': string;
    '@_type'?: string;
    themes?: { theme: SiqTheme[] | SiqTheme };
}

interface SiqPackage {
    package: {
        rounds: { round: SiqRound[] | SiqRound };
    };
}

export class SiqService {
    private parser: XMLParser;

    constructor() {
        this.parser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
        });
    }

    /**
     * Parse .siq file and convert to GameState questions
     */
    async parseSiq(file: File): Promise<{ questions: Question[]; fileStorage: FileStorage; roundTypes: Record<string, 'regular' | 'final'> }> {
        const zip = new JSZip();
        const contents = await zip.loadAsync(file);

        const contentXml = await contents.file('content.xml')?.async('string');
        if (!contentXml) {
            throw new Error('Invalid .siq file: content.xml not found');
        }

        const xmlObj = this.parser.parse(contentXml);
        const questions: Question[] = [];
        const fileStorage: FileStorage = {};
        const roundTypes: Record<string, 'regular' | 'final'> = {};

        // 0. Pre-index all files in the ZIP for fast and robust lookup
        // This handles cases where files are in the root, standard folders, or messy subfolders
        // Also handles case-insensitivity, leading/trailing spaces, and Unicode normalization (NFC/NFD)
        const zipFileMap = new Map<string, string>(); // normalized path -> original path
        const baseNameMap = new Map<string, string>(); // normalized base name -> original path

        const normalizeSearch = (s: string) => {
            if (!s) return '';
            return s.trim()
                .toLowerCase()
                .normalize('NFC')
                .replace(/\s+/g, ' '); // collapse multiple spaces
        };

        const getMimeType = (filename: string, blobType: string): string => {
            if (blobType && blobType !== 'application/octet-stream') return blobType;
            const ext = filename.split('.').pop()?.toLowerCase();
            switch (ext) {
                case 'png': return 'image/png';
                case 'jpg':
                case 'jpeg':
                case 'jpe': return 'image/jpeg';
                case 'gif': return 'image/gif';
                case 'webp': return 'image/webp';
                case 'mp3': return 'audio/mpeg';
                case 'wav': return 'audio/wav';
                case 'ogg': return 'audio/ogg';
                case 'mp4': return 'video/mp4';
                case 'webm': return 'video/webm';
                case 'mov': return 'video/quicktime';
                default: return blobType || 'application/octet-stream';
            }
        };

        Object.keys(contents.files).forEach(path => {
            const entry = contents.files[path];
            if (entry.dir) return;

            // Standard normalized path
            const normPath = normalizeSearch(path);
            zipFileMap.set(normPath, path);

            // Also index by decoded and encoded versions if they differ
            try {
                const decoded = normalizeSearch(decodeURIComponent(path));
                if (decoded !== normPath) zipFileMap.set(decoded, path);
            } catch (e) { }

            try {
                const encoded = normalizeSearch(encodeURIComponent(path).replace(/%2F/g, '/'));
                if (encoded !== normPath) zipFileMap.set(encoded, path);
            } catch (e) { }

            // Base name index
            const bName = path.split(/[/\\]/).pop() || path;
            const normBase = normalizeSearch(bName);
            baseNameMap.set(normBase, path);

            // Variants for base name (like replacing + with space or vice versa)
            baseNameMap.set(normBase.replace(/\+/g, ' '), path);
            baseNameMap.set(normBase.replace(/ /g, '+'), path);
        });

        // Helper to extract media
        const extractFile = async (filename: string, type: 'Images' | 'Audio' | 'Video'): Promise<File | undefined> => {
            if (!filename) return undefined;

            try {
                // 1. Basic cleaning
                const rawName = filename.replace(/^@/, '');
                const cleanName = rawName.trim();
                const baseName = cleanName.split(/[/\\]/).pop() || cleanName;

                // 2. Generate search candidates
                const candidates = new Set<string>();
                candidates.add(cleanName);
                candidates.add(baseName);
                candidates.add(rawName);

                // Add variant: Unicode normalization
                candidates.add(cleanName.normalize('NFC'));
                candidates.add(cleanName.normalize('NFD'));

                // Add variant: URL encoding/decoding
                try { candidates.add(decodeURIComponent(cleanName)); } catch (e) { }
                try { candidates.add(decodeURIComponent(baseName)); } catch (e) { }
                try {
                    candidates.add(encodeURIComponent(cleanName).replace(/%2F/g, '/').replace(/\(/g, '%28').replace(/\)/g, '%29'));
                } catch (e) { }

                // Add variant: common SI naming quirks
                candidates.add(cleanName.replace(/\+/g, ' '));
                candidates.add(cleanName.replace(/ /g, '+'));
                candidates.add(cleanName.replace(/&amp;/g, '&').replace(/&quot;/g, '"'));

                // 3. Try to find the file using indexed maps
                const prefixes = ['', `${type}/`, `Images/`, `Audio/`, `Video/`, `Texts/`, `${type.toLowerCase()}/`];

                for (const prefix of prefixes) {
                    for (const cand of candidates) {
                        const normCand = normalizeSearch(prefix + cand);
                        const actualPath = zipFileMap.get(normCand);
                        if (actualPath && contents.files[actualPath]) {
                            const blob = await contents.file(actualPath)!.async('blob');
                            const mimeType = getMimeType(actualPath, blob.type);
                            return new File([blob], baseName, { type: mimeType });
                        }
                    }
                }

                // 4. Try base name matching with variants
                for (const cand of candidates) {
                    const normBase = normalizeSearch(cand.split(/[/\\]/).pop() || cand);
                    const fallbackPath = baseNameMap.get(normBase);
                    if (fallbackPath) {
                        const blob = await contents.file(fallbackPath)!.async('blob');
                        const mimeType = getMimeType(fallbackPath, blob.type);
                        return new File([blob], baseName, { type: mimeType });
                    }
                }

                // 5. Desperate search: sequence match
                const targetBase = normalizeSearch(baseName);
                if (targetBase.length > 5) {
                    const match = Array.from(baseNameMap.keys()).find(k => k.includes(targetBase) || targetBase.includes(k));
                    if (match) {
                        const targetPath = baseNameMap.get(match)!;
                        const blob = await contents.file(targetPath)!.async('blob');
                        const mimeType = getMimeType(targetPath, blob.type);
                        return new File([blob], baseName, { type: mimeType });
                    }
                }

            } catch (err) {
                console.error(`SiqService: Error extracting ${filename}:`, err);
            }

            console.warn(`SiqService: Could not find file ${filename} (type: ${type})`);
            return undefined;
        };

        const processRound = async (round: SiqRound, index: number, total: number) => {
            const roundName = round['@_name'];
            // Only mark as 'final' if explicitly set in XML
            // This prevents regular rounds named "Final" from being treated as interactive final rounds
            const isExplicitFinal = round['@_type'] === 'final';
            const roundType = isExplicitFinal ? 'final' : 'regular';
            roundTypes[roundName] = roundType;

            const themes = this.asArray(round.themes?.theme);

            for (const theme of themes) {
                const category = theme['@_name'];
                const themeQuestions = this.asArray(theme.questions?.question);

                for (const q of themeQuestions) {
                    // Price can be an attribute or a child element
                    // SI-pedia sometimes uses cost, or different case
                    const anyQ = q as any;
                    let priceValue = q['@_price'] || anyQ['@_cost'] || anyQ['@_value'] || anyQ['@_Price'];

                    if (priceValue === undefined) {
                        // Try child elements
                        if ((q as any).price) priceValue = this.getText((q as any).price);
                        else if ((q as any).cost) priceValue = this.getText((q as any).cost);
                        else if ((q as any).value) priceValue = this.getText((q as any).value);
                    }

                    const price = parseInt(String(priceValue), 10) || 0;

                    // Parse Question Content
                    const questionItems = this.extractContentItems(q, 'question');
                    const questionData = await this.parseContentItems(questionItems, extractFile);

                    // Parse Answer Content
                    const answerItems = this.extractContentItems(q, 'answer');
                    const answerData = await this.parseContentItems(answerItems, extractFile);

                    // Parse text answer
                    const answers = this.asArray(q.right?.answer);
                    let answerText = answers.length > 0 ? this.getText(answers[0]) : '';

                    if (answerData.text && answerData.text.trim() !== answerText.trim()) {
                        answerText = answerText ? `${answerText} (${answerData.text})` : answerData.text;
                    }

                    // Parse options for 'select' type (Schema v5+)
                    let answerOptions: string[] = [];
                    let finalType = questionData.type;

                    if (q.params?.param) {
                        const params = this.asArray(q.params.param);
                        const typeParam = params.find(p => p['@_name'] === 'answerType');
                        if (typeParam && this.getText(typeParam) === 'select') {
                            finalType = 'select';
                            const optionsGroup = params.find(p => p['@_name'] === 'answerOptions' && p['@_type'] === 'group');
                            if (optionsGroup && (optionsGroup as any).param) {
                                const optionParams = this.asArray((optionsGroup as any).param);
                                answerOptions = optionParams.map(opt => {
                                    // Option text might be directly in param text or inside nested item
                                    let text = this.getText(opt);
                                    if (!text && (opt as any).item) {
                                        const items = this.asArray((opt as any).item);
                                        if (items.length > 0) text = this.getText(items[0]);
                                    }
                                    return `${opt['@_name']}: ${text}`;
                                });
                            }
                        }
                    }

                    // Resolve answer letter to full option text at parse time (single source of truth)
                    // e.g. "b" → "b: Лондон" — consumers don't need to repeat this logic
                    if (finalType === 'select' && answerText && answerOptions.length > 0) {
                        const letter = answerText.trim().toLowerCase();
                        const matched = answerOptions.find(opt =>
                            opt.toLowerCase().startsWith(letter + ':') ||
                            opt.toLowerCase().startsWith(letter + ' ')
                        );
                        if (matched) answerText = matched;
                    }

                    // Parse special type (bagcat, sponsored, etc.)
                    let specialType: SpecialType = null;
                    let specialDesc = '';

                    const qTypeRaw = (q as any).type;
                    let typeName = '';
                    let typeSource: any = null;

                    if (qTypeRaw) {
                        // Standard format: type is a child element
                        typeSource = Array.isArray(qTypeRaw) ? qTypeRaw[0] : qTypeRaw;
                        typeName = typeSource['@_name'];
                        if (!typeName && typeof typeSource === 'string') typeName = typeSource;
                    } else if ((q as any)['@_type']) {
                        // Legacy format: type is an attribute of question
                        typeName = (q as any)['@_type'];
                        typeSource = q;
                    }

                    if (typeName) {
                        const lowerTypeName = typeName.toLowerCase();

                        // Helper to extract params from various sources
                        const getParams = () => {
                            let validParams: any[] = [];
                            // 1. Direct param children
                            if (typeSource.param) {
                                validParams = [...validParams, ...this.asArray(typeSource.param)];
                            }
                            // 2. Nested params object
                            if (typeSource.params?.param) {
                                validParams = [...validParams, ...this.asArray(typeSource.params.param)];
                            }
                            return validParams;
                        };

                        const params = getParams();

                        if (lowerTypeName === 'bagcat' || lowerTypeName === 'cat') {
                            specialType = 'cat';

                            let themeValue = '';
                            let costValue = '';

                            if (params.length > 0) {
                                const themeParam = params.find(p => p['@_name'] === 'theme');
                                const costParam = params.find(p => p['@_name'] === 'cost');
                                themeValue = this.getText(themeParam);
                                costValue = this.getText(costParam);
                            }

                            // Fallback: Try attributes on typeSource
                            if (!themeValue) themeValue = typeSource['@_theme'] || '';
                            if (!costValue) costValue = typeSource['@_cost'] || '';

                            specialDesc = `Тема: ${themeValue}, Стоимость: ${costValue}`;
                        } else if (lowerTypeName === 'sponsored') {
                            specialType = 'bet';
                            specialDesc = 'Вопрос со ставкой';
                        } else if (lowerTypeName === 'secret') {
                            specialType = 'special';

                            const modeParam = params.find(p => p['@_name'] === 'selectionMode');
                            const mode = this.getText(modeParam);

                            switch (mode) {
                                case 'exceptCurrent':
                                    specialDesc = 'Секретный вопрос (Отдать другому)';
                                    break;
                                case 'current':
                                    specialDesc = 'Секретный вопрос (Играть самому)';
                                    break;
                                case 'any':
                                    specialDesc = 'Секретный вопрос (Выбор игрока)';
                                    break;
                                default:
                                    specialDesc = 'Секретный вопрос';
                            }
                        } else if (lowerTypeName === 'stake') {
                            specialType = 'auction';
                            specialDesc = 'Своя игра (Аукцион)';
                        }
                    }

                    if (typeName && typeName.toLowerCase() === 'mashup') {
                        finalType = 'mashup';
                    }

                    const qId = `${roundName}_${category}_${price}_${Math.random().toString(36).substr(2, 5)}`;
                    const cleanId = qId.replace(/[^a-zA-Z0-9_-]/g, '');

                    const isMashup = finalType === 'mashup';
                    const musicFile = isMashup ? questionData.images?.[0] : undefined;
                    const textFile = isMashup ? questionData.images?.[1] : undefined;
                    const mainAudioFile = isMashup ? questionData.audio : undefined;

                    const newQuestion: Question = {
                        id: cleanId,
                        round: roundName,
                        category: category,
                        score: price,
                        played: false,
                        type: finalType,
                        question: isMashup ? undefined : questionData.text,
                        answer: answerText,
                        answerOptions: answerOptions.length > 0 ? answerOptions : undefined,
                        specialType: specialType,
                        specialDescription: specialDesc,

                        // Question Media URLs
                        questionImageUrl: (!isMashup && questionData.image) ? URL.createObjectURL(questionData.image) : (!isMashup ? questionData.imageUrl : undefined),
                        questionAudioUrl: (!isMashup && questionData.audio) ? URL.createObjectURL(questionData.audio) : (!isMashup ? questionData.audioUrl : undefined),
                        questionVideoUrl: (!isMashup && questionData.video) ? URL.createObjectURL(questionData.video) : (!isMashup ? questionData.videoUrl : undefined),

                        // Answer Media URLs
                        answerImageUrl: answerData.image ? URL.createObjectURL(answerData.image) : answerData.imageUrl,
                        answerAudioUrl: answerData.audio ? URL.createObjectURL(answerData.audio) : answerData.audioUrl,
                        answerVideoUrl: answerData.video ? URL.createObjectURL(answerData.video) : answerData.videoUrl,

                        // Original media (legacy compat)
                        audioUrl: isMashup ? (mainAudioFile ? URL.createObjectURL(mainAudioFile) : undefined) : (questionData.audio ? URL.createObjectURL(questionData.audio) : questionData.audioUrl),
                        videoUrl: questionData.video ? URL.createObjectURL(questionData.video) : questionData.videoUrl,
                        audioFileName: isMashup ? mainAudioFile?.name : questionData.audio?.name,
                        videoFileName: questionData.video?.name,

                        // Mashup specific
                        previewMusic: musicFile ? URL.createObjectURL(musicFile) : undefined,
                        previewText: textFile ? URL.createObjectURL(textFile) : undefined
                    };

                    // Store files
                    const storageEntry: FileStorage[string] = {};
                    if (isMashup) {
                        if (mainAudioFile) storageEntry.audio = mainAudioFile;
                        if (musicFile) storageEntry.music = musicFile;
                        if (textFile) storageEntry.text = textFile;
                    } else {
                        if (questionData.image) storageEntry.questionImage = questionData.image;
                        if (questionData.audio) storageEntry.questionAudio = questionData.audio;
                        if (questionData.video) storageEntry.questionVideo = questionData.video;
                        if (questionData.audio) storageEntry.audio = questionData.audio;
                        if (questionData.video) storageEntry.video = questionData.video;
                    }
                    if (answerData.image) storageEntry.answerImage = answerData.image;
                    if (answerData.audio) storageEntry.answerAudio = answerData.audio;
                    if (answerData.video) storageEntry.answerVideo = answerData.video;

                    if (Object.keys(storageEntry).length > 0) {
                        fileStorage[cleanId] = storageEntry;
                    }

                    questions.push(newQuestion);
                }
            }
        };

        const packageRounds = this.asArray(xmlObj.package?.rounds?.round);
        for (let i = 0; i < packageRounds.length; i++) {
            const round = packageRounds[i];
            await processRound(round, i, packageRounds.length);
        }

        return { questions, fileStorage, roundTypes };
    }

    private asArray<T>(item: T | T[] | undefined): T[] {
        if (!item) return [];
        return Array.isArray(item) ? item : [item];
    }

    /**
     * Safe text extraction from an item that might be a string, number, or an object with #text
     */
    private getText(item: any): string {
        if (item === null || item === undefined) return '';
        if (typeof item === 'string') return item;
        if (typeof item === 'number' || typeof item === 'boolean') return String(item);

        const text = item['#text'];
        if (text !== undefined && text !== null) return String(text);

        return '';
    }

    /**
     * Extract content items from a question, handling different schema versions.
     * @param target 'question' or 'answer'
     */
    private extractContentItems(q: SiqQuestion, target: 'question' | 'answer'): { type: string; text: string }[] {
        // 1. Try 'params' (Schema v5+)
        if (q.params?.param) {
            const params = this.asArray(q.params.param);
            const param = params.find(p => p['@_name'] === target);
            if (param && param.item) {
                const items = this.asArray(param.item);
                return items.map(item => ({
                    type: item['@_type'] || 'text',
                    text: this.getText(item)
                }));
            }
        }

        // 2. Try 'scenario' (Schema v4 and older) - ONLY applies to 'question'
        if (target === 'question' && q.scenario?.atom) {
            const atoms = this.asArray(q.scenario.atom);
            return atoms.map(atom => ({
                type: atom['@_type'] || 'text',
                text: this.getText(atom)
            }));
        }

        return [];
    }


    private async parseContentItems(
        items: { type: string; text: string }[],
        extractor: (name: string, type: 'Images' | 'Audio' | 'Video') => Promise<File | undefined>
    ): Promise<{
        type: QuestionType;
        text?: string;
        image?: File;
        images?: File[];
        audio?: File;
        video?: File; imageUrl?: string; audioUrl?: string; videoUrl?: string;
    }> {
        let type: QuestionType = 'text';
        let textParts: string[] = [];
        let images: File[] = [];
        let audio: File | undefined;
        let video: File | undefined; let imageUrl: string | undefined; let audioUrl: string | undefined; let videoUrl: string | undefined; const isDirectUrl = (s: string) => /^(https?:\/\/|data:)/i.test(s.trim());

        for (const item of items) {
            const content = item.text;

            switch (item.type) {
                case 'text':
                case 'say':
                    if (content && !content.startsWith('@')) {
                        textParts.push(content);
                    }
                    break;
                case 'image':
                    if (content) {
                        if (isDirectUrl(content)) { imageUrl = content.trim(); } else { const img = await extractor(content, 'Images'); if (img) images.push(img); }

                        if (type === 'text') type = 'image';
                    }
                    break;
                case 'voice':
                case 'audio': // Added explicit support for 'audio' type
                    if (content) {
                        if (isDirectUrl(content)) { audioUrl = content.trim(); } else { audio = await extractor(content, 'Audio'); }
                        if (type === 'text') type = 'audio';
                    }
                    break;
                case 'video':
                    if (content) {
                        if (isDirectUrl(content)) { videoUrl = content.trim(); } else { video = await extractor(content, 'Video'); }
                        type = 'video';
                    }
                    break;
            }
        }

        return {
            type,
            text: textParts.join('\n').trim() || undefined,
            image: images[0],
            images,
            audio,
            video, imageUrl, audioUrl, videoUrl
        };
    }

    /**
     * Build .siq file from questions and file storage
     */
    private async tryFetchUrlBlob(url: string): Promise<Blob | null> {
        if (!url || /youtube\.com|youtu\.be/i.test(url)) return null;
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timer);
            if (!res.ok) return null;
            const ct = res.headers.get('content-type') || '';
            if (ct.includes('text/html')) return null;
            return await res.blob();
        } catch {
            return null;
        }
    }

    async buildSiq(
        questions: Question[],
        fileStorage: FileStorage,
        packageName: string,
        roundTypes: Record<string, 'regular' | 'final'>
    ): Promise<Blob> {
        const zip = new JSZip();

        // Escape XML helper
        const escapeXml = (unsafe: string): string => {
            if (!unsafe) return '';
            return unsafe.replace(/[<>&'"]/g, (c) => {
                switch (c) {
                    case '<': return '&lt;';
                    case '>': return '&gt;';
                    case '&': return '&amp;';
                    case '\'': return '&apos;';
                    case '"': return '&quot;';
                    default: return c;
                }
            });
        };

        // Group questions by round -> theme
        const roundsMap = new Map<string, Map<string, Question[]>>();
        const roundsOrder: string[] = [];

        questions.forEach(q => {
            if (!roundsMap.has(q.round)) {
                roundsMap.set(q.round, new Map<string, Question[]>());
                roundsOrder.push(q.round);
            }
            const themeMap = roundsMap.get(q.round)!;
            if (!themeMap.has(q.category)) {
                themeMap.set(q.category, []);
            }
            themeMap.get(q.category)!.push(q);
        });

        // 1. Build content.xml
        let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
        const uuid = 'siq-' + Math.random().toString(36).substr(2, 9);
        const dateStr = new Date().toLocaleDateString('ru-RU');
        xml += `<package name="${escapeXml(packageName || 'SIGame Package')}" version="4" id="${uuid}" date="${dateStr}" difficulty="5" xmlns="http://vladimirkhil.com/ygpackage3.0.xsd">\n`;
        xml += `  <rounds>\n`;

        for (const roundName of roundsOrder) {
            const isFinal = roundTypes[roundName] === 'final';
            xml += `    <round name="${escapeXml(roundName)}"${isFinal ? ' type="final"' : ''}>\n`;
            xml += `      <themes>\n`;

            const themeMap = roundsMap.get(roundName)!;
            for (const [themeName, themeQuestions] of themeMap.entries()) {
                xml += `        <theme name="${escapeXml(themeName)}">\n`;
                xml += `          <questions>\n`;

                // Sort by price/score
                const sortedQ = [...themeQuestions].sort((a, b) => a.score - b.score);
                for (const q of sortedQ) {
                    xml += `            <question price="${q.score}">\n`;

                    const files = fileStorage[q.id] || {};
                    const getExt = (file: File | undefined, defaultExt: string) => {
                        if (!file) return defaultExt;
                        return file.name.split('.').pop() || defaultExt;
                    };

                    const audioName = files.audio ? `${q.id}_audio.${getExt(files.audio, 'mp3')}` : `${q.id}_audio.mp3`;
                    const videoName = files.video ? `${q.id}_video.${getExt(files.video, 'mp4')}` : `${q.id}_video.mp4`;
                    const qimageName = files.questionImage ? `${q.id}_qimage.${getExt(files.questionImage, 'jpg')}` : `${q.id}_qimage.jpg`;
                    const qaudioName = (files.questionAudio && files.questionAudio !== files.audio) ? `${q.id}_qaudio.${getExt(files.questionAudio, 'mp3')}` : audioName;
                    const qvideoName = (files.questionVideo && files.questionVideo !== files.video) ? `${q.id}_qvideo.${getExt(files.questionVideo, 'mp4')}` : videoName;

                    const aimageName = files.answerImage ? `${q.id}_aimage.${getExt(files.answerImage, 'jpg')}` : `${q.id}_aimage.jpg`;
                    const aaudioName = files.answerAudio ? `${q.id}_aaudio.${getExt(files.answerAudio, 'mp3')}` : `${q.id}_aaudio.mp3`;
                    const avideoName = files.answerVideo ? `${q.id}_avideo.${getExt(files.answerVideo, 'mp4')}` : `${q.id}_avideo.mp4`;

                    const musicName = files.music ? `${q.id}_music.${getExt(files.music, 'png')}` : `${q.id}_music.png`;
                    const textName = files.text ? `${q.id}_text.${getExt(files.text, 'png')}` : `${q.id}_text.png`;

                    // Special type element
                    if (q.specialType) {
                        if (q.specialType === 'cat') {
                            const themeMatch = q.specialDescription?.match(/Тема:\s*(.*?),/i) || q.specialDescription?.match(/theme:\s*(.*?),/i);
                            const costMatch = q.specialDescription?.match(/Стоимость:\s*(.*)$/i) || q.specialDescription?.match(/cost:\s*(.*)$/i);
                            const theme = themeMatch ? themeMatch[1]?.trim() : 'Другая тема';
                            const cost = costMatch ? costMatch[1]?.trim() : '100';
                            xml += `              <type name="cat">\n`;
                            xml += `                <param name="theme">${escapeXml(theme)}</param>\n`;
                            xml += `                <param name="cost">${escapeXml(cost)}</param>\n`;
                            xml += `              </type>\n`;
                        } else if (q.specialType === 'bet') {
                            xml += `              <type name="sponsored" />\n`;
                        } else if (q.specialType === 'auction') {
                            xml += `              <type name="stake" />\n`;
                        } else if (q.specialType === 'special') {
                            let mode = 'any';
                            if (q.specialDescription?.includes('Играть самому')) mode = 'current';
                            else if (q.specialDescription?.includes('Отдать другому')) mode = 'exceptCurrent';
                            xml += `              <type name="secret">\n`;
                            xml += `                <param name="selectionMode">${escapeXml(mode)}</param>\n`;
                            xml += `              </type>\n`;
                        }
                    } else if (q.type === 'mashup') {
                        xml += `              <type name="mashup" />\n`;
                    }

                    // Params
                    xml += `              <params>\n`;

                    // Question param
                    xml += `                <param name="question" type="content">\n`;
                    if (q.type === 'mashup') {
                        xml += `                  <item type="voice">@${escapeXml(audioName)}</item>\n`;
                        xml += `                  <item type="image">@${escapeXml(musicName)}</item>\n`;
                        xml += `                  <item type="image">@${escapeXml(textName)}</item>\n`;

                        // Add to zip
                        if (files.audio) zip.file(`Audio/${audioName}`, files.audio);
                        if (files.music) zip.file(`Images/${musicName}`, files.music);
                        if (files.text) zip.file(`Images/${textName}`, files.text);
                    } else {
                        if (q.question) {
                            xml += `                  <item type="text">${escapeXml(q.question)}</item>\n`;
                        }

                        if (q.type === 'audio' && files.audio) {
                            xml += `                  <item type="voice">@${escapeXml(audioName)}</item>\n`;
                            zip.file(`Audio/${audioName}`, files.audio);
                        } else if (q.type === 'video' && files.video) {
                            xml += `                  <item type="video">@${escapeXml(videoName)}</item>\n`;
                            zip.file(`Video/${videoName}`, files.video);
                        }

                        if (files.questionImage) {
                            xml += `                  <item type="image">@${escapeXml(qimageName)}</item>\n`;
                            zip.file(`Images/${qimageName}`, files.questionImage);
                        }
                        if (files.questionAudio) {
                            xml += `                  <item type="voice">@${escapeXml(qaudioName)}</item>\n`;
                            zip.file(`Audio/${qaudioName}`, files.questionAudio);
                        }
                        if (files.questionVideo) {
                            xml += `                  <item type="video">@${escapeXml(qvideoName)}</item>\n`;
                            zip.file(`Video/${qvideoName}`, files.questionVideo); } if (!files.questionImage && q.questionImageUrl) { const blob = await this.tryFetchUrlBlob(q.questionImageUrl); if (blob) { zip.file(`Images/${qimageName}`, blob); xml += `                  <item type="image">@${escapeXml(qimageName)}</item>\n`; } else { xml += `                  <item type="image" isRef="False">${escapeXml(q.questionImageUrl)}</item>\n`; } } if (!files.audio && !files.questionAudio && (q.questionAudioUrl || q.audioUrl)) { const aUrl = (q.questionAudioUrl || q.audioUrl)!; const blob = await this.tryFetchUrlBlob(aUrl); if (blob) { zip.file(`Audio/${audioName}`, blob); xml += `                  <item type="voice">@${escapeXml(audioName)}</item>\n`; } else { xml += `                  <item type="voice" isRef="False">${escapeXml(aUrl)}</item>\n`; } } if (!files.video && !files.questionVideo && (q.questionVideoUrl || q.videoUrl)) { const vUrl = (q.questionVideoUrl || q.videoUrl)!; xml += `                  <item type="video" isRef="False">${escapeXml(vUrl)}</item>\n`;
                        }
                    }
                    xml += `                </param>\n`;

                    // Answer param (if present)
                    const hasAnswerContent = q.answer || files.answerImage || files.answerAudio || files.answerVideo || q.answerImageUrl || q.answerAudioUrl || q.answerVideoUrl;
                    if (hasAnswerContent && q.type !== 'mashup') {
                        xml += `                <param name="answer" type="content">\n`;
                        if (q.answer) {
                            xml += `                  <item type="text">${escapeXml(q.answer)}</item>\n`;
                        }
                        if (files.answerImage) {
                            xml += `                  <item type="image">@${escapeXml(aimageName)}</item>\n`;
                            zip.file(`Images/${aimageName}`, files.answerImage);
                        }
                        if (files.answerAudio) {
                            xml += `                  <item type="voice">@${escapeXml(aaudioName)}</item>\n`;
                            zip.file(`Audio/${aaudioName}`, files.answerAudio);
                        }
                        if (files.answerVideo) {
                            xml += `                  <item type="video">@${escapeXml(avideoName)}</item>\n`;
                            zip.file(`Video/${avideoName}`, files.answerVideo); } if (!files.answerImage && q.answerImageUrl) { const blob = await this.tryFetchUrlBlob(q.answerImageUrl); if (blob) { zip.file(`Images/${aimageName}`, blob); xml += `                  <item type="image">@${escapeXml(aimageName)}</item>\n`; } else { xml += `                  <item type="image" isRef="False">${escapeXml(q.answerImageUrl)}</item>\n`; } } if (!files.answerAudio && q.answerAudioUrl) { const blob = await this.tryFetchUrlBlob(q.answerAudioUrl); if (blob) { zip.file(`Audio/${aaudioName}`, blob); xml += `                  <item type="voice">@${escapeXml(aaudioName)}</item>\n`; } else { xml += `                  <item type="voice" isRef="False">${escapeXml(q.answerAudioUrl)}</item>\n`; } } if (!files.answerVideo && q.answerVideoUrl) { xml += `                  <item type="video" isRef="False">${escapeXml(q.answerVideoUrl)}</item>\n`;
                        }
                        xml += `                </param>\n`;
                    }

                    // Select options
                    if (q.type === 'select' && q.answerOptions) {
                        xml += `                <param name="answerType" type="string">select</param>\n`;
                        xml += `                <param name="answerOptions" type="group">\n`;
                        q.answerOptions.forEach((opt, idx) => {
                            const [name, val] = optionParts(opt, idx);
                            xml += `                  <param name="${escapeXml(name)}" type="string">${escapeXml(val)}</param>\n`;
                        });
                        xml += `                </param>\n`;
                    }

                    xml += `              </params>\n`;

                    // Scenario (for v4 compatibility)
                    xml += `              <scenario>\n`;
                    if (q.type === 'mashup') {
                        xml += `                <atom type="voice">@${escapeXml(audioName)}</atom>\n`;
                    } else {
                        if (q.question) {
                            xml += `                <atom type="text">${escapeXml(q.question)}</atom>\n`;
                        }
                        if (q.type === 'audio' && files.audio) {
                            xml += `                <atom type="voice">@${escapeXml(audioName)}</atom>\n`;
                        } else if (q.type === 'video' && files.video) {
                            xml += `                <atom type="video">@${escapeXml(videoName)}</atom>\n`;
                        }
                        if (files.questionImage) {
                            xml += `                <atom type="image">@${escapeXml(qimageName)}</atom>\n`; } else if (q.questionImageUrl) { const hasPackedImg = Boolean(zip.file(`Images/${qimageName}`)); xml += `                <atom type="image">${escapeXml(hasPackedImg ? '@' + qimageName : q.questionImageUrl)}</atom>\n`; } if (!files.audio && !files.questionAudio && (q.questionAudioUrl || q.audioUrl)) { const aUrl = (q.questionAudioUrl || q.audioUrl)!; const hasPackedAud = Boolean(zip.file(`Audio/${audioName}`)); xml += `                <atom type="voice">${escapeXml(hasPackedAud ? '@' + audioName : aUrl)}</atom>\n`; } if (!files.video && !files.questionVideo && (q.questionVideoUrl || q.videoUrl)) { const vUrl = (q.questionVideoUrl || q.videoUrl)!; xml += `                <atom type="video">${escapeXml(vUrl)}</atom>\n`;
                        }
                    }
                    xml += `              </scenario>\n`;

                    // Right
                    xml += `              <right>\n`;
                    xml += `                <answer>${escapeXml(q.answer || '')}</answer>\n`;
                    xml += `              </right>\n`;

                    xml += `            </question>\n`;
                }

                xml += `          </questions>\n`;
                xml += `        </theme>\n`;
            }

            xml += `      </themes>\n`;
            xml += `    </round>\n`;
        }

        xml += `  </rounds>\n`;
        xml += `</package>\n`;

        zip.file('content.xml', xml);

        return await zip.generateAsync({ type: 'blob' });
    }

    /**
     * Export loaded game as a human-friendly folder structure ZIP
     */
    async exportToFolderZip(
        questions: Question[],
        fileStorage: FileStorage,
        packageName: string,
        roundTypes: Record<string, 'regular' | 'final'> = {}
    ): Promise<Blob> {
        const zip = new JSZip();

        // Safe folder name helper (remove invalid characters)
        const safeFolderName = (name: string): string => {
            return name.replace(/[\\/:*?"<>|]/g, '_').trim();
        };

        // Extract unique rounds in original order
        const uniqueRounds: string[] = [];
        for (const q of questions) {
            if (!uniqueRounds.includes(q.round)) {
                uniqueRounds.push(q.round);
            }
        }

        for (const q of questions) {
            const roundIndex = uniqueRounds.indexOf(q.round);
            const roundDir = `${roundIndex + 1}. ${safeFolderName(q.round)}`;
            zip.file(`${roundDir}/.round-type.txt`, roundTypes[q.round] || 'regular');
            const questionDir = safeFolderName(`${q.category} - ${q.score}`);
            const basePath = `${roundDir}/${questionDir}`;

            if (q.type === 'select' && q.answerOptions) {
                zip.file(`${basePath}/answerOptions.json`, JSON.stringify(q.answerOptions, null, 2));
            }

            // 1. Text files
            if (q.question) {
                zip.file(`${basePath}/question.txt`, q.question);
            }
            if (q.answer) {
                zip.file(`${basePath}/answer.txt`, q.answer);
            }
            if (q.specialType) {
                zip.file(`${basePath}/special.txt`, `${q.specialType}\n${q.specialDescription ?? ''}`);
            }

            // 2. Media files
            const files = fileStorage[q.id] || {};

            if (q.type === 'mashup') {
                if (files.audio) {
                    const ext = files.audio.name.split('.').pop() || 'mp3';
                    zip.file(`${basePath}/audio.${ext}`, files.audio);
                }
                if (files.music) {
                    const ext = files.music.name.split('.').pop() || 'jpg';
                    zip.file(`${basePath}/image1.${ext}`, files.music);
                }
                if (files.text) {
                    const ext = files.text.name.split('.').pop() || 'jpg';
                    zip.file(`${basePath}/image2.${ext}`, files.text);
                }
            } else {
                if (q.type === 'audio' && files.audio) {
                    const ext = files.audio.name.split('.').pop() || 'mp3';
                    zip.file(`${basePath}/audio.${ext}`, files.audio);
                } else if (q.type === 'video' && files.video) {
                    const ext = files.video.name.split('.').pop() || 'mp4';
                    zip.file(`${basePath}/video.${ext}`, files.video);
                }

                if (files.questionImage) {
                    const ext = files.questionImage.name.split('.').pop() || 'jpg';
                    zip.file(`${basePath}/questionImage.${ext}`, files.questionImage);
                }
                if (files.questionAudio && files.questionAudio !== files.audio) {
                    const ext = files.questionAudio.name.split('.').pop() || 'mp3';
                    zip.file(`${basePath}/questionAudio.${ext}`, files.questionAudio);
                }
                if (files.questionVideo && files.questionVideo !== files.video) {
                    const ext = files.questionVideo.name.split('.').pop() || 'mp4';
                    zip.file(`${basePath}/questionVideo.${ext}`, files.questionVideo);
                }

                if (files.answerImage) {
                    const ext = files.answerImage.name.split('.').pop() || 'jpg';
                    zip.file(`${basePath}/answerImage.${ext}`, files.answerImage);
                }
                if (files.answerAudio) {
                    const ext = files.answerAudio.name.split('.').pop() || 'mp3';
                    zip.file(`${basePath}/answerAudio.${ext}`, files.answerAudio);
                }
                if (files.answerVideo) {
                    const ext = files.answerVideo.name.split('.').pop() || 'mp4';
                    zip.file(`${basePath}/answerVideo.${ext}`, files.answerVideo);
                }
            }
        }

        // Add a simple metadata file
        zip.file('packageName.txt', packageName || 'SIGame Package');

        return await zip.generateAsync({ type: 'blob' });
    }
}
