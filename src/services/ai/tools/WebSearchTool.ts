import type { ITool, ToolDeclaration } from './types';
import type { ResultCache } from './ResultCache';

/**
 * WebSearchTool — searches the web for current information.
 *
 * Priority order:
 *  1. Local DevServer Tool Proxy (`/api/tools/web-search`) — supports Brave Search API (if key set),
 *     DuckDuckGo HTML search, and Bing HTML fallback with zero CORS or 401 issues.
 *  2. Direct Brave Search API (if searchApiKey is set and no devServer)
 *  3. Jina Reader + DuckDuckGo (if jinaApiKey is set)
 *  4. DuckDuckGo Instant Answer JSON API (free, CORS-friendly fallback)
 */
export class WebSearchTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'web_search',
    description: 'Search the web for current information, news, biographies, or facts. Returns search result titles, source URLs, and short snippets. Use simple keywords without quotes. To extract full lists, song titles, or article details, call read_url on the best URLs returned.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Simple keyword search query without quotes (e.g. "Серега Пират все песни список", "Серега Пират биография мемы")' },
        count: { type: 'number', description: 'Maximum number of results to return (default: 6, max: 10)' },
      },
      required: ['query'],
    },
  };

  private readonly searchApiKey: string;
  private readonly jinaApiKey: string;

  constructor(searchApiKey: string, private readonly cache: ResultCache, jinaApiKey = '') {
    this.searchApiKey = (searchApiKey || '').trim();
    this.jinaApiKey = (jinaApiKey || '').trim();
  }

  async execute(args: Record<string, unknown>): Promise<string> {
    const rawQuery = String(args.query || '').trim();
    if (!rawQuery) return 'Error: query is required';
    // Strip excessive quotes that cause DuckDuckGo/Bing to fail or return garbage
    const query = rawQuery.replace(/["«»„“”]/g, ' ').replace(/\s+/g, ' ').trim() || rawQuery;
    const count = Math.min(Number(args.count) || 6, 10);

    const cacheKey = `search:${query}:${count}`;

    return this.cache.wrap(cacheKey, async () => {
      // Tier 1: Local devServer proxy (/api/tools/web-search) — handles Brave, DDG HTML, and Bing without CORS
      const proxyResult = await this.searchViaLocalProxy(query, count);
      if (proxyResult) return proxyResult;

      // Tier 2: Direct Brave Search API (if key is available)
      if (this.searchApiKey) {
        try {
          return await this.searchBraveDirect(query, count);
        } catch (e: any) {
          console.warn('Brave Search direct call failed, falling back:', e.message);
        }
      }

      // Tier 3: Jina Reader + DuckDuckGo (only if Jina API key is provided, since r.jina.ai returns 401 without key)
      if (this.jinaApiKey) {
        try {
          const jinaRes = await this.searchDuckDuckGoViaJina(query);
          if (jinaRes) return jinaRes;
        } catch (e: any) {
          console.warn('Jina DDG search failed:', e.message);
        }
      }

      // Tier 4: DuckDuckGo Instant Answer JSON API (free, CORS-friendly)
      return this.searchDuckDuckGoInstantAnswer(query);
    });
  }

  private async searchViaLocalProxy(query: string, count: number): Promise<string | null> {
    try {
      const params = new URLSearchParams({ q: query, count: String(count) });
      const headers: Record<string, string> = { 'Accept': 'application/json' };
      if (this.searchApiKey) {
        headers['x-brave-key'] = this.searchApiKey;
      }

      const res = await fetch(`/api/tools/web-search?${params}`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });

      if (!res.ok) return null;

      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      if (results.length === 0) {
        // Try simplified query if punctuation/fluff prevented hits
        const simplified = query.replace(/[^\w\sа-яА-ЯёЁ]/gi, ' ').replace(/\s+/g, ' ').trim();
        if (simplified && simplified !== query) {
          const retryParams = new URLSearchParams({ q: simplified, count: String(count) });
          const retryRes = await fetch(`/api/tools/web-search?${retryParams}`, {
            headers,
            signal: AbortSignal.timeout(10_000),
          });
          if (retryRes.ok) {
            const retryData = await retryRes.json();
            if (Array.isArray(retryData?.results) && retryData.results.length > 0) {
              return this.formatResults(query, retryData.results, retryData.source);
            }
          }
        }
        return `No web results found for "${query}". Try a broader or alternative query.`;
      }

      return this.formatResults(query, results, data.source);
    } catch {
      // Local dev server endpoint not available (e.g. opened as static file://)
      return null;
    }
  }

  private formatResults(query: string, results: Array<{ title: string; url: string; snippet: string }>, source?: string): string {
    const formatted = results.map((r, i) => {
      const title = r.title || 'Untitled';
      const url = r.url || '';
      const snippet = r.snippet || '';
      return `${i + 1}. **${title}**\n   URL: ${url}\n   ${snippet}`;
    });
    const engineLabel = source ? ` (via ${source})` : '';
    return `Web search results for "${query}"${engineLabel}:\n\n${formatted.join('\n\n')}`;
  }

  /**
   * Direct Brave Search API (Note: do NOT send 'Accept-Encoding: gzip' in browser fetch as it breaks CORS preflight).
   */
  private async searchBraveDirect(query: string, count: number): Promise<string> {
    const params = new URLSearchParams({
      q: query,
      count: String(count),
      text_decorations: 'false',
    });

    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: {
        'Accept': 'application/json',
        'X-Subscription-Token': this.searchApiKey,
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      throw new Error(`Brave Search API error: ${res.status}`);
    }

    const data = await res.json();
    const results = (data.web?.results || []).map((r: any) => ({
      title: r.title || 'Untitled',
      url: r.url || '',
      snippet: r.description || '',
    }));

    if (results.length === 0) {
      return `No web results found for "${query}"`;
    }

    return this.formatResults(query, results, 'brave');
  }

  private async searchDuckDuckGoViaJina(query: string): Promise<string | null> {
    const targetUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const jinaUrl = `https://r.jina.ai/${targetUrl}`;

    const headers: Record<string, string> = { 'Accept': 'text/markdown' };
    if (this.jinaApiKey) {
      headers['Authorization'] = `Bearer ${this.jinaApiKey}`;
    }

    const res = await fetch(jinaUrl, {
      headers,
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) return null;

    let markdown = await res.text();
    markdown = markdown.replace(/https:\/\/duckduckgo\.com\/l\/\?uddg=([^&]+)(?:&rut=[^)]+)?/g, (match, encodedUrl) => {
      try {
        return decodeURIComponent(encodedUrl);
      } catch {
        return match;
      }
    });

    const startIdx = markdown.indexOf('## ');
    if (startIdx > -1) {
      markdown = markdown.substring(startIdx);
    }

    if (!markdown || markdown.length < 100) return null;
    if (markdown.length > 5000) {
      markdown = markdown.slice(0, 5000) + `\n\n[... truncated, ${markdown.length} chars total]`;
    }

    return `Web search results for "${query}" (via jina-ddg):\n\n${markdown}`;
  }

  /**
   * DuckDuckGo Instant Answer JSON API — CORS-friendly fallback for static HTML builds.
   */
  private async searchDuckDuckGoInstantAnswer(query: string): Promise<string> {
    try {
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) return `No web results found for "${query}" (HTTP ${res.status}).`;

      const data = await res.json();
      const parts: string[] = [];

      if (data.AbstractText) {
        parts.push(`**${data.Heading || query}**\nURL: ${data.AbstractURL || ''}\n${data.AbstractText}`);
      }

      if (Array.isArray(data.RelatedTopics)) {
        for (const topic of data.RelatedTopics.slice(0, 6)) {
          if (topic.Text && topic.FirstURL) {
            parts.push(`- ${topic.Text}\n  URL: ${topic.FirstURL}`);
          }
        }
      }

      if (parts.length > 0) {
        return `Web search results for "${query}" (via DuckDuckGo Instant Answer):\n\n${parts.join('\n\n')}`;
      }
    } catch (e: any) {
      console.warn('DuckDuckGo Instant Answer failed:', e.message);
    }

    return `No web results found for "${query}". Try wikipedia_search or a simpler query.`;
  }
}
