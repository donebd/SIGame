// SIQ uses a key and a label. Studio also accepts plain labels from the generator.
export function optionParts(option: string, index: number): [string, string] {
  const trimmed = option.trim();
  const match = /^([a-zа-яё0-9]{1,2}):\s*(.+)$/i.exec(trimmed);
  if (match) return [match[1], match[2].trim()];
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const left = trimmed.slice(0, colonIdx).trim();
    const right = trimmed.slice(colonIdx + 1).trim();
    if (left && left === right) return [left, right];
  }
  return [String(index + 1), trimmed];
}

export function parseOptions(json: string): string[] {
  const options: unknown = JSON.parse(json);
  if (!Array.isArray(options) || !options.every(value => typeof value === 'string')) {
    throw new Error('Invalid answerOptions.json');
  }
  return options;
}
