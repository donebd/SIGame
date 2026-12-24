import { GeneratorConfig, Base64Image, FileInfo } from '../types';
import { ILlmProvider } from './ILlmProvider';
import { BaseProvider } from './BaseProvider';
import { PromptBuilder } from '../PromptBuilder';
import { DevLogger } from '../DevLogger';
import type { ChatMessage, ToolDeclaration, LlmResponse, ToolCall } from '../tools/types';

/**
 * OpenAiProvider handles both the official OpenAI API and any OpenAI-compatible
 * endpoint (Ollama, custom local models, etc.) via `config.customEndpoint`.
 * The `custom` providerText variant simply instantiates this class — no separate class needed.
 */
export class OpenAiProvider extends BaseProvider implements ILlmProvider {
  private readonly defaultEndpoint = 'https://api.openai.com/v1/chat/completions';
  private readonly defaultModel = 'gpt-4o';
  private readonly defaultRawModel = 'gpt-4o-mini';

  async generatePack(
    config: GeneratorConfig & { _researchFacts?: string },
    base64Images: Base64Image[],
    filesList: FileInfo[]
  ): Promise<string> {
    const systemPrompt = PromptBuilder.buildPackGenerationSystemPrompt({
      roundsCount: config.roundsCount,
      includeFinalRound: config.includeFinalRound,
      themesCount: config.themesCount,
      questionsCount: config.questionsCount || 5,
      language: config.language,
      researchFacts: config._researchFacts,
      providerSuffix: 'Analyze attached images and reference exact filenames.',
      disableAudio: config.disableAudio,
      disableVideo: config.disableVideo,
    });

    const userContent: any[] = [];
    let promptText = `User instructions: "${config.prompt}".\n`;
    if (filesList.length > 0) {
      promptText += `Available user files for matching: ${JSON.stringify(filesList.map(f => f.name))}.\n`;
    }
    userContent.push({ type: 'text', text: promptText });

    base64Images.forEach(img => {
      userContent.push({ type: 'text', text: `Image below is from file: "${img.name}"` });
      userContent.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}` } });
    });

    const endpoint = this.resolveOpenAiEndpoint(config, this.defaultEndpoint);
    const payload = {
      model: config.modelName || this.defaultModel,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.7,
    };
    DevLogger.log(config.sessionId, 'generatePack (OpenAI) Payload', payload);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.buildAuthHeaders(config.apiKey),
      body: JSON.stringify(payload),
    });

    await this.assertOk(response, 'OpenAI');
    const data = await response.json();
    DevLogger.log(config.sessionId, 'generatePack (OpenAI) Response', data);
    return data.choices?.[0]?.message?.content || '';
  }

  async generateRaw(config: GeneratorConfig, system: string, user: string, responseFormat?: 'text' | 'json'): Promise<string> {
    const endpoint = this.resolveOpenAiEndpoint(config, this.defaultEndpoint);
    const body: any = {
      model: config.modelName || this.defaultRawModel,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
    // Do not force json_object here: reviewer prompts also legitimately
    // request top-level JSON arrays. The prompts and parser enforce JSON.
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.buildAuthHeaders(config.apiKey),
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
    const endpoint = this.resolveOpenAiEndpoint(config, this.defaultEndpoint);

    // Map ChatMessage[] → OpenAI messages format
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

    // Map ToolDeclaration[] → OpenAI tools format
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

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.buildAuthHeaders(config.apiKey),
      body: JSON.stringify(body),
    });
    
    // DETAILED LOGGING FOR DEBUGGING
    DevLogger.log(config.sessionId, 'generateWithTools (OpenAI) Payload', body);

    await this.assertOk(response, 'OpenAI');
    const data = await response.json();
    
    DevLogger.log(config.sessionId, 'generateWithTools (OpenAI) Response', data);

    const result = OpenAiProvider.parseOpenAiToolResponse(data);
    result.rawResponse = data;
    return result;
  }

  /**
   * Parse OpenAI-compatible response into our LlmResponse format.
   * Shared with OpenRouterProvider (same response shape).
   */
  static parseOpenAiToolResponse(data: any): LlmResponse {
    const choice = data.choices?.[0];
    const message = choice?.message;
    const content = message?.content || '';

    const toolCalls: ToolCall[] = [];
    if (message?.tool_calls) {
      for (const tc of message.tool_calls) {
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(tc.function.arguments); } catch { /* use empty */ }
        toolCalls.push({
          id: tc.id,
          name: tc.function.name,
          arguments: args,
        });
      }
    }

    const finishReason = choice?.finish_reason || 'stop';
    return {
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason: finishReason,
    };
  }
}

