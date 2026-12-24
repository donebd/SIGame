import { optionParts, parseOptions } from '../src/utils/answerOptions';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';

// Types matching src/types/index.ts
interface Question {
    id: string;
    round: string;
    category: string;
    score: number;
    question?: string;
    answer?: string;
    type: 'text' | 'audio' | 'video' | 'mashup' | 'select' | 'image';
    specialType?: 'cat' | 'bet' | 'auction' | 'special';
    specialDescription?: string;
    answerOptions?: string[];
    extMap?: Record<string, string>;
}

/**
 * Escapes XML strings
 */
function escapeXml(unsafe: string): string {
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
}

/**
 * Helper to ensure array representation
 */
function asArray<T>(item: T | T[] | undefined): T[] {
    if (!item) return [];
    return Array.isArray(item) ? item : [item];
}

/**
 * Helper to extract text safely
 */
function getText(item: any): string {
    if (item === null || item === undefined) return '';
    if (typeof item === 'string') return item;
    if (typeof item === 'number' || typeof item === 'boolean') return String(item);
    if (item['#text'] !== undefined) return String(item['#text']);
    return '';
}

/**
 * Convert .siq file to folder structure on disk
 */
async function toFolder(siqPath: string, outputDir: string) {
    console.log(`Unpacking .siq package: ${siqPath} -> ${outputDir}...`);

    const data = await fs.readFile(siqPath);
    const zip = await JSZip.loadAsync(data);

    const xmlFile = zip.file('content.xml');
    if (!xmlFile) {
        throw new Error('Invalid .siq: content.xml not found');
    }

    const xmlText = await xmlFile.async('text');
    const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_'
    });
    const xmlObj = parser.parse(xmlText);

    const packageName = xmlObj.package?.['@_name'] || 'SIGame Package';
    console.log(`Package Name: ${packageName}`);

    const rounds = asArray(xmlObj.package?.rounds?.round);
    let questionCount = 0;

    const uniqueRounds: string[] = [];
    for (const round of rounds) {
        const roundName = round['@_name'] || 'Round';
        if (!uniqueRounds.includes(roundName)) {
            uniqueRounds.push(roundName);
        }
    }

    for (const round of rounds) {
        const roundName = round['@_name'] || 'Round';
        const isFinal = round['@_type'] === 'final';
        const themes = asArray(round.themes?.theme);

        // Preserve the semantic round type separately from the display name.
        const roundIndex = uniqueRounds.indexOf(roundName);
        const safeRoundName = roundName.replace(/[\\/:*?"<>|]/g, '_').trim();
        const roundDir = path.join(outputDir, `${roundIndex + 1}. ${safeRoundName}`);
        await fs.mkdir(roundDir, { recursive: true });
        await fs.writeFile(path.join(roundDir, '.round-type.txt'), isFinal ? 'final\n' : 'regular\n', 'utf8');

        for (const theme of themes) {
            const themeName = theme['@_name'] || 'Theme';
            const questions = asArray(theme.questions?.question);

            for (const q of questions) {
                const price = q['@_price'] || '100';

                // Determine question content
                const params = asArray(q.params?.param);
                const qParam = params.find(p => p['@_name'] === 'question');
                const aParam = params.find(p => p['@_name'] === 'answer');

                const qItems = qParam ? asArray(qParam.item) : [];
                const aItems = aParam ? asArray(aParam.item) : [];

                let textParts: string[] = [];
                let musicFile: string | undefined;
                let textFile: string | undefined;
                let mainAudioFile: string | undefined;
                let videoFile: string | undefined;
                let questionImage: string | undefined;
                let questionAudio: string | undefined;
                let questionVideo: string | undefined;

                let qType = 'text';

                // Check types
                const qTypeRaw = q.type;
                let typeName = '';
                let typeSource = qTypeRaw ? (Array.isArray(qTypeRaw) ? qTypeRaw[0] : qTypeRaw) : null;
                if (typeSource) {
                    typeName = typeSource['@_name'] || (typeof typeSource === 'string' ? typeSource : '');
                } else if (q['@_type']) {
                    typeName = q['@_type'];
                }

                const isMashup = typeName.toLowerCase() === 'mashup';

                // Extract items
                for (const item of qItems) {
                    const type = item['@_type'] || 'text';
                    const content = getText(item);

                    if (type === 'text') {
                        textParts.push(content);
                    } else if (type === 'image') {
                        const cleanPath = content.startsWith('@') ? content.substring(1) : content;
                        if (isMashup) {
                            if (!musicFile) musicFile = cleanPath;
                            else if (!textFile) textFile = cleanPath;
                        } else {
                            questionImage = cleanPath;
                            if (qType === 'text') qType = 'image';
                        }
                    } else if (type === 'voice') {
                        const cleanPath = content.startsWith('@') ? content.substring(1) : content;
                        if (isMashup) {
                            mainAudioFile = cleanPath;
                        } else {
                            questionAudio = cleanPath;
                            qType = 'audio';
                        }
                    } else if (type === 'video') {
                        const cleanPath = content.startsWith('@') ? content.substring(1) : content;
                        questionVideo = cleanPath;
                        qType = 'video';
                    }
                }

                if (isMashup) {
                    qType = 'mashup';
                }

                // Extract special attributes
                let specialType: string | undefined;
                let specialDesc: string | undefined;

                if (typeName && !isMashup) {
                    const lowerName = typeName.toLowerCase();
                    if (lowerName === 'bagcat' || lowerName === 'cat') {
                        specialType = 'cat';
                        // Extract cat params
                        const typeParams = typeSource ? asArray(typeSource.param) : [];
                        const tParam = typeParams.find(p => p['@_name'] === 'theme');
                        const cParam = typeParams.find(p => p['@_name'] === 'cost');
                        const themeVal = getText(tParam) || typeSource?.['@_theme'] || '';
                        const costVal = getText(cParam) || typeSource?.['@_cost'] || '';
                        specialDesc = `Тема: ${themeVal}, Стоимость: ${costVal}`;
                    } else if (lowerName === 'sponsored') {
                        specialType = 'bet';
                        specialDesc = 'Вопрос со ставкой';
                    } else if (lowerName === 'secret') {
                        specialType = 'special';
                        const typeParams = typeSource ? asArray(typeSource.param) : [];
                        const modeParam = typeParams.find(p => p['@_name'] === 'selectionMode');
                        const mode = getText(modeParam);
                        specialDesc = mode === 'current' ? 'Секретный вопрос (Играть самому)'
                            : mode === 'exceptCurrent' ? 'Секретный вопрос (Отдать другому)'
                            : 'Секретный вопрос';
                    } else if (lowerName === 'stake') {
                        specialType = 'auction';
                        specialDesc = 'Своя игра (Аукцион)';
                    }
                }

                // Answers
                let answerText = getText(q.right?.answer);
                let answerImage: string | undefined;
                let answerAudio: string | undefined;
                let answerVideo: string | undefined;

                for (const item of aItems) {
                    const type = item['@_type'] || 'text';
                    const content = getText(item);

                    if (type === 'text') {
                        if (!answerText) answerText = content;
                    } else if (type === 'image') {
                        answerImage = content.startsWith('@') ? content.substring(1) : content;
                    } else if (type === 'voice') {
                        answerAudio = content.startsWith('@') ? content.substring(1) : content;
                    } else if (type === 'video') {
                        answerVideo = content.startsWith('@') ? content.substring(1) : content;
                    }
                }

                // Write to human friendly folder
                const safeFolderName = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_').trim();
                const roundIndex = uniqueRounds.indexOf(roundName);
                const roundDir = path.join(outputDir, `${roundIndex + 1}. ${safeFolderName(roundName)}`);
                const questionDir = path.join(roundDir, safeFolderName(`${themeName} - ${price}`));

                await fs.mkdir(questionDir, { recursive: true });

                // 1. Text files
                const questionText = textParts.join('\n').trim();
                if (questionText) {
                    await fs.writeFile(path.join(questionDir, 'question.txt'), questionText, 'utf8');
                }
                if (answerText) {
                    await fs.writeFile(path.join(questionDir, 'answer.txt'), answerText, 'utf8');
                }
                const group = params.find(p => p['@_name'] === 'answerOptions');
                if (group?.param) {
                    const options = asArray(group.param).map(opt =>
                        `${opt['@_name']}: ${getText(opt) || getText(asArray(opt.item)[0])}`);
                    await fs.writeFile(path.join(questionDir, 'answerOptions.json'), JSON.stringify(options, null, 2));
                }
                if (specialType && specialDesc) {
                    await fs.writeFile(path.join(questionDir, 'special.txt'), `${specialType}\n${specialDesc}`, 'utf8');
                }

                // 2. Extract media from zip
                const extractMedia = async (fileName: string, destName: string) => {
                    // Search in Zip under Audio, Video, Images folder
                    const possiblePaths = [
                        fileName,
                        `Audio/${fileName}`,
                        `Video/${fileName}`,
                        `Images/${fileName}`
                    ];

                    for (const p of possiblePaths) {
                        const file = zip.file(p);
                        if (file) {
                            const buffer = await file.async('nodebuffer');
                            await fs.writeFile(path.join(questionDir, destName), buffer);
                            return true;
                        }
                    }
                    return false;
                };

                if (isMashup) {
                    if (mainAudioFile) await extractMedia(mainAudioFile, `audio.${mainAudioFile.split('.').pop() || 'mp3'}`);
                    if (musicFile) await extractMedia(musicFile, `image1.${musicFile.split('.').pop() || 'jpg'}`);
                    if (textFile) await extractMedia(textFile, `image2.${textFile.split('.').pop() || 'jpg'}`);
                } else {
                    if (questionAudio) await extractMedia(questionAudio, `audio.${questionAudio.split('.').pop() || 'mp3'}`);
                    if (questionVideo) await extractMedia(questionVideo, `video.${questionVideo.split('.').pop() || 'mp4'}`);
                    if (questionImage) await extractMedia(questionImage, `questionImage.${questionImage.split('.').pop() || 'jpg'}`);

                    if (answerImage) await extractMedia(answerImage, `answerImage.${answerImage.split('.').pop() || 'jpg'}`);
                    if (answerAudio) await extractMedia(answerAudio, `answerAudio.${answerAudio.split('.').pop() || 'mp3'}`);
                    if (answerVideo) await extractMedia(answerVideo, `answerVideo.${answerVideo.split('.').pop() || 'mp4'}`);
                }

                questionCount++;
            }
        }
    }

    // Write package metadata
    await fs.writeFile(path.join(outputDir, 'packageName.txt'), packageName, 'utf8');

    console.log(`Unpack completed successfully! Processed ${questionCount} questions.`);
}

/**
 * Convert human friendly folder structure on disk to .siq package
 */
async function toSiq(inputDir: string, siqPath: string) {
    console.log(`Packing folder: ${inputDir} -> .siq package: ${siqPath}...`);

    const zip = new JSZip();

    // 1. Read package name
    let packageName = 'SIGame Package';
    const metaPath = path.join(inputDir, 'packageName.txt');
    if (existsSync(metaPath)) {
        packageName = (await fs.readFile(metaPath, 'utf8')).trim();
    }

    const roundsOrder: string[] = [];
    const roundTypes = new Map<string, 'regular' | 'final'>();
    const roundsMap = new Map<string, Map<string, Question[]>>();
    const fileStorage: Record<string, Record<string, Buffer>> = {};

    const roundDirs = await fs.readdir(inputDir, { withFileTypes: true });
    const sortedRoundDirs = roundDirs
        .filter(d => d.isDirectory())
        .sort((a, b) => {
            const numA = parseInt(a.name.match(/^\d+/)?.[0] || '999');
            const numB = parseInt(b.name.match(/^\d+/)?.[0] || '999');
            if (numA !== numB) return numA - numB;
            return a.name.localeCompare(b.name);
        });

    for (const rDir of sortedRoundDirs) {
        const rawRoundName = rDir.name;
        const roundName = rawRoundName.replace(/^\d+\.\s+/, '');
        roundsOrder.push(roundName);
        try {
            const typeText = (await fs.readFile(path.join(inputDir, rawRoundName, '.round-type.txt'), 'utf8')).trim().toLowerCase();
            roundTypes.set(roundName, typeText === 'final' ? 'final' : 'regular');
        } catch {
            // Backward-compatible fallback for old folder exports.
            roundTypes.set(roundName, /(?:^|\s)(?:финал|final)(?:\s|$)/i.test(roundName) ? 'final' : 'regular');
        }

        const themeMap = new Map<string, Question[]>();
        roundsMap.set(roundName, themeMap);

        const rPath = path.join(inputDir, rawRoundName);
        const qDirs = await fs.readdir(rPath, { withFileTypes: true });

        for (const qDir of qDirs) {
            if (!qDir.isDirectory()) continue;

            const qName = qDir.name;
            const dashIdx = qName.lastIndexOf(' - ');
            if (dashIdx === -1) continue;

            const themeName = qName.substring(0, dashIdx).trim();
            const score = parseInt(qName.substring(dashIdx + 3).trim()) || 100;

            const qPath = path.join(rPath, qName);
            const qFiles = await fs.readdir(qPath);

            const qId = `cli_${roundName.replace(/\s+/g, '_')}_${themeName.replace(/\s+/g, '_')}_${score}_${Math.random().toString(36).substr(2, 5)}`.replace(/[^a-zA-Z0-9_-]/g, '');

            let questionText = '';
            let answerText = '';
            let specialType: 'cat' | 'bet' | 'auction' | 'special' | undefined;
            let specialDescription = '';
            const questionStorage: Record<string, Buffer> = {};

            // Read text files
            if (qFiles.includes('question.txt')) {
                questionText = await fs.readFile(path.join(qPath, 'question.txt'), 'utf8');
            }
            if (qFiles.includes('answer.txt')) {
                answerText = await fs.readFile(path.join(qPath, 'answer.txt'), 'utf8');
            }
            if (qFiles.includes('special.txt')) {
                const specContent = await fs.readFile(path.join(qPath, 'special.txt'), 'utf8');
                const lines = specContent.split('\n');
                specialType = lines[0]?.trim() as any;
                specialDescription = lines.slice(1).join('\n')?.trim();
            }

            // Detect media files
            let qType: 'text' | 'audio' | 'video' | 'mashup' | 'image' = 'text';

            const audioFile = qFiles.find(f => f.startsWith('audio.'));
            const videoFile = qFiles.find(f => f.startsWith('video.'));
            const image1 = qFiles.find(f => f.startsWith('image1.'));
            const image2 = qFiles.find(f => f.startsWith('image2.'));

            const questionImage = qFiles.find(f => f.startsWith('questionImage.'));
            const answerImage = qFiles.find(f => f.startsWith('answerImage.'));
            const answerAudio = qFiles.find(f => f.startsWith('answerAudio.'));
            const answerVideo = qFiles.find(f => f.startsWith('answerVideo.'));

            if (audioFile && image1 && image2) {
                qType = 'mashup';
                questionStorage['audio'] = await fs.readFile(path.join(qPath, audioFile));
                questionStorage['music'] = await fs.readFile(path.join(qPath, image1));
                questionStorage['text'] = await fs.readFile(path.join(qPath, image2));
            } else if (audioFile) {
                qType = 'audio';
                questionStorage['audio'] = await fs.readFile(path.join(qPath, audioFile));
            } else if (videoFile) {
                qType = 'video';
                questionStorage['video'] = await fs.readFile(path.join(qPath, videoFile));
            } else if (questionImage) {
                qType = 'image';
            }

            if (questionImage) questionStorage['questionImage'] = await fs.readFile(path.join(qPath, questionImage));
            if (answerImage) questionStorage['answerImage'] = await fs.readFile(path.join(qPath, answerImage));
            if (answerAudio) questionStorage['answerAudio'] = await fs.readFile(path.join(qPath, answerAudio));
            if (answerVideo) questionStorage['answerVideo'] = await fs.readFile(path.join(qPath, answerVideo));

            if (Object.keys(questionStorage).length > 0) {
                fileStorage[qId] = questionStorage;
            }

            const extMap: Record<string, string> = {};
            if (audioFile) extMap.audio = audioFile.split('.').pop() || 'mp3';
            if (videoFile) extMap.video = videoFile.split('.').pop() || 'mp4';
            if (image1) extMap.music = image1.split('.').pop() || 'jpg';
            if (image2) extMap.text = image2.split('.').pop() || 'jpg';
            if (questionImage) extMap.qimage = questionImage.split('.').pop() || 'jpg';
            if (answerImage) extMap.aimage = answerImage.split('.').pop() || 'jpg';
            if (answerAudio) extMap.aaudio = answerAudio.split('.').pop() || 'mp3';
            if (answerVideo) extMap.avideo = answerVideo.split('.').pop() || 'mp4';

            const options = qFiles.includes('answerOptions.json')
                ? parseOptions(await fs.readFile(path.join(qPath, 'answerOptions.json'), 'utf8')) : undefined;
            const newQuestion: Question = {
                id: qId,
                round: roundName,
                category: themeName,
                score,
                question: questionText || undefined,
                answer: answerText || undefined,
                type: options ? 'select' : qType,
                answerOptions: options,
                specialType,
                specialDescription: specialDescription || undefined,
                extMap
            };

            if (!themeMap.has(themeName)) {
                themeMap.set(themeName, []);
            }
            themeMap.get(themeName)!.push(newQuestion);
        }
    }

    // Build content.xml
    let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
    const uuid = 'siq-cli-' + Math.random().toString(36).substr(2, 9);
    const dateStr = new Date().toLocaleDateString('ru-RU');
    xml += `<package name="${escapeXml(packageName)}" version="4" id="${uuid}" date="${dateStr}" difficulty="5" xmlns="http://vladimirkhil.com/ygpackage3.0.xsd">\n`;
    xml += `  <rounds>\n`;

    for (const roundName of roundsOrder) {
        const isFinal = roundTypes.get(roundName) === 'final';
        xml += `    <round name="${escapeXml(roundName)}"${isFinal ? ' type="final"' : ''}>\n`;
        xml += `      <themes>\n`;

        const themeMap = roundsMap.get(roundName)!;
        for (const [themeName, themeQuestions] of themeMap.entries()) {
            xml += `        <theme name="${escapeXml(themeName)}">\n`;
            xml += `          <questions>\n`;

            const sortedQ = [...themeQuestions].sort((a, b) => a.score - b.score);
            for (const q of sortedQ) {
                xml += `            <question price="${q.score}">\n`;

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

                const ext = q.extMap || {};
                const audioName = `${q.id}_audio.${ext.audio || 'mp3'}`;
                const videoName = `${q.id}_video.${ext.video || 'mp4'}`;
                const qimageName = `${q.id}_qimage.${ext.qimage || 'jpg'}`;
                const musicName = `${q.id}_music.${ext.music || 'png'}`;
                const textName = `${q.id}_text.${ext.text || 'png'}`;
                const aimageName = `${q.id}_aimage.${ext.aimage || 'jpg'}`;
                const aaudioName = `${q.id}_aaudio.${ext.aaudio || 'mp3'}`;
                const avideoName = `${q.id}_avideo.${ext.avideo || 'mp4'}`;

                // Question param
                xml += `                <param name="question" type="content">\n`;
                if (q.type === 'mashup') {
                    const files = fileStorage[q.id] || {};
                    xml += `                  <item type="voice">@${escapeXml(audioName)}</item>\n`;
                    xml += `                  <item type="image">@${escapeXml(musicName)}</item>\n`;
                    xml += `                  <item type="image">@${escapeXml(textName)}</item>\n`;

                    if (files.audio) zip.file(`Audio/${audioName}`, files.audio);
                    if (files.music) zip.file(`Images/${musicName}`, files.music);
                    if (files.text) zip.file(`Images/${textName}`, files.text);
                } else {
                    if (q.question) {
                        xml += `                  <item type="text">${escapeXml(q.question)}</item>\n`;
                    }

                    const files = fileStorage[q.id] || {};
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
                }
                xml += `                </param>\n`;

                // Answer param (if present)
                const files = fileStorage[q.id] || {};
                const hasAnswerContent = q.answer || files.answerImage || files.answerAudio || files.answerVideo;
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
                        zip.file(`Video/${avideoName}`, files.answerVideo);
                    }
                    xml += `                </param>\n`;
                }

                if (q.answerOptions) {
                    xml += `                <param name="answerType" type="string">select</param>\n`;
                    xml += `                <param name="answerOptions" type="group">\n`;
                    q.answerOptions.forEach((option, idx) => {
                        const [key, label] = optionParts(option, idx);
                        xml += `                  <param name="${escapeXml(key)}" type="string">${escapeXml(label)}</param>\n`;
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
                        xml += `                <atom type="image">@${escapeXml(qimageName)}</atom>\n`;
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

    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    await fs.writeFile(siqPath, buffer);

    console.log('Pack completed successfully!');
}

/**
 * Print help guidelines
 */
function printHelp() {
    console.log(`
SIGame SIQ ↔ Folder Converter CLI Utility

Usage:
  npx ts-node scripts/siq-converter.ts --to-folder <input.siq> <output_dir>
  npx ts-node scripts/siq-converter.ts --to-siq <input_dir> <output.siq>

Options:
  --to-folder   Extracts binary .siq package to a human-friendly folder structure.
  --to-siq      Compiles a human-friendly folder structure into a binary .siq package.
`);
}

// Main execution block
async function main() {
    const args = process.argv.slice(2);
    if (args.length < 3 || args.includes('--help') || args.includes('-h')) {
        printHelp();
        process.exit(0);
    }

    const command = args[0];
    const source = path.resolve(args[1]);
    const destination = path.resolve(args[2]);

    try {
        if (command === '--to-folder') {
            await toFolder(source, destination);
        } else if (command === '--to-siq') {
            await toSiq(source, destination);
        } else {
            console.error(`Unknown option: ${command}`);
            printHelp();
            process.exit(1);
        }
    } catch (err) {
        console.error('Error during execution:', err);
        process.exit(1);
    }
}

main();
