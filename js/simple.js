// الوضع المبسّط: ثلاث خطوات وزر واحد في كل خطوة.
// ١. افتح الكتاب (PDF أو صورة/كاميرا)  ٢. علّم المقطع (مربع واحد بالسحب)  ٣. صدّر (PDF مقاس A4 + مشاركة/تنزيل)
// يعمل مستقلًا عن المشروع المفتوح في الأدوات المتقدمة: لا يغيّر صفحاته ولا الكتاب المفتوح فيها.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { PAGE_W, PAGE_H, el, toArabicDigits } from './state.js';
import { renderToCanvas } from './render.js';
import { projectToPdf, download, shareBlob } from './export.js';

if (!pdfjs.GlobalWorkerOptions.workerSrc) {
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).toString();
}
const CMAP = new URL('../vendor/pdfjs/cmaps/', import.meta.url).toString();
const STD = new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).toString();

const MODE_KEY = 'tawtheeq:mode';
const COVER_KEY = 'tawtheeq:simple-cover';
const CROP_DPI = 300;
const CROP_MAX_SIDE = 4000;
const MIN_RECT = 14; // أقل من كده يُعتبر لمسة مش سحب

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
    items: [],        // مقاطع سابقة في نفس الوثيقة
    current: null,    // المقطع الحالي (صورته، الكتاب، الصفحة)
    pages: null,
    book: 0,          // رقم الكتاب المفتوح (لتعديل اسمه في كل مقاطعه)
    rot: 0,           // لفّ صفحة الـPDF بالدرجات
    blob: null,
    preparing: null,
    filename: '',
    ticket: 0,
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
    $('s-open').textContent = has ? 'افتح كتابًا آخر' : 'افتح الكتاب';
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
      S.name = resume ? (resume.title || cleanName(resume.name)) : cleanName(file.name);
      S.book = ticket;
      S.rot = 0;
      if (resume && S.kind === 'pdf') S.pageNum = Math.max(1, Math.min(S.numPages, Number(resume.pageNum) || 1));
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

  const pdfRotation = (page) => ((page.rotate || 0) + S.rot) % 360;

  async function sourceSize() {
    if (S.kind === 'pdf') {
      const page = await S.pdf.getPage(S.pageNum);
      const vp = page.getViewport({ scale: 1, rotation: pdfRotation(page) });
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
    const availW = Math.max(160, view.clientWidth - 4);
    const availH = Math.max(240, view.clientHeight - 4);
    const k = Math.min(availW / src.w, availH / src.h);
    const cssW = Math.max(1, Math.floor(src.w * k));
    const cssH = Math.max(1, Math.floor(src.h * k));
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
      const task = src.page.render({ canvasContext: ctx, viewport: src.page.getViewport({ scale: k * dpr, rotation: pdfRotation(src.page) }) });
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
    if (!r) return;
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

  // صورة الكاميرا طالعة بالعرض أو مقلوبة: لفّة ربع دورة مع كل ضغطة
  $('s-rotate').addEventListener('click', async () => {
    if (S.kind === 'pdf') {
      S.rot = (S.rot + 90) % 360;
    } else if (S.bitmap) {
      const src = S.bitmap;
      const c = document.createElement('canvas');
      c.width = src.height;
      c.height = src.width;
      const ctx = c.getContext('2d');
      ctx.translate(c.width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(src, 0, 0);
      if (typeof src.close === 'function') src.close();
      S.bitmap = c;
    } else return;
    S.rect = null;
    updateRect();
    resetExport();
    await drawView();
  });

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
      const rotation = pdfRotation(page);
      const base = page.getViewport({ scale: 1, rotation });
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
      await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale, rotation, offsetX: -x * scale, offsetY: -y * scale }) }).promise;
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

  // ---------- الوثيقة: مقطع أو أكثر، تحت كل مقطع سطر مصدره ----------
  // S.items: المقاطع التي أُضيفت للوثيقة قبل المقطع الحالي (S.current)
  const PAD = 72;
  const GAP = 44;
  const SRC_H = 56;

  function sourceText(item) {
    const title = item.title ? `«${item.title}»` : 'الكتاب';
    return `المصدر: ${title}، ص${toArabicDigits(item.pageNum)}`;
  }

  // ترصّ المقاطع من أعلى الصفحة لأسفل، وتبدأ صفحة جديدة لما المقطع ما يكفيش
  function layoutPages(items, pageOf = []) {
    const maxW = PAGE_W - PAD * 2;
    const pages = [];
    let elements = null;
    let y = 0;
    let firstPdfPage = null;
    const flush = () => {
      if (elements && elements.length) pages.push({ id: `simple-page-${pages.length + 1}`, sourcePdfPage: firstPdfPage, bg: '#FFFFFF', elements });
      elements = [];
      y = PAD;
      firstPdfPage = null;
    };
    flush();
    items.forEach((item, i) => {
      const withSource = item.kind === 'pdf';
      const extra = withSource ? SRC_H + 14 : 0;
      const ratio = item.img.naturalWidth / item.img.naturalHeight || 1;
      const fullH = PAGE_H - PAD * 2 - extra;
      let w = maxW;
      let h = w / ratio;
      if (h > fullH) { h = fullH; w = h * ratio; }
      if (elements.length && y + h + extra > PAGE_H - PAD) flush();
      pageOf[i] = pages.length + 1;
      if (elements.length) {
        elements.push(el('line', { x: PAD + maxW / 4, y: y - GAP / 2 - 1, w: maxW / 2, h: 2, color: '#c9a227', z: 1 }));
      }
      elements.push(el('image', { asset: `simple-crop-${i}`, x: Math.round((PAGE_W - w) / 2), y: Math.round(y), w: Math.round(w), h: Math.round(h), fit: 'contain', z: 2 }));
      y += h;
      if (withSource) {
        if (firstPdfPage == null) firstPdfPage = item.pageNum;
        elements.push(el('text', {
          x: PAD, y: Math.round(y + 14), w: maxW, h: SRC_H,
          text: sourceText(item),
          size: 28, align: 'center', lineHeight: 1.6, padding: 0, color: '#333333', z: 2,
        }));
        y += extra;
      }
      y += GAP;
    });
    flush();
    return pages;
  }

  // ---------- صفحة الغلاف والفهرس (اختيارية، للوثيقة اللي فيها أكتر من مقطع) ----------
  const COVER_ROWS_FIRST = 11;
  const COVER_ROWS_NEXT = 19;
  const ROW_H = 74;

  function cleanDate(v) { return String(v).replace(/[\u200e\u200f\u061c]/g, '').replace(/\s+/g, ' ').trim(); }
  function todayLine(now = new Date()) {
    const parts = [];
    try {
      const hijri = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long', year: 'numeric' }).format(now);
      parts.push(cleanDate(hijri).replace(/\s*هـ$/, '') + 'هـ');
    } catch (e) { /* التقويم الهجري غير متاح */ }
    try {
      const greg = new Intl.DateTimeFormat('ar-EG-u-nu-arab', { day: 'numeric', month: 'long', year: 'numeric' }).format(now);
      parts.push(cleanDate(greg) + 'م');
    } catch (e) { parts.push(toArabicDigits(now.toLocaleDateString())); }
    return parts.join(' الموافق ');
  }

  const unitWord = (n, one, two, few, many) => {
    if (n === 1) return one;
    if (n === 2) return two;
    return `${toArabicDigits(n)} ${n >= 3 && n <= 10 ? few : many}`;
  };

  function indexRow(item, i, page, y) {
    const maxW = PAGE_W - PAD * 2;
    const name = item.kind === 'pdf' ? `«${item.title || 'الكتاب'}»، ص${toArabicDigits(item.pageNum)}` : (item.title ? `«${item.title}»` : 'صورة صفحة');
    return [
      el('text', { x: PAD + 150, y, w: maxW - 150, h: 60, text: `(${toArabicDigits(i + 1)}) ${name}`, size: 34, align: 'right', lineHeight: 1.5, padding: 0, color: '#1b1b1b', z: 2 }),
      el('text', { x: PAD, y, w: 140, h: 60, text: `صفحة ${toArabicDigits(page)}`, size: 30, align: 'left', lineHeight: 1.6, padding: 0, color: '#6b5a20', z: 2 }),
      el('line', { x: PAD, y: y + ROW_H - 12, w: maxW, h: 1, color: '#e4dcc4', z: 1 }),
    ];
  }

  function coverPages(items, pageOf) {
    const maxW = PAGE_W - PAD * 2;
    const titles = [...new Set(items.map((it) => it.title).filter(Boolean))];
    const books = new Set(items.map((it) => it.book)).size;
    const heading = titles.length === 1 ? `«${titles[0]}»` : 'مقتطفات موثّقة';
    const count = `${unitWord(items.length, 'مقطع واحد', 'مقطعان', 'مقاطع', 'مقطعًا')}`
      + (books > 1 ? ` من ${unitWord(books, 'كتاب واحد', 'كتابين', 'كتب', 'كتابًا')}` : '');
    const rowsTotal = items.length;
    const extraIndexPages = rowsTotal > COVER_ROWS_FIRST ? Math.ceil((rowsTotal - COVER_ROWS_FIRST) / COVER_ROWS_NEXT) : 0;
    const shift = 1 + extraIndexPages;
    const first = [
      el('line', { x: PAD, y: PAD + 20, w: maxW, h: 4, color: '#c9a227', z: 1 }),
      el('line', { x: PAD, y: PAD + 32, w: maxW, h: 1, color: '#c9a227', z: 1 }),
      el('text', { x: PAD, y: 250, w: maxW, h: 60, text: titles.length === 1 ? 'مقتطفات موثّقة من كتاب' : 'وثيقة', size: 34, align: 'center', lineHeight: 1.5, padding: 0, color: '#8a6d1a', z: 2, font: 'Cairo' }),
      el('text', { x: PAD, y: 330, w: maxW, h: 150, text: heading, size: 78, bold: true, align: 'center', lineHeight: 1.45, padding: 0, color: '#111111', z: 2 }),
      el('text', { x: PAD, y: 560, w: maxW, h: 60, text: `فيها ${count}`, size: 34, align: 'center', lineHeight: 1.5, padding: 0, color: '#444444', z: 2, font: 'Cairo' }),
      el('text', { x: PAD, y: 630, w: maxW, h: 60, text: todayLine(), size: 28, align: 'center', lineHeight: 1.5, padding: 0, color: '#666666', z: 2, font: 'Cairo' }),
      el('text', { x: PAD, y: 790, w: maxW, h: 70, text: 'الفهرس', size: 44, bold: true, align: 'right', lineHeight: 1.4, padding: 0, color: '#111111', z: 2 }),
      el('line', { x: PAD, y: 868, w: maxW, h: 3, color: '#c9a227', z: 1 }),
    ];
    const out = [{ id: 'simple-cover', sourcePdfPage: null, bg: '#FFFFFF', elements: first }];
    let y = 900;
    let onPage = 0;
    items.forEach((item, i) => {
      const cap = out.length === 1 ? COVER_ROWS_FIRST : COVER_ROWS_NEXT;
      if (onPage >= cap) {
        out.push({ id: `simple-index-${out.length + 1}`, sourcePdfPage: null, bg: '#FFFFFF', elements: [
          el('text', { x: PAD, y: PAD + 10, w: maxW, h: 70, text: 'الفهرس (تابع)', size: 40, bold: true, align: 'right', lineHeight: 1.4, padding: 0, color: '#111111', z: 2 }),
          el('line', { x: PAD, y: PAD + 86, w: maxW, h: 3, color: '#c9a227', z: 1 }),
        ] });
        y = PAD + 120;
        onPage = 0;
      }
      out[out.length - 1].elements.push(...indexRow(item, i, pageOf[i] + shift, y));
      y += ROW_H;
      onPage += 1;
    });
    return out;
  }

  // رقم الصفحة أسفل كل صفحة (مع الغلاف فقط، حتى يطابق الفهرس)
  function numberPages(pages) {
    pages.forEach((pg, i) => {
      if (i === 0) return;
      pg.elements.push(el('text', { x: 0, y: PAGE_H - 62, w: PAGE_W, h: 44, text: `— ${toArabicDigits(i + 1)} —`, size: 24, align: 'center', lineHeight: 1.5, padding: 0, color: '#888888', z: 2, font: 'Cairo' }));
    });
    return pages;
  }

  const coverWanted = () => { try { return localStorage.getItem(COVER_KEY) === '1'; } catch (e) { return false; } };

  const docItems = () => (S.current ? [...S.items, S.current] : [...S.items]);
  const imageFor = (id) => {
    const m = /^simple-crop-(\d+)$/.exec(id);
    const item = m && docItems()[Number(m[1])];
    return item ? item.img : null;
  };

  function resetExport() {
    S.blob = null;
    S.preparing = null;
    say('s-export-status', '');
    $('s-download').hidden = true;
    $('s-where').hidden = true;
  }

  // «أين الوثيقة؟»: بعد الحفظ نقول للمستخدم بالضبط أين ذهب الملف
  function showWhere(how) {
    const name = `«${S.filename}»`;
    let text;
    if (how === 'shared') {
      text = 'أُرسلت الوثيقة إلى التطبيق الذي اخترته (واتساب أو البريد مثلًا). إن أردت نسخة على الموبايل نفسه فاضغط «احفظ الوثيقة على الجهاز» بالأسفل.';
    } else if (coarse()) {
      text = `حُفظت باسم ${name} في مجلد «التنزيلات». تجدها في تطبيق «الملفات» على الموبايل، أو من إشعار التنزيل أعلى الشاشة.`;
    } else {
      text = `حُفظت باسم ${name} في مجلد «التنزيلات» على جهازك. افتحها من أيقونة التنزيلات في المتصفح، أو من مجلد «التنزيلات» في الكمبيوتر.`;
    }
    $('s-where-text').textContent = text;
    $('s-where').hidden = false;
  }

  const coverBox = $('s-cover');
  coverBox.checked = coverWanted();
  coverBox.addEventListener('change', () => {
    try { localStorage.setItem(COVER_KEY, coverBox.checked ? '1' : '0'); } catch (e) { /* */ }
    if (S.current || S.items.length) composeDocument();
  });

  const titleInput = $('s-title');
  titleInput.addEventListener('change', () => {
    const v = titleInput.value.replace(/\s+/g, ' ').trim().replace(/^«|»$/g, '');
    if (v === S.name || !S.current) return;
    S.name = v;
    remember({ title: v });
    // نفس الكتاب في كل مقاطع الوثيقة يأخذ الاسم الجديد
    for (const item of docItems()) if (item.book === S.book) item.title = v;
    composeDocument();
  });
  titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') titleInput.blur(); });

  async function buildDocument() {
    resetExport();
    S.builtRect = S.rect;
    const img = await loadImage(await cropDataUrl());
    S.current = { img, kind: S.kind, title: S.name, pageNum: S.pageNum, book: S.book };
    $('s-title-row').hidden = S.kind !== 'pdf';
    $('s-title').value = S.name;
    composeDocument();
  }

  // تُعاد عند تغيير اسم الكتاب أو إضافة مقطع أو بدء وثيقة جديدة
  function composeDocument() {
    resetExport();
    const items = docItems();
    const pageOf = [];
    let pages = layoutPages(items, pageOf);
    const withCover = items.length > 1 && $('s-cover').checked;
    if (withCover) pages = numberPages([...coverPages(items, pageOf), ...pages]);
    S.pages = pages;
    S.page = pages[0];
    const previews = pages.map((pg, i) => {
      const c = renderToCanvas(pg, { imageFor }, 0.5);
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', pages.length > 1 ? `معاينة الصفحة ${toArabicDigits(i + 1)}` : 'معاينة الوثيقة');
      return c;
    });
    previews[0].id = 's-preview-canvas';
    $('s-preview').replaceChildren(...previews);
    $('s-preview').dataset.pages = String(pages.length);
    const n = items.length;
    $('s-new-doc').hidden = n < 2;
    $('s-cover-row').hidden = n < 2;
    // عدّاد ظاهر دائمًا: كم صفحة وكم مقطع
    const pagesTxt = unitWord(pages.length, 'صفحة واحدة', 'صفحتان', 'صفحات', 'صفحة');
    const itemsTxt = unitWord(n, 'مقطع واحد', 'مقطعان', 'مقاطع', 'مقطعًا');
    $('s-count').textContent = `الوثيقة الآن: ${pagesTxt}${withCover ? ' (منها صفحة الغلاف)' : ''}، فيها ${itemsTxt}.`;
    const cur = items[items.length - 1];
    let base = cur.kind === 'pdf' ? `${cur.title || 'كتاب'} ص${toArabicDigits(cur.pageNum)}` : (cur.title || 'صورة');
    if (n > 1) base = `${items[0].title || 'مقتطفات'} - ${toArabicDigits(n)} مقاطع`;
    S.filename = `توثيق - ${base}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ');
    // نجهّز الملف في الخلفية حتى يعمل زر الحفظ فورًا (المشاركة تحتاج ضغطة حديثة)
    S.preparing = projectToPdf(pages, imageFor, 2, { title: base }).then((blob) => {
      if (S.pages === pages) S.blob = blob;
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
            showWhere('shared');
            return;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            say('s-export-status', '');
            $('s-download').hidden = false;
            return;
          }
          console.warn('[tawtheeq simple] share', err);
        }
      }
      download(blob, S.filename);
      done('تم حفظ الوثيقة في التنزيلات.');
      showWhere('saved');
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
      showWhere('saved');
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

  // مقطع آخر لنفس الوثيقة: المقطع الحالي يدخل الوثيقة، ونرجع لنفس الصفحة بمربع فاضي
  $('s-again').addEventListener('click', () => {
    if (S.current) S.items.push(S.current);
    S.current = null;
    S.page = null;
    S.rect = null;
    updateRect();
    stepBack();
  });

  // وثيقة جديدة: تبقى بالمقطع الحالي وحده
  $('s-new-doc').addEventListener('click', () => {
    S.items = [];
    composeDocument();
    say('s-export-status', 'بدأت وثيقة جديدة بهذا المقطع فقط.', 'ok');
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

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (currentMode() === 'simple' && S.step === 2) drawView(); }, 150);
  });

  goto(1);
  root.dataset.ready = '1';
  return { state: S, goto, openFile, redraw: drawView };
}
