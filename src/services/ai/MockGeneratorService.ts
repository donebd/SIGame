import { QuestionType } from '../../types';
import { GeneratorConfig, GeneratedPack, DraftTheme, DraftQuestion, DraftRound } from './types';
import { MediaService } from './MediaService';

type MockQuestion = {
  q: string;
  a: string;
  type: QuestionType;
  choices?: string[];
  mediaUrl?: string;
};

/**
 * MockGeneratorService — generates fully offline, thematic packs with no API key required.
 * Used when providerText === 'mock'.
 */
export class MockGeneratorService {
  private mediaService = new MediaService();

  generateMockPack(config: GeneratorConfig, localFiles: File[]): GeneratedPack {
    const isRu = config.language === 'ru';
    const topic = config.prompt.toLowerCase();
    const packName = isRu ? 'Интерактивный Квиз от AI Copilot' : 'AI Copilot Custom Quiz';

    console.log('MockGeneratorService: Running dynamic local mock generator for topic:', topic);

    const rounds: DraftRound[] = [];

    for (let r = 0; r < config.roundsCount + Number(!!config.includeFinalRound); r++) {
      const isFinal = r === config.roundsCount;
      const roundName = isRu
        ? (isFinal ? 'Финальный Раунд' : `Раунд ${r + 1}: Новые Горизонты`)
        : (isFinal ? 'Final Round' : `Round ${r + 1}: Deep Dive`);

      const themes: DraftTheme[] = [];
      const themeCount = isFinal ? Math.max(5, config.themesCount) : config.themesCount;

      for (let t = 0; t < themeCount; t++) {
        const themeName = this.getThemeName(topic, r, t, isRu);
        const questions: DraftQuestion[] = [];
        const qCount = isFinal ? 1 : (config.questionsCount || 5);

        for (let qVal = 0; qVal < qCount; qVal++) {
          const score = isFinal ? 1000 : (qVal + 1) * 100;
          questions.push(this.buildQuestion(topic, r, t, qVal, score, localFiles, isRu));
        }

        themes.push({ themeName, questions });
      }

      rounds.push({ roundName, themes, isFinal });
    }

    // Assign special types to ~20% of questions in regular rounds
    for (let r = 0; r < rounds.length; r++) {
      const isFinal = rounds[r].isFinal;
      if (isFinal) continue;
      for (const theme of rounds[r].themes) {
        for (let i = 0; i < theme.questions.length; i++) {
          if ((r * 7 + theme.themeName.charCodeAt(0) + i) % 5 === 0) {
            const specTypes: ('cat' | 'auction' | 'secret')[] = ['cat', 'auction', 'secret'];
            theme.questions[i].specialType = specTypes[(r + i) % specTypes.length];
          } else {
            theme.questions[i].specialType = 'none';
          }
        }
      }
    }

    const generated: GeneratedPack = { packageName: packName, rounds };
    this.mediaService.enrichAndMatchFiles(generated, localFiles);
    return generated;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private getThemeName(topic: string, r: number, t: number, isRu: boolean): string {
    if (topic.includes('мем') || topic.includes('meme')) {
      return isRu ? `Мемы и Приколы #${r * 3 + t + 1}` : `Meme Trivia #${r * 3 + t + 1}`;
    }
    if (topic.includes('поттер') || topic.includes('potter')) {
      return isRu ? `Вселенная Hogwarts #${r * 3 + t + 1}` : `Hogwarts Secrets #${r * 3 + t + 1}`;
    }
    if (topic.includes('рок') || topic.includes('музык') || topic.includes('music')) {
      return isRu ? `Музыкальные Хиты #${r * 3 + t + 1}` : `Music Anthems #${r * 3 + t + 1}`;
    }
    return isRu ? `Общие Знания — Тема ${r * 3 + t + 1}` : `General Knowledge — Topic ${r * 3 + t + 1}`;
  }

  private buildQuestion(
    topic: string,
    r: number,
    t: number,
    qVal: number,
    score: number,
    localFiles: File[],
    isRu: boolean
  ): DraftQuestion {
    // Try to use a local file for this question slot
    const localImage = localFiles[Math.floor(Math.random() * localFiles.length)];
    if (localImage && Math.random() > 0.4) {
      const cleanName = localImage.name.split('.')[0].replace(/_/g, ' ');
      return {
        id: `q-mock-${r}-${t}-${qVal}`,
        score,
        type: 'image',
        question: isRu
          ? 'Посмотрите на эту картинку/мем. Что или кого она изображает?'
          : 'Look at this uploaded image. What character or meme is represented here?',
        answer: cleanName,
        attachedFileName: localImage.name,
        specialType: 'none',
      };
    }

    const raw = this.getThematicQuestion(topic, r, t, qVal + t + r, isRu);
    return {
      id: `q-mock-${r}-${t}-${qVal}`,
      score,
      type: raw.type,
      question: raw.q,
      answer: raw.a,
      choices: raw.choices && raw.choices.length > 0 ? raw.choices : undefined,
      mediaUrl: raw.mediaUrl || undefined,
      specialType: 'none',
    };
  }

  private getThematicQuestion(topic: string, r: number, t: number, q: number, isRu: boolean): MockQuestion {
    if (topic.includes('мем') || topic.includes('meme')) return this.getMemeQuestion(r, t, q, isRu);
    if (topic.includes('поттер') || topic.includes('potter')) return this.getPotterQuestion(r, t, q, isRu);
    if (topic.includes('рок') || topic.includes('музык') || topic.includes('music')) return this.getMusicQuestion(r, t, q, isRu);
    return this.getGeneralQuestion(r, t, q, isRu);
  }

  private getMemeQuestion(r: number, t: number, q: number, isRu: boolean): MockQuestion {
    const questions: MockQuestion[] = [
      { q: isRu ? 'Какое слово кричит сердитый белый кот за столом на двух кричащих женщин?' : 'What word does the angry white cat at the table scream back at the two yelling women?', a: 'Smudge / Ничего / Nothing', type: 'text' },
      { q: isRu ? 'Какое имя носит популярный мем с лягушонком, ставшим символом рунета и имиджборд?' : 'What is the name of the popular green frog meme that represents internet culture?', a: 'Пепе / Pepe', type: 'text' },
      { q: isRu ? 'Какой мем с собакой породы сиба-ину породил создание целой криптовалюты?' : 'Which meme featuring a Shiba Inu dog led to the creation of a popular cryptocurrency?', a: 'Doge / Доге / Кабосу', type: 'text', mediaUrl: 'https://images.unsplash.com/photo-1583511655857-d19b40a7a54e' },
      { q: isRu ? 'Этот мем используется для описания нелепого или сомнительного финансового успеха.' : 'This meme is used to mock questionable financial investments or random stock rises.', a: 'Stonks / Стонкс', type: 'select', choices: isRu ? ['Stonks', 'CryptoBro', 'DollarUp', 'NoMoney'] : ['Stonks', 'CryptoBro', 'DollarUp', 'NoMoney'] },
      { q: isRu ? 'Какая песня Рика Эстли стала главным интернет-пранком всех времен (Рикролл)?' : 'Which Rick Astley song became the ultimate internet prank of all time (Rickroll)?', a: 'Never Gonna Give You Up', type: 'video', mediaUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    ];
    return questions[q % questions.length];
  }

  private getPotterQuestion(r: number, t: number, q: number, isRu: boolean): MockQuestion {
    const questions: MockQuestion[] = [
      { q: isRu ? 'Какое заклинание левитации разучивали первокурсники на уроке профессора Флитвика?' : 'What charm is used to levitate objects, taught by Professor Flitwick in Year 1?', a: 'Wingardium Leviosa', type: 'text' },
      { q: isRu ? 'Какое имя носит домашний эльф семьи Малфоев, которого Гарри освободил носком?' : 'What is the name of the Malfoy house-elf whom Harry freed with a sock?', a: 'Добби / Dobby', type: 'text' },
      { q: isRu ? 'Какой зверь является патронусом Северуса Снейпа и Лили Поттер?' : 'What animal is the Patronus of Severus Snape and Lily Potter?', a: 'Лань / Doe', type: 'text' },
      { q: isRu ? 'Выберите, какой факультет Хогвартса ценит ум, мудрость и остроумие?' : 'Which Hogwarts house values intelligence, wisdom, and wit?', a: 'Когтевран / Ravenclaw', type: 'select', choices: isRu ? ['Гриффиндор', 'Слизерин', 'Когтевран', 'Пуффендуй'] : ['Gryffindor', 'Slytherin', 'Ravenclaw', 'Hufflepuff'] },
      { q: isRu ? 'Какой предмет является первым уничтоженным крестражем Волан-де-Морта?' : "Which dark object was Voldemort's first destroyed Horcrux?", a: 'Дневник Тома Реддла / Diary of Tom Riddle', type: 'text' },
    ];
    return questions[q % questions.length];
  }

  private getMusicQuestion(r: number, t: number, q: number, isRu: boolean): MockQuestion {
    const questions: MockQuestion[] = [
      { q: isRu ? 'Какая британская рок-группа исполнила легендарную песню "Bohemian Rhapsody"?' : 'Which legendary British rock band performed "Bohemian Rhapsody"?', a: 'Queen', type: 'text' },
      { q: isRu ? 'Какой поп-король исполнил танец "Лунной походки" в клипе Billie Jean?' : 'Which King of Pop debuted the "Moonwalk" in Billie Jean?', a: 'Майкл Джексон / Michael Jackson', type: 'text' },
      { q: isRu ? 'Из какой известной песни этот клип Queen?' : 'From which famous Queen song is this video excerpt taken?', a: 'I Want To Break Free', type: 'video', mediaUrl: 'https://www.youtube.com/watch?v=f4Mc-NYPHaQ' },
      { q: isRu ? 'Выберите лид-вокалиста рок-группы Nirvana:' : 'Select the lead singer of the grunge band Nirvana:', a: 'Курт Кобейн / Kurt Cobain', type: 'select', choices: isRu ? ['Курт Кобейн', 'Дэйв Грол', 'Крис Новоселич', 'Эдди Веддер'] : ['Kurt Cobain', 'Dave Grohl', 'Krist Novoselic', 'Eddie Vedder'] },
      { q: isRu ? 'Какой композитор написал знаменитую "Лунную сонату"?' : 'Which classical composer wrote the famous "Moonlight Sonata"?', a: 'Людвиг ван Бетховен / Ludwig van Beethoven', type: 'text' },
    ];
    return questions[q % questions.length];
  }

  private getGeneralQuestion(r: number, t: number, q: number, isRu: boolean): MockQuestion {
    const questions: MockQuestion[] = [
      { q: isRu ? 'Какая планета Солнечной системы является самой большой?' : 'Which planet in our Solar System is the largest?', a: 'Юпитер / Jupiter', type: 'text' },
      { q: isRu ? 'Какой химический элемент обозначается символом Au?' : 'Which chemical element is represented by the symbol Au?', a: 'Золото / Gold / Aurum', type: 'text' },
      { q: isRu ? 'В каком году произошел первый полет человека в космос?' : 'In which year did the first human spaceflight occur?', a: '1961', type: 'text' },
      { q: isRu ? 'Какая река является самой длинной на планете Земля?' : 'Which river is the longest on planet Earth?', a: 'Амазонка / Amazon', type: 'text' },
      { q: isRu ? 'Кто написал знаменитую трагедию "Ромео и Джульетта"?' : 'Who wrote the famous tragedy "Romeo and Juliet"?', a: 'Уильям Шекспир / William Shakespeare', type: 'text' },
    ];
    return questions[q % questions.length];
  }
}
