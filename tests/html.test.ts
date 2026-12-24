import { escapeHtml } from '../src/utils/html';

describe('escapeHtml', () => {
  it('escapes markup and quote characters', () => {
    expect(escapeHtml(`<img src="x" onerror="alert('x')">`))
      .toBe('&lt;img src=&quot;x&quot; onerror=&quot;alert(&#39;x&#39;)&quot;&gt;');
  });
});
