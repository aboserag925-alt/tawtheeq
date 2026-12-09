import { PAGE_W, PAGE_H, FONT_STACKS } from './state.js';
import { isEdited } from './book.js';

export function fontStr(el, size = el.size) {
  const fam = FONT_STACKS[el.font] || el.font || 'Amiri, serif';
  return `${el.bold ? 700 : 400} ${size}px ${fam}`;
}

export function layoutText(ctx, el) {
  const pad = el.padding ?? 6;
  const maxW = Math.max(20, el.w - pad * 2);
  const size = el.size || 36;
  ctx.font = fontStr(el, size);
  const spaceW = ctx.measureText('\u0020').width || size * 0.25;
  const lines = [];
  const paras = String(el.text ?? '').split('\n');
  for (const para of paras) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push({ text: '', words: [], width: 0, paraEnd: true }); continue; }
    let cur = [];
    let curW = 0;
    for (const w of words) {
      const wW = ctx.measureText(w).width;
      if (cur.length && curW + spaceW + wW > maxW) {
        lines.push({ text: cur.join(' '), words: cur, width: curW });
        cur = [w]; curW = wW;
      } else {
        curW += (cur.length ? spaceW : 0) + wW;
        cur.push(w);
      }
    }
    if (cur.length) lines.push({ text: cur.join(' '), words: cur, width: curW, paraEnd: true });
  }
  const lh = size * (el.lineHeight || 1.8);
  const height = lines.length * lh + pad * 2;
  return { lines, lh, pad, maxW, height, spaceW };
}

// مواضع رسم السطر: كل مقطع {text, x, align} بنفس منطق الكانفس (textAlign + اتجاه rtl).
// المعاينة وPNG وPDF النصّي كلهم بيستخدموا الدالة دي، فالكلمات بتقع في نفس المكان.
export function placeLine(ctx, line, el, box, L) {
  if (!line.words.length) return [];
  const right = box.x + box.w - L.pad;
  const justify = el.align === 'justify' && !line.paraEnd && line.words.length > 1;
  if (!justify) {
    const align = el.align === 'center' ? 'center' : el.align === 'left' ? 'left' : 'right';
    const x = el.align === 'center' ? box.x + box.w / 2 : el.align === 'left' ? box.x + L.pad : right;
    return [{ text: line.text, x, align }];
  }
  const extra = (L.maxW - line.width) / (line.words.length - 1);
  const gap = L.spaceW + Math.max(0, Math.min(extra, L.spaceW * 1.8));
  const out = [];
  let x = right;
  for (const w of line.words) {
    out.push({ text: w, x, align: 'right' });
    x -= ctx.measureText(w).width + gap;
  }
  return out;
}

function drawLine(ctx, line, el, box, L, y) {
  for (const run of placeLine(ctx, line, el, box, L)) {
    ctx.textAlign = run.align;
    ctx.fillText(run.text, run.x, y);
  }
}

// تخطيط نص العنصر كاملًا: السطور بمواضعها (خط الوسط y) ومستطيلات التظليل.
export function textLayout(ctx, el, box) {
  const lines = [];
  const highlights = [];
  if (el.type === 'bar') {
    const inner = { ...el, padding: el.padding ?? 22, align: el.align || 'center' };
    const L = layoutText(ctx, inner);
    ctx.font = fontStr(el, el.size);
    const top = box.y + Math.max(0, (box.h - L.height) / 2);
    const lbox = { ...box, y: top, h: box.h };
    let y = top + L.pad + L.lh / 2;
    for (const line of L.lines) {
      lines.push({ y, runs: placeLine(ctx, line, inner, lbox, L) });
      y += L.lh;
    }
    return { L, lines, highlights };
  }
  const L = layoutText(ctx, el);
  ctx.font = fontStr(el, el.size);
  let y = box.y + L.pad + L.lh / 2;
  for (const line of L.lines) {
    if (el.highlight && line.words.length) {
      const w = (el.align === 'justify' && !line.paraEnd) ? L.maxW : Math.min(line.width, L.maxW);
      const x = el.align === 'center' ? box.x + box.w / 2 - w / 2 : el.align === 'left' ? box.x + L.pad : box.x + box.w - L.pad - w;
      highlights.push({ x: x - 6, y: y - L.lh / 2 + 3, w: w + 12, h: L.lh - 6 });
    }
    lines.push({ y, runs: placeLine(ctx, line, el, box, L) });
    y += L.lh;
  }
  return { L, lines, highlights };
}

function drawTextBlock(ctx, el, box) {
  const T = textLayout(ctx, el, box);
  ctx.textBaseline = 'middle';
  T.highlights.forEach((h) => {
    ctx.save();
    ctx.fillStyle = el.highlightColor || '#F5A57C';
    ctx.fillRect(h.x, h.y, h.w, h.h);
    ctx.restore();
  });
  ctx.font = fontStr(el, el.size);
  ctx.fillStyle = el.color || '#111';
  for (const line of T.lines) {
    for (const run of line.runs) {
      ctx.textAlign = run.align;
      ctx.fillText(run.text, run.x, line.y);
    }
  }
  return T.L.height;
}

function drawBar(ctx, el, box) {
  ctx.fillStyle = el.fill || '#111111';
  ctx.fillRect(box.x, box.y, box.w, box.h);
  const T = textLayout(ctx, el, box);
  ctx.font = fontStr(el, el.size);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = el.color || '#fff';
  for (const line of T.lines) {
    for (const run of line.runs) {
      ctx.textAlign = run.align;
      ctx.fillText(run.text, run.x, line.y);
    }
  }
  return Math.max(box.h, T.L.height);
}

export function drawImage(ctx, el, box, opts) {
  const img = el.asset && opts.imageFor ? opts.imageFor(el.asset) : null;
  ctx.save();
  if (el.border) {
    ctx.strokeStyle = '#c9a227';
    ctx.lineWidth = 3;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
  }
  if (!img) {
    ctx.fillStyle = 'rgba(0,0,0,.06)';
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeStyle = 'rgba(0,0,0,.25)';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
    return box.h;
  }
  const ir = img.width / img.height;
  const br = box.w / box.h;
  if (el.fit === 'cover') {
    let sw = img.width, sh = img.height, sx = 0, sy = 0;
    if (ir > br) { sw = img.height * br; sx = (img.width - sw) / 2; } else { sh = img.width / br; sy = (img.height - sh) / 2; }
    ctx.drawImage(img, sx, sy, sw, sh, box.x, box.y, box.w, box.h);
  } else {
    let dw = box.w, dh = box.w / ir;
    if (dh > box.h) { dh = box.h; dw = box.h * ir; }
    ctx.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
  }
  ctx.restore();
  return box.h;
}

export function computeBox(ctx, el, opts = {}) {
  const box = { x: el.x, y: el.y, w: el.w, h: el.h };
  if (el.type === 'text' || el.type === 'quote') {
    const L = layoutText(ctx, el);
    box.h = L.height;
  }
  if (el.type === 'bar') {
    const L = layoutText(ctx, { ...el, padding: el.padding ?? 22 });
    box.h = Math.max(el.h || 0, L.height);
  }
  return box;
}

// تنبيه ثابت على الصفحة (وفي التصدير) إن النص اتعدّل يدويًا بعد القص
export function drawEditedBadge(ctx, box) {
  const label = 'النص معدّل يدويًا';
  ctx.save();
  ctx.font = '400 18px Cairo, sans-serif';
  const padX = 9;
  const w = ctx.measureText(label).width + padX * 2;
  const h = 26;
  const x = box.x;
  const y = box.y + 2;
  ctx.fillStyle = 'rgba(138, 90, 31, 0.92)';
  ctx.beginPath();
  const r = 6;
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w - padX, y + h / 2 + 1);
  ctx.restore();
}

// رسم عنصر واحد داخل صندوقه (بدون الدوران والشفافية: دول على المستدعي)
export function drawElement(ctx, el, box, opts = {}) {
  if (el.type === 'bar') drawBar(ctx, el, box);
  else if (el.type === 'text' || el.type === 'quote') {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x - 2, box.y - 2, box.w + 4, box.h + 4);
    ctx.clip();
    drawTextBlock(ctx, el, box);
    if (isEdited(el)) drawEditedBadge(ctx, box);
    ctx.restore();
  } else if (el.type === 'image') drawImage(ctx, el, box, opts);
  else if (el.type === 'line') {
    ctx.fillStyle = el.color || '#d9c48a';
    ctx.fillRect(box.x, box.y, box.w, el.h || 2);
  }
}

export function renderPage(ctx, page, opts = {}) {
  const boxes = {};
  ctx.save();
  // اتجاه القاعدة عربي: بدون السطر ده كانفس التصدير المنفصل يرسم النص بترتيب LTR
  // فتطلع «لا» و«ين» مقلوبة، بينما كانفس المعاينة (داخل مستند RTL) يطلع سليمًا.
  ctx.direction = 'rtl';
  ctx.fillStyle = page.bg || '#FBF4E4';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  const els = [...page.elements].sort((a, b) => (a.z || 0) - (b.z || 0));
  for (const el of els) {
    const box = computeBox(ctx, el, opts);
    boxes[el.id] = box;
    ctx.save();
    ctx.globalAlpha = el.opacity ?? 1;
    if (el.rot) {
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      ctx.translate(cx, cy);
      ctx.rotate((el.rot * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }
    drawElement(ctx, el, box, opts);
    ctx.restore();
  }
  ctx.restore();
  return boxes;
}

export function newCanvas(scale = 1) {
  const c = document.createElement('canvas');
  c.width = Math.round(PAGE_W * scale);
  c.height = Math.round(PAGE_H * scale);
  return c;
}

export function renderToCanvas(page, opts = {}, scale = 1) {
  const canvas = newCanvas(scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  renderPage(ctx, page, opts);
  return canvas;
}
