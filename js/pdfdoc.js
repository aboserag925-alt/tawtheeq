import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).toString();
const CMAP = new URL('../vendor/pdfjs/cmaps/', import.meta.url).toString();
const STD = new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).toString();

export const doc = { pdf: null, numPages: 0, page: 1, scale: 1.2, name: '', fingerprint: '' };

export async function openPdf(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const hash = await crypto.subtle.digest('SHA-256', data);
  const fingerprint = Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,'0')).join('');
  const pdf = await pdfjs.getDocument({ data, cMapUrl: CMAP, cMapPacked: true, standardFontDataUrl: STD, isEvalSupported: false }).promise;
  doc.pdf = pdf;
  doc.numPages = pdf.numPages;
  doc.page = 1;
  doc.name = file.name || 'book.pdf';
  doc.fingerprint = fingerprint;
  return doc;
}

export async function renderPdfPage({ canvas, textLayer }) {
  if (!doc.pdf) return null;
  const page = await doc.pdf.getPage(doc.page);
  const viewport = page.getViewport({ scale: doc.scale });
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  canvas.style.width = `${Math.round(viewport.width)}px`;
  canvas.style.height = `${Math.round(viewport.height)}px`;
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  if (textLayer) await buildTextLayer(page, viewport, textLayer, canvas);
  return { width: viewport.width, height: viewport.height };
}

async function buildTextLayer(page, viewport, layer, canvas) {
  layer.innerHTML = '';
  layer.style.width = `${canvas.width}px`;
  layer.style.height = `${canvas.height}px`;
  const tc = await page.getTextContent();
  const frag = document.createDocumentFragment();
  for (const item of tc.items) {
    if (!item.str || !item.str.trim()) continue;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || 10;
    const span = document.createElement('span');
    span.textContent = item.str;
    span.style.left = `${tx[4]}px`;
    span.style.top = `${tx[5] - fontHeight}px`;
    span.style.fontSize = `${fontHeight}px`;
    span.style.fontFamily = 'sans-serif';
    frag.appendChild(span);
  }
  layer.appendChild(frag);
  const spans = layer.querySelectorAll('span');
  const items = tc.items.filter((i) => i.str && i.str.trim());
  spans.forEach((span, i) => {
    const item = items[i];
    const target = item.width * viewport.scale;
    const w = span.getBoundingClientRect().width || 1;
    if (target > 0) span.style.transform = `scaleX(${target / w})`;
  });
}

export async function extractPageText(pageNum = doc.page) {
  if (!doc.pdf) return '';
  const page = await doc.pdf.getPage(pageNum);
  const tc = await page.getTextContent();
  const items = tc.items.filter((i) => i.str && i.str.trim());
  if (!items.length) return '';

  const rows = [];
  for (const it of items) {
    const y = it.transform[5];
    const x = it.transform[4];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    let row = rows.find((r) => Math.abs(r.y - y) < h * 0.6);
    if (!row) { row = { y, h, items: [] }; rows.push(row); }
    row.items.push({ x, w: it.width || 0, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);

  const joined = items.map((i) => i.str).join('');
  const arabic = (joined.match(/[\u0600-\u06FF\uFB50-\uFEFF]/g) || []).length;
  const letters = joined.replace(/\s/g, '').length || 1;
  const rtl = arabic / letters > 0.3;

  return rows
    .map((r) => {
      const sorted = r.items.sort((a, b) => (rtl ? b.x - a.x : a.x - b.x));
      let out = '';
      let prev = null;
      for (const item of sorted) {
        if (prev) {
          const gap = rtl ? prev.x - item.x - prev.w : item.x - prev.x - prev.w;
          if (gap > r.h * 0.3) out += ' ';
        }
        out += item.s;
        prev = item;
      }
      return out.normalize('NFKC').replace(/\s+/g, ' ').trim();
    })
    .filter(Boolean)
    .join('\n');
}

export function cropFromCanvas(sourceCanvas, rect) {
  // rect بوحدات CSS نسبةً لعنصر الكانفس المعروض
  const cssW = parseFloat(sourceCanvas.style.width) || sourceCanvas.width;
  const k = sourceCanvas.width / cssW;
  const sx = Math.max(0, Math.round(rect.x * k));
  const sy = Math.max(0, Math.round(rect.y * k));
  const sw = Math.min(sourceCanvas.width - sx, Math.round(rect.w * k));
  const sh = Math.min(sourceCanvas.height - sy, Math.round(rect.h * k));
  if (sw < 8 || sh < 8) return null;
  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  out.getContext('2d').drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return out.toDataURL('image/jpeg', 0.94);
}

// قص بدقة عالية: يعيد رسم المنطقة من الـPDF نفسه بدل نسخ بكسلات الشاشة،
// حتى لا يخرج المقطع مغبّشًا في التصدير (عرض الصفحة المصدَّرة 2480 بكسل).
export const CROP_DPI = 300;
const CROP_MAX_SIDE = 4000;

export async function cropFromPdf(displayCanvas, rect, dpi = CROP_DPI) {
  if (!doc.pdf) return null;
  const page = await doc.pdf.getPage(doc.page);
  const base = page.getViewport({ scale: 1 });
  const cssW = parseFloat(displayCanvas.style.width) || displayCanvas.width;
  const cssPerPt = cssW / base.width;
  let scale = dpi / 72;
  let k = scale / cssPerPt;
  const longest = Math.max(rect.w, rect.h) * k;
  if (longest > CROP_MAX_SIDE) { scale *= CROP_MAX_SIDE / longest; k = scale / cssPerPt; }
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const w = Math.min(rect.w, cssW - x);
  const cssH = parseFloat(displayCanvas.style.height) || displayCanvas.height;
  const h = Math.min(rect.h, cssH - y);
  const outW = Math.round(w * k);
  const outH = Math.round(h * k);
  if (outW < 8 || outH < 8) return null;
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, outW, outH);
  const viewport = page.getViewport({ scale, offsetX: -x * k, offsetY: -y * k });
  await page.render({ canvasContext: ctx, viewport }).promise;
  return out.toDataURL('image/jpeg', 0.92);
}

// مقياس يجعل عرض الصفحة الحالية مساويًا للعرض المعطى (بالبكسل)
export async function fitWidthScale(width) {
  if (!doc.pdf || !(width > 0)) return null;
  const page = await doc.pdf.getPage(doc.page);
  const w = page.getViewport({ scale: 1 }).width;
  return Math.max(0.5, Math.min(2.5, Math.round((width / w) * 100) / 100));
}

// الصفحة الحالية كاملة على canvas بدقة معيّنة (بلا ضغط JPEG) — للتعرّف الضوئي على النص
export async function renderPageCanvas(dpi = 300, maxSide = 4200) {
  if (!doc.pdf) return null;
  const page = await doc.pdf.getPage(doc.page);
  const base = page.getViewport({ scale: 1 });
  let scale = dpi / 72;
  const longest = Math.max(base.width, base.height) * scale;
  if (longest > maxSide) scale *= maxSide / longest;
  const viewport = page.getViewport({ scale });
  const out = document.createElement('canvas');
  out.width = Math.round(viewport.width);
  out.height = Math.round(viewport.height);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return out;
}
