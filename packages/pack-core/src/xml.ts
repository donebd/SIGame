export function escapeXml(unsafe: string): string {
  if (!unsafe) return '';
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

export function asArray<T>(item: T | T[] | undefined | null): T[] {
  if (item === undefined || item === null) return [];
  return Array.isArray(item) ? item : [item];
}

export function getXmlText(item: unknown): string {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string') return item;
  if (typeof item === 'number' || typeof item === 'boolean') return String(item);
  if (typeof item === 'object' && '#text' in item) {
    const text = (item as Record<string, unknown>)['#text'];
    if (text !== undefined && text !== null) return String(text);
  }
  return '';
}

export function extractExtraAttrs(
  node: unknown,
  knownKeys: ReadonlySet<string>
): Record<string, string> | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (!k.startsWith('@_')) continue;
    const attrName = k.slice(2);
    if (knownKeys.has(attrName)) continue;
    if (v !== undefined && v !== null) {
      extra[attrName] = String(v);
    }
  }
  return Object.keys(extra).length > 0 ? extra : undefined;
}

export function formatAttrs(attrs?: Record<string, string>): string {
  if (!attrs) return '';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (/^[a-zA-Z_:][\w:.-]*$/.test(k)) {
      parts.push(`${k}="${escapeXml(v)}"`);
    }
  }
  return parts.length > 0 ? ' ' + parts.join(' ') : '';
}

export function normalizeSearch(s: string): string {
  if (!s) return '';
  return s
    .trim()
    .toLowerCase()
    .normalize('NFC')
    .replace(/\s+/g, ' ');
}

export function sanitizeFileNameSegment(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').replace(/\.+$/g, '').trim();
  return cleaned || 'untitled';
}

export function isDirectMediaUrl(value: string): boolean {
  return /^(https?:\/\/|data:)/i.test(value.trim());
}

/**
 * Extracts raw direct child element XML slices from an XML element block
 * while preserving exact attributes/tags for lossless round-trips.
 */
export function extractRawTopLevelSection(xml: string, tagName: string): string | undefined {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selfClosing = new RegExp(`<${escaped}(?:\\s[^>]*)?\\/>`, 'i');
  const openTag = new RegExp(`<${escaped}(?:\\s[^>]*)?>`, 'i');
  const openMatch = openTag.exec(xml);
  if (!openMatch) {
    const sc = selfClosing.exec(xml);
    return sc ? sc[0] : undefined;
  }

  let depth = 1;
  let pos = openMatch.index + openMatch[0].length;
  const tagRegex = new RegExp(`<(\\/?)${escaped}(?:\\s[^>]*)?(\\/?)>`, 'gi');
  tagRegex.lastIndex = pos;

  let m: RegExpExecArray | null;
  while ((m = tagRegex.exec(xml)) !== null) {
    const isClosing = m[1] === '/';
    const isSelf = m[2] === '/';
    if (isSelf) continue;
    if (isClosing) {
      depth -= 1;
      if (depth === 0) {
        return xml.slice(openMatch.index, m.index + m[0].length);
      }
    } else {
      depth += 1;
    }
  }
  return undefined;
}
