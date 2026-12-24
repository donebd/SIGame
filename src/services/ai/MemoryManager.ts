export class MemoryManager {
  private static readonly localMemory = new Map<string, string>();

  static async appendFacts(sessionId: string, content: string): Promise<void> {
    if (!sessionId || !content) return;
    const current = this.localMemory.get(sessionId) || '';
    this.localMemory.set(sessionId, current ? `${current}\n\n${content}` : content);
    try {
      await fetch('/api/dev-memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, content }),
      });
    } catch (e) {
      // The production single-file build has no dev-server route. The local
      // map above remains the durable in-session fallback in that environment.
      console.warn('MemoryManager: using local fallback', e);
    }
  }

  static async getFacts(sessionId: string): Promise<string> {
    if (!sessionId) return '';
    try {
      const res = await fetch(`/api/dev-memory?sessionId=${encodeURIComponent(sessionId)}`);
      if (!res.ok) return this.localMemory.get(sessionId) || '';
      const data = await res.json();
      const content = data.content || '';
      if (content) this.localMemory.set(sessionId, content);
      return content || this.localMemory.get(sessionId) || '';
    } catch (e) {
      console.warn('MemoryManager: using local fallback', e);
      return this.localMemory.get(sessionId) || '';
    }
  }
}
