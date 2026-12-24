import type { ITool, ToolDeclaration } from './types';
import type { ImageSearchService } from '../ImageSearchService';

/**
 * ImageSearchTool — wraps the existing ImageSearchService as an agent tool.
 *
 * The ImageSearchService already implements a free image cascade:
 * Unsplash → Wikipedia infobox → Wikimedia Commons → Openverse → DuckDuckGo
 */
export class ImageSearchTool implements ITool {
  readonly declaration: ToolDeclaration = {
    name: 'find_image',
    description: 'Search for a real, verified, non-duplicate image by keyword (across Wikipedia, Wikimedia Commons, Openverse, Unsplash, and DuckDuckGo). Returns a direct image URL that you can place directly into "mediaUrl" (for image questions) or "answerMediaUrl". Always call this tool to get a real image URL before creating an image question!',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Specific entity or visual search query (e.g. "Severus Snape", "Eiffel Tower", "Dota 2 Pudge")' },
      },
      required: ['query'],
    },
  };

  constructor(
    private readonly imageSearch: ImageSearchService,
    private readonly unsplashKey?: string,
    private readonly usedMediaUrls?: Set<string>,
    private readonly isRu = false,
  ) {}

  async execute(args: Record<string, unknown>): Promise<string> {
    const query = String(args.query || '').trim();
    if (!query) return 'Error: query is required';

    try {
      const noop = () => {};
      const imageUrl = await this.imageSearch.search(query, this.isRu, noop, this.unsplashKey, this.usedMediaUrls);
      if (imageUrl) {
        return `Found verified unused image for "${query}":\nURL: ${imageUrl}\n\nIMPORTANT: Copy this exact URL into the question's "mediaUrl" (or "answerMediaUrl") field!`;
      }
      return `No unused free image found for "${query}". Try a different or simpler entity name.`;
    } catch (e: any) {
      return `Image search error: ${e.message}`;
    }
  }
}
