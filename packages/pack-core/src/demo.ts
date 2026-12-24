import { createEntityId } from './ids';
import type { PackDocument, PackRound, PackTheme } from './types';

export type PackPreset = 'blank' | 'standard_3x5_final' | 'warmup_demo' | 'blitz';

export interface CreatePackOptions {
  packageName?: string;
  language?: 'ru' | 'en';
  preset?: PackPreset;
  authors?: string[];
  difficulty?: number;
  comments?: string;
  tags?: string[];
}

function makeEmptyTheme(themeName: string, scores: number[]): PackTheme {
  return {
    id: createEntityId('t'),
    themeName,
    questions: scores.map(score => ({
      id: createEntityId('q'),
      score,
      type: 'text',
      question: '',
      answer: '',
      assets: {},
    })),
  };
}

export function createPresetPack(options: CreatePackOptions = {}): PackDocument {
  const lang = options.language ?? 'ru';
  const ru = lang === 'ru';
  const preset = options.preset ?? 'blank';

  let rounds: PackRound[] = [];

  if (preset === 'standard_3x5_final') {
    rounds = [
      {
        id: createEntityId('r'),
        roundName: ru ? 'Раунд 1' : 'Round 1',
        isFinal: false,
        themes: Array.from({ length: 5 }, (_, i) =>
          makeEmptyTheme(ru ? `Тема ${i + 1}` : `Theme ${i + 1}`, [100, 200, 300, 400, 500])
        ),
      },
      {
        id: createEntityId('r'),
        roundName: ru ? 'Раунд 2' : 'Round 2',
        isFinal: false,
        themes: Array.from({ length: 5 }, (_, i) =>
          makeEmptyTheme(ru ? `Тема ${i + 6}` : `Theme ${i + 6}`, [200, 400, 600, 800, 1000])
        ),
      },
      {
        id: createEntityId('r'),
        roundName: ru ? 'Раунд 3' : 'Round 3',
        isFinal: false,
        themes: Array.from({ length: 5 }, (_, i) =>
          makeEmptyTheme(ru ? `Тема ${i + 11}` : `Theme ${i + 11}`, [300, 600, 900, 1200, 1500])
        ),
      },
      {
        id: createEntityId('r'),
        roundName: ru ? 'Финал' : 'Final',
        isFinal: true,
        themes: Array.from({ length: 7 }, (_, i) =>
          makeEmptyTheme(ru ? `Финальная тема ${i + 1}` : `Final theme ${i + 1}`, [1000])
        ),
      },
    ];
  } else if (preset === 'blitz') {
    rounds = [
      {
        id: createEntityId('r'),
        roundName: ru ? 'Блиц-раунд' : 'Blitz Round',
        isFinal: false,
        themes: Array.from({ length: 4 }, (_, i) =>
          makeEmptyTheme(ru ? `Тема ${i + 1}` : `Theme ${i + 1}`, [100, 200, 300])
        ),
      },
      {
        id: createEntityId('r'),
        roundName: ru ? 'Финал' : 'Final',
        isFinal: true,
        themes: Array.from({ length: 3 }, (_, i) =>
          makeEmptyTheme(ru ? `Финал ${i + 1}` : `Final ${i + 1}`, [500])
        ),
      },
    ];
  } else if (preset === 'warmup_demo') {
    const q = (
      score: number,
      question: string,
      answer: string,
      choices?: string[]
    ) => ({
      id: createEntityId('q'),
      score,
      type: choices ? ('select' as const) : ('text' as const),
      question,
      answer,
      choices,
      assets: {},
    });
    rounds = [
      {
        id: createEntityId('r'),
        roundName: ru ? 'Первый раунд' : 'Round one',
        isFinal: false,
        themes: [
          {
            id: createEntityId('t'),
            themeName: ru ? 'Космос' : 'Space',
            questions: ru
              ? [
                  q(100, 'Какую планету называют Красной?', 'Марс'),
                  q(200, 'На какой планете находится Большое красное пятно?', 'Юпитер', ['Венера', 'Юпитер', 'Сатурн']),
                  q(300, 'Как называется крупнейший спутник Сатурна?', 'Титан'),
                ]
              : [
                  q(100, 'Which planet is known as the Red Planet?', 'Mars'),
                  q(200, 'Which planet has the Great Red Spot?', 'Jupiter', ['Venus', 'Jupiter', 'Saturn']),
                  q(300, 'What is the largest moon of Saturn?', 'Titan'),
                ],
          },
          {
            id: createEntityId('t'),
            themeName: ru ? 'Музыка' : 'Music',
            questions: ru
              ? [
                  q(100, 'Сколько струн у классической скрипки?', 'Четыре'),
                  q(200, 'Какой музыкальный инструмент назван в честь Адольфа Сакса?', 'Саксофон'),
                  q(300, 'Кто написал цикл концертов «Времена года» для скрипки с оркестром?', 'Антонио Вивальди'),
                ]
              : [
                  q(100, 'How many strings does a standard violin have?', 'Four'),
                  q(200, 'Which instrument was named after Adolphe Sax?', 'Saxophone'),
                  q(300, 'Who composed the violin concertos known as The Four Seasons?', 'Antonio Vivaldi'),
                ],
          },
        ],
      },
      {
        id: createEntityId('r'),
        roundName: ru ? 'Финал' : 'Final',
        isFinal: true,
        themes: ru
          ? [
              { id: createEntityId('t'), themeName: 'Города', questions: [q(1000, 'В каком городе можно пройти от Лувра до площади Согласия через сад Тюильри?', 'Париж')] },
              { id: createEntityId('t'), themeName: 'Время', questions: [q(1000, 'Сколько раз за 12 часов совпадают часовая и минутная стрелки исправных часов?', '11')] },
              { id: createEntityId('t'), themeName: 'Слова', questions: [q(1000, 'Как называют слова, которые читаются одинаково в обоих направлениях, например «топот»?', 'Палиндромы')] },
            ]
          : [
              { id: createEntityId('t'), themeName: 'Cities', questions: [q(1000, 'In which city can you walk from the Louvre to Place de la Concorde through the Tuileries?', 'Paris')] },
              { id: createEntityId('t'), themeName: 'Time', questions: [q(1000, 'How many times in 12 hours do the minute and hour hands overlap?', '11')] },
              { id: createEntityId('t'), themeName: 'Words', questions: [q(1000, 'What do we call words such as level that read the same in both directions?', 'Palindromes')] },
            ],
      },
    ];
  }

  return {
    meta: {
      id: createEntityId('p'),
      packageName: options.packageName || (ru ? 'Новый пак' : 'New Pack'),
      version: '4',
      date: new Date().toLocaleDateString('ru-RU'),
      difficulty: options.difficulty ?? 5,
      language: lang,
      authors: options.authors,
      comments: options.comments,
      tags: options.tags,
    },
    rounds,
    assets: {},
  };
}
