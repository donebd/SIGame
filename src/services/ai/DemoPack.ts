import type { DraftTheme, GeneratedPack } from './types';

export function demoPack(language: 'ru' | 'en'): GeneratedPack {
  const ru = language === 'ru';
  function theme(themeName: string, pairs: string[][], final = false): DraftTheme {
    return {
      themeName,
      questions: pairs.map(([question, answer, ...alternatives], i) => ({
        id: `demo-${themeName}-${i}`,
        score: final ? 1000 : (i + 1) * 100,
        question, answer, type: alternatives.length ? 'select' : 'text',
        choices: alternatives.length ? [alternatives[0], answer, ...alternatives.slice(1)] : undefined,
      })),
    };
  }
  return {
    packageName: ru ? 'Разминка' : 'Warm-up',
    rounds: [
      { roundName: ru ? 'Первый раунд' : 'Round one', themes: [
        theme(ru ? 'Космос' : 'Space', ru ? [
          ['Какую планету называют Красной?', 'Марс'],
          ['На какой планете находится Большое красное пятно?', 'Юпитер', 'Венера', 'Сатурн'],
          ['Как называется крупнейший спутник Сатурна?', 'Титан'],
        ] : [
          ['Which planet is known as the Red Planet?', 'Mars'],
          ['Which planet has the Great Red Spot?', 'Jupiter', 'Venus', 'Saturn'],
          ['What is the largest moon of Saturn?', 'Titan'],
        ]),
        theme(ru ? 'Музыка' : 'Music', ru ? [
          ['Сколько струн у классической скрипки?', 'Четыре'],
          ['Какой музыкальный инструмент назван в честь Адольфа Сакса?', 'Саксофон'],
          ['Кто написал цикл концертов «Времена года» для скрипки с оркестром?', 'Антонио Вивальди'],
        ] : [
          ['How many strings does a standard violin have?', 'Four'],
          ['Which instrument was named after Adolphe Sax?', 'Saxophone'],
          ['Who composed the violin concertos known as The Four Seasons?', 'Antonio Vivaldi'],
        ]),
      ] },
      { roundName: ru ? 'Финал' : 'Final', isFinal: true, themes: [
        theme(ru ? 'Города' : 'Cities', [ru
          ? ['В каком городе можно пройти от Лувра до площади Согласия через сад Тюильри?', 'Париж']
          : ['In which city can you walk from the Louvre to Place de la Concorde through the Tuileries?', 'Paris']], true),
        theme(ru ? 'Время' : 'Time', [ru
          ? ['Сколько раз за 12 часов совпадают часовая и минутная стрелки исправных часов?', '11']
          : ['How many times in 12 hours do the minute and hour hands overlap?', '11']], true),
        theme(ru ? 'Слова' : 'Words', [ru
          ? ['Как называют слова, которые читаются одинаково в обоих направлениях, например «топот»?', 'Палиндромы']
          : ['What do we call words such as level that read the same in both directions?', 'Palindromes']], true),
      ] },
    ],
  };
}
