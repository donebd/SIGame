import { GeneratorConfig, Base64Image, FileInfo } from '../types';
import { ILlmProvider } from './ILlmProvider';
import { BaseProvider } from './BaseProvider';
import { PromptBuilder } from '../PromptBuilder';
import type { ChatMessage, ToolDeclaration, LlmResponse, ToolCall } from '../tools/types';

/**
 * AnthropicProvider handles Claude models via the Anthropic Messages API.
 * Note: Anthropic does not support base64 image payloads in this integration —
 * generatePack() ignores base64Images and works text-only.
 */
export class AnthropicProvider extends BaseProvider implements ILlmProvider {
  private readonly endpoint = 'https://api.anthropic.com/v1/messages';
  private readonly defaultModel = 'claude-sonnet-5-6';

  private get headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }

  async generatePack(
    config: GeneratorConfig & { _researchFacts?: string },
    _base64Images: Base64Image[], // not supported by this provider
    filesList: FileInfo[]
  ): Promise<string> {
    const systemPrompt = PromptBuilder.buildPackGenerationSystemPrompt({
      roundsCount: config.roundsCount,
      includeFinalRound: config.includeFinalRound,
      themesCount: config.themesCount,
      questionsCount: config.questionsCount || 5,
      language: config.language,
      researchFacts: config._researchFacts,
      providerSuffix: 'Return ONLY a single JSON, no markdown.',
      disableAudio: config.disableAudio,
      disableVideo: config.disableVideo,
    });

    const userText = `Prompt: "${config.prompt}". Files loaded: ${JSON.stringify(filesList.map(f => f.name))}`;

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: { ...this.headers, 'x-api-key': config.apiKey },
      body: JSON.stringify({
        model: config.modelName || this.defaultModel,
        max_tokens: 4000,
        system: systemPrompt,
        messages: [{ role: 'user', content: userText }],
      }),
    });

    await this.assertOk(response, 'Claude');
    const data = await response.json();
    return data.content?.[0]?.text || '';
  }

  async generateRaw(config: GeneratorConfig, system: string, user: string, responseFormat?: 'text' | 'json'): Promise<string> {
    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: { ...this.headers, 'x-api-key': config.apiKey },
      body: JSON.stringify({
        model: config.modelName || this.defaultModel,
        max_tokens: 2000,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!response.ok) throw new Error(await response.text());
    const data = await response.json();
    return data.content?.[0]?.text || '';
  }

  async generateWithTools(
    config: GeneratorConfig,
    messages: ChatMessage[],
    tools: ToolDeclaration[],
  ): Promise<LlmResponse> {
    // Extract system prompt from messages (Anthropic uses top-level `system` field)
    const systemMsg = messages.find(m => m.role === 'system');
    const nonSystemMsgs = messages.filter(m => m.role !== 'system');

    // Map ChatMessage[] → Anthropic messages format
    const anthropicMessages: any[] = [];
    for (const msg of nonSystemMsgs) {
      if (msg.role === 'user') {
        anthropicMessages.push({ role: 'user' as const, content: msg.content });
        continue;
      }
      if (msg.role === 'assistant') {
        const content: any[] = [];
        if (msg.content) content.push({ type: 'text', text: msg.content });
        if (msg.toolCalls) {
          for (const tc of msg.toolCalls) {
            content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
          }
        }
        anthropicMessages.push({ role: 'assistant' as const, content });
        continue;
      }
      if (msg.role === 'tool') {
        const previous = anthropicMessages[anthropicMessages.length - 1];
        const block = { type: 'tool_result', tool_use_id: msg.toolCallId || '', content: msg.content };
        if (previous?.role === 'user' && Array.isArray(previous.content) && previous.content.every((c: any) => c.type === 'tool_result')) {
          previous.content.push(block);
        } else {
          anthropicMessages.push({ role: 'user' as const, content: [block] });
        }
        continue;
      }
      anthropicMessages.push({ role: 'user' as const, content: msg.content });
    }

    // Map ToolDeclaration[] → Anthropic tools format
    const anthropicTools = tools.map(t => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));

    const body: any = {
      model: config.modelName || this.defaultModel,
      max_tokens: 4000,
      messages: anthropicMessages,
    };
    if (systemMsg) {
      body.system = systemMsg.content;
    }
    if (anthropicTools.length > 0) {
      body.tools = anthropicTools;
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: { ...this.headers, 'x-api-key': config.apiKey },
      body: JSON.stringify(body),
    });
    await this.assertOk(response, 'Claude');
    const data = await response.json();

    // Parse Anthropic response: content[] can contain text and tool_use blocks
    let textContent = '';
    const toolCalls: ToolCall[] = [];

    if (data.content) {
      for (const block of data.content) {
        if (block.type === 'text') {
          textContent += block.text;
        }
        if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id,
            name: block.name,
            arguments: block.input || {},
          });
        }
      }
    }

    return {
      content: textContent,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason: data.stop_reason === 'tool_use' ? 'tool_calls'
        : data.stop_reason === 'max_tokens' ? 'length'
        : 'stop',
    };
  }
}

