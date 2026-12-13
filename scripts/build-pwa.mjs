import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
const source = await readFile('sw.js','utf8');
const old = source.match(/const FILES = (\[[\s\S]*?\]);/);
if (!old) throw Error('offline manifest missing');
const files = JSON.parse(old[1]);
for (const path of files) {
  await mkdir(dirname(join('dist',path)), {recursive:true});
  await copyFile(path, join('dist',path));
}
const html = (await readFile('index.html','utf8'))
  .replace('</head>', '<link rel="stylesheet" href="ui/shell.css" />\n</head>')
  .replace('</header>', '<div id="react-workspace-tools"></div>\n</header>')
  .replace('</body>', '<script type="module" src="ui/shell.js"></script>\n</body>');
await writeFile('dist/index.html',html);
async function walk(dir) {
  const out = [];
  for (const ent of await readdir(join('dist',dir),{withFileTypes:true})) {
    const path = dir ? dir+'/'+ent.name : ent.name;
    if (ent.isDirectory()) out.push(...await walk(path));
    else out.push(path);
  }
  return out;
}
const all = (await walk('')).filter(p=>p!=='sw.js').sort();
const hash = createHash('sha256').update(source);
const hashes = {};
for(const path of all) {
  const bytes = await readFile(join('dist',path));
  hash.update(path).update(bytes);
  // per-file hash: an update re-downloads only the files that changed
  hashes[path] = createHash('sha256').update(bytes).digest('hex').slice(0,16);
}
const version='build-'+hash.digest('hex').slice(0,20);
if (!source.includes('const HASHES = {};')) throw Error('HASHES placeholder missing in sw.js');
const sw=source.replace(old[0],'const FILES = '+JSON.stringify(all,null,2)+';').replace('const HASHES = {};', 'const HASHES = '+JSON.stringify(hashes)+';').replace(/const VERSION = '[^']+';/, "const VERSION = '"+version+"';");
await writeFile('dist/sw.js',sw);
console.log('Offline build:', version, all.length, 'assets');
