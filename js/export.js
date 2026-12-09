import { renderToCanvas } from './render.js';
import { buildPdf } from './pdfwriter.js';
import { ensureFonts, missingFonts } from './fonts.js';

function guardFonts(pages) {
  const missing = missingFonts(pages);
  if (missing.length) throw new Error(`font-missing:${missing.join(',')}`);
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob-failed'))), type, quality);
  });
}

export async function renderPageCanvas(page, imageFor, scale = 2) {
  await ensureFonts();
  guardFonts([page]);
  return renderToCanvas(page, { imageFor }, scale);
}

export async function pageToPng(page, imageFor, scale = 2) {
  const canvas = await renderPageCanvas(page, imageFor, scale);
  return { blob: await canvasToBlob(canvas, 'image/png'), canvas };
}

// PDF نصّي (قابل للبحث والنسخ) هو الافتراضي؛ لو فشل لأي سبب (متصفح قديم بدون
// WebAssembly، ملف خط ناقص) يرجع لتصدير الصور القديم بدل ما التصدير يقف.
// النتيجة فيها .textMode = 'text' أو 'image'.
export async function projectToPdf(pages, imageFor, scale = 2, opts = {}) {
  await ensureFonts();
  guardFonts(pages);
  if (!pages.length || ![1,2].includes(scale)) throw Error('invalid-export');
  if (opts.mode !== 'image') {
    try {
      const { buildTextPdf } = await import('./textpdf.js');
      const bytes = await buildTextPdf(pages, { imageFor, title: opts.title, scale });
      const blob = new Blob([bytes], { type: 'application/pdf' });
      blob.textMode = 'text';
      return blob;
    } catch (err) {
      if (opts.mode === 'text') throw err;
      console.warn('[tawtheeq] text PDF failed, falling back to image PDF', err);
    }
  }
  return imagePdf(pages, imageFor, scale);
}

async function imagePdf(pages, imageFor, scale) {
  const items = [];
  for (const page of pages) {
    const canvas = renderToCanvas(page, { imageFor }, scale);
    try {
      const jpeg = new Uint8Array(await (await canvasToBlob(canvas, 'image/jpeg', 0.92)).arrayBuffer());
      items.push({ jpeg, w: canvas.width, h: canvas.height });
    } finally {
      canvas.width = canvas.height = 1;
    }
  }
  const blob = new Blob([buildPdf(items)], { type: 'application/pdf' });
  blob.textMode = 'image';
  return blob;
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

export async function shareBlob(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file], title: title || filename });
    return true;
  }
  return false;
}
