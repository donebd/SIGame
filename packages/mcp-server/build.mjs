import { build } from 'esbuild';
import { chmodSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outfile = resolve(__dirname, 'dist/index.js');

await build({
  entryPoints: [resolve(__dirname, 'src/index.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  // Inline @sigame/pack-core so @sigame/mcp-server can be distributed/published as a single npm package.
  // Keep Node runtime packages external so native/dynamic imports and peer versions resolve normally.
  external: [
    '@modelcontextprotocol/sdk',
    '@modelcontextprotocol/sdk/*',
    'fast-xml-parser',
    'jszip',
    'music-metadata',
    'zod',
  ],
  alias: {
    '@sigame/pack-core': resolve(__dirname, '../pack-core/src/index.ts'),
  },
  banner: {
    js: '#!/usr/bin/env node\n',
  },
  logLevel: 'info',
});

try {
  chmodSync(outfile, 0o755);
} catch {
  // Windows does not enforce POSIX executable bits.
}
