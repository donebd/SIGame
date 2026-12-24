import { GeneratorConfig, Base64Image, FileInfo } from '../types';
import { ILlmProvider } from './ILlmProvider';
import { BaseProvider } from './BaseProvider';
import { PromptBuilder } from '../PromptBuilder';
import type { ChatMessage, ToolDeclaration, LlmResponse } from '../tools/types';

export class GeminiProvider extends BaseProvider implements ILlmProvider {
  async generatePack(
    config: GeneratorConfig & { _researchFacts?: string },
    base64Images: Base64Image[],
    filesList: FileInfo[]
  ): Promise<string> {
    const systemInstruction = PromptBuilder.buildPackGenerationSystemPrompt({
      roundsCount: config.roundsCount,
      includeFinalRound: config.includeFinalRound,
      themesCount: config.themesCount,
      questionsCount: config.questionsCount || 5,
      language: config.language,
      researchFacts: config._researchFacts,
      disableAudio: config.disableAudio,
      disableVideo: config.disableVideo,
    });

    const userMessageContent: any[] = [];
    let promptText = `User instructions: "${config.prompt}".\n`;
    if (filesList.length > 0) {
      promptText += `Available user uploaded files for matching: ${JSON.stringify(filesList.map(f => f.name))}.\n`;
    }
    userMessageContent.push({ text: promptText });

    base64Images.forEach(img => {
      userMessageContent.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
      userMessageContent.push({ text: `File above is named: "${img.name}"` });
    });

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.modelName || 'gemini-3.5-flash-lite'}:generateContent?key=${config.apiKey}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: userMessageContent }],
        systemInstruction: { parts: [{ text: systemInstruction }] },
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.7,
        },
        // NOTE: googleSearch tool is NOT added here because it conflicts with
        // responseMimeType: 'application/json'. Web search is handled separately
        // in ResearchAgent before this call.
      }),
    });

    await this.assertOk(response, 'Gemini');
    const data = await response.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  async generateRaw(config: GeneratorConfig, system: string, user: string, responseFormat?: 'text' | 'json'): Promise<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.modelName || 'gemini-3.5-flash-lite'}:generateContent?key=${config.apiKey}`;
    const generationConfig: any = {};
    if (responseFormat === 'json') {
      generationConfig.responseMimeType = 'application/json';
    }
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: user }] }],
        systemInstruction: { parts: [{ text: system }] },
        generationConfig,
      }),
    });
    if (!response.ok) throw new Error(await response.text());
    const data = await response.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  async generateWithTools(
    config: GeneratorConfig,
    messages: ChatMessage[],
    tools: ToolDeclaration[],
  ): Promise<LlmResponse> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.modelName || 'gemini-3.5-flash-lite'}:generateContent?key=${config.apiKey}`;

    // Extract system instruction from messages
    const systemMsg = messages.find(m => m.role === 'system');
    const nonSystemMsgs = messages.filter(m => m.role !== 'system');

    // Map our ChatMessage[] → Gemini contents format
    const contents: any[] = [];
    for (const msg of nonSystemMsgs) {
      if (msg.role === 'user') {
        contents.push({ role: 'user', parts: [{ text: msg.content }] });
        continue;
      }
      if (msg.role === 'assistant') {
        const parts: any[] = [];
        if (msg.content) parts.push({ text: msg.content });
        // Include function calls the assistant made
        if (msg.toolCalls) {
          for (const tc of msg.toolCalls) {
            parts.push({ functionCall: { name: tc.name, args: tc.arguments }, thoughtSignature: tc.thoughtSignature });
          }
        }
        contents.push({ role: 'model', parts });
        continue;
      }
      if (msg.role === 'tool') {
        const toolName = this.findToolName(messages, msg.toolCallId || '');
        const previous = contents[contents.length - 1];
        const part = { functionResponse: { name: toolName, response: { result: msg.content } } };
        if (previous?.role === 'user' && previous.parts?.some((p: any) => p.functionResponse)) {
          previous.parts.push(part);
        } else {
          // Gemini represents function responses as user content parts.
          contents.push({ role: 'user', parts: [part] });
        }
        continue;
      }
      contents.push({ role: 'user', parts: [{ text: msg.content }] });
    }

    // Map ToolDeclaration[] → Gemini functionDeclarations
    const geminiTools = tools.length > 0
      ? [{ functionDeclarations: tools.map(t => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })) }]
      : undefined;

    const body: any = {
      contents,
      generationConfig: { temperature: 0.4 },
    };
    if (systemMsg) {
      body.systemInstruction = { parts: [{ text: systemMsg.content }] };
    }
    if (geminiTools) {
      body.tools = geminiTools;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    await this.assertOk(response, 'Gemini');
    const data = await response.json();

    const candidate = data.candidates?.[0];
    const parts: any[] = candidate?.content?.parts || [];

    // Extract text and function calls from response parts
    let textContent = '';
    const toolCalls: LlmResponse['toolCalls'] = [];

    for (const part of parts) {
      if (part.text) {
        textContent += part.text;
      }
      if (part.functionCall) {
        toolCalls.push({
          id: `gemini_${Date.now()}_${toolCalls.length}`,
          name: part.functionCall.name,
          arguments: part.functionCall.args || {},
          thoughtSignature: part.thoughtSignature,
        });
      }
    }

    const finishReason = candidate?.finishReason;
    return {
      content: textContent,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : (finishReason === 'MAX_TOKENS' ? 'length' : 'stop'),
    };
  }

  /** Find tool name by toolCallId by searching previous assistant messages. */
  private findToolName(messages: ChatMessage[], toolCallId: string): string {
    for (const msg of messages) {
      if (msg.role === 'assistant' && msg.toolCalls) {
        const tc = msg.toolCalls.find(c => c.id === toolCallId);
        if (tc) return tc.name;
      }
    }
    return 'unknown';
  }
}

