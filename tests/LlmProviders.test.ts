import { AnthropicProvider } from '../src/services/ai/providers/AnthropicProvider';
import { GeminiProvider } from '../src/services/ai/providers/GeminiProvider';
import { OpenAiProvider } from '../src/services/ai/providers/OpenAiProvider';
import type { GeneratorConfig } from '../src/services/ai/types';

const config: GeneratorConfig = {
  providerText: 'openai', modelName: 'test-model', apiKey: 'test-key',
  providerImages: 'none', providerAudio: 'search', providerVideo: 'search',
  prompt: 'test', roundsCount: 1, themesCount: 1, questionsCount: 1, language: 'en',
};

function response(data: unknown): Response {
  return { ok: true, json: async () => data, text: async () => '' } as Response;
}

describe('LLM provider message contracts', () => {
  afterEach(() => {
    delete (global as any).fetch;
  });

  it('groups Anthropic tool results into one user message and uses the browser header', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response({ content: [{ type: 'text', text: 'done' }] }));
    (global as any).fetch = fetchMock;
    const provider = new AnthropicProvider();
    await provider.generateWithTools(config, [
      { role: 'user', content: 'search' },
      { role: 'assistant', content: '', toolCalls: [
        { id: 'a', name: 'one', arguments: {} }, { id: 'b', name: 'two', arguments: {} },
      ] },
      { role: 'tool', toolCallId: 'a', content: 'one result' },
      { role: 'tool', toolCallId: 'b', content: 'two result' },
    ], []);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('anthropic.com');
    expect((init?.headers as Record<string, string>)['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = JSON.parse(String(init?.body));
    expect(body.messages[2].role).toBe('user');
    expect(body.messages[2].content).toHaveLength(2);
  });

  it('sends Gemini function responses as grouped user parts', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response({ candidates: [{ content: { parts: [{ text: 'done' }] } }] }));
    (global as any).fetch = fetchMock;
    const provider = new GeminiProvider();
    await provider.generateWithTools({ ...config, providerText: 'gemini' }, [
      { role: 'user', content: 'search' },
      { role: 'assistant', content: '', toolCalls: [
        { id: 'a', name: 'one', arguments: {} }, { id: 'b', name: 'two', arguments: {} },
      ] },
      { role: 'tool', toolCallId: 'a', content: 'one result' },
      { role: 'tool', toolCallId: 'b', content: 'two result' },
    ], []);

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const toolMessage = body.contents[2];
    expect(toolMessage.role).toBe('user');
    expect(toolMessage.parts).toHaveLength(2);
    expect(toolMessage.parts[0].functionResponse).toBeDefined();
  });

  it('does not force OpenAI raw JSON responses to be objects', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response({ choices: [{ message: { content: '[]' } }] }));
    (global as any).fetch = fetchMock;
    await new OpenAiProvider().generateRaw(config, 'return an array', '[]', 'json');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.response_format).toBeUndefined();
  });
});
