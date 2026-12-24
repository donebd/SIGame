import { detectMagicFormat, extMatchesMagic, isBrowserIncompatibleExtension } from './magicBytes';
import {
  ALL_ASSET_SLOTS,
  type CheckCategory,
  type PackDocument,
  type PackIssue,
  type ValidateOptions,
} from './types';

const DEFAULT_MAX_QUESTION_CHARS = 450;
const DEFAULT_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export function normalizeAnswerKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'.,!?(){}[\]:;—–\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): Set<string> {
  const stop = new Set([
    'как', 'какой', 'какая', 'какое', 'какие', 'кто', 'что', 'где', 'когда', 'почему',
    'сколько', 'это', 'для', 'или', 'при', 'под', 'над', 'чтобы', 'назовите',
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'who', 'where', 'when', 'which', 'how',
  ]);
  const tokens = normalizeAnswerKey(text)
    .split(' ')
    .filter(w => w.length >= 3 && !stop.has(w));
  return new Set(tokens);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

const ALL_CATEGORIES: CheckCategory[] = [
  'structure',
  'duplicates',
  'content',
  'spoilers',
  'fact_status',
  'media',
];

/**
 * Pure, non-mutating deterministic validator for PackDocument.
 * Covers structure, cross-round duplicates, content/select/special invariants,
 * answer spoilers, fact-check status, and embedded media integrity (incl. SHA-256 dupes).
 */
export function validatePackDocument(
  doc: PackDocument,
  options: ValidateOptions = {}
): PackIssue[] {
  const cats = new Set<CheckCategory>(options.categories ?? ALL_CATEGORIES);
  const maxQChars = options.maxQuestionChars ?? DEFAULT_MAX_QUESTION_CHARS;
  const maxImgBytes = options.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const maxVidBytes = options.maxVideoBytes ?? DEFAULT_MAX_VIDEO_BYTES;

  const issues: PackIssue[] = [];
  const push = (issue: PackIssue) => issues.push(issue);

  if (cats.has('structure') && doc.rounds.length === 0) {
    push({
      code: 'EMPTY_PACK',
      category: 'structure',
      severity: 'error',
      message: 'Pack contains no rounds.',
      fixable: false,
    });
  }

  const seenRoundIds = new Set<string>();
  const seenThemeIds = new Set<string>();
  const seenQuestionIds = new Set<string>();
  const seenRoundNames = new Set<string>();
  const referencedHashes = new Set<string>();

  if (doc.meta.logoRef?.kind === 'blob') {
    referencedHashes.add(doc.meta.logoRef.hash);
  }

  // For duplicate detection across whole pack
  interface AnswerEntry {
    key: string;
    raw: string;
    ri: number;
    ti: number;
    id: string;
    path: string;
  }
  const allAnswers: AnswerEntry[] = [];
  const allQuestionTokens: Array<{ tokens: Set<string>; id: string; path: string; raw: string }> = [];
  const mediaHashOwners = new Map<string, Array<{ id: string; path: string; slot: string }>>();
  const mediaUrlOwners = new Map<string, Array<{ id: string; path: string; slot: string }>>();

  doc.rounds.forEach((round, ri) => {
    const rPath = round.roundName || `Round ${ri + 1}`;
    if (cats.has('structure')) {
      if (seenRoundIds.has(round.id)) {
        push({
          code: 'DUPLICATE_ROUND_ID',
          category: 'structure',
          severity: 'error',
          targetId: round.id,
          path: rPath,
          message: `Duplicate round ID "${round.id}".`,
          fixable: false,
        });
      }
      seenRoundIds.add(round.id);

      const normRName = round.roundName.trim().toLowerCase();
      if (!normRName) {
        push({
          code: 'EMPTY_ROUND_NAME',
          category: 'structure',
          severity: 'error',
          targetId: round.id,
          path: rPath,
          message: 'Round name is empty.',
          fixable: false,
        });
      } else if (seenRoundNames.has(normRName)) {
        push({
          code: 'DUPLICATE_ROUND_NAME',
          category: 'structure',
          severity: 'error',
          targetId: round.id,
          path: rPath,
          message: `Duplicate round name "${round.roundName}".`,
          fixable: false,
        });
      }
      seenRoundNames.add(normRName);

      if (round.isFinal && ri !== doc.rounds.length - 1) {
        push({
          code: 'FINAL_ROUND_NOT_LAST',
          category: 'structure',
          severity: 'error',
          targetId: round.id,
          path: rPath,
          message: 'Final round must be the last round in the pack.',
          fixable: false,
          suggestedFix: 'Move the final round to the end or unset isFinal.',
        });
      }

      if (round.themes.length === 0) {
        push({
          code: 'EMPTY_ROUND',
          category: 'structure',
          severity: 'warning',
          targetId: round.id,
          path: rPath,
          message: `Round "${rPath}" has no themes.`,
          fixable: true,
          suggestedFix: 'Add themes or run auto_fix with empty_containers.',
        });
      }
    }

    const seenThemeNames = new Set<string>();
    round.themes.forEach((theme, ti) => {
      const tPath = `${rPath} / ${theme.themeName || `Theme ${ti + 1}`}`;
      if (cats.has('structure')) {
        if (seenThemeIds.has(theme.id)) {
          push({
            code: 'DUPLICATE_THEME_ID',
            category: 'structure',
            severity: 'error',
            targetId: theme.id,
            path: tPath,
            message: `Duplicate theme ID "${theme.id}".`,
            fixable: false,
          });
        }
        seenThemeIds.add(theme.id);

        const normTName = theme.themeName.trim().toLowerCase();
        if (!normTName) {
          push({
            code: 'EMPTY_THEME_NAME',
            category: 'structure',
            severity: 'error',
            targetId: theme.id,
            path: tPath,
            message: 'Theme name is empty.',
            fixable: false,
          });
        } else if (seenThemeNames.has(normTName)) {
          push({
            code: 'DUPLICATE_THEME_NAME',
            category: 'structure',
            severity: 'error',
            targetId: theme.id,
            path: tPath,
            message: `Duplicate theme name "${theme.themeName}" in round "${rPath}".`,
            fixable: false,
          });
        }
        seenThemeNames.add(normTName);

        if (theme.questions.length === 0) {
          push({
            code: 'EMPTY_THEME',
            category: 'structure',
            severity: 'warning',
            targetId: theme.id,
            path: tPath,
            message: `Theme "${theme.themeName}" has no questions.`,
            fixable: true,
            suggestedFix: 'Add questions or run auto_fix with empty_containers.',
          });
        }
        if (round.isFinal && theme.questions.length > 1) {
          push({
            code: 'FINAL_THEME_MULTIPLE_QUESTIONS',
            category: 'structure',
            severity: 'warning',
            targetId: theme.id,
            path: tPath,
            message: `Final theme "${theme.themeName}" has ${theme.questions.length} questions (standard SIGame final has 1).`,
            fixable: false,
          });
        }
      }

      const seenPrices = new Set<number>();
      theme.questions.forEach((q) => {
        const qPath = `${tPath} / ${q.score}`;
        if (seenQuestionIds.has(q.id)) {
          if (cats.has('structure')) {
            push({
              code: 'DUPLICATE_QUESTION_ID',
              category: 'structure',
              severity: 'error',
              targetId: q.id,
              path: qPath,
              message: `Duplicate question ID "${q.id}".`,
              fixable: false,
            });
          }
        }
        seenQuestionIds.add(q.id);

        if (cats.has('structure')) {
          if (!Number.isFinite(q.score) || (!round.isFinal && q.score <= 0) || (round.isFinal && q.score < 0)) {
            push({
              code: 'INVALID_SCORE',
              category: 'structure',
              severity: 'error',
              targetId: q.id,
              path: qPath,
              message: `Invalid question score "${q.score}".`,
              fixable: true,
              suggestedFix: 'Reprice theme questions or run auto_fix with duplicate_scores.',
            });
          }
          if (seenPrices.has(q.score)) {
            push({
              code: 'DUPLICATE_SCORE',
              category: 'structure',
              severity: 'warning',
              targetId: q.id,
              path: qPath,
              message: `Duplicate score ${q.score} in theme "${theme.themeName}".`,
              fixable: true,
              suggestedFix: 'Run auto_fix with duplicate_scores or reprice.',
            });
          }
          seenPrices.add(q.score);
        }

        const hasQMedia = Boolean(
          q.assets.audio || q.assets.video || q.assets.questionImage || q.assets.questionAudio || q.assets.questionVideo || q.assets.music || q.assets.text
        );
        const hasAMedia = Boolean(q.assets.answerImage || q.assets.answerAudio || q.assets.answerVideo);

        if (cats.has('content')) {
          if (q.missingAttachment) {
            push({
              code: 'MISSING_ATTACHMENT',
              category: 'content',
              severity: 'error',
              targetId: q.id,
              path: qPath,
              message: 'Question has a lost attachment that must be reattached.',
              fixable: false,
            });
          }
          if (!q.question?.trim() && !hasQMedia) {
            push({
              code: 'EMPTY_QUESTION',
              category: 'content',
              severity: 'error',
              targetId: q.id,
              path: qPath,
              message: 'Question has neither text nor media.',
              fixable: false,
            });
          }
          if (!q.answer?.trim() && !hasAMedia) {
            push({
              code: 'EMPTY_ANSWER',
              category: 'content',
              severity: 'error',
              targetId: q.id,
              path: qPath,
              message: 'Question has no answer text or answer media.',
              fixable: false,
            });
          }
          if (q.question && q.question.length > maxQChars) {
            push({
              code: 'LONG_QUESTION_TEXT',
              category: 'content',
              severity: 'warning',
              targetId: q.id,
              path: qPath,
              message: `Question text is ${q.question.length} chars (may overflow TV screen, recommended <= ${maxQChars}).`,
              fixable: false,
            });
          }
          if (q.question && q.answer && normalizeAnswerKey(q.question) === normalizeAnswerKey(q.answer) && q.answer.trim().length > 0) {
            push({
              code: 'QUESTION_EQUALS_ANSWER',
              category: 'content',
              severity: 'error',
              targetId: q.id,
              path: qPath,
              message: 'Question text is identical to the answer.',
              fixable: false,
            });
          }

          if (q.type === 'select') {
            const choices = q.choices ?? [];
            if (choices.length < 2) {
              push({
                code: 'SELECT_TOO_FEW_CHOICES',
                category: 'content',
                severity: 'error',
                targetId: q.id,
                path: qPath,
                message: `Select question must have at least 2 choices (found ${choices.length}).`,
                fixable: false,
              });
            } else {
              const normChoices = choices.map(c => normalizeAnswerKey(c.replace(/^[a-zа-яё0-9]{1,2}:\s*/i, '')));
              const rawNormChoices = choices.map(c => normalizeAnswerKey(c));
              const normAns = normalizeAnswerKey((q.answer || '').replace(/^[a-zа-яё0-9]{1,2}:\s*/i, ''));
              const rawNormAns = normalizeAnswerKey(q.answer || '');
              if (normAns && !normChoices.includes(normAns) && !rawNormChoices.includes(rawNormAns)) {
                push({
                  code: 'SELECT_ANSWER_NOT_IN_CHOICES',
                  category: 'content',
                  severity: 'error',
                  targetId: q.id,
                  path: qPath,
                  message: `Answer "${q.answer}" is not present in select choices.`,
                  fixable: true,
                  suggestedFix: 'Run auto_fix with select_choices to include the answer.',
                });
              }
              if (new Set(rawNormChoices).size !== rawNormChoices.length) {
                push({
                  code: 'SELECT_DUPLICATE_CHOICES',
                  category: 'content',
                  severity: 'warning',
                  targetId: q.id,
                  path: qPath,
                  message: 'Select question contains duplicate choice labels.',
                  fixable: false,
                });
              }
            }
          }

          if (q.type === 'mashup') {
            if (!q.assets.audio || !q.assets.music || !q.assets.text) {
              push({
                code: 'MASHUP_INCOMPLETE_MEDIA',
                category: 'content',
                severity: 'error',
                targetId: q.id,
                path: qPath,
                message: 'Mashup question requires audio + music cover (image1) + text cover (image2).',
                fixable: false,
              });
            }
          }

          if (q.type === 'audio' && !q.assets.audio && !q.assets.questionAudio) {
            push({
              code: 'TYPE_MEDIA_MISMATCH',
              category: 'content',
              severity: 'warning',
              targetId: q.id,
              path: qPath,
              message: 'Question type is "audio" but no audio asset is attached.',
              fixable: true,
              suggestedFix: 'Attach audio or run auto_fix with sync_types.',
            });
          }
          if (q.type === 'video' && !q.assets.video && !q.assets.questionVideo) {
            push({
              code: 'TYPE_MEDIA_MISMATCH',
              category: 'content',
              severity: 'warning',
              targetId: q.id,
              path: qPath,
              message: 'Question type is "video" but no video asset is attached.',
              fixable: true,
              suggestedFix: 'Attach video or run auto_fix with sync_types.',
            });
          }
          if (q.type === 'image' && !q.assets.questionImage) {
            push({
              code: 'TYPE_MEDIA_MISMATCH',
              category: 'content',
              severity: 'warning',
              targetId: q.id,
              path: qPath,
              message: 'Question type is "image" but no questionImage asset is attached.',
              fixable: true,
              suggestedFix: 'Attach an image or run auto_fix with sync_types.',
            });
          }

          if (q.special?.type === 'cat') {
            if (!q.special.theme && !q.special.description?.match(/Тема:\s*\S+/i)) {
              push({
                code: 'CAT_MISSING_THEME',
                category: 'content',
                severity: 'warning',
                targetId: q.id,
                path: qPath,
                message: 'Cat-in-a-bag question is missing target theme metadata.',
                fixable: false,
              });
            }
          }
          if (round.isFinal && q.special && q.special.type !== 'none') {
            push({
              code: 'SPECIAL_IN_FINAL',
              category: 'content',
              severity: 'warning',
              targetId: q.id,
              path: qPath,
              message: `Special question type "${q.special.type}" inside final round.`,
              fixable: false,
            });
          }
        }

        // Spoiler check (deterministic)
        if (cats.has('spoilers') && q.answer) {
          const normAns = normalizeAnswerKey(q.answer.replace(/^[a-zа-яё0-9]{1,2}:\s*/i, ''));
          if (normAns.length >= 4) {
            if (q.type !== 'select' && q.question) {
              const normQ = normalizeAnswerKey(q.question);
              if (normQ.includes(normAns)) {
                push({
                  code: 'SPOILER_ANSWER_IN_QUESTION',
                  category: 'spoilers',
                  severity: 'warning',
                  targetId: q.id,
                  path: qPath,
                  message: `Answer "${q.answer}" appears verbatim inside the question text.`,
                  fixable: false,
                });
              }
            }
            for (const slot of ALL_ASSET_SLOTS) {
              if (slot.startsWith('answer')) continue;
              const ref = q.assets[slot];
              if (!ref) continue;
              const sourceLabel = ref.originalName || (ref.kind === 'url' ? ref.url : '');
              const normalizedLabel = sourceLabel
                ? normalizeAnswerKey(sourceLabel.replace(/[_/\\+]+/g, ' '))
                : '';
              if (normalizedLabel && normalizedLabel.includes(normAns)) {
                push({
                  code: 'SPOILER_IN_MEDIA_NAME',
                  category: 'spoilers',
                  severity: 'warning',
                  targetId: q.id,
                  path: qPath,
                  message: `Question media name/URL ("${sourceLabel}") may spoil answer "${q.answer}".`,
                  fixable: false,
                });
              }
            }
          }
        }

        if (cats.has('fact_status')) {
          if (q.factCheck?.status === 'contradicted') {
            push({
              code: 'FACT_CONTRADICTED',
              category: 'fact_status',
              severity: 'error',
              targetId: q.id,
              path: qPath,
              message: `Fact-check contradicted: ${q.factCheck.evidenceQuote || q.factCheck.notes || 'see source'}.`,
              fixable: false,
            });
          } else if (q.factCheck?.status === 'unverified') {
            push({
              code: 'FACT_UNVERIFIED',
              category: 'fact_status',
              severity: 'info',
              targetId: q.id,
              path: qPath,
              message: 'Answer is marked as unverified.',
              fixable: false,
            });
          }
        }

        // Collect answers & question tokens for duplicate checks
        if (q.answer?.trim()) {
          const key = normalizeAnswerKey(q.answer);
          if (key) {
            allAnswers.push({ key, raw: q.answer, ri, ti, id: q.id, path: qPath });
          }
        }
        if (q.question?.trim() && q.question.trim().length >= 16) {
          allQuestionTokens.push({ tokens: tokenize(q.question), id: q.id, path: qPath, raw: q.question });
        }

        // Media checks per slot (deduplicate mirrored audio/questionAudio and video/questionVideo)
        const seenQAssetHashes = new Set<string>();
        const checkedMediaSlots = new Set<string>();
        for (const slot of ALL_ASSET_SLOTS) {
          const ref = q.assets[slot];
          if (!ref) continue;
          if (ref.kind === 'url') {
            const urlKey = `${slot === 'questionAudio' ? 'audio' : slot === 'questionVideo' ? 'video' : slot}|${ref.url}`;
            if (!checkedMediaSlots.has(urlKey)) {
              checkedMediaSlots.add(urlKey);
              const list = mediaUrlOwners.get(ref.url) ?? [];
              list.push({ id: q.id, path: qPath, slot });
              mediaUrlOwners.set(ref.url, list);
            }
            continue;
          }

          referencedHashes.add(ref.hash);
          const isMirroredDup =
            (slot === 'questionAudio' && q.assets.audio?.kind === 'blob' && q.assets.audio.hash === ref.hash) ||
            (slot === 'questionVideo' && q.assets.video?.kind === 'blob' && q.assets.video.hash === ref.hash);
          const asset = doc.assets[ref.hash];
          if (cats.has('media') && !isMirroredDup) {
            if (!asset) {
              push({
                code: 'MISSING_ASSET_BLOB',
                category: 'media',
                severity: 'error',
                targetId: q.id,
                path: qPath,
                message: `Slot "${slot}" references missing blob hash ${ref.hash}.`,
                fixable: false,
              });
              continue;
            }
            if (asset.sizeBytes === 0) {
              push({
                code: 'EMPTY_MEDIA_FILE',
                category: 'media',
                severity: 'error',
                targetId: q.id,
                path: qPath,
                message: `Media file "${asset.originalName}" (${slot}) is 0 bytes.`,
                fixable: false,
              });
            } else {
              const detected = detectMagicFormat(asset.bytes);
              if (detected && !extMatchesMagic(asset.extension, detected)) {
                push({
                  code: 'MEDIA_MAGIC_MISMATCH',
                  category: 'media',
                  severity: detected.kind === 'html' ? 'error' : 'warning',
                  targetId: q.id,
                  path: qPath,
                  message: `Media "${asset.originalName}" (${slot}) has extension ".${asset.extension}" but content looks like "${detected.mimeType}".`,
                  fixable: false,
                });
              }
              if (isBrowserIncompatibleExtension(asset.extension)) {
                push({
                  code: 'MEDIA_CODEC_COMPAT_WARNING',
                  category: 'media',
                  severity: 'warning',
                  targetId: q.id,
                  path: qPath,
                  message: `Format ".${asset.extension}" (${slot}) may not play reliably in Chrome/browsers.`,
                  fixable: false,
                });
              }
              const isImg = slot.toLowerCase().includes('image') || slot === 'music' || slot === 'text';
              const isVid = slot.toLowerCase().includes('video');
              if (isImg && asset.sizeBytes > maxImgBytes) {
                push({
                  code: 'MEDIA_SIZE_LARGE',
                  category: 'media',
                  severity: 'warning',
                  targetId: q.id,
                  path: qPath,
                  message: `Image "${asset.originalName}" is ${(asset.sizeBytes / 1024 / 1024).toFixed(2)} MB (recommended <= ${(maxImgBytes / 1024 / 1024).toFixed(1)} MB).`,
                  fixable: false,
                });
              }
              if (isVid && asset.sizeBytes > maxVidBytes) {
                push({
                  code: 'MEDIA_SIZE_LARGE',
                  category: 'media',
                  severity: 'warning',
                  targetId: q.id,
                  path: qPath,
                  message: `Video "${asset.originalName}" is ${(asset.sizeBytes / 1024 / 1024).toFixed(2)} MB (recommended <= ${(maxVidBytes / 1024 / 1024).toFixed(1)} MB).`,
                  fixable: false,
                });
              }
            }
          }

          // Deduplicate mirrored audio/questionAudio and video/questionVideo within the same question
          if (!seenQAssetHashes.has(ref.hash)) {
            seenQAssetHashes.add(ref.hash);
            const owners = mediaHashOwners.get(ref.hash) ?? [];
            owners.push({ id: q.id, path: qPath, slot });
            mediaHashOwners.set(ref.hash, owners);
          }
        }
      });
    });
  });

  if (cats.has('media')) {
    for (const hash of Object.keys(doc.assets)) {
      if (!referencedHashes.has(hash)) {
        push({
          code: 'ORPHAN_ASSET',
          category: 'media',
          severity: 'info',
          message: `Orphan embedded asset "${doc.assets[hash].originalName}" (${hash.slice(0, 8)}) is not referenced by any question.`,
          fixable: true,
          suggestedFix: 'Run auto_fix with orphans to remove unused assets.',
        });
      }
    }
  }

  if (cats.has('duplicates')) {
    // 1. Exact answers (intra-theme, intra-round, cross-round)
    const answerBuckets = new Map<string, AnswerEntry[]>();
    for (const entry of allAnswers) {
      const list = answerBuckets.get(entry.key) ?? [];
      list.push(entry);
      answerBuckets.set(entry.key, list);
    }
    for (const group of answerBuckets.values()) {
      if (group.length < 2) continue;
      const first = group[0];
      for (let i = 1; i < group.length; i++) {
        const curr = group[i];
        const sameRound = first.ri === curr.ri;
        const sameTheme = sameRound && first.ti === curr.ti;
        const code = sameTheme
          ? 'DUPLICATE_ANSWER_THEME'
          : sameRound
            ? 'DUPLICATE_ANSWER_ROUND'
            : 'DUPLICATE_ANSWER_CROSS_ROUND';
        push({
          code,
          category: 'duplicates',
          severity: sameRound ? 'error' : 'warning',
          targetId: curr.id,
          relatedIds: [first.id],
          path: curr.path,
          message: `Duplicate answer "${curr.raw}" (matches "${first.raw}" at ${first.path}).`,
          fixable: true,
          suggestedFix: 'Replace one question or run auto_fix with exact_duplicates.',
        });
      }
    }

    // 2. Near-exact answer substring containment (min length 4)
    for (let i = 0; i < allAnswers.length; i++) {
      for (let j = i + 1; j < allAnswers.length; j++) {
        const a = allAnswers[i];
        const b = allAnswers[j];
        if (a.key === b.key) continue;
        const shorter = a.key.length <= b.key.length ? a : b;
        const longer = a.key.length <= b.key.length ? b : a;
        if (shorter.key.length >= 4 && longer.key.includes(shorter.key)) {
          push({
            code: 'NEAR_DUPLICATE_ANSWER',
            category: 'duplicates',
            severity: 'warning',
            targetId: longer.id,
            relatedIds: [shorter.id],
            path: longer.path,
            message: `Possible duplicate answer: "${shorter.raw}" (${shorter.path}) is contained in "${longer.raw}".`,
            fixable: false,
          });
        }
      }
    }

    // 3. Similar question wording (Jaccard >= 0.75)
    for (let i = 0; i < allQuestionTokens.length; i++) {
      for (let j = i + 1; j < allQuestionTokens.length; j++) {
        const a = allQuestionTokens[i];
        const b = allQuestionTokens[j];
        if (a.tokens.size < 4 || b.tokens.size < 4) continue;
        const sim = jaccard(a.tokens, b.tokens);
        if (sim >= 0.75) {
          push({
            code: 'SIMILAR_QUESTION_TEXT',
            category: 'duplicates',
            severity: 'warning',
            targetId: b.id,
            relatedIds: [a.id],
            path: b.path,
            message: `Question wording is ${Math.round(sim * 100)}% similar to "${a.path}".`,
            fixable: false,
          });
        }
      }
    }

    // 4. Duplicate media by SHA-256 hash across different questions
    for (const [hash, owners] of mediaHashOwners.entries()) {
      const uniqueQs = new Set(owners.map(o => o.id));
      if (uniqueQs.size > 1) {
        push({
          code: 'DUPLICATE_MEDIA_HASH',
          category: 'duplicates',
          severity: 'warning',
          targetId: owners[1].id,
          relatedIds: owners.map(o => o.id),
          path: owners[1].path,
          message: `Identical media file (SHA-256 ${hash.slice(0, 8)}) reused across ${uniqueQs.size} questions.`,
          fixable: false,
        });
      }
    }

    // 5. Duplicate external URLs across different questions
    for (const [url, owners] of mediaUrlOwners.entries()) {
      const uniqueQs = new Set(owners.map(o => o.id));
      if (uniqueQs.size > 1) {
        push({
          code: 'DUPLICATE_MEDIA_URL',
          category: 'duplicates',
          severity: 'warning',
          targetId: owners[1].id,
          relatedIds: owners.map(o => o.id),
          path: owners[1].path,
          message: `External media URL "${url}" reused across ${uniqueQs.size} questions.`,
          fixable: false,
        });
      }
    }
  }

  return issues;
}
