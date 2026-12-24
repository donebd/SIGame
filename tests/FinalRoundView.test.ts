import { FinalRoundView } from '../src/ui/FinalRoundView';
import type { Question } from '../src/types';

function q(id: string, category: string): Question {
  return { id, round: 'Final', type: 'text', category, score: 0, played: false, question: 'Q', answer: 'A' };
}

describe('FinalRoundView', () => {
  it('shows the play action for a final round containing one question/theme', () => {
    const container = document.createElement('div');
    new FinalRoundView(container, jest.fn(), jest.fn()).render([q('1', 'Only theme')], []);

    expect(container.textContent).toContain('Играть: Only theme');
    expect(container.querySelectorAll('button')).toHaveLength(1);
  });

  it('renders one ban button per unique theme, not one per question', () => {
    const container = document.createElement('div');
    new FinalRoundView(container, jest.fn(), jest.fn()).render([
      q('1', 'Theme A'), q('2', 'Theme A'), q('3', 'Theme B'), q('4', 'Theme B'),
    ], []);

    expect(container.querySelectorAll('button')).toHaveLength(2);
    expect(container.textContent).toContain('Theme A');
    expect(container.textContent).toContain('Theme B');
  });
});
