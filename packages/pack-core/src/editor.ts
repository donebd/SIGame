import { sha256Bytes } from './hash';
import { createEntityId } from './ids';
import { getExtensionFromName, getMimeFromExtension } from './magicBytes';
import { computePackStats } from './stats';
import {
  ALL_ASSET_SLOTS,
  type AssetRef,
  type AssetSlot,
  type ChangesetPreview,
  type HistoryEntry,
  type OpDiffEntry,
  type PackChangeset,
  type PackDocument,
  type PackIssue,
  type PackOp,
  type PackQuestion,
  type PackRound,
  type PackSessionSummary,
  type PackTheme,
  type QuestionInput,
  type QuestionSelector,
  type RoundInput,
  type ThemeInput,
} from './types';
import { normalizeAnswerKey, validatePackDocument } from './validator';

interface HistorySnapshot {
  revision: number;
  label: string;
  timestamp: string;
  isCheckpoint: boolean;
  checkpointName?: string;
  doc: PackDocument;
}

interface PackSession {
  packId: string;
  sourcePath?: string;
  dirty: boolean;
  doc: PackDocument;
  revision: number;
  history: HistorySnapshot[];
  historyIndex: number;
  changesets: Map<string, PackChangeset>;
}

interface FoundQuestion {
  round: PackRound;
  roundIndex: number;
  theme: PackTheme;
  themeIndex: number;
  question: PackQuestion;
  questionIndex: number;
}

/**
 * Deeply clones PackDocument structure while sharing immutable content-addressed asset byte arrays.
 */
export function clonePackDocument(doc: PackDocument): PackDocument {
  return {
    meta: {
      ...doc.meta,
      authors: doc.meta.authors ? [...doc.meta.authors] : undefined,
      tags: doc.meta.tags ? [...doc.meta.tags] : undefined,
      logoRef: doc.meta.logoRef ? { ...doc.meta.logoRef } : undefined,
      extraAttrs: doc.meta.extraAttrs ? { ...doc.meta.extraAttrs } : undefined,
      rawExtraChildrenXml: doc.meta.rawExtraChildrenXml ? [...doc.meta.rawExtraChildrenXml] : undefined,
    },
    rounds: doc.rounds.map(r => ({
      ...r,
      extraAttrs: r.extraAttrs ? { ...r.extraAttrs } : undefined,
      extraChildrenXml: r.extraChildrenXml ? [...r.extraChildrenXml] : undefined,
      themes: r.themes.map(t => ({
        ...t,
        extraAttrs: t.extraAttrs ? { ...t.extraAttrs } : undefined,
        extraChildrenXml: t.extraChildrenXml ? [...t.extraChildrenXml] : undefined,
        questions: t.questions.map(q => ({
          ...q,
          alternateAnswers: q.alternateAnswers ? [...q.alternateAnswers] : undefined,
          choices: q.choices ? [...q.choices] : undefined,
          sources: q.sources ? [...q.sources] : undefined,
          special: q.special ? { ...q.special } : undefined,
          factCheck: q.factCheck ? { ...q.factCheck } : undefined,
          assets: Object.fromEntries(
            Object.entries(q.assets).map(([k, v]) => [k, v ? { ...v } : v])
          ),
          extraAttrs: q.extraAttrs ? { ...q.extraAttrs } : undefined,
          extraParamXml: q.extraParamXml ? [...q.extraParamXml] : undefined,
          extraChildrenXml: q.extraChildrenXml ? [...q.extraChildrenXml] : undefined,
          extraQuestionItems: q.extraQuestionItems ? q.extraQuestionItems.map(i => ({ ...i, attrs: i.attrs ? { ...i.attrs } : undefined })) : undefined,
          extraAnswerItems: q.extraAnswerItems ? q.extraAnswerItems.map(i => ({ ...i, attrs: i.attrs ? { ...i.attrs } : undefined })) : undefined,
        })),
      })),
    })),
    assets: { ...doc.assets },
  };
}

function buildQuestionFromInput(input: QuestionInput, fallbackScore: number): PackQuestion {
  const assets: PackQuestion['assets'] = {};
  if (input.assetUrls) {
    for (const [slot, url] of Object.entries(input.assetUrls)) {
      if (url && ALL_ASSET_SLOTS.includes(slot as AssetSlot)) {
        assets[slot as AssetSlot] = { kind: 'url', url };
      }
    }
  }
  return {
    id: input.id || createEntityId('q'),
    score: input.score ?? fallbackScore,
    type: input.type ?? (input.choices && input.choices.length > 0 ? 'select' : 'text'),
    question: input.question,
    answer: input.answer,
    alternateAnswers: input.alternateAnswers,
    choices: input.choices,
    sources: input.sources,
    comments: input.comments,
    special: input.special ?? undefined,
    factCheck: input.factCheck ?? undefined,
    locked: input.locked,
    lockReason: input.lockReason,
    assets,
  };
}

function buildThemeFromInput(input: ThemeInput, defaultStep = 100): PackTheme {
  const questions = (input.questions ?? []).map((q, idx) =>
    buildQuestionFromInput(q, (idx + 1) * defaultStep)
  );
  return {
    id: input.id || createEntityId('t'),
    themeName: input.themeName,
    concept: input.concept,
    comments: input.comments,
    locked: input.locked,
    questions,
  };
}

function buildRoundFromInput(input: RoundInput): PackRound {
  const defaultStep = input.isFinal ? 1000 : 100;
  return {
    id: input.id || createEntityId('r'),
    roundName: input.roundName,
    isFinal: Boolean(input.isFinal),
    concept: input.concept,
    comments: input.comments,
    locked: input.locked,
    themes: (input.themes ?? []).map(t => buildThemeFromInput(t, defaultStep)),
  };
}

function issueKey(issue: PackIssue): string {
  if (issue.targetId) {
    return `${issue.code}|${issue.targetId}|${(issue.relatedIds ?? []).join(',')}`;
  }
  return `${issue.code}|${issue.path ?? ''}|${issue.message}`;
}

function findRound(doc: PackDocument, ref?: string): { round: PackRound; index: number } | undefined {
  if (!ref) return undefined;
  const byId = doc.rounds.findIndex(r => r.id === ref);
  if (byId !== -1) return { round: doc.rounds[byId], index: byId };
  const lower = ref.trim().toLowerCase();
  const byName = doc.rounds.findIndex(r => r.roundName.trim().toLowerCase() === lower);
  if (byName !== -1) return { round: doc.rounds[byName], index: byName };
  return undefined;
}

function findTheme(
  doc: PackDocument,
  themeRef?: string,
  roundRef?: string
): { round: PackRound; roundIndex: number; theme: PackTheme; themeIndex: number } | undefined {
  if (!themeRef) return undefined;
  const targetRounds = roundRef
    ? (() => {
        const found = findRound(doc, roundRef);
        return found ? [found] : [];
      })()
    : doc.rounds.map((round, index) => ({ round, index }));

  for (const r of targetRounds) {
    const byId = r.round.themes.findIndex(t => t.id === themeRef);
    if (byId !== -1) {
      return { round: r.round, roundIndex: r.index, theme: r.round.themes[byId], themeIndex: byId };
    }
  }
  const lower = themeRef.trim().toLowerCase();
  for (const r of targetRounds) {
    const byName = r.round.themes.findIndex(t => t.themeName.trim().toLowerCase() === lower);
    if (byName !== -1) {
      return { round: r.round, roundIndex: r.index, theme: r.round.themes[byName], themeIndex: byName };
    }
  }
  return undefined;
}

function findQuestionById(doc: PackDocument, id: string): FoundQuestion | undefined {
  for (let ri = 0; ri < doc.rounds.length; ri++) {
    const round = doc.rounds[ri];
    for (let ti = 0; ti < round.themes.length; ti++) {
      const theme = round.themes[ti];
      const qi = theme.questions.findIndex(q => q.id === id);
      if (qi !== -1) {
        return { round, roundIndex: ri, theme, themeIndex: ti, question: theme.questions[qi], questionIndex: qi };
      }
    }
  }
  return undefined;
}

export function resolveQuestion(
  doc: PackDocument,
  idOrSelector: string | QuestionSelector
): FoundQuestion {
  if (typeof idOrSelector === 'string') {
    const found = findQuestionById(doc, idOrSelector);
    if (!found) throw new Error(`Question not found: "${idOrSelector}"`);
    return found;
  }
  if (idOrSelector.questionId) {
    const found = findQuestionById(doc, idOrSelector.questionId);
    if (!found) throw new Error(`Question not found: "${idOrSelector.questionId}"`);
    return found;
  }
  const matches: FoundQuestion[] = [];
  for (let ri = 0; ri < doc.rounds.length; ri++) {
    const round = doc.rounds[ri];
    if (idOrSelector.round && round.id !== idOrSelector.round && round.roundName.toLowerCase() !== idOrSelector.round.toLowerCase()) {
      continue;
    }
    for (let ti = 0; ti < round.themes.length; ti++) {
      const theme = round.themes[ti];
      if (idOrSelector.theme && theme.id !== idOrSelector.theme && theme.themeName.toLowerCase() !== idOrSelector.theme.toLowerCase()) {
        continue;
      }
      for (let qi = 0; qi < theme.questions.length; qi++) {
        const question = theme.questions[qi];
        if (idOrSelector.score !== undefined && question.score !== idOrSelector.score) continue;
        matches.push({ round, roundIndex: ri, theme, themeIndex: ti, question, questionIndex: qi });
      }
    }
  }
  if (matches.length === 0) {
    throw new Error(`No question matched selector ${JSON.stringify(idOrSelector)}`);
  }
  if (matches.length > 1) {
    const candidates = matches
      .slice(0, 5)
      .map(m => `${m.question.id} (${m.round.roundName} / ${m.theme.themeName} / ${m.question.score})`)
      .join(', ');
    throw new Error(`Selector matched ${matches.length} questions; specify questionId. Candidates: ${candidates}`);
  }
  return matches[0];
}

function assertUnlocked(
  locked: boolean | undefined,
  label: string,
  overrideLock: boolean | undefined
): void {
  if (locked && !overrideLock) {
    throw new Error(`"${label}" is locked. Unlock it or pass overrideLock: true.`);
  }
}

function copyReferencedAssets(
  sourceAssets: PackDocument['assets'],
  targetAssets: PackDocument['assets'],
  q: PackQuestion
): void {
  for (const slot of ALL_ASSET_SLOTS) {
    const ref = q.assets[slot];
    if (ref?.kind === 'blob' && sourceAssets[ref.hash] && !targetAssets[ref.hash]) {
      targetAssets[ref.hash] = sourceAssets[ref.hash];
    }
  }
}

function cloneQuestionWithNewId(q: PackQuestion): PackQuestion {
  return {
    ...q,
    id: createEntityId('q'),
    alternateAnswers: q.alternateAnswers ? [...q.alternateAnswers] : undefined,
    choices: q.choices ? [...q.choices] : undefined,
    sources: q.sources ? [...q.sources] : undefined,
    special: q.special ? { ...q.special } : undefined,
    factCheck: q.factCheck ? { ...q.factCheck } : undefined,
    assets: Object.fromEntries(
      Object.entries(q.assets).map(([k, v]) => [k, v ? { ...v } : v])
    ),
  };
}

function reorderByIds<T extends { id: string }>(items: T[], orderedIds: string[], kindLabel: string): T[] {
  const byId = new Map(items.map(item => [item.id, item]));
  const result: T[] = [];
  const seen = new Set<string>();
  for (const id of orderedIds) {
    const item = byId.get(id);
    if (!item) throw new Error(`${kindLabel} not found for reorder: "${id}"`);
    if (!seen.has(id)) {
      result.push(item);
      seen.add(id);
    }
  }
  for (const item of items) {
    if (!seen.has(item.id)) result.push(item);
  }
  return result;
}

export class PackEditorEngine {
  private readonly sessions = new Map<string, PackSession>();
  private readonly maxHistory = 50;

  openSession(doc: PackDocument, sourcePath?: string): { packId: string; revision: number; issues: PackIssue[] } {
    const packId = createEntityId('p');
    const cloned = clonePackDocument(doc);
    const snapshot: HistorySnapshot = {
      revision: 1,
      label: sourcePath ? `Opened ${sourcePath}` : 'Initial pack',
      timestamp: new Date().toISOString(),
      isCheckpoint: true,
      checkpointName: 'initial',
      doc: clonePackDocument(cloned),
    };
    this.sessions.set(packId, {
      packId,
      sourcePath,
      dirty: false,
      doc: cloned,
      revision: 1,
      history: [snapshot],
      historyIndex: 0,
      changesets: new Map(),
    });
    return { packId, revision: 1, issues: validatePackDocument(cloned) };
  }

  private getSession(packId: string): PackSession {
    const session = this.sessions.get(packId);
    if (!session) throw new Error(`Pack session not found: "${packId}"`);
    return session;
  }

  listSessions(): PackSessionSummary[] {
    return Array.from(this.sessions.values()).map(s => ({
      packId: s.packId,
      packageName: s.doc.meta.packageName,
      sourcePath: s.sourcePath,
      revision: s.revision,
      dirty: s.dirty,
      roundsCount: s.doc.rounds.length,
      themesCount: s.doc.rounds.reduce((sum, r) => sum + r.themes.length, 0),
      questionsCount: s.doc.rounds.reduce(
        (sum, r) => sum + r.themes.reduce((ts, t) => ts + t.questions.length, 0),
        0
      ),
      stagedChangesetsCount: s.changesets.size,
    }));
  }

  getSessionMeta(packId: string): { sourcePath?: string; revision: number; dirty: boolean } {
    const s = this.getSession(packId);
    return { sourcePath: s.sourcePath, revision: s.revision, dirty: s.dirty };
  }

  getDocument(packId: string): PackDocument {
    return this.getSession(packId).doc;
  }

  markSaved(packId: string, newSourcePath?: string): void {
    const s = this.getSession(packId);
    s.dirty = false;
    if (newSourcePath) s.sourcePath = newSourcePath;
  }

  closeSession(packId: string, discardUnsaved = false): void {
    const s = this.getSession(packId);
    if (s.dirty && !discardUnsaved) {
      throw new Error(`Pack "${packId}" has unsaved changes. Save first or pass discardUnsaved: true.`);
    }
    this.sessions.delete(packId);
  }

  private commitSnapshot(session: PackSession, nextDoc: PackDocument, label: string, isCheckpoint = false, checkpointName?: string): number {
    session.revision += 1;
    session.doc = nextDoc;
    session.dirty = true;
    // Truncate redo tail
    if (session.historyIndex < session.history.length - 1) {
      session.history.splice(session.historyIndex + 1);
    }
    session.history.push({
      revision: session.revision,
      label,
      timestamp: new Date().toISOString(),
      isCheckpoint,
      checkpointName,
      doc: clonePackDocument(nextDoc),
    });
    if (session.history.length > this.maxHistory) {
      session.history.shift();
    }
    session.historyIndex = session.history.length - 1;
    return session.revision;
  }

  attachAsset(
    packId: string,
    idOrSelector: string | QuestionSelector,
    slot: AssetSlot,
    payload: { kind: 'blob'; bytes: Uint8Array; originalName: string; mimeType?: string; extension?: string; durationSec?: number } | { kind: 'url'; url: string; originalName?: string },
    opts: { expectedRevision?: number; overrideLock?: boolean } = {}
  ): { revision: number; ref: AssetRef; issues: PackIssue[] } {
    const session = this.getSession(packId);
    if (opts.expectedRevision !== undefined && session.revision !== opts.expectedRevision) {
      throw new Error(`Revision conflict: expected ${opts.expectedRevision}, current is ${session.revision}`);
    }
    const working = clonePackDocument(session.doc);
    const found = resolveQuestion(working, idOrSelector);
    assertUnlocked(found.round.locked || found.theme.locked || found.question.locked, found.question.id, opts.overrideLock);

    let ref: AssetRef;
    if (payload.kind === 'url') {
      ref = { kind: 'url', url: payload.url, originalName: payload.originalName };
    } else {
      const hash = sha256Bytes(payload.bytes);
      const ext = (payload.extension || getExtensionFromName(payload.originalName) || 'bin').toLowerCase();
      working.assets[hash] = {
        hash,
        bytes: payload.bytes,
        mimeType: payload.mimeType || getMimeFromExtension(ext),
        extension: ext,
        originalName: payload.originalName,
        sizeBytes: payload.bytes.length,
        durationSec: payload.durationSec,
      };
      ref = { kind: 'blob', hash, originalName: payload.originalName };
    }

    found.question.assets[slot] = ref;
    delete found.question.missingAttachment;
    if (found.question.type !== 'mashup') {
      if (slot === 'audio') found.question.assets.questionAudio = ref;
      if (slot === 'questionAudio') found.question.assets.audio = ref;
      if (slot === 'video') found.question.assets.questionVideo = ref;
      if (slot === 'questionVideo') found.question.assets.video = ref;
    }

    const revision = this.commitSnapshot(session, working, `Attach ${slot} to ${found.question.id}`);
    return { revision, ref, issues: validatePackDocument(working) };
  }

  removeAsset(
    packId: string,
    idOrSelector: string | QuestionSelector,
    slot: AssetSlot,
    opts: { gcOrphans?: boolean; expectedRevision?: number; overrideLock?: boolean } = {}
  ): { revision: number; removedHash?: string; issues: PackIssue[] } {
    const session = this.getSession(packId);
    if (opts.expectedRevision !== undefined && session.revision !== opts.expectedRevision) {
      throw new Error(`Revision conflict: expected ${opts.expectedRevision}, current is ${session.revision}`);
    }
    const working = clonePackDocument(session.doc);
    const found = resolveQuestion(working, idOrSelector);
    assertUnlocked(found.round.locked || found.theme.locked || found.question.locked, found.question.id, opts.overrideLock);

    const existing = found.question.assets[slot];
    const removedHash = existing?.kind === 'blob' ? existing.hash : undefined;
    delete found.question.assets[slot];
    if (found.question.type !== 'mashup') {
      if (slot === 'audio') delete found.question.assets.questionAudio;
      if (slot === 'questionAudio') delete found.question.assets.audio;
      if (slot === 'video') delete found.question.assets.questionVideo;
      if (slot === 'questionVideo') delete found.question.assets.video;
    }

    if (opts.gcOrphans) {
      this.pruneOrphanAssets(working);
    }

    const revision = this.commitSnapshot(session, working, `Remove ${slot} from ${found.question.id}`);
    return { revision, removedHash, issues: validatePackDocument(working) };
  }

  private pruneOrphanAssets(doc: PackDocument): number {
    const referenced = new Set<string>();
    if (doc.meta.logoRef?.kind === 'blob') referenced.add(doc.meta.logoRef.hash);
    for (const r of doc.rounds) {
      for (const t of r.themes) {
        for (const q of t.questions) {
          for (const slot of ALL_ASSET_SLOTS) {
            const ref = q.assets[slot];
            if (ref?.kind === 'blob') referenced.add(ref.hash);
          }
        }
      }
    }
    let removed = 0;
    for (const hash of Object.keys(doc.assets)) {
      if (!referenced.has(hash)) {
        delete doc.assets[hash];
        removed += 1;
      }
    }
    return removed;
  }

  private executeSingleOp(doc: PackDocument, op: PackOp & { opId: string }): OpDiffEntry {
    const override = Boolean(op.overrideLock);

    switch (op.kind) {
      case 'meta': {
        const before = {
          packageName: doc.meta.packageName,
          authors: doc.meta.authors,
          difficulty: doc.meta.difficulty,
          comments: doc.meta.comments,
          language: doc.meta.language,
          tags: doc.meta.tags,
          date: doc.meta.date,
        };
        if (op.packageName !== undefined) doc.meta.packageName = op.packageName;
        if (op.authors !== undefined) doc.meta.authors = [...op.authors];
        if (op.difficulty !== undefined) doc.meta.difficulty = op.difficulty;
        if (op.comments !== undefined) doc.meta.comments = op.comments;
        if (op.language !== undefined) doc.meta.language = op.language;
        if (op.tags !== undefined) doc.meta.tags = [...op.tags];
        if (op.date !== undefined) doc.meta.date = op.date;
        return {
          opId: op.opId,
          kind: 'meta',
          summary: `Updated pack metadata ("${doc.meta.packageName}")`,
          before,
          after: {
            packageName: doc.meta.packageName,
            authors: doc.meta.authors,
            difficulty: doc.meta.difficulty,
            comments: doc.meta.comments,
            language: doc.meta.language,
            tags: doc.meta.tags,
            date: doc.meta.date,
          },
        };
      }

      case 'round': {
        const action = op.action ?? 'add';
        if (action === 'add') {
          const input: RoundInput = op.round ?? {
            roundName: op.roundName || `Round ${doc.rounds.length + 1}`,
            isFinal: op.isFinal,
            concept: op.concept,
            comments: op.comments,
            locked: op.locked,
            themes: op.themes,
          };
          const created = buildRoundFromInput(input);
          if (created.isFinal) {
            const existingFinal = doc.rounds.find(r => r.isFinal);
            if (existingFinal) {
              throw new Error(
                `A final round already exists ("${existingFinal.roundName}"). Use round.set_final or remove/update it first.`
              );
            }
            doc.rounds.push(created);
          } else if (op.index !== undefined && op.index >= 0 && op.index <= doc.rounds.length) {
            doc.rounds.splice(op.index, 0, created);
          } else {
            const finalIdx = doc.rounds.findIndex(r => r.isFinal);
            if (finalIdx !== -1) doc.rounds.splice(finalIdx, 0, created);
            else doc.rounds.push(created);
          }
          return {
            opId: op.opId,
            kind: 'round',
            action,
            targetId: created.id,
            summary: `Added round "${created.roundName}" (${created.themes.length} themes${created.isFinal ? ', final' : ''})`,
          };
        }
        if (action === 'reorder') {
          if (!op.orderedIds) throw new Error('round.reorder requires orderedIds');
          doc.rounds = reorderByIds(doc.rounds, op.orderedIds, 'Round');
          return { opId: op.opId, kind: 'round', action, summary: `Reordered ${doc.rounds.length} rounds` };
        }
        const ref = op.roundId || op.targetId || op.roundName;
        const found = findRound(doc, ref);
        if (!found) throw new Error(`Round not found: "${ref}"`);
        if (action === 'update') {
          assertUnlocked(found.round.locked, found.round.roundName, override);
          const before = { roundName: found.round.roundName, isFinal: found.round.isFinal, concept: found.round.concept, comments: found.round.comments };
          if (op.roundName !== undefined) found.round.roundName = op.roundName;
          if (op.concept !== undefined) found.round.concept = op.concept;
          if (op.comments !== undefined) found.round.comments = op.comments;
          if (op.isFinal !== undefined) found.round.isFinal = op.isFinal;
          return {
            opId: op.opId,
            kind: 'round',
            action,
            targetId: found.round.id,
            summary: `Updated round "${found.round.roundName}"`,
            before,
            after: { roundName: found.round.roundName, isFinal: found.round.isFinal, concept: found.round.concept, comments: found.round.comments },
          };
        }
        if (action === 'set_final') {
          assertUnlocked(found.round.locked, found.round.roundName, override);
          const makeFinal = op.isFinal !== false;
          for (const r of doc.rounds) {
            if (r.id !== found.round.id && r.isFinal && makeFinal) r.isFinal = false;
          }
          found.round.isFinal = makeFinal;
          if (makeFinal) {
            doc.rounds.splice(found.index, 1);
            doc.rounds.push(found.round);
          }
          return {
            opId: op.opId,
            kind: 'round',
            action,
            targetId: found.round.id,
            summary: `Set round "${found.round.roundName}" isFinal=${makeFinal}`,
          };
        }
        if (action === 'remove') {
          assertUnlocked(found.round.locked, found.round.roundName, override);
          if (found.round.themes.some(t => t.locked || t.questions.some(q => q.locked)) && !override) {
            throw new Error(`Round "${found.round.roundName}" contains locked items. Pass overrideLock: true.`);
          }
          doc.rounds.splice(found.index, 1);
          return { opId: op.opId, kind: 'round', action, targetId: found.round.id, summary: `Removed round "${found.round.roundName}"` };
        }
        if (action === 'duplicate') {
          const dup: PackRound = {
            ...found.round,
            id: createEntityId('r'),
            roundName: op.roundName || `${found.round.roundName} (copy)`,
            isFinal: false,
            locked: false,
            themes: found.round.themes.map(t => ({
              ...t,
              id: createEntityId('t'),
              locked: false,
              questions: t.questions.map(cloneQuestionWithNewId),
            })),
          };
          doc.rounds.splice(found.index + 1, 0, dup);
          return { opId: op.opId, kind: 'round', action, targetId: dup.id, summary: `Duplicated round "${found.round.roundName}" → "${dup.roundName}"` };
        }
        throw new Error(`Unsupported round action: "${action}"`);
      }

      case 'theme': {
        const action = op.action ?? 'add';
        if (action === 'add') {
          const targetRound = findRound(doc, op.roundId || op.roundName) ?? (doc.rounds.length === 1 ? { round: doc.rounds[0], index: 0 } : undefined);
          if (!targetRound) throw new Error('theme.add requires roundId or roundName');
          assertUnlocked(targetRound.round.locked, targetRound.round.roundName, override);
          const input: ThemeInput = op.theme ?? {
            themeName: op.themeName || `Theme ${targetRound.round.themes.length + 1}`,
            concept: op.concept,
            comments: op.comments,
            locked: op.locked,
            questions: op.questions,
          };
          const created = buildThemeFromInput(input, targetRound.round.isFinal ? 1000 : 100);
          if (op.index !== undefined && op.index >= 0 && op.index <= targetRound.round.themes.length) {
            targetRound.round.themes.splice(op.index, 0, created);
          } else {
            targetRound.round.themes.push(created);
          }
          return {
            opId: op.opId,
            kind: 'theme',
            action,
            targetId: created.id,
            summary: `Added theme "${created.themeName}" to "${targetRound.round.roundName}" (${created.questions.length} questions)`,
          };
        }
        if (action === 'reorder') {
          const targetRound = findRound(doc, op.roundId || op.roundName);
          if (!targetRound || !op.orderedIds) throw new Error('theme.reorder requires roundId and orderedIds');
          assertUnlocked(targetRound.round.locked, targetRound.round.roundName, override);
          targetRound.round.themes = reorderByIds(targetRound.round.themes, op.orderedIds, 'Theme');
          return { opId: op.opId, kind: 'theme', action, targetId: targetRound.round.id, summary: `Reordered themes in "${targetRound.round.roundName}"` };
        }
        const tRef = op.themeId || op.targetId || op.themeName;
        const found = findTheme(doc, tRef, op.roundId || op.roundName);
        if (!found) throw new Error(`Theme not found: "${tRef}"`);
        assertUnlocked(found.round.locked || found.theme.locked, found.theme.themeName, override);

        if (action === 'update') {
          const before = { themeName: found.theme.themeName, concept: found.theme.concept, comments: found.theme.comments };
          if (op.themeName !== undefined) found.theme.themeName = op.themeName;
          if (op.concept !== undefined) found.theme.concept = op.concept;
          if (op.comments !== undefined) found.theme.comments = op.comments;
          return { opId: op.opId, kind: 'theme', action, targetId: found.theme.id, summary: `Updated theme "${found.theme.themeName}"`, before, after: { themeName: found.theme.themeName, concept: found.theme.concept, comments: found.theme.comments } };
        }
        if (action === 'remove') {
          if (found.theme.questions.some(q => q.locked) && !override) {
            throw new Error(`Theme "${found.theme.themeName}" contains locked questions. Pass overrideLock: true.`);
          }
          found.round.themes.splice(found.themeIndex, 1);
          return { opId: op.opId, kind: 'theme', action, targetId: found.theme.id, summary: `Removed theme "${found.theme.themeName}"` };
        }
        if (action === 'move') {
          const dest = findRound(doc, op.destRoundId);
          if (!dest) throw new Error(`Destination round not found: "${op.destRoundId}"`);
          assertUnlocked(dest.round.locked, dest.round.roundName, override);
          found.round.themes.splice(found.themeIndex, 1);
          if (op.index !== undefined && op.index >= 0 && op.index <= dest.round.themes.length) {
            dest.round.themes.splice(op.index, 0, found.theme);
          } else {
            dest.round.themes.push(found.theme);
          }
          return { opId: op.opId, kind: 'theme', action, targetId: found.theme.id, summary: `Moved theme "${found.theme.themeName}" → "${dest.round.roundName}"` };
        }
        if (action === 'merge') {
          const target = findTheme(doc, op.mergeIntoThemeId);
          if (!target) throw new Error(`mergeIntoThemeId not found: "${op.mergeIntoThemeId}"`);
          assertUnlocked(target.round.locked || target.theme.locked, target.theme.themeName, override);
          target.theme.questions.push(...found.theme.questions);
          found.round.themes.splice(found.themeIndex, 1);
          return { opId: op.opId, kind: 'theme', action, targetId: target.theme.id, summary: `Merged "${found.theme.themeName}" into "${target.theme.themeName}"` };
        }
        if (action === 'split') {
          const ids = new Set(op.questionIds ?? []);
          if (ids.size === 0) throw new Error('theme.split requires questionIds');
          const moved = found.theme.questions.filter(q => ids.has(q.id));
          found.theme.questions = found.theme.questions.filter(q => !ids.has(q.id));
          const created: PackTheme = {
            id: createEntityId('t'),
            themeName: op.newThemeName || `${found.theme.themeName} (part 2)`,
            questions: moved,
          };
          found.round.themes.splice(found.themeIndex + 1, 0, created);
          return { opId: op.opId, kind: 'theme', action, targetId: created.id, summary: `Split ${moved.length} questions from "${found.theme.themeName}" → "${created.themeName}"` };
        }
        if (action === 'duplicate') {
          const dup: PackTheme = {
            ...found.theme,
            id: createEntityId('t'),
            themeName: op.themeName || `${found.theme.themeName} (copy)`,
            locked: false,
            questions: found.theme.questions.map(cloneQuestionWithNewId),
          };
          found.round.themes.splice(found.themeIndex + 1, 0, dup);
          return { opId: op.opId, kind: 'theme', action, targetId: dup.id, summary: `Duplicated theme "${found.theme.themeName}" → "${dup.themeName}"` };
        }
        throw new Error(`Unsupported theme action: "${action}"`);
      }

      case 'question': {
        const action = op.action ?? 'update';
        if (action === 'add') {
          const targetTheme = findTheme(doc, op.themeId || op.themeName, op.roundId || op.roundName);
          if (!targetTheme) throw new Error('question.add requires valid themeId or themeName');
          assertUnlocked(targetTheme.round.locked || targetTheme.theme.locked, targetTheme.theme.themeName, override);
          const inputs = op.questions ?? (op.question ? [op.question] : []);
          if (inputs.length === 0) throw new Error('question.add requires question or questions[]');
          const step = targetTheme.round.isFinal ? 1000 : 100;
          const added: PackQuestion[] = [];
          for (const input of inputs) {
            const fallback = (targetTheme.theme.questions.length + 1) * step;
            const q = buildQuestionFromInput(input, fallback);
            targetTheme.theme.questions.push(q);
            added.push(q);
          }
          return { opId: op.opId, kind: 'question', action, targetId: targetTheme.theme.id, summary: `Added ${added.length} question(s) to "${targetTheme.theme.themeName}"`, after: added.map(q => ({ id: q.id, score: q.score })) };
        }
        if (action === 'update') {
          const selector: QuestionSelector = op.selector ?? { questionId: op.questionId || op.targetId };
          const found = resolveQuestion(doc, selector);
          assertUnlocked(found.round.locked || found.theme.locked || found.question.locked, found.question.id, override);
          const patch = op.patch ?? op.question ?? {};
          const before = {
            score: found.question.score,
            type: found.question.type,
            question: found.question.question,
            answer: found.question.answer,
            alternateAnswers: found.question.alternateAnswers,
            choices: found.question.choices,
            special: found.question.special,
          };
          if (patch.score !== undefined) found.question.score = patch.score;
          if (patch.type !== undefined) found.question.type = patch.type;
          if (patch.question !== undefined) found.question.question = patch.question;
          if (patch.answer !== undefined) found.question.answer = patch.answer;
          if (patch.alternateAnswers !== undefined) found.question.alternateAnswers = [...patch.alternateAnswers];
          if (patch.choices !== undefined) found.question.choices = [...patch.choices];
          if (patch.sources !== undefined) found.question.sources = [...patch.sources];
          if (patch.comments !== undefined) found.question.comments = patch.comments;
          if (patch.special !== undefined) found.question.special = patch.special ? { ...patch.special } : undefined;
          if (patch.factCheck !== undefined) found.question.factCheck = patch.factCheck ? { ...patch.factCheck } : undefined;
          if (patch.assetUrls) {
            for (const [slot, url] of Object.entries(patch.assetUrls)) {
              if (url && ALL_ASSET_SLOTS.includes(slot as AssetSlot)) {
                found.question.assets[slot as AssetSlot] = { kind: 'url', url };
              }
            }
          }
          return {
            opId: op.opId,
            kind: 'question',
            action,
            targetId: found.question.id,
            summary: `Updated question ${found.question.id} (${found.theme.themeName} / ${found.question.score})`,
            before,
            after: {
              score: found.question.score,
              type: found.question.type,
              question: found.question.question,
              answer: found.question.answer,
              alternateAnswers: found.question.alternateAnswers,
              choices: found.question.choices,
              special: found.question.special,
            },
          };
        }
        if (action === 'remove') {
          const ids = op.targetIds ?? op.questionIds ?? (op.questionId || op.targetId ? [op.questionId || op.targetId!] : []);
          if (ids.length === 0) throw new Error('question.remove requires targetIds or questionId');
          const removed: string[] = [];
          for (const id of ids) {
            const found = resolveQuestion(doc, id);
            assertUnlocked(found.round.locked || found.theme.locked || found.question.locked, found.question.id, override);
            found.theme.questions.splice(found.questionIndex, 1);
            removed.push(id);
          }
          return { opId: op.opId, kind: 'question', action, summary: `Removed ${removed.length} question(s)`, before: removed };
        }
        if (action === 'move') {
          const ids = op.targetIds ?? op.questionIds ?? (op.questionId || op.targetId ? [op.questionId || op.targetId!] : []);
          const dest = findTheme(doc, op.destThemeId, op.destRoundId);
          if (!dest || ids.length === 0) throw new Error('question.move requires targetIds and destThemeId');
          assertUnlocked(dest.round.locked || dest.theme.locked, dest.theme.themeName, override);
          for (const id of ids) {
            const found = resolveQuestion(doc, id);
            assertUnlocked(found.round.locked || found.theme.locked || found.question.locked, found.question.id, override);
            found.theme.questions.splice(found.questionIndex, 1);
            dest.theme.questions.push(found.question);
          }
          return { opId: op.opId, kind: 'question', action, targetId: dest.theme.id, summary: `Moved ${ids.length} question(s) → "${dest.theme.themeName}"` };
        }
        if (action === 'reorder') {
          const targetTheme = findTheme(doc, op.themeId || op.themeName, op.roundId || op.roundName);
          if (!targetTheme || !op.orderedIds) throw new Error('question.reorder requires themeId and orderedIds');
          assertUnlocked(targetTheme.round.locked || targetTheme.theme.locked, targetTheme.theme.themeName, override);
          targetTheme.theme.questions = reorderByIds(targetTheme.theme.questions, op.orderedIds, 'Question');
          return { opId: op.opId, kind: 'question', action, targetId: targetTheme.theme.id, summary: `Reordered questions in "${targetTheme.theme.themeName}"` };
        }
        if (action === 'reprice') {
          const strategy = op.strategy ?? 'linear_100';
          const themesToReprice: Array<{ round: PackRound; roundIndex: number; theme: PackTheme }> = [];
          if (op.themeId || op.themeName) {
            const t = findTheme(doc, op.themeId || op.themeName, op.roundId || op.roundName);
            if (!t) throw new Error(`Theme not found for reprice: "${op.themeId || op.themeName}"`);
            themesToReprice.push({ round: t.round, roundIndex: t.roundIndex, theme: t.theme });
          } else if (op.roundId || op.roundName) {
            const r = findRound(doc, op.roundId || op.roundName);
            if (!r) throw new Error(`Round not found for reprice: "${op.roundId || op.roundName}"`);
            for (const theme of r.round.themes) themesToReprice.push({ round: r.round, roundIndex: r.index, theme });
          } else {
            doc.rounds.forEach((round, roundIndex) => {
              for (const theme of round.themes) themesToReprice.push({ round, roundIndex, theme });
            });
          }

          let count = 0;
          for (const item of themesToReprice) {
            assertUnlocked(item.round.locked || item.theme.locked, item.theme.themeName, override);
            item.theme.questions.forEach((q, idx) => {
              if (q.locked && !override) return;
              if (strategy === 'custom_scores' && op.scores && op.scores[idx] !== undefined) {
                q.score = op.scores[idx];
              } else if (strategy === 'round_multiplier') {
                const base = op.step ?? 100;
                const mult = op.multiplier ?? (item.roundIndex + 1);
                q.score = (idx + 1) * base * mult;
              } else {
                const step = op.step ?? 100;
                q.score = item.round.isFinal ? (op.scores?.[0] ?? 1000) : (idx + 1) * step;
              }
              count += 1;
            });
          }
          return { opId: op.opId, kind: 'question', action, summary: `Repriced ${count} question(s) using "${strategy}"` };
        }
        throw new Error(`Unsupported question action: "${action}"`);
      }

      case 'lock': {
        const locked = Boolean(op.locked);
        const ids = op.targetIds ?? (op.targetId ? [op.targetId] : []);
        if (ids.length === 0) throw new Error('lock requires targetIds');
        const reason = op.reason;
        let updated = 0;
        for (const id of ids) {
          if (op.targetType === 'round' || (!op.targetType && id.startsWith('r_'))) {
            const r = findRound(doc, id);
            if (!r) throw new Error(`Round not found: "${id}"`);
            r.round.locked = locked;
            r.round.lockReason = locked ? reason : undefined;
            updated += 1;
          } else if (op.targetType === 'theme' || (!op.targetType && id.startsWith('t_'))) {
            const t = findTheme(doc, id);
            if (!t) throw new Error(`Theme not found: "${id}"`);
            t.theme.locked = locked;
            t.theme.lockReason = locked ? reason : undefined;
            updated += 1;
          } else {
            const q = findQuestionById(doc, id);
            if (!q) throw new Error(`Target not found for lock: "${id}"`);
            q.question.locked = locked;
            q.question.lockReason = locked ? reason : undefined;
            updated += 1;
          }
        }
        return { opId: op.opId, kind: 'lock', summary: `${locked ? 'Locked' : 'Unlocked'} ${updated} item(s)${reason ? ` (${reason})` : ''}` };
      }

      case 'copy_from': {
        if (!op.sourcePackId) throw new Error('copy_from requires sourcePackId');
        const sourceDoc = this.getDocument(op.sourcePackId);
        const ids = op.targetIds ?? (op.targetId ? [op.targetId] : []);
        if (ids.length === 0) throw new Error('copy_from requires targetIds');
        let copied = 0;
        for (const id of ids) {
          const srcRound = findRound(sourceDoc, id);
          if (srcRound) {
            const clonedRound: PackRound = {
              ...srcRound.round,
              id: createEntityId('r'),
              locked: false,
              themes: srcRound.round.themes.map(t => ({
                ...t,
                id: createEntityId('t'),
                locked: false,
                questions: t.questions.map(q => {
                  const cq = cloneQuestionWithNewId(q);
                  cq.locked = false;
                  copyReferencedAssets(sourceDoc.assets, doc.assets, cq);
                  copied += 1;
                  return cq;
                }),
              })),
            };
            const finalIdx = doc.rounds.findIndex(r => r.isFinal);
            if (!clonedRound.isFinal && finalIdx !== -1) doc.rounds.splice(finalIdx, 0, clonedRound);
            else doc.rounds.push(clonedRound);
            continue;
          }
          const srcTheme = findTheme(sourceDoc, id);
          if (srcTheme) {
            let destRound = findRound(doc, op.destRoundId);
            if (!destRound) {
              const r = buildRoundFromInput({ roundName: srcTheme.round.roundName, isFinal: srcTheme.round.isFinal && !doc.rounds.some(er => er.isFinal) });
              const insertAt = r.isFinal ? doc.rounds.length : doc.rounds.findIndex(er => er.isFinal);
              if (insertAt >= 0 && !r.isFinal) doc.rounds.splice(insertAt, 0, r);
              else doc.rounds.push(r);
              destRound = { round: r, index: doc.rounds.indexOf(r) };
            }
            assertUnlocked(destRound.round.locked, destRound.round.roundName, override);
            const clonedTheme: PackTheme = {
              ...srcTheme.theme,
              id: createEntityId('t'),
              locked: false,
              questions: srcTheme.theme.questions.map(q => {
                const cq = cloneQuestionWithNewId(q);
                cq.locked = false;
                copyReferencedAssets(sourceDoc.assets, doc.assets, cq);
                copied += 1;
                return cq;
              }),
            };
            destRound.round.themes.push(clonedTheme);
            continue;
          }
          const srcQ = findQuestionById(sourceDoc, id);
          if (!srcQ) throw new Error(`Source entity not found in "${op.sourcePackId}": "${id}"`);
          let destTheme = findTheme(doc, op.destThemeId, op.destRoundId);
          if (!destTheme) {
            let destRound = findRound(doc, op.destRoundId || srcQ.round.roundName);
            if (!destRound) {
              const r = buildRoundFromInput({ roundName: srcQ.round.roundName, isFinal: srcQ.round.isFinal && !doc.rounds.some(er => er.isFinal) });
              const insertAt = r.isFinal ? doc.rounds.length : doc.rounds.findIndex(er => er.isFinal);
              if (insertAt >= 0 && !r.isFinal) doc.rounds.splice(insertAt, 0, r);
              else doc.rounds.push(r);
              destRound = { round: r, index: doc.rounds.indexOf(r) };
            }
            let theme = destRound.round.themes.find(t => t.themeName === srcQ.theme.themeName);
            if (!theme) {
              theme = { id: createEntityId('t'), themeName: srcQ.theme.themeName, questions: [] };
              destRound.round.themes.push(theme);
            }
            destTheme = { round: destRound.round, roundIndex: destRound.index, theme, themeIndex: destRound.round.themes.indexOf(theme) };
          }
          assertUnlocked(destTheme.round.locked || destTheme.theme.locked, destTheme.theme.themeName, override);
          const cq = cloneQuestionWithNewId(srcQ.question);
          cq.locked = false;
          copyReferencedAssets(sourceDoc.assets, doc.assets, cq);
          destTheme.theme.questions.push(cq);
          copied += 1;
        }
        return { opId: op.opId, kind: 'copy_from', summary: `Copied ${copied} question(s) from pack "${op.sourcePackId}"` };
      }

      case 'fact_check': {
        if (!op.status) throw new Error('fact_check requires status ("confirmed" | "contradicted" | "unverified")');
        if ((op.status === 'confirmed' || op.status === 'contradicted') && !op.evidenceQuote?.trim() && !op.sourceUrl?.trim()) {
          throw new Error(`fact_check status "${op.status}" requires evidenceQuote or sourceUrl.`);
        }
        const selector: QuestionSelector = op.selector ?? { questionId: op.questionId || op.targetId };
        const found = resolveQuestion(doc, selector);
        const before = found.question.factCheck;
        found.question.factCheck = {
          status: op.status,
          evidenceQuote: op.evidenceQuote?.trim() || undefined,
          sourceUrl: op.sourceUrl?.trim() || undefined,
          notes: op.notes?.trim() || undefined,
          checkedAt: new Date().toISOString(),
        };
        return {
          opId: op.opId,
          kind: 'fact_check',
          targetId: found.question.id,
          summary: `Recorded fact_check "${op.status}" for ${found.question.id}`,
          before,
          after: found.question.factCheck,
        };
      }

      case 'auto_fix': {
        const fixes = new Set(op.fixes ?? ['whitespace', 'sync_types', 'orphans', 'select_choices', 'duplicate_scores', 'empty_containers']);
        const actionsDone: string[] = [];

        if (fixes.has('whitespace')) {
          let trimmed = 0;
          for (const r of doc.rounds) {
            if (r.locked && !override) continue;
            for (const t of r.themes) {
              if (t.locked && !override) continue;
              for (const q of t.questions) {
                if (q.locked && !override) continue;
                const cleanQ = q.question?.replace(/[ \t]+/g, ' ').trim();
                const cleanA = q.answer?.replace(/[ \t]+/g, ' ').trim();
                if (q.question !== cleanQ) { q.question = cleanQ; trimmed += 1; }
                if (q.answer !== cleanA) { q.answer = cleanA; trimmed += 1; }
              }
            }
          }
          if (trimmed > 0) actionsDone.push(`trimmed ${trimmed} field(s)`);
        }

        if (fixes.has('sync_types')) {
          let synced = 0;
          for (const r of doc.rounds) {
            if (r.locked && !override) continue;
            for (const t of r.themes) {
              if (t.locked && !override) continue;
              for (const q of t.questions) {
                if (q.locked && !override) continue;
                if (q.type === 'audio' && !q.assets.audio && !q.assets.questionAudio) {
                  q.type = q.assets.questionImage ? 'image' : 'text';
                  synced += 1;
                } else if (q.type === 'video' && !q.assets.video && !q.assets.questionVideo) {
                  q.type = q.assets.questionImage ? 'image' : 'text';
                  synced += 1;
                } else if (q.type === 'image' && !q.assets.questionImage) {
                  q.type = 'text';
                  synced += 1;
                }
              }
            }
          }
          if (synced > 0) actionsDone.push(`synced ${synced} type(s)`);
        }

        if (fixes.has('select_choices')) {
          let fixed = 0;
          for (const r of doc.rounds) {
            if (r.locked && !override) continue;
            for (const t of r.themes) {
              if (t.locked && !override) continue;
              for (const q of t.questions) {
                if (q.locked && !override) continue;
                if (q.type !== 'select' || !q.answer?.trim() || !q.choices || q.choices.length === 0) continue;
                const normAns = normalizeAnswerKey(q.answer.replace(/^[a-zа-яё0-9]{1,2}:\s*/i, ''));
                const has = q.choices.some(c => normalizeAnswerKey(c.replace(/^[a-zа-яё0-9]{1,2}:\s*/i, '')) === normAns);
                if (!has) {
                  q.choices.push(q.answer);
                  fixed += 1;
                }
              }
            }
          }
          if (fixed > 0) actionsDone.push(`added answer to ${fixed} select question(s)`);
        }

        if (fixes.has('exact_duplicates')) {
          const seen = new Set<string>();
          let removed = 0;
          for (const r of doc.rounds) {
            if (r.locked && !override) continue;
            for (const t of r.themes) {
              if (t.locked && !override) continue;
              t.questions = t.questions.filter(q => {
                if (!q.answer?.trim()) return true;
                const key = normalizeAnswerKey(q.answer);
                if (!key) return true;
                if (seen.has(key)) {
                  if (q.locked && !override) return true;
                  removed += 1;
                  return false;
                }
                seen.add(key);
                return true;
              });
            }
          }
          if (removed > 0) actionsDone.push(`removed ${removed} exact duplicate(s)`);
        }

        if (fixes.has('duplicate_scores')) {
          let repriced = 0;
          for (const r of doc.rounds) {
            if (r.locked && !override) continue;
            for (const t of r.themes) {
              if (t.locked && !override) continue;
              const seenScores = new Set<number>();
              let needsFix = false;
              for (const q of t.questions) {
                if (!Number.isFinite(q.score) || (!r.isFinal && q.score <= 0) || (r.isFinal && q.score < 0) || seenScores.has(q.score)) {
                  needsFix = true;
                  break;
                }
                seenScores.add(q.score);
              }
              if (needsFix) {
                t.questions.forEach((q, idx) => {
                  if (q.locked && !override) return;
                  q.score = r.isFinal ? 1000 : (idx + 1) * 100;
                  repriced += 1;
                });
              }
            }
          }
          if (repriced > 0) actionsDone.push(`repriced ${repriced} question(s)`);
        }

        if (fixes.has('empty_containers')) {
          let removed = 0;
          for (const r of doc.rounds) {
            if (r.locked && !override) continue;
            const beforeT = r.themes.length;
            r.themes = r.themes.filter(t => t.questions.length > 0 || (t.locked && !override));
            removed += beforeT - r.themes.length;
          }
          const beforeR = doc.rounds.length;
          doc.rounds = doc.rounds.filter(r => r.themes.length > 0 || (r.locked && !override));
          removed += beforeR - doc.rounds.length;
          if (removed > 0) actionsDone.push(`removed ${removed} empty container(s)`);
        }

        if (fixes.has('orphans')) {
          const removed = this.pruneOrphanAssets(doc);
          if (removed > 0) actionsDone.push(`pruned ${removed} orphan asset(s)`);
        }

        return {
          opId: op.opId,
          kind: 'auto_fix',
          summary: actionsDone.length > 0 ? `Auto-fixed: ${actionsDone.join(', ')}` : 'Auto-fix: nothing to change',
        };
      }
    }
  }

  private simulateOps(
    baseDoc: PackDocument,
    ops: Array<PackOp & { opId: string }>
  ): { nextDoc: PackDocument; entries: OpDiffEntry[]; errors: string[] } {
    const working = clonePackDocument(baseDoc);
    const entries: OpDiffEntry[] = [];
    const errors: string[] = [];

    for (const op of ops) {
      try {
        entries.push(this.executeSingleOp(working, op));
      } catch (err) {
        errors.push(`[${op.opId}:${op.kind}${op.action ? '.' + op.action : ''}] ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { nextDoc: working, entries, errors };
  }

  edit(
    packId: string,
    ops: PackOp[],
    options: { mode?: 'apply' | 'stage' | 'dry_run'; expectedRevision?: number; label?: string } = {}
  ): {
    mode: 'apply' | 'stage' | 'dry_run';
    revision: number;
    changesetId?: string;
    entries: OpDiffEntry[];
    errors?: string[];
    issuesBeforeCount?: number;
    issuesAfterCount?: number;
    fixedIssues?: PackIssue[];
    newIssues?: PackIssue[];
    issues: PackIssue[];
  } {
    const session = this.getSession(packId);
    const mode = options.mode ?? 'apply';
    if (options.expectedRevision !== undefined && session.revision !== options.expectedRevision) {
      throw new Error(`Revision conflict: expected ${options.expectedRevision}, current is ${session.revision}`);
    }

    const normalizedOps = ops.map((op, i) => ({ ...op, opId: op.opId || `op_${i + 1}` }));

    if (mode === 'stage') {
      const beforeIssues = validatePackDocument(session.doc);
      const sim = this.simulateOps(session.doc, normalizedOps);
      if (sim.entries.length === 0 && sim.errors.length > 0) {
        throw new Error(`Stage aborted (no valid operations, no changeset saved): ${sim.errors.join(' | ')}`);
      }
      const changesetId = createEntityId('cs');
      session.changesets.set(changesetId, {
        changesetId,
        packId,
        baseRevision: session.revision,
        label: options.label,
        createdAt: new Date().toISOString(),
        ops: normalizedOps,
      });
      const afterIssues = validatePackDocument(sim.nextDoc);
      const beforeKeys = new Set(beforeIssues.map(issueKey));
      const afterKeys = new Set(afterIssues.map(issueKey));
      return {
        mode,
        revision: session.revision,
        changesetId,
        entries: sim.entries,
        errors: sim.errors.length > 0 ? sim.errors : undefined,
        issuesBeforeCount: beforeIssues.length,
        issuesAfterCount: afterIssues.length,
        fixedIssues: beforeIssues.filter(i => !afterKeys.has(issueKey(i))),
        newIssues: afterIssues.filter(i => !beforeKeys.has(issueKey(i))),
        issues: afterIssues,
      };
    }

    const beforeIssues = validatePackDocument(session.doc);
    const sim = this.simulateOps(session.doc, normalizedOps);

    if (mode === 'dry_run') {
      const afterIssues = validatePackDocument(sim.nextDoc);
      const beforeKeys = new Set(beforeIssues.map(issueKey));
      const afterKeys = new Set(afterIssues.map(issueKey));
      return {
        mode,
        revision: session.revision,
        entries: sim.entries,
        errors: sim.errors.length > 0 ? sim.errors : undefined,
        issuesBeforeCount: beforeIssues.length,
        issuesAfterCount: afterIssues.length,
        fixedIssues: beforeIssues.filter(i => !afterKeys.has(issueKey(i))),
        newIssues: afterIssues.filter(i => !beforeKeys.has(issueKey(i))),
        issues: afterIssues,
      };
    }

    if (sim.errors.length > 0) {
      throw new Error(`Edit aborted (atomic rollback): ${sim.errors.join(' | ')}`);
    }

    const label = options.label || (sim.entries.length === 1 ? sim.entries[0].summary : `Applied ${sim.entries.length} operations`);
    const revision = this.commitSnapshot(session, sim.nextDoc, label);
    const afterIssues = validatePackDocument(sim.nextDoc);
    const beforeKeys = new Set(beforeIssues.map(issueKey));
    const afterKeys = new Set(afterIssues.map(issueKey));

    return {
      mode,
      revision,
      entries: sim.entries,
      issuesBeforeCount: beforeIssues.length,
      issuesAfterCount: afterIssues.length,
      fixedIssues: beforeIssues.filter(i => !afterKeys.has(issueKey(i))),
      newIssues: afterIssues.filter(i => !beforeKeys.has(issueKey(i))),
      issues: afterIssues,
    };
  }

  listChangesets(packId: string): Array<{ changesetId: string; baseRevision: number; label?: string; opsCount: number; createdAt: string; stale: boolean }> {
    const s = this.getSession(packId);
    return Array.from(s.changesets.values()).map(cs => ({
      changesetId: cs.changesetId,
      baseRevision: cs.baseRevision,
      label: cs.label,
      opsCount: cs.ops.length,
      createdAt: cs.createdAt,
      stale: cs.baseRevision !== s.revision,
    }));
  }

  previewChangeset(packId: string, changesetId: string): ChangesetPreview {
    const session = this.getSession(packId);
    const cs = session.changesets.get(changesetId);
    if (!cs) throw new Error(`Changeset not found: "${changesetId}"`);

    const beforeIssues = validatePackDocument(session.doc);
    const beforeStats = computePackStats(session.doc);
    const sim = this.simulateOps(session.doc, cs.ops);
    const afterIssues = validatePackDocument(sim.nextDoc);
    const afterStats = computePackStats(sim.nextDoc);

    const beforeKeys = new Set(beforeIssues.map(issueKey));
    const afterKeys = new Set(afterIssues.map(issueKey));

    return {
      changesetId,
      packId,
      baseRevision: cs.baseRevision,
      currentRevision: session.revision,
      stale: cs.baseRevision !== session.revision,
      entries: sim.entries,
      errors: sim.errors,
      issuesBeforeCount: beforeIssues.length,
      issuesAfterCount: afterIssues.length,
      fixedIssues: beforeIssues.filter(i => !afterKeys.has(issueKey(i))),
      newIssues: afterIssues.filter(i => !beforeKeys.has(issueKey(i))),
      playtimeBeforeMin: beforeStats.estimatedPlaytimeMinutes,
      playtimeAfterMin: afterStats.estimatedPlaytimeMinutes,
    };
  }

  applyChangeset(
    packId: string,
    changesetId: string,
    options: { opIds?: string[]; expectedRevision?: number } = {}
  ): { revision: number; appliedOpIds: string[]; entries: OpDiffEntry[]; issues: PackIssue[] } {
    const session = this.getSession(packId);
    const cs = session.changesets.get(changesetId);
    if (!cs) throw new Error(`Changeset not found: "${changesetId}"`);
    if (options.expectedRevision !== undefined && session.revision !== options.expectedRevision) {
      throw new Error(`Revision conflict: expected ${options.expectedRevision}, current is ${session.revision}`);
    }

    const selectedOps = options.opIds && options.opIds.length > 0
      ? cs.ops.filter(op => options.opIds!.includes(op.opId))
      : cs.ops;
    if (selectedOps.length === 0) {
      throw new Error('No matching operations selected for apply.');
    }

    const sim = this.simulateOps(session.doc, selectedOps);
    if (sim.errors.length > 0) {
      throw new Error(`Changeset apply aborted (atomic rollback): ${sim.errors.join(' | ')}`);
    }

    const revision = this.commitSnapshot(session, sim.nextDoc, cs.label || `Applied changeset ${changesetId}`);
    session.changesets.delete(changesetId);
    return {
      revision,
      appliedOpIds: selectedOps.map(o => o.opId),
      entries: sim.entries,
      issues: validatePackDocument(sim.nextDoc),
    };
  }

  discardChangeset(packId: string, changesetId: string): boolean {
    return this.getSession(packId).changesets.delete(changesetId);
  }

  listHistory(packId: string): { currentRevision: number; entries: HistoryEntry[] } {
    const s = this.getSession(packId);
    return {
      currentRevision: s.revision,
      entries: s.history.map(h => ({
        revision: h.revision,
        label: h.label,
        timestamp: h.timestamp,
        isCheckpoint: h.isCheckpoint,
        checkpointName: h.checkpointName,
      })),
    };
  }

  checkpoint(packId: string, name: string): { revision: number } {
    const s = this.getSession(packId);
    const rev = this.commitSnapshot(s, clonePackDocument(s.doc), `Checkpoint: ${name}`, true, name);
    return { revision: rev };
  }

  undo(packId: string, steps = 1): { revision: number; issues: PackIssue[] } {
    const s = this.getSession(packId);
    const targetIdx = Math.max(0, s.historyIndex - Math.max(1, steps));
    s.historyIndex = targetIdx;
    const snap = s.history[targetIdx];
    s.doc = clonePackDocument(snap.doc);
    s.revision = snap.revision;
    s.dirty = targetIdx > 0;
    return { revision: s.revision, issues: validatePackDocument(s.doc) };
  }

  redo(packId: string, steps = 1): { revision: number; issues: PackIssue[] } {
    const s = this.getSession(packId);
    const targetIdx = Math.min(s.history.length - 1, s.historyIndex + Math.max(1, steps));
    s.historyIndex = targetIdx;
    const snap = s.history[targetIdx];
    s.doc = clonePackDocument(snap.doc);
    s.revision = snap.revision;
    s.dirty = targetIdx > 0;
    return { revision: s.revision, issues: validatePackDocument(s.doc) };
  }

  rollback(packId: string, targetRevisionOrCheckpoint: number | string): { revision: number; issues: PackIssue[] } {
    const s = this.getSession(packId);
    const snap = typeof targetRevisionOrCheckpoint === 'number'
      ? s.history.find(h => h.revision === targetRevisionOrCheckpoint)
      : [...s.history].reverse().find(h => h.checkpointName === targetRevisionOrCheckpoint);
    if (!snap) {
      throw new Error(`History revision/checkpoint not found: "${targetRevisionOrCheckpoint}"`);
    }
    const rev = this.commitSnapshot(s, clonePackDocument(snap.doc), `Rollback to rev ${snap.revision}`);
    return { revision: rev, issues: validatePackDocument(s.doc) };
  }

  diffRevisions(
    packId: string,
    fromRevision?: number,
    toRevision?: number
  ): { fromRevision: number; toRevision: number; addedQuestions: string[]; removedQuestions: string[]; modifiedQuestions: Array<{ id: string; fields: string[] }>; metaChanged: boolean } {
    const s = this.getSession(packId);
    const toSnap = toRevision !== undefined
      ? s.history.find(h => h.revision === toRevision)
      : s.history[s.historyIndex];
    const fromSnap = fromRevision !== undefined
      ? s.history.find(h => h.revision === fromRevision)
      : s.history[Math.max(0, s.historyIndex - 1)];
    if (!fromSnap || !toSnap) throw new Error('Requested revision not found in history.');

    const flatten = (doc: PackDocument) => {
      const map = new Map<string, { q: PackQuestion; round: string; theme: string }>();
      for (const r of doc.rounds) {
        for (const t of r.themes) {
          for (const q of t.questions) {
            map.set(q.id, { q, round: r.roundName, theme: t.themeName });
          }
        }
      }
      return map;
    };

    const a = flatten(fromSnap.doc);
    const b = flatten(toSnap.doc);
    const addedQuestions: string[] = [];
    const removedQuestions: string[] = [];
    const modifiedQuestions: Array<{ id: string; fields: string[] }> = [];

    for (const [id, entryB] of b.entries()) {
      const entryA = a.get(id);
      if (!entryA) {
        addedQuestions.push(id);
        continue;
      }
      const changed: string[] = [];
      if (entryA.round !== entryB.round) changed.push('round');
      if (entryA.theme !== entryB.theme) changed.push('theme');
      if (entryA.q.score !== entryB.q.score) changed.push('score');
      if (entryA.q.type !== entryB.q.type) changed.push('type');
      if (entryA.q.question !== entryB.q.question) changed.push('question');
      if (entryA.q.answer !== entryB.q.answer) changed.push('answer');
      if (JSON.stringify(entryA.q.choices) !== JSON.stringify(entryB.q.choices)) changed.push('choices');
      if (JSON.stringify(entryA.q.special) !== JSON.stringify(entryB.q.special)) changed.push('special');
      if (JSON.stringify(entryA.q.assets) !== JSON.stringify(entryB.q.assets)) changed.push('assets');
      if (JSON.stringify(entryA.q.factCheck) !== JSON.stringify(entryB.q.factCheck)) changed.push('factCheck');
      if (entryA.q.locked !== entryB.q.locked) changed.push('locked');
      if (changed.length > 0) modifiedQuestions.push({ id, fields: changed });
    }
    for (const id of a.keys()) {
      if (!b.has(id)) removedQuestions.push(id);
    }

    const metaChanged = JSON.stringify({ ...fromSnap.doc.meta, logoRef: undefined }) !== JSON.stringify({ ...toSnap.doc.meta, logoRef: undefined });

    return {
      fromRevision: fromSnap.revision,
      toRevision: toSnap.revision,
      addedQuestions,
      removedQuestions,
      modifiedQuestions,
      metaChanged,
    };
  }
}
