import type { GeneratedPack, GeneratorConfig, ReviewIssue, ReviewReport } from './types';

export function validatePack(pack: GeneratedPack, config?: GeneratorConfig, uiLanguage?: 'ru' | 'en'): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const ru = (uiLanguage ?? config?.language) !== 'en';
  function issue(description: string, roundIndex?: number, themeIndex?: number, questionIndex?: number) {
    issues.push({ layer: 0, severity: 'high', autoFixed: false, description, roundIndex, themeIndex, questionIndex });
  }

  const plan = config?.presetPlan?.rounds;
  const expectedRounds = plan?.length ?? (config && config.roundsCount + Number(!!config.includeFinalRound));
  if (!pack.rounds.length || (expectedRounds && expectedRounds !== pack.rounds.length)) {
    issue(ru ? 'Проверьте количество раундов' : 'Check round count');
  }
  const names = new Set<string>();
  pack.rounds.forEach((round, ri) => {
    const name = round.roundName?.trim();
    const expectedFinal = plan?.[ri] ? !!plan[ri].isFinal : !!config?.includeFinalRound && ri === config.roundsCount;
    if ((config && !!round.isFinal !== expectedFinal) || (round.isFinal && ri !== pack.rounds.length - 1)) {
      issue(ru ? 'Проверьте расположение и тип финала' : 'Check final round position and type', ri);
    }
    if (!name || names.has(name)) issue(ru ? 'Введите уникальное название раунда' : 'Use a unique round name', ri);
    names.add(name);
    const expectedThemes = plan?.[ri]?.themes.length ?? (config && (round.isFinal ? Math.max(5, config.themesCount) : config.themesCount));
    if (!round.themes.length || (expectedThemes && round.themes.length !== expectedThemes)) {
      issue(ru ? `«${name}»: проверьте количество тем` : `Check theme count in ${name}`, ri);
    }

    const themes = new Set<string>();
    round.themes.forEach((theme, ti) => {
      const title = theme.themeName?.trim();
      if (!title || themes.has(title)) issue(ru ? 'Введите уникальное название темы' : 'Use a unique theme name', ri, ti);
      themes.add(title);
      const count = round.isFinal ? 1 : config?.questionsCount;
      if (!theme.questions.length || (count && theme.questions.length !== count)) {
        issue(ru ? `«${title}»: нужно вопросов ${count ?? 'хотя бы 1'}` : `Check question count in ${title}`, ri, ti);
      }
      const prices = new Set<number>();
      theme.questions.forEach((q, qi) => {
        const label = `${title} · ${q.score}`;
        if (q.missingAttachment) issue(ru ? `${label}. Прикрепите файл заново` : `${label}. Reattach the file`, ri, ti, qi);
        if (prices.has(q.score) || !Number.isFinite(q.score)) issue(ru ? `${label}. Проверьте цену` : `${label}. Check price`, ri, ti, qi);
        prices.add(q.score);
        if ((!q.question?.trim() && !q.localFile && !q.mediaUrl) || (!q.answer?.trim() && !q.localAnswerFile && !q.answerMediaUrl)) {
          issue(ru ? `${label}. Заполните вопрос и ответ` : `${label}. Missing question or answer`, ri, ti, qi);
        }
        if (q.type === 'select' && (!Array.isArray(q.choices) || q.choices.length < 2)) {
          issue(ru ? `${label}. Добавьте варианты ответа` : `${label}. Add answer options`, ri, ti, qi);
        }
      });
    });
  });
  return issues;
}

// Run after file matching even when the optional model review is disabled.
export function finalizeReview(pack: GeneratedPack, config: GeneratorConfig, report?: ReviewReport): ReviewReport | undefined {
  const issues = report?.issues.filter(issue => issue.layer !== 0 || issue.autoFixed) ?? [];
  issues.push(...validatePack(pack, config));
  if (!report && !issues.length) return undefined;
  return {
    pack, issues,
    approved: issues.every(issue => issue.autoFixed || (!issue.unverified && issue.severity !== 'high')),
    totalFixed: issues.filter(issue => issue.autoFixed).length,
    totalRemaining: issues.filter(issue => !issue.autoFixed && issue.severity !== 'info').length,
    iterationsUsed: report?.iterationsUsed ?? 0,
  };
}
