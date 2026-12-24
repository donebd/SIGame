import type { ITool, ToolDeclaration } from './types';

export interface ITunesTrackResult {
  artistName: string;
  trackName: string;
  collectionName?: string;
  releaseYear?: string;
  previewUrl: string;
  artworkUrl?: string;
}

/**
 * ITunesAudioTool — searches Apple iTunes API for real music tracks and returns
 * direct, CORS-friendly 30-second .m4a audio preview URLs + verified track metadata.
 *
 * Completely free, requires no API key, and prevents duplicate audio tracks across
 * the pack via the shared `usedMediaUrls` set.
 */
export class ITunesAudioTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'itunes_audio_search',
    description:
      'Search iTunes for songs/music tracks by artist or song title. Returns verified song titles, release years, album names, and a direct 30-second audio preview URL (.m4a) that can be placed directly into "mediaUrl" (or "answerMediaUrl") for "audio" questions. Always call this before writing an audio question!',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Artist name and/or song title (e.g. "Серега Пират Мой байк", "Queen Bohemian Rhapsody")',
        },
        limit: {
          type: 'number',
          description: 'Number of unused tracks to return (default: 3, max: 6)',
        },
      },
      required: ['query'],
    },
  };

  constructor(private readonly usedMediaUrls: Set<string> = new Set()) {}

  async execute(args: Record<string, unknown>): Promise<string> {
    const query = String(args.query || '').trim();
    if (!query) return 'Error: query is required';

    const limit = Math.min(Number(args.limit) || 3, 6);

    try {
      const tracks = await ITunesAudioTool.searchTracks(query, limit, this.usedMediaUrls);
      if (tracks.length === 0) {
        return `No unused audio previews found on iTunes for "${query}". Try a different song/artist or use youtube_search.`;
      }

      // Reserve the first track's previewUrl so subsequent tool calls don't pick the exact same audio
      this.usedMediaUrls.add(tracks[0].previewUrl);

      const formatted = tracks.map((t, i) => {
        const yearPart = t.releaseYear ? ` (${t.releaseYear})` : '';
        const albumPart = t.collectionName ? ` | Album: "${t.collectionName}"` : '';
        const reservedTag = i === 0 ? ' [RESERVED FOR THIS QUESTION — USE THIS previewUrl]' : '';
        return `${i + 1}. **${t.artistName} — ${t.trackName}**${yearPart}${albumPart}${reservedTag}\n   Audio previewUrl: ${t.previewUrl}`;
      });

      return `Found iTunes audio tracks for "${query}":\n\n${formatted.join('\n\n')}\n\nIMPORTANT: Set the question's "type" to "audio" and copy the exact "Audio previewUrl" (starting with https://audio-ssl.itunes.apple.com/...) into "mediaUrl".`;
    } catch (e: any) {
      return `iTunes audio search error: ${e.message}`;
    }
  }

  /**
   * Static helper so MediaService can also resolve audio queries to real .m4a previews
   * before falling back to YouTube.
   */
  static async searchTracks(
    query: string,
    limit = 3,
    usedMediaUrls?: Set<string>,
  ): Promise<ITunesTrackResult[]> {
    const hasCyrillic = /[а-яА-ЯёЁ]/.test(query);
    const countries = hasCyrillic ? ['RU', 'KZ', 'US'] : ['US', 'GB'];

    for (const country of countries) {
      try {
        const params = new URLSearchParams({
          term: query,
          media: 'music',
          entity: 'song',
          country,
          limit: '15',
        });
        const res = await fetch(`https://itunes.apple.com/search?${params}`, {
          signal: AbortSignal.timeout(7_000),
        });
        if (!res.ok) continue;

        const data = await res.json();
        const results = Array.isArray(data?.results) ? data.results : [];
        const tracks: ITunesTrackResult[] = [];

        for (const r of results) {
          const previewUrl = String(r.previewUrl || '').trim();
          if (!previewUrl || !previewUrl.startsWith('http')) continue;
          if (usedMediaUrls && usedMediaUrls.has(previewUrl)) continue;

          const releaseYear = r.releaseDate ? String(r.releaseDate).slice(0, 4) : undefined;
          tracks.push({
            artistName: r.artistName || 'Unknown Artist',
            trackName: r.trackName || 'Unknown Track',
            collectionName: r.collectionName,
            releaseYear,
            previewUrl,
            artworkUrl: r.artworkUrl100 ? String(r.artworkUrl100).replace('100x100bb', '600x600bb') : undefined,
          });

          if (tracks.length >= limit) break;
        }

        if (tracks.length > 0) {
          return tracks;
        }
      } catch {
        // try next country store
      }
    }

    return [];
  }
}
