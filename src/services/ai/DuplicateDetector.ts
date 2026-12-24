/**
 * DuplicateDetector — deterministic deduplication for quiz pack answers.
 *
 * Pure logic, O(n) exact + O(n²) near-exact, no LLM calls needed.
 * Detects:
 *   1. Exact duplicates within the same theme
 *   2. Exact duplicates across themes in the same round
 *   3. Near-exact (substring containment, e.g. "Филч" ⊂ "Аргус Филч")
 */

import { GeneratedPack, DraftQuestion, ProgressLogger, ReviewIssue } from './types';

export class DuplicateDetector {

  static normalize(s: string): string {
    return s.toLowerCase().replace(/[«»"'.,!?(){}[\]]/g, '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Collect all answer strings from the pack as a lowercase Set.
   * Optionally exclude a specific question (e.g. the one being rewritten).
   */
  static collectAllAnswers(pack: GeneratedPack, exclude?: DraftQuestion): Set<string> {
    const set = new Set<string>();
    for (const r of pack.rounds) {
      for (const t of r.themes) {
        for (const q of t.questions) {
          if (q !== exclude) set.add(this.normalize(q.answer));
        }
      }
    }
    return set;
  }

  /**
   * Coordinator: runs all deterministic duplicate checks and returns combined issues.
   */
  static findAll(
    pack: GeneratedPack,
    log: ProgressLogger,
    isRu: boolean
  ): ReviewIssue[] {
    return [
      ...this.findIntraThemeDuplicates(pack, log, isRu),
      ...this.findCrossThemeDuplicates(pack, log, isRu),
      ...this.findNearExactDuplicates(pack, log, isRu),
    ];
  }

  /**
   * Deterministically removes exact duplicate questions from the pack.
   * For each exact duplicate (intra-theme and cross-theme within a round):
   *   - Keeps the first occurrence, removes subsequent ones
   *   - Recalculates scores for remaining questions
   * Returns ReviewIssue[] with autoFixed: true for each removal.
   */
  static autoRemoveDuplicates(
    pack: GeneratedPack,
    log: ProgressLogger,
    isRu: boolean
  ): ReviewIssue[] {
    const issues: ReviewIssue[] = [];

    for (let ri = 0; ri < pack.rounds.length; ri++) {
      const round = pack.rounds[ri];

      // Track all answers seen across the entire round for cross-theme dedup
      const seenInRound = new Map<string, { ti: number; qi: number }>();

      for (let ti = 0; ti < round.themes.length; ti++) {
        const theme = round.themes[ti];
        const indicesToRemove: number[] = [];

        for (let qi = 0; qi < theme.questions.length; qi++) {
          const key = this.normalize(theme.questions[qi].answer);
          if (!key) continue;

          const prev = seenInRound.get(key);
          if (prev) {
            // Duplicate found — mark for removal
            const isSameTheme = prev.ti === ti;
            log('🗑️', isRu
              ? `[Автоудаление] Дубль ответа «${theme.questions[qi].answer}» удалён из «${theme.themeName}» Q${qi + 1}`
              : `[Auto-remove] Dup answer "${theme.questions[qi].answer}" removed from "${theme.themeName}" Q${qi + 1}`);

            issues.push({
              layer: 2,
              severity: 'info',
              roundIndex: ri,
              themeIndex: ti,
              questionIndex: qi,
              description: isRu
                ? `Дубликат ответа «${theme.questions[qi].answer}» удалён (${isSameTheme ? 'внутри темы' : 'между темами'})`
                : `Duplicate answer "${theme.questions[qi].answer}" removed (${isSameTheme ? 'intra-theme' : 'cross-theme'})`,
              autoFixed: true,
            });
            indicesToRemove.push(qi);
          } else {
            seenInRound.set(key, { ti, qi });
          }
        }

        // Remove duplicates from end to start to preserve indices
        if (indicesToRemove.length > 0) {
          for (let i = indicesToRemove.length - 1; i >= 0; i--) {
            theme.questions.splice(indicesToRemove[i], 1);
          }
          // Recalculate scores for remaining questions
          const step = theme.questions.length > 0 ? Math.floor(500 / theme.questions.length) : 100;
          theme.questions.forEach((q, idx) => {
            q.score = (idx + 1) * (step || 100);
          });
        }
      }
    }

    return issues;
  }

  /**
   * Validates choices for 'test'-type questions (multiple choice).
   * - If answer is not in choices → adds it and shuffles (Fisher-Yates)
   * - If choices is empty/missing for a 'test' question → flags as issue
   * Returns ReviewIssue[] with autoFixed for corrected choices.
   */
  static validateChoices(
    pack: GeneratedPack,
    log: ProgressLogger,
    isRu: boolean
  ): ReviewIssue[] {
    const issues: ReviewIssue[] = [];

    for (let ri = 0; ri < pack.rounds.length; ri++) {
      for (let ti = 0; ti < pack.rounds[ri].themes.length; ti++) {
        const theme = pack.rounds[ri].themes[ti];
        for (let qi = 0; qi < theme.questions.length; qi++) {
          const q = theme.questions[qi];
          if (q.type !== 'select') continue;

          if (!q.choices || q.choices.length === 0) {
            // No choices at all for a test question — flag
            issues.push({
              layer: 2,
              severity: 'high',
              roundIndex: ri,
              themeIndex: ti,
              questionIndex: qi,
              description: isRu
                ? `Вопрос типа "select" без вариантов ответа`
                : `Select-type question has no choices`,
              autoFixed: false,
            });
            continue;
          }

          // Check if the correct answer is among the choices (case-insensitive)
          const normalizedAnswer = q.answer.toLowerCase().trim();
          const hasAnswer = q.choices.some(c => c.toLowerCase().trim() === normalizedAnswer);

          if (!hasAnswer) {
            // Add the answer and shuffle
            q.choices.push(q.answer);

            // Fisher-Yates shuffle
            for (let i = q.choices.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [q.choices[i], q.choices[j]] = [q.choices[j], q.choices[i]];
            }

            log('🔧', isRu
              ? `[Choices] «${theme.themeName}» Q${qi + 1}: ответ «${q.answer}» добавлен в варианты`
              : `[Choices] "${theme.themeName}" Q${qi + 1}: answer "${q.answer}" added to choices`);

            issues.push({
              layer: 2,
              severity: 'info',
              roundIndex: ri,
              themeIndex: ti,
              questionIndex: qi,
              description: isRu
                ? `Правильный ответ отсутствовал в вариантах — добавлен и перемешан`
                : `Correct answer was missing from choices — added and shuffled`,
              autoFixed: true,
            });
          }
        }
      }
    }

    return issues;
  }

  /** Exact duplicates WITHIN the same theme — always critical */
  private static findIntraThemeDuplicates(
    pack: GeneratedPack, log: ProgressLogger, isRu: boolean
  ): ReviewIssue[] {
    const issues: ReviewIssue[] = [];
    for (let ri = 0; ri < pack.rounds.length; ri++) {
      for (let ti = 0; ti < pack.rounds[ri].themes.length; ti++) {
        const theme = pack.rounds[ri].themes[ti];
        const seen = new Map<string, number>();
        for (let qi = 0; qi < theme.questions.length; qi++) {
          const key = this.normalize(theme.questions[qi].answer);
          if (!key) continue;
          const prevQi = seen.get(key);
          if (prevQi !== undefined) {
            log('🔴', isRu
              ? `[Детерминированно] Дубль ответа «${theme.questions[qi].answer}» в теме «${theme.themeName}» Q${prevQi + 1} ↔ Q${qi + 1}`
              : `[Deterministic] Dup answer "${theme.questions[qi].answer}" in "${theme.themeName}" Q${prevQi + 1} ↔ Q${qi + 1}`);
            issues.push({
              layer: 2, severity: 'high',
              roundIndex: ri, themeIndex: ti, questionIndex: qi,
              description: isRu
                ? `Точный дубликат ответа «${theme.questions[qi].answer}» внутри темы (Q${prevQi + 1})`
                : `Exact duplicate answer "${theme.questions[qi].answer}" within theme (Q${prevQi + 1})`,
              autoFixed: false,
            });
          } else {
            seen.set(key, qi);
          }
        }
      }
    }
    return issues;
  }

  /** Exact duplicates ACROSS themes within the same round */
  private static findCrossThemeDuplicates(
    pack: GeneratedPack, log: ProgressLogger, isRu: boolean
  ): ReviewIssue[] {
    const issues: ReviewIssue[] = [];
    for (let ri = 0; ri < pack.rounds.length; ri++) {
      const round = pack.rounds[ri];
      const seen = new Map<string, { ti: number; qi: number }>();
      for (let ti = 0; ti < round.themes.length; ti++) {
        for (let qi = 0; qi < round.themes[ti].questions.length; qi++) {
          const key = this.normalize(round.themes[ti].questions[qi].answer);
          if (!key) continue;
          const prev = seen.get(key);
          if (prev && prev.ti !== ti) {
            log('🔴', isRu
              ? `[Детерминированно] Дубль ответа «${round.themes[ti].questions[qi].answer}» между темами раунда ${ri + 1}`
              : `[Deterministic] Cross-theme dup "${round.themes[ti].questions[qi].answer}" in round ${ri + 1}`);
            issues.push({
              layer: 2, severity: 'high',
              roundIndex: ri, themeIndex: ti, questionIndex: qi,
              description: isRu
                ? `Дубликат ответа «${round.themes[ti].questions[qi].answer}» с темой «${round.themes[prev.ti].themeName}» Q${prev.qi + 1}`
                : `Dup answer "${round.themes[ti].questions[qi].answer}" with "${round.themes[prev.ti].themeName}" Q${prev.qi + 1}`,
              autoFixed: false,
            });
          } else if (!prev) {
            seen.set(key, { ti, qi });
          }
        }
      }
    }
    return issues;
  }

  /** Near-exact: substring containment ("Филч" ↔ "Аргус Филч") */
  private static findNearExactDuplicates(
    pack: GeneratedPack, log: ProgressLogger, isRu: boolean
  ): ReviewIssue[] {
    const MIN_SUBSTR_LEN = 4;
    const issues: ReviewIssue[] = [];

    for (let ri = 0; ri < pack.rounds.length; ri++) {
      const round = pack.rounds[ri];
      const allAnswers: { key: string; raw: string; ti: number; qi: number }[] = [];
      for (let ti = 0; ti < round.themes.length; ti++) {
        for (let qi = 0; qi < round.themes[ti].questions.length; qi++) {
          const raw = round.themes[ti].questions[qi].answer;
          const key = this.normalize(raw);
          if (key.length >= MIN_SUBSTR_LEN) allAnswers.push({ key, raw, ti, qi });
        }
      }
      for (let a = 0; a < allAnswers.length; a++) {
        for (let b = a + 1; b < allAnswers.length; b++) {
          const aa = allAnswers[a], bb = allAnswers[b];
          if (aa.key === bb.key) continue; // already caught by exact checks
          if (aa.ti === bb.ti && aa.qi === bb.qi) continue;
          const shorter = aa.key.length <= bb.key.length ? aa : bb;
          const longer = aa.key.length <= bb.key.length ? bb : aa;
          if (shorter.key.length >= MIN_SUBSTR_LEN && longer.key.includes(shorter.key)) {
            log('🟡', isRu
              ? `[Детерминированно] Похожие ответы: «${shorter.raw}» ⊂ «${longer.raw}» в раунде ${ri + 1}`
              : `[Deterministic] Similar answers: "${shorter.raw}" ⊂ "${longer.raw}" in round ${ri + 1}`);
            issues.push({
              layer: 2, severity: 'high',
              roundIndex: ri, themeIndex: longer.ti, questionIndex: longer.qi,
              description: isRu
                ? `Возможный дубликат: ответ «${shorter.raw}» является подстрокой ответа «${longer.raw}». Если они ссылаются на одно и то же, исправьте этот вопрос.`
                : `Possible duplicate: answer "${shorter.raw}" is a substring of "${longer.raw}". If they refer to the same entity, fix this question.`,
              autoFixed: false,
            });
          }
        }
      }
    }
    return issues;
  }
}
