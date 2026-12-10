// التعرّف الضوئي على النص العربي (OCR) داخل الجهاز بالكامل: Tesseract (WebAssembly)
// وبيانات العربية تُحمَّل من ملفات التطبيق نفسه (vendor/tesseract)، وتُخزَّن أوفلاين
// مع باقي الملفات عبر الـservice worker. لا يُرسل أي شيء إلى أي خادم.
import { formatOcr, paragraphsFromResult } from './ocrtext.js';

const BASE = new URL('../vendor/tesseract/', import.meta.url);
const IDLE_MS = 2 * 60 * 1000;
// أقل ضلع للصورة قبل القراءة: Tesseract يقرأ أفضل حين يكون ارتفاع السطر ~٣٠ بكسل فأكثر
const MIN_LONG_SIDE = 1800;
const MAX_LONG_SIDE = 4200;
const PAD = 24;

let workerPromise = null;
let idleTimer = null;
let progressHandler = null;

// نفس اختبار wasm-feature-detect لـSIMD. كل متصفحات أندرويد وآيفون الحديثة تدعمه.
export function ocrSupported() {
  try {
    return typeof WebAssembly === 'object' && typeof Worker === 'function'
      && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch {
    return false;
  }
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { default: Tesseract } = await import('../vendor/tesseract/tesseract.esm.min.js');
      const worker = await Tesseract.createWorker('ara', Tesseract.OEM.LSTM_ONLY, {
        workerPath: new URL('worker.min.js', BASE).href,
        corePath: new URL('tesseract-core-simd-lstm.js', BASE).href,
        langPath: BASE.href.replace(/\/$/, ''),
        workerBlobURL: false,
        gzip: true,
        cacheMethod: 'none',
        logger: (m) => progressHandler?.(m),
        errorHandler: (err) => console.warn('ocr', err),
      });
      return worker;
    })();
    workerPromise.catch(() => { workerPromise = null; });
  }
  return workerPromise;
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { void stopOcr(); }, IDLE_MS);
}

export async function stopOcr() {
  clearTimeout(idleTimer);
  const p = workerPromise;
  workerPromise = null;
  if (!p) return;
  try { await (await p).terminate(); } catch { /* أُلغي قبل الجاهزية */ }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = src;
  });
}

// تجهيز الصورة: تكبير الصغير، تصغير العملاق، خلفية بيضاء وهامش حول النص
export async function prepareImage(source) {
  let img = source;
  if (typeof source === 'string') img = await loadImage(source);
  else if (source instanceof Blob) img = await loadImage(URL.createObjectURL(source));
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) throw new Error('empty image');
  const long = Math.max(w, h);
  let k = 1;
  if (long < MIN_LONG_SIDE) k = Math.min(3, MIN_LONG_SIDE / long);
  if (long * k > MAX_LONG_SIDE) k = MAX_LONG_SIDE / long;
  const out = document.createElement('canvas');
  out.width = Math.round(w * k) + PAD * 2;
  out.height = Math.round(h * k) + PAD * 2;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, PAD, PAD, Math.round(w * k), Math.round(h * k));
  if (source instanceof Blob) URL.revokeObjectURL(img.src);
  return out;
}

/**
 * يقرأ النص العربي من صورة (canvas أو img أو dataURL أو Blob).
 * onProgress({stage:'load'|'read', progress:0..1})
 * يرجع { paragraphs, confidence } — استخدم formatOcr لتحويل الفقرات إلى نص.
 */
export async function recognizeArabic(source, { onProgress } = {}) {
  if (!ocrSupported()) throw new Error('ocr-unsupported');
  clearTimeout(idleTimer);
  progressHandler = (m) => {
    const reading = m.status === 'recognizing text';
    onProgress?.({ stage: reading ? 'read' : 'load', progress: typeof m.progress === 'number' ? m.progress : 0 });
  };
  try {
    onProgress?.({ stage: 'load', progress: 0 });
    const canvas = await prepareImage(source);
    const worker = await getWorker();
    const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
    return { paragraphs: paragraphsFromResult(data), confidence: Math.round(data.confidence || 0) };
  } finally {
    progressHandler = null;
    scheduleIdle();
  }
}

export { formatOcr };
