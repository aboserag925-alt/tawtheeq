import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
test('different PDF bytes cannot silently share the same book card',async({page})=>{
 await page.goto('/index.html');await page.waitForSelector('body[data-ready="1"]');
 await page.click('.tab[data-tab="source"]');
 const fixture=fileURLToPath(new URL('./fixtures/sample-book.pdf',import.meta.url));
 const bytes=await readFile(fixture);
 const open=async(name,buffer)=>{
   await page.setInputFiles('#input-pdf',{name,mimeType:'application/pdf',buffer});
   await expect(page.locator('#toast')).toHaveText('تم فتح الكتاب');
   await page.click('#btn-page-text');
   await expect.poll(async()=> (await page.inputValue('#page-text-area')).length).toBeGreaterThan(60);
 };
 await open('book-one.pdf',bytes);
 await page.click('#btn-use-text');
 const before=await page.evaluate(()=>({count:window.__tawtheeq.project.pages[0].elements.length,source:window.__tawtheeq.project.pdfSource}));
 expect(before.source.fingerprint).toMatch(/^[a-f0-9]{64}$/);
 await open('other.pdf',Buffer.concat([bytes,Buffer.from('\n% different document\n')]));
 await page.click('#btn-use-text');
 await expect(page.locator('#toast')).toContainText('كتاب مختلف');
 expect(await page.evaluate(()=>({count:window.__tawtheeq.project.pages[0].elements.length,source:window.__tawtheeq.project.pdfSource}))).toEqual(before);
 await open('renamed-book.pdf',bytes);
 await page.click('#btn-use-text');
 await expect.poll(()=>page.evaluate(()=>window.__tawtheeq.project.pages[0].elements.length)).toBe(before.count+1);
});
