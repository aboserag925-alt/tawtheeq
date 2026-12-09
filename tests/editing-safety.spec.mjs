import { test, expect } from '@playwright/test';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname);
const fixture = (name) => path.join(dir, 'fixtures', name);

async function boot(page) {
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]', { timeout: 30_000 });
  await page.waitForTimeout(300);
}

async function openBook(page) {
  await page.click('.tab[data-tab="source"]');
  await page.setInputFiles('#input-pdf', fixture('sample-book.pdf'));
  await expect(page.locator('#text-layer span').first()).toBeVisible({ timeout: 20_000 });
}

const clipSizes = (page) => page.evaluate(async () => {
  const assets = window.__tawtheeq.project.assets;
  const ids = Object.keys(assets).filter((k) => k.startsWith('clip-'));
  return Promise.all(ids.map((id) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = assets[id].src;
  })));
});

test('crop is rendered from the PDF at high resolution, not screen pixels', async ({ page }) => {
  await boot(page);
  await openBook(page);
  await page.click('#btn-crop-mode');
  const r = await page.locator('#pdf-canvas').boundingBox();
  await page.mouse.move(r.x + 60, r.y + 120);
  await page.mouse.down();
  await page.mouse.move(r.x + 360, r.y + 300, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.clip')).toHaveCount(1);
  const [clip] = await clipSizes(page);
  // 300px on screen at zoom 1.2 is ~250pt of the page; at 300 dpi that is ~1040px.
  expect(clip.w).toBeGreaterThan(900);
  expect(clip.h / clip.w).toBeGreaterThan(0.5);
  expect(clip.h / clip.w).toBeLessThan(0.7);

  await page.click('#btn-whole-page');
  await expect(page.locator('#toast')).toContainText('أُضيفت الصفحة');
  const sizes = await clipSizes(page);
  expect(sizes[1].w).toBeGreaterThanOrEqual(2400);
});

test('cropping works with a finger on a phone', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await boot(page);
  await openBook(page);
  await page.click('#btn-crop-mode');
  const r = await page.locator('#pdf-canvas').boundingBox();
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const x0 = Math.max(r.x, 0) + 40;
  const y0 = r.y + 150;
  await touch('touchStart', x0, y0);
  for (let i = 1; i <= 10; i++) await touch('touchMove', x0 + i * 22, y0 + i * 14);
  await touch('touchEnd');
  await expect(page.locator('.clip')).toHaveCount(1);
  await expect(page.locator('#crop-rect')).toBeHidden();
  await context.close();
});

test('crop mode needs an open book first', async ({ page }) => {
  await boot(page);
  await page.click('.tab[data-tab="source"]');
  await page.click('#btn-crop-mode');
  await expect(page.locator('#toast')).toContainText('افتح كتابًا');
  await expect(page.locator('#btn-crop-mode')).not.toHaveClass(/is-on/);
});

test('deleting a page asks first', async ({ page }) => {
  await boot(page);
  await page.click('#btn-add-page');
  const count = () => page.evaluate(() => window.__tawtheeq.project.pages.length);
  expect(await count()).toBe(2);
  await page.click('#btn-del-page');
  await expect(page.locator('#confirm-dialog')).toBeVisible();
  await page.click('#confirm-cancel');
  expect(await count()).toBe(2);
  await page.click('#btn-del-page');
  await page.click('#confirm-ok');
  await expect.poll(count).toBe(1);
});

test('Backspace on a focused button does not delete the selected element', async ({ page }) => {
  await boot(page);
  const count = () => page.evaluate(() => window.__tawtheeq.project.pages[0].elements.length);
  const before = await count();
  await page.evaluate(() => {
    const app = window.__tawtheeq;
    app.editor.select(app.project.pages[0].elements[1].id);
  });
  await page.locator('#btn-dup-page').focus();
  await page.keyboard.press('Backspace');
  expect(await count()).toBe(before);
  // With focus back on the page, Delete still works.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Delete');
  expect(await count()).toBe(before - 1);
});
