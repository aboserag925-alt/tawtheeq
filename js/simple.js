// الوضع المبسّط: ثلاث خطوات وزر واحد في كل خطوة.
// ١. افتح الكتاب (PDF أو صورة/كاميرا)  ٢. علّم المقطع (مربع واحد بالسحب)  ٣. صدّر (PDF مقاس A4 + مشاركة/تنزيل)
// يعمل مستقلًا عن المشروع المفتوح في الأدوات المتقدمة: لا يغيّر صفحاته ولا الكتاب المفتوح فيها.
import { PAGE_W, PAGE_H, el, toArabicDigits } from './state.js';
import { renderToCanvas } from './render.js';
import { projectToPdf, download, shareBlob } from './export.js';

// مكتبة PDF كبيرة (~1.7 ميجا مع الـ worker)، فلا تُحمَّل إلا عند فتح كتاب PDF،
// حتى تظهر الشاشة الأولى وتشتغل أزرارها بسرعة على الموبايل.
let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdfjs/pdf.min.mjs').then((pdfjs) => {
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).toString();
      }
      return pdfjs;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
}
const CMAP = new URL('../vendor/pdfjs/cmaps/', import.meta.url).toString();
const STD = new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).toString();

const MODE_KEY = 'tawtheeq:mode';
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
const coarseNow = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
// نقرّر مرة واحدة عند الفتح: الموبايل يبقى موبايل حتى لو استُخدمت لوحة مفاتيح أثناء الكتابة
let touchDevice = null;
const coarse = () => (touchDevice ??= coarseNow());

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
    zoom: 1,          // معامل التكبير حول «ملء العرض» (١ = العرض الافتراضي)
    fit: null,        // آخر حساب: ملء العرض وملء الصفحة
    sourcePage: 0,    // رقم الصفحة الذي يكتبه المستخدم لصورة صفحة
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
    $('s-open-say').textContent = 'الكتاب عندك على الجهاز، أو صوّر صفحة بالكاميرا.';
  } else {
    $('s-open-say').textContent = 'ملف الكتاب من جهازك، أو صورة صفحة.';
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
        const pdfjs = await loadPdfjs();
        const pdf = await pdfjs.getDocument({ data, cMapUrl: CMAP, cMapPacked: true, standardFontDataUrl: STD, isEvalSupported: false }).promise;
        if (ticket !== S.ticket) { pdf.destroy(); return; }
        // اسم الكتاب من بيانات الملف نفسه إن وُجد، وإلا من اسم الملف (ويبقى قابلًا للتعديل)
        S.metaTitle = '';
        try {
          const md = await pdf.getMetadata();
          const raw = md && md.info && typeof md.info.Title === 'string' ? md.info.Title.trim() : '';
          if (raw && raw.length > 1 && !/^(untitled|document|بدون عنوان)$/i.test(raw)) S.metaTitle = raw.replace(/\s+/g, ' ');
        } catch (e) { /* لا بيانات وصفية */ }
        release();
        S.kind = 'pdf';
        S.pdf = pdf;
        S.numPages = pdf.numPages;
        S.pageNum = 1;
      } else if (isImage(file)) {
        S.metaTitle = '';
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
      S.name = resume ? (resume.title || cleanName(resume.name)) : (S.metaTitle || cleanName(file.name));
      S.book = ticket;
      S.rot = 0;
      if (resume && S.kind === 'pdf') S.pageNum = Math.max(1, Math.min(S.numPages, Number(resume.pageNum) || 1));
      S.rect = null;
      S.sourcePage = 0;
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
      // لفّ الصفحة يخصّ صور الكاميرا وصفحات الـPDF المائلة؛ على الكمبيوتر مع كتاب عادي لا داعي له
      $('s-rotate').hidden = S.kind === 'pdf' && !coarse();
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
    const availW = Math.max(160, view.clientWidth - 8);
    const availH = Math.max(240, view.clientHeight - 8);
    // ملء العرض أولًا: على اللابتوب كانت الصفحة كلها تُصغَّر لتدخل الارتفاع فيصير النص غير مقروء.
    // على اللمس نعرض الصفحة كاملة (التمرير داخل الصفحة يتعارض مع سحب المربع)، والتكبير متاح بزر.
    const fitW = availW / src.w;
    const fitPage = Math.min(fitW, availH / src.h);
    const base = coarse() ? fitPage : fitW;
    S.fit = { fitW, fitPage };
    const k = Math.min(Math.max(base * S.zoom, fitPage), fitW * 4);
    updateZoom();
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
    if (S.rect) {
      const top = rectEl.offsetTop - 24;
      if (top > view.scrollTop || top + rectEl.offsetHeight < view.scrollTop) view.scrollTop = Math.max(0, top);
    }
  }

  // أزرار التكبير: تعمل حول «ملء العرض»، و«الصفحة كاملة» ترجع لأصغر مقاس يظهر الصفحة كلها
  function updateZoom() {
    const z = $('s-zoom');
    if (!z) return;
    z.hidden = !(S.pdf || S.bitmap);
    if (!S.fit) return;
    $('s-zoom-in').disabled = S.zoom >= 3.9;
    $('s-zoom-out').disabled = S.zoom <= S.fit.fitPage / S.fit.fitW + 0.001;
  }
  async function zoomBy(mult) {
    if (!S.fit) return;
    S.zoom = Math.min(4, Math.max(S.fit.fitPage / S.fit.fitW, S.zoom * mult));
    await drawView();
  }
  $('s-zoom-in').addEventListener('click', () => zoomBy(1.25));
  $('s-zoom-out').addEventListener('click', () => zoomBy(1 / 1.25));
  $('s-zoom-fit').addEventListener('click', async () => {
    if (!S.fit) return;
    S.zoom = S.fit.fitPage / S.fit.fitW;
    await drawView();
    view.scrollTop = 0;
  });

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
    // صورة الصفحة ليس لها عدّاد صفحات؛ رقمها يكتبه المستخدم أو يُترك بلا رقم
    const page = Number(item.pageNum) > 0 ? `، ص${toArabicDigits(item.pageNum)}` : '';
    return `المصدر: ${title}${page}`;
  }

  // ترصّ المقاطع من أعلى الصفحة لأسفل، وتبدأ صفحة جديدة لما المقطع ما يكفيش
  function layoutPages(items) {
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
      const withSource = true;
      const extra = withSource ? SRC_H + 14 : 0;
      const ratio = item.img.naturalWidth / item.img.naturalHeight || 1;
      const fullH = PAGE_H - PAD * 2 - extra;
      let w = maxW;
      let h = w / ratio;
      if (h > fullH) { h = fullH; w = h * ratio; }
      if (elements.length && y + h + extra > PAGE_H - PAD) flush();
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

  const unitWord = (n, one, two, few, many) => {
    if (n === 1) return one;
    if (n === 2) return two;
    return `${toArabicDigits(n)} ${n >= 3 && n <= 10 ? few : many}`;
  };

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

  // رقم الصفحة لصورة صفحة مصوّرة: يكتبه المستخدم لأن الصورة ليس فيها عدّاد صفحات
  const pageInputEl = $('s-source-page');
  pageInputEl.addEventListener('change', () => {
    const n = Math.max(0, Math.round(Number(fromArabicDigits(pageInputEl.value)) || 0));
    pageInputEl.value = n ? toArabicDigits(n) : '';
    S.sourcePage = n;
    if (!S.current || S.current.kind === 'pdf') return;
    for (const item of docItems()) if (item.book === S.book) item.pageNum = n;
    composeDocument();
  });
  pageInputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') pageInputEl.blur(); });

  async function buildDocument() {
    resetExport();
    S.builtRect = S.rect;
    const img = await loadImage(await cropDataUrl());
    S.current = {
      img,
      kind: S.kind,
      title: S.name,
      pageNum: S.kind === 'pdf' ? S.pageNum : (S.sourcePage || 0),
      book: S.book,
    };
    // سطر المصدر لكل شيء، من كتاب أو صورة: اسم المصدر دائمًا قابل للتعديل، ورقم الصفحة للصورة يدويًا
    $('s-title-row').hidden = false;
    $('s-title-label').textContent = S.kind === 'pdf' ? 'اسم الكتاب في سطر المصدر' : 'اسم الكتاب أو المصدر';
    $('s-title').value = S.name;
    $('s-page-row').hidden = S.kind === 'pdf';
    if (S.kind !== 'pdf') $('s-source-page').value = S.sourcePage ? toArabicDigits(S.sourcePage) : '';
    composeDocument();
  }

  // تُعاد عند تغيير اسم الكتاب أو إضافة مقطع أو بدء وثيقة جديدة
  function composeDocument() {
    resetExport();
    const items = docItems();
    const pages = layoutPages(items);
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
    // عدّاد ظاهر دائمًا: كم صفحة وكم مقطع
    const pagesTxt = unitWord(pages.length, 'صفحة واحدة', 'صفحتان', 'صفحات', 'صفحة');
    const itemsTxt = unitWord(n, 'مقطع واحد', 'مقطعان', 'مقاطع', 'مقطعًا');
    $('s-count').textContent = `الوثيقة الآن: ${pagesTxt}، فيها ${itemsTxt}.`;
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
    $('s-export-say').textContent = 'الوثيقة جاهزة، ترسلها أو تحفظها بضغطة واحدة.';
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
