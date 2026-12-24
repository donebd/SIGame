/**
 * ImageSearchService — free image search cascade (no API keys required for most tiers).
 *
 * Fallback chain:
 *   Tier 0: Unsplash (requires imageApiKey)
 *   Tier 1: Wikipedia page infobox image
 *   Tier 2: Wikimedia Commons full-text search
 *   Tier 3: Openverse (Flickr/DeviantArt)
 *   Tier 4: DuckDuckGo Instant Answer
 *
 * If the full query yields no result, tries a simplified version (removing noise words).
 */

import { ProgressLogger } from './types';

export class ImageSearchService {

  /**
   * Search for a free image. Tries Unsplash first (if key valid), then cascades
   * through Wikipedia → Wikimedia Commons → Openverse → DuckDuckGo.
   * Retries with a simplified query if the original yields nothing.
   */
  async search(
    query: string,
    isRu: boolean,
    log: ProgressLogger,
    unsplashKey?: string,
    usedUrls?: Set<string>,
  ): Promise<string> {
    let url = await this.searchInternal(query, isRu, log, unsplashKey, usedUrls);
    if (url) {
      usedUrls?.add(url);
      return url;
    }

    const simplified = ImageSearchService.simplifyQuery(query);
    if (simplified && simplified !== query) {
      log('🔍', isRu
        ? `Изображение не найдено по полному запросу. Пробую упрощённый запрос «${simplified}»...`
        : `Image not found with full query. Retrying with simplified query «${simplified}»...`);
      url = await this.searchInternal(simplified, isRu, log, unsplashKey, usedUrls);
      if (url) {
        usedUrls?.add(url);
      }
    }

    return url;
  }

  // ---------------------------------------------------------------------------
  // Private — search chain
  // ---------------------------------------------------------------------------

  private async searchInternal(
    query: string,
    isRu: boolean,
    log: ProgressLogger,
    unsplashKey?: string,
    usedUrls?: Set<string>,
  ): Promise<string> {
    const isUnused = (u: string) => Boolean(u && (!usedUrls || !usedUrls.has(u)));

    // Tier 0: Unsplash (paid — needs valid key)
    if (unsplashKey) {
      const url = await this.fetchUnsplash(query, unsplashKey, usedUrls);
      if (isUnused(url)) return url;
    }

    // Tier 1: Wikipedia Page Infobox (try exact query, then simplified query without noise words like "logo")
    const simplified = ImageSearchService.simplifyQuery(query);
    log('🔍', isRu
      ? `Ищу официальное изображение «${query}» в Wikipedia...`
      : `Searching Wikipedia for official image of «${query}»...`);
    let finalUrl = await this.fetchWikipediaImage(query, isRu, usedUrls);
    if (!isUnused(finalUrl) && isRu) finalUrl = await this.fetchWikipediaImage(query, false, usedUrls);
    if (!isUnused(finalUrl) && simplified && simplified !== query) {
      finalUrl = await this.fetchWikipediaImage(simplified, isRu, usedUrls);
      if (!isUnused(finalUrl) && isRu) finalUrl = await this.fetchWikipediaImage(simplified, false, usedUrls);
    }
    if (isUnused(finalUrl)) {
      log('🎯', isRu
        ? `Найдено точное изображение: ${finalUrl.substring(0, 60)}...`
        : `Found exact matching image: ${finalUrl.substring(0, 60)}...`);
      return finalUrl;
    }

    // Tier 2: Wikimedia Commons (try exact query, then simplified)
    log('🔍', isRu
      ? `Ищу медиафайлы «${query}» в Wikimedia Commons...`
      : `Searching Wikimedia Commons for «${query}»...`);
    finalUrl = await this.fetchWikimediaCommonsImage(query, usedUrls);
    if (!isUnused(finalUrl) && simplified && simplified !== query) {
      finalUrl = await this.fetchWikimediaCommonsImage(simplified, usedUrls);
    }
    if (isUnused(finalUrl)) {
      log('🎯', isRu
        ? `Найдено точное изображение: ${finalUrl.substring(0, 60)}...`
        : `Found exact matching image: ${finalUrl.substring(0, 60)}...`);
      return finalUrl;
    }

    // Tier 3: Openverse
    log('🔍', isRu
      ? `Ищу свободные изображения «${query}» в Openverse (Flickr/DeviantArt)...`
      : `Searching Openverse for free image of «${query}»...`);
    finalUrl = await this.fetchOpenverseImage(query, usedUrls);
    if (isUnused(finalUrl)) {
      log('🎯', isRu
        ? `Найдено точное изображение: ${finalUrl.substring(0, 60)}...`
        : `Found exact matching image: ${finalUrl.substring(0, 60)}...`);
      return finalUrl;
    }

    // Tier 4: DuckDuckGo
    log('🔍', isRu
      ? `Ищу изображение «${query}» в DuckDuckGo...`
      : `Searching DuckDuckGo for image of «${query}»...`);
    finalUrl = await this.fetchDuckDuckGoImage(query);
    if (isUnused(finalUrl)) {
      log('🎯', isRu
        ? `Найдено точное изображение: ${finalUrl.substring(0, 60)}...`
        : `Found exact matching image: ${finalUrl.substring(0, 60)}...`);
      return finalUrl;
    }

    return '';
  }

  // ---------------------------------------------------------------------------
  // Private — individual sources
  // ---------------------------------------------------------------------------

  private async fetchUnsplash(query: string, key: string, usedUrls?: Set<string>): Promise<string> {
    try {
      const res = await fetch(
        `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=5`,
        { headers: { 'Authorization': `Client-ID ${key}` } }
      );
      if (res.ok) {
        const data = await res.json();
        for (const item of data.results || []) {
          const u = item?.urls?.regular || '';
          if (u && (!usedUrls || !usedUrls.has(u))) return u;
        }
      }
    } catch { /* ignore */ }
    return '';
  }

  private async fetchWikipediaImage(query: string, isRu: boolean, usedUrls?: Set<string>): Promise<string> {
    try {
      const lang = isRu ? 'ru' : 'en';
      const base = `https://${lang}.wikipedia.org/w/api.php`;
      const searchParams = new URLSearchParams({
        action: 'opensearch', search: query, limit: '3', format: 'json', origin: '*',
      });
      const searchRes = await this.fetchWithTimeout(`${base}?${searchParams}`);
      let titles: string[] = [];
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        titles = searchData[1] || [];
      }

      // Fallback to full-text search if opensearch prefix matching found nothing (e.g. "Team Empire logo" -> "Team Empire")
      if (titles.length === 0) {
        const fullSearchParams = new URLSearchParams({
          action: 'query', list: 'search', srsearch: query, srlimit: '3', format: 'json', origin: '*',
        });
        const fullRes = await this.fetchWithTimeout(`${base}?${fullSearchParams}`);
        if (fullRes.ok) {
          const fullData = await fullRes.json();
          titles = (fullData.query?.search || []).map((s: any) => s.title).filter(Boolean);
        }
      }

      if (titles.length === 0) return '';

      for (const title of titles) {
        const imageParams = new URLSearchParams({
          action: 'query', titles: title,
          prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '800',
          format: 'json', origin: '*',
        });
        const imageRes = await this.fetchWithTimeout(`${base}?${imageParams}`);
        if (!imageRes.ok) continue;
        const imageData = await imageRes.json();
        const pages = imageData.query?.pages || {};
        const page = Object.values(pages)[0] as any;
        const src = page?.thumbnail?.source || '';
        if (src && (!usedUrls || !usedUrls.has(src))) return src;
      }
    } catch (e) {
      console.error('Wikipedia image fetch failed:', e);
    }
    return '';
  }

  private async fetchWikimediaCommonsImage(query: string, usedUrls?: Set<string>): Promise<string> {
    try {
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=6&prop=imageinfo&iiprop=url&format=json&origin=*`;
      const res = await this.fetchWithTimeout(url);
      if (!res.ok) return '';
      const data = await res.json();
      if (data.query && data.query.pages) {
        const pages = Object.values(data.query.pages);
        for (const p of pages as any[]) {
          if (p.imageinfo && p.imageinfo[0]?.url) {
            const imgUrl = p.imageinfo[0].url;
            if (imgUrl.match(/\.(jpe?g|png|gif|svg|webp)$/i) && (!usedUrls || !usedUrls.has(imgUrl))) {
              return imgUrl;
            }
          }
        }
      }
    } catch (e) {
      console.error('Wikimedia Commons search failed:', e);
    }
    return '';
  }

  private async fetchOpenverseImage(query: string, usedUrls?: Set<string>): Promise<string> {
    try {
      const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=10`;
      const res = await this.fetchWithTimeout(url);
      if (!res.ok) return '';
      const data = await res.json();
      if (data.results && data.results.length > 0) {
        const simplified = ImageSearchService.simplifyQuery(query) || query;
        const requiredWords = simplified
          .toLowerCase()
          .replace(/[^a-zа-я0-9\s]/gi, ' ')
          .split(/\s+/)
          .filter(w => w.length >= 3)
          .slice(0, 3);

        for (const item of data.results) {
          const imgUrl = item.url || item.thumbnail;
          if (!imgUrl || !imgUrl.startsWith('http') || (usedUrls && usedUrls.has(imgUrl))) continue;

          // Verify that the Openverse result's title or tags actually match the query words
          // (prevents random Flickr building/industrial photos when searching "Team Empire logo" or "boiling kettle")
          const titleAndTags = [
            item.title || '',
            ...(Array.isArray(item.tags) ? item.tags.map((t: any) => t?.name || '') : []),
          ].join(' ').toLowerCase();

          if (requiredWords.length === 0 || requiredWords.every(w => titleAndTags.includes(w))) {
            return imgUrl;
          }
        }
      }
    } catch (e) {
      console.error('Openverse search failed:', e);
    }
    return '';
  }

  private async fetchDuckDuckGoImage(query: string): Promise<string> {
    try {
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1`;
      const res = await this.fetchWithTimeout(url);
      if (!res.ok) return '';
      const data = await res.json();
      if (data.Image) {
        return data.Image.startsWith('http') ? data.Image : `https://duckduckgo.com${data.Image}`;
      }
    } catch (e) {
      console.error('DuckDuckGo image fetch failed:', e);
    }
    return '';
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  private async fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 5000): Promise<Response> {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(id);
      return res;
    } catch (err) {
      clearTimeout(id);
      throw err;
    }
  }

  static simplifyQuery(q: string): string {
    return q
      .replace(/\b(meme|expressive|face|photo|image|picture|scene|clip|shot|drawing|illustration|vector|closeup|background|highly\s+detailed|4k|hd|front\s+of|chalkboard|blackboard|teaching|transparent|isolated|transparent\s+png|jpg|jpeg|logo|emblem|icon|symbol|badge|banner|poster|cover|avatar|portrait|screenshot|wallpaper|official)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
}
