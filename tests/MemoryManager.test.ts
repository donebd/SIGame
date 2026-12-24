import { MemoryManager } from '../src/services/ai/MemoryManager';

describe('MemoryManager', () => {
  afterEach(() => {
    delete (global as any).fetch;
  });

  it('keeps session facts available when the dev-memory route is unavailable', async () => {
    (global as any).fetch = jest.fn().mockRejectedValue(new Error('offline'));

    await MemoryManager.appendFacts('session-test', 'fact one');
    await MemoryManager.appendFacts('session-test', 'fact two');

    await expect(MemoryManager.getFacts('session-test')).resolves.toContain('fact one');
    await expect(MemoryManager.getFacts('session-test')).resolves.toContain('fact two');
  });
});
