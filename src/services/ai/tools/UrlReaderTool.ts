import type { ITool, ToolDeclaration } from './types';
import type { ResultCache } from './ResultCache';

/**
 * UrlReaderTool — reads web pages and returns their content as clean text.
 *
 * Priority order:
 *  1. Direct Wikipedia API (`*.wikipedia.org`) — fast, CORS-friendly (`origin=*`)
 *  2. Local DevServer Tool Proxy (`/api/tools/read-url`) — supports MediaWiki sites
 *     (Fandom, Cyclowiki, Lurkmore), direct HTML fetch + clean text extraction,
 *     Jina Reader (if key set), and Wayback Machine snapshot fallback.
 *  3. Jina Reader (`r.jina.ai`) — only when `jinaApiKey` is provided (since anonymous requests now return 401).
 */
export class UrlReaderTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'read_url',
    description: 'Read a web page and return its content as clean text. Use this to extract full details, lists, and facts from promising URLs returned by web_search or provided by the user. You can call read_url on multiple URLs in parallel. If a specific URL times out or is blocked, do not retry that exact URL — try another URL from a different domain.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL to read (e.g. "https://example.com/article")' },
      },
      required: ['url'],
    },
  };

  private readonly jinaApiKey: string;

  constructor(private readonly cache: ResultCache, jinaApiKey = '') {
    this.jinaApiKey = (jinaApiKey || '').trim();
  }

  async execute(args: Record<string, unknown>): Promise<string> {
    const url = String(args.url || '').trim();
    if (!url) return 'Error: url is required';
    if (!url.startsWith('http')) return 'Error: url must start with http:// or https://';

    const cacheKey = `url:${url}`;

    return this.cache.wrap(cacheKey, async () => {
      // Tier 1: Wikipedia URLs via structured API (no proxy needed, supports CORS origin=*)
      const wikiMatch = url.match(/(?:https?:\/\/)?([a-z]{2,3})\.wikipedia\.org\/wiki\/([^#?]+)/i);
      if (wikiMatch) {
        return this.fetchWikipediaArticle(wikiMatch[1], wikiMatch[2]);
      }

      // Tier 2: Local DevServer proxy (/api/tools/read-url)
      try {
        const params = new URLSearchParams({ url });
        const headers: Record<string, string> = { 'Accept': 'application/json' };
        if (this.jinaApiKey) {
          headers['x-jina-key'] = this.jinaApiKey;
        }
        const proxyRes = await fetch(`/api/tools/read-url?${params}`, {
          headers,
          signal: AbortSignal.timeout(12_000),
        });
        if (proxyRes.ok) {
          const data = await proxyRes.json();
          if (data?.content) {
            const text = String(data.content);
            return text.length > 5000
              ? text.slice(0, 5000) + `\n\n[... truncated, ${text.length} chars total]`
              : text;
          }
        } else if (proxyRes.status === 502) {
          const errData = await proxyRes.json().catch(() => ({}));
          return `Notice: ${errData.error || `Could not load ${url} (site timed out or blocked connection). Use search snippets or another URL.`}`;
        }
      } catch {
        // DevServer proxy unavailable (static build) — continue to fallback
      }

      // Tier 3: Jina Reader (only when API key is configured, as anonymous r.jina.ai returns 401)
      if (this.jinaApiKey) {
        try {
          const jinaUrl = `https://r.jina.ai/${url}`;
          const res = await fetch(jinaUrl, {
            headers: {
              'Accept': 'text/markdown',
              'Authorization': `Bearer ${this.jinaApiKey}`,
            },
            signal: AbortSignal.timeout(12_000),
          });

          if (res.ok) {
            const markdown = await res.text();
            if (markdown && markdown.length >= 100) {
              return markdown.length > 5000
                ? markdown.slice(0, 5000) + `\n\n[... truncated, ${markdown.length} chars total]`
                : markdown;
            }
          }
        } catch {}
      }

      return `Notice: Could not fetch full page text from ${url} (site unreachable or blocked). Do not retry this URL — use the snippets already returned by web_search or try another source.`;
    });
  }

  /** Fetch a Wikipedia article directly via the structured API (no proxy needed). */
  private async fetchWikipediaArticle(lang: string, encodedTitle: string): Promise<string> {
    try {
      const title = decodeURIComponent(encodedTitle).replace(/_/g, ' ');
      const base = `https://${lang}.wikipedia.org/w/api.php`;
      const params = new URLSearchParams({
        action: 'query',
        titles: title,
        prop: 'extracts',
        explaintext: 'true',
        exsectionformat: 'plain',
        format: 'json',
        origin: '*',
        redirects: '1',
        exlimit: '1',
      });
      const res = await fetch(`${base}?${params}`, { signal: AbortSignal.timeout(8_000) });
      const data = await res.json();
      const pages = data.query?.pages || {};
      const page = Object.values(pages)[0] as any;
      if (page?.extract) {
        const text = page.extract.substring(0, 5000).trim();
        return `=== ${page.title || title} (Wikipedia) ===\n${text}`;
      }
      return `Wikipedia article "${title}" not found or has no content.`;
    } catch (e: any) {
      return `Error reading Wikipedia article: ${e.message}`;
    }
  }
}
