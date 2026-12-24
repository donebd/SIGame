import { ReviewerAgent } from '../src/services/ai/ReviewerAgent';
import { createProvider } from '../src/services/ai/providers';
import { GeneratedPack, GeneratorConfig } from '../src/services/ai/types';
import { ILlmProvider } from '../src/services/ai/providers/ILlmProvider';

jest.mock('../src/services/ai/providers', () => ({
  createProvider: jest.fn(),
}));

describe('ReviewerAgent', () => {
  let reviewer: ReviewerAgent;
  let mockProvider: jest.Mocked<ILlmProvider>;

  beforeEach(() => {
    reviewer = new ReviewerAgent();
    mockProvider = {
      generatePack: jest.fn(),
      generateRaw: jest.fn(),
    } as any;

    (createProvider as jest.Mock).mockReturnValue(mockProvider);
  });

  test('should auto-remove exact duplicate questions and fill the gap in a single pass', async () => {
    // 1. Pack with 5 questions, where Q1 and Q2 are exact duplicates
    const pack: GeneratedPack = {
      packageName: 'Test Pack',
      rounds: [
        {
          roundName: 'Round 1',
          themes: [
            {
              themeName: 'Harry Potter Characters',
              questions: [
                { id: 'q1', score: 100, type: 'text', question: 'Who has a lightning scar?', answer: 'Harry Potter' },
                { id: 'q2', score: 200, type: 'text', question: 'Who survived Voldemort?', answer: 'Harry Potter' }, // Duplicate!
                { id: 'q3', score: 300, type: 'text', question: 'Who is the headmaster?', answer: 'Albus Dumbledore' },
                { id: 'q4', score: 400, type: 'text', question: 'Who is the potions master?', answer: 'Severus Snape' },
                { id: 'q5', score: 500, type: 'text', question: 'Who is Harrys best friend?', answer: 'Ron Weasley' },
              ],
            },
          ],
        },
      ],
    };

    const config: GeneratorConfig = {
      providerText: 'openai',
      modelName: 'gpt-4',
      apiKey: 'test-key',
      prompt: 'Harry Potter',
      roundsCount: 1,
      themesCount: 1,
      questionsCount: 5,
      language: 'ru',
      useReviewer: true,
      providerImages: 'none',
      providerAudio: 'search',
      providerVideo: 'search',
    };

    // 2. Mock generateRaw responses
    mockProvider.generateRaw.mockImplementation(async (cfg, system, user, format) => {
      if (system.includes('Generate exactly 1 new')) {
        // Return 1 new question to fill the gap
        return JSON.stringify([
          {
            type: 'text',
            question: 'Who is the half-giant gamekeeper?',
            answer: 'Rubeus Hagrid',
          },
        ]);
      }
      if (system.includes('difficulty assessment')) {
        return '[0, 1, 2, 3, 4]';
      }
      return '[]';
    });

    const log = jest.fn();

    // 3. Run the review pipeline
    const report = await reviewer.reviewPack(pack, config, 'Harry Potter', log);

    // 4. Assertions
    expect(report.approved).toBe(true);

    const theme = pack.rounds[0].themes[0];
    // Check that we still have exactly 5 questions (gap was filled)
    expect(theme.questions.length).toBe(5);

    // Check that duplicate was removed
    const answers = theme.questions.map(q => q.answer);
    expect(answers).toContain('Rubeus Hagrid');
    expect(answers.filter(a => a === 'Harry Potter').length).toBe(1);

    // Check that scores are ordered and recalculated
    const scores = theme.questions.map(q => q.score);
    expect(scores).toEqual([100, 200, 300, 400, 500]);
  });
});
