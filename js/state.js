// نموذج المشروع: صفحة A4 عمودية بوحدات بكسل عند 150dpi
export const PAGE_W = 1240;
export const PAGE_H = 1754;
export const DPI = 150;

export const uid = (p = 'el') => `${p}-${Math.random().toString(36).slice(2, 9)}`;

export const FONT_STACKS = {
  Amiri: 'Amiri, serif',
  Cairo: 'Cairo, sans-serif',
  serif: 'serif',
  'sans-serif': 'sans-serif',
};

export function toArabicDigits(v) {
  return String(v ?? '').replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d]);
}

const base = {
  size: 38,
  lineHeight: 1.85,
  align: 'justify',
  color: '#111111',
  font: 'Amiri',
  bold: false,
  opacity: 1,
  rot: 0,
  padding: 6,
};

export function el(type, props = {}) {
  const common = { id: uid(type), type, z: 1, x: 64, y: 200, w: 1112, h: 120, ...props };
  if (type === 'bar') return { ...common, fill: '#111111', color: '#ffffff', bold: true, align: 'center', size: 46, padding: 22, ...props };
  if (type === 'text' || type === 'quote') return { ...base, ...common, ...props };
  if (type === 'image') return { ...common, fit: 'contain', border: false, ...props };
  if (type === 'line') return { ...common, h: 2, color: '#d9c48a', ...props };
  return { ...common, ...props };
}

export const SAMPLE = {
  title: 'عنوان الصفحة — يُكتب هنا',
  text1: 'الحمد لله رب العالمين، والصلاة والسلام على أشرف المرسلين. هذه صفحة تجريبية تبدأ منها صفحتك الموثّقة: شريط أسود للعنوان، ومتن مضبوط الحواف، ثم اقتباس مظلّل، وفي الفوتر غلاف الكتاب واللوجو والختم وسطر المصدر برقم الصفحة.',
  quote: '«اقتبس من الكتاب ما تريد إبرازه، وظلّله بلون هادئ، وضع رقم الصفحة في سطر المصدر أسفل الصفحة حتى يعرف القارئ من أين جاء النص.»',
  text2: 'احفظ المشروع باسم الكتاب، واجعل لكل مقطع صفحة، ثم صدّر كل الصفحات ملف PDF واحدًا أو صورًا عالية الدقة.',
  source: 'المصدر: «اسم الكتاب» للمؤلف، ص٥٦',
};

export function createPage(title = SAMPLE.title) {
  return {
    id: uid('pg'),
    sourcePdfPage: null,
    bg: '#FBF4E4',
    elements: [
      el('bar', { x: 0, y: 0, w: PAGE_W, h: 104, text: title, z: 10 }),
      el('text', { x: 64, y: 168, w: 1112, text: SAMPLE.text1, size: 38, z: 2 }),
      el('quote', { x: 64, y: 560, w: 1112, text: SAMPLE.quote, size: 36, highlight: true, highlightColor: '#F5A57C', padding: 18, lineHeight: 1.7, z: 2 }),
      el('text', { x: 64, y: 900, w: 1112, text: SAMPLE.text2, size: 38, z: 2 }),
      el('text', { x: 560, y: 1452, w: 120, text: '', size: 34, align: 'center', padding: 0, z: 2 }),
      el('line', { x: 64, y: 1548, w: 1112, h: 2, z: 1 }),
      el('text', { x: 64, y: 1562, w: 1112, text: SAMPLE.source, size: 26, align: 'right', lineHeight: 1.6, padding: 0, z: 2, sourceAuto: true }),
      el('image', { id: 'el-cover', x: 64, y: 1600, w: 96, h: 132, asset: 'cover', z: 3 }),
      el('image', { id: 'el-logo', x: 500, y: 1612, w: 220, h: 104, asset: 'logo', z: 3 }),
      el('image', { id: 'el-stamp', x: 1046, y: 1596, w: 130, h: 130, asset: 'stamp', z: 3 }),
    ],
  };
}

export function createProject() {
  const page = createPage();
  return {
    version: 2,
    id: uid('pr'),
    name: 'مشروع بلا اسم',
    assets: {},
    pages: [page],
    active: 0,
    book: { title: '', author: '', editor: '', publisher: '', edition: '', year: '', volume: '', offset: 0 },
  };
}

// ---------- تخزين محلي (IndexedDB) ----------
const DB_NAME = 'tawtheeq';
const STORE = 'projects';
const KEY = 'current';

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('no-idb'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Write all records in one transaction; report success only after commit.
async function writeProjects(projects, current, templates = []) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('save-aborted'));
      tx.onerror = () => reject(tx.error || new Error('save-failed'));
      try {
        const store = tx.objectStore(STORE);
        for (const project of projects) store.put(project, 'project:' + project.id);
        for (const template of templates) store.put(template, 'template:' + template.id);
        if (current) store.put(current, KEY);
      } catch (err) {
        tx.abort();
        reject(err);
      }
    });
  } finally { db.close(); }
}

export async function saveProject(project) {
  return saveAll(project);
}

export async function saveAll(project) {
  try {
    const snapshot = structuredClone(project);
    await writeProjects([snapshot], snapshot);
    return true;
  } catch (err) { return false; }
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) && !['__proto__','constructor','prototype'].includes(value);

// Validate untrusted JSON before replacing the current project or writing any record.
export function validateProject(input) {
  if (!record(input) || !Array.isArray(input.pages) || !input.pages.length || input.pages.length > 500) throw new Error('invalid-project');
  const project = structuredClone(input);
  if (!project.id) project.id = uid('pr');
  if (!safeId(project.id)) throw new Error('invalid-id');
  project.assets = project.assets ?? {};
  if (!record(project.assets)) throw new Error('invalid-assets');
  for (const [id, asset] of Object.entries(project.assets)) {
    if (!safeId(id) || !record(asset) || typeof asset.src !== 'string' || !/^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=]+$/i.test(asset.src)) throw new Error('invalid-asset');
  }
  const pageIds = new Set();
  for (const page of project.pages) {
    if (!record(page) || !safeId(page.id) || pageIds.has(page.id) || !Array.isArray(page.elements) || page.elements.length > 2000) throw new Error('invalid-page');
    pageIds.add(page.id);
    const ids = new Set();
    for (const element of page.elements) {
      if (!record(element) || !safeId(element.id) || ids.has(element.id) || !['bar','text','quote','image','line'].includes(element.type)) throw new Error('invalid-element');
      ids.add(element.id);
      for (const key of ['x','y','w','h','rot','size','z','opacity','padding','lineHeight']) {
        if (element[key] !== undefined && (typeof element[key] !== 'number' || !Number.isFinite(element[key]))) throw new Error('invalid-number');
      }
      if (element.text !== undefined && typeof element.text !== 'string') throw new Error('invalid-text');
      if (element.asset !== undefined && !safeId(element.asset)) throw new Error('invalid-asset-id');
    }
  }
  if(project.pdfSource !== undefined && (!record(project.pdfSource) || !/^[a-f0-9]{64}$/.test(project.pdfSource.fingerprint || '') || typeof project.pdfSource.name !== 'string')) throw Error('invalid-pdf-source');
  project.active = Number.isInteger(project.active) ? Math.max(0, Math.min(project.pages.length - 1, project.active)) : 0;
  project.name = typeof project.name === 'string' ? project.name : 'مشروع بلا اسم';
  project.book = record(project.book) ? project.book : {};
  for (const key of ['title','author','editor','publisher','edition','year','volume']) {
    if (typeof project.book[key] !== 'string') project.book[key] = '';
  }
  project.book.offset = Number.isFinite(project.book.offset) ? project.book.offset : 0;
  return project;
}

export async function allProjects({ strict = false } = {}) {
  try {
    const db = await openDb();
    const out = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const keys = store.getAllKeys();
      const vals = store.getAll();
      tx.oncomplete = () => resolve({ keys: keys.result || [], vals: vals.result || [] });
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return out.keys
      .map((k, i) => ({ key: k, value: out.vals[i] }))
      .filter((r) => String(r.key).startsWith('project:') && r.value && r.value.pages)
      .map((r) => r.value);
  } catch (e) {
    if (strict) throw e;
    return [];
  }
}

export async function importProjects(payload) {
  if (!record(payload) || payload.app !== 'tawtheeq' || (payload.projects !== undefined && !Array.isArray(payload.projects))) throw new Error('invalid-backup');
  const entries = [...(payload.current ? [payload.current] : []), ...(payload.projects || [])];
  if (payload.templates !== undefined && (!Array.isArray(payload.templates) || payload.templates.length > 500)) throw Error('invalid-templates');
  const templates = (payload.templates || []).map(validateTemplate);
  if (new Set(templates.map(t=>t.id)).size !== templates.length) throw Error('duplicate-template');
  const list = entries.map(validateProject);
  if (new Set(list.map(p => p.id)).size !== list.length) throw new Error('duplicate-project');
  if (!list.length && !templates.length) return { saved: 0, first: null, templatesSaved: 0 };
  await writeProjects(list, list[0], templates);
  return { saved: list.length, first: list[0] || null, templatesSaved: templates.length };
}

export async function loadStoredProject() {
  try {
    const db = await openDb();
    const value = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return value || null;
  } catch (e) {
    return null;
  }
}

// Templates store layout only: no book text, source images or private assets.
export function templatePage(input) {
  const page = structuredClone(input);
  const slots = new Set(['cover','logo','stamp']);
  return {
    id: uid('pg'),
    bg: page.bg || '#ffffff',
    sourcePdfPage: null,
    elements: page.elements.filter(e => e.type !== 'image' || slots.has(e.asset)).map(e => {
      const copy = {id: uid(e.type), type: e.type};
      // Keep only layout/style properties; do not copy source metadata or custom payloads.
      for (const key of ['z','x','y','w','h','size','lineHeight','align','color','font','bold','opacity','rot','padding','fill','highlight','highlightColor','fit','border','sourceAuto','asset']) {
        if (['string','number','boolean'].includes(typeof e[key])) copy[key] = e[key];
      }
      if (copy.sourceAuto) copy.text = 'المصدر: ';
      else if (copy.type === 'bar') copy.text = 'عنوان الصفحة';
      else if (copy.type === 'quote') copy.text = '«اكتب الاقتباس هنا»';
      else if (copy.type === 'text') copy.text = 'اكتب النص هنا';
      return copy;
    }),
  };
}

export function builtinTemplates() {
  const classic = templatePage(createPage());
  classic.sourcePdfPage = null;
  const clean = templatePage(createPage());
  clean.bg = '#ffffff';
  clean.elements = clean.elements.filter(e => e.type !== 'quote');
  const quote = templatePage(createPage());
  quote.bg = '#ffffff';
  quote.elements = quote.elements.filter(e => e.type !== 'text' || e.sourceAuto);
  const box = quote.elements.find(e => e.type === 'quote');
  if (box) { box.y = 260; box.size = 48; box.highlightColor = '#F2E9D8'; }
  return [
    {id:'classic',name:'توثيق كلاسيكي',page:classic},
    {id:'clean',name:'صفحة نصية بيضاء',page:clean},
    {id:'quote',name:'اقتباس بارز',page:quote},
  ];
}
export function validateTemplate(input) {
  if (!record(input) || !safeId(input.id) || !input.id.startsWith('tpl-') || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80) throw Error('invalid-template');
  const checked = validateProject({id:'template-check', pages:[input.page], assets:{}}).pages[0];
  return {id:input.id, name:input.name.trim(), page:templatePage(checked)};
}
export async function saveTemplate(name, page) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw Error('invalid-template-name');
  const item = {id: uid('tpl'), name: name.trim(), page: templatePage(page)};
  const db = await openDb();
  try {
    await new Promise((resolve,reject)=>{
      const tx = db.transaction(STORE,'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || Error('template-aborted'));
      tx.onerror = () => reject(tx.error || Error('template-save-failed'));
      tx.objectStore(STORE).put(item,'template:'+item.id);
    });
    return item;
  } finally { db.close(); }
}
export async function allTemplates() {
  const db = await openDb();
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,'readonly');
      const req=tx.objectStore(STORE).getAll(IDBKeyRange.bound('template:','template:\uffff'));
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
  } finally { db.close(); }
}
