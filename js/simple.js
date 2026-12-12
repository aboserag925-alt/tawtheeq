// الوضع المبسّط: ثلاث خطوات وزر واحد في كل خطوة.
// ١. افتح الكتاب (PDF أو صورة/كاميرا)  ٢. علّم المقطع (مربع واحد بالسحب)  ٣. صدّر (PDF مقاس A4 + مشاركة/تنزيل)
// يعمل مستقلًا عن المشروع المفتوح في الأدوات المتقدمة: لا يغيّر صفحاته ولا الكتاب المفتوح فيها.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { PAGE_W, PAGE_H, el, toArabicDigits } from './state.js';
import { renderToCanvas, fontStr } from './render.js';
import { projectToPdf, download, shareBlob } from './export.js';
import { ensureFonts } from './fonts.js';

if (!pdfjs.GlobalWorkerOptions.workerSrc) {
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).toString();
}
const CMAP = new URL('../vendor/pdfjs/cmaps/', import.meta.url).toString();
const STD = new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).toString();

const MODE_KEY = 'tawtheeq:mode';
const CROP_DPI = 300;
const CROP_MAX_SIDE = 4000;
const MIN_RECT = 14; // أقل من كده يُعتبر لمسة مش سحب
const ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5, 3]; // فوق «بعرض الصفحة»
const SOURCE_BLOCK = 150; // المساحة المحجوزة أسفل الصفحة لخط وسطر المصدر

const $ = (id) => document.getElementById(id);

export function currentMode() {
  return document.documentElement.getAttribute('data-mode') === 'advanced' ? 'advanced' : 'simple';
}

export function setMode(mode) {
  document.documentElement.setAttribute('data-mode', mode);
  try { localStorage.setItem(MODE_KEY, mode); } catch (e) { /* تخزين معطّل */ }
  window.scrollTo(0, 0);
}

function fromArabicDigits(v) {
  return String(v ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image-load'));
    img.src = src;
  });
}

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* نجرّب الطريقة القديمة */ }
  }
  const url = URL.createObjectURL(file);
  try { return await loadImage(url); } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
}

// ---------- آخر كتاب مفتوح (يُحفظ على الجهاز فقط) ----------
// قاعدة منفصلة عن مشروع الأدوات المتقدمة: مفتاح للملف نفسه، ومفتاح صغير للاسم ورقم الصفحة.
const LAST_DB = 'tawtheeq-simple';
const LAST_STORE = 'last';
const LAST_MAX_BYTES = 150 * 1024 * 1024;

function lastDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('no-idb'));
    const req = indexedDB.open(LAST_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(LAST_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function lastTx(mode, fn) {
  const db = await lastDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(LAST_STORE, mode);
      const out = fn(tx.objectStore(LAST_STORE));
      tx.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const lastGet = (key) => lastTx('readonly', (store) => store.get(key)).catch(() => null);
const lastPut = (key, value) => lastTx('readwrite', (store) => { store.put(value, key); }).catch((err) => console.warn('[tawtheeq simple] remember', err));

function cleanName(fileName) {
  return String(fileName || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
const isImage = (file) => /^image\//.test(file.type || '') || /\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(file.name || '');
const coarse = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

// عنوان الميتاداتا يُستخدم لو كان معنى فعلًا (مش فاضي ولا اسم ملف ولا "بدون عنوان")
function usableTitle(raw, stem) {
  const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (t.length < 2) return '';
  if (/^(untitled|no title|بدون عنوان)$/i.test(t)) return '';
  if (stem && t.toLowerCase() === stem.toLowerCase()) return '';
  if (/\.(pdf|jpe?g|png|webp)$/i.test(t)) return '';
  return t;
}

async function readPdfTitle(pdf) {
  try {
    const meta = await pdf.getMetadata();
    const info = meta && meta.info ? String(meta.info.Title ?? '') : '';
    const xmp = meta && meta.metadata && typeof meta.metadata.get === 'function'
      ? String(meta.metadata.get('dc:title') ?? '')
      : '';
    return (info || xmp).replace(/\s+/g, ' ').trim();
  } catch (err) {
    return '';
  }
}

export function initSimple({ onAdvanced } = {}) {
  const S = {
    step: 1,
    kind: null,       // 'pdf' | 'image'
    pdf: null,
    bitmap: null,
    name: '',
    pageNum: 1,
    numPages: 0,
    rect: null,       // بنسب من 0 إلى 1 من الصفحة المعروضة
    renderTask: null,
    page: null,       // صفحة A4 الناتجة
    cropImg: null,
    blob: null,
    preparing: null,
    filename: '',
    ticket: 0,
    srcPage: 1,       // رقم الصفحة المطبوع في المصدر
    pageShift: 0,     // الفرق بين ترتيب الصفحة في الملف ورقم الصفحة المطبوع
    zoom: 1,          // تكبير إضافي فوق «بعرض الصفحة»
  };

  const root = $('simple');
  if (!root) return null;
  const fileInput = $('s-file');
  const view = $('s-view');
  const inner = $('s-view-inner');
  const canvas = $('s-canvas');
  const rectEl = $('s-rect');
  const nextBtn = $('s-next');
  const exportBtn = $('s-export');

  function say(id, text, kind = '') {
    const node = $(id);
    if (!node) return;
    node.textContent = text || '';
    node.dataset.kind = kind;
  }

  // كل خطوة لها مكان في سجلّ المتصفح، فزر الرجوع في الموبايل يرجع خطوة بدل ما يقفل التطبيق
  const histStep = () => (history.state && history.state.sstep) || 1;
  function goto(step, { push = true } = {}) {
    if (push && step > histStep()) {
      try { history.pushState({ ...(history.state || {}), sstep: step }, ''); } catch (e) { /* */ }
    } else if (push && step < histStep()) {
      try { history.replaceState({ ...(history.state || {}), sstep: step }, ''); } catch (e) { /* */ }
    }
    S.step = step;
    root.dataset.step = String(step);
    for (const n of [1, 2, 3]) {
      $(`s-step-${n}`).hidden = n !== step;
      const li = root.querySelector(`.simple__steps li[data-step="${n}"]`);
      li.classList.toggle('is-current', n === step);
      li.classList.toggle('is-done', n < step);
      if (n === step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    }
    $('s-back').hidden = step === 1;
    window.scrollTo(0, 0);
    if (step === 2) updateZoomUi();
    if (step === 3) fillSourceFields();
    const h = $(`s-step-${step}`).querySelector('h1');
    if (h) h.focus({ preventScroll: true });
    if (step === 2) requestAnimationFrame(() => drawView());
  }

  // ---------- الخطوة ١: افتح الكتاب ----------
  const cameraInput = $('s-camera-file');
  $('s-open').addEventListener('click', () => fileInput.click());
  $('s-camera').addEventListener('click', () => cameraInput.click());
  for (const input of [fileInput, cameraInput]) {
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (file) await openFile(file);
    });
  }
  // على الموبايل: زر كاميرا مستقل وواضح، بدل ما يدوّر المستخدم عليه جوّه قائمة اختيار الملف
  if (coarse()) {
    $('s-camera').hidden = false;
    $('s-open-say').textContent = 'اختر ملف الكتاب من جهازك، أو صوّر الصفحة بالكاميرا.';
  } else {
    $('s-open-say').textContent = 'اختر ملف الكتاب أو صورة الصفحة من جهازك.';
  }

  // «أكمل في كتابك»: آخر كتاب مفتوح يرجع بضغطة، على نفس الصفحة
  let last = null;
  function showResume() {
    const has = !!last;
    $('s-resume').hidden = !has;
    $('s-open').className = has ? 'salt' : 'sbtn';
    $('s-open').textContent = has ? 'افتح كتابًا آخر' : 'اختيار الملف';
    if (!has) return;
    const page = last.kind === 'pdf' && last.pageNum > 1 ? `، ص${toArabicDigits(last.pageNum)}` : '';
    $('s-resume-info').textContent = `«${last.title || last.name || 'الكتاب'}»${page}`;
  }
  Promise.all([lastGet('meta'), lastGet('file')]).then(([meta, file]) => {
    if (meta && file && !S.pdf && !S.bitmap) {
      last = { ...meta, file };
      showResume();
    }
  });
  $('s-resume').addEventListener('click', () => {
    if (!last) return;
    if (S.pdf || S.bitmap) { goto(2); return; }
    openFile(last.file, { resume: last });
  });

  function remember(patch) {
    if (!last) return;
    Object.assign(last, patch);
    const { file, ...meta } = last;
    lastPut('meta', meta);
  }

  async function openFile(file, { resume = null } = {}) {
    const ticket = ++S.ticket;
    let metaTitle = '';
    say('s-open-status', 'جارٍ فتح الكتاب…');
    for (const id of ['s-open', 's-resume', 's-camera']) $(id).disabled = true;
    try {
      if (isPdf(file)) {
        const data = new Uint8Array(await file.arrayBuffer());
        const pdf = await pdfjs.getDocument({ data, cMapUrl: CMAP, cMapPacked: true, standardFontDataUrl: STD, isEvalSupported: false }).promise;
        if (ticket !== S.ticket) { pdf.destroy(); return; }
        release();
        S.kind = 'pdf';
        S.pdf = pdf;
        S.numPages = pdf.numPages;
        S.pageNum = 1;
        metaTitle = await readPdfTitle(pdf);
        if (ticket !== S.ticket) { pdf.destroy(); return; }
      } else if (isImage(file)) {
        const bitmap = await decodeImage(file);
        if (ticket !== S.ticket) return;
        release();
        S.kind = 'image';
        S.bitmap = bitmap;
        S.numPages = 1;
        S.pageNum = 1;
      } else {
        say('s-open-status', 'هذا الملف ليس كتابًا ولا صورة. اختر ملفًا آخر.', 'error');
        return;
      }
      S.name = resume ? (resume.title || cleanName(resume.name)) : (usableTitle(metaTitle, cleanName(file.name)) || cleanName(file.name));
      if (resume && S.kind === 'pdf') S.pageNum = Math.max(1, Math.min(S.numPages, Number(resume.pageNum) || 1));
      S.srcPage = S.pageNum;
      S.pageShift = 0;
      S.zoom = 1;
      S.rect = null;
      say('s-open-status', '');
      if (!resume) {
        last = { name: file.name || '', title: S.name, kind: S.kind, pageNum: 1, file };
        const meta = { name: last.name, title: last.title, kind: last.kind, pageNum: 1 };
        // الملفات الضخمة جدًا لا تُحفظ، حتى لا تملأ ذاكرة الجهاز
        if ((file.size || 0) <= LAST_MAX_BYTES) lastPut('file', file).then(() => lastPut('meta', meta));
        else last = null;
      } else {
        last = resume;
      }
      showResume();
      updatePager();
      updateZoomUi();
      updateRect();
      goto(2);
    } catch (err) {
      console.warn('[tawtheeq simple] open', err);
      say('s-open-status', 'تعذّر فتح هذا الملف. جرّب ملفًا آخر.', 'error');
    } finally {
      for (const id of ['s-open', 's-resume', 's-camera']) $(id).disabled = false;
    }
  }

  function release() {
    if (S.renderTask) { try { S.renderTask.cancel(); } catch (e) { /* */ } S.renderTask = null; }
    if (S.pdf) { try { S.pdf.destroy(); } catch (e) { /* */ } }
    if (S.bitmap && typeof S.bitmap.close === 'function') S.bitmap.close();
    S.pdf = null;
    S.bitmap = null;
    S.page = null;
    resetExport();
  }

  // ---------- الخطوة ٢: علّم المقطع ----------
  function updatePager() {
    const multi = S.kind === 'pdf' && S.numPages > 1;
    $('s-pager').hidden = !multi;
    if (!multi) return;
    $('s-page-input').value = toArabicDigits(S.pageNum);
    $('s-page-total').textContent = toArabicDigits(S.numPages);
    $('s-prev').disabled = S.pageNum <= 1;
    $('s-next-page').disabled = S.pageNum >= S.numPages;
  }

  async function goPage(n) {
    const target = Math.max(1, Math.min(S.numPages || 1, Math.round(n) || 1));
    if (target === S.pageNum) { updatePager(); return; }
    S.pageNum = target;
    S.srcPage = Math.max(1, S.pageNum + S.pageShift);
    S.rect = null;
    remember({ pageNum: target });
    updateRect();
    updatePager();
    await drawView();
  }

  $('s-prev').addEventListener('click', () => goPage(S.pageNum - 1));
  $('s-next-page').addEventListener('click', () => goPage(S.pageNum + 1));
  $('s-page-input').addEventListener('change', (e) => goPage(Number(fromArabicDigits(e.target.value))));
  $('s-page-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

  async function sourceSize() {
    if (S.kind === 'pdf') {
      const page = await S.pdf.getPage(S.pageNum);
      const vp = page.getViewport({ scale: 1 });
      return { w: vp.width, h: vp.height, page };
    }
    return { w: S.bitmap.width, h: S.bitmap.height };
  }

  async function drawView() {
    if (S.step !== 2 || (!S.pdf && !S.bitmap)) return;
    const ticket = S.ticket;
    const pageNum = S.pageNum;
    const src = await sourceSize();
    if (ticket !== S.ticket || pageNum !== S.pageNum) return;
    const availW = Math.max(160, view.clientWidth - 2);
    const availH = Math.max(180, view.clientHeight - 2);
    // الأساس: عرض الصفحة بعرض المساحة (خط مقروء) مع تمرير رأسي،
    // وعلى شاشة اللمس: الصفحة كاملة أولًا حتى يقدر يعلّم من غير تمرير.
    const fitWidth = availW / src.w;
    const fitPage = Math.min(fitWidth, availH / src.h);
    const base = coarse() ? fitPage : fitWidth;
    const k = Math.max(0.04, base * S.zoom);
    const cssW = Math.max(1, Math.round(src.w * k));
    const cssH = Math.max(1, Math.round(src.h * k));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (S.renderTask) { try { S.renderTask.cancel(); } catch (e) { /* */ } S.renderTask = null; }
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    inner.style.width = `${cssW}px`;
    inner.style.height = `${cssH}px`;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (S.kind === 'pdf') {
      const task = src.page.render({ canvasContext: ctx, viewport: src.page.getViewport({ scale: k * dpr }) });
      S.renderTask = task;
      try { await task.promise; } catch (err) { if (err && err.name !== 'RenderingCancelledException') console.warn(err); }
      if (S.renderTask === task) S.renderTask = null;
    } else {
      ctx.drawImage(S.bitmap, 0, 0, canvas.width, canvas.height);
    }
    view.dataset.ready = '1';
    updateRect();
  }

  let drag = null;
  function updateRect() {
    const r = S.rect;
    rectEl.hidden = !r;
    nextBtn.setAttribute('aria-disabled', r ? 'false' : 'true');
    // النص لا يتغيّر أثناء السحب، حتى لا تتحرك الصفحة تحت الإصبع
    if (!drag) {
      $('s-mark-say').textContent = r
        ? 'اسحب أي ركن لتعديل المربع.'
        : 'اسحب بإصبعك مربعًا حول المقطع الذي تريده.';
    }
    if (!r) {
      // سبب مقروء إن الزر مقفول: مفيش مقطع متحدّد
      if (!nextBtn.disabled) say('s-mark-status', 'اسحب مربعًا حول المقطع أولًا، ثم اضغط «التالي».', 'hint');
      return;
    }
    say('s-mark-status', '');
    rectEl.style.left = `${r.x * 100}%`;
    rectEl.style.top = `${r.y * 100}%`;
    rectEl.style.width = `${r.w * 100}%`;
    rectEl.style.height = `${r.h * 100}%`;
  }

  function point(e) {
    const b = inner.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(b.width, e.clientX - b.left)),
      y: Math.max(0, Math.min(b.height, e.clientY - b.top)),
      bw: b.width,
      bh: b.height,
    };
  }
  inner.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const p = point(e);
    const corner = e.target.closest && e.target.closest('.sview__handle');
    if (corner && S.rect) {
      // تحريك ركن واحد: الركن المقابل يبقى ثابتًا
      const r = S.rect;
      const c = corner.dataset.corner;
      const fx = (c === 'nw' || c === 'sw') ? r.x + r.w : r.x;
      const fy = (c === 'nw' || c === 'ne') ? r.y + r.h : r.y;
      drag = { x0: fx * p.bw, y0: fy * p.bh, prev: S.rect };
    } else {
      drag = { x0: p.x, y0: p.y, prev: S.rect };
    }
    try { inner.setPointerCapture(e.pointerId); } catch (err) { /* */ }
  });
  inner.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = point(e);
    const x = Math.min(drag.x0, p.x);
    const y = Math.min(drag.y0, p.y);
    const w = Math.abs(p.x - drag.x0);
    const h = Math.abs(p.y - drag.y0);
    if (w < MIN_RECT && h < MIN_RECT) return;
    S.rect = { x: x / p.bw, y: y / p.bh, w: w / p.bw, h: h / p.bh };
    updateRect();
  });
  const endDrag = () => {
    if (!drag) return;
    const r = S.rect;
    const b = inner.getBoundingClientRect();
    if (r && (r.w * b.width < MIN_RECT || r.h * b.height < MIN_RECT)) S.rect = drag.prev;
    drag = null;
    updateRect();
    if (S.rect) { say('s-mark-status', ''); resetExport(); }
  };
  inner.addEventListener('pointerup', endDrag);
  inner.addEventListener('pointercancel', endDrag);

  $('s-whole').addEventListener('click', () => {
    S.rect = { x: 0, y: 0, w: 1, h: 1 };
    updateRect();
    say('s-mark-status', '');
    resetExport();
  });

  nextBtn.addEventListener('click', async () => {
    if (!S.rect) {
      say('s-mark-status', 'اسحب مربعًا حول المقطع أولًا.', 'error');
      return;
    }
    nextBtn.disabled = true;
    say('s-mark-status', 'جارٍ تجهيز الوثيقة…');
    try {
      await buildDocument();
      say('s-mark-status', '');
      goto(3);
    } catch (err) {
      console.warn('[tawtheeq simple] crop', err);
      say('s-mark-status', 'تعذّر قص المقطع. جرّب مرة أخرى.', 'error');
    } finally {
      nextBtn.disabled = false;
    }
  });

  // ---------- قص المقطع بدقة عالية ----------
  async function cropDataUrl() {
    const r = S.rect;
    if (S.kind === 'pdf') {
      const page = await S.pdf.getPage(S.pageNum);
      const base = page.getViewport({ scale: 1 });
      const x = r.x * base.width;
      const y = r.y * base.height;
      const w = r.w * base.width;
      const h = r.h * base.height;
      let scale = CROP_DPI / 72;
      const longest = Math.max(w, h) * scale;
      if (longest > CROP_MAX_SIDE) scale *= CROP_MAX_SIDE / longest;
      const out = document.createElement('canvas');
      out.width = Math.max(8, Math.round(w * scale));
      out.height = Math.max(8, Math.round(h * scale));
      const ctx = out.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
      await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale }) }).promise;
      return out.toDataURL('image/jpeg', 0.92);
    }
    const bw = S.bitmap.width;
    const bh = S.bitmap.height;
    const sx = Math.round(r.x * bw);
    const sy = Math.round(r.y * bh);
    const sw = Math.max(8, Math.min(bw - sx, Math.round(r.w * bw)));
    const sh = Math.max(8, Math.min(bh - sy, Math.round(r.h * bh)));
    const k = Math.min(1, CROP_MAX_SIDE / Math.max(sw, sh));
    const out = document.createElement('canvas');
    out.width = Math.round(sw * k);
    out.height = Math.round(sh * k);
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(S.bitmap, sx, sy, sw, sh, 0, 0, out.width, out.height);
    return out.toDataURL('image/jpeg', 0.92);
  }

  // صفحة A4 بيضاء: المقطع في الأعلى بعرض الصفحة، وتحته سطر المصدر باسم الكتاب ورقم الصفحة
  const measCtx = document.createElement('canvas').getContext('2d');

  function sourceLine(title, page) {
    const t = String(title || '').trim();
    const num = toArabicDigits(page);
    return t ? `المصدر: «${t}»، ص${num}` : `المصدر: ص${num}`;
  }

  function lineCount(ctx, text, maxW) {
    const words = String(text).split(/\s+/).filter(Boolean);
    if (!words.length) return 1;
    const space = ctx.measureText('\u0020').width;
    let lines = 1;
    let cur = 0;
    for (const w of words) {
      const ww = ctx.measureText(w).width;
      if (cur && cur + space + ww > maxW) { lines += 1; cur = ww; } else { cur += (cur ? space : 0) + ww; }
    }
    return lines;
  }

  // سطر المصدر لازم يسع سطرين: نصغّر الخط، وبعدين نقصّر العنوان لو لزم
  function fitSource(title, page, maxW) {
    const sizes = [28, 26, 24, 22, 20];
    for (const size of sizes) {
      measCtx.font = fontStr({ font: 'Amiri' }, size);
      if (lineCount(measCtx, sourceLine(title, page), maxW) <= 2) return { text: sourceLine(title, page), size };
    }
    const size = sizes[sizes.length - 1];
    measCtx.font = fontStr({ font: 'Amiri' }, size);
    let words = String(title || '').split(/\s+/).filter(Boolean);
    while (words.length > 1) {
      words = words.slice(0, -1);
      const text = sourceLine(`${words.join(' ')}…`, page);
      if (lineCount(measCtx, text, maxW) <= 2) return { text, size };
    }
    return { text: sourceLine('', page), size };
  }

  function a4Page(img) {
    const PAD = 72;
    const maxW = PAGE_W - PAD * 2;
    const maxH = PAGE_H - PAD * 2 - SOURCE_BLOCK;
    const ratio = img.naturalWidth / img.naturalHeight || 1;
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) { h = maxH; w = h * ratio; }
    const elements = [
      el('image', { asset: 'simple-crop', x: Math.round((PAGE_W - w) / 2), y: PAD, w: Math.round(w), h: Math.round(h), fit: 'contain', z: 2 }),
    ];
    // سطر المصدر للكتب وللصور معًا
    const src = fitSource(S.name, S.srcPage, maxW);
    elements.push(el('line', { x: PAD, y: PAGE_H - PAD - 96, w: maxW, h: 2, color: '#c9a227', z: 1 }));
    elements.push(el('text', {
      x: PAD, y: PAGE_H - PAD - 84, w: maxW, h: 84,
      text: src.text,
      size: src.size, align: 'center', lineHeight: 1.5, padding: 0, color: '#333333', z: 2,
    }));
    return { id: 'simple-page', sourcePdfPage: S.kind === 'pdf' ? S.pageNum : null, bg: '#FFFFFF', elements };
  }

  const imageFor = (id) => (id === 'simple-crop' ? S.cropImg : null);

  function resetExport() {
    S.blob = null;
    S.preparing = null;
    say('s-export-status', '');
    $('s-download').hidden = true;
    $('s-again').hidden = true;
  }

  const titleInput = $('s-title');
  const pageInput = $('s-page-num');

  function fillSourceFields() {
    if (titleInput) titleInput.value = S.name || '';
    if (pageInput) pageInput.value = toArabicDigits(S.srcPage || 1);
  }

  let fieldTimer = null;
  function scheduleCompose() {
    clearTimeout(fieldTimer);
    fieldTimer = setTimeout(() => { if (S.cropImg) composeDocument(); }, 350);
  }

  titleInput.addEventListener('change', () => {
    const v = titleInput.value.replace(/\s+/g, ' ').trim().replace(/^«|»$/g, '');
    if (!S.cropImg) return;
    clearTimeout(fieldTimer);
    S.name = v;
    remember({ title: v });
    composeDocument();
  });
  titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') titleInput.blur(); });
  titleInput.addEventListener('input', () => {
    S.name = titleInput.value.replace(/\s+/g, ' ').trim();
    scheduleCompose();
  });
  pageInput.addEventListener('input', () => {
    const raw = fromArabicDigits(pageInput.value).replace(/[^0-9]/g, '');
    S.srcPage = raw ? Math.max(1, Math.min(9999, Number(raw))) : Math.max(1, S.pageNum + S.pageShift);
    S.pageShift = S.srcPage - S.pageNum;
    scheduleCompose();
  });
  pageInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  pageInput.addEventListener('change', () => {
    if (!S.cropImg) return;
    clearTimeout(fieldTimer);
    composeDocument();
  });

  async function buildDocument() {
    resetExport();
    S.builtRect = S.rect;
    S.cropImg = await loadImage(await cropDataUrl());
    fillSourceFields();
    composeDocument();
  }

  // تُعاد عند تغيير اسم الكتاب: نفس المقطع، سطر مصدر جديد
  function composeDocument() {
    resetExport();
    S.page = a4Page(S.cropImg);
    const preview = renderToCanvas(S.page, { imageFor }, 0.5);
    preview.id = 's-preview-canvas';
    preview.setAttribute('role', 'img');
    preview.setAttribute('aria-label', 'معاينة الوثيقة');
    $('s-preview').replaceChildren(preview);
    const base = `${S.name || (S.kind === 'image' ? 'صورة' : 'كتاب')} ص${toArabicDigits(S.srcPage)}`;
    S.filename = `توثيق - ${base}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ');
    const page = S.page;
    // نجهّز الملف في الخلفية حتى يعمل زر التصدير فورًا (المشاركة تحتاج ضغطة حديثة)
    S.preparing = projectToPdf([page], imageFor, 2, { title: base }).then((blob) => {
      if (S.page === page) S.blob = blob;
      return blob;
    });
    S.preparing.catch((err) => console.warn('[tawtheeq simple] pdf', err));
  }

  // ---------- الخطوة ٣: صدّر ----------
  async function getBlob() {
    if (S.blob) return S.blob;
    if (!S.preparing) throw new Error('no-document');
    say('s-export-status', 'لحظة، الوثيقة تُجهَّز…');
    return S.preparing;
  }

  if (coarse()) {
    exportBtn.textContent = 'أرسل أو احفظ الوثيقة';
    $('s-export-say').textContent = 'اضغط الزر لترسل الوثيقة (واتساب أو بريد) أو تحفظها على الموبايل.';
  }

  const done = (text) => {
    say('s-export-status', text, text ? 'ok' : '');
    $('s-again').hidden = false;
  };

  exportBtn.addEventListener('click', async () => {
    exportBtn.disabled = true;
    try {
      const blob = await getBlob();
      if (coarse()) {
        try {
          if (await shareBlob(blob, S.filename, S.filename.replace(/\.pdf$/, ''))) {
            done('تم الإرسال.');
            $('s-download').hidden = false;
            return;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            say('s-export-status', '');
            $('s-download').hidden = false;
            $('s-again').hidden = false;
            return;
          }
          console.warn('[tawtheeq simple] share', err);
        }
      }
      download(blob, S.filename);
      done('تم حفظ الوثيقة في التنزيلات.');
    } catch (err) {
      console.warn('[tawtheeq simple] export', err);
      say('s-export-status', 'تعذّر تجهيز الوثيقة. ارجع خطوة وجرّب مرة أخرى.', 'error');
    } finally {
      exportBtn.disabled = false;
    }
  });

  $('s-download').addEventListener('click', async () => {
    try {
      download(await getBlob(), S.filename);
      done('تم حفظ الوثيقة في التنزيلات.');
    } catch (err) {
      say('s-export-status', 'تعذّر تجهيز الوثيقة. ارجع خطوة وجرّب مرة أخرى.', 'error');
    }
  });

  // ---------- تنقّل ----------
  function stepBack() {
    if (S.step <= 1) return;
    if (histStep() === S.step) history.back(); // يمرّ على popstate أدناه
    else goto(S.step - 1);
  }
  $('s-back').addEventListener('click', stepBack);

  // مقطع آخر من نفس الكتاب: نرجع لنفس الصفحة بمربع فاضي
  $('s-again').addEventListener('click', () => {
    S.rect = null;
    updateRect();
    stepBack();
  });

  window.addEventListener('popstate', (e) => {
    if (currentMode() !== 'simple') return;
    const want = (e.state && e.state.sstep) || 1;
    const can = (S.page && S.builtRect === S.rect) ? 3 : (S.pdf || S.bitmap) ? 2 : 1;
    const step = Math.min(want, can);
    if (step !== want) { try { history.replaceState({ ...(history.state || {}), sstep: step }, ''); } catch (err) { /* */ } }
    if (step !== S.step) goto(step, { push: false });
  });

  $('s-advanced').addEventListener('click', () => {
    setMode('advanced');
    if (onAdvanced) onAdvanced();
  });

  // ---------- تكبير / تصغير ----------
  function updateZoomUi() {
    const val = $('s-zoom-val');
    if (val) val.textContent = `${toArabicDigits(Math.round(S.zoom * 100))}٪`;
    const out = $('s-zoom-out');
    const inn = $('s-zoom-in');
    if (out) out.disabled = S.zoom <= ZOOM_STEPS[0] + 1e-6;
    if (inn) inn.disabled = S.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 1e-6;
  }

  function zoomTo(next) {
    const clamped = Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], Math.max(ZOOM_STEPS[0], next));
    if (Math.abs(clamped - S.zoom) < 1e-6) return;
    S.zoom = clamped;
    updateZoomUi();
    drawView();
  }

  $('s-zoom-in').addEventListener('click', () => {
    const next = ZOOM_STEPS.find((z) => z > S.zoom + 1e-6);
    zoomTo(next || ZOOM_STEPS[ZOOM_STEPS.length - 1]);
  });
  $('s-zoom-out').addEventListener('click', () => {
    let prev = ZOOM_STEPS[0];
    for (const z of ZOOM_STEPS) if (z < S.zoom - 1e-6) prev = z;
    zoomTo(prev);
  });

  let resizeTimer = null;
  const scheduleRedraw = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (currentMode() === 'simple' && S.step === 2) drawView(); }, 120);
  };
  window.addEventListener('resize', scheduleRedraw);
  if (typeof ResizeObserver === 'function') {
    // تغيّر مساحة العرض نفسها (نافذة أصغر/أكبر) يعيد الحساب
    new ResizeObserver(scheduleRedraw).observe(view);
  }

  goto(1);
  updateZoomUi();
  ensureFonts().catch(() => { /* نقيس بأقرب خط متاح */ });
  root.dataset.ready = '1';
  return { state: S, goto, openFile, redraw: drawView };
}
