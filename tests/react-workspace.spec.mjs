import {test,expect} from '@playwright/test';
test('React local project library restores a stored book and works offline', async ({page,context}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(async()=>{
    const {createProject,saveAll}=await import('/js/state.js');
    const p=createProject();p.name='مشروع محلي تجريبي';p.book.title='كتاب تجريبي';
    if(!await saveAll(p))throw Error('save failed');
  });
  try {
    await expect(page.locator('#offline-status')).toHaveText('جاهز للأوفلاين',{timeout:30000});
  } catch (error) { throw new Error(String(error) + '\nBrowser errors: ' + JSON.stringify(errors)); }
  expect(errors).toEqual([]);
  await context.setOffline(true);
  try{
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await expect(page.locator('#offline-status')).toHaveText('دون إنترنت');
    await page.getByRole('button',{name:'مشاريعي',exact:true}).click();
    await expect(page.getByRole('dialog',{name:'المشاريع المحلية'})).toBeVisible();
    await page.getByRole('button',{name:/مشروع محلي تجريبي/}).click();
    await expect(page.getByRole('dialog',{name:'المشاريع المحلية'})).not.toBeVisible();
    await expect(page.locator('#project-name')).toHaveValue('مشروع محلي تجريبي');
  } finally {await context.setOffline(false);}
});
