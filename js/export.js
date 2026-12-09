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

export async function projectToPdf(pages, imageFor, scale = 2) {
  await ensureFonts();
  guardFonts(pages);
  if (!pages.length || ![1,2].includes(scale)) throw Error('invalid-export');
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
  return new Blob([buildPdf(items)], { type: 'application/pdf' });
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
