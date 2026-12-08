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
    sourcePdfPage: 56,
    bg: '#FBF4E4',
    elements: [
      el('bar', { x: 0, y: 0, w: PAGE_W, h: 104, text: title, z: 10 }),
      el('text', { x: 64, y: 168, w: 1112, text: SAMPLE.text1, size: 38, z: 2 }),
      el('quote', { x: 64, y: 560, w: 1112, text: SAMPLE.quote, size: 36, highlight: true, highlightColor: '#F5A57C', padding: 18, lineHeight: 1.7, z: 2 }),
      el('text', { x: 64, y: 900, w: 1112, text: SAMPLE.text2, size: 38, z: 2 }),
      el('text', { x: 560, y: 1452, w: 120, text: '٥٦', size: 34, align: 'center', padding: 0, z: 2 }),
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

export async function saveProject(project) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(JSON.parse(JSON.stringify(project)), KEY);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch (e) {
    return false;
  }
}

export async function saveAll(project) {
  const ok = await saveProject(project);
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(JSON.parse(JSON.stringify(project)), `project:${project.id || 'current'}`);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) { /* تجاهل */ }
  return ok;
}

export async function allProjects() {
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
    return [];
  }
}

export async function importProjects(payload) {
  const list = [];
  if (payload && payload.current && payload.current.pages) list.push(payload.current);
  if (payload && Array.isArray(payload.projects)) payload.projects.forEach((p) => { if (p && p.pages) list.push(p); });
  let saved = 0;
  for (const pr of list) {
    if (!pr.id) pr.id = uid('pr');
    await saveAll(pr);
    saved += 1;
  }
  return { saved, first: list[0] || null };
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
