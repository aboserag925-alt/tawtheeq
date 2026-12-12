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
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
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
});
