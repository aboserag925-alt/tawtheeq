import { test, expect } from '@playwright/test';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname);
const fixture = (name) => path.join(dir, 'fixtures', name);

async function boot(page) {
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]', { timeout: 30_000 });
  await page.waitForTimeout(300);
}

const selectFirstBody = (page) => page.evaluate(() => {
  const app = window.__tawtheeq;
  const el = app.project.pages[app.project.active].elements.find((e) => e.type === 'text' && !e.sourceAuto);
  app.editor.select(el.id);
  return el.id;
});

test('long text warns and can move its overflow to a new page', async ({ page }) => {
  await boot(page);
  await selectFirstBody(page);
  await expect(page.locator('#overflow-warn')).toBeHidden();
  await page.fill('#el-text', 'هذا نص طويل يتجاوز مساحة الصفحة. '.repeat(90));
  await expect(page.locator('#overflow-warn')).toBeVisible();
  await expect(page.locator('#sel')).toHaveClass(/is-overflow/);
  const before = await page.evaluate(() => window.__tawtheeq.project.pages[0].elements.find((e) => e.type === 'text' && !e.sourceAuto).text.length);

  await page.click('#btn-split-overflow');
  const state = await page.evaluate(() => {
    const app = window.__tawtheeq;
    const pages = app.project.pages;
    const firstText = pages[0].elements.find((e) => e.type === 'text' && !e.sourceAuto);
    const moved = app.editor.selected;
    return {
      count: pages.length,
      active: app.project.active,
      kept: firstText.text.length,
      moved: moved.text.length,
      movedOnNewPage: pages[1].elements.some((e) => e.id === moved.id),
      sampleOnNewPage: pages[1].elements.filter((e) => (e.type === 'text' || e.type === 'quote') && !e.sourceAuto && e.id !== moved.id && e.align !== 'center').length,
    };
  });
  expect(state.count).toBe(2);
  expect(state.active).toBe(1);
  expect(state.movedOnNewPage).toBe(true);
  expect(state.sampleOnNewPage).toBe(0);
  expect(state.kept + state.moved).toBeGreaterThan(before - 20);
  expect(state.kept + state.moved).toBeLessThanOrEqual(before);
  // the first page no longer overflows
  await page.evaluate(() => { const a = window.__tawtheeq; a.project.active = 0; a.render(); });
  await selectFirstBody(page);
  await expect(page.locator('#overflow-warn')).toBeHidden();
});

test('phone: page uses the screen width and tools open in a bottom sheet', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await boot(page);
  const box = await page.locator('#canvas').boundingBox();
  expect(box.width).toBeGreaterThan(412 * 0.85);
  expect(box.width).toBeLessThanOrEqual(412);

  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height * 0.36);
  await expect(page.locator('#inspector')).toBeVisible();
  const r = await page.locator('#inspector').boundingBox();
  expect(r.y).toBeLessThan(915);
  expect(r.y + Math.min(r.height, 100)).toBeLessThanOrEqual(915);
  await expect(page.locator('#btn-insp-done')).toBeVisible();
  await page.click('#btn-insp-done');
  await expect(page.locator('#inspector')).toBeHidden();

  await page.click('.tab[data-tab="source"]');
  await page.setInputFiles('#input-pdf', fixture('sample-book.pdf'));
  await expect(page.locator('#text-layer span').first()).toBeVisible({ timeout: 20_000 });
  const pdf = await page.locator('#pdf-canvas').boundingBox();
  expect(pdf.width).toBeLessThanOrEqual(412);
  expect(pdf.width).toBeGreaterThan(300);
  await context.close();
});

test('new project keeps the old one and can switch back', async ({ page }) => {
  await boot(page);
  await page.fill('#project-name', 'كتاب أول');
  await page.dispatchEvent('#project-name', 'change');
  await page.click('#btn-new-project');
  await page.click('#confirm-ok');
  await expect(page.locator('#project-name')).toHaveValue('مشروع بلا اسم');
  await expect(page.locator('#project-switch option')).toHaveCount(2);
  const firstId = await page.locator('#project-switch option', { hasText: 'كتاب أول' }).getAttribute('value');
  await page.selectOption('#project-switch', firstId);
  await expect(page.locator('#project-name')).toHaveValue('كتاب أول');
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await expect(page.locator('#project-name')).toHaveValue('كتاب أول');
});

test('source line names the author with "تأليف"', async ({ page }) => {
  await boot(page);
  await page.click('.tab[data-tab="source"]');
  await page.evaluate(() => { document.getElementById('book-card').open = true; });
  await page.fill('#b-title', 'الكفاية');
  await page.fill('#b-author', 'الخطيب البغدادي');
  await expect.poll(() => page.evaluate(() => window.__tawtheeq.project.pages[0].elements.find((e) => e.sourceAuto).text)).toContain('تأليف الخطيب البغدادي');
});
