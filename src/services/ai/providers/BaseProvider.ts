/**
 * BaseProvider — shared utilities for all LLM providers.
 */

/**
 * Standalone export: extract the first complete JSON object from a string
 * using brace-counting. Usable without instantiating a provider.
 */
export function extractFirstJSON(text: string): string {
  const start = text.indexOf('{');
  if (start === -1) return '';
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\' && inString) { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return text.substring(start, i + 1); }
  }
  return '';
}

/**
 * Standalone export: extract the first complete JSON array from a string.
 * Fallback: if the LLM wraps the array in an object like { "issues": [...] },
 * extracts the first array-valued property.
 */
export function extractFirstArrayJSON(text: string): string {
  const start = text.indexOf('[');
  if (start !== -1) {
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (escaped) { escaped = false; continue; }
      if (ch === '\\' && inString) { escaped = true; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (ch === '[') depth++;
      else if (ch === ']') { depth--; if (depth === 0) return text.substring(start, i + 1); }
    }
  }

  // Fallback: extract array from a wrapper object like { "issues": [...] }
  const objJson = extractFirstJSON(text);
  if (objJson) {
    try {
      const obj = JSON.parse(objJson);
      if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
        for (const val of Object.values(obj)) {
          if (Array.isArray(val)) return JSON.stringify(val);
        }
      }
    } catch { /* ignore */ }
  }

  return '';
}

export abstract class BaseProvider {

  /**
   * Resolve the OpenAI-compatible endpoint from config.
   * - customEndpoint takes priority
   * - if apiKey starts with 'http' treat it as endpoint (legacy compat)
   * - otherwise fall back to the provided defaultUrl
   */
  protected resolveOpenAiEndpoint(
    config: { apiKey: string; customEndpoint?: string },
    defaultUrl: string
  ): string {
    if (config.customEndpoint) {
      return `${config.customEndpoint.replace(/\/+$/, '')}/chat/completions`;
    }
    if (config.apiKey.startsWith('http')) {
      return config.apiKey;
    }
    return defaultUrl;
  }

  /**
   * Build Authorization header only if the key is a real key (not a URL).
   */
  protected buildAuthHeaders(apiKey: string): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey && !apiKey.startsWith('http')) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    return headers;
  }

  protected async assertOk(response: Response, providerName: string): Promise<void> {
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`${providerName} API Error: ${response.status} - ${text}`);
    }
  }
}
