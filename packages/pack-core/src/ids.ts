import { sha256Text } from './hash';

export class StableIdGenerator {
  private readonly used = new Set<string>();

  reserve(id: string): void {
    this.used.add(id);
  }

  deterministic(prefix: 'r' | 't' | 'q', seed: string): string {
    const digest = sha256Text(`${prefix}:${seed}`).slice(0, 10);
    let candidate = `${prefix}_${digest}`;
    let counter = 2;
    while (this.used.has(candidate)) {
      candidate = `${prefix}_${digest}_${counter++}`;
    }
    this.used.add(candidate);
    return candidate;
  }
}

let nonce = 0;

export function createEntityId(prefix: 'r' | 't' | 'q' | 'cs' | 'p'): string {
  nonce = (nonce + 1) % 1_000_000;
  const raw = `${prefix}:${Date.now()}:${nonce}:${Math.random()}`;
  return `${prefix}_${sha256Text(raw).slice(0, 10)}`;
}
