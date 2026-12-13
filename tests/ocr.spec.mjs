import { test, expect } from '@playwright/test';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname);
const fixture = (name) => path.join(dir, 'fixtures', name);

async function boot(page) {
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]', { timeout: 30_000 });
  await page.waitForTimeout(300);
}

// يلتقط أي طلب لخارج التطبيق: القراءة يجب أن تتم بملفات التطبيق فقط
function trackExternal(page) {
  const external = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob')) external.push(req.url());
  });
  return external;
}

async function waitOcr(page) {
  await expect(page.locator('#ocr-dialog')).toBeVisible();
  await expect(page.locator('#ocr-use')).toBeEnabled({ timeout: 80_000 });
  return page.locator('#ocr-text').inputValue();
}

test.describe('التعرّف الضوئي على النص العربي (OCR)', () => {
  test('صفحة PDF مصوّرة بلا طبقة نص تُقرأ وتُضاف كاقتباس', async ({ page }) => {
    const external = trackExternal(page);
    await boot(page);
    await page.click('.tab[data-tab="source"]');
    await page.setInputFiles('#input-pdf', fixture('scanned-book.pdf'));
    await expect(page.locator('#viewer-inner[data-ready="1"]')).toBeVisible();
    await page.click('#btn-page-text');
    const text = await waitOcr(page);
    for (const word of ['الحمد لله رب العالمين', 'المحققين', 'التصحيف', 'الكتاب']) expect(text).toContain(word);
    // التشكيل محذوف افتراضيًا، والأسطر مدموجة في فقرات
    expect(text).not.toMatch(/[ً-ْ]/);
    expect(text.split('\n').length).toBeLessThan(12);
    // ترقيم عربي بدل اللاتيني
    expect(text).toContain('،');
    expect(text).not.toContain(',');
    // إبقاء أسطر الكتاب يعيد الترتيب دون قراءة جديدة
    await page.check('#ocr-keep-lines');
    expect((await page.locator('#ocr-text').inputValue()).split('\n').length).toBeGreaterThan(10);
    await page.uncheck('#ocr-keep-lines');

    const before = await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.length);
    await page.click('#ocr-use');
    await expect(page.locator('#ocr-dialog')).toBeHidden();
    const quote = await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.at(-1));
    expect(await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.length)).toBe(before + 1);
    expect(quote.type).toBe('quote');
    expect(quote.text).toContain('المحققين');
    expect(quote.origin.pdfPage).toBe(1);
    expect(quote.origin.ocr).toBe(true);
    // نص الـOCR لا يأخذ شارة «معدّل» عند تصحيحه
    expect(quote.origin.text).toBe('');
    expect(external).toEqual([]);
  });

  test('استخراج نص مقطع مقصوص من الكتاب', async ({ page }) => {
    await boot(page);
    await page.click('.tab[data-tab="source"]');
    await page.setInputFiles('#input-pdf', fixture('scanned-book.pdf'));
    await expect(page.locator('#viewer-inner[data-ready="1"]')).toBeVisible();
    await page.click('#btn-crop-mode');
    const rect = await page.evaluate(() => {
      const r = document.getElementById('pdf-canvas').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    // الفقرة الأولى تقريبًا
    await page.mouse.move(rect.x + rect.w * 0.08, rect.y + rect.h * 0.15);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.w * 0.92, rect.y + rect.h * 0.33, { steps: 10 });
    await page.mouse.up();
    await expect(page.locator('.clip')).toHaveCount(1);
    await page.locator('.clip__bar button', { hasText: 'استخراج النص' }).click();
    const text = await waitOcr(page);
    expect(text).toContain('الحمد لله');
    expect(text).not.toContain('المحققين');
    await page.click('#ocr-use');
    const quote = await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.at(-1));
    expect(quote.origin.assetId).toMatch(/^clip-/);
  });

  test('السكانر: استخراج نص الصورة بعد تصحيح المنظور', async ({ page }) => {
    await boot(page);
    await page.click('.tab[data-tab="scanner"]');
    await page.setInputFiles('#input-scan-image', fixture('page-photo.jpg'));
    await expect(page.locator('#scancanvaswrap')).toBeVisible();
    await page.click('#btn-scan-apply');
    await page.click('#btn-scan-ocr');
    const text = await waitOcr(page);
    expect(text).toContain('باب في آداب الطلب');
    await page.click('#ocr-use');
    await expect(page.locator('#panel-editor')).toHaveClass(/is-active/);
  });

  test('الإغلاق أثناء القراءة يلغيها، والقراءة تعمل أوفلاين', async ({ page, context }) => {
    await boot(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (navigator.serviceWorker.controller) return;
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
        setTimeout(resolve, 5000);
      });
    });
    // ملفات الـ OCR الكبيرة تُخزَّن في الخلفية بعد تثبيت التطبيق، لا أثناء فتحه
    const cachedOcr = () => page.evaluate(async () => {
      const keys = await caches.keys();
      const cache = await caches.open(keys.find((k) => k.startsWith('tawtheeq:')));
      return (await cache.keys()).map((r) => r.url).filter((u) => u.includes('vendor/tesseract/')).length;
    });
    await expect.poll(cachedOcr, { timeout: 60000 }).toBeGreaterThanOrEqual(5);
    await context.setOffline(true);
    try {
      await page.reload();
      await page.waitForSelector('body[data-ready="1"]', { timeout: 30_000 });
      await page.click('.tab[data-tab="source"]');
      await page.setInputFiles('#input-page-image', fixture('page-photo.jpg'));
      await expect(page.locator('#viewer-inner')).toBeVisible();
      await page.click('#btn-page-text');
      await expect(page.locator('#ocr-dialog')).toBeVisible();
      await page.click('#ocr-close');
      await expect(page.locator('#ocr-dialog')).toBeHidden();
      await page.click('#btn-page-text');
      const text = await waitOcr(page);
      expect(text).toContain('الصفحة');
    } finally {
      await context.setOffline(false);
    }
  });
});
