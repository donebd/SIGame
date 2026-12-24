import { WebSearchTool } from '../src/services/ai/tools/WebSearchTool';
import { UrlReaderTool } from '../src/services/ai/tools/UrlReaderTool';
import { PerplexityTool } from '../src/services/ai/tools/PerplexityTool';
import { MediaWikiTool } from '../src/services/ai/tools/MediaWikiTool';
import { ITunesAudioTool } from '../src/services/ai/tools/ITunesAudioTool';
import { ResultCache } from '../src/services/ai/tools/ResultCache';

describe('WebSearchTool & UrlReaderTool updated multi-tier behavior', () => {
  afterEach(() => {
    delete (global as any).fetch;
  });

  it('WebSearchTool uses local devServer proxy (/api/tools/web-search) first and formats snippets cleanly', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        source: 'duckduckgo',
        results: [
          {
            title: 'Серега Пират — биография и треки',
            url: 'https://example.com/serega-pirat',
            snippet: 'Стример по Dota 2 и музыкант, автор треков «Почему ты еще не фанат?» и «Мой байк».',
          },
        ],
      }),
    } as Response);
    (global as any).fetch = fetchMock;

    const tool = new WebSearchTool('', new ResultCache());
    const res = await tool.execute({ query: 'Серега Пират биография', count: 5 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/tools/web-search?');
    expect(res).toContain('Web search results for "Серега Пират биография" (via duckduckgo)');
    expect(res).toContain('Серега Пират — биография и треки');
    expect(res).toContain('Почему ты еще не фанат?');
  });

  it('UrlReaderTool uses local devServer proxy (/api/tools/read-url) for non-Wikipedia URLs without calling unauthenticated r.jina.ai', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        source: 'mediawiki',
        content: '=== Серёга Пират ===\nПопулярный русскоязычный стример и музыкант.',
      }),
    } as Response);
    (global as any).fetch = fetchMock;

    const reader = new UrlReaderTool(new ResultCache());
    const res = await reader.execute({ url: 'https://cyclowiki.org/wiki/Серёга_Пират' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/tools/read-url?');
    expect(res).toContain('Популярный русскоязычный стример и музыкант.');
  });

  it('WebSearchTool strips excessive quotes from LLM search queries to prevent DuckDuckGo/Bing garbage fallback', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        source: 'duckduckgo',
        results: [
          {
            title: 'Все песни Сереги Пирата',
            url: 'https://example.com/songs',
            snippet: 'Список треков: Мой байк, Почему ты еще не фанат, Гимн Дауби.',
          },
        ],
      }),
    } as Response);
    (global as any).fetch = fetchMock;

    const tool = new WebSearchTool('', new ResultCache());
    const res = await tool.execute({ query: '"Серега Пират" "Твич" "песни" цитаты мемы' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = decodeURIComponent(String(fetchMock.mock.calls[0][0]));
    expect(calledUrl).not.toContain('"');
    expect(res).toContain('Мой байк');
  });

  it('PerplexityTool works automatically via OpenRouter key (perplexity/sonar) and formats citations', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: 'Серёга Пират (Сергей Маляр) — популярный стример и музыкант.',
            },
          },
        ],
        citations: ['https://cyclowiki.org/wiki/Серёга_Пират', 'https://genius.com/artists/Serega-pirat'],
      }),
    } as Response);
    (global as any).fetch = fetchMock;

    const tool = new PerplexityTool(
      { providerText: 'openrouter', apiKey: 'sk-or-v1-testkey123' },
      new ResultCache()
    );
    expect(tool.isAvailable()).toBe(true);
    expect(PerplexityTool.isAvailable({ providerText: 'openrouter', apiKey: 'sk-or-v1-testkey123' })).toBe(true);

    const res = await tool.execute({ query: 'Кто такой Серёга Пират?' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(res).toContain('Серёга Пират (Сергей Маляр)');
    expect(res).toContain('=== VERIFIED SOURCES / CITATIONS ===');
    expect(res).toContain('https://genius.com/artists/Serega-pirat');
  });

  it('MediaWikiTool searches Fandom/MediaWiki via devServer proxy', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        domain: 'dota2.fandom.com',
        content: '=== Pudge (dota2.fandom.com) ===\nSource: https://dota2.fandom.com/wiki/Pudge\nPudge, the Butcher, is a melee strength hero in Dota 2.',
      }),
    } as Response);
    (global as any).fetch = fetchMock;

    const tool = new MediaWikiTool(new ResultCache());
    const res = await tool.execute({ query: 'Pudge', wikiDomain: 'dota2.fandom.com' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/tools/mediawiki-search?');
    expect(res).toContain('Pudge, the Butcher');
    expect(res).toContain('https://dota2.fandom.com/wiki/Pudge');
  });

  it('ITunesAudioTool searches 30s audio previews and deduplicates usedMediaUrls', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          {
            trackName: 'Мой байк',
            artistName: 'Серега Пират',
            collectionName: 'Single',
            releaseDate: '2022-05-01T00:00:00Z',
            previewUrl: 'https://audio-ssl.itunes.apple.com/track1.m4a',
          },
          {
            trackName: 'Почему ты еще не фанат',
            artistName: 'Серега Пират',
            collectionName: 'Single',
            releaseDate: '2021-10-01T00:00:00Z',
            previewUrl: 'https://audio-ssl.itunes.apple.com/track2.m4a',
          },
        ],
      }),
    } as Response);
    (global as any).fetch = fetchMock;

    const usedUrls = new Set<string>(['https://audio-ssl.itunes.apple.com/track1.m4a']);
    const tool = new ITunesAudioTool(usedUrls);
    const res = await tool.execute({ query: 'Серега Пират' });

    // track1 was already in usedUrls, so track2 should be returned and added to usedUrls!
    expect(res).toContain('Почему ты еще не фанат');
    expect(res).not.toContain('track1.m4a');
    expect(usedUrls.has('https://audio-ssl.itunes.apple.com/track2.m4a')).toBe(true);
  });
});
