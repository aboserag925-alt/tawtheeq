import {test,expect} from '@playwright/test';
test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']},permissions:['camera']});
test('camera capture, correction and automatic stop when leaving scanner',async({page})=>{
 await page.goto('/index.html');await page.waitForSelector('body[data-ready="1"]');
 await page.locator('.tab[data-tab="scanner"]').click();
 await page.click('#btn-cam-start');
 await expect(page.locator('#btn-cam-shot')).toBeEnabled();
 await page.evaluate(()=>{window.__cameraTrack=document.querySelector('#scan-video').srcObject.getVideoTracks()[0];});
 await page.click('#btn-cam-shot');
 await expect(page.locator('#scancanvaswrap')).toBeVisible();
 expect(await page.evaluate(()=>window.__cameraTrack.readyState)).toBe('ended');
 await expect(page.locator('#btn-scan-apply')).toBeEnabled();
 await page.click('#btn-scan-apply');
 await expect(page.locator('#scan-crop')).toHaveAttribute('data-mode','result');
 await page.click('#btn-scan-recrop');
 await expect(page.locator('#scan-crop')).toHaveAttribute('data-mode','crop');
 await page.click('#btn-cam-start');
 await expect(page.locator('#btn-cam-shot')).toBeEnabled();
 await page.evaluate(()=>{window.__cameraTrack=document.querySelector('#scan-video').srcObject.getVideoTracks()[0];});
 await page.locator('.tab[data-tab="editor"]').click();
 expect(await page.evaluate(()=>window.__cameraTrack.readyState)).toBe('ended');
 expect(await page.evaluate(()=>document.querySelector('#scan-video').srcObject)).toBeNull();
});
test('late camera permission cannot leave a stream running after stop',async({page})=>{
 await page.goto('/index.html');await page.waitForSelector('body[data-ready="1"]');
 const result=await page.evaluate(async()=>{
   const {createScanner}=await import('/js/scanner.js');
   const scanner=createScanner(),video=document.createElement('video');
   let resolve,stopped=0;
   const original=navigator.mediaDevices.getUserMedia;
   navigator.mediaDevices.getUserMedia=()=>new Promise(r=>resolve=r);
   try {
     const pending=scanner.startCamera(video);
     scanner.stopCamera(video);
     resolve({getTracks:()=>[{stop:()=>stopped++}]});
     return {started:await pending,stopped,clear:video.srcObject===null};
   }finally{navigator.mediaDevices.getUserMedia=original;}
 });
 expect(result).toEqual({started:false,stopped:1,clear:true});
});
