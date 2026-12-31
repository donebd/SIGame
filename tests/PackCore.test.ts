import JSZip from 'jszip';
import {
  buildSiqBytes,
  computePackStats,
  createPresetPack,
  exportPackToFolderEntries,
  importPackFromFolderEntries,
  PackEditorEngine,
  parseSiqBytes,
  sha256Bytes,
  validatePackDocument,
} from '@sigame/pack-core';

import { encodeUtf8 } from '../packages/pack-core/src/utf8';

const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const RICH_SIQ_XML = `<?xml version="1.0" encoding="utf-8"?>
<package name="Rich Pack" version="5" id="pkg-rich-1" date="24.12.2026" difficulty="7" language="ru-RU" xmlns="http://vladimirkhil.com/ygpackage3.0.xsd">
  <info>
    <authors>
      <author>Alice</author>
      <author>Bob</author>
    </authors>
    <comments>Pack comment</comments>
  </info>
  <tags>
    <tag>trivia</tag>
    <tag>cinema</tag>
  </tags>
  <rounds>
    <round name="Round 1">
      <themes>
        <theme name="Specials">
          <questions>
            <question price="100">
              <info>
                <sources><source>https://example.com/src1</source></sources>
                <comments>Host note</comments>
              </info>
              <type name="bagcat">
                <param name="theme">Secret Cat Theme</param>
                <param name="cost">500</param>
              </type>
              <params>
                <param name="question" type="content">
                  <item type="text">Cat question text</item>
                  <item type="image">@cat.png</item>
                </param>
              </params>
              <right>
                <answer>Primary Answer</answer>
                <answer>Alternate One</answer>
                <answer>Alternate Two</answer>
              </right>
            </question>
            <question price="200">
              <type name="secret">
                <param name="selectionMode">exceptCurrent</param>
              </type>
              <params>
                <param name="question" type="content">
                  <item type="text">Pass to another player?</item>
                </param>
                <param name="answerType" type="string">select</param>
                <param name="answerOptions" type="group">
                  <param name="a" type="string">Alpha</param>
                  <param name="b" type="string">Beta</param>
                </param>
              </params>
              <right>
                <answer>b</answer>
              </right>
            </question>
          </questions>
        </theme>
      </themes>
    </round>
    <round name="Final" type="final">
      <themes>
        <theme name="Finale">
          <questions>
            <question price="1000">
              <params>
                <param name="question" type="content">
                  <item type="text">Final Q</item>
                </param>
              </params>
              <right><answer>Final A</answer></right>
            </question>
          </questions>
        </theme>
      </themes>
    </round>
  </rounds>
</package>`;

describe('@sigame/pack-core lossless codecs', () => {
  test('preserves separate mashup clips and answer audio when saving SIQ', async () => {
    const engine = new PackEditorEngine();
    const pack = createPresetPack({ preset: 'warmup_demo', language: 'ru' });
    const question = pack.rounds[0].themes[0].questions[0];
    question.type = 'mashup';
    const { packId } = engine.openSession(pack);
    const clip = new Uint8Array([0x49, 0x44, 0x33, 0x01]);
    const full = new Uint8Array([...clip, 0x02]);
    engine.attachAsset(packId, question.id, 'audio', { kind: 'blob', bytes: clip, originalName: 'clip.mp3' });
    engine.attachAsset(packId, question.id, 'answerAudio', { kind: 'blob', bytes: full, originalName: 'full.mp3' });

    const { doc } = await parseSiqBytes(await buildSiqBytes(engine.getDocument(packId)));
    const saved = doc.rounds[0].themes[0].questions[0];
    expect(saved.type).toBe('mashup');
    expect(saved.answer).toBe(question.answer);
    expect(saved.assets.audio).toMatchObject({ kind: 'blob', hash: sha256Bytes(clip) });
    expect(saved.assets.answerAudio).toMatchObject({ kind: 'blob', hash: sha256Bytes(full) });
  });

  test('produces deterministic stable IDs across re-parses', async () => {
    const zip = new JSZip();
    zip.file('content.xml', RICH_SIQ_XML);
    zip.file('Images/cat.png', PNG_1X1);
    const siqBytes = await zip.generateAsync({ type: 'uint8array' });

    const first = await parseSiqBytes(siqBytes);
    const second = await parseSiqBytes(siqBytes);

    expect(first.doc.rounds.map(r => r.id)).toEqual(second.doc.rounds.map(r => r.id));
    expect(first.doc.rounds[0].themes[0].questions.map(q => q.id)).toEqual(
      second.doc.rounds[0].themes[0].questions.map(q => q.id)
    );
  });

  test('losslessly round-trips SIQ -> folder entries -> SIQ', async () => {
    const zip = new JSZip();
    zip.file('content.xml', RICH_SIQ_XML);
    zip.file('Images/cat.png', PNG_1X1);
    const initialBytes = await zip.generateAsync({ type: 'uint8array' });

    const parsed = await parseSiqBytes(initialBytes);
    expect(parsed.doc.meta.authors).toEqual(['Alice', 'Bob']);
    expect(parsed.doc.meta.tags).toEqual(['trivia', 'cinema']);
    expect(parsed.doc.meta.difficulty).toBe(7);

    const q1 = parsed.doc.rounds[0].themes[0].questions[0];
    expect(q1.alternateAnswers).toEqual(['Alternate One', 'Alternate Two']);
    expect(q1.sources).toEqual(['https://example.com/src1']);
    expect(q1.comments).toBe('Host note');
    expect(q1.special).toMatchObject({ type: 'cat', theme: 'Secret Cat Theme', cost: '500' });

    // Attach factCheck and locked flags to verify folder meta.json preserves them
    q1.locked = true;
    q1.factCheck = {
      status: 'confirmed',
      evidenceQuote: 'Verified in source',
      sourceUrl: 'https://example.com/src1',
    };

    const q2 = parsed.doc.rounds[0].themes[0].questions[1];
    expect(q2.type).toBe('select');
    expect(q2.special).toMatchObject({ type: 'secret', selectionMode: 'exceptCurrent' });
    expect(q2.answer).toBe('b: Beta');

    const folder = exportPackToFolderEntries(parsed.doc);
    expect(folder.entries.has('pack.meta.json')).toBe(true);
    expect(folder.entries.has('1. Round 1/round.meta.json')).toBe(true);
    expect(folder.entries.has('1. Round 1/Specials - 100/meta.json')).toBe(true);

    // Human edits question.txt — must override meta.json on import
    folder.entries.set('1. Round 1/Specials - 100/question.txt', encodeUtf8('Edited cat question'));

    const restored = await importPackFromFolderEntries(folder.entries);
    expect(restored.warnings).toEqual([]);
    expect(restored.doc.meta.authors).toEqual(['Alice', 'Bob']);
    expect(restored.doc.meta.tags).toEqual(['trivia', 'cinema']);
    expect(restored.doc.meta.difficulty).toBe(7);

    const rq1 = restored.doc.rounds[0].themes[0].questions[0];
    expect(rq1.id).toBe(q1.id);
    expect(rq1.question).toBe('Edited cat question');
    expect(rq1.alternateAnswers).toEqual(['Alternate One', 'Alternate Two']);
    expect(rq1.sources).toEqual(['https://example.com/src1']);
    expect(rq1.locked).toBe(true);
    expect(rq1.factCheck?.status).toBe('confirmed');
    expect(rq1.special).toMatchObject({ type: 'cat', theme: 'Secret Cat Theme', cost: '500' });

    const rebuiltBytes = await buildSiqBytes(restored.doc);
    const reparsed = await parseSiqBytes(rebuiltBytes);
    const fq1 = reparsed.doc.rounds[0].themes[0].questions[0];
    expect(reparsed.doc.meta.difficulty).toBe(7);
    expect(reparsed.doc.meta.authors).toEqual(['Alice', 'Bob']);
    expect(fq1.alternateAnswers).toEqual(['Alternate One', 'Alternate Two']);
    expect(fq1.sources).toEqual(['https://example.com/src1']);
    expect(fq1.special).toMatchObject({ type: 'cat', theme: 'Secret Cat Theme', cost: '500' });
    expect(reparsed.doc.rounds[1].isFinal).toBe(true);
  });

  test('buildSiqBytes never performs hidden fetch calls for external URLs', async () => {
    const fetchSpy = jest.fn();
    const originalFetch = global.fetch;
    global.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const doc = createPresetPack({ preset: 'blank', packageName: 'URL Pack', language: 'en' });
      doc.rounds.push({
        id: 'r_1',
        roundName: 'R1',
        isFinal: false,
        themes: [{
          id: 't_1',
          themeName: 'Img',
          questions: [{
            id: 'q_1',
            score: 100,
            type: 'image',
            question: 'Who is this?',
            answer: 'Test',
            assets: { questionImage: { kind: 'url', url: 'https://example.com/img.png' } },
          }],
        }],
      });
      const bytes = await buildSiqBytes(doc);
      expect(fetchSpy).not.toHaveBeenCalled();
      const parsed = await parseSiqBytes(bytes);
      expect(parsed.doc.rounds[0].themes[0].questions[0].assets.questionImage).toEqual({
        kind: 'url',
        url: 'https://example.com/img.png',
      });
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('@sigame/pack-core validator & editor engine', () => {
  test('validator is non-mutating and catches cross-round dupes, SHA-256 dupes, magic mismatch, spoilers', () => {
    const htmlBytes = encodeUtf8('<!DOCTYPE html><html>404</html>');
    const htmlHash = sha256Bytes(htmlBytes);
    const pngHash = sha256Bytes(PNG_1X1);

    const choices = ['Alpha', 'Beta'];
    const doc = createPresetPack({ preset: 'blank', packageName: 'Broken Pack', language: 'en' });
    doc.assets[htmlHash] = {
      hash: htmlHash,
      bytes: htmlBytes,
      mimeType: 'image/jpeg',
      extension: 'jpg',
      originalName: 'fake.jpg',
      sizeBytes: htmlBytes.length,
    };
    doc.assets[pngHash] = {
      hash: pngHash,
      bytes: PNG_1X1,
      mimeType: 'image/png',
      extension: 'png',
      originalName: 'eiffel_tower.png',
      sizeBytes: PNG_1X1.length,
    };
    doc.rounds = [
      {
        id: 'r_final_wrong',
        roundName: 'Final Early',
        isFinal: true,
        themes: [{
          id: 't_1',
          themeName: 'T1',
          questions: [{
            id: 'q_1',
            score: -100,
            type: 'select',
            question: 'Pick Eiffel Tower',
            answer: 'Eiffel Tower',
            choices,
            assets: { questionImage: { kind: 'blob', hash: pngHash, originalName: 'eiffel_tower.png' } },
          }],
        }],
      },
      {
        id: 'r_2',
        roundName: 'R2',
        isFinal: false,
        themes: [{
          id: 't_2',
          themeName: 'T2',
          questions: [{
            id: 'q_2',
            score: 100,
            type: 'image',
            question: 'Same image',
            answer: 'Eiffel Tower',
            assets: { questionImage: { kind: 'blob', hash: pngHash } },
          }, {
            id: 'q_3',
            score: 200,
            type: 'image',
            question: 'Fake jpg',
            answer: 'Other',
            assets: { questionImage: { kind: 'blob', hash: htmlHash, originalName: 'fake.jpg' } },
          }],
        }],
      },
    ];

    const issues = validatePackDocument(doc);
    const codes = new Set(issues.map(i => i.code));

    expect(codes.has('FINAL_ROUND_NOT_LAST')).toBe(true);
    expect(codes.has('INVALID_SCORE')).toBe(true);
    expect(codes.has('SELECT_ANSWER_NOT_IN_CHOICES')).toBe(true);
    expect(codes.has('DUPLICATE_ANSWER_CROSS_ROUND')).toBe(true);
    expect(codes.has('DUPLICATE_MEDIA_HASH')).toBe(true);
    expect(codes.has('MEDIA_MAGIC_MISMATCH')).toBe(true);
    expect(codes.has('SPOILER_IN_MEDIA_NAME')).toBe(true);
    // Must NEVER mutate input
    expect(choices).toEqual(['Alpha', 'Beta']);
  });

  test('editor enforces locks, supports stage/preview/partial apply, undo/redo, copy_from, fact_check', () => {
    const engine = new PackEditorEngine();
    const demo = createPresetPack({ preset: 'warmup_demo', language: 'ru' });
    const { packId } = engine.openSession(demo);
    const musicRoundId = demo.rounds[0].id;
    const firstQId = demo.rounds[0].themes[0].questions[0].id;

    // Lock first round
    const lockRes = engine.edit(packId, [
      { kind: 'lock', targetType: 'round', targetIds: [musicRoundId], locked: true, reason: 'Do not touch' },
    ]);
    expect(lockRes.revision).toBe(2);

    // Attempt to edit locked question must throw atomically
    expect(() =>
      engine.edit(packId, [
        { kind: 'question', action: 'update', questionId: firstQId, patch: { answer: 'Hacked' } },
      ])
    ).toThrow(/locked/i);

    // Stage adding a final theme with inline question + a fact_check without quote (should show error in preview)
    const staged = engine.edit(packId, [
      {
        opId: 'add_t',
        kind: 'theme',
        action: 'add',
        roundId: demo.rounds[1].id,
        theme: {
          themeName: 'Новая тема',
          questions: [{ score: 1000, question: 'Столица Японии?', answer: 'Токио' }],
        },
      },
      {
        opId: 'bad_fc',
        kind: 'fact_check',
        questionId: firstQId,
        status: 'confirmed',
      },
    ], { mode: 'stage' });

    expect(staged.changesetId).toBeDefined();
    const preview = engine.previewChangeset(packId, staged.changesetId!);
    expect(preview.entries).toHaveLength(1);
    expect(preview.errors).toHaveLength(1);

    // Partial apply: accept only 'add_t'
    const applied = engine.applyChangeset(packId, staged.changesetId!, { opIds: ['add_t'] });
    expect(applied.appliedOpIds).toEqual(['add_t']);
    expect(engine.getDocument(packId).rounds[1].themes).toHaveLength(4);

    // Undo restores previous state
    engine.undo(packId);
    expect(engine.getDocument(packId).rounds[1].themes).toHaveLength(3);

    // Redo re-applies
    engine.redo(packId);
    expect(engine.getDocument(packId).rounds[1].themes).toHaveLength(4);

    // copy_from into a second pack copies question + referenced binary asset
    engine.attachAsset(packId, firstQId, 'questionImage', {
      kind: 'blob',
      bytes: PNG_1X1,
      originalName: 'mars.png',
    }, { overrideLock: true });

    const { packId: destId } = engine.openSession(createPresetPack({ preset: 'blank', packageName: 'Short Mix', language: 'ru' }));
    engine.edit(destId, [{ kind: 'copy_from', sourcePackId: packId, targetIds: [firstQId] }]);
    const destDoc = engine.getDocument(destId);
    expect(computePackStats(destDoc).questionsCount).toBe(1);
    expect(Object.keys(destDoc.assets)).toHaveLength(1);
  });

  test('handles SIQ v4 markers, auction type, image+audio ordering, wrong hints, and Label:Label select choices', async () => {
    const V4_XML = `<?xml version="1.0" encoding="utf-8"?>
<package name="V4 Quirks" version="4" id="v4-1" date="01.01.2026" difficulty="5" xmlns="http://vladimirkhil.com/ygpackage3.0.xsd">
  <rounds>
    <round name="R1">
      <themes>
        <theme name="T1">
          <questions>
            <question price="100">
              <type name="auction"/>
              <scenario>
                <atom type="voice">@q.opus</atom>
                <atom type="marker"/>
                <atom type="voice">@a.opus</atom>
              </scenario>
              <right><answer>Song</answer></right>
              <wrong><answer>Hint note</answer></wrong>
            </question>
            <question price="200">
              <params>
                <param name="question" type="content">
                  <item type="image">@pic.avif</item>
                  <item type="voice">@q.opus</item>
                </param>
              </params>
              <right><answer>ImgAndAudio</answer></right>
            </question>
            <question price="300">
              <params>
                <param name="question" type="content"><item type="text">Pick one</item></param>
                <param name="answerType" type="string">select</param>
                <param name="answerOptions" type="group">
                  <param name="Сварщик" type="string">Сварщик</param>
                  <param name="c" type="string">Trailing </param>
                </param>
              </params>
              <right><answer>Сварщик</answer></right>
            </question>
          </questions>
        </theme>
      </themes>
    </round>
  </rounds>
</package>`;
    const oggBytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);
    const avifBytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
      0x00, 0x00, 0x00, 0x00, 0x6d, 0x69, 0x66, 0x31, 0x61, 0x76, 0x69, 0x66,
    ]);
    const zip = new JSZip();
    zip.file('content.xml', V4_XML);
    zip.file('Audio/q.opus', oggBytes);
    zip.file('Audio/a.opus', new Uint8Array([...oggBytes, 0x01]));
    zip.file('Images/pic.avif', avifBytes);

    const parsed = await parseSiqBytes(await zip.generateAsync({ type: 'uint8array' }));
    const [q1, q2, q3] = parsed.doc.rounds[0].themes[0].questions;

    // 1. marker splits question & answer media (no orphan!)
    expect(q1.special?.type).toBe('auction');
    expect(q1.assets.audio?.originalName).toBe('q.opus');
    expect(q1.assets.answerAudio?.originalName).toBe('a.opus');
    expect(q1.extraChildrenXml?.[0]).toContain('Hint note');

    // 2. image+audio keeps type='image' across round-trip, and .opus/.avif have zero false-positive warnings
    expect(q2.type).toBe('image');
    const issues = validatePackDocument(parsed.doc, { categories: ['media'] });
    expect(issues.filter(i => i.code === 'MEDIA_MAGIC_MISMATCH' || i.code === 'ORPHAN_ASSET')).toEqual([]);

    // 3. legacy "Label: Label" and trailing spaces don't double-prefix on round-trip
    expect(q3.choices).toEqual(['Сварщик', 'c: Trailing']);

    const rebuilt = await buildSiqBytes(parsed.doc);
    const reparsed = await parseSiqBytes(rebuilt);
    const [rq1, rq2, rq3] = reparsed.doc.rounds[0].themes[0].questions;
    expect(rq1.special?.type).toBe('auction');
    expect(rq1.assets.answerAudio).toBeDefined();
    expect(rq1.extraChildrenXml?.[0]).toContain('Hint note');
    expect(rq2.type).toBe('image');
    // Plain labels canonicalize once to "1: ..." (never "1: Сварщик: Сварщик") and stay stable thereafter.
    expect(rq3.choices).toEqual(['1: Сварщик', 'c: Trailing']);
    const reparsed2 = await parseSiqBytes(await buildSiqBytes(reparsed.doc));
    expect(reparsed2.doc.rounds[0].themes[0].questions[2].choices).toEqual(['1: Сварщик', 'c: Trailing']);
  });
});
