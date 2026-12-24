import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  buildSiqBytes,
  exportPackToFolderEntries,
  importPackFromFolderEntries,
  parseSiqBytes,
} from '@sigame/pack-core';

async function readFolderRecursive(rootDir: string, baseDir = rootDir, entries = new Map<string, Uint8Array>()): Promise<Map<string, Uint8Array>> {
  const items = await fs.readdir(baseDir, { withFileTypes: true });
  for (const item of items) {
    const fullPath = path.join(baseDir, item.name);
    if (item.isDirectory()) {
      await readFolderRecursive(rootDir, fullPath, entries);
    } else if (item.isFile()) {
      const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      entries.set(rel, new Uint8Array(await fs.readFile(fullPath)));
    }
  }
  return entries;
}

async function toFolder(siqPath: string, outputDir: string): Promise<void> {
  console.log(`Unpacking .siq package: ${siqPath} -> ${outputDir}...`);
  const bytes = new Uint8Array(await fs.readFile(siqPath));
  const { doc, warnings } = await parseSiqBytes(bytes, {
    fallbackName: path.basename(siqPath, path.extname(siqPath)),
  });

  const { entries, warnings: exportWarnings } = exportPackToFolderEntries(doc);
  const resolvedOut = path.resolve(outputDir);
  for (const [relPath, data] of entries.entries()) {
    const dest = path.resolve(resolvedOut, relPath);
    if (!dest.startsWith(resolvedOut + path.sep) && dest !== resolvedOut) {
      throw new Error(`Unsafe archive path skipped: ${relPath}`);
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data);
  }

  for (const w of [...warnings, ...exportWarnings]) {
    console.warn(`Warning: ${w}`);
  }
  const totalQ = doc.rounds.reduce((sum, r) => sum + r.themes.reduce((ts, t) => ts + t.questions.length, 0), 0);
  console.log(`Package Name: ${doc.meta.packageName}`);
  console.log(`Unpack completed successfully! Processed ${totalQ} questions.`);
}

async function toSiq(inputDir: string, siqPath: string): Promise<void> {
  console.log(`Packing folder: ${inputDir} -> .siq package: ${siqPath}...`);
  const entries = await readFolderRecursive(inputDir);
  const { doc, warnings } = await importPackFromFolderEntries(entries, path.basename(inputDir));
  for (const w of warnings) {
    console.warn(`Warning: ${w}`);
  }
  const bytes = await buildSiqBytes(doc);
  await fs.mkdir(path.dirname(siqPath), { recursive: true });
  await fs.writeFile(siqPath, bytes);
  console.log('Pack completed successfully!');
}

function printHelp(): void {
  console.log(`
SIGame SIQ <-> Folder Converter CLI Utility (powered by @sigame/pack-core)

Usage:
  npx ts-node --project scripts/tsconfig.json scripts/siq-converter.ts --to-folder <input.siq> <output_dir>
  npx ts-node --project scripts/tsconfig.json scripts/siq-converter.ts --to-siq <input_dir> <output.siq>

Options:
  --to-folder   Extracts binary .siq package to a lossless folder structure (with meta.json).
  --to-siq      Compiles a folder structure back into a binary .siq package.
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 3 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  const command = args[0];
  const source = path.resolve(args[1]);
  const destination = path.resolve(args[2]);

  try {
    if (command === '--to-folder') {
      await toFolder(source, destination);
    } else if (command === '--to-siq') {
      await toSiq(source, destination);
    } else {
      console.error(`Unknown option: ${command}`);
      printHelp();
      process.exit(1);
    }
  } catch (err) {
    console.error('Error during execution:', err);
    process.exit(1);
  }
}

void main();
