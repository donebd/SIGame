import {
  ALL_ASSET_SLOTS,
  type AssetSlot,
  type CanonicalSpecialType,
  type FactCheckStatus,
  type PackDocument,
  type PackOutline,
  type PackStats,
  type QuestionType,
  type StatsOptions,
} from './types';

export function computePackStats(doc: PackDocument, options: StatsOptions = {}): PackStats {
  const secPerQuestion = options.secondsPerQuestion ?? 35;
  const secPerFinalTheme = options.secondsPerFinalTheme ?? 60;
  const defaultMediaSec = options.defaultMediaDurationSec ?? 20;

  const byType: Record<QuestionType, number> = {
    text: 0,
    image: 0,
    audio: 0,
    video: 0,
    select: 0,
    mashup: 0,
  };
  const bySpecial: Record<CanonicalSpecialType, number> = {
    none: 0,
    cat: 0,
    auction: 0,
    secret: 0,
    sponsored: 0,
  };
  const byFactStatus: Record<FactCheckStatus | 'unchecked', number> = {
    confirmed: 0,
    contradicted: 0,
    unverified: 0,
    unchecked: 0,
  };
  const scoreDistribution: Record<string, number> = {};
  const bySlot: Partial<Record<AssetSlot, number>> = {};

  let themesCount = 0;
  let questionsCount = 0;
  let finalRoundsCount = 0;
  let lockedCount = 0;
  let externalRefsCount = 0;
  let regularQuestionsCount = 0;
  let finalThemesCount = 0;
  let audioVideoSec = 0;

  const referencedHashes = new Set<string>();
  if (doc.meta.logoRef?.kind === 'blob') {
    referencedHashes.add(doc.meta.logoRef.hash);
  }

  for (const round of doc.rounds) {
    if (round.locked) lockedCount += 1;
    if (round.isFinal) {
      finalRoundsCount += 1;
      finalThemesCount += round.themes.length;
    }
    themesCount += round.themes.length;

    for (const theme of round.themes) {
      if (theme.locked) lockedCount += 1;
      for (const q of theme.questions) {
        questionsCount += 1;
        if (!round.isFinal) regularQuestionsCount += 1;
        if (q.locked) lockedCount += 1;
        byType[q.type] = (byType[q.type] ?? 0) + 1;
        const spec = q.special?.type ?? 'none';
        bySpecial[spec] = (bySpecial[spec] ?? 0) + 1;
        const fs = q.factCheck?.status ?? 'unchecked';
        byFactStatus[fs] = (byFactStatus[fs] ?? 0) + 1;
        const sKey = String(q.score);
        scoreDistribution[sKey] = (scoreDistribution[sKey] ?? 0) + 1;

        let addedDuration = false;
        const seenExternalUrls = new Set<string>();
        for (const slot of ALL_ASSET_SLOTS) {
          const ref = q.assets[slot];
          if (!ref) continue;
          bySlot[slot] = (bySlot[slot] ?? 0) + 1;
          if (ref.kind === 'url') {
            const canonicalSlot = slot === 'questionAudio' ? 'audio' : slot === 'questionVideo' ? 'video' : slot;
            const extKey = `${canonicalSlot}|${ref.url}`;
            if (!seenExternalUrls.has(extKey)) {
              seenExternalUrls.add(extKey);
              externalRefsCount += 1;
            }
          } else {
            referencedHashes.add(ref.hash);
          }

          if (!addedDuration && (slot === 'audio' || slot === 'video' || slot === 'questionAudio' || slot === 'questionVideo')) {
            const dur = ref.kind === 'blob' ? doc.assets[ref.hash]?.durationSec : undefined;
            audioVideoSec += dur && Number.isFinite(dur) ? dur : defaultMediaSec;
            addedDuration = true;
          }
        }
      }
    }
  }

  let embeddedTotalBytes = 0;
  let orphanAssetsCount = 0;
  for (const [hash, asset] of Object.entries(doc.assets)) {
    embeddedTotalBytes += asset.sizeBytes;
    if (!referencedHashes.has(hash)) orphanAssetsCount += 1;
  }

  const questionsSec = regularQuestionsCount * secPerQuestion;
  const finalSec = finalThemesCount * secPerFinalTheme;
  const totalSec = Math.round(questionsSec + audioVideoSec + finalSec);

  return {
    roundsCount: doc.rounds.length,
    themesCount,
    questionsCount,
    finalRoundsCount,
    lockedCount,
    byType,
    bySpecial,
    byFactStatus,
    scoreDistribution,
    media: {
      embeddedAssetsCount: Object.keys(doc.assets).length,
      embeddedTotalBytes,
      embeddedTotalMB: Math.round((embeddedTotalBytes / 1024 / 1024) * 100) / 100,
      externalRefsCount,
      orphanAssetsCount,
      bySlot,
    },
    estimatedPlaytimeMinutes: Math.round((totalSec / 60) * 10) / 10,
    estimatedPlaytimeBreakdown: {
      questionsSec,
      audioVideoSec: Math.round(audioVideoSec),
      finalSec,
      totalSec,
    },
  };
}

export function buildPackOutline(doc: PackDocument, statsOpts?: StatsOptions): PackOutline {
  const { rawInfoXml: _ri, rawExtraChildrenXml: _rx, ...safeMeta } = doc.meta;
  return {
    meta: safeMeta,
    stats: computePackStats(doc, statsOpts),
    rounds: doc.rounds.map(r => ({
      id: r.id,
      roundName: r.roundName,
      isFinal: r.isFinal,
      locked: r.locked,
      themesCount: r.themes.length,
      questionsCount: r.themes.reduce((sum, t) => sum + t.questions.length, 0),
      themes: r.themes.map(t => ({
        id: t.id,
        themeName: t.themeName,
        locked: t.locked,
        questionsCount: t.questions.length,
        scores: t.questions.map(q => q.score),
        questions: t.questions.map(q => {
          const mediaSlots: AssetSlot[] = [];
          const externalSlots: AssetSlot[] = [];
          for (const slot of ALL_ASSET_SLOTS) {
            const ref = q.assets[slot];
            if (!ref) continue;
            mediaSlots.push(slot);
            if (ref.kind === 'url') externalSlots.push(slot);
          }
          return {
            id: q.id,
            score: q.score,
            type: q.type,
            special: q.special?.type,
            locked: q.locked,
            hasQuestionText: Boolean(q.question?.trim()),
            hasAnswerText: Boolean(q.answer?.trim()),
            mediaSlots,
            externalSlots,
            factStatus: q.factCheck?.status ?? 'unchecked',
          };
        }),
      })),
    })),
  };
}
