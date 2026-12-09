// بطاقة الكتاب + فرق الصفحات + سطر المصدر التلقائي
import { toArabicDigits } from './state.js';

export function emptyBook() {
  return { title: '', author: '', editor: '', publisher: '', edition: '', year: '', volume: '', offset: 0 };
}

export function bookOf(project) {
  if (!project.book) project.book = emptyBook();
  return project.book;
}

// رقم الصفحة المطبوع = رقم صفحة الـPDF + الفرق
export function printedPage(project, pdfPage) {
  const offset = Number(bookOf(project).offset) || 0;
  if (pdfPage === null || pdfPage === undefined || pdfPage === '') return null;
  const n = Number(pdfPage);
  if (!Number.isFinite(n) || n <= 0) return null;
  const printed = n + offset;
  return Number.isInteger(printed) && printed > 0 ? printed : null;
}

export function sourceLine(project, pdfPage) {
  const b = bookOf(project);
  const bits = [];
  if (b.title) bits.push(`«${b.title}»`);
  if (b.author) bits.push(`تأليف ${b.author}`);
  if (b.editor) bits.push(`تحقيق ${b.editor}`);
  if (b.publisher) bits.push(b.publisher);
  if (b.edition) bits.push(`الطبعة ${b.edition}`);
  if (b.year) bits.push(b.year);
  if (b.volume) bits.push(`ج${b.volume}`);
  const printed = printedPage(project, pdfPage);
  const num = printed === null ? '' : `، ص${toArabicDigits(printed)}`;
  return `المصدر: ${bits.length ? bits.join('، ') : '«اسم الكتاب»'}${num}`;
}

// العنصر ده سطر مصدر تلقائي بيتحدّث من بطاقة الكتاب والفرق
export function isAutoSource(el) {
  return !!(el && el.sourceAuto);
}

export function isEdited(el) {
  return !!(el && el.origin && typeof el.origin.text === 'string' && el.origin.text.length > 0 && el.text !== el.origin.text);
}
