/**
 * Core types for the AI Agent Tool-Use system.
 *
 * These types power the agentic loop: LLM calls with tool declarations,
 * receives tool_calls in response, executor runs them, results go back.
 */

// ─── Tool Declarations (sent to LLM) ────────────────────────────────────────

/** JSON Schema description of a tool, sent to LLM so it knows what's available. */
export interface ToolDeclaration {
  /** Unique tool name (e.g. 'wikipedia_search', 'read_url'). */
  name: string;
  /** Human-readable description of what the tool does. */
  description: string;
  /** JSON Schema describing the tool's parameters. */
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

// ─── Tool Calls & Results ────────────────────────────────────────────────────

/** A tool call requested by the LLM. */
export interface ToolCall {
  /** Provider-assigned ID for correlating call → result. */
  id: string;
  /** Name of the tool to execute. */
  name: string;
  /** Parsed arguments for the tool. */
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
}

// ─── Chat Messages (agentic loop context) ────────────────────────────────────

/** Extended message format supporting the full agentic conversation. */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Present when role=assistant and LLM wants to call tools. */
  toolCalls?: ToolCall[];
  /** Present when role=tool — correlates to a specific ToolCall.id. */
  toolCallId?: string;
}

// ─── LLM Response ────────────────────────────────────────────────────────────

/** Structured response from an LLM provider's generateWithTools() call. */
export interface LlmResponse {
  /** Text content from the LLM (may be empty if only tool_calls). */
  content: string;
  /** Tool calls requested by the LLM, if any. */
  toolCalls?: ToolCall[];
  /** Why the LLM stopped generating. */
  finishReason: 'stop' | 'tool_calls' | 'length' | 'error';
  /** Raw response object from the API for debugging purposes. */
  rawResponse?: any;
}

// ─── Tool Interface ──────────────────────────────────────────────────────────

/** Interface that every tool must implement. */
export interface ITool {
  /** The tool's declaration (name, description, parameters schema). */
  readonly declaration: ToolDeclaration;
  /** Execute the tool with the given arguments. Returns result as string. */
  execute(args: Record<string, unknown>): Promise<string>;
}
