import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';

test.use({ offline: true, locale: 'ru-RU' });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  await page.goto(pathToFileURL(resolve(process.env.SIGAME_RELEASE_DIR || 'dist', 'SIGame.html')).href);
  await expect(page.locator('#admin-ui')).toBeVisible();
  await page.click('#open-creator-btn');
  await expect(page.locator('#studio-welcome')).toBeVisible();
});

test('demo, explicit final, export, import and play work offline', async ({ page }) => {
  await page.click('#welcome-prompt-btn');
  await expect(page.locator('.studio-question-card')).toHaveCount(6);
  const download = page.waitForEvent('download');
  await page.click('#creator-export-btn');
  const buffer = await readFile(await (await download).path());
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file('content.xml')!.async('string');
  expect(xml).toContain('type="final"');
  expect(xml).toContain('answerOptions');
  page.once('dialog', dialog => dialog.accept());
  await page.setInputFiles('#welcome-import-file-input', { name: 'demo.siq', mimeType: 'application/zip', buffer });
  await expect(page.locator('#studio-pack-title')).toHaveValue('Разминка');
  await page.locator('.studio-question-card').nth(1).click();
  await expect(page.locator('#modal-card-options')).toHaveValue(/Венера.*Юпитер.*Сатурн/s);
  await expect(page.locator('#modal-card-options')).not.toHaveValue(/Юпитер: Юпитер/);
  await page.click('#modal-card-cancel');
  await page.click('#creator-play-btn');
  await expect(page.locator('#creator-studio-modal')).toBeHidden();
  await expect(page.locator('#game-package-name')).toContainText('Разминка');
});

test('cancel discards attachments, reload preserves saved files and names', async ({ page }) => {
  await page.click('#welcome-manual-btn');
  const first = page.locator('.studio-question-card').first();
  const image = { name: 'test.png', mimeType: 'image/png', buffer: await first.screenshot() };
  await first.click();
  await page.setInputFiles('#modal-q-file-input', image);
  await page.click('#modal-card-cancel');
  await first.click();
  await expect(page.locator('#modal-card-type')).toHaveValue('text');
  await page.setInputFiles('#modal-q-file-input', image);
  await page.fill('#modal-card-question', 'Что на снимке?');
  await page.fill('#modal-card-answer', 'Карточка вопроса');
  await page.click('#modal-card-save');
  await page.fill('#theme-name-input-0-0', 'Фото');
  await page.locator('#theme-name-input-0-0').blur();
  await expect(page.locator('#studio-pack-status')).toHaveText('Черновик сохранён');
  await page.reload();
  await page.click('#open-creator-btn');
  await expect(page.locator('#theme-name-input-0-0')).toHaveValue('Фото');
  await first.click();
  await expect(page.locator('#modal-q-file-chip')).toContainText('test.png');
  await page.click('#modal-card-cancel');
  const download = page.waitForEvent('download');
  await page.click('#creator-export-btn');
  const zip = await JSZip.loadAsync(await readFile(await (await download).path()));
  const images = zip.file(/^Images\/.*\.png$/);
  expect(images).toHaveLength(1);
  expect(await images[0].async('nodebuffer')).toEqual(image.buffer);
});

test('custom endpoint is editable, lack of evidence does not confirm an answer', async ({ page }) => {
  await page.selectOption('#provider-text', 'custom');
  await page.fill('#custom-endpoint', 'http://localhost:11434/v1');
  await page.click('#welcome-manual-btn');
  await page.locator('.studio-question-card').first().click();
  await page.fill('#modal-card-question', 'Сколько будет два плюс два?');
  await page.fill('#modal-card-answer', 'Пять');
  await page.click('#modal-card-factcheck');
  await expect(page.locator('#modal-card-factcheck-result')).toContainText('Не проверено');
});

test('switching providers clears credentials and endpoints, settings stay collapsed', async ({ page }) => {
  await expect(page.locator('#studio-advanced')).toBeHidden();
  await page.selectOption('#provider-text', 'custom');
  await page.fill('#custom-endpoint', 'http://localhost:11434/v1');
  await page.fill('#creator-api-key', 'example-local-key');
  await page.selectOption('#provider-text', 'openai');
  await expect(page.locator('#custom-endpoint')).toHaveValue('');
  await expect(page.locator('#creator-api-key')).toHaveValue('');
  await expect(page.locator('#creator-generation-mode')).toBeHidden();
  await page.fill('#creator-api-key', 'example-provider-key');
  await page.click('#clear-studio-keys');
  await expect(page.locator('#creator-api-key')).toHaveValue('');
  await page.click('#welcome-manual-btn');
  await expect(page.locator('#studio-generator')).toBeHidden();
  await page.click('#studio-toggle-generator');
  await expect(page.locator('#studio-generator')).toBeVisible();
});

test('custom one-shot accepts a keyless server and rejects a missing final', async ({ page }) => {
  const pack = {
    packageName: 'Литература', rounds: [{ roundName: 'Раунд', themes: [{
      themeName: 'Книги', questions: [{ score: 100, type: 'text', question: 'Автор «Войны и мира»?', answer: 'Лев Толстой' }],
    }] }],
  };
  await page.route('http://localhost:11434/v1/chat/completions', async route => {
    const request = route.request();
    expect(request.headers().authorization).toBeUndefined();
    expect(request.postData()).toContain('isFinal=true');
    await route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(pack) } }] } });
  });
  await page.selectOption('#provider-text', 'custom');
  await page.fill('#custom-endpoint', 'http://localhost:11434/v1');
  await page.fill('#creator-prompt-input', 'Литература');
  for (const part of ['rounds', 'themes', 'questions']) await page.fill(`#creator-${part}-count`, '1');
  await page.click('#studio-advanced > summary');
  await page.uncheck('#creator-use-research');
  await page.uncheck('#creator-use-reviewer');
  await page.selectOption('#creator-generation-mode', 'one-shot');
  await page.click('#creator-generate-btn');
  await expect(page.locator('#review-report-details')).toContainText('количество раундов');
});

test('adding a regular round keeps the final last', async ({ page }) => {
  await page.click('#welcome-prompt-btn');
  await page.getByRole('button', { name: '+ Добавить раунд', exact: true }).click();
  await expect(page.locator('#studio-round-tab-1')).toHaveText('Раунд 2');
  await expect(page.locator('#studio-round-tab-2')).toContainText('Финал');
});

test('a blank manual card opens for correction before play', async ({ page }) => {
  await page.click('#welcome-manual-btn');
  page.once('dialog', dialog => dialog.accept());
  await page.click('#creator-play-btn');
  await expect(page.locator('#modal-card-question')).toBeVisible();
  await expect(page.locator('#modal-card-answer')).toHaveValue('');
});

test('the offline TV screen starts from the same file', async ({ page }) => {
  await page.goto(page.url() + '?screen=game');
  await expect(page.locator('#game-screen')).toBeVisible();
});

test('switching UI language translates Creator Studio and opens an English demo pack', async ({ page }) => {
  await page.click('#studio-ui-lang-btn');
  await expect(page.locator('#welcome-prompt-btn')).toHaveText('Open demo pack');
  await expect(page.locator('#studio-welcome h2')).toHaveText('Create your first pack');
  await expect(page.locator('#creator-generate-btn')).toHaveText('Build demo pack');
  await expect(page.locator('#creator-close-btn')).toContainText('Close');
  await expect(page.locator('#studio-ui-lang-btn')).toHaveText('🌐 RU');
  await page.click('#welcome-prompt-btn');
  await expect(page.locator('#studio-pack-title')).toHaveValue('Warm-up');
  await expect(page.locator('#studio-pack-status')).toHaveText('Draft saved');
  await expect(page.locator('#studio-round-tab-0')).toHaveText('Round one');
  await expect(page.locator('#studio-round-tab-1')).toContainText('Final');
  await page.locator('.studio-question-card').nth(1).click();
  await expect(page.locator('#modal-card-title')).toContainText('Edit question');
  await expect(page.locator('#modal-card-save')).toHaveText('Save');
  await expect(page.locator('#modal-card-cancel')).toHaveText('Cancel');
  await page.click('#modal-card-cancel');
});
