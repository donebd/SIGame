// SIQ uses a key and a label. Studio also accepts plain labels from the generator.
export function optionParts(option: string, index: number): [string, string] {
  const match = /^([a-zа-яё0-9]{1,2}):\s*(.+)$/i.exec(option.trim());
  return match ? [match[1], match[2]] : [String(index + 1), option.trim()];
}

export function parseOptions(json: string): string[] {
  const options: unknown = JSON.parse(json);
  if (!Array.isArray(options) || !options.every(value => typeof value === 'string')) {
    throw new Error('Invalid answerOptions.json');
  }
  return options;
}
