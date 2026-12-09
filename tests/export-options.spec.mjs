import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
test('PDF options validate range and download selected pages at economical resolution',async({page})=>{
 await page.goto('/index.html');await page.waitForSelector('body[data-ready="1"]');
 await page.click('#btn-add-page');await page.click('#btn-add-page');
 await page.click('#btn-export-options');
 await page.selectOption('#export-scope','range');
 await page.fill('#export-from','3');await page.fill('#export-to','2');
 await page.click('#export-prepare');
 await expect(page.locator('#export-status')).toHaveText('نطاق الصفحات غير صالح');
 await expect(page.locator('#export-download')).toBeDisabled();
 await page.fill('#export-from','2');await page.fill('#export-to','3');
 await page.selectOption('#export-scale','1');
 await page.click('#export-prepare');
 await expect(page.locator('#export-download')).toBeEnabled();
 const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export-download')]);
 const data=(await readFile(await file.path())).toString('latin1');
 expect(data).toContain('/Count 2');
 expect(data).toContain('/Width 1240 /Height 1754');
 await page.selectOption('#export-scope','current');
 await expect(page.locator('#export-download')).toBeDisabled();
});
test('share is a separate direct gesture and cancellation does not download',async({page})=>{
 await page.addInitScript(()=>{
   Object.defineProperty(navigator,'canShare',{value:()=>true,configurable:true});
   Object.defineProperty(navigator,'share',{value:async({files})=>{
     window.__shareProbe={active:navigator.userActivation.isActive,type:files[0].type};
     throw new DOMException('cancel','AbortError');
   },configurable:true});
 });
 await page.goto('/index.html');await page.waitForSelector('body[data-ready="1"]');
 await page.click('#btn-share');
 await page.click('#export-prepare');
 await expect(page.locator('#export-share')).toBeEnabled();
 await page.click('#export-share');
 await expect(page.locator('#export-status')).toHaveText('أُلغيت المشاركة');
 expect(await page.evaluate(()=>window.__shareProbe)).toEqual({active:true,type:'application/pdf'});
});
