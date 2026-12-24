/**
 * PromptBuilder — single source of truth for all LLM system/user prompts.
 * Eliminates copy-paste between Gemini, OpenAI, Anthropic, and OpenRouter providers.
 */

import { GeneratedPack, GeneratorConfig } from './types';

export interface PackPromptParams {
  roundsCount: number;
  includeFinalRound?: boolean;
  themesCount: number;
  questionsCount: number;
  language: 'ru' | 'en';
  researchFacts?: string;
  /** Optional provider-specific suffix appended to the prompt. */
  providerSuffix?: string;
  disableAudio?: boolean;
  disableVideo?: boolean;
}

export interface ThemePromptParams {
  questionsCount: number;
  language: 'ru' | 'en';
  researchFacts?: string;
}

export class PromptBuilder {
  // ---------------------------------------------------------------------------
  // Shared building blocks
  // ---------------------------------------------------------------------------

  static buildResearchBlock(facts: string, separatorLen = 60): string {
    const sep = '='.repeat(separatorLen);
    return [
      sep,
      'MANDATORY KNOWLEDGE BASE — THE ONLY ALLOWED SOURCE OF TRUTH',
      'YOU MUST BASE EVERY SINGLE QUESTION ON THESE VERIFIED FACTS.',
      'DO NOT use any other knowledge. DO NOT invent names, dates, or events.',
      'DO NOT rely on your training data. ONLY use what is listed below.',
      sep,
      facts,
      sep,
    ].join('\n');
  }

  private static readonly JSON_SCHEMA = `{
  "packageName": "string",
  "rounds": [{
    "roundName": "string",
    "isFinal": false,
    "themes": [{
      "themeName": "string",
      "questions": [
        {
          "score": number,
          "type": "text|image|select|audio|video",
          "specialType": "none|cat|auction|secret|sponsored",
          "question": "string",
          "answer": "string",
          "choices": ["only if type is select, list 3-4 options"],
          "mediaUrl": "only if type is image (set to a descriptive English image search query/prompt, e.g. 'retro arcade cabinet') or video (YouTube link or search query)",
          "answerMediaUrl": "optional, if the reveal/answer itself should be illustrated with an image, audio, or video, set to a descriptive English search query/prompt (e.g. 'Albert Einstein portrait', 'Eiffel tower photo')"
        }
      ]
    }]
  }]
}`;

  private static getDiversityRules(disableAudio = false, disableVideo = false): string {
    const mediaRules: string[] = [];
    mediaRules.push('  * At least 1 question must be "image".');
    
    if (!disableAudio && !disableVideo) {
      mediaRules.push('  * At least 1 question must be "audio" or "video".');
    } else if (!disableAudio) {
      mediaRules.push('  * At least 1 question must be "audio".');
    } else if (!disableVideo) {
      mediaRules.push('  * At least 1 question must be "video".');
    }
    
    mediaRules.push('  * At least 1 question must be "select" (multiple choice, and you MUST provide 3-4 options in the "choices" field).');
    mediaRules.push('  * The rest of the questions can be "text".');

    return `DIVERSITY & PREMIUM DESIGN: Make the pack feel premium!
- For EACH theme of questions, you MUST distribute the question types ("type") strictly as follows to ensure a rich media experience:
${mediaRules.join('\n')}
- Make roughly 20-30% of all questions in the pack have a non-none "specialType" (like 'cat', 'auction', or 'secret') to keep gameplay exciting.
- For 'image' questions, set 'mediaUrl' to a brief English search query/prompt describing the image (e.g. 'retro arcade cabinet', 'sleeping golden retriever').
${!disableAudio ? `- For 'audio' questions, set 'mediaUrl' to a search query/prompt describing the audio track/music/sound (e.g. 'harry potter theme song on organ', 'epic battlefield orchestration').\n` : ''}${!disableVideo ? `- For 'video' questions, set 'mediaUrl' to a search query/prompt describing the video clip (e.g. 'mandrake screaming harry potter movie clip', 'dancing baby meme').\n` : ''}- OPTIONAL ANSWER ILLUSTATION: If a question's answer is a famous person, landmark, object, animal, or historic event, you are highly encouraged to fill the 'answerMediaUrl' field with a descriptive English prompt (e.g. 'Mona Lisa painting', 'Eiffel tower photo') so that a beautiful image or audio reveal is displayed alongside the text answer!`;
  }

  // ---------------------------------------------------------------------------
  // Public prompt builders
  // ---------------------------------------------------------------------------

  /**
   * Canonical system prompt for full-pack generation.
   * Used by all providers (Gemini, OpenAI, Anthropic, OpenRouter).
   */
  static buildPackGenerationSystemPrompt(params: PackPromptParams): string {
    const { roundsCount, themesCount, questionsCount, language, researchFacts, providerSuffix, disableAudio, disableVideo } = params;
    const isRu = language === 'ru';
    const scores = Array.from({ length: questionsCount }, (_, i) => (i + 1) * 100);

    const researchBlock = researchFacts
      ? this.buildResearchBlock(researchFacts) + '\n'
      : '';

    const allowedTypes = ['"text"', '"image"', '"select" (multiple choice)'];
    if (!disableAudio) allowedTypes.push('"audio"');
    if (!disableVideo) allowedTypes.push('"video"');

    const lines: string[] = [
      researchBlock,
      'You are a premium, professional SIGame / Jeopardy pack designer.',
      'CRITICAL RULES:',
      '1. Return ONLY a single valid JSON block with NO text outside it.',
      '2. ANSWERS FORMAT: Answers must be concise (1-3 words). Full exact dates (day/month/year) are ONLY allowed if the question is "select" type or extremely high difficulty (400-500 points). Otherwise use only the year. Do not repeat the question text in the answer.',
      `3. Each regular theme MUST have EXACTLY ${questionsCount} questions with scores: ${scores.join(', ')}.`,
      `4. Question types allowed (field "type"): ${allowedTypes.join(', ')}.`,
      '4. Special question types (field "specialType") allowed: "none", "cat" (кот в мешке), "auction" (аукцион), "secret" (вопрос с секретом), "sponsored" (спонсорский).',
      '5. JSON Schema:',
      this.JSON_SCHEMA,
      `6. ${this.getDiversityRules(disableAudio, disableVideo)}`,
      `7. Exactly ${roundsCount} regular rounds (isFinal=false), ${themesCount} themes each.`,
      params.includeFinalRound
        ? `Append one extra round with isFinal=true, ${Math.max(5, themesCount)} distinct themes and exactly one question per theme worth 1000 points. Diversity rules apply only to regular rounds.`
        : 'Do not include a final round.',
      `8. Language: ${isRu ? 'Russian' : 'English'}.`,
      researchFacts ? '9. CRITICAL: Every answer must come directly from the verified facts above. No exceptions.' : '',
      providerSuffix ?? '',
    ];

    return lines.filter(Boolean).join('\n');
  }

  /**
   * System prompt for single-theme generation (used in generateAdditionalTheme).
   */
  static buildThemeGenerationSystemPrompt(params: ThemePromptParams): string {
    const { questionsCount, language, researchFacts } = params;
    const isRu = language === 'ru';
    const scores = Array.from({ length: questionsCount }, (_, i) => (i + 1) * 100);

    const researchBlock = researchFacts
      ? this.buildResearchBlock(researchFacts)
      : '';

    const lines: string[] = [
      researchBlock,
      'You are a professional SIGame trivia designer.',
      `Generate exactly ONE theme with EXACTLY ${questionsCount} questions (scores: ${scores.join(', ')}).`,
      'ANSWERS FORMAT: Answers must be concise (1-3 words). Full exact dates are ONLY allowed if the question is "select" type or extremely high difficulty (400-500 points). Otherwise use only the year. Do not repeat the question text in the answer.',
      'Return ONLY this JSON (no text outside):',
      `{ "themeName": "string", "questions": [`,
      `  { "score": ${scores[0]}, "type": "text", "question": "string", "answer": "string" }`,
      ...scores.slice(1).map(s => `  ,{ "score": ${s}, "type": "text", "question": "string", "answer": "string" }`),
      ']}',
      `Language: ${isRu ? 'Russian' : 'English'}.`,
      researchFacts ? 'CRITICAL: Every answer must come from the verified facts above.' : '',
    ];

    return lines.filter(Boolean).join('\n');
  }

  /**
   * System prompt for single-question copilot regeneration.
   */
  static buildQuestionRegenerationSystemPrompt(instruction: string): string {
    return `You are a professional SIGame / Jeopardy question designer.
Rewrite the following question based on this instruction: "${instruction}".
Return a strictly formatted JSON object matching this schema:
{
  "question": "string",
  "answer": "string",
  "type": "text|image|audio|video|select",
  "choices": ["opt1", "opt2", "opt3"],
  "mediaUrl": "string"
}
Keep scores, attached files, and IDs intact. Return only valid JSON.`;
  }

  /**
   * System prompt for LLM-based fallback research (used when web search yields nothing).
   */
  static buildResearchSystemPrompt(language: 'ru' | 'en'): string {
    return `You are a fact-checking research agent. Provide ONLY verified, real-world facts about the given topic. Do NOT invent anything. If unsure, say so. Language: ${language === 'ru' ? 'Russian' : 'English'}.`;
  }

  static buildResearchUserPrompt(cleanQuery: string): string {
    return `List all known verified facts about: "${cleanQuery}".\nInclude: real full name, dates, places, real work titles, achievements. Be specific and accurate.`;
  }

  /**
   * System + user prompts for iterative fact refinement in the Review stage.
   * Called when the user provides feedback / links and clicks "Refine via AI".
   *
   * @param existingFacts   The current knowledge base text (may have been edited by user).
   * @param userComment     Free-form user feedback, may contain URLs.
   * @param additionalContext Compacted text fetched from URLs in the comment (may be empty).
   * @param language        Output language.
   */
  static buildFactsRefinementPrompt(
    existingFacts: string,
    userComment: string,
    additionalContext: string,
    language: 'ru' | 'en'
  ): { system: string; user: string } {
    const isRu = language === 'ru';
    const system = [
      `You are an expert research fact-checker and editor.`,
      `You will receive a knowledge base of facts and user instructions for how to improve it.`,
      `Your task: return an UPDATED knowledge base as plain text (no JSON, no markdown).`,
      `Rules:`,
      `- Follow the user's instructions precisely (add, remove, or rephrase facts as requested).`,
      `- Do NOT invent new facts that are not in the existing knowledge base or additional context.`,
      `- Keep all facts that the user did not ask to remove.`,
      `- Be concise but thorough — include names, dates, numbers.`,
      `- Output language: ${isRu ? 'Russian' : 'English'}.`,
      `- Return ONLY the updated knowledge base text. No explanations, no preamble.`,
    ].join('\n');

    const contextBlock = additionalContext.trim()
      ? `\n\n=== ADDITIONAL CONTEXT FROM PROVIDED LINKS ===\n${additionalContext}\n=== END ADDITIONAL CONTEXT ===`
      : '';

    const user = [
      `=== CURRENT KNOWLEDGE BASE ===`,
      existingFacts,
      `=== END KNOWLEDGE BASE ===`,
      contextBlock,
      ``,
      `=== USER INSTRUCTIONS ===`,
      userComment || (isRu ? 'Улучши и дополни базу знаний.' : 'Improve and expand the knowledge base.'),
      `=== END INSTRUCTIONS ===`,
      ``,
      isRu
        ? 'Верни обновлённую базу знаний на русском языке:'
        : 'Return the updated knowledge base in English:',
    ].filter(s => s !== null).join('\n');

    return { system, user };
  }

  /**
   * Prompts the LLM to identify what key facts are missing from the current knowledge base,
   * returning a JSON array of search queries to fill those gaps.
   *
   * @param currentContext  Current knowledge base text (may be empty or thin).
   * @param topic           The main research topic / cleaned query.
   * @param targetThemes    How many quiz themes we need to cover.
   * @param language        Output language for the queries.
   */
  static buildGapAnalysisPrompt(
    currentContext: string,
    topic: string,
    targetThemes: number,
    language: 'ru' | 'en'
  ): { system: string; user: string } {
    const isRu = language === 'ru';
    const system = [
      `You are a research gap analyzer.`,
      `Your job: given a knowledge base about a topic, identify what specific facts are MISSING`,
      `to support generating ${targetThemes} diverse quiz themes about that topic.`,
      `Output ONLY a valid JSON array of search query strings (2–3 items max).`,
      `Each query must target a specific missing fact area (e.g. biography, works, awards, history).`,
      `No explanation, no preamble, no markdown. Just the JSON array.`,
    ].join('\n');

    const contextPreview = currentContext.trim()
      ? currentContext.substring(0, 1500)
      : (isRu ? '(контекст пуст)' : '(context is empty)');

    const user = [
      `Topic: "${topic}"`,
      ``,
      `=== CURRENT KNOWLEDGE BASE ===`,
      contextPreview,
      `=== END ===`,
      ``,
      isRu
        ? `Каких фактов не хватает, чтобы составить ${targetThemes} разных тематических раундов по теме "${topic}"?`
        : `What specific facts are missing to create ${targetThemes} diverse quiz themes about "${topic}"?`,
      isRu
        ? `Верни ТОЛЬКО JSON-массив поисковых запросов на русском. Пример: ["${topic} биография", "${topic} достижения"]`
        : `Return ONLY a JSON array of search queries in English. Example: ["${topic} biography", "${topic} achievements"]`,
    ].join('\n');

    return { system, user };
  }

  /**
   * Serializes a GeneratedPack into a very compact text format for prompt context.
   * Can highlight a target question if coordinates are provided.
   */
  static serializePackForContext(
    pack: GeneratedPack,
    targetCoords?: { roundIndex: number; themeIndex: number; questionIndex: number }
  ): string {
    if (!pack || !pack.rounds) return '(empty pack)';
    const lines: string[] = [];
    lines.push(`PACK NAME: "${pack.packageName}"`);
    
    pack.rounds.forEach((round, ri) => {
      lines.push(`  ROUND ${ri + 1}: "${round.roundName}"`);
      if (round.themes) {
        round.themes.forEach((theme, ti) => {
          lines.push(`    THEME ${ti + 1}: "${theme.themeName}"`);
          if (theme.questions) {
            theme.questions.forEach((q, qi) => {
              const isTarget = targetCoords && 
                targetCoords.roundIndex === ri && 
                targetCoords.themeIndex === ti && 
                targetCoords.questionIndex === qi;
              
              const marker = isTarget ? ' >>> [TARGET TO REWRITE]' : '';
              lines.push(`      Q${qi + 1}${marker} (Answer: "${q.answer}"): "${q.question}"`);
            });
          }
        });
      }
    });
    
    return lines.join('\n');
  }

  // ---------------------------------------------------------------------------
  // Plan-and-Execute prompts
  // ---------------------------------------------------------------------------

  /**
   * Prompt for PlanAgent — generates the high-level plan (rounds + themes).
   * One LLM call produces the entire skeleton with non-overlapping themes.
   */
  static buildPlanGenerationPrompt(
    researchFacts: string,
    config: GeneratorConfig,
    fullPackContext?: any
  ): { system: string; user: string } {
    const isRu = config.language === 'ru';
    const { roundsCount, themesCount, questionsCount } = config;
    const includeFinal = Boolean(config.includeFinalRound);
    const finalThemesCount = Math.max(5, themesCount);

    const researchBlock = researchFacts
      ? this.buildResearchBlock(researchFacts) + '\n'
      : '';

    let existingContextBlock = '';
    if (fullPackContext && fullPackContext.rounds && fullPackContext.rounds.length > 0) {
      const existingThemes = fullPackContext.rounds.flatMap((r: any) => 
        r.themes.map((t: any) => `- "${t.themeName}": ${t.concept || ''}`)
      ).join('\n');
      
      existingContextBlock = [
        `\n=== EXISTING PACK CONTEXT ===`,
        `The pack ALREADY contains the following themes. DO NOT DUPLICATE THESE CONCEPTS or NAMES:`,
        existingThemes,
        `=============================\n`
      ].join('\n');
    }

    const allowedArchetypes = ['"standard"', '"quotes"', '"select"'];
    if (config.providerImages !== 'none') allowedArchetypes.push('"visual"');
    if (!config.disableAudio) allowedArchetypes.push('"audio"');
    if (!config.disableVideo) allowedArchetypes.push('"video"');

    const system = [
      researchBlock,
      existingContextBlock,
      `You are a professional SIGame / Jeopardy pack architect.`,
      `Your job is to design a high-level PLAN for a quiz pack — rounds, themes, gameplay archetypes, and pre-allocated candidate answers.`,
      ``,
      `CRITICAL RULES:`,
      includeFinal
        ? `1. Create ${roundsCount} regular rounds (with ${themesCount} themes each, "isFinal": false) PLUS 1 additional FINAL ROUND at the end ("isFinal": true, "roundName": "${isRu ? 'Финал' : 'Final Round'}") containing ${finalThemesCount} distinct themes for theme-banning (each final theme has ONLY 1 question and 1 candidateAnswer!). Total rounds in JSON = ${roundsCount + 1}.`
        : `1. Create exactly ${roundsCount} rounds with exactly ${themesCount} themes each ("isFinal": false).`,
      `2. Each round has a unifying CONCEPT — all its themes relate to one broad area.`,
      `3. Themes within a round must be DISTINCT — no overlapping content.`,
      `4. Themes across different rounds must NOT overlap.`,
      `5. Each regular theme must support ${questionsCount} unique questions; each Final Round theme ("isFinal": true) is for 1 climactic final question.`,
      `6. For each theme, write a "concept" field (1-2 sentences) describing WHAT will be asked.`,
      `7. THEME ARCHETYPES: Assign each theme an "archetype" from: ${allowedArchetypes.join(', ')}:`,
      `   - "standard": classic Jeopardy text/mixed trivia questions with hints`,
      `   - "visual": image-focused theme (guess the person/frame/meme/place from a picture)`,
      `   - "audio": music/audio theme (guess the song/track from an audio preview)`,
      `   - "video": video/clip theme`,
      `   - "quotes": finish the quote / lyric / famous phrase`,
      `   - "select": blitz / multiple-choice test questions`,
      `   Mix archetypes across the pack so gameplay feels varied and exciting! (For Final Round themes, use "standard" or "visual").`,
      `8. ANSWER ALLOCATION ("candidateAnswers"): For each regular theme, pre-allocate an array of ${questionsCount} specific, verified answers/entities from the knowledge base (for Final Round themes, allocate 1 answer per theme). Do NOT reuse the same candidate answer in two different themes! This guarantees zero cross-theme duplicates.`,
      `9. Language: ${isRu ? 'Russian' : 'English'}.`,
      ``,
      `Return ONLY valid JSON matching this schema:`,
      `{`,
      `  "packageName": "string",`,
      `  "rounds": [`,
      `    {`,
      `      "roundName": "string",`,
      `      "isFinal": false,`,
      `      "concept": "string — what unifies the themes in this round",`,
      `      "themes": [`,
      `        {`,
      `          "themeName": "string",`,
      `          "concept": "string — what will be asked in this theme",`,
      `          "archetype": "standard|visual|audio|video|quotes|select",`,
      `          "candidateAnswers": ["Answer 1", "Answer 2", "Answer 3"]`,
      `        }`,
      `      ]`,
      `    }`,
      `  ]`,
      `}`,
      `No markdown, no explanation. ONLY the JSON.`,
    ].filter(Boolean).join('\n');

    const user = isRu
      ? `Создай план пака по теме: "${config.prompt}".\n${roundsCount} обычных раундов по ${themesCount} тем (по ${questionsCount} вопросов в теме)${includeFinal ? ` + 1 Финальный раунд ("isFinal": true) на ${finalThemesCount} тем для отбрасывания (по 1 вопросу в теме)` : ''}.`
      : `Create a pack plan for topic: "${config.prompt}".\n${roundsCount} regular rounds with ${themesCount} themes each (${questionsCount} questions per theme)${includeFinal ? ` + 1 Final Round ("isFinal": true) with ${finalThemesCount} themes for banning (1 question per theme)` : ''}.`;

    return { system, user };
  }

  /**
   * Prompt for PlanAgent.revisePlan() — adjusts the plan based on guard review feedback.
   */
  static buildPlanRevisionPrompt(
    researchFacts: string,
    config: GeneratorConfig,
    currentPlanSummary: string,
    feedback: string,
  ): { system: string; user: string } {
    const isRu = config.language === 'ru';

    const system = [
      `You are a professional quiz pack architect. You need to REVISE a plan based on reviewer feedback.`,
      `Fix ONLY the issues mentioned in the feedback. Keep everything else intact.`,
      `Ensure no two themes share the same "candidateAnswers".`,
      `Language: ${isRu ? 'Russian' : 'English'}.`,
      `Return ONLY valid JSON matching this exact schema:`,
      `{`,
      `  "packageName": "string",`,
      `  "rounds": [`,
      `    {`,
      `      "roundName": "string",`,
      `      "concept": "string — what unifies the themes in this round",`,
      `      "themes": [`,
      `        {`,
      `          "themeName": "string",`,
      `          "concept": "string — what will be asked in this theme",`,
      `          "archetype": "standard|visual|audio|video|quotes|select",`,
      `          "candidateAnswers": ["Answer 1", "Answer 2"]`,
      `        }`,
      `      ]`,
      `    }`,
      `  ]`,
      `}`,
      `No markdown, no explanation. ONLY the JSON.`,
    ].join('\n');

    const user = [
      `=== CURRENT PLAN ===`,
      currentPlanSummary,
      `=== REVIEWER FEEDBACK ===`,
      feedback,
      `=== TASK ===`,
      `Revise the plan to address the feedback. Return the full updated plan JSON.`,
    ].join('\n');

    return { system, user };
  }

  /**
   * Memory Stream: Summarizes the knowledge generated in a theme into concise facts.
   * Deduplicates against existing facts to only store new information.
   */
  static buildThemeFactsExtractionPrompt(
    theme: import('./types').DraftTheme,
    config: GeneratorConfig,
    existingFacts: string
  ): { system: string; user: string } {
    const isRu = config.language === 'ru';
    
    const system = isRu
      ? 'Ты помощник по сжатию информации. Твоя задача — прочитать сгенерированные вопросы и ответы темы и выписать 1-3 коротких, сухих факта. \n\nОЧЕНЬ ВАЖНО: В промпте тебе передана ТЕКУЩАЯ БАЗА ЗНАНИЙ. Твоя задача — найти в вопросах ТОЛЬКО НОВУЮ информацию, которой ЕЩЕ НЕТ в этой базе. Если вопросы полностью дублируют известные факты, просто верни пустую строку или слово "EMPTY". Пиши факты сжато, без воды. Верни ТОЛЬКО текст фактов (маркированный список), без вступительных слов.'
      : 'You are an information compression assistant. Read the generated theme questions and extract 1-3 concise facts. \n\nCRITICAL: You are provided with the EXISTING KNOWLEDGE BASE. You must extract ONLY NEW information that is NOT already in the base. If the questions only contain already known facts, return an empty string or "EMPTY". Write concisely, no fluff. Return ONLY the text of the facts (bulleted list), no preamble.';

    const user = `=== EXISTING KNOWLEDGE BASE ===\n${existingFacts}\n=== END KNOWLEDGE BASE ===\n\nTheme: "${theme.themeName}"\n\nQuestions:\n${theme.questions.map((q, i) => `${i + 1}. Q: ${q.question}\n   A: ${q.answer}`).join('\n\n')}`;

    return { system, user };
  }

  /**
   * Prompt for ThemeGenerator — generates questions for a single theme.
   *
   * When used with AgentOrchestrator, the model can call tools (web_search, wikipedia_search, read_url)
   * to gather specific info for this theme before generating questions.
   */
  static buildThemeQuestionsGenerationPrompt(
    task: import('./PlanTypes').ThemeTask,
    researchFacts: string,
    usedAnswers: Set<string>,
    config: GeneratorConfig,
  ): { system: string; user: string } {
    const isRu = config.language === 'ru';
    const isFinalQuestion = Boolean(task.isFinalQuestion);
    const qCount = isFinalQuestion ? 1 : (config.questionsCount || 5);
    const scores = isFinalQuestion ? [1000] : Array.from({ length: qCount }, (_, i) => (i + 1) * 100);

    const usedAnswersList = Array.from(usedAnswers).slice(0, 100);

    const allowedTypes = ['"text"', '"image"', '"select" (multiple choice)'];
    if (!config.disableAudio) allowedTypes.push('"audio"');
    if (!config.disableVideo) allowedTypes.push('"video"');

    const researchBlock = researchFacts
      ? this.buildResearchBlock(researchFacts) + '\n'
      : '';

    const archetype = task.archetype || 'standard';
    const candidateAnswers = (task.candidateAnswers || []).filter(
      a => !usedAnswers.has(a.toLowerCase().trim())
    );

    const archetypeInstructions: Record<string, string> = {
      standard: 'ARCHETYPE: "standard" — Classic SIGame trivia with a mix of text, at least 1 image, and 1 select question.',
      visual: 'ARCHETYPE: "visual" — Visual theme! Make at least 60-80% of questions type "image". Use `find_image` first to get real image URLs and build questions around them.',
      audio: 'ARCHETYPE: "audio" — Musical/Audio theme! Make at least 60-80% of questions type "audio". Use `itunes_audio_search` first to get real 30-second .m4a preview URLs and build questions around those tracks.',
      video: 'ARCHETYPE: "video" — Video/Clips theme! Make at least 50% of questions type "video". Use `youtube_search` first to get real YouTube URLs + titles and build questions around them.',
      quotes: 'ARCHETYPE: "quotes" — Quotes / Lyrics theme! Questions should present an iconic quote or song lyric with a missing word/ending or ask who/where it was said.',
      select: 'ARCHETYPE: "select" — Blitz / Multiple-Choice theme! Make at least 60-80% of questions type "select" with 4 tricky, plausible options in "choices".',
    };

    const system = [
      researchBlock,
      `You are a professional SIGame / Jeopardy question designer.`,
      `You are generating questions for ONE specific theme.`,
      ``,
      `THEME: "${task.themeName}"${isFinalQuestion ? ' [FINAL ROUND — 1 CLIMACTIC QUESTION]' : ''}`,
      `CONCEPT: ${task.concept}`,
      isFinalQuestion
        ? `FINAL ROUND RULE: This is a SIGame Final Round theme (players ban themes until 1 remains and bet their score). Generate EXACTLY 1 deep, memorable, multi-step ("двухходовка") question with score 1000 and specialType "none".`
        : (archetypeInstructions[archetype] || archetypeInstructions.standard),
      candidateAnswers.length > 0
        ? `PRE-ALLOCATED CANDIDATE ANSWERS FOR THIS THEME (prefer using these verified entities if they fit): ${candidateAnswers.join(', ')}`
        : '',
      `GLOBAL PACK TOPIC: "${config.prompt}"`,
      ``,
      `RULES:`,
      `1. Generate EXACTLY ${qCount} questions with scores: ${scores.join(', ')}.`,
      `2. Question types allowed: ${allowedTypes.join(', ')}.`,
      `3. Special types (optional): "none", "cat", "auction", "secret", "sponsored". Use non-none for ~20% of questions.`,
      `4. MEDIA-FIRST WORKFLOW (CRITICAL FOR QUALITY & ZERO DUPLICATES):`,
      `   - If \`find_image\` tool is available and you want an "image" question (or "answerMediaUrl"), call \`find_image\` FIRST to get a real, unused image URL, then copy that exact URL into "mediaUrl" (or "answerMediaUrl"). For question-side "mediaUrl", avoid logos that have the exact answer text written on them (put those in "answerMediaUrl" or use an associative visual query).`,
      !config.disableAudio
        ? `   - If \`itunes_audio_search\` tool is available and you want an "audio" question, call \`itunes_audio_search\` FIRST to get a verified song and its direct .m4a previewUrl, then copy that exact URL into "mediaUrl" and ask a question about that song!`
        : '',
      !config.disableVideo
        ? `   - If \`youtube_search\` tool is available and you want a "video" question, call \`youtube_search\` FIRST to get a real YouTube URL and its title/description, copy the URL into "mediaUrl" (you may append "&start=15&end=45" to play a 30s fragment skipping the intro title card!), and write the question so it doesn't give away the answer in the question text.`
        : '',
      `5. SIGAME DIFFICULTY PYRAMID (100 → ${scores[scores.length - 1]}):`,
      `   - 100–200 points: Easy/accessible facts with a clear "hook" or secondary clue in the question text so players can deduce the answer.`,
      `   - 300 points: Medium difficulty.`,
      `   - 400–500 points: Challenging multi-step ("двухходовка") or deep lore facts.`,
      `6. QUESTION QUALITY RULES:`,
      `   - AVOID TAUTOLOGY: The question text must NEVER contain the answer word or its direct root.`,
      `   - CHALLENGING DISTRACTORS: For 'select' questions, the 3-4 options in "choices" MUST include the exact "answer" plus plausible distractors from the same domain.`,
      `7. Language: ${isRu ? 'Russian' : 'English'}.`,
      researchFacts ? `8. Base ALL answers on verified research facts or tool outputs. No invented facts.` : '',
      ``,
      `CRITICAL ANTI-HALLUCINATION RULES:`,
      `A) This theme is STRICTLY AND EXCLUSIVELY about the GLOBAL PACK TOPIC: "${config.prompt}".`,
      `B) DO NOT mention, reference, or create questions about OTHER streamers, celebrities, or unrelated entities unless they have a verified direct connection to "${config.prompt}" in the facts.`,
      (config.useSearch || config.useWikipedia || config.usePerplexity)
        ? `C) Before outputting JSON, use the available research tools (and media tools) to verify specific facts and fetch real media URLs for this theme.`
        : `C) No research tools are available in this run. Use the supplied context and your general knowledge, and do not claim to have searched the web.`,
      ``,
      usedAnswersList.length > 0
        ? `ALREADY USED ANSWERS IN OTHER THEMES (STRICTLY FORBIDDEN TO REPEAT): ${usedAnswersList.join(', ')}`
        : '',
      ``,
      `When you have enough information, return ONLY valid JSON:`,
      `{ "questions": [{ "score": number, "type": "text|image|select|audio|video", "specialType": "none|cat|auction|secret", "question": "string", "answer": "string", "choices": ["only for select"], "mediaUrl": "string or omit", "answerMediaUrl": "string or omit" }] }`,
    ].filter(Boolean).join('\n');

    const user = isRu
      ? `Сгенерируй ${qCount} вопросов для темы «${task.themeName}» (${task.concept}).`
      : `Generate ${qCount} questions for theme "${task.themeName}" (${task.concept}).`;

    return { system, user };
  }
}
