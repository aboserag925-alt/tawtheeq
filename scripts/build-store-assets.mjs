// يولّد أصول جوجل بلاي: أيقونات maskable، صورة العرض 1024×500، ولقطات شاشة للموبايل 1080×1920
// التشغيل: npm run build && npm start في نافذة، ثم: node scripts/build-store-assets.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const base = process.env.APP_URL || 'http://localhost:8123/';
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

for (const size of [512, 192]) {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: size / 512 });
  await page.goto('file://' + path.join(root, 'icons', 'icon-maskable.html'));
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, 'icons', `icon-maskable-${size}.png`) });
  await page.close();
}

const fg = await browser.newPage({ viewport: { width: 1024, height: 500 } });
await fg.goto('file://' + path.join(root, 'store', 'feature-graphic.html'));
await fg.evaluate(() => document.fonts.ready);
await fg.screenshot({ path: path.join(root, 'store', 'feature-graphic.png') });
await fg.close();

// لقطات شاشة: 360×640 CSS × 3 = 1080×1920
const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'ar' });
const app = await ctx.newPage();
await app.goto(base);
await app.evaluate(() => document.fonts.ready);
await app.waitForTimeout(800);
await app.screenshot({ path: path.join(root, 'store', 'screenshot-editor.png') });
await app.click('[data-tab="source"]');
const pdfInput = app.locator('#panel-source input[type=file]').first();
await pdfInput.setInputFiles(path.join(root, 'tests', 'fixtures', 'sample-book.pdf'));
await app.waitForTimeout(6000);
await app.screenshot({ path: path.join(root, 'store', 'screenshot-book.png') });
await browser.close();
console.log('store assets built');
