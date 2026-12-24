import type { GeneratorConfig, ProgressLogger } from './types';
import type { ChatMessage, LlmResponse } from './tools/types';
import type { ILlmProvider } from './providers/ILlmProvider';
import type { ToolRegistry } from './tools/ToolRegistry';

// ─── Public Types ────────────────────────────────────────────────────────────

/** Task definition for the agentic loop. */
export interface AgentTask {
  /** System prompt that defines the agent's behavior. */
  systemPrompt: string;
  /** User prompt — the actual task/question. */
  userPrompt: string;
  /** Optional filter: which tools the agent can use. undefined = all registered. */
  allowedTools?: string[];
  /** Safety limit on agentic loop iterations (default: 10). */
  maxSteps: number;
}

/** Result from a completed agentic run. */
export interface AgentResult {
  /** Final text content from the LLM. */
  content: string;
  /** How many loop iterations were used. */
  stepsUsed: number;
  /** Log of all tool calls for debugging/UI display and context preservation. */
  toolLog: Array<{ tool: string; args: unknown; resultPreview: string; fullResult?: string }>;
}

// ─── Orchestrator ────────────────────────────────────────────────────────────

/**
 * Generic agentic loop: LLM calls tools, gets results, continues until done.
 *
 * This is the core engine — it does NOT know about research, generation, or review.
 * You configure it by passing different tasks (system prompts + allowed tools).
 *
 * Usage:
 *   const orchestrator = new AgentOrchestrator(registry);
 *   const result = await orchestrator.run(provider, config, {
 *     systemPrompt: '...',
 *     userPrompt: 'Research topic X',
 *     allowedTools: ['wikipedia_search', 'web_search'],
 *     maxSteps: 12,
 *   });
 */
export class AgentOrchestrator {
  constructor(private readonly registry: ToolRegistry) {}

  async run(
    provider: ILlmProvider,
    config: GeneratorConfig,
    task: AgentTask,
    onProgress?: ProgressLogger,
  ): Promise<AgentResult> {
    const messages: ChatMessage[] = [
      { role: 'system', content: task.systemPrompt },
      { role: 'user',   content: task.userPrompt },
    ];
    const tools = this.registry.getDeclarations(task.allowedTools);
    const toolLog: AgentResult['toolLog'] = [];
    const log: ProgressLogger = onProgress || (() => {});

    for (let step = 0; step < task.maxSteps; step++) {
      let response: LlmResponse;
      try {
        response = await provider.generateWithTools(config, messages, tools);
      } catch (e: any) {
        log('❌', `Agent LLM call failed: ${e.message}`);
        // Return whatever we accumulated so far
        const lastContent = messages.filter(m => m.role === 'assistant').pop()?.content || '';
        return { content: lastContent, stepsUsed: step + 1, toolLog };
      }

      // No tool calls → LLM is done, return final text
      if (!response.toolCalls?.length) {
        if (!response.content || !response.content.trim()) {
          log('⚠️', `Agent returned no tools and empty content! Raw response: ${JSON.stringify(response).slice(0, 500)}`);
        }
        return { content: response.content || '', stepsUsed: step + 1, toolLog };
      }

      // Append assistant message (with its tool call requests)
      messages.push({
        role: 'assistant',
        content: response.content || '',
        toolCalls: response.toolCalls,
      });

      // Execute all tool calls in parallel
      const results = await Promise.all(
        response.toolCalls.map(async (tc) => {
          const argsPreview = JSON.stringify(tc.arguments).slice(0, 100);
          log('🔧', `Tool: ${tc.name}(${argsPreview})`);

          try {
            const result = await this.registry.execute(tc.name, tc.arguments);
            // Truncate tool results to prevent context window explosion
            const truncated = result.length > 5000
              ? result.slice(0, 5000) + `\n\n[... truncated, ${result.length} chars total]`
              : result;
            toolLog.push({
              tool: tc.name,
              args: tc.arguments,
              resultPreview: result.slice(0, 200),
              fullResult: truncated,
            });
            log('✅', `Tool ${tc.name}: got ${result.length} chars`);
            return { id: tc.id, content: truncated, isError: false };
          } catch (e: any) {
            log('⚠️', `Tool ${tc.name} failed: ${e.message}`);
            toolLog.push({
              tool: tc.name,
              args: tc.arguments,
              resultPreview: `ERROR: ${e.message}`,
            });
            return { id: tc.id, content: `Error: ${e.message}`, isError: true };
          }
        })
      );

      // Append tool results to conversation
      for (const r of results) {
        messages.push({ role: 'tool', toolCallId: r.id, content: r.content });
      }

      log('🔄', `Agent step ${step + 1}/${task.maxSteps}: ${response.toolCalls.length} tool(s) called`);
    }

    // Max steps reached — return the last assistant content
    log('⚠️', `Agent reached max steps (${task.maxSteps}), returning partial result`);
    const lastAssistant = messages.filter(m => m.role === 'assistant').pop();
    return {
      content: lastAssistant?.content || '',
      stepsUsed: task.maxSteps,
      toolLog,
    };
  }
}
