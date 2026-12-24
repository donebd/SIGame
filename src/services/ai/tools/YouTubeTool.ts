import type { ITool, ToolDeclaration } from './types';
import type { YouTubeService } from '../YouTubeService';

/**
 * YouTubeTool — wraps the existing YouTubeService as an agent tool.
 *
 * The YouTubeService searches YouTube via public proxy APIs (Piped/Invidious),
 * requiring no YouTube API key.
 */
export class YouTubeTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'youtube_search',
    description: 'Search YouTube for a real, verified, non-duplicate video clip by keyword. Returns the video URL, exact title, and description so you can craft a question around it without spoiling the answer. Place the returned URL directly into "mediaUrl".',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'YouTube search query (e.g. "Серега Пират клип", "Rick Astley Never Gonna Give You Up")' },
      },
      required: ['query'],
    },
  };

  constructor(
    private readonly youtubeSearch: YouTubeService,
    private readonly usedMediaUrls?: Set<string>,
  ) {}

  async execute(args: Record<string, unknown>): Promise<string> {
    const query = String(args.query || '').trim();
    if (!query) return 'Error: query is required';

    try {
      const meta = await this.youtubeSearch.searchVideoMetadata(query, this.usedMediaUrls);
      if (meta && meta.url) {
        return `Found unused YouTube video for "${query}":\nURL: ${meta.url}\nTitle: ${meta.title}\nDescription: ${meta.description}\n\nIMPORTANT: Copy the exact URL (${meta.url}) into "mediaUrl" for your "video" question!`;
      }
      return `No unused YouTube video found for "${query}". Try a different query.`;
    } catch (e: any) {
      return `YouTube search error: ${e.message}`;
    }
  }
}
