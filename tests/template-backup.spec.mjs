import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('complete backup includes personal templates and restores them atomically', async ({page})=>{
  await page.goto('/index.html');
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(async()=>{
    const s=await import('/js/state.js');
    const p=window.__tawtheeq.project;
    p.pages[0].elements[0].text='نص خاص';
    await s.saveTemplate('قالب محفوظ',p.pages[0]);
  });
  await page.locator('#backup-sect summary').click();
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#btn-backup-export').click()]);
  const backup=JSON.parse(await readFile(await file.path(),'utf8'));
  expect(backup.version).toBe(3);
  expect(backup.templates).toHaveLength(1);
  expect(backup.templates[0].name).toBe('قالب محفوظ');
  expect(JSON.stringify(backup.templates)).not.toContain('نص خاص');
  const result=await page.evaluate(async backup=>{
    const s=await import('/js/state.js');
    const before=await s.allTemplates();
    const p=s.createProject();p.name='مشروع من النسخة';
    const incoming={...backup.templates[0],id:'tpl-restored',name:'قالب مستعاد'};
    incoming.page.elements[0].text='اقتباس لا ينسخ';
    let rejected=false;
    try {await s.importProjects({app:'tawtheeq',current:p,templates:[incoming,{id:'bad'}]});}catch{rejected=true;}
    const untouched=(await s.allProjects()).every(x=>x.id!==p.id) && (await s.allTemplates()).length===before.length;
    const imported=await s.importProjects({app:'tawtheeq',current:p,templates:[incoming]});
    const restored=(await s.allTemplates()).find(t=>t.id==='tpl-restored');
    return {rejected,untouched,projects:imported.saved,templates:imported.templatesSaved,name:restored.name,privateText:JSON.stringify(restored).includes('اقتباس لا ينسخ')};
  },backup);
  expect(result).toEqual({rejected:true,untouched:true,projects:1,templates:1,name:'قالب مستعاد',privateText:false});
});
