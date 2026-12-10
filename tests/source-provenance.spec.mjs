import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
test('quotation records the extracted PDF page and detects manual changes',async({page})=>{
 await page.goto('/index.html');await page.waitForSelector('body[data-ready="1"]');
 expect(await page.evaluate(()=>window.__tawtheeq.project.pages[0].sourcePdfPage)).toBeNull();
 await page.click('.tab[data-tab="source"]');
 await page.setInputFiles('#input-pdf',fileURLToPath(new URL('./fixtures/sample-book.pdf',import.meta.url)));
 await expect(page.locator('#text-layer span').first()).toBeVisible();
 await page.click('#btn-page-text');
 await expect.poll(async()=> (await page.inputValue('#page-text-area')).length).toBeGreaterThan(60);
 await page.locator('#page-text-area').fill('نص معدّل للاختبار');
 await page.click('#btn-use-text');
 const result=await page.evaluate(async()=>{
   const p=window.__tawtheeq.project.pages[0], q=p.elements.at(-1);
   const {isEdited}=await import('/js/book.js');
   return {page:p.sourcePdfPage,origin:q.origin.pdfPage,name:q.origin.name,edited:isEdited(q)};
 });
 expect(result).toEqual({page:1,origin:1,name:'sample-book.pdf',edited:true});
 await page.click('.tab[data-tab="editor"]');
 await expect(page.locator('#source-page-number')).toHaveValue('1');
});
