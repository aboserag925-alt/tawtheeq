import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('fresh offline install can open a new PDF without third-party traffic', async ({ page, context }) => {
  const outside = [];
  const origin = 'http://127.0.0.1:8123';
  context.on('request', request => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) outside.push(url.href);
  });
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 30000 }).toBe(true);
  // الملفات الأساسية تُخزَّن عند التثبيت، والكبيرة (cmaps وخطوط PDF وharfbuzz) تُكمَّل في الخلفية
  const missingOffline = () => page.evaluate(async () => {
    const keys = await caches.keys();
    const key = keys.find(k => k.startsWith('tawtheeq:') && k.includes(':build-'));
    if (!key) return ['cache missing'];
    const cache = await caches.open(key);
    const paths = ['ui/shell.js','ui/shell.css','js/book.js','js/textpdf.js','fonts/pdf/amiri-400.ttf','vendor/harfbuzzjs/harfbuzz.wasm','vendor/harfbuzzjs/harfbuzz-subset.wasm','vendor/pdfjs/pdf.min.mjs','vendor/pdfjs/pdf.worker.min.mjs','vendor/pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap','vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf'];
    const found = await Promise.all(paths.map(p => cache.match(new URL(p, document.baseURI).href)));
    return paths.filter((_, i) => !found[i]);
  });
  await expect.poll(missingOffline, { timeout: 60000 }).toEqual([]);
  await context.setOffline(true);
  try {
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await page.click('.tab[data-tab="source"]');
    await page.setInputFiles('#input-pdf', fileURLToPath(new URL('./fixtures/sample-book.pdf', import.meta.url)));
    await expect(page.locator('#text-layer span').first()).toBeVisible({timeout: 20000});
    await page.click('#btn-page-text');
    await expect.poll(async () => (await page.inputValue('#page-text-area')).length).toBeGreaterThan(60);
    expect(await page.inputValue('#page-text-area')).toContain('أدب');
    expect(outside).toEqual([]);
  } finally {
    await context.setOffline(false);
  }
});
