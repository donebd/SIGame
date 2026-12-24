import JSZip from 'jszip';
import { FileService } from '../src/services/FileService';
import { SiqService } from '../src/services/SiqService';
import { migrateLegacyDraft } from '../src/services/CreatorDraftStore';
import { FactVerifier } from '../src/services/ai/FactVerifier';
import { MockGeneratorService } from '../src/services/ai/MockGeneratorService';
import { finalizeReview, validatePack } from '../src/services/ai/PackValidation';
import { createProvider } from '../src/services/ai/providers';
import type { ILlmProvider } from '../src/services/ai/providers/ILlmProvider';
import { ReviewerAgent } from '../src/services/ai/ReviewerAgent';
import { ResultCache } from '../src/services/ai/tools/ResultCache';
import type { GeneratorConfig } from '../src/services/ai/types';

jest.mock('../src/services/ai/providers', () => ({ createProvider: jest.fn() }));

const config: GeneratorConfig = {
  providerText: 'openai', modelName: 'test', apiKey: '', providerImages: 'none',
  providerAudio: 'search', providerVideo: 'search', language: 'ru', prompt: 'Литература',
  roundsCount: 1, themesCount: 1, questionsCount: 2, useResearch: false,
  useFactCheck: false, useReviewer: true,
};
const log = jest.fn();
const generateRaw = jest.fn();
const provider = { generateRaw } as unknown as ILlmProvider;

beforeEach(() => {
  generateRaw.mockReset().mockResolvedValue('{}');
  jest.mocked(createProvider).mockReturnValue(provider);
});

test('empty response after repair attempts cannot pass review', async () => {
  const pack = { packageName: 'Тест', rounds: [{ roundName: 'Раунд', themes: [] }] };
  const report = await new ReviewerAgent().reviewPack(pack, config, config.prompt, log);
  expect(report.approved).toBe(false);
  expect(report.issues).toContainEqual(expect.objectContaining({ layer: 0, severity: 'high', autoFixed: false }));
});

test.each([false, true])('mock follows regular round count and final flag %s', includeFinalRound => {
  const options = { ...config, roundsCount: 3, themesCount: 4, questionsCount: 5, includeFinalRound };
  const pack = new MockGeneratorService().generateMockPack(options, []);
  expect(pack.rounds).toHaveLength(includeFinalRound ? 4 : 3);
  expect(pack.rounds[2].themes[0].questions.map(q => q.score)).toEqual([100, 200, 300, 400, 500]);
  if (includeFinalRound) expect(pack.rounds[3].isFinal).toBe(true);
  expect(validatePack(pack, options)).toEqual([]);
});

test('structural checks still run when model review is off', () => {
  const pack = new MockGeneratorService().generateMockPack(config, []);
  const result = finalizeReview(pack, { ...config, useReviewer: false, includeFinalRound: true });
  expect(result?.approved).toBe(false);
  expect(result?.totalRemaining).toBe(1);
});

test('browser folder round trip preserves final metadata and options', async () => {
  const choices = ['Венера', 'Юпитер', 'Сатурн'];
  const zip = await new SiqService().exportToFolderZip([{
    id: 'q', played: false, round: 'Финал', category: 'Космос', type: 'select', score: 1000,
    question: 'Самая большая планета Солнечной системы?', answer: 'Юпитер', answerOptions: choices,
  }], {}, 'Демо', { Финал: 'final' });
  const archive = await JSZip.loadAsync(zip);
  const files: File[] = [];
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) continue;
    const file = new File([await entry.async('string')], entry.name.split('/').pop()!);
    Object.defineProperty(file, 'webkitRelativePath', { value: 'Демо/' + entry.name });
    files.push(file);
  }
  const browser = new FileService();
  const result = await browser.processFiles(browser.parseFileStructure(files));
  expect(result.roundTypes).toEqual({ Финал: 'final' });
  expect(result.questions).toHaveLength(1);
  expect(result.questions[0]).toMatchObject({ type: 'select', answerOptions: choices, answer: 'Юпитер' });
});

test('legacy JSON attachments require replacement, without losing the question', () => {
  const pack = new MockGeneratorService().generateMockPack(config, []);
  const question = pack.rounds[0].themes[0].questions[0];
  question.localFile = new File(['test'], 'test.png');
  const migrated = migrateLegacyDraft(JSON.stringify(pack));
  const restored = migrated.rounds[0].themes[0].questions[0];
  expect(restored.localFile).toBeUndefined();
  expect(restored.question).toBe(question.question);
  expect(restored.missingAttachment).toBe(true);
  expect(validatePack(migrated)).toHaveLength(1);
});

const verify = (facts = '') => new FactVerifier(new ResultCache()).verify(
  'Кто написал роман «Война и мир»?', 'Лев Толстой', 'ru', provider, config, log, facts,
);

test('no source or a failed judge leaves the answer unverified', async () => {
  expect((await verify()).correct).toBeNull();
  expect(generateRaw).not.toHaveBeenCalled();
  generateRaw.mockRejectedValueOnce(new Error('offline'));
  expect((await verify('Лев Толстой родился в Ясной Поляне.')).correct).toBeNull();
});

test('a name match or a fabricated quote is insufficient', async () => {
  const unrelated = 'Лев Толстой родился в Ясной Поляне.';
  generateRaw.mockResolvedValueOnce('{"correct":true}');
  expect((await verify(unrelated)).correct).toBeNull();
  generateRaw.mockResolvedValueOnce('{"correct":true,"quote":"Лев Толстой написал роман"}');
  expect((await verify(unrelated)).correct).toBeNull();
});

test.each([true, false])('a cited verdict preserves its evidence (%s)', async correct => {
  const quote = correct ? 'Лев Толстой написал роман «Война и мир».' : 'Лев Толстой не писал роман «Война и мир».';
  generateRaw.mockResolvedValueOnce(JSON.stringify({ correct, quote }));
  expect(await verify(quote)).toMatchObject({ correct, evidence: quote });
});
