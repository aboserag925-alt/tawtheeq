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

  test('صفحة PDF العربية تُرسم بحروف متصلة داخل الواجهة RTL', async ({ page }) => {
    await boot(page);
    await page.click('.tab[data-tab="source"]');
    await page.setInputFiles('#input-pdf', fixture('sample-book.pdf'));
    await expect(page.locator('#text-layer span').first()).toBeVisible({ timeout: 20_000 });
    // pdf.js draws glyph by glyph; an inherited RTL canvas direction shifts every Arabic glyph.
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('pdf-canvas')).direction)).toBe('ltr');
    // Same page drawn on a detached canvas (always LTR) must match the on-screen render.
    const diff = await page.evaluate(async () => {
      const pdfdoc = await import('/js/pdfdoc.js');
      const shown = document.getElementById('pdf-canvas');
      const ref = document.createElement('canvas');
      await pdfdoc.renderPdfPage({ canvas: ref });
      const a = shown.getContext('2d').getImageData(0, 0, shown.width, shown.height).data;
      const b = ref.getContext('2d').getImageData(0, 0, ref.width, ref.height).data;
      if (a.length !== b.length) return 1;
      let bad = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 48) bad++;
      return bad / (a.length / 4);
    });
    expect(diff).toBeLessThan(0.002);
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

  // الاختبار ده بيقارن صورة التصدير نفسها بالرسم المتوقع للنص في نفس الخط:
  // لو الكانفس سقط على خط النظام (fallback) الشكل بيختلف تمامًا والفرق بيبقى كبير.
  test('عرض كلمة «الحمد» في التصدير مطابق لمقاييس الخط نفسه — لكل الخطوط', async ({ page }) => {
    await boot(page);
    const results = {};
    for (const font of ['Amiri', 'Cairo', 'serif']) {
      results[font] = await page.evaluate(async ({ font }) => {
        const { renderToCanvas } = await import('/js/render.js');
        const { ensureFonts } = await import('/js/fonts.js');
        await ensureFonts();
        const word = 'الحمد';
        const pageObj = { bg: '#ffffff', elements: [{ id: 't', type: 'text', x: 20, y: 20, w: 1000, text: word, size: 100, lineHeight: 1.8, align: 'right', color: '#000000', font, padding: 4 }] };
        const c = renderToCanvas(pageObj, {}, 1);
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let minX = 1e9;
        let maxX = -1;
        for (let y = 0; y < c.height; y++) {
          for (let x = 0; x < c.width; x++) {
            const i = (y * c.width + x) * 4;
            const g = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
            if (g < 128) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
          }
        }
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = `400 100px ${font}, serif`;
        return { inkW: maxX - minX + 1, advance: ctx.measureText(word).width };
      }, { font });
    }
    for (const font of ['Amiri', 'Cairo']) {
      const r = results[font];
      expect(r.inkW, `حبر ${font}`).toBeGreaterThan(0.8 * r.advance);
      expect(r.inkW, `حبر ${font}`).toBeLessThan(1.02 * r.advance);

    }
    // Amiri أضيق بكتير من خط النظام: لو حصل سقوط صامت الكلمة تطلع أعرض بـ ٧٠٪ تقريبًا
    expect(Math.abs(results.Amiri.inkW - results.serif.inkW)).toBeGreaterThan(0.2 * results.Amiri.inkW);
    // «الحمد» مشكّلة في Amiri = 1.336em؛ لو الحروف اتفكّت العرض يزيد أكتر من كده بكتير
    expect(results.Amiri.advance).toBeGreaterThan(1.25 * 100);
    expect(results.Amiri.advance).toBeLessThan(1.45 * 100);
  });

  test('صورة التصدير مطابقة للنص المتوقع في نفس الخط (تشكيل عربي)', async ({ page }) => {
    await boot(page);
    const WORD = 'الحمد';
    const refs = {};
    for (const font of ['Amiri', 'Cairo']) {
      await page.evaluate(({ font, WORD }) => {
        const old = document.getElementById('ref');
        if (old) old.remove();
        const d = document.createElement('div');
        d.id = 'ref';
        d.textContent = WORD;
        d.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#fff;color:#000;direction:rtl;display:inline-block;padding:10px;' +
          `font-family:${font}, serif;font-size:100px;line-height:1.6;white-space:nowrap`;
        document.body.appendChild(d);
      }, { font, WORD });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(200);
      refs[font] = (await page.locator('#ref').screenshot()).toString('base64');
    }
    const res = await page.evaluate(async ({ refs, WORD }) => {
      const { renderToCanvas } = await import('/js/render.js');
      const { ensureFonts } = await import('/js/fonts.js');
      await ensureFonts();
      const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
      const bbox = (img) => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data;
        let minX = 1e9;
        let maxX = -1;
        let minY = 1e9;
        let maxY = -1;
        for (let y = 0; y < c.height; y++) {
          for (let px = 0; px < c.width; px++) {
            const i = (y * c.width + px) * 4;
            const g = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
            if (g < 128) {
              if (px < minX) minX = px;
              if (px > maxX) maxX = px;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        return { minX, maxX, minY, maxY };
      };
      const norm = (img, size = 220) => {
        const b = bbox(img);
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, size, size);
        const w = b.maxX - b.minX + 1;
        const h = b.maxY - b.minY + 1;
        const s = Math.min(size / w, size / h) * 0.95;
        x.drawImage(img, b.minX, b.minY, w, h, (size - w * s) / 2, (size - h * s) / 2, w * s, h * s);
        return x.getImageData(0, 0, size, size).data;
      };
      const mae = (a, b) => {
        let sum = 0;
        for (let i = 0; i < a.length; i += 4) {
          const g1 = a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114;
          const g2 = b[i] * 0.299 + b[i + 1] * 0.587 + b[i + 2] * 0.114;
          sum += Math.abs(g1 - g2);
        }
        return sum / (a.length / 4);
      };
      const exportImg = async (font) => {
        const pageObj = { bg: '#ffffff', elements: [{ id: 't', type: 'text', x: 20, y: 20, w: 1000, text: WORD, size: 100, lineHeight: 1.8, align: 'right', color: '#000000', font, padding: 4 }] };
        return load(renderToCanvas(pageObj, {}, 1).toDataURL('image/png'));
      };
      const domAmiri = norm(await load('data:image/png;base64,' + refs['Amiri']));
      const domCairo = norm(await load('data:image/png;base64,' + refs['Cairo']));
      return {
        amiri: mae(norm(await exportImg('Amiri')), domAmiri),
        cairo: mae(norm(await exportImg('Cairo')), domCairo),
        fallback: mae(norm(await exportImg('__tawtheeq_missing_font__')), domAmiri),
      };
    }, { refs, WORD });
    expect(res.amiri, 'تصدير Amiri مقابل الرسم المتوقع').toBeLessThan(8);
    expect(res.cairo, 'تصدير Cairo مقابل الرسم المتوقع').toBeLessThan(8);
    expect(res.fallback, 'خط النظام لازم يبان مختلف').toBeGreaterThan(15);
  });

  test('التصدير يرفض خط غائب بدل ما يسقط على خط النظام', async ({ page }) => {
    await boot(page);
    const msg = await page.evaluate(async () => {
      const { pageToPng } = await import('/js/export.js');
      const pageObj = { bg: '#ffffff', elements: [{ id: 't', type: 'text', x: 10, y: 10, w: 200, text: 'لا إله إلا الله', size: 24, font: 'NoSuchFontXYZ' }] };
      try {
        await pageToPng(pageObj, () => null, 1);
        return 'no-throw';
      } catch (err) {
        return String(err && err.message);
      }
    });
    expect(msg).toContain('font-missing');
  });

  test('الخطوط محمّلة قبل الرسم ولا سقوط صامت لخط النظام', async ({ page }) => {
    await boot(page);
    const check = await page.evaluate(async () => {
      const { ensureFonts, fontAvailable, fontActive } = await import('/js/fonts.js');
      await ensureFonts();
      return {
        amiri: fontAvailable('Amiri'),
        amiriBold: fontAvailable('Amiri', true),
        cairo: fontAvailable('Cairo'),
        cairoBold: fontAvailable('Cairo', true),
        amiriActive: fontActive('Amiri'),
        bogusActive: fontActive('NoSuchFontXYZ'),
      };
    });
    expect(check.amiri).toBe(true);
    expect(check.amiriBold).toBe(true);
    expect(check.cairo).toBe(true);
    expect(check.cairoBold).toBe(true);
    expect(check.amiriActive, 'Amiri هو الخط المستخدم فعلًا').toBe(true);
    expect(check.bogusActive, 'خط غير موجود لازم يبان غير مستخدم').toBe(false);
  });

  test('التصدير يشتغل مع كل خطوط القائمة', async ({ page }) => {
    await boot(page);
    for (const font of ['Amiri', 'Cairo', 'serif']) {
      await page.evaluate((f) => {
        const app = window.__tawtheeq;
        app.project.pages[0].elements.forEach((el) => {
          if (el.type === 'text' || el.type === 'bar' || el.type === 'quote') el.font = f;
        });
        app.editor.render();
      }, font);
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export-png')]);
      const file = await download.path();
      const { w, h } = pngSize(file);
      expect(w, font).toBe(2480);
      expect(h, font).toBe(3508);
    }
  });


  test('يفتح ويصدّر وإحنا أوفلاين (service worker)', async ({ page, context }) => {
    await boot(page);
    await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return;
      await navigator.serviceWorker.ready;
      if (navigator.serviceWorker.controller) return;
      await new Promise((resolve) => {
        const done = () => resolve();
        navigator.serviceWorker.addEventListener('controllerchange', done, { once: true });
        setTimeout(done, 5000);
      });
    });
    await page.waitForTimeout(500);
    await context.setOffline(true);
    try {
      await page.reload();
      await page.waitForSelector('body[data-ready="1"]', { timeout: 30_000 });
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export-png')]);
      const file = await download.path();
      const { w, h } = pngSize(file);
      expect(w).toBe(2480);
      expect(h).toBe(3508);
      await expect(page.locator('#canvas')).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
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
