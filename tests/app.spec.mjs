import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';

const dir = path.dirname(new URL(import.meta.url).pathname);
const fixture = (name) => path.join(dir, 'fixtures', name);

async function boot(page) {
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]', { timeout: 30_000 });
  await page.waitForTimeout(300);
}

function pngSize(file) {
  const buf = fs.readFileSync(file);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), magic: buf.subarray(1, 4).toString() };
}

test.describe('توثيق — النسخة الأولى', () => {
  test('يفتح ويعرض صفحة A4 عمودية', async ({ page }) => {
    await boot(page);
    await expect(page.locator('#canvas')).toBeVisible();
    await expect(page.locator('#page-label')).toContainText('صفحة');
    const ratio = await page.evaluate(() => {
      const c = document.getElementById('canvas');
      return c.height / c.width;
    });
    expect(ratio).toBeGreaterThan(1.35);
    expect(ratio).toBeLessThan(1.5);
  });

  test('تعديل العنوان يغيّر الصفحة فعليًا', async ({ page }) => {
    await boot(page);
    const before = await page.evaluate(() => document.getElementById('canvas').toDataURL());
    await page.evaluate(() => {
      const app = window.__tawtheeq;
      const bar = app.project.pages[0].elements.find((e) => e.type === 'bar');
      app.editor.select(bar.id);
    });
    await expect(page.locator('#inspector')).toBeVisible();
    await page.fill('#el-text', 'كسرى أنوشيروان لا يبقى في النار عند الشيعة');
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => document.getElementById('canvas').toDataURL());
    expect(after).not.toBe(before);
  });

  test('إضافة عناصر وحذفها وترتيب الطبقات', async ({ page }) => {
    await boot(page);
    const count0 = await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.length);
    await page.click('[data-add="quote"]');
    const count1 = await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.length);
    expect(count1).toBe(count0 + 1);
    await expect(page.locator('#el-type')).toHaveText('اقتباس');
    const z0 = await page.evaluate(() => window.__tawtheeq.editor.selected.z);
    await page.click('[data-layer="front"]');
    const z1 = await page.evaluate(() => window.__tawtheeq.editor.selected.z);
    expect(z1).toBeGreaterThan(z0);
    await page.click('[data-layer="del"]');
    const count2 = await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.length);
    expect(count2).toBe(count0);
  });

  test('سحب العنصر بالماوس يحرّكه', async ({ page }) => {
    await boot(page);
    const info = await page.evaluate(() => {
      const app = window.__tawtheeq;
      const target = app.project.pages[0].elements.find((e) => e.type === 'text');
      app.editor.select(target.id);
      const box = app.editor.boxes[target.id];
      const rect = document.getElementById('canvas').getBoundingClientRect();
      return { id: target.id, x: target.x, y: target.y, box, rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height } };
    });
    const scale = info.rect.w / 1240;
    const cx = info.rect.x + (info.box.x + info.box.w / 2) * scale;
    const cy = info.rect.y + (info.box.y + 20) * scale;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 60, { steps: 8 });
    await page.mouse.up();
    const moved = await page.evaluate((id) => {
      const el = window.__tawtheeq.project.pages[0].elements.find((e) => e.id === id);
      return { x: el.x, y: el.y };
    }, info.id);
    expect(moved.y).toBeGreaterThan(info.y + 20);
  });

  test('تصدير PNG بدقة مضاعفة', async ({ page }) => {
    await boot(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export-png')]);
    const file = await download.path();
    const { w, h, magic } = pngSize(file);
    expect(magic).toBe('PNG');
    expect(w).toBe(2480);
    expect(h).toBe(3508);
  });

  test('تصدير PDF متعدد الصفحات', async ({ page }) => {
    await boot(page);
    await page.click('#btn-add-page');
    await page.click('#btn-add-page');
    await expect(page.locator('#page-label')).toContainText('من ٣');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export-pdf')]);
    const file = await download.path();
    const buf = fs.readFileSync(file);
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = buf.toString('latin1');
    const pages = (text.match(/\/Type \/Page[^s]/g) || []).length;
    expect(pages).toBe(3);
    expect(text).toContain('/Count 3');
  });

  test('فتح PDF وعرض الصفحات واستخراج النص', async ({ page }) => {
    await boot(page);
    await page.click('.tab[data-tab="source"]');
    await page.setInputFiles('#input-pdf', fixture('sample-book.pdf'));
    await expect(page.locator('#pdf-pageinfo')).toContainText('صفحة ١');
    await expect(page.locator('#viewer-inner')).toBeVisible();
    await expect(page.locator('#text-layer span').first()).toBeVisible({ timeout: 20_000 });
    const spans = await page.locator('#text-layer span').count();
    expect(spans).toBeGreaterThan(3);
    await page.click('#btn-page-text');
    await expect(page.locator('#page-text-panel')).toBeVisible();
    await expect.poll(async () => (await page.inputValue('#page-text-area')).length, { timeout: 20_000 }).toBeGreaterThan(60);
    const text = await page.inputValue('#page-text-area');
    expect(text).toContain('أدب');
  });

  test('قص مقطع من الصفحة يحفظه في المقتطفات', async ({ page }) => {
    await boot(page);
    await page.click('.tab[data-tab="source"]');
    await page.setInputFiles('#input-pdf', fixture('sample-book.pdf'));
    await expect(page.locator('#viewer-inner')).toBeVisible();
    await page.click('#btn-crop-mode');
    const rect = await page.evaluate(() => {
      const r = document.getElementById('pdf-canvas').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    await page.mouse.move(rect.x + 60, rect.y + 120);
    await page.mouse.down();
    await page.mouse.move(rect.x + 320, rect.y + 300, { steps: 10 });
    await page.mouse.up();
    await expect(page.locator('.clip')).toHaveCount(1);
    await page.click('.clip__bar button:first-child');
    await expect.poll(async () => page.evaluate(() => window.__tawtheeq.project.pages[0].elements.filter((e) => e.type === 'image').length), { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
  });

  test('السكانر: تصحيح منظور وإضافة الصورة', async ({ page }) => {
    await boot(page);
    await page.click('.tab[data-tab="scanner"]');
    await page.setInputFiles('#input-scan-image', fixture('page-photo.jpg'));
    await expect(page.locator('#scancanvaswrap')).toBeVisible();
    await page.click('#btn-scan-apply');
    await page.waitForTimeout(800);
    const size = await page.evaluate(() => {
      const c = document.getElementById('scan-crop');
      return { w: c.width, h: c.height };
    });
    expect(size.w).toBeGreaterThan(100);
    expect(size.h).toBeGreaterThan(100);
    const blank = await page.evaluate(() => {
      const c = document.getElementById('scan-crop');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4000) sum += d[i];
      return sum === 0;
    });
    expect(blank).toBe(false);
    await page.click('#btn-scan-as-image');
    await expect.poll(async () => page.evaluate(() => window.__tawtheeq.project.pages[0].elements.filter((e) => e.type === 'image').length), { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
  });

  test('المشروع يُحفظ محليًا ويُستعاد بعد إعادة التحميل', async ({ page }) => {
    await boot(page);
    await page.fill('#project-name', 'كتاب الإمام الحسين');
    await page.waitForTimeout(1500);
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30_000 });
    await expect(page.locator('#project-name')).toHaveValue('كتاب الإمام الحسين');
  });

  test('PWA: مانيفست وservice worker', async ({ page }) => {
    await boot(page);
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
    await expect
      .poll(async () => page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        return !!reg;
      }), { timeout: 15_000 })
      .toBe(true);
    const manifest = await page.evaluate(async () => {
      const res = await fetch('./manifest.webmanifest');
      return res.json();
    });
    expect(manifest.dir).toBe('rtl');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  });

  test('يظهر على شاشة موبايل', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);
    await expect(page.locator('#canvas')).toBeVisible();
    await expect(page.locator('.tabs')).toBeVisible();
    const box = await page.locator('#canvas').boundingBox();
    expect(box.width).toBeLessThanOrEqual(390);
    expect(box.width).toBeGreaterThan(120);
  });
});
