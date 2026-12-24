/**
 * YouTubeService — searches for YouTube videos via local devServer proxy + public Invidious fallback.
 *
 * Fallback chain:
 *   Tier 1: Local DevServer YouTube parser (`/api/tools/youtube-search` — <1s, direct YouTube results)
 *   Tier 2: Working static Invidious nodes (`https://yewtu.be`, etc.)
 *   Tier 3: Dynamic Invidious instances from official tracker
 *
 * No YouTube API key required.
 */

export interface YouTubeVideoMeta {
  url: string;
  title: string;
  description: string;
}

export class YouTubeService {

  private fetchWithTimeout(url: string, timeoutMs = 5000): Promise<Response> {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
    return fetch(url, signal ? { signal } : undefined);
  }

  async searchVideoMetadata(query: string, usedUrls?: Set<string>): Promise<YouTubeVideoMeta | null> {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) return null;

    console.log(`YouTubeService: Searching for query "${cleanQuery}"...`);

    // Tier 1: Local DevServer endpoint (/api/tools/youtube-search)
    try {
      const proxyRes = await this.fetchWithTimeout(
        `/api/tools/youtube-search?q=${encodeURIComponent(cleanQuery)}&max=6`,
        7000
      );
      if (proxyRes.ok) {
        const data = await proxyRes.json();
        const items = Array.isArray(data?.items) ? data.items : [];
        const picked = items.find((it: any) => it?.url && (!usedUrls || !usedUrls.has(it.url)));
        if (picked?.url) {
          usedUrls?.add(picked.url);
          console.log(`YouTubeService: Resolved via local YouTube proxy (${picked.videoId})`);
          return {
            url: picked.url,
            title: picked.title || '',
            description: picked.description || picked.channel || '',
          };
        }
      }
    } catch {
      // DevServer endpoint not available — fall through to Invidious
    }

    // Tier 2: Working static Invidious nodes (yewtu.be verified active)
    const staticResult = await this.searchInvidiousStatic(cleanQuery, usedUrls);
    if (staticResult) {
      usedUrls?.add(staticResult.url);
      return staticResult;
    }

    // Tier 3: Dynamic Invidious instances from tracker
    const dynamicResult = await this.searchInvidiousDynamic(cleanQuery, usedUrls);
    if (dynamicResult) {
      usedUrls?.add(dynamicResult.url);
      return dynamicResult;
    }

    console.warn(`YouTubeService: Failed to resolve video for query "${cleanQuery}"`);
    return null;
  }

  async searchVideoUrl(query: string, usedUrls?: Set<string>): Promise<string> {
    const meta = await this.searchVideoMetadata(query, usedUrls);
    return meta ? meta.url : '';
  }

  // ---------------------------------------------------------------------------
  // Private — Invidious tiers
  // ---------------------------------------------------------------------------

  private async searchInvidiousStatic(query: string, usedUrls?: Set<string>): Promise<YouTubeVideoMeta | null> {
    const staticNodes = [
      'https://yewtu.be',
      'https://invidious.f5.si',
      'https://inv.thepixora.com',
      'https://yt.chocolatemoo53.com',
    ];
    for (const instance of staticNodes) {
      const result = await this.tryInvidiousInstance(instance, query, 'static', usedUrls);
      if (result) return result;
    }
    return null;
  }

  private async searchInvidiousDynamic(query: string, usedUrls?: Set<string>): Promise<YouTubeVideoMeta | null> {
    try {
      const trackerRes = await this.fetchWithTimeout('https://api.invidious.io/instances.json?sort_by=type,users', 4000);
      if (!trackerRes.ok) return null;

      const jsonList = await trackerRes.json();
      const active: string[] = [];
      for (const [domain, stats] of jsonList) {
        if (stats?.type === 'https' && stats?.api === true && stats?.monitor?.uptime > 90) {
          active.push(stats.uri || `https://${domain}`);
        }
      }

      for (const instance of active.slice(0, 4)) {
        const result = await this.tryInvidiousInstance(instance, query, 'dynamic', usedUrls);
        if (result) return result;
      }
    } catch { /* fallthrough */ }
    return null;
  }

  private async tryInvidiousInstance(
    instance: string, query: string, tier: string, usedUrls?: Set<string>
  ): Promise<YouTubeVideoMeta | null> {
    try {
      const res = await this.fetchWithTimeout(`${instance}/api/v1/search?q=${encodeURIComponent(query)}&type=video`, 4500);
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : [];
        const picked = items.find((it: any) => {
          if (!it?.videoId) return false;
          const u = `https://www.youtube.com/watch?v=${it.videoId}`;
          return !usedUrls || !usedUrls.has(u);
        });
        if (picked?.videoId) {
          console.log(`YouTubeService: Resolved via ${tier} Invidious (${instance})`);
          return {
            url: `https://www.youtube.com/watch?v=${picked.videoId}`,
            title: picked.title || '',
            description: picked.description || '',
          };
        }
      }
    } catch { /* try next */ }
    return null;
  }
}
