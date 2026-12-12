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
    cropImg: null,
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

  function goto(step) {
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
  $('s-open').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) await openFile(file);
  });

  async function openFile(file) {
    const ticket = ++S.ticket;
    say('s-open-status', 'جارٍ فتح الكتاب…');
    $('s-open').disabled = true;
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
      S.name = (file.name || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
      S.rect = null;
      say('s-open-status', '');
      updatePager();
      updateRect();
      goto(2);
    } catch (err) {
      console.warn('[tawtheeq simple] open', err);
      say('s-open-status', 'تعذّر فتح هذا الملف. جرّب ملفًا آخر.', 'error');
    } finally {
      $('s-open').disabled = false;
    }
  }

  function release() {
    if (S.renderTask) { try { S.renderTask.cancel(); } catch (e) { /* */ } S.renderTask = null; }
    if (S.pdf) { try { S.pdf.destroy(); } catch (e) { /* */ } }
    if (S.bitmap && typeof S.bitmap.close === 'function') S.bitmap.close();
    S.pdf = null;
    S.bitmap = null;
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

  function updateRect() {
    const r = S.rect;
    rectEl.hidden = !r;
    nextBtn.setAttribute('aria-disabled', r ? 'false' : 'true');
    if (!r) return;
    rectEl.style.left = `${r.x * 100}%`;
    rectEl.style.top = `${r.y * 100}%`;
    rectEl.style.width = `${r.w * 100}%`;
    rectEl.style.height = `${r.h * 100}%`;
  }

  let drag = null;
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
    drag = { x0: p.x, y0: p.y, prev: S.rect };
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

  // صفحة A4 بيضاء: المقطع في الأعلى بعرض الصفحة، وتحته سطر المصدر برقم الصفحة (للكتب)
  function a4Page(img) {
    const PAD = 72;
    const withSource = S.kind === 'pdf';
    const maxW = PAGE_W - PAD * 2;
    const maxH = PAGE_H - PAD * 2 - (withSource ? 110 : 0);
    const ratio = img.naturalWidth / img.naturalHeight || 1;
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) { h = maxH; w = h * ratio; }
    const elements = [
      el('image', { asset: 'simple-crop', x: Math.round((PAGE_W - w) / 2), y: PAD, w: Math.round(w), h: Math.round(h), fit: 'contain', z: 2 }),
    ];
    if (withSource) {
      const title = S.name ? `«${S.name}»` : 'الكتاب';
      elements.push(el('line', { x: PAD, y: PAGE_H - PAD - 74, w: maxW, h: 2, color: '#c9a227', z: 1 }));
      elements.push(el('text', {
        x: PAD, y: PAGE_H - PAD - 60, w: maxW, h: 56,
        text: `المصدر: ${title}، ص${toArabicDigits(S.pageNum)}`,
        size: 28, align: 'center', lineHeight: 1.6, padding: 0, color: '#333333', z: 2,
      }));
    }
    return { id: 'simple-page', sourcePdfPage: withSource ? S.pageNum : null, bg: '#FFFFFF', elements };
  }

  const imageFor = (id) => (id === 'simple-crop' ? S.cropImg : null);

  function resetExport() {
    S.blob = null;
    S.preparing = null;
    say('s-export-status', '');
    $('s-download').hidden = true;
  }

  async function buildDocument() {
    resetExport();
    S.cropImg = await loadImage(await cropDataUrl());
    S.page = a4Page(S.cropImg);
    const preview = renderToCanvas(S.page, { imageFor }, 0.5);
    preview.id = 's-preview-canvas';
    preview.setAttribute('role', 'img');
    preview.setAttribute('aria-label', 'معاينة الوثيقة');
    $('s-preview').replaceChildren(preview);
    const base = S.kind === 'pdf' ? `${S.name || 'كتاب'} ص${toArabicDigits(S.pageNum)}` : (S.name || 'صورة');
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

  exportBtn.addEventListener('click', async () => {
    exportBtn.disabled = true;
    try {
      const blob = await getBlob();
      if (coarse()) {
        try {
          if (await shareBlob(blob, S.filename, S.filename.replace(/\.pdf$/, ''))) {
            say('s-export-status', 'تمّت المشاركة.', 'ok');
            $('s-download').hidden = false;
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
      say('s-export-status', 'تم حفظ الوثيقة في التنزيلات.', 'ok');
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
      say('s-export-status', 'تم حفظ الوثيقة في التنزيلات.', 'ok');
    } catch (err) {
      say('s-export-status', 'تعذّر تجهيز الوثيقة. ارجع خطوة وجرّب مرة أخرى.', 'error');
    }
  });

  // ---------- تنقّل ----------
  $('s-back').addEventListener('click', () => {
    if (S.step === 3) goto(2);
    else if (S.step === 2) goto(1);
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
