import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test.use({ locale: 'ru-RU', offline: true });

test('switching the preview preserves TV playback, pause, seek and answer state', async ({ page, context }) => {
  const url = pathToFileURL(resolve(process.env.SIGAME_RELEASE_DIR || 'dist', 'SIGame.html')).href;
  const tv = await context.newPage();
  const errors: string[] = [];
  for (const tab of [page, tv]) tab.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await tv.goto(url + '?screen=game');
  await tv.locator('#game-screen').click();
  const player = tv.locator('video#tv-video-player');
  const preview = page.locator('video#master-video-display');
  const eco = page.locator('#video-eco');
  const play = page.locator('#video-play-btn-small');
  const position = () => player.evaluate((v: HTMLVideoElement) => v.currentTime);
  test.skip(!await player.evaluate((v: HTMLVideoElement) => v.canPlayType('video/mp4; codecs="avc1.42E01E"')), 'Needs H.264');

  // Select just one example question, preserving the paths supplied by a directory picker.
  const dir = resolve('pack-examples/readme-pack-example/Round 2 - Video/Movies - 200');
  await page.locator('#folder-input').evaluate((input: HTMLInputElement) => {
    input.removeAttribute('webkitdirectory');
    input.removeAttribute('directory');
    input.addEventListener('change', () => {
      for (const f of input.files!) {
        Object.defineProperty(f, 'webkitRelativePath', { value: 'Pack/Video/Movies - 200/' + f.name });
      }
    }, true);
  });
  await page.setInputFiles('#folder-input', ['video.mp4', 'answerVideo.mp4', 'question.txt', 'answer.txt'].map(n => resolve(dir, n)));
  await page.locator('#grid-view .game-card').first().click();
  await expect(eco).not.toBeChecked();
  await expect(player).toHaveAttribute('src', /^blob:/);
  const original = await player.getAttribute('src');
  await player.evaluate(v => {
    for (const event of ['pause', 'emptied', 'seeking']) {
      v.addEventListener(event, () => v.setAttribute('data-interrupted', event));
    }
  });
  await play.click();
  await expect.poll(position).toBeGreaterThan(0.4);
  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    await tv.setViewportSize({ width, height });
    const frame = await player.boundingBox();
    const bar = await tv.locator('#tv-video-seek-bar').boundingBox();
    const scores = await tv.locator('#tv-scoreboard').boundingBox();
    expect(frame!.height).toBeGreaterThan(height * 0.4);
    expect(frame!.y + frame!.height).toBeLessThanOrEqual(bar!.y);
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(scores!.y);
  }
  await eco.check();
  await expect(preview).toBeHidden();
  await expect(preview).not.toHaveAttribute('src');
  const before = await position();
  await expect.poll(position).toBeGreaterThan(before + 0.5);
  await eco.uncheck();
  await expect(preview).toHaveJSProperty('paused', false);
  await expect(player).not.toHaveAttribute('data-interrupted');
  await expect(player).toHaveAttribute('src', original!);
  await play.click();
  await expect(player).toHaveJSProperty('paused', true);
  const paused = await position();
  await eco.check();
  await page.click('#video-seek-forward-10');
  await expect.poll(position).toBeCloseTo(paused + 10, 0);
  await eco.uncheck();
  await expect(preview).toHaveJSProperty('paused', true);
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(paused + 10, 0);
  await eco.check();
  await play.click();
  await expect.poll(position).toBeGreaterThan(paused + 10.3);
  await page.click('#show-answer-btn');
  await expect(player).not.toHaveAttribute('src', original!);
  await expect(player).toHaveJSProperty('paused', true);
  await expect(player).toBeVisible();
  await expect(preview).not.toHaveAttribute('src');
  await play.click();
  await expect.poll(position).toBeGreaterThan(0.3);
  await page.click('#admin-video-fullscreen-btn');
  await expect(tv.locator('body')).toHaveClass(/tv-is-fullscreen/);
  await page.click('#back-to-grid-btn');
  await expect(tv.locator('#tv-grid')).toBeVisible();
  await expect(tv.locator('body')).not.toHaveClass(/tv-is-fullscreen|tv-playing/);
  await expect(player).toHaveJSProperty('paused', true);
  expect(errors).toEqual([]);
});
