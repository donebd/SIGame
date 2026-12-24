import type { ITool, ToolDeclaration } from './types';
import type { ResultCache } from './ResultCache';

const WIKI_CHAR_LIMIT = 3000;
const WIKI_ARTICLE_LIMIT = 3;
const GENERIC_QUERY_WORDS = new Set(['biography', 'биография', 'биографию', 'facts', 'факты', 'мемы', 'стримы', 'streamer', 'стример', 'name', 'имя']);

function normalizeSearchText(value: string): string {
  return value.toLocaleLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function isRelevantTitle(query: string, title: string): boolean {
  const queryTokens = normalizeSearchText(query).split(/\s+/).filter(token => token.length >= 3 && !GENERIC_QUERY_WORDS.has(token));
  if (queryTokens.length === 0) return true;
  const normalizedTitle = normalizeSearchText(title);
  const matched = queryTokens.filter(token => normalizedTitle.includes(token)).length;
  return matched === queryTokens.length || (queryTokens.length >= 3 && matched >= queryTokens.length - 1);
}

/**
 * WikipediaTool — searches Wikipedia and returns article text.
 *
 * Extracted from ResearchAgent.fetchWikipediaFacts() + fetchWikipediaForQuery().
 * Uses ResultCache to avoid re-fetching the same articles.
 */
export class WikipediaTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'wikipedia_search',
    description: 'Search Wikipedia for factual information about a topic. Returns article text from up to 3 matching articles. Always use this tool first when researching a topic — Wikipedia provides the most reliable facts.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to search for (e.g. "Albert Einstein", "World War II")' },
        language: { type: 'string', enum: ['en', 'ru'], description: 'Wikipedia language edition. Use "ru" for Russian topics, "en" for English/international topics.' },
      },
      required: ['query'],
    },
  };

  constructor(private readonly cache: ResultCache) {}

  async execute(args: Record<string, unknown>): Promise<string> {
    const query = String(args.query || '').trim();
    if (!query) return 'Error: query is required';

    const lang = String(args.language || 'en');
    const cacheKey = `wiki:${lang}:${query}`;

    return this.cache.wrap(cacheKey, async () => {
      const base = `https://${lang}.wikipedia.org/w/api.php`;

      // Step 1: Search for matching titles
      const searchParams = new URLSearchParams({
        action: 'opensearch', search: query, limit: String(WIKI_ARTICLE_LIMIT + 2),
        format: 'json', origin: '*',
      });
      const searchRes = await fetch(`${base}?${searchParams}`);
      const searchData = await searchRes.json();
      let titles: string[] = (searchData[1] || []).filter((title: string) => isRelevantTitle(query, title));

      // Fallback: full-text search if no direct matches
      if (titles.length === 0) {
        const ftParams = new URLSearchParams({
          action: 'query', list: 'search', srsearch: query,
          srlimit: String(WIKI_ARTICLE_LIMIT), format: 'json', origin: '*',
        });
        try {
          const ftRes = await fetch(`${base}?${ftParams}`);
          const ftData = await ftRes.json();
          titles = (ftData.query?.search || []).map((r: any) => r.title).filter((title: string) => isRelevantTitle(query, title));
        } catch { /* ignore */ }
      }

      if (titles.length === 0) {
        return `No Wikipedia articles found for "${query}" in ${lang}.wikipedia.org`;
      }

      // Step 2: Fetch article extracts
      const extracts: string[] = [];
      for (const title of titles.slice(0, WIKI_ARTICLE_LIMIT)) {
        const extractParams = new URLSearchParams({
          action: 'query', titles: title,
          prop: 'extracts', explaintext: 'true', exsectionformat: 'plain',
          format: 'json', origin: '*', exlimit: '1',
        });
        const extractRes = await fetch(`${base}?${extractParams}`);
        const extractData = await extractRes.json();
        const pages = extractData.query?.pages || {};
        const page = Object.values(pages)[0] as any;
        if (page?.extract) {
          const text = page.extract.substring(0, WIKI_CHAR_LIMIT).trim();
          const wikiUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
          extracts.push(`=== ${title} ===\nSource: ${wikiUrl}\n${text}`);
        }
      }

      if (extracts.length === 0) {
        return `Found titles but no article text for "${query}" on ${lang}.wikipedia.org`;
      }

      return extracts.join('\n\n');
    });
  }
}
