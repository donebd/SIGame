/**
 * ReviewerPromptBuilder — all LLM prompts used by ReviewerAgent.
 *
 * Internal reasoning is always in English for best LLM performance.
 * Output descriptions/labels are localized to the pack language.
 */

import { DraftQuestion, DraftRound, DraftTheme, GeneratedPack } from './types';

// ---------------------------------------------------------------------------
// Layer 1 — Pack-level coherence
// ---------------------------------------------------------------------------

/**
 * Checks whether all themes/rounds are on-topic and sufficiently diverse.
 * Returns a JSON array of flagged themes.
 */


// ---------------------------------------------------------------------------
// Layer 2 — Round-level deduplication
// ---------------------------------------------------------------------------

/**
 * Checks for duplicate/near-duplicate answers across themes within a round,
 * and identifies questions with repetitive phrasing.
 */
export function buildRoundDeduplicationPrompt(
  round: DraftRound,
  roundIndex: number,
  language: 'ru' | 'en'
): { system: string; user: string } {
  const isRu = language === 'ru';

  const system = [
    `You are a quiz question deduplication expert.`,
    `Analyze the following quiz round and find:`,
    `1. Duplicate or near-duplicate ANSWERS within the same theme or across different themes in the round.`,
    `2. Questions with very similar or identical phrasing to other questions in the round.`,
    ``,
    `CRITICAL RULES FOR SEVERITY:`,
    `- Sharing the same character name (e.g. "Severus Snape", "Harry Potter") in answers across DIFFERENT themes is completely NORMAL and acceptable for a thematic quiz, as long as the questions ask for completely different things.`,
    `- Severity MUST be "low" for sharing a character name or entity across DIFFERENT themes, unless the questions themselves are also duplicates or near-duplicates.`,
    `- Severity MUST be "high" ONLY if:`,
    `  1. Two questions in the SAME theme have the same or near-identical answers.`,
    `  2. Two questions in the same round have the same or near-identical answers AND the questions are asking for virtually the exact same information (content overlap).`,
    `  3. The phrasing of the two questions is almost identical (e.g., asking the same thing in the same way).`,
    ``,
    `Return ONLY a valid JSON array of flagged questions:`,
    `[`,
    `  {`,
    `    "themeIndex": number,`,
    `    "questionIndex": number,`,
    `    "severity": "high" | "low",`,
    `    "reason": "description in ${isRu ? 'Russian' : 'English'}"`,
    `  }`,
    `]`,
    `If no issues, return [].`,
    `No markdown, no explanation. ONLY the JSON array.`,
  ].join('\n');

  const roundSummary = {
    roundIndex,
    roundName: round.roundName,
    themes: round.themes.map((t, ti) => ({
      themeIndex: ti,
      themeName: t.themeName,
      questions: t.questions.map((q, qi) => ({
        questionIndex: qi,
        score: q.score,
        question: q.question,
        answer: q.answer,
      })),
    })),
  };

  const user = [
    `Round data:`,
    JSON.stringify(roundSummary, null, 2),
    ``,
    `Find duplicate answers and repetitive question phrasing.`,
    `Return ONLY the JSON array of issues.`,
  ].join('\n');

  return { system, user };
}

// ---------------------------------------------------------------------------
// Layer 1.5 — Question quality and answer match check
// ---------------------------------------------------------------------------

/**
 * Checks whether the answers perfectly match the questions,
 * and whether multiple-choice questions have coherent choices containing the answer.
 * Returns a JSON array of issues and suggested corrections.
 */
export function buildThemeQuestionsQualityPrompt(
  theme: DraftTheme,
  themeIndex: number,
  language: 'ru' | 'en',
  presetFacts?: string
): { system: string; user: string } {
  const isRu = language === 'ru';

  const system = [
    `You are a professional quiz editor.`,
    `Analyze the questions in the following quiz theme and identify any logic, structural, or factual flaws.`,
    presetFacts ? `Use the following VERIFIED FACTS about the topic as your source of truth:\n<verified_facts>\n${presetFacts}\n</verified_facts>` : ``,
    ``,
    `CRITICAL CHECKS:`,
    `1. Category and Logic Match: Does the "answer" actually correspond to the entity class requested by the "question"?`,
    `   Examples of FLAWS:`,
    `   - Question asks for a "school subject" but the answer is "Fat bat" (character nickname) -> FLAW.`,
    `   - Question asks for "what is the theory called" but the answer is "Ron Weasley" (character name) -> FLAW.`,
    `   - Question asks "how do fans nickname Snape" but the answer is "Peeves" (a different character) -> FLAW.`,
    `   - Question asks "which character walks slow" but the answer is "Balenciaga" (a brand) -> FLAW.`,
    `   If you find such mismatches, write a corrected question or a corrected answer to make them match 100% logically.`,
    ``,
    `2. Duplicate Answers within the Theme:`,
    `   - Different questions in the SAME theme MUST have completely different answers.`,
    `   - If two questions are near-duplicates or have the exact same answer (e.g. Q400 and Q500 both have answer "Gilderoy Lockhart"), this is a CRITICAL flaw!`,
    `   - You must rewrite one of the duplicate questions and its answer to be completely unique and highly interesting, keeping it related to the theme.`,
    ``,
    `3. Multiple-Choice Coherence (if "choices" are present or question type is "choice"):`,
    `   - The correct "answer" MUST be one of the options in the choices list!`,
    `   - All wrong options must belong to the EXACT SAME semantic category as the correct answer.`,
    `     Example FLAW: question="Which character...", answer="Rubeus Hagrid", choices=["Gucci", "Balenciaga", "Prada"] -> FLAW (choices are brands, should be characters).`,
    `     CORRECTION: choices=["Rubeus Hagrid", "Harry Potter", "Severus Snape", "Albus Dumbledore"]`,
    ``,
    `4. Question Contains Answer:`,
    `   - The question text MUST NOT contain the correct answer or an obvious part of it.`,
    `   - Example FLAW: question="Какой стример Даниил Волоцкий...", answer="Даниил Волоцкий" -> FLAW.`,
    `   - CORRECTION: Rewrite the question to not give away the answer.`,
    ``,
    `BE REASONABLE AND AVOID HYPER-CRITICISM:`,
    `- ONLY flag clear, major, objective flaws (like direct logical mismatch, missing correct answer in choices list, or identical duplicate questions in this theme).`,
    `- If the question aligns with the <verified_facts> provided above, DO NOT flag it as factually incorrect! Assume the facts are correct internet/fandom consensus.`,
    `- DO NOT flag minor styling choices, slight phrasing preferences, or subjective differences in opinion. If the question is already logically correct, clear, and on-topic, do NOT flag it.`,
    `- Do NOT suggest rewrites for questions that are already good. Only propose corrections for actual flaws.`,
    ``,
    `Return ONLY a valid JSON array of flagged questions:`,
    `[`,
    `  {`,
    `    "questionIndex": number,`,
    `    "problem": "description of the issue in ${isRu ? 'Russian' : 'English'}",`,
    `    "correctedQuestion": "corrected question text (only if changed)",`,
    `    "correctedAnswer": "corrected answer text (only if changed)",`,
    `    "correctedChoices": ["array of corrected options, including the correct answer (only if choice type or changed)"]`,
    `  }`,
    `]`,
    `If no issues are found, return [].`,
    `No explanation, no markdown. ONLY the JSON array.`,
  ].filter(Boolean).join('\n');

  const themeSummary = {
    themeIndex,
    themeName: theme.themeName,
    questions: theme.questions.map((q, qi) => ({
      questionIndex: qi,
      type: q.type,
      question: q.question,
      answer: q.answer,
      choices: q.choices || []
    })),
  };

  const user = [
    `Theme data:`,
    JSON.stringify(themeSummary, null, 2),
    ``,
    `Analyze questions for logical answers, choice presence, and category coherence.`,
    `Return ONLY the JSON array of issues.`,
  ].join('\n');

  return { system, user };
}

// ---------------------------------------------------------------------------
// Layer 3a — Theme difficulty ranking (for score balancing)
// ---------------------------------------------------------------------------

/**
 * Asks the LLM to rank questions in a theme from easiest to hardest
 * based on "public knowability" of the answer.
 * Returns a JSON array of question indices in difficulty order (easiest first).
 */
export function buildThemeDifficultyRankPrompt(
  theme: DraftTheme,
  themeIndex: number,
  language: 'ru' | 'en'
): { system: string; user: string } {
  const isRu = language === 'ru';

  const system = [
    `You are a quiz difficulty assessment expert.`,
    `Rank the following quiz questions from EASIEST to HARDEST based on "public knowability" of the answer.`,
    `"Public knowability" means: how likely is it that an average person knows this answer?`,
    `- Very famous/obvious answers (e.g. capital cities, major celebrities) = easiest`,
    `- Obscure trivia, niche facts, minor characters = hardest`,
    ``,
    `Return ONLY a valid JSON array of the question indices in order from easiest (index 0) to hardest:`,
    `Example: [2, 0, 4, 1, 3]  (question at index 2 is easiest, index 3 is hardest)`,
    ``,
    `The array MUST contain all ${theme.questions.length} question indices exactly once.`,
    `No explanation, no markdown. ONLY the JSON array.`,
  ].join('\n');

  const themeSummary = {
    themeIndex,
    themeName: theme.themeName,
    questions: theme.questions.map((q, qi) => ({
      index: qi,
      question: q.question,
      answer: q.answer,
      type: q.type,
    })),
  };

  const user = [
    `Theme: "${theme.themeName}"`,
    isRu ? `(Pack language: Russian, but rank by universal public knowability)` : ``,
    ``,
    `Questions to rank:`,
    JSON.stringify(themeSummary.questions, null, 2),
    ``,
    `Return the indices array from easiest to hardest.`,
  ].filter(Boolean).join('\n');

  return { system, user };
}

// ---------------------------------------------------------------------------
// Layer 3b — Media spoiler check
// ---------------------------------------------------------------------------

/**
 * Checks whether any question-side mediaUrl prompt gives away the answer,
 * and whether answer-side mediaUrl prompts clearly depict the answer.
 * Returns a list of corrections to apply.
 */
export function buildThemeSpoilerCheckPrompt(
  theme: DraftTheme,
  themeIndex: number,
  language: 'ru' | 'en'
): { system: string; user: string } {
  const isRu = language === 'ru';

  const system = [
    `You are a quiz media prompt quality reviewer.`,
    `Analyze the media prompts for quiz questions and identify:`,
    ``,
    `1. SPOILERS: A question-side "mediaUrl" prompt that reveals or strongly hints at the answer.`,
    `   Example: question="Who played Harry Potter?", mediaUrl="Daniel Radcliffe photo" → SPOILER`,
    `   The question-side image should be atmospheric/contextual, NOT show the answer.`,
    ``,
    `2. WEAK ANSWER MEDIA: An "answerMediaUrl" prompt that is vague and doesn't clearly depict the answer.`,
    `   Example: answer="Eiffel Tower", answerMediaUrl="famous landmark in Europe" → TOO VAGUE`,
    `   The answer-side image should explicitly show the answer object/person/place.`,
    ``,
    `Return ONLY a valid JSON array of corrections needed:`,
    `[`,
    `  {`,
    `    "questionIndex": number,`,
    `    "field": "mediaUrl" | "answerMediaUrl",`,
    `    "problem": "spoiler" | "vague",`,
    `    "suggestedFix": "new search query prompt in English",`,
    `    "description": "explanation in ${isRu ? 'Russian' : 'English'}"`,
    `  }`,
    `]`,
    `If no issues, return [].`,
    `No markdown, no explanation. ONLY the JSON array.`,
  ].join('\n');

  const mediaQuestions = theme.questions
    .map((q, qi) => ({ index: qi, question: q.question, answer: q.answer, type: q.type, mediaUrl: q.mediaUrl || null, answerMediaUrl: q.answerMediaUrl || null }))
    .filter(q => q.mediaUrl || q.answerMediaUrl);

  if (mediaQuestions.length === 0) {
    // No media to check — return a trivial prompt
    return {
      system: 'You are a reviewer. No media to check.',
      user: 'No media questions in this theme. Return [].',
    };
  }

  const user = [
    `Theme: "${theme.themeName}"`,
    ``,
    `Questions with media:`,
    JSON.stringify(mediaQuestions, null, 2),
    ``,
    `Check for spoilers in mediaUrl and vague prompts in answerMediaUrl.`,
    `Return ONLY the JSON array of corrections.`,
  ].join('\n');

  return { system, user };
}

// ---------------------------------------------------------------------------
// Layer 5 — Post-media YouTube relevance check
// ---------------------------------------------------------------------------

/**
 * Asks the LLM whether a found YouTube video matches the question context.
 */
export function buildVideoRelevancePrompt(
  question: DraftQuestion,
  videoTitle: string,
  videoDescription: string,
  language: 'ru' | 'en'
): { system: string; user: string } {
  const isRu = language === 'ru';

  const system = [
    `You are a quiz content relevance checker.`,
    `Determine whether a found YouTube video is relevant to a quiz question.`,
    ``,
    `Return ONLY a valid JSON object:`,
    `{ "relevant": true | false, "reason": "short explanation in ${isRu ? 'Russian' : 'English'}" }`,
    `No markdown, no preamble. ONLY the JSON object.`,
  ].join('\n');

  const user = [
    `Quiz question: "${question.question}"`,
    `Expected answer: "${question.answer}"`,
    `Original media search query: "${question.mediaUrl}"`,
    ``,
    `Found YouTube video:`,
    `Title: "${videoTitle}"`,
    `Description (first 300 chars): "${videoDescription.substring(0, 300)}"`,
    ``,
    `Is this video relevant to the question? Return the JSON object.`,
  ].join('\n');

  return { system, user };
}

// ---------------------------------------------------------------------------
// Missing theme generation (Layer 0 fix)
// ---------------------------------------------------------------------------

/**
 * Prompt for generating a missing theme that fits within an existing round,
 * without repeating answers already used.
 */
export function buildMissingThemeGenerationPrompt(
  mainTopic: string,
  roundName: string,
  existingThemeNames: string[],
  usedAnswers: string[],
  questionsCount: number,
  language: 'ru' | 'en'
): { system: string; user: string } {
  const isRu = language === 'ru';
  const scores = Array.from({ length: questionsCount }, (_, i) => (i + 1) * 100);

  const system = [
    `You are a professional SIGame / Jeopardy quiz theme designer.`,
    `Generate exactly ONE new quiz theme for an existing round.`,
    ``,
    `CRITICAL RULES:`,
    `1. The theme MUST be related to the main topic: "${mainTopic}"`,
    `2. The theme MUST be different from existing themes: ${existingThemeNames.map(t => `"${t}"`).join(', ')}`,
    `3. Do NOT use any of these already-used answers: ${usedAnswers.slice(0, 50).join(', ')}`,
    `4. Exactly ${questionsCount} questions with scores: ${scores.join(', ')}`,
    `5. Language: ${isRu ? 'Russian' : 'English'}`,
    ``,
    `Return ONLY this JSON (no text outside):`,
    `{ "themeName": "string", "questions": [{ "score": number, "type": "text|image|audio|video|select", "specialType": "none", "question": "string", "answer": "string", "mediaUrl": "string or omit", "answerMediaUrl": "string or omit" }] }`,
  ].join('\n');

  const user = [
    `Main topic: "${mainTopic}"`,
    `Round: "${roundName}"`,
    `Already existing themes in this round: ${existingThemeNames.join(', ')}`,
    `Generate a new, unique theme with ${questionsCount} questions.`,
  ].join('\n');

  return { system, user };
}

/**
 * Prompt for generating missing questions for an existing theme
 * to fill gaps (e.g. after duplicate removal).
 */
export function buildMissingQuestionsPrompt(
  mainTopic: string,
  themeName: string,
  existingQuestions: DraftQuestion[],
  usedAnswers: string[],
  countToGenerate: number,
  language: 'ru' | 'en',
  presetFacts?: string
): { system: string; user: string } {
  const isRu = language === 'ru';

  const system = [
    `You are a professional quiz content generator.`,
    `Generate exactly ${countToGenerate} new, unique, and interesting quiz question(s) for the theme "${themeName}".`,
    presetFacts ? `Use the following VERIFIED FACTS about the topic as your source of truth:\n<verified_facts>\n${presetFacts}\n</verified_facts>` : ``,
    ``,
    `CRITICAL RULES:`,
    `1. THEMATIC COHERENCE: The questions MUST strictly fit the specific theme "${themeName}". Do not pick random facts about "${mainTopic}" that belong in other themes.`,
    `2. The questions and answers MUST be completely different from existing questions in this theme:`,
    existingQuestions.map(q => `- Question: "${q.question}" (Answer: "${q.answer}")`).join('\n'),
    `3. Do NOT use any of these already-used answers: ${usedAnswers.slice(0, 50).join(', ')}`,
    `4. Question type should match one of: text, select. If select type, provide 4 choices in "choices" array.`,
    `5. ANSWERS FORMAT: Answers must be concise (1-3 words preferred). Full exact dates (day/month/year) are ONLY allowed if the question is "select" type or very high difficulty (score 400-500). Otherwise use only the year or ±1 year. Do not repeat the question text in the answer.`,
    `6. Search Tools: If you cannot find a suitable completely different fact in the verified facts to generate a question, you MUST use your search tools (wikipedia_search, web_search) to find new information before generating the JSON.`,
    `7. Language: ${isRu ? 'Russian' : 'English'}`,
    ``,
    `Return ONLY this JSON array containing exactly ${countToGenerate} question object(s) when you have gathered enough facts:`,
    `[`,
    `  {`,
    `    "type": "text|select",`,
    `    "question": "string",`,
    `    "answer": "string",`,
    `    "choices": ["array of 4 options including the answer (only if type is select)"]`,
    `  }`,
    `]`,
  ].join('\n');

  const user = [
    `Main topic: "${mainTopic}"`,
    `Theme: "${themeName}"`,
    `Number of questions to generate: ${countToGenerate}`,
    `Generate the questions and return ONLY the JSON array.`,
  ].join('\n');

  return { system, user };
}

/**
 * Single-pass specific issue fix prompt.
 * Asks the LLM to rewrite a specific question to resolve a given issue, keeping everything everything else intact.
 */
export function buildIssueFixPrompt(
  question: DraftQuestion,
  issueDescription: string,
  language: 'ru' | 'en',
  usedAnswers?: Set<string>,
  presetFacts?: string
): { system: string; user: string } {
  const isRu = language === 'ru';
  
  const systemLines = [
    `You are an expert trivia quiz editor. Your job is to fix a SPECIFIC issue in a quiz question identified by a reviewer.`,
    `You will be provided with the original question data and a description of the issue.`,
    presetFacts ? `Use the following VERIFIED FACTS about the topic as your source of truth:\n<verified_facts>\n${presetFacts}\n</verified_facts>\n` : ``,
    `Rewrite the question, answer, or choices to resolve the issue while keeping the core topic intact if possible.`,
    `If the issue points out that the answer is duplicate, generate a COMPLETELY NEW question on the EXACT SAME THEME. Do not pick a random fact that belongs in a different theme.`,
    ``,
    `ANTI-CHEAT RULE FOR DUPLICATES:`,
    `If you are fixing a duplicate answer, you MUST pick a completely different fact from the VERIFIED FACTS.`,
    `Do NOT simply ask a different question about the same entity (e.g. asking for a date instead of a name, or slightly rephrasing the team name) to bypass the duplicate rule! The whole point is to have a completely different question!`,
    ``,
    `However, if the issue is ONLY about question wording, a hint/spoiler in the question text, or choices (and NOT a duplicate answer or factual error), you SHOULD keep the original answer "${question.answer}" and only rewrite the question text!\r\n    \r\n    Search Tools: First check <verified_facts> — it almost always contains enough facts to fix or replace the question immediately WITHOUT calling any tools. Only call search tools if <verified_facts> lacks suitable information. When calling web_search, use simple plain words WITHOUT quotes ("") or OR operators.`,
    ``
  ];

  if (usedAnswers && usedAnswers.size > 0) {
    const arr = Array.from(usedAnswers).slice(0, 100);
    systemLines.push(`CRITICAL: DO NOT use any of these already-used answers: ${arr.join(', ')}`);
    systemLines.push(``);
  }

  systemLines.push(
    `ANSWERS FORMAT:`,
    `Answers must be concise (1-3 words preferred). Full exact dates are ONLY allowed if the question is "select" type or extremely high difficulty (400-500). Otherwise use only the year. Do not repeat the question text in the answer.`,
    ``
  );

  systemLines.push(
    `Return ONLY valid JSON with the updated question data when you have gathered enough facts:`,
    `{`,
    `  "question": "Updated question text",`,
    `  "answer": "Updated short answer",`,
    `  "choices": ["A", "B", "C"], // Optional, only if it was a select type question\r\n  "mediaUrl": "Optional: REQUIRED if type is image and you changed the visual object/subject described in the question — provide a clear English search query (e.g. 'clenched fist') so the old image gets replaced!"`,
    `}`,
    `No markdown, no explanation. ONLY the JSON object.`
  );

  const user = [
    `Original Question:`,
    JSON.stringify({
      question: question.question,
      answer: question.answer,
      choices: question.choices,
      type: question.type
    }, null, 2),
    ``,
    `Issue to fix: ${issueDescription}`,
    ``,
    `Return the fixed question data in JSON format.`
  ].join('\n');

  return { system: systemLines.join('\n'), user };
}
