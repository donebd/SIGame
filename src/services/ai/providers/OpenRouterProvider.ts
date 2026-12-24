import { GeneratorConfig, Base64Image, FileInfo } from '../types';
import { ILlmProvider } from './ILlmProvider';
import { BaseProvider } from './BaseProvider';
import { PromptBuilder } from '../PromptBuilder';
import { OpenAiProvider } from './OpenAiProvider';
import { DevLogger } from '../DevLogger';
import type { ChatMessage, ToolDeclaration, LlmResponse } from '../tools/types';

export class OpenRouterProvider extends BaseProvider implements ILlmProvider {
  private readonly defaultEndpoint = 'https://openrouter.ai/api/v1/chat/completions';
  private readonly defaultModel = 'google/gemini-3.5-flash-lite';

  private buildHeaders(apiKey: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://sigame',
      'X-Title': 'SIGame Creator Studio',
    };
  }

  private resolveEndpoint(config: GeneratorConfig): string {
    return config.customEndpoint
      ? `${config.customEndpoint.replace(/\/+$/, '')}/chat/completions`
      : this.defaultEndpoint;
  }

  async generatePack(
    config: GeneratorConfig & { _researchFacts?: string },
    _base64Images: Base64Image[],
    filesList: FileInfo[]
  ): Promise<string> {
    const systemPrompt = PromptBuilder.buildPackGenerationSystemPrompt({
      roundsCount: config.roundsCount,
      includeFinalRound: config.includeFinalRound,
      themesCount: config.themesCount,
      questionsCount: config.questionsCount || 5,
      language: config.language,
      researchFacts: config._researchFacts,
      disableAudio: config.disableAudio,
      disableVideo: config.disableVideo,
    });

    const userText = `User instructions: "${config.prompt}". Files uploaded: ${JSON.stringify(filesList.map(f => f.name))}`;

    const payload = {
      model: config.modelName || this.defaultModel,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userText },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.7,
    };
    DevLogger.log(config.sessionId, 'generatePack (OpenRouter) Payload', payload);

    const response = await fetch(this.resolveEndpoint(config), {
      method: 'POST',
      headers: this.buildHeaders(config.apiKey),
      body: JSON.stringify(payload),
    });

    await this.assertOk(response, 'OpenRouter');
    const data = await response.json();
    DevLogger.log(config.sessionId, 'generatePack (OpenRouter) Response', data);
    return data.choices?.[0]?.message?.content || '';
  }

  async generateRaw(config: GeneratorConfig, system: string, user: string, responseFormat?: 'text' | 'json'): Promise<string> {
    const body: any = {
      model: config.modelName || this.defaultModel,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
    // Do not force json_object here: reviewer prompts also legitimately
    // request top-level JSON arrays. The prompts and parser enforce JSON.
    const response = await fetch(this.resolveEndpoint(config), {
      method: 'POST',
      headers: this.buildHeaders(config.apiKey),
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(await response.text());
    const data = await response.json();
    return data.choices?.[0]?.message?.content || '';
  }

  async generateWithTools(
    config: GeneratorConfig,
    messages: ChatMessage[],
    tools: ToolDeclaration[],
  ): Promise<LlmResponse> {
    // OpenRouter uses OpenAI-compatible format
    const oaiMessages = messages.map(msg => {
      if (msg.role === 'tool') {
        return { role: 'tool' as const, tool_call_id: msg.toolCallId || '', content: msg.content };
      }
      if (msg.role === 'assistant' && msg.toolCalls?.length) {
        return {
          role: 'assistant' as const,
          content: msg.content || null,
          tool_calls: msg.toolCalls.map(tc => ({
            id: tc.id,
            type: 'function' as const,
            function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
          })),
        };
      }
      return { role: msg.role as 'system' | 'user' | 'assistant', content: msg.content };
    });

    const oaiTools = tools.map(t => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const body: any = {
      model: config.modelName || this.defaultModel,
      messages: oaiMessages,
      temperature: 0.4,
    };
    if (oaiTools.length > 0) {
      body.tools = oaiTools;
    }

    const response = await fetch(this.resolveEndpoint(config), {
      method: 'POST',
      headers: this.buildHeaders(config.apiKey),
      body: JSON.stringify(body),
    });
    
    DevLogger.log(config.sessionId, 'generateWithTools (OpenRouter) Payload', body);

    await this.assertOk(response, 'OpenRouter');
    const data = await response.json();
    
    DevLogger.log(config.sessionId, 'generateWithTools (OpenRouter) Response', data);

    // Reuse OpenAI response parser (same format)
    const result = OpenAiProvider.parseOpenAiToolResponse(data);
    result.rawResponse = data;
    return result;
  }
}

