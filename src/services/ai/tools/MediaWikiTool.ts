import type { ITool, ToolDeclaration } from './types';
import type { ResultCache } from './ResultCache';

const EXTRACT_CHAR_LIMIT = 3500;
const ARTICLE_LIMIT = 3;

/**
 * MediaWikiTool — searches specialized Fandom wikis, Cyclowiki, Lurkmore, and other
 * MediaWiki-powered encyclopedias without requiring any API keys.
 *
 * Ideal for gaming, anime, movies, TV series, internet culture, and Russian memes/streamers
 * that are poorly covered on standard Wikipedia.
 */
export class MediaWikiTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'fandom_search',
    description:
      'Search niche encyclopedias and Fandom wikis (e.g. harrypotter.fandom.com, dota2.fandom.com, genshin-impact.fandom.com, cyclowiki.org, neolurk.org) for deep lore, character bios, items, spells, or internet culture facts. Requires no API key.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'What to search for inside the wiki (e.g. "Pudge", "Северус Снегг", "Серега Пират")',
        },
        wikiDomain: {
          type: 'string',
          description:
            'Target MediaWiki domain without https:// (e.g. "dota2.fandom.com", "harrypotter.fandom.com/ru", "cyclowiki.org", "neolurk.org"). If omitted, searches cyclowiki.org and relevant fandom wikis.',
        },
      },
      required: ['query'],
    },
  };

  constructor(private readonly cache: ResultCache) {}

  async execute(args: Record<string, unknown>): Promise<string> {
    const query = String(args.query || '').trim();
    if (!query) return 'Error: query is required';

    const rawDomain = String(args.wikiDomain || args.domain || '').trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');

    const domainsToTry = rawDomain
      ? [rawDomain]
      : ['cyclowiki.org', 'neolurk.org'];

    const cacheKey = `mediawiki:${domainsToTry.join(',')}:${query}`;

    return this.cache.wrap(cacheKey, async () => {
      const allExtracts: string[] = [];

      for (const domain of domainsToTry) {
        const result = await this.searchSingleDomain(domain, query);
        if (result) {
          allExtracts.push(result);
        }
      }

      if (allExtracts.length === 0) {
        return `No MediaWiki/Fandom articles found for "${query}" on [${domainsToTry.join(', ')}]. Try web_search or specify another fandom domain (e.g. "<topic>.fandom.com").`;
      }

      return allExtracts.join('\n\n');
    });
  }

  private async searchSingleDomain(domain: string, query: string): Promise<string | null> {
    // Tier 1: Local devServer proxy (/api/tools/mediawiki-search) — avoids CORS on any wiki
    try {
      const params = new URLSearchParams({ domain, q: query, limit: String(ARTICLE_LIMIT) });
      const proxyRes = await fetch(`/api/tools/mediawiki-search?${params}`, {
        signal: AbortSignal.timeout(8_000),
      });
      if (proxyRes.ok) {
        const data = await proxyRes.json();
        if (data?.content) {
          return String(data.content);
        }
      }
    } catch {
      // DevServer unavailable — fall back to direct MediaWiki CORS call
    }

    // Tier 2: Direct browser fetch with origin=* (supported by Fandom and many MediaWiki sites)
    const apiCandidates = [
      `https://${domain}/api.php`,
      `https://${domain}/w/api.php`,
    ];

    for (const apiBase of apiCandidates) {
      try {
        const searchParams = new URLSearchParams({
          action: 'query',
          list: 'search',
          srsearch: query,
          srlimit: String(ARTICLE_LIMIT),
          format: 'json',
          origin: '*',
        });

        const searchRes = await fetch(`${apiBase}?${searchParams}`, {
          signal: AbortSignal.timeout(6_000),
        });
        if (!searchRes.ok) continue;

        const searchData = await searchRes.json();
        const titles: string[] = (searchData?.query?.search || []).map((r: any) => r.title).filter(Boolean);
        if (titles.length === 0) continue;

        const extracts: string[] = [];
        for (const title of titles.slice(0, ARTICLE_LIMIT)) {
          const extractParams = new URLSearchParams({
            action: 'query',
            titles: title,
            prop: 'extracts',
            explaintext: 'true',
            exsectionformat: 'plain',
            format: 'json',
            origin: '*',
            redirects: '1',
          });
          const extRes = await fetch(`${apiBase}?${extractParams}`, {
            signal: AbortSignal.timeout(6_000),
          });
          if (!extRes.ok) continue;
          const extData = await extRes.json();
          const pages = extData?.query?.pages || {};
          const page = Object.values(pages)[0] as any;
          if (page?.extract && page.extract.length > 50) {
            const text = String(page.extract).substring(0, EXTRACT_CHAR_LIMIT).trim();
            const articleUrl = `https://${domain}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
            extracts.push(`=== ${page.title || title} (${domain}) ===\nSource: ${articleUrl}\n${text}`);
          }
        }

        if (extracts.length > 0) {
          return extracts.join('\n\n');
        }
      } catch {
        // Try next candidate
      }
    }

    return null;
  }
}
