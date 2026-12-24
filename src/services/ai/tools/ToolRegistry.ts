import type { ITool, ToolDeclaration } from './types';

/**
 * Registry for agent tools. Handles registration, lookup, and execution dispatch.
 *
 * Usage:
 *   const registry = new ToolRegistry();
 *   registry.register(new WikipediaTool(cache));
 *   const declarations = registry.getDeclarations();          // for LLM
 *   const result = await registry.execute('wikipedia_search', { query: '...' });
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ITool>();

  /** Register a tool. Throws if a tool with the same name already exists. */
  register(tool: ITool): void {
    const name = tool.declaration.name;
    if (this.tools.has(name)) {
      throw new Error(`ToolRegistry: tool "${name}" is already registered`);
    }
    this.tools.set(name, tool);
  }

  /**
   * Get tool declarations for sending to the LLM.
   * @param filter - optional list of tool names to include. If undefined, returns all.
   */
  getDeclarations(filter?: string[]): ToolDeclaration[] {
    if (!filter) {
      return Array.from(this.tools.values()).map(t => t.declaration);
    }
    return filter
      .map(name => this.tools.get(name))
      .filter((t): t is ITool => t !== undefined)
      .map(t => t.declaration);
  }

  /**
   * Execute a tool by name with the given arguments.
   * @throws Error if the tool is not found.
   */
  async execute(name: string, args: Record<string, unknown>): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`ToolRegistry: unknown tool "${name}"`);
    }
    return tool.execute(args);
  }

  /** Check if a tool is registered. */
  has(name: string): boolean {
    return this.tools.has(name);
  }

  /** Get the number of registered tools. */
  get size(): number {
    return this.tools.size;
  }
}
