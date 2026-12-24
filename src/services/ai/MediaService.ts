import { GeneratorConfig, GeneratedPack, DraftQuestion, ProgressLogger } from './types';
import { ImageSearchService } from './ImageSearchService';
import { YouTubeService } from './YouTubeService';
import { ITunesAudioTool } from './tools/ITunesAudioTool';

/**
 * MediaService — handles all media generation, searching, and file utilities.
 *
 * Responsibilities:
 * - Generating / resolving image URLs (GPT Image, Gemini Imagen, OpenRouter, free cascade)
 * - Generating / resolving audio and video (OpenRouter TTS, OpenRouter video, YouTube search)
 * - Enriching a GeneratedPack with IDs, default types, and matching local files
 * - Reading local File objects as base64 (readFileAsBase64)
 */
export class MediaService {
  private imageSearch = new ImageSearchService();
  private youtubeSearch = new YouTubeService();
  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /**
   * Post-process the pack: generate or search for media assets (images, audio, video).
   */
  async generateMediaAssets(
    pack: GeneratedPack,
    config: GeneratorConfig,
    log: ProgressLogger,
    usedMediaUrls?: Set<string>
  ): Promise<void> {
    const isRu = config.language === 'ru';
    const usedUrls = usedMediaUrls || new Set<string>();

    // Pre-populate usedUrls with any URLs already resolved by agent tools in ThemeGenerator
    for (const round of pack.rounds) {
      for (const theme of round.themes) {
        for (const q of theme.questions) {
          if (q.mediaUrl && q.mediaUrl.startsWith('http') && !q.mediaUrl.includes('unsplash.com/featured')) {
            usedUrls.add(q.mediaUrl);
          }
          if (q.answerMediaUrl && q.answerMediaUrl.startsWith('http')) {
            usedUrls.add(q.answerMediaUrl);
          }
        }
      }
    }

    log('🎨', isRu
      ? 'Генератор изображений: ищу и генерирую иллюстрации для вопросов и ответов...'
      : 'Image generator: searching and generating illustrations for questions and answers...');

    let imageCount = 0;

    for (const round of pack.rounds) {
      for (const theme of round.themes) {
        for (const q of theme.questions) {
          // If audio or video are disabled, convert audio/video questions to text and clear mediaUrl
          if (q.type === 'audio' && config.disableAudio) {
            log('ℹ️', isRu
              ? `Аудио отключено. Конвертирую вопрос «${q.question.substring(0, 40)}...» в текстовый.`
              : `Audio is disabled. Converting question "${q.question.substring(0, 40)}..." to text.`);
            q.type = 'text';
            q.mediaUrl = '';
          }
          if (q.type === 'video' && config.disableVideo) {
            log('ℹ️', isRu
              ? `Видео отключено. Конвертирую вопрос «${q.question.substring(0, 40)}...» в текстовый.`
              : `Video is disabled. Converting question "${q.question.substring(0, 40)}..." to text.`);
            q.type = 'text';
            q.mediaUrl = '';
          }

          // 1. Question-side media
          if (q.type === 'image' && q.mediaUrl && config.providerImages !== 'none') {
            const wasProcessed = await this.processImageQuestion(q, theme.themeName, config, isRu, log, usedUrls);
            if (wasProcessed) imageCount++;
          } else if ((q.type === 'video' || q.type === 'audio') && q.mediaUrl) {
            await this.processMediaQuestion(q, theme.themeName, config, isRu, log, usedUrls);
          }

          // 2. Answer-side media (newly supported)
          if (q.answerMediaUrl && config.providerImages !== 'none') {
            const queryLower = q.answerMediaUrl.toLowerCase();
            const isAudio = /\b(sound|music|audio|song|melody|tts|speech|mp3|wav)\b/i.test(queryLower);
            const isVideo = /\b(video|clip|movie|film|mp4|animation|dancing)\b/i.test(queryLower);

            if (isAudio && config.disableAudio) {
              log('ℹ️', isRu
                ? `Аудио отключено. Пропускаю аудио-ответ для «${q.answer}».`
                : `Audio is disabled. Skipping audio answer for "${q.answer}".`);
              q.answerMediaUrl = '';
            } else if (isVideo && config.disableVideo) {
              log('ℹ️', isRu
                ? `Видео отключено. Пропускаю видео-ответ для «${q.answer}».`
                : `Video is disabled. Skipping video answer for "${q.answer}".`);
              q.answerMediaUrl = '';
            } else {
              await this.processAnswerMedia(q, theme.themeName, config, isRu, log, usedUrls);
            }
          }
        }
      }
    }

    if (imageCount > 0) {
      log('✨', isRu
        ? `Генератор изображений: успешно обработано ${imageCount} картинок!`
        : `Image generator: successfully processed ${imageCount} images!`);
    }
  }

  /**
   * Enrich generated structure with IDs, types, and match local files.
   */
  enrichAndMatchFiles(pack: GeneratedPack, localFiles: File[]): void {
    if (!pack.packageName) pack.packageName = 'AI Generated Pack';
    if (!pack.rounds) pack.rounds = [];

    pack.rounds.forEach((round, rIndex) => {
      if (!round.roundName) round.roundName = `Раунд ${rIndex + 1}`;
      if (!round.themes) round.themes = [];

      round.themes.forEach(theme => {
        if (!theme.themeName) theme.themeName = 'Тема без названия';
        if (!theme.questions) theme.questions = [];

        theme.questions.forEach((q, qIndex) => {
          q.id = q.id || `q-${Math.random().toString(36).substr(2, 9)}`;
          if (!q.score) q.score = (qIndex + 1) * 100;
          if (!q.type) q.type = 'text';
          if (!q.specialType) q.specialType = 'none';
          q.question = q.question || '';
          q.answer = q.answer || '';

          this.matchFilesToQuestion(q, localFiles);
        });
      });
    });
  }

  /**
   * Match local files to a single DraftQuestion, populating localFile (question media)
   * and localAnswerFile (answer reveal media) based on filename heuristics.
   * Exported so callers can enrich individual themes/questions after addiiton.
   */
  matchFilesToQuestion(q: import('./types').DraftQuestion, localFiles: File[]): void {
    if (localFiles.length === 0) return;

    const ANSWER_KEYWORDS = ['answer', 'ans', 'otvet', 'ответ', 'отгадка', 'reveal', 'result'];
    const cleanAnswer  = q.answer?.toLowerCase().trim()   || '';
    const cleanQuestion = q.question?.toLowerCase().trim() || '';
    const cleanAttached = q.attachedFileName?.toLowerCase().trim() || '';
    const cleanAttachedAnswer = q.attachedAnswerFileName?.toLowerCase().trim() || '';

    // --- Step 1: find answer-side file ---
    let answerMatched: File | undefined;

    // Explicit answer filename hint
    if (cleanAttachedAnswer) {
      answerMatched = localFiles.find(f => {
        const name = f.name.toLowerCase();
        return name.includes(cleanAttachedAnswer) || cleanAttachedAnswer.includes(name);
      });
    }

    // Answer keyword in filename
    if (!answerMatched) {
      answerMatched = localFiles.find(f => {
        const name = f.name.toLowerCase();
        return ANSWER_KEYWORDS.some(kw => name.includes(kw));
      });
    }

    // --- Step 2: find question-side file from remaining files ---
    const remainingFiles = answerMatched ? localFiles.filter(f => f !== answerMatched) : localFiles;

    let questionMatched: File | undefined;

    // Explicit question filename hint
    if (cleanAttached) {
      questionMatched = remainingFiles.find(f => {
        const name = f.name.toLowerCase();
        return name.includes(cleanAttached) || cleanAttached.includes(name);
      });
    }

    // Match by answer text in filename
    if (!questionMatched && cleanAnswer.length > 2) {
      questionMatched = remainingFiles.find(f => f.name.toLowerCase().includes(cleanAnswer));
    }

    // Match by question words in filename
    if (!questionMatched && cleanQuestion.length > 5) {
      questionMatched = remainingFiles.find(f => {
        const name = f.name.toLowerCase().split('.')[0];
        return name.length > 3 && cleanQuestion.includes(name);
      });
    }

    // --- Apply matches ---
    if (questionMatched) {
      q.localFile = questionMatched;
      q.attachedFileName = questionMatched.name;
      q.type = questionMatched.type.startsWith('image/') ? 'image'
        : questionMatched.type.startsWith('audio/') ? 'audio'
        : questionMatched.type.startsWith('video/') ? 'video' : q.type;
      console.log(`[MediaService] Matched question file "${questionMatched.name}" → "${q.question}"`);
    }

    if (answerMatched) {
      q.localAnswerFile = answerMatched;
      q.attachedAnswerFileName = answerMatched.name;
      console.log(`[MediaService] Matched answer file "${answerMatched.name}" → answer "${q.answer}"`);
    }
  }

  // ---------------------------------------------------------------------------
  // Private — shared helpers
  // ---------------------------------------------------------------------------

  private isResolvedUrl(url: string): boolean {
    return url.startsWith('http') || url.startsWith('data:');
  }

  private async resolveImageUrl(
    query: string,
    config: GeneratorConfig,
    isRu: boolean,
    log: ProgressLogger,
    usedUrls?: Set<string>
  ): Promise<string> {
    let url = '';
    if (config.providerImages === 'openai-dalle') {
      url = await this.fetchOpenAiImage(query, config);
    } else if (config.providerImages === 'openrouter-images') {
      url = await this.fetchOpenRouterImage(query, config, isRu, log);
    } else if (config.providerImages === 'gemini-imagen') {
      url = await this.fetchGeminiImage(query, config);
    }
    if (!url) {
      url = await this.imageSearch.search(query, isRu, log, this.getValidUnsplashKey(config), usedUrls);
    } else if (usedUrls && url.startsWith('http')) {
      usedUrls.add(url);
    }
    return url;
  }

  private buildOpenRouterHeaders(apiKey: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/SIGame',
      'X-Title': 'SIGame Pack Generator',
    };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    return headers;
  }

  // ---------------------------------------------------------------------------
  // Private — image resolution
  // ---------------------------------------------------------------------------

  private async processAnswerMedia(
    q: DraftQuestion,
    themeName: string,
    config: GeneratorConfig,
    isRu: boolean,
    log: ProgressLogger,
    usedUrls?: Set<string>
  ): Promise<void> {
    if (!q.answerMediaUrl) return;
    if (this.isResolvedUrl(q.answerMediaUrl)) return;

    const query = q.answerMediaUrl;
    const queryLower = query.toLowerCase();

    // Heuristics to check if the generated answer prompt is for audio or video
    const isAudio = /\b(sound|music|audio|song|melody|tts|speech|mp3|wav)\b/i.test(queryLower);
    const isVideo = /\b(video|clip|movie|film|mp4|animation|dancing)\b/i.test(queryLower);

    if (isAudio && config.providerAudio === 'openrouter-audio') {
      log('🎵', isRu
        ? `Синтезирую аудио-ответ для «${q.answer}» по промпту «${query}»...`
        : `Synthesizing audio answer for «${q.answer}» with prompt «${query}»...`);
      const url = await this.fetchOpenRouterAudio(query, config, isRu, log);
      if (url) q.answerMediaUrl = url;
    } else if (isAudio) {
      const tracks = await ITunesAudioTool.searchTracks(query, 1, usedUrls);
      if (tracks.length > 0) {
        q.answerMediaUrl = tracks[0].previewUrl;
        return;
      }
    } else if (isVideo) {
      if (config.providerVideo === 'openrouter-video') {
        log('🎬', isRu
          ? `Генерирую видео-ответ для «${q.answer}» по промпту «${query}»...`
          : `Generating video answer for «${q.answer}» with prompt «${query}»...`);
        const url = await this.fetchOpenRouterVideo(query, config, isRu, log);
        if (url) {
          q.answerMediaUrl = url;
          return;
        }
      }
      // YouTube search fallback for video answer prompts
      log('🎬', isRu
        ? `Ищу видео-ответ на YouTube: «${query}»...`
        : `Searching YouTube for video answer: «${query}»...`);
      const url = await this.youtubeSearch.searchVideoUrl(query, usedUrls);
      if (url) q.answerMediaUrl = url;
    } else {
      // Default to image (portrait of the person, photo of the landmark, etc.)
      log('🖼️', isRu
        ? `Ищу/генерирую картинку-ответ для «${q.answer}» по запросу «${query}»...`
        : `Searching/generating image answer for «${q.answer}» query «${query}»...`);

      const finalUrl = await this.resolveImageUrl(query, config, isRu, log, usedUrls);
      if (finalUrl) q.answerMediaUrl = finalUrl;
    }
  }

  private async processImageQuestion(
    q: DraftQuestion,
    themeName: string,
    config: GeneratorConfig,
    isRu: boolean,
    log: ProgressLogger,
    usedUrls?: Set<string>
  ): Promise<boolean> { // returns true if URL was actually resolved/processed
    const isUnsplashFeatured = q.mediaUrl!.includes('unsplash.com/featured');
    if (this.isResolvedUrl(q.mediaUrl!) && !isUnsplashFeatured) return false;

    let query = q.mediaUrl!;
    if (isUnsplashFeatured) {
      query = this.extractUnsplashQuery(q.mediaUrl!, themeName);
    }

    log('🖼️', isRu
      ? `Изображение для «${themeName}» (${q.score}): ищу «${query}»...`
      : `Image for «${themeName}» (${q.score}): searching «${query}»...`);

    const finalUrl = await this.resolveImageUrl(query, config, isRu, log, usedUrls);

    if (finalUrl) {
      q.mediaUrl = finalUrl;
      return true;
    } else {
      log('⚠️', isRu
        ? `Точное изображение для «${query}» не найдено. Вопрос сконвертирован в текстовый.`
        : `Exact image for «${query}» not found. Converted to text question.`);
      q.mediaUrl = '';
      q.type = 'text';
      return true; // still "processed" — question was handled, just degraded to text
    }
  }

  private extractUnsplashQuery(mediaUrl: string, fallback: string): string {
    try {
      const urlObj = new URL(mediaUrl);
      const searchStr = urlObj.search ? urlObj.search.substring(1) : '';
      if (searchStr) return decodeURIComponent(searchStr);
      const segments = urlObj.pathname.split('/');
      const last = decodeURIComponent(segments[segments.length - 1] || '');
      return last || fallback;
    } catch {
      const idx = mediaUrl.indexOf('?');
      if (idx !== -1) return decodeURIComponent(mediaUrl.substring(idx + 1));
      return fallback;
    }
  }

  private async fetchOpenAiImage(query: string, config: GeneratorConfig): Promise<string> {
    try {
      let endpoint = 'https://api.openai.com/v1/images/generations';
      if (config.providerText === 'openai' && config.customEndpoint) {
        endpoint = `${config.customEndpoint.replace(/\/+$/, '')}/images/generations`;
      }
      const key = config.imageApiKey;
      if (!key) return '';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (key) headers['Authorization'] = `Bearer ${key}`;

      const res = await fetch(endpoint, {
        method: 'POST', headers,
        body: JSON.stringify({ model: 'gpt-image-2.5-sunburst', prompt: query, n: 1, size: '1024x1024' }),
      });
      if (res.ok) {
        const data = await res.json();
        const image = data.data?.[0];
        return image?.b64_json ? `data:image/png;base64,${image.b64_json}` : image?.url || '';
      }
    } catch (err) {
      console.error('GPT Image generation failed:', err);
    }
    return '';
  }

  private async fetchOpenRouterImage(
    query: string,
    config: GeneratorConfig,
    isRu: boolean,
    log: ProgressLogger
  ): Promise<string> {
    try {
      const endpoint = 'https://openrouter.ai/api/v1/chat/completions';
      const key = config.imageApiKey;
      if (!key) return '';
      const headers = this.buildOpenRouterHeaders(key);

      const model = config.openrouterImageModel || 'black-forest-labs/flux-schnell';
      log('🎨', isRu
        ? `Генерирую изображение через OpenRouter (Модель: ${model})...`
        : `Generating image via OpenRouter (Model: ${model})...`);

      const res = await fetch(endpoint, {
        method: 'POST', headers,
        body: JSON.stringify({ model, messages: [{ role: 'user', content: query }], modalities: ['image'] }),
      });
      if (!res.ok) {
        console.error('OpenRouter Image Generation failed:', await res.text());
        return '';
      }
      const data = await res.json();

      const imgs = data.choices?.[0]?.message?.images;
      if (Array.isArray(imgs) && imgs.length > 0) return imgs[0]?.image_url?.url || '';

      const content = data.choices?.[0]?.message?.content || '';
      if (content.startsWith('data:image')) return content;
      const m = content.match(/(data:image\/[a-zA-Z+]+;base64,[a-zA-Z0-9+/=]+)/);
      return m ? m[1] : '';
    } catch (err) {
      console.error('OpenRouter image generation failed:', err);
    }
    return '';
  }

  private async fetchGeminiImage(query: string, config: GeneratorConfig): Promise<string> {
    try {
      if (!config.imageApiKey) return '';
      const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.imageApiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: query }] }] }),
      });
      if (res.ok) {
        const data = await res.json();
        const parts = data.candidates?.[0]?.content?.parts ?? [];
        const image = parts.find((part: { inlineData?: unknown }) => part.inlineData)?.inlineData;
        if (image?.data) return `data:${image.mimeType || 'image/png'};base64,${image.data}`;
      }
    } catch (err) {
      console.error('Gemini Flash Image generation failed:', err);
    }
    return '';
  }

  /**
   * Returns a valid Unsplash API key if the imageApiKey in config is actually
   * an Unsplash key (not a LLM key reuse). Returns undefined otherwise.
   */
  private getValidUnsplashKey(config: GeneratorConfig): string | undefined {
    const key = config.imageApiKey;
    if (!key || key === config.apiKey || key.startsWith('sk-') || key.startsWith('http')) {
      return undefined;
    }
    return key;
  }

  // ---------------------------------------------------------------------------
  // Private — audio / video resolution
  // ---------------------------------------------------------------------------

  private async processMediaQuestion(
    q: DraftQuestion,
    themeName: string,
    config: GeneratorConfig,
    isRu: boolean,
    log: ProgressLogger,
    usedUrls?: Set<string>
  ): Promise<void> {
    if (this.isResolvedUrl(q.mediaUrl!)) return;

    const query = q.mediaUrl!;
    let finalMediaUrl = '';

    if (q.type === 'audio' && config.providerAudio === 'openrouter-audio') {
      finalMediaUrl = await this.fetchOpenRouterAudio(query, config, isRu, log);
    } else if (q.type === 'audio') {
      // Try iTunes 30s audio preview (.m4a) first before falling back to YouTube!
      log('🎵', isRu
        ? `Ищу аудио-превью (iTunes) для «${themeName}» (${q.score}): «${query}»...`
        : `Searching iTunes audio preview for «${themeName}» (${q.score}): «${query}»...`);
      const tracks = await ITunesAudioTool.searchTracks(query, 1, usedUrls);
      if (tracks.length > 0 && tracks[0].previewUrl) {
        finalMediaUrl = tracks[0].previewUrl;
        log('🎵', isRu
          ? `Найден аудио-трек: ${tracks[0].artistName} — ${tracks[0].trackName}`
          : `Found audio track: ${tracks[0].artistName} — ${tracks[0].trackName}`);
      }
    } else if (q.type === 'video' && config.providerVideo === 'openrouter-video') {
      finalMediaUrl = await this.fetchOpenRouterVideo(query, config, isRu, log);
    }

    if (!finalMediaUrl) {
      const emoji = q.type === 'video' ? '🎬' : '🎵';
      log(emoji, isRu
        ? `Ищу клип/мелодию для «${themeName}» (${q.score}) по запросу «${query}» на YouTube...`
        : `Searching clip/melody for «${themeName}» (${q.score}) query «${query}» on YouTube...`);
      const ytUrl = await this.youtubeSearch.searchVideoUrl(query, usedUrls);
      if (ytUrl) {
        log('🎯', isRu ? `Найден YouTube ролик: ${ytUrl}` : `Found YouTube video: ${ytUrl}`);
        finalMediaUrl = ytUrl;
        // A YouTube watch URL cannot be used as an <audio src>. Promote the
        // question to video so the game's YouTube player handles it correctly.
        if (q.type === 'audio') {
          q.type = 'video';
        }
      }
    }

    if (finalMediaUrl) {
      q.mediaUrl = finalMediaUrl;
    } else {
      log('⚠️', isRu
        ? `Не удалось сгенерировать/найти медиа для «${query}». Вопрос сконвертирован в текстовый.`
        : `Failed to generate/find media for «${query}». Converted to text question.`);
      q.mediaUrl = '';
      q.type = 'text';
    }
  }

  private async fetchOpenRouterAudio(
    query: string,
    config: GeneratorConfig,
    isRu: boolean,
    log: ProgressLogger
  ): Promise<string> {
    try {
      const model = config.openrouterAudioModel || 'elevenlabs/text-to-speech';
      log('🎵', isRu
        ? `Синтезирую аудио через OpenRouter (Модель: ${model})...`
        : `Synthesizing audio via OpenRouter (Model: ${model})...`);

      if (config.providerText !== 'openrouter') return '';
      const headers = this.buildOpenRouterHeaders(config.apiKey);

      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', headers,
        body: JSON.stringify({ model, messages: [{ role: 'user', content: query }], modalities: ['audio'] }),
      });
      if (!res.ok) { console.error('OpenRouter Audio Generation failed:', await res.text()); return ''; }

      const data = await res.json();
      const aud = data.choices?.[0]?.message?.audio;
      if (aud?.data) return `data:audio/mp3;base64,${aud.data}`;

      const content = data.choices?.[0]?.message?.content || '';
      if (content.startsWith('data:audio')) return content;
      const m = content.match(/(data:audio\/[a-zA-Z+]+;base64,[a-zA-Z0-9+/=]+)/);
      return m ? m[1] : '';
    } catch (err) {
      console.error('OpenRouter audio generation failed:', err);
    }
    return '';
  }

  private async fetchOpenRouterVideo(
    query: string,
    config: GeneratorConfig,
    isRu: boolean,
    log: ProgressLogger
  ): Promise<string> {
    try {
      const model = config.openrouterVideoModel || 'luma/ray-v2';
      log('🎬', isRu
        ? `Генерирую видео через OpenRouter (Модель: ${model})...`
        : `Generating video via OpenRouter (Model: ${model})...`);

      if (config.providerText !== 'openrouter') return '';
      const headers = this.buildOpenRouterHeaders(config.apiKey);

      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', headers,
        body: JSON.stringify({ model, messages: [{ role: 'user', content: query }], modalities: ['video'] }),
      });
      if (!res.ok) { console.error('OpenRouter Video Generation failed:', await res.text()); return ''; }

      const data = await res.json();
      const vid = data.choices?.[0]?.message?.video;
      if (vid?.data) return `data:video/mp4;base64,${vid.data}`;

      const content = data.choices?.[0]?.message?.content || '';
      if (content.startsWith('data:video')) return content;
      const m = content.match(/(data:video\/[a-zA-Z0-9+]+;base64,[a-zA-Z0-9+/=]+)/);
      return m ? m[1] : '';
    } catch (err) {
      console.error('OpenRouter video generation failed:', err);
    }
    return '';
  }

  async fetchYouTubeVideoMetadata(query: string): Promise<{ url: string; title: string; description: string } | null> {
    return this.youtubeSearch.searchVideoMetadata(query);
  }

  async fetchYouTubeVideoUrl(query: string): Promise<string> {
    return this.youtubeSearch.searchVideoUrl(query);
  }
}
