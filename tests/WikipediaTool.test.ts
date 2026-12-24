import { WikipediaTool } from '../src/services/ai/tools/WikipediaTool';
import { ResultCache } from '../src/services/ai/tools/ResultCache';

function jsonResponse(body: unknown): Response {
  return { ok: true, json: async () => body, text: async () => '' } as Response;
}

describe('WikipediaTool relevance gate', () => {
  afterEach(() => delete (global as any).fetch);

  it('rejects unrelated fuzzy search results instead of returning them as evidence', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse(['Серега Пират', ['Мазеллов, Илья', 'Lida'], []]))
      .mockResolvedValueOnce(jsonResponse({ query: { search: [{ title: 'Мазеллов, Илья' }, { title: 'Lida' }] } }));
    (global as any).fetch = fetchMock;

    const result = await new WikipediaTool(new ResultCache()).execute({ query: 'Серега Пират', language: 'ru' });

    expect(result).toContain('No Wikipedia articles found');
    expect(result).not.toContain('Мазеллов');
    expect(result).not.toContain('Lida');
  });

  it('accepts a title matching the identity tokens after normalizing ё/е', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse(['Серега Пират', ['Серёга Пират'], []]))
      .mockResolvedValueOnce(jsonResponse({ query: { pages: { '1': { extract: 'Verified extract' } } } }));
    (global as any).fetch = fetchMock;

    const result = await new WikipediaTool(new ResultCache()).execute({ query: 'Серега Пират', language: 'ru' });

    expect(result).toContain('Серёга Пират');
    expect(result).toContain('Verified extract');
  });
});