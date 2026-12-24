const { readFile, mkdir, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { resolve } = require('node:path');
const JSZip = require('jszip');
const { version } = require('../package.json');

async function testRelease() {
  const zip = await JSZip.loadAsync(await readFile(`SIGame-v${version}.zip`), { checkCRC32: true });
  const dir = resolve('test-results', 'release-' + version);
  await mkdir(dir, { recursive: true });
  for (const name of ['SIGame.html', 'mobile.html', 'README.txt', 'README.ru.txt', 'start-peer-server.bat', 'start-peer-server.sh']) {
    const entry = zip.file(name);
    if (!entry) throw new Error('Missing release file: ' + name);
    const data = await entry.async('nodebuffer');
    if (!data.length) throw new Error('Empty release file: ' + name);
    if (name.startsWith('README') && !data.includes(version)) throw new Error('Wrong version in ' + name);
    await writeFile(resolve(dir, name), data);
  }

  // The TV sync test needs a shared HTTP origin. Studio tests open the extracted file offline.
  const html = await readFile(resolve(dir, 'SIGame.html'));
  const server = createServer((request, response) => {
    if (request.url.split('?')[0] !== '/SIGame.html') return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const runner = spawn(process.execPath, [
      require.resolve('@playwright/test/cli'), 'test', '--workers=1', '--reporter=list', '--output=test-results/release-tests',
    ], {
      stdio: 'inherit',
      env: { ...process.env, SIGAME_BASE_URL: 'http://127.0.0.1:' + server.address().port, SIGAME_RELEASE_DIR: dir },
    });
    const [code] = await once(runner, 'exit');
    process.exitCode = code ?? 1;
  } finally {
    server.close();
  }
}

testRelease().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
