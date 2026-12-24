export class DevLogger {
  /**
   * Sends a log to the local Webpack Dev Server endpoint.
   * This is fire-and-forget; failures are silently ignored so it doesn't break production.
   */
  static log(sessionId: string | undefined, logType: string, content: string | object) {
    if (!sessionId) return;
    
    // Only run in development
    if (process.env.NODE_ENV !== 'development') return;

    try {
      fetch('/api/dev-log', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sessionId,
          logType,
          content: typeof content === 'string' ? content : JSON.stringify(content, null, 2),
        }),
      }).catch((err) => {
        console.error('DevLogger failed to send log:', err);
      });
    } catch (e) {
      // Ignore serialization errors
    }
  }
}
