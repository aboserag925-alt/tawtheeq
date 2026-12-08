import { test, expect } from '@playwright/test';

test('backup restoration is atomic and preserves current identity', async ({ page }) => {
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]');
  const result = await page.evaluate(async () => {
    const { createProject, saveAll, importProjects, allProjects, loadStoredProject } = await import('/js/state.js');
    const a = createProject(), b = createProject();
    a.book.title = 'كتاب أول';
    b.book.title = 'كتاب ثان';
    if (!await saveAll(a)) throw Error('save failed');
    const invalid = createProject();
    invalid.assets.logo = {src:'https://example.invalid/logo.png'};
    let rejected = false;
    try { await importProjects({app:'tawtheeq',current:b,projects:[invalid]}); } catch { rejected = true; }
    const afterReject = await loadStoredProject();
    const before = await allProjects();
    const imported = await importProjects({app:'tawtheeq',current:b,projects:[a]});
    const current = await loadStoredProject();
    return {rejected, untouched:afterReject.id===a.id && before.every(p=>p.id!==b.id), saved:imported.saved, current:current.id===b.id, title:current.book.title};
  });
  expect(result).toEqual({rejected:true, untouched:true, saved:2, current:true, title:'كتاب ثان'});
});

test('opening a saved project restores book details and identity after reload', async ({ page }) => {
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]');
  const json = await page.evaluate(async () => {
    const {createProject} = await import('/js/state.js');
    const p = createProject();
    p.id = 'pr-restored-test';
    p.name = 'مشروع مستعاد';
    p.book.title = 'كتاب مستعاد';
    return JSON.stringify(p);
  });
  await page.setInputFiles('#input-open-project', {name:'project.json',mimeType:'application/json',buffer:Buffer.from(json)});
  await expect(page.locator('#project-name')).toHaveValue('مشروع مستعاد');
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await expect.poll(()=>page.evaluate(()=>window.__tawtheeq.project.id)).toBe('pr-restored-test');
  await expect.poll(()=>page.evaluate(()=>window.__tawtheeq.project.book.title)).toBe('كتاب مستعاد');
});
