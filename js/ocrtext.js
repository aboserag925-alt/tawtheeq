// تنظيف ناتج التعرّف الضوئي (OCR) العربي. دوال صافية بلا DOM حتى تُختبر بسهولة.

const TASHKEEL = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;
const TATWEEL = /ـ/g;
const BIDI_MARKS = /[‎‏‪-‮⁦-⁩]/g;
const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g;

export function stripTashkeel(text) {
  return text.replace(TASHKEEL, '');
}

function arabicRatio(text) {
  const letters = text.replace(/[\s\d\p{P}]/gu, '').length;
  if (!letters) return 0;
  return (text.match(ARABIC) || []).length / letters;
}

// تصحيح علامات الترقيم اللاتينية التي يخرجها Tesseract مكان العربية
function fixPunctuation(line, wholeText) {
  let out = line
    .replace(/,/g, '،')
    .replace(/;/g, '؛')
    .replace(/\?/g, '؟')
    .replace(/\s*--+\s*/g, ' — ');
  // فاصلة أميري العربية تُقرأ أحيانًا «»» — فقط لو النص كله بلا «
  if (!wholeText.includes('«')) out = out.replace(/»/g, '،');
  // لا مسافة قبل علامة الترقيم، ومسافة واحدة بعدها
  out = out.replace(/\s+([،؛؟:.!])/g, '$1');
  return out;
}

function cleanLine(line, wholeText, arabic) {
  let out = line.replace(BIDI_MARKS, '').replace(TATWEEL, '');
  if (arabic) out = fixPunctuation(out, wholeText);
  return out.replace(/[ \t\u00A0]+/g, ' ').trim();
}

/**
 * paragraphs: مصفوفة فقرات، كل فقرة مصفوفة أسطر نصية (كما خرجت من Tesseract).
 * options.keepTashkeel: يُبقي الحركات المقروءة (غالبًا ناقصة أو خاطئة في الكتب المشكولة).
 * options.keepLines: يحافظ على أسطر الكتاب كما هي بدل دمجها داخل الفقرة.
 */
export function formatOcr(paragraphs, { keepTashkeel = false, keepLines = false } = {}) {
  const whole = paragraphs.flat().join('\n');
  const arabic = arabicRatio(whole) > 0.5;
  const out = [];
  for (const para of paragraphs) {
    let lines = para.map((l) => cleanLine(l, whole, arabic)).filter(Boolean);
    if (!keepTashkeel) lines = lines.map((l) => stripTashkeel(l).replace(/ +/g, ' ').trim()).filter(Boolean);
    if (!lines.length) continue;
    out.push(keepLines ? lines.join('\n') : lines.join(' '));
  }
  return out.join(keepLines ? '\n\n' : '\n');
}

// يحوّل نتيجة tesseract.js (blocks) إلى فقرات من أسطر.
// Tesseract يجمع أحيانًا العنوان والفقرات المتتالية في فقرة واحدة، فنقسمها أيضًا
// عند كل سطر قصير واضح (آخر سطر في فقرة مضبوطة، أو عنوان في الوسط).
const SHORT_LINE = 0.7;
export function paragraphsFromResult(data) {
  const paras = [];
  for (const block of data?.blocks || []) {
    const lines = (block.paragraphs || []).flatMap((p) => p.lines || []);
    const width = (l) => (l.bbox ? l.bbox.x1 - l.bbox.x0 : 0);
    const maxW = Math.max(0, ...lines.map(width));
    for (const p of block.paragraphs || []) {
      let current = [];
      for (const l of p.lines || []) {
        const text = (l.text || '').replace(/\n/g, ' ');
        if (!text.trim()) continue;
        current.push(text);
        if (maxW > 0 && width(l) < maxW * SHORT_LINE) {
          paras.push(current);
          current = [];
        }
      }
      if (current.length) paras.push(current);
    }
  }
  if (!paras.length && data?.text) {
    return data.text.split(/\n\s*\n/).map((p) => p.split('\n').filter((t) => t.trim())).filter((p) => p.length);
  }
  return paras;
}
