import type { ITool, ToolDeclaration } from './types';
import type { ResultCache } from './ResultCache';

export interface PerplexityToolOptions {
  /** Direct Perplexity API key (pplx-...) if provided by user. */
  perplexityApiKey?: string;
  /** Main LLM provider selected in Creator Studio. */
  providerText?: string;
  /** Main LLM API key (used when providerText === 'openrouter' or key starts with sk-or-). */
  mainApiKey?: string;
  /** Alias for mainApiKey when passing GeneratorConfig directly. */
  apiKey?: string;
  /** Optional custom endpoint for OpenRouter/OpenAI compatible API. */
  customEndpoint?: string;
}

/**
 * PerplexityTool — executes deep AI-grounded web search using Perplexity Sonar.
 *
 * Supports two transparent authentication modes:
 *  1. Direct Perplexity API (`https://api.perplexity.ai/chat/completions`, model `sonar`)
 *     when a `pplx-...` key is configured.
 *  2. Zero-config OpenRouter passthrough (`https://openrouter.ai/api/v1/chat/completions`,
 *     model `perplexity/sonar`) when the user is already using OpenRouter (`sk-or-...`)!
 */
export class PerplexityTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'perplexity_search',
    description:
      'Ask Perplexity AI Search a detailed question to get a synthesized, fact-checked answer with real web citations/URLs. Best for complex or niche topics (streamers, memes, discographies, lore, recent events, full lists of works) where regular keyword search would require reading many pages.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Detailed natural-language research question (e.g. "Полная биография, настоящие имя, список популярных песен и локальных мемов стримера Серёга Пират с датами")',
        },
      },
      required: ['query'],
    },
  };

  private readonly perplexityApiKey: string;
  private readonly openRouterApiKey: string;

  constructor(
    options: PerplexityToolOptions,
    private readonly cache: ResultCache,
  ) {
    const pplx = (options.perplexityApiKey || '').trim();
    const main = (options.mainApiKey || options.apiKey || '').trim();

    // If user put an OpenRouter key into perplexityApiKey or is using OpenRouter as main provider
    if (pplx.startsWith('pplx-')) {
      this.perplexityApiKey = pplx;
      this.openRouterApiKey = '';
    } else if (pplx.startsWith('sk-or-')) {
      this.perplexityApiKey = '';
      this.openRouterApiKey = pplx;
    } else if (options.providerText === 'openrouter' && main) {
      this.perplexityApiKey = '';
      this.openRouterApiKey = main;
    } else if (main.startsWith('sk-or-')) {
      this.perplexityApiKey = '';
      this.openRouterApiKey = main;
    } else if (main.startsWith('pplx-')) {
      this.perplexityApiKey = main;
      this.openRouterApiKey = '';
    } else {
      this.perplexityApiKey = pplx;
      this.openRouterApiKey = '';
    }
  }

  /** Static helper: returns true if either direct Perplexity API or OpenRouter Sonar is available. */
  static isAvailable(options?: PerplexityToolOptions): boolean {
    if (!options) return false;
    const pplx = (options.perplexityApiKey || '').trim();
    const main = (options.mainApiKey || options.apiKey || '').trim();
    return Boolean(
      pplx ||
      (options.providerText === 'openrouter' && main) ||
      main.startsWith('sk-or-') ||
      main.startsWith('pplx-')
    );
  }

  /** Returns true if either direct Perplexity API or OpenRouter Sonar is available. */
  isAvailable(): boolean {
    return Boolean(this.perplexityApiKey || this.openRouterApiKey);
  }

  async execute(args: Record<string, unknown>): Promise<string> {
    const query = String(args.query || '').trim();
    if (!query) return 'Error: query is required';

    if (!this.isAvailable()) {
      return 'Notice: Perplexity search is not configured (requires OpenRouter provider or a Perplexity API key). Use web_search and read_url instead.';
    }

    const cacheKey = `perplexity:${query}`;
    return this.cache.wrap(cacheKey, async () => {
      if (this.perplexityApiKey) {
        return this.callDirectPerplexity(query);
      }
      return this.callOpenRouterPerplexity(query);
    });
  }

  private async callDirectPerplexity(query: string): Promise<string> {
    const res = await fetch('https://api.perplexity.ai/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.perplexityApiKey}`,
      },
      body: JSON.stringify({
        model: 'sonar',
        messages: [
          {
            role: 'system',
            content:
              'Be precise, factual, and exhaustive. Include exact names, dates, titles, numbers, and verifiable facts. Do not invent anything.',
          },
          { role: 'user', content: query },
        ],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Perplexity API error (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    return this.formatPerplexityResponse(query, data, 'Perplexity Sonar API');
  }

  private async callOpenRouterPerplexity(query: string): Promise<string> {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.openRouterApiKey}`,
        'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://sigame',
        'X-Title': 'SIGame Creator Studio',
      },
      body: JSON.stringify({
        model: 'perplexity/sonar',
        messages: [
          {
            role: 'system',
            content:
              'Be precise, factual, and exhaustive. Include exact names, dates, titles, numbers, and verifiable facts. Do not invent anything.',
          },
          { role: 'user', content: query },
        ],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenRouter Perplexity Sonar error (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    return this.formatPerplexityResponse(query, data, 'Perplexity Sonar (via OpenRouter)');
  }

  private formatPerplexityResponse(query: string, data: any, sourceLabel: string): string {
    const content = data?.choices?.[0]?.message?.content || '';
    const citations: string[] = Array.isArray(data?.citations)
      ? data.citations
      : Array.isArray(data?.choices?.[0]?.message?.annotations)
        ? data.choices[0].message.annotations
            .map((a: any) => a?.url_citation?.url || a?.url)
            .filter(Boolean)
        : [];

    if (!content) {
      return `No response from ${sourceLabel} for "${query}".`;
    }

    const citationBlock =
      citations.length > 0
        ? `\n\n=== VERIFIED SOURCES / CITATIONS ===\n${citations.map((u, idx) => `[${idx + 1}] ${u}`).join('\n')}`
        : '';

    return `=== ${sourceLabel} Result for "${query}" ===\n${content}${citationBlock}`;
  }
}
