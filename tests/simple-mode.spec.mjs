import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';

const dir = path.dirname(new URL(import.meta.url).pathname);
const fixture = (name) => path.join(dir, 'fixtures', name);

// زائر جديد: بلا أي تخزين سابق
test.use({ storageState: { cookies: [], origins: [] } });

async function open(page) {
  await page.goto('/index.html');
  await page.waitForSelector('#simple[data-ready="1"]');
}

async function dragRect(page, from, to) {
  const box = await page.locator('#s-view-inner').boundingBox();
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * ((from[0] + to[0]) / 2), box.y + box.height * ((from[1] + to[1]) / 2), { steps: 4 });
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 4 });
  await page.mouse.up();
}

async function visibleButtons(page) {
  return page.locator('#simple .sbtn:visible').count();
}

test.describe('الوضع المبسّط', () => {
  test('الزائر الجديد يرى ثلاث خطوات بزر واحد، والتطبيق الكامل مخفي', async ({ page }) => {
    await open(page);
    await expect(page.locator('#simple')).toBeVisible();
    await expect(page.locator('.appbar')).toBeHidden();
    await expect(page.locator('#panel-editor')).toBeHidden();
    await expect(page.locator('#s-step-1 h1')).toHaveText('افتح الكتاب');
    expect(await visibleButtons(page)).toBe(1);
    // لا حروف لاتينية في الواجهة الظاهرة
    const text = await page.locator('#simple').innerText();
    expect(text).not.toMatch(/[A-Za-z]/);
  });

  test('كتاب PDF ← مربع ← وثيقة PDF مقاس A4 بصفحة واحدة', async ({ page }) => {
    await open(page);
    await page.setInputFiles('#s-file', fixture('sample-book-2.pdf'));
    await expect(page.locator('#s-step-2')).toBeVisible();
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    expect(await visibleButtons(page)).toBe(1);
    await expect(page.locator('#s-next')).toHaveAttribute('aria-disabled', 'true');

    // بدون مربع: لا ينتقل، ويقول ماذا يفعل (الزر يبدو باهتًا لكنه يستجيب للضغط)
    await page.click('#s-next', { force: true });
    await expect(page.locator('#s-mark-status')).toContainText('اسحب');
    await expect(page.locator('#s-step-2')).toBeVisible();

    // صفحة تالية ثم مربع
    await expect(page.locator('#s-pager')).toBeVisible();
    await expect(page.locator('#s-page-total')).toHaveText('٢');
    await page.click('#s-next-page');
    await expect(page.locator('#s-page-input')).toHaveValue('٢');
    await dragRect(page, [0.15, 0.2], [0.85, 0.45]);
    await expect(page.locator('#s-rect')).toBeVisible();
    await expect(page.locator('#s-next')).toHaveAttribute('aria-disabled', 'false');
    await page.click('#s-next');

    await expect(page.locator('#s-step-3')).toBeVisible();
    await expect(page.locator('#s-preview canvas')).toBeVisible();
    expect(await visibleButtons(page)).toBe(1);

    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#s-export')]);
    // بعض نسخ Chromium المجرّدة (headless shell) تعيد «download» بدل الاسم العربي؛ نتحقق من الاسم في التطبيق نفسه
    const suggested = download.suggestedFilename();
    const realName = suggested === 'download'
      ? await page.evaluate(() => globalThis.__tawtheeqSimple.state.filename)
      : suggested;
    expect(realName).toMatch(/\.pdf$/);
    const file = await download.path();
    const pdf = fs.readFileSync(file).toString('latin1');
    expect(pdf.startsWith('%PDF')).toBe(true);
    expect((pdf.match(/\/Type\s*\/Page\b/g) || []).length).toBe(1);
    const mb = pdf.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
    expect(mb).not.toBeNull();
    expect(Math.round(Number(mb[1]))).toBe(595);
    expect(Math.round(Number(mb[2]))).toBe(842);
    await expect(page.locator('#s-export-status')).toContainText('تم');

    // رجوع خطوة يحتفظ بالمربع
    await page.click('#s-back');
    await expect(page.locator('#s-step-2')).toBeVisible();
    await expect(page.locator('#s-rect')).toBeVisible();
  });

  test('صورة صفحة على شاشة موبايل', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await open(page);
    const btn = await page.locator('#s-open').boundingBox();
    expect(btn.height).toBeGreaterThanOrEqual(56);
    await page.setInputFiles('#s-file', fixture('page-photo.jpg'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    await expect(page.locator('#s-pager')).toBeHidden();
    // كل شيء داخل عرض الشاشة
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await dragRect(page, [0.1, 0.1], [0.9, 0.5]);
    await page.click('#s-next');
    await expect(page.locator('#s-step-3')).toBeVisible();
    await expect(page.locator('#s-preview canvas')).toBeVisible();
    await ctx.close();
  });

  test('الأدوات المتقدمة خلف رابط، والاختيار يُحفظ، والعودة ممكنة', async ({ page }) => {
    await open(page);
    await page.click('#s-advanced');
    await expect(page.locator('#simple')).toBeHidden();
    await expect(page.locator('.appbar')).toBeVisible();
    await page.waitForSelector('body[data-ready="1"]');
    await expect(page.locator('#canvas')).toBeVisible();
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await expect(page.locator('#simple')).toBeHidden();
    await page.click('#btn-simple-mode');
    await expect(page.locator('#simple')).toBeVisible();
    await page.reload();
    await expect(page.locator('#simple')).toBeVisible();
  });

  test('زر الرجوع في المتصفح/الموبايل يرجع خطوة، و«مقطع آخر» يرجع لنفس الصفحة', async ({ page }) => {
    await open(page);
    await page.setInputFiles('#s-file', fixture('sample-book-2.pdf'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    await dragRect(page, [0.15, 0.2], [0.85, 0.45]);
    await page.click('#s-next');
    await expect(page.locator('#s-step-3')).toBeVisible();

    await page.goBack();
    await expect(page.locator('#s-step-2')).toBeVisible();
    await expect(page.locator('#s-rect')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#s-step-1')).toBeVisible();
    // الكتاب ما زال مفتوحًا: «أكمل في كتابك» يرجع له فورًا
    await expect(page.locator('#s-resume')).toBeVisible();
    await page.click('#s-resume');
    await expect(page.locator('#s-step-2')).toBeVisible();

    await page.click('#s-next');
    await expect(page.locator('#s-step-3')).toBeVisible();
    await expect(page.locator('#s-count')).toHaveText('الوثيقة الآن: صفحة واحدة، فيها مقطع واحد.');
    await Promise.all([page.waitForEvent('download'), page.click('#s-export')]);
    // بعد الحفظ: «أين الوثيقة؟» باسم الملف
    await expect(page.locator('#s-where')).toBeVisible();
    await expect(page.locator('#s-where-text')).toContainText('التنزيلات');
    await page.click('#s-again');
    await expect(page.locator('#s-step-2')).toBeVisible();
    await expect(page.locator('#s-rect')).toBeHidden();
  });

  test('أكثر من مقطع في وثيقة واحدة، وكل مقطع تحته سطر مصدره', async ({ page }) => {
    await open(page);
    await page.setInputFiles('#s-file', fixture('sample-book-2.pdf'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    // «الصفحة كاملة» حتى تقع كل نقاط السحب داخل الشاشة (الصفحة أطول من مساحة العرض عند ملء العرض)
    await page.click('#s-zoom-fit');
    // ثلاثة مقاطع كبيرة من صفحتين: لازم تتوزع على أكثر من صفحة
    const spans = [[0.05, 0.05, 0.95, 0.6], [0.05, 0.3, 0.95, 0.9], [0.1, 0.1, 0.9, 0.3]];
    for (let i = 0; i < spans.length; i++) {
      if (i === 1) await page.click('#s-next-page');
      const [x0, y0, x1, y1] = spans[i];
      await dragRect(page, [x0, y0], [x1, y1]);
      await page.click('#s-next');
      await expect(page.locator('#s-step-3')).toBeVisible();
      if (i < spans.length - 1) {
        await page.click('#s-again');
        await expect(page.locator('#s-step-2')).toBeVisible();
      }
    }
    await expect(page.locator('#s-count')).toContainText('فيها ٣ مقاطع');
    const texts = await page.evaluate(() => globalThis.__tawtheeqSimple.state.pages.flatMap((p) => p.elements.filter((e) => e.type === 'text').map((e) => e.text)));
    expect(texts).toEqual(['المصدر: «sample book 2»، ص١', 'المصدر: «sample book 2»، ص٢', 'المصدر: «sample book 2»، ص٢']);
    const nPages = await page.locator('#s-preview canvas').count();
    expect(nPages).toBeGreaterThan(1);

    // تغيير اسم الكتاب يطبَّق على كل مقاطعه
    await page.fill('#s-title', 'أدب الطلب');
    await page.press('#s-title', 'Enter');
    const renamed = await page.evaluate(() => globalThis.__tawtheeqSimple.state.pages.flatMap((p) => p.elements.filter((e) => e.type === 'text').map((e) => e.text)));
    expect(renamed.every((t) => t.includes('«أدب الطلب»'))).toBe(true);

    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#s-export')]);
    const pdf = fs.readFileSync(await download.path()).toString('latin1');
    expect((pdf.match(/\/Type\s*\/Page\b/g) || []).length).toBe(nPages);

    // وثيقة جديدة: المقطع الحالي وحده
    await page.click('#s-new-doc');
    await expect(page.locator('#s-count')).toContainText('مقطع واحد');
    await expect(page.locator('#s-preview canvas')).toHaveCount(1);
  });

  test('طمأنة الخصوصية في أول خطوة', async ({ page }) => {
    await open(page);
    await expect(page.locator('#s-privacy')).toBeVisible();
    await expect(page.locator('#s-privacy')).toContainText('على جهازك');
  });

  test('لفّ صورة الكاميرا ربع دورة', async ({ page }) => {
    await open(page);
    await page.setInputFiles('#s-file', fixture('page-photo.jpg'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    const size = () => page.evaluate(() => { const b = globalThis.__tawtheeqSimple.state.bitmap; return [b.width, b.height]; });
    const [w, h] = await size();
    await dragRect(page, [0.1, 0.1], [0.5, 0.5]);
    await page.click('#s-rotate');
    expect(await size()).toEqual([h, w]);
    await expect(page.locator('#s-rect')).toBeHidden();
    await page.click('#s-whole');
    await page.click('#s-next');
    await expect(page.locator('#s-step-3')).toBeVisible();
    const img = await page.evaluate(() => { const i = globalThis.__tawtheeqSimple.state.current.img; return [i.naturalWidth, i.naturalHeight]; });
    expect(img[0] / img[1]).toBeCloseTo(h / w, 1);
  });

  test('التطبيق يتذكّر آخر كتاب وصفحة بعد إغلاقه', async ({ page }) => {
    await open(page);
    await expect(page.locator('#s-resume')).toBeHidden();
    await page.setInputFiles('#s-file', fixture('sample-book-2.pdf'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    await page.click('#s-next-page');
    await expect(page.locator('#s-page-input')).toHaveValue('٢');
    await page.waitForTimeout(300);

    await page.goto('/index.html');
    await page.waitForSelector('#simple[data-ready="1"]');
    await expect(page.locator('#s-resume')).toBeVisible();
    await expect(page.locator('#s-resume-info')).toContainText('ص٢');
    await expect(page.locator('#s-open')).toHaveText('افتح كتابًا آخر');
    // زر ذهبي واحد فقط حتى مع وجود «أكمل»
    expect(await visibleButtons(page)).toBe(1);
    await page.click('#s-resume');
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    await expect(page.locator('#s-page-input')).toHaveValue('٢');
  });

  test('تعديل المربع من ركنه، و«الصفحة كلها»، واسم الكتاب في سطر المصدر', async ({ page }) => {
    await open(page);
    await page.setInputFiles('#s-file', fixture('sample-book-2.pdf'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    // «الصفحة كاملة» حتى تدخل الصفحة كلها في الشاشة، فيبقى الركن والمربع مرئيين
    await page.click('#s-zoom-fit');
    await dragRect(page, [0.2, 0.2], [0.5, 0.4]);
    const before = await page.locator('#s-rect').boundingBox();
    const handle = await page.locator('.sview__handle[data-corner="se"]').boundingBox();
    const box = await page.locator('#s-view-inner').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.6, { steps: 6 });
    await page.mouse.up();
    const after = await page.locator('#s-rect').boundingBox();
    // الركن المقابل ثابت، والمربع كبر
    expect(Math.abs(after.x - before.x)).toBeLessThan(2);
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
    expect(after.width).toBeGreaterThan(before.width * 1.5);
    expect(after.height).toBeGreaterThan(before.height * 1.5);

    await page.click('#s-whole');
    const whole = await page.locator('#s-rect').boundingBox();
    expect(Math.abs(whole.width - box.width)).toBeLessThan(3);
    await page.click('#s-next');
    await expect(page.locator('#s-step-3')).toBeVisible();
    await expect(page.locator('#s-title')).toHaveValue('sample book 2');
    await page.fill('#s-title', 'أدب الطلب');
    await page.press('#s-title', 'Enter');
    const source = await page.evaluate(() => globalThis.__tawtheeqSimple.state.page.elements.find((e) => e.type === 'text').text);
    expect(source).toContain('«أدب الطلب»');
  });

  test('على الموبايل: زر كاميرا مستقل، وزر «أرسل أو احفظ»', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await open(page);
    await expect(page.locator('#s-camera')).toBeVisible();
    await expect(page.locator('#s-camera-file')).toHaveAttribute('capture', 'environment');
    const cam = await page.locator('#s-camera').boundingBox();
    expect(cam.height).toBeGreaterThanOrEqual(56);
    await page.setInputFiles('#s-camera-file', fixture('page-photo.jpg'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    await page.click('#s-whole');
    await page.click('#s-next');
    await expect(page.locator('#s-export')).toHaveText('أرسل أو احفظ الوثيقة');
    // صورة صفحة: لها سطر مصدر باسمها، ورقم الصفحة يكتبه المستخدم بنفسه
    await expect(page.locator('#s-title-row')).toBeVisible();
    await expect(page.locator('#s-title-label')).toHaveText('اسم الكتاب أو المصدر');
    await expect(page.locator('#s-page-row')).toBeVisible();
    await ctx.close();
  });

  test('لابتوب 1366×768: الصفحة تملأ العرض فتُقرأ، وزر التكبير يعمل', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await open(page);
    await page.setInputFiles('#s-file', fixture('sample-book-2.pdf'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    const width = () => page.evaluate(() => document.querySelector('#s-canvas').getBoundingClientRect().width);
    const view = await page.locator('#s-view').boundingBox();
    // ملء العرض: الصفحة بعرض المساحة نفسها تقريبًا، لا مصغّرة لتدخل الارتفاع
    expect(await width()).toBeGreaterThan(view.width * 0.9);
    // التكبير يزيد العرض، و«الصفحة كاملة» ترجع لأصغر مقاس يدخل الشاشة
    await page.click('#s-zoom-in');
    expect(await width()).toBeGreaterThan(view.width * 1.1);
    await page.click('#s-zoom-fit');
    const whole = await page.evaluate(() => {
      const c = document.querySelector('#s-canvas').getBoundingClientRect();
      const v = document.querySelector('#s-view').getBoundingClientRect();
      return { ch: c.height, vh: v.height };
    });
    expect(whole.ch).toBeLessThanOrEqual(whole.vh + 2);
    await expect(page.locator('#s-zoom-out')).toBeDisabled();
    await ctx.close();
  });

  test('الخطوة ٣ على اللابتوب: زر الحفظ ظاهر بدون تمرير، والنص غير مكرر', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await open(page);
    await page.setInputFiles('#s-file', fixture('sample-book-2.pdf'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    await dragRect(page, [0.2, 0.2], [0.7, 0.45]);
    await page.click('#s-next');
    await expect(page.locator('#s-step-3')).toBeVisible();
    const bottom = await page.evaluate(() => document.querySelector('#s-export').getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(768);
    // عنوان الخطوة لا يتكرر حرفيًا في السطر التوضيحي ولا على الزر
    const h1 = (await page.locator('#s-step-3 h1').textContent()).trim();
    const say = (await page.locator('#s-export-say').textContent()).trim();
    const btn = (await page.locator('#s-export').textContent()).trim();
    expect(say).not.toBe(h1);
    expect(btn).not.toBe(say);
    await ctx.close();
  });

  test('صورة صفحة: سطر مصدر باسمها ورقم الصفحة الذي يكتبه المستخدم', async ({ page }) => {
    await open(page);
    await page.setInputFiles('#s-file', fixture('page-photo.jpg'));
    await expect(page.locator('#s-view')).toHaveAttribute('data-ready', '1');
    await page.click('#s-whole');
    await page.click('#s-next');
    await expect(page.locator('#s-step-3')).toBeVisible();
    await expect(page.locator('#s-page-row')).toBeVisible();
    const sources = () => page.evaluate(() => globalThis.__tawtheeqSimple.state.page.elements.filter((e) => e.type === 'text').map((e) => e.text));
    expect(await sources()).toHaveLength(1);
    expect((await sources())[0]).toContain('المصدر: «');
    await page.fill('#s-source-page', '٤٥');
    await page.press('#s-source-page', 'Enter');
    expect((await sources())[0]).toContain('ص٤٥');
  });
});
