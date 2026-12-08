import {test,expect} from '@playwright/test';
test('local layout template excludes private text and adds a page offline',async({page,context})=>{
 await page.goto('/index.html');await page.waitForSelector('body[data-ready="1"]');
 await expect(page.locator('#offline-status')).toHaveText('جاهز للأوفلاين',{timeout:30000});
 await page.evaluate(()=>{const p=window.__tawtheeq.project;p.pages[0].elements.find(e=>e.type==='bar').text='نص خاص لا ينسخ';});
 await page.getByRole('button',{name:'القوالب',exact:true}).click();
 await page.locator('#template-name').fill('قالب تجريبي');
 await page.getByRole('button',{name:'حفظ قالب الصفحة'}).click();
 await expect(page.getByText('تم حفظ القالب',{exact:true})).toBeVisible();
 await context.setOffline(true);
 try {
  await page.reload();await page.waitForSelector('body[data-ready="1"]');
  await page.getByRole('button',{name:'القوالب',exact:true}).click();
  await page.getByRole('button',{name:'قالب تجريبي',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__tawtheeq.project.pages.length)).toBe(2);
  const result=await page.evaluate(()=>{const p=window.__tawtheeq.project;return {active:p.active,text:p.pages[1].elements.find(e=>e.type==='bar').text};});
  expect(result).toEqual({active:1,text:'عنوان الصفحة'});
  const source=await page.evaluate(()=>window.__tawtheeq.project.pages[1].elements.find(e=>e.sourceAuto).text);
  expect(source).not.toContain('، ص');
 } finally {await context.setOffline(false);}
});
