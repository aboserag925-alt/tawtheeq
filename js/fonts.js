// تحميل الخطوط قبل أي رسم: المعاينة والتصدير لازم يستخدموا نفس الخط المحمّل،
// ومفيش سقوط صامت لخط النظام لو الخط المطلوب مش متاح.
const FAMILIES = ['Amiri', 'Cairo'];
const WEIGHTS = [400, 700];
const SAMPLE = 'الحمد لله رب العالمين — لا إله إلا الله';
const PROBE = 'الحمد لله رب العالمين';
const SPECS = [];
for (const family of FAMILIES) {
  for (const weight of WEIGHTS) SPECS.push(`${weight} 40px ${family}`);
}
SPECS.push('400 40px serif', '700 40px serif', '400 40px sans-serif', '700 40px sans-serif');

let ready = null;

export function ensureFonts() {
  if (ready) return ready;
  ready = (async () => {
    if (!document.fonts) return;
    await Promise.all(SPECS.map((spec) => document.fonts.load(spec, SAMPLE).catch(() => null)));
    try { await document.fonts.ready; } catch (err) { /* متصفح قديم */ }
  })();
  return ready;
}

function probeCtx() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 8;
  return c.getContext('2d');
}

// هل الخط المطلوب هو اللي بيرسم فعلًا، ولا الكانفس سقط على خط النظام؟
// بنقارن عرض نفس النص بالخط المطلوب وبخط غير موجود: لو العرضين متساويين
// يبقى الرسم بيستخدم خط النظام (fallback) والناتج مش بتاعنا.
export function fontActive(family, bold = false) {
  if (!family) return false;
  const ctx = probeCtx();
  const size = 100;
  const weight = bold ? 700 : 400;
  ctx.font = `${weight} ${size}px ${family}, serif`;
  const withFamily = ctx.measureText(PROBE).width;
  ctx.font = `${weight} ${size}px "__tawtheeq_missing_font__", serif`;
  const fallback = ctx.measureText(PROBE).width;
  return Math.abs(withFamily - fallback) > 0.5;
}

export function fontAvailable(family, bold = false) {
  if (!family || family === 'serif' || family === 'sans-serif') return true;
  if (!document.fonts || !document.fonts.check) return true;
  const ok = document.fonts.check(`${bold ? 700 : 400} 40px ${family}`, SAMPLE);
  return ok && fontActive(family, bold);
}

export function missingFonts(pages) {
  const missing = new Set();
  for (const page of pages) {
    for (const el of page.elements || []) {
      if (el.type !== 'text' && el.type !== 'quote' && el.type !== 'bar') continue;
      const family = el.font || 'Amiri';
      if (!fontAvailable(family, !!el.bold)) missing.add(family);
    }
  }
  return [...missing];
}

export const FONT_PROBE = PROBE;
