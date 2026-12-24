import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverBin = path.resolve(__dirname, 'dist/index.js');

const PNG_1X1 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function parseToolJson(result) {
  const first = result.content?.[0];
  assert.ok(first && first.type === 'text', 'Expected text content');
  return JSON.parse(first.text);
}

async function runWithServer(extraArgs, fn) {
  const transport = new StdioClientTransport({
    command: 'node',
    args: [serverBin, ...extraArgs],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'sigame-smoke-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    await fn(client);
  } finally {
    await client.close();
  }
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sigame-mcp-smoke-'));
  try {
    const imgPath = path.join(tmpRoot, 'planet.png');
    await fs.writeFile(imgPath, PNG_1X1);

    // 1. Default mode: exactly 5 tools; media.embed & checkExternal enabled out of the box (SSRF-guarded)
    await runWithServer(['--allowed-roots', tmpRoot], async (client) => {
      const listed = await client.listTools();
      const names = listed.tools.map(t => t.name).sort();
      assert.deepEqual(names, ['changes', 'edit_pack', 'media', 'pack', 'read_pack']);

      const mediaTool = listed.tools.find(t => t.name === 'media');
      const actionEnum = mediaTool.inputSchema.properties.action.enum;
      assert.deepEqual(actionEnum, ['attach', 'remove', 'check', 'inspect', 'embed']);

      // Instructions reflect standard mode
      const instr = client.getInstructions() || '';
      assert.match(instr, /standard/i);

      // Sandbox rejects paths outside allowed root
      const escapeRes = await client.callTool({
        name: 'pack',
        arguments: { action: 'open', path: path.join(os.tmpdir(), 'outside-does-not-exist.siq') },
      });
      assert.equal(escapeRes.isError, true);
      assert.match(escapeRes.content[0].text, /Access denied/i);

      // Create warmup demo pack
      const created = parseToolJson(await client.callTool({
        name: 'pack',
        arguments: { action: 'create', preset: 'warmup_demo', language: 'ru', packageName: 'Smoke Pack' },
      }));
      assert.equal(created.revision, 1);
      assert.equal(created.counts.error, 0);
      const packId = created.packId;

      // Full pack read by default
      const readFull = parseToolJson(await client.callTool({
        name: 'read_pack',
        arguments: { packId },
      }));
      assert.equal(readFull.rounds.length, 2);
      const firstQId = readFull.rounds[0].themes[0].questions[0].id;
      const finalRoundId = readFull.rounds[1].id;

      // Attach PNG & inspect header dimensions
      const attachRes = parseToolJson(await client.callTool({
        name: 'media',
        arguments: { packId, action: 'attach', questionId: firstQId, slot: 'questionImage', filePath: 'planet.png' },
      }));
      assert.equal(attachRes.attached, true);

      const inspectRes = parseToolJson(await client.callTool({
        name: 'media',
        arguments: { packId, action: 'inspect', questionId: firstQId },
      }));
      assert.equal(inspectRes.assets.questionImage.width, 1);
      assert.equal(inspectRes.assets.questionImage.height, 1);

      // read_pack with includeImageThumbnail returns ImageContent block
      const thumbRes = await client.callTool({
        name: 'read_pack',
        arguments: { packId, questionId: firstQId, includeImageThumbnail: true },
      });
      assert.equal(thumbRes.content.some(c => c.type === 'image'), true);

      // SSRF guard blocks localhost URLs on check(checkExternal:true) and embed even in default mode
      await client.callTool({
        name: 'media',
        arguments: { packId, action: 'attach', questionId: firstQId, slot: 'answerImage', url: 'http://127.0.0.1:8080/secret.png' },
      });
      const checkExtRes = parseToolJson(await client.callTool({
        name: 'media',
        arguments: { packId, action: 'check', checkExternal: true },
      }));
      assert.equal(checkExtRes.externalChecks.length, 1);
      assert.equal(checkExtRes.externalChecks[0].ok, false);
      assert.ok(checkExtRes.counts.error >= 1);
      assert.ok(checkExtRes.issues.some(i => i.code === 'EXTERNAL_MEDIA_BLOCKED'));
      const embedRes = parseToolJson(await client.callTool({
        name: 'media',
        arguments: { packId, action: 'embed', questionId: firstQId, slot: 'answerImage' },
      }));
      assert.equal(embedRes.failed.length, 1);
      assert.match(embedRes.failed[0].error, /Blocked/i);
      await client.callTool({
        name: 'media',
        arguments: { packId, action: 'remove', questionId: firstQId, slot: 'answerImage' },
      });

      // Literal /pattern/flags query & substring round/theme fallback
      const litQuery = parseToolJson(await client.callTool({
        name: 'read_pack',
        arguments: { packId, query: '/(марс|юпитер)/i', round: 'первый', theme: 'косм' },
      }));
      assert.equal(litQuery.totalMatches, 2);

      // Invalid stage op must abort without storing a broken changeset
      const badStage = await client.callTool({
        name: 'edit_pack',
        arguments: {
          packId,
          mode: 'stage',
          ops: [{ kind: 'question', action: 'add', themeId: 't_missing', question: { score: 100, question: 'Q', answer: 'A' } }],
        },
      });
      assert.equal(badStage.isError, true);
      assert.match(badStage.content[0].text, /no changeset saved/i);
      const csListAfterBad = parseToolJson(await client.callTool({
        name: 'changes',
        arguments: { packId, action: 'list' },
      }));
      assert.equal(csListAfterBad.changesets.length, 0);

      // Stage edit + preview + apply + undo
      const staged = parseToolJson(await client.callTool({
        name: 'edit_pack',
        arguments: {
          packId,
          mode: 'stage',
          ops: [{
            kind: 'theme',
            action: 'add',
            roundId: finalRoundId,
            theme: {
              themeName: 'Наука',
              questions: [{ score: 1000, question: 'Формула воды?', answer: 'H2O' }],
            },
          }],
        },
      }));
      assert.ok(staged.changesetId);
      assert.equal(staged.issuesAreSimulated, true);
      assert.equal(staged.issues.length, staged.issuesDelta.after);

      const preview = parseToolJson(await client.callTool({
        name: 'changes',
        arguments: { packId, action: 'preview', changesetId: staged.changesetId },
      }));
      assert.equal(preview.errors.length, 0);

      const applied = parseToolJson(await client.callTool({
        name: 'changes',
        arguments: { packId, action: 'apply', changesetId: staged.changesetId },
      }));
      assert.equal(applied.appliedOpIds.length, 1);

      // Attach 2s WAV -> media.attach immediately populates durationSec in stats
      const sr = 8000, n = sr * 2;
      const wavBuf = Buffer.alloc(44 + n * 2);
      wavBuf.write('RIFF', 0); wavBuf.writeUInt32LE(36 + n * 2, 4); wavBuf.write('WAVEfmt ', 8);
      wavBuf.writeUInt32LE(16, 16); wavBuf.writeUInt16LE(1, 20); wavBuf.writeUInt16LE(1, 22);
      wavBuf.writeUInt32LE(sr, 24); wavBuf.writeUInt32LE(sr * 2, 28); wavBuf.writeUInt16LE(2, 32); wavBuf.writeUInt16LE(16, 34);
      wavBuf.write('data', 36); wavBuf.writeUInt32LE(n * 2, 40);
      const wavPath = path.join(tmpRoot, 'two-sec.wav');
      await fs.writeFile(wavPath, wavBuf);
      await client.callTool({
        name: 'media',
        arguments: { packId, action: 'attach', questionId: firstQId, slot: 'audio', filePath: 'two-sec.wav' },
      });
      const statsAfterWav = parseToolJson(await client.callTool({
        name: 'read_pack',
        arguments: { packId, view: 'stats' },
      }));
      assert.equal(statsAfterWav.stats.estimatedPlaytimeBreakdown.audioVideoSec, 2);

      // Renaming a round keeps issuesDelta fixed/added at 0/0 when issue targetId is unchanged
      const badNamePath = path.join(tmpRoot, 'fake.jpg');
      await fs.writeFile(badNamePath, PNG_1X1);
      await client.callTool({
        name: 'media',
        arguments: { packId, action: 'attach', questionId: firstQId, slot: 'answerImage', filePath: 'fake.jpg' },
      });
      const renamedRound = parseToolJson(await client.callTool({
        name: 'edit_pack',
        arguments: { packId, ops: [{ kind: 'round', action: 'update', roundId: readFull.rounds[0].id, roundName: 'Переименованный' }] },
      }));
      assert.equal(renamedRound.issuesDelta.fixed, 0);
      assert.equal(renamedRound.issuesDelta.added, 0);

      // Save to .siq copy & convert to lossless folder & re-open
      const outSiq = path.join(tmpRoot, 'smoke.siq');
      const saved = parseToolJson(await client.callTool({
        name: 'pack',
        arguments: { action: 'save', packId, format: 'siq', outputPath: outSiq },
      }));
      assert.equal(saved.saved, true);

      // Saving again without overwrite fails
      const dupSave = await client.callTool({
        name: 'pack',
        arguments: { action: 'save', packId, format: 'siq', outputPath: outSiq },
      });
      assert.equal(dupSave.isError, true);

      const badConvert = await client.callTool({
        name: 'pack',
        arguments: { action: 'convert', path: outSiq, outputPath: path.join(tmpRoot, 'wrong.siq') },
      });
      assert.equal(badConvert.isError, true);
      assert.match(badConvert.content[0].text, /archive extension/i);

      const outFolder = path.join(tmpRoot, 'smoke-folder');
      const converted = parseToolJson(await client.callTool({
        name: 'pack',
        arguments: { action: 'convert', path: outSiq, outputPath: outFolder, format: 'folder' },
      }));
      assert.equal(converted.converted, true);
      const packMetaText = await fs.readFile(path.join(outFolder, 'pack.meta.json'), 'utf8');
      assert.match(packMetaText, /Smoke Pack/);

      // Resources & prompts accessible
      const resources = await client.listResources();
      assert.ok(resources.resources.some(r => r.uri === 'sigame://schema/pack'));
      const prompts = await client.listPrompts();
      assert.ok(prompts.prompts.some(p => p.name === 'audit_and_fix_pack'));
    });

    // 2. --offline mode hides media.embed and rejects checkExternal
    await runWithServer(['--allowed-roots', tmpRoot, '--offline'], async (client) => {
      const listed = await client.listTools();
      const mediaTool = listed.tools.find(t => t.name === 'media');
      assert.deepEqual(mediaTool.inputSchema.properties.action.enum, [
        'attach', 'remove', 'check', 'inspect',
      ]);
      assert.match(client.getInstructions() || '', /offline/i);

      const created = parseToolJson(await client.callTool({
        name: 'pack',
        arguments: { action: 'create', preset: 'warmup_demo', language: 'ru' },
      }));
      const netCheckRes = await client.callTool({
        name: 'media',
        arguments: { packId: created.packId, action: 'check', checkExternal: true },
      });
      assert.equal(netCheckRes.isError, true);
      assert.match(netCheckRes.content[0].text, /--offline/);
    });

    console.log('MCP stdio smoke tests PASSED!');
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
