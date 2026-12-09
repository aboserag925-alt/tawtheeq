import { readFile, writeFile, mkdir, cp, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const dest='preview-package';
const sw=await readFile('dist/sw.js','utf8');
const match=sw.match(/const FILES = (\[[\s\S]*?\]);/);
if(!match)throw Error('missing precache manifest');
const cached=JSON.parse(match[1]);
async function walk(root,dir=''){
  const out=[];
  for(const e of await readdir(join(root,dir),{withFileTypes:true})){
    const path=dir?dir+'/'+e.name:e.name;
    if(e.isDirectory())out.push(...await walk(root,path));
    else if(e.isFile())out.push(path);
    else throw Error('unexpected asset: '+path);
  }
  return out.sort();
}
const actual=(await walk('dist')).filter(p=>p!=='sw.js');
if(JSON.stringify([...cached].sort())!==JSON.stringify(actual))throw Error('precache does not match build');
for(const path of ['index.html','ui/shell.js','ui/shell.css','manifest.webmanifest','vendor/pdfjs/pdf.worker.min.mjs']){
  if(!actual.includes(path))throw Error('missing required asset: '+path);
}
await rm(dest,{recursive:true,force:true});
await mkdir(dest,{recursive:true});
await cp('dist',join(dest,'app'),{recursive:true});
await cp('scripts/start-preview.py',join(dest,'start.py'));
await cp('scripts/PREVIEW-AR.md',join(dest,'README-AR.md'));
const files=await walk(dest);
const sums=[];
for(const path of files)sums.push(createHash('sha256').update(await readFile(join(dest,path))).digest('hex')+'  '+path);
await writeFile(join(dest,'SHA256SUMS.txt'),sums.join('\n')+'\n');
await writeFile(join(dest,'BUILD.json'),JSON.stringify({commit:process.env.GITHUB_SHA||null,precacheCount:cached.length,version:sw.match(/const VERSION = '([^']+)'/)?.[1]},null,2)+'\n');
console.log('Preview package verified:',cached.length,'offline assets');
