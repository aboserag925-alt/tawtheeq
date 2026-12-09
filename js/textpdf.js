// PDF نصّي قابل للبحث والنسخ: النص يُكتب حروفًا حقيقية بخطَّي أميري والقاهرة
// (مضمّنين داخل الملف بعد تقليصهما للحروف المستخدمة)، والصور تبقى صورًا.
//
// - التشكيل (وصل الحروف، اللام ألف، مواضع الحركات) من HarfBuzz نفسه اللي بيستخدمه المتصفح،
//   فشكل الكلمة في الـPDF هو شكلها في المعاينة.
// - مواضع السطور والكلمات من نفس دوال التخطيط في render.js (placeLine/textLayout).
// - الحروف تُكتب بترتيب القراءة، وكل حرف له ToUnicode بنص عنقوده الأصلي (الحرف + حركاته)،
//   والحركات نفسها بتترسم رسمًا؛ فالبحث والنسخ يرجّعوا النص العربي الأصلي مش أشكال العرض.
// - عنصر بخط النظام (serif / sans-serif) مينفعش يتضمّن: يترسم صورة وفوقه نص مخفي للبحث.
import { PAGE_W, PAGE_H } from './state.js';
import { computeBox, textLayout, fontStr, drawElement } from './render.js';
import { isEdited } from './book.js';
import { PdfWriter, utf16Hex, A4 } from './pdfwriter.js';

const HB_URL = new URL('../vendor/harfbuzzjs/index.mjs', import.meta.url).href;
const SUBSET_WASM = new URL('../vendor/harfbuzzjs/harfbuzz-subset.wasm', import.meta.url).href;
const FONT_URL = (file) => new URL(`../fonts/pdf/${file}.ttf`, import.meta.url).href;

// العائلات اللي ليها ملف خط نقدر نضمّنه
const EMBEDDABLE = {
  Amiri: { file: 'amiri', ps: 'Amiri' },
  Cairo: { file: 'cairo', ps: 'Cairo' },
};
// خط النظام يترسم صورة؛ النص المخفي فوقه بأقرب خط مضمّن
const INVISIBLE_FOR = { serif: 'Amiri', 'sans-serif': 'Cairo' };

let IMG_SCALE = 2; // الصور: ×2 من بكسلات الصفحة (≈300dpi على A4)، و×1 للدقة الاقتصادية (≈150dpi)
const PT = A4[0] / PAGE_W; // بكسل الصفحة ← نقطة PDF

let hbPromise = null;
function loadHb() {
  if (!hbPromise) hbPromise = import(HB_URL);
  return hbPromise;
}

let subsetPromise = null;
function loadSubsetter() {
  if (!subsetPromise) {
    subsetPromise = (async () => {
      const res = await fetch(SUBSET_WASM);
      if (!res.ok) throw new Error('subset-wasm');
      const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
      return instance.exports;
    })().catch((err) => { subsetPromise = null; throw err; });
  }
  return subsetPromise;
}

// ---------- الخطوط ----------
const faceCache = new Map();

export function faceKey(family, bold) {
  return `${family}-${bold ? 700 : 400}`;
}

function readTables(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint16(4);
  const tables = {};
  for (let i = 0; i < n; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(bytes[rec], bytes[rec + 1], bytes[rec + 2], bytes[rec + 3]);
    tables[tag] = dv.getUint32(rec + 8);
  }
  const head = tables.head;
  const hhea = tables.hhea;
  const os2 = tables['OS/2'];
  const m = {
    upem: dv.getUint16(head + 18),
    bbox: [dv.getInt16(head + 36), dv.getInt16(head + 38), dv.getInt16(head + 40), dv.getInt16(head + 42)],
    ascent: dv.getInt16(hhea + 4),
    descent: dv.getInt16(hhea + 6),
    capHeight: 0,
  };
  if (os2 && dv.getUint16(os2) >= 2) m.capHeight = dv.getInt16(os2 + 88);
  if (!m.capHeight) m.capHeight = m.ascent;
  return m;
}

export async function loadFace(family, bold) {
  const key = faceKey(family, bold);
  if (faceCache.has(key)) return faceCache.get(key);
  const spec = EMBEDDABLE[family];
  if (!spec) throw new Error(`font-not-embeddable:${family}`);
  const p = (async () => {
    const hb = await loadHb();
    const weight = bold ? 700 : 400;
    const res = await fetch(FONT_URL(`${spec.file}-${weight}`));
    if (!res.ok) throw new Error(`font-missing:${family}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const face = new hb.Face(new hb.Blob(bytes));
    const font = new hb.Font(face);
    return {
      key,
      family,
      bold,
      psName: `${spec.ps}-${bold ? 'Bold' : 'Regular'}`,
      bytes,
      hb,
      face,
      font,
      metrics: readTables(bytes),
      unicodes: new Set(face.collectUnicodes()),
      tatweel: font.nominalGlyph(0x0640) || 0,
    };
  })();
  faceCache.set(key, p);
  p.catch(() => faceCache.delete(key));
  return p;
}

const MARKS_ONLY = /^\p{M}+$/u;
const IGNORABLE = /[\s​-‏‪-‮⁦-⁩­﻿ـ]/u;

// هل الخط يغطي كل حروف النص؟ (التطويل والمحارف غير المرئية مستثناة)
export function covers(face, text) {
  for (const ch of String(text ?? '')) {
    if (IGNORABLE.test(ch)) continue;
    if (!face.unicodes.has(ch.codePointAt(0))) return false;
  }
  return true;
}

// ---------- اتجاه النص (نسخة مبسّطة من خوارزمية Unicode Bidi لفقرة عربية) ----------
const T_R = 1;
const T_L = 2;
const T_NUM = 3;
const T_N = 4;
const MARK = /\p{M}/u;
const LETTER = /\p{L}/u;
const NUM_SEP = new Set([',', '.', ':', '/', '٫', '٬', '،']);

function charType(cp, ch) {
  if ((cp >= 0x30 && cp <= 0x39) || (cp >= 0x660 && cp <= 0x669) || (cp >= 0x6f0 && cp <= 0x6f9)) return T_NUM;
  if (MARK.test(ch)) return 0; // يتبع ما قبله
  if (cp === 0x060c || cp === 0x061b || (cp >= 0x066a && cp <= 0x066c)) return T_N;
  if ((cp >= 0x0590 && cp <= 0x08ff) || (cp >= 0xfb1d && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfefe)) return T_R;
  if (LETTER.test(ch)) return T_L;
  return T_N;
}

// يقسم النص لمقاطع بنفس الاتجاه، بالترتيب البصري من اليسار لليمين.
export function bidiRuns(text) {
  const chars = [];
  let i = 0;
  for (const ch of text) {
    chars.push({ ch, start: i, end: i + ch.length, t: charType(ch.codePointAt(0), ch) });
    i += ch.length;
  }
  if (!chars.length) return [];
  // العلامات (الحركات) تأخذ نوع الحرف اللي قبلها
  chars.forEach((c, k) => { if (c.t === 0) c.t = k ? chars[k - 1].t : T_R; });
  // فاصل بين رقمين (١٢٫٥، 3:15) جزء من الرقم
  for (let k = 1; k < chars.length - 1; k++) {
    if (chars[k].t === T_N && NUM_SEP.has(chars[k].ch) && chars[k - 1].t === T_NUM && chars[k + 1].t === T_NUM) chars[k].t = T_NUM;
  }
  // رقم بعد كلمة لاتينية يتبعها (W7)
  let strong = T_R;
  for (const c of chars) {
    if (c.t === T_L || c.t === T_R) strong = c.t;
    else if (c.t === T_NUM && strong === T_L) c.t = T_L;
  }
  // المحايد بين لاتينيين لاتيني، وغير كده يتبع اتجاه الفقرة (عربي)
  const strongOf = (t) => (t === T_L ? T_L : T_R);
  for (let k = 0; k < chars.length;) {
    if (chars[k].t !== T_N) { k++; continue; }
    let e = k;
    while (e < chars.length && chars[e].t === T_N) e++;
    const before = k > 0 ? strongOf(chars[k - 1].t) : T_R;
    const after = e < chars.length ? strongOf(chars[e].t) : T_R;
    const t = before === T_L && after === T_L ? T_L : T_R;
    for (let q = k; q < e; q++) chars[q].t = t;
    k = e;
  }
  const runs = [];
  for (const c of chars) {
    const rtl = c.t === T_R;
    const last = runs[runs.length - 1];
    if (last && last.rtl === rtl) last.end = c.end;
    else runs.push({ start: c.start, end: c.end, rtl });
  }
  return runs.reverse();
}

// ---------- التشكيل ----------
// يرجّع حروف السطر بالترتيب البصري مع مواضعها بوحدات الخط، والعرض الكلي.
export function shapeText(face, text) {
  const { hb, font } = face;
  const glyphs = [];
  let pen = 0;
  for (const run of bidiRuns(text)) {
    const buf = new hb.Buffer();
    buf.addText(text, run.start, run.end - run.start);
    buf.setDirection(run.rtl ? hb.Direction.RTL : hb.Direction.LTR);
    buf.guessSegmentProperties();
    // الحركات في نفس عنقود حرفها: نص العنقود = الحرف + حركاته
    buf.setClusterLevel(hb.ClusterLevel.MONOTONE_CHARACTERS);
    hb.shape(font, buf);
    const infos = buf.getGlyphInfos();
    const pos = buf.getGlyphPositions();
    // حدود العناقيد: نص كل عنقود من بدايته لبداية العنقود التالي منطقيًا
    const starts = [...new Set(infos.map((g) => g.cluster))].sort((a, b) => a - b);
    const nextOf = new Map(starts.map((s, k) => [s, k + 1 < starts.length ? starts[k + 1] : run.end]));
    const seen = new Set();
    // أول حرف من كل عنقود بالترتيب المنطقي هو اللي ياخد النص
    const order = run.rtl ? [...infos.keys()].reverse() : [...infos.keys()];
    const owner = new Array(infos.length).fill(false);
    for (const k of order) {
      if (!seen.has(infos[k].cluster)) { seen.add(infos[k].cluster); owner[k] = true; }
    }
    const runGlyphs = infos.map((g, k) => {
      const out = {
        gid: g.codepoint,
        cluster: g.cluster,
        text: owner[k] ? text.slice(g.cluster, nextOf.get(g.cluster)) : '',
        pen,
        x: pen + pos[k].xOffset,
        y: pos[k].yOffset,
        adv: pos[k].xAdvance,
      };
      pen += pos[k].xAdvance;
      return out;
    });
    glyphs.push({ rtl: run.rtl, glyphs: runGlyphs });
  }
  return { runs: glyphs, width: pen };
}

// شكل حرف كمسار PDF بوحدات الخط (للحركات: بتترسم رسمًا مش نصًّا، ونصّها
// محسوب مع الحرف اللي فوقه، فالبحث عن «الموثّقة» يلاقيها كلمة واحدة)
const pathCache = new Map();
function glyphPath(face, gid) {
  const key = `${face.key}:${gid}`;
  if (pathCache.has(key)) return pathCache.get(key);
  const { hb, font } = face;
  const ops = [];
  let cx = 0;
  let cy = 0;
  const f = (v) => num(v);
  const funcs = new hb.DrawFuncs();
  funcs.setMoveToFunc((x, y) => { ops.push(`${f(x)} ${f(y)} m`); cx = x; cy = y; });
  funcs.setLineToFunc((x, y) => { ops.push(`${f(x)} ${f(y)} l`); cx = x; cy = y; });
  funcs.setCubicToFunc((ax, ay, bx, by, x, y) => { ops.push(`${f(ax)} ${f(ay)} ${f(bx)} ${f(by)} ${f(x)} ${f(y)} c`); cx = x; cy = y; });
  funcs.setQuadraticToFunc((qx, qy, x, y) => {
    const ax = cx + (2 / 3) * (qx - cx);
    const ay = cy + (2 / 3) * (qy - cy);
    const bx = x + (2 / 3) * (qx - x);
    const by = y + (2 / 3) * (qy - y);
    ops.push(`${f(ax)} ${f(ay)} ${f(bx)} ${f(by)} ${f(x)} ${f(y)} c`);
    cx = x; cy = y;
  });
  funcs.setClosePathFunc(() => ops.push('h'));
  font.drawGlyph(gid, funcs);
  const out = ops.join(' ');
  pathCache.set(key, out);
  return out;
}

// ---------- تجميع الخطوط المستخدمة في الملف ----------
class FontUse {
  constructor(face, index) {
    this.face = face;
    this.name = `F${index}`;
    this.tag = `TWQ${String.fromCharCode(65 + Math.floor(index / 26) % 26, 65 + (index % 26))}A`;
    this.cids = new Map(); // "gid|text" ← cid
    this.list = [null]; // cid ← {gid, text}
  }

  // نفس الحرف بنص مختلف أو بعرض مختلف (بعد الـkerning) ياخد CID مختلف، فالـToUnicode
  // دايمًا صح، وعرض الحرف في الملف = مسافته الفعلية في السطر (برامج الاستخراج
  // بتحسب المسافات بين الكلمات من العرض ده).
  cid(gid, text, adv) {
    const k = `${gid}|${text}|${adv}`;
    let c = this.cids.get(k);
    if (c === undefined) {
      c = this.list.length;
      this.list.push({ gid, text, adv });
      this.cids.set(k, c);
    }
    return c;
  }
}

function hex4(n) {
  return n.toString(16).toUpperCase().padStart(4, '0');
}

async function subsetBytes(face, gids) {
  try {
    const ex = await loadSubsetter();
    const bytes = face.bytes;
    const ptr = ex.malloc(bytes.length);
    new Uint8Array(ex.memory.buffer).set(bytes, ptr);
    const blob = ex.hb_blob_create(ptr, bytes.length, 1, 0, 0);
    const hface = ex.hb_face_create(blob, 0);
    ex.hb_blob_destroy(blob);
    const input = ex.hb_subset_input_create_or_fail();
    const set = ex.hb_subset_input_glyph_set(input);
    for (const g of gids) ex.hb_set_add(set, g);
    const drop = ex.hb_subset_input_set(input, 3); // HB_SUBSET_SETS_DROP_TABLE_TAG
    for (const tag of ['GSUB', 'GPOS', 'GDEF', 'STAT', 'DSIG']) {
      ex.hb_set_add(drop, (tag.charCodeAt(0) << 24) | (tag.charCodeAt(1) << 16) | (tag.charCodeAt(2) << 8) | tag.charCodeAt(3));
    }
    ex.hb_subset_input_set_flags(input, 0x1 | 0x2); // NO_HINTING | RETAIN_GIDS
    const sub = ex.hb_subset_or_fail(hface, input);
    ex.hb_subset_input_destroy(input);
    ex.hb_face_destroy(hface);
    let out = null;
    if (sub) {
      const rblob = ex.hb_face_reference_blob(sub);
      const len = ex.hb_blob_get_length(rblob);
      const dptr = ex.hb_blob_get_data(rblob, 0);
      if (len > 0) out = new Uint8Array(ex.memory.buffer).slice(dptr, dptr + len);
      ex.hb_blob_destroy(rblob);
      ex.hb_face_destroy(sub);
    }
    ex.free(ptr);
    return out || face.bytes;
  } catch (err) {
    return face.bytes; // بدون تقليص: الملف أكبر لكنه سليم
  }
}

async function writeFont(w, use) {
  const { face } = use;
  const m = face.metrics;
  const k = 1000 / m.upem;
  const gids = [...new Set(use.list.slice(1).map((g) => g.gid))];
  const ttf = await subsetBytes(face, gids);
  const fileRef = await w.stream(`/Length1 ${ttf.length}`, ttf);

  // CID ← GID (كل CID ليه حرف واحد في الخط)
  const map = new Uint8Array(use.list.length * 2);
  use.list.forEach((g, cid) => {
    const gid = g ? g.gid : 0;
    map[cid * 2] = gid >> 8;
    map[cid * 2 + 1] = gid & 255;
  });
  const mapRef = await w.stream('', map);

  // ToUnicode: كل CID ← نص عنقوده بالترتيب المنطقي
  const entries = [];
  use.list.forEach((g, cid) => { if (g && g.text) entries.push(`<${hex4(cid)}> <${utf16Hex(g.text)}>`); });
  let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n'
    + '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n'
    + '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n'
    + '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    cmap += `${chunk.length} beginbfchar\n${chunk.join('\n')}\nendbfchar\n`;
  }
  cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
  const toUniRef = await w.stream('', new TextEncoder().encode(cmap));

  const widths = use.list.map((g) => (g ? Math.round(g.adv * k) : 0));
  const base = `${use.tag}+${face.psName}`;
  const bbox = m.bbox.map((v) => Math.round(v * k)).join(' ');
  const descRef = w.add(`<< /Type /FontDescriptor /FontName /${base} /Flags 4 /FontBBox [${bbox}] /ItalicAngle 0 `
    + `/Ascent ${Math.round(m.ascent * k)} /Descent ${Math.round(m.descent * k)} /CapHeight ${Math.round(m.capHeight * k)} `
    + `/StemV ${face.bold ? 120 : 80} /FontFile2 ${fileRef} 0 R >>`);
  const cidRef = w.add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base} `
    + '/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> '
    + `/FontDescriptor ${descRef} 0 R /DW 0 /W [1 [${widths.slice(1).join(' ')}]] /CIDToGIDMap ${mapRef} 0 R >>`);
  w.set(use.ref, `<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H `
    + `/DescendantFonts [${cidRef} 0 R] /ToUnicode ${toUniRef} 0 R >>`);
}

// ---------- الألوان ----------
let colorCtx = null;
function parseColor(css, fallback) {
  if (!colorCtx) colorCtx = document.createElement('canvas').getContext('2d');
  colorCtx.fillStyle = fallback;
  colorCtx.fillStyle = css || fallback;
  const v = colorCtx.fillStyle;
  if (v[0] === '#') {
    const n = parseInt(v.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const m = v.match(/rgba?\(([^)]+)\)/);
  const p = m ? m[1].split(',').map((s) => parseFloat(s)) : [0, 0, 0, 1];
  return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
}
const num = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};
const rgb = (c) => `${num(c.r / 255)} ${num(c.g / 255)} ${num(c.b / 255)}`;

// ---------- الصور ----------
function canvasFor(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * IMG_SCALE));
  c.height = Math.max(1, Math.ceil(h * IMG_SCALE));
  return c;
}

function dataUrlBytes(url) {
  const bin = atob(url.split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// يحوّل كانفس لصورة PDF: JPEG لو معتمة بالكامل، وإلا RGB + قناع شفافية (بدون فقد).
async function writeCanvasImage(w, canvas) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const px = ctx.getImageData(0, 0, width, height).data;
  let opaque = true;
  for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) { opaque = false; break; }
  if (opaque) {
    const jpeg = dataUrlBytes(canvas.toDataURL('image/jpeg', 0.92));
    return w.add(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  }
  const rgbBytes = new Uint8Array(width * height * 3);
  const alpha = new Uint8Array(width * height);
  for (let i = 0, j = 0, a = 0; i < px.length; i += 4) {
    rgbBytes[j++] = px[i]; rgbBytes[j++] = px[i + 1]; rgbBytes[j++] = px[i + 2];
    alpha[a++] = px[i + 3];
  }
  const smask = await w.stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8`, alpha);
  return w.stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${smask} 0 R`, rgbBytes);
}

// يرسم جزء من عنصر (منطقة rect بإحداثيات الصفحة) على كانفس شفاف
function rasterize(rect, draw) {
  const c = canvasFor(rect.w, rect.h);
  const ctx = c.getContext('2d');
  ctx.scale(c.width / rect.w, c.height / rect.h);
  ctx.translate(-rect.x, -rect.y);
  ctx.direction = 'rtl';
  draw(ctx);
  return c;
}

// ---------- بناء صفحة ----------
class PageBuilder {
  constructor(doc) {
    this.doc = doc;
    this.ops = [];
    this.fonts = new Set();
    this.xobjects = new Map();
    this.gstates = new Map();
  }

  op(s) { this.ops.push(s); }

  alpha(a) {
    if (a >= 1) return;
    const key = num(a);
    let name = this.doc.gstates.get(key);
    if (!name) {
      name = `GS${this.doc.gstates.size + 1}`;
      this.doc.gstates.set(key, name);
    }
    this.gstates.set(name, key);
    this.op(`/${name} gs`);
  }

  async image(canvas, rect) {
    const ref = await writeCanvasImage(this.doc.w, canvas);
    const name = `Im${this.doc.imageCount++}`;
    this.xobjects.set(name, ref);
    this.op(`q ${num(rect.w)} 0 0 ${num(-rect.h)} ${num(rect.x)} ${num(rect.y + rect.h)} cm /${name} Do Q`);
  }

  // سطر نص كامل يتكتب في كتلة واحدة (BT…ET) بمسافاته، عشان برامج القراءة تشوفه سطرًا واحدًا.
  // run = {text, x, align} بنفس دلالة fillText في الكانفس، أو {text, words: [{start, end, right}]}
  // للسطر المضبوط: كل كلمة تتزاح لموضعها في الكانفس (حافتها اليمين = right).
  text(face, run, size, baselineY, color, opts = {}) {
    const shaped = shapeText(face, run.text);
    const k = size / face.metrics.upem;
    const flat = shaped.runs.flatMap((r) => r.glyphs.map((g) => ({ ...g, rtl: r.rtl })));
    let scaleX = 1;
    if (run.words) {
      const right = run.words.map(() => -Infinity);
      for (const g of flat) {
        g.word = run.words.findIndex((w) => g.cluster >= w.start && g.cluster < w.end);
        if (g.word >= 0) right[g.word] = Math.max(right[g.word], (g.pen + g.adv) * k);
      }
      const shift = run.words.map((w, i) => (Number.isFinite(right[i]) ? w.right - right[i] : 0));
      const first = flat.find((g) => g.word >= 0);
      let last = first ? shift[first.word] : 0;
      for (const g of flat) {
        if (g.word >= 0) last = shift[g.word];
        g.shift = last; // المسافة تمشي مع الكلمة اللي على شمالها
      }
    } else {
      let width = shaped.width * k;
      if (opts.fitWidth) {
        if (width > 0) scaleX = opts.fitWidth / width;
        width = opts.fitWidth;
      }
      const left = run.align === 'center' ? run.x - width / 2 : run.align === 'left' ? run.x : run.x - width;
      for (const g of flat) g.shift = left;
    }
    const use = this.doc.fontUse(face);
    this.fonts.add(use);
    const out = ['BT'];
    if (opts.invisible) out.push('3 Tr');
    else out.push(`${rgb(color)} rg`);
    out.push(`/${use.name} ${num(size)} Tf`);
    if (scaleX !== 1) out.push(`${num(scaleX * 100)} Tz`);
    // الصفحة مقلوبة (y لتحت)، فالنص بيتقلب تاني عشان يتكتب معدول
    out.push(`1 0 0 -1 0 ${num(baselineY)} Tm`);
    // الحركات المتتالية على حرف واحد: HarfBuzz بيرتّبها للرسم (الشدّة قبل التنوين مثلًا)؛
    // نصّها لازم يرجع بترتيب كتابتها الأصلي عشان البحث يلاقيها.
    for (let i = 0; i < flat.length; i++) {
      if (!(flat[i].adv === 0 && MARKS_ONLY.test(flat[i].text || ''))) continue;
      let j = i;
      while (j + 1 < flat.length && flat[j + 1].adv === 0 && MARKS_ONLY.test(flat[j + 1].text || '')) j++;
      if (j > i) {
        const seq = flat.slice(i, j + 1);
        const texts = seq.map((g) => ({ text: g.text, cluster: g.cluster }))
          .sort((x, y) => (flat[i].rtl ? y.cluster - x.cluster : x.cluster - y.cluster));
        seq.forEach((g, q) => { g.textOut = texts[q].text; });
      }
      i = j;
    }
    let px = 0;
    const marks = [];
    // الحروف تُكتب بالترتيب البصري (من الشمال لليمين) زي كروم وأغلب المولّدات؛
    // برامج القراءة (PDFium في كروم، pdf.js في فايرفوكس، Poppler) بتعكس العربي
    // لترتيب القراءة بنفسها.
    for (const g of flat) {
      const penX = g.shift + g.pen * k * scaleX;
      const gx = g.shift + g.x * k * scaleX;
      const gy = g.y * k;
      if (!g.text) {
        // جزء تاني من نفس العنقود: رسم فقط، ونصه مع أول جزء
        if (!opts.invisible) marks.push({ gid: g.gid, x: gx, y: baselineY - gy });
        continue;
      }
      // عنقود من أكتر من حرف (ligature) في مقطع عربي بيتكتب معكوس، لأن القارئ
      // بيعكس نص كل حرف مع باقي السطر.
      const raw = g.textOut ?? g.text;
      const text = g.rtl ? [...raw].reverse().join('') : raw;
      const isMark = g.adv === 0 && MARKS_ONLY.test(g.text);
      // الحركة في طبقة النص بتتكتب بشكل التطويل (مخفي): صندوقه على السطر نفسه، فكروم
      // ما يعتبرهاش سطر لوحدها. شكل الحركة الحقيقي بيترسم فوق الحرف.
      const cid = use.cid(isMark ? face.tatweel : g.gid, text, g.adv);
      const tx = num(penX - px); // Td مش بيتأثر بـ Tz
      if ((gx !== penX || gy !== 0 || isMark) && !opts.invisible) {
        // حرف مزاح عن موضعه بالوصل أو الـkerning (كتير في أميري): لو اتكتب مزاحًا،
        // برامج القراءة بتشوف فراغ أو سطر جديد وتقطع الكلمة. فنصّه يتكتب مخفي في
        // موضعه الطبيعي على السطر، وشكله يترسم في مكانه الحقيقي.
        marks.push({ gid: g.gid, x: gx, y: baselineY - gy });
        out.push(`${tx} 0 Td 3 Tr <${hex4(cid)}> Tj 0 Tr`);
      } else {
        out.push(`${tx} 0 Td <${hex4(cid)}> Tj`);
      }
      px = penX;
    }
    out.push('ET');
    for (const m of marks) {
      const path = glyphPath(face, m.gid);
      if (path) out.push(`q ${num(k)} 0 0 ${num(-k)} ${num(m.x)} ${num(m.y)} cm ${path} f Q`);
    }
    this.op(out.join('\n'));
  }

  async element(el, box) {
    const opacity = el.opacity ?? 1;
    this.op('q');
    this.alpha(opacity);
    if (el.rot) {
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const a = (el.rot * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      // translate(c) · rotate · translate(-c)
      this.op(`${num(c)} ${num(s)} ${num(-s)} ${num(c)} ${num(cx - c * cx + s * cy)} ${num(cy - s * cx - c * cy)} cm`);
    }
    if (el.type === 'line') {
      const col = parseColor(el.color, '#d9c48a');
      this.op(`${rgb(col)} rg ${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(el.h || 2)} re f`);
    } else if (el.type === 'image') {
      // الصورة (أو مكانها الفارغ المنقّط) تترسم على كانفس بحجم صندوقها
      const pad = el.border ? 2 : 0;
      const rect = { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
      const canvas = rasterize(rect, (ctx) => drawElement(ctx, el, box, this.doc.opts));
      await this.image(canvas, rect);
    } else if (el.type === 'bar' || el.type === 'text' || el.type === 'quote') {
      await this.textElement(el, box);
    }
    this.op('Q');
  }

  async textElement(el, box) {
    const family = el.font || 'Amiri';
    const bold = !!el.bold;
    const ctx = this.doc.measure;
    ctx.direction = 'rtl';
    const T = textLayout(ctx, el, box);
    const size = el.size || 36;
    const baseline = baselineOffset(ctx, el, size);

    let face = null;
    let invisible = false;
    if (EMBEDDABLE[family]) {
      face = await loadFace(family, bold);
      if (!covers(face, el.text)) face = null;
    }
    if (!face) {
      // خط النظام أو حروف خارج الخط: الصورة للشكل، والنص المخفي للبحث والنسخ
      invisible = true;
      const alt = INVISIBLE_FOR[family] || 'Amiri';
      face = await loadFace(alt, bold);
    }

    if (el.type === 'bar') {
      const fill = parseColor(el.fill, '#111111');
      this.op(`${rgb(fill)} rg ${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(box.h)} re f`);
    } else {
      this.op(`${num(box.x - 2)} ${num(box.y - 2)} ${num(box.w + 4)} ${num(box.h + 4)} re W n`);
      const hl = parseColor(el.highlightColor, '#F5A57C');
      for (const h of T.highlights) this.op(`${rgb(hl)} rg ${num(h.x)} ${num(h.y)} ${num(h.w)} ${num(h.h)} re f`);
    }

    const color = parseColor(el.color, el.type === 'bar' ? '#ffffff' : '#111111');
    if (invisible) {
      const rect = { x: box.x - 2, y: box.y - 2, w: box.w + 4, h: box.h + 4 };
      const textOnly = { ...el, highlight: false, fill: 'rgba(0,0,0,0)' };
      const canvas = rasterize(rect, (ctx2) => drawElement(ctx2, textOnly, box, this.doc.opts));
      await this.image(canvas, rect);
    } else if (color.a < 1) {
      this.alpha((el.opacity ?? 1) * color.a);
    }

    ctx.font = fontStr(el, size);
    for (const line of T.lines) {
      const runs = line.runs.filter((r) => r.text.trim());
      if (!runs.length) continue;
      if (runs.length > 1) {
        // سطر مضبوط: الكانفس بيرسم كل كلمة لوحدها؛ هنا السطر كله نص واحد بمسافاته
        // وكل كلمة في مكانها بالظبط.
        let text = '';
        const words = runs.map((r) => {
          if (text) text += ' ';
          const start = text.length;
          text += r.text;
          return { start, end: text.length, right: r.x };
        });
        this.text(face, { text, words }, size, line.y + baseline, color, { invisible });
      } else {
        const opts = { invisible };
        if (invisible) opts.fitWidth = ctx.measureText(runs[0].text).width;
        this.text(face, runs[0], size, line.y + baseline, color, opts);
      }
    }

    if (!invisible && (el.type === 'text' || el.type === 'quote') && isEdited(el)) await this.editedBadge(box);
  }

  // نفس شارة «النص معدّل يدويًا» بتاعة render.js، بس كمتّجه
  async editedBadge(box) {
    const label = 'النص معدّل يدويًا';
    const face = await loadFace('Cairo', false);
    const ctx = this.doc.measure;
    ctx.font = '400 18px Cairo, sans-serif';
    const padX = 9;
    const w = ctx.measureText(label).width + padX * 2;
    const h = 26;
    const x = box.x;
    const y = box.y + 2;
    const r = 6;
    const kk = 0.5523 * r;
    this.op('q');
    this.alpha(0.92);
    this.op(`0.541 0.353 0.122 rg ${num(x + r)} ${num(y)} m ${num(x + w - r)} ${num(y)} l `
      + `${num(x + w - r + kk)} ${num(y)} ${num(x + w)} ${num(y + r - kk)} ${num(x + w)} ${num(y + r)} c `
      + `${num(x + w)} ${num(y + h - r)} l ${num(x + w)} ${num(y + h - r + kk)} ${num(x + w - r + kk)} ${num(y + h)} ${num(x + w - r)} ${num(y + h)} c `
      + `${num(x + r)} ${num(y + h)} l ${num(x + r - kk)} ${num(y + h)} ${num(x)} ${num(y + h - r + kk)} ${num(x)} ${num(y + h - r)} c `
      + `${num(x)} ${num(y + r)} l ${num(x)} ${num(y + r - kk)} ${num(x + r - kk)} ${num(y)} ${num(x + r)} ${num(y)} c f`);
    this.op('Q');
    const fake = { font: 'Cairo', bold: false, size: 18 };
    this.text(face, { text: label, x: x + w - padX, align: 'right' }, 18, y + h / 2 + 1 + baselineOffset(ctx, fake, 18), { r: 255, g: 255, b: 255, a: 1 });
  }
}

// المسافة من خط الوسط (textBaseline = middle) لخط الكتابة، بنفس قياس الكانفس
const baselineCache = new Map();
function baselineOffset(ctx, el, size) {
  const f = fontStr(el, size);
  if (baselineCache.has(f)) return baselineCache.get(f);
  ctx.save();
  ctx.font = f;
  ctx.textBaseline = 'alphabetic';
  const a = ctx.measureText('الحمد').fontBoundingBoxAscent;
  ctx.textBaseline = 'middle';
  const b = ctx.measureText('الحمد').fontBoundingBoxAscent;
  ctx.restore();
  const v = Number.isFinite(a) && Number.isFinite(b) ? a - b : size * 0.3;
  baselineCache.set(f, v);
  return v;
}

// كل الخطوط اللي هيحتاجها المشروع (لتحميلها مرة واحدة قبل البناء)
function facesNeeded(pages) {
  const need = new Set();
  for (const page of pages) {
    for (const el of page.elements || []) {
      if (el.type !== 'text' && el.type !== 'quote' && el.type !== 'bar') continue;
      const fam = el.font || 'Amiri';
      need.add(faceKey(EMBEDDABLE[fam] ? fam : (INVISIBLE_FOR[fam] || 'Amiri'), !!el.bold));
      if (isEdited(el)) need.add(faceKey('Cairo', false));
    }
  }
  return need;
}

export async function preloadPdfFonts(pages) {
  await Promise.all([...facesNeeded(pages)].map((k) => {
    const [family, w] = k.split('-');
    return loadFace(family, w === '700');
  }));
}

export async function buildTextPdf(pages, opts = {}) {
  IMG_SCALE = opts.scale === 1 ? 1 : 2;
  await preloadPdfFonts(pages);
  const w = new PdfWriter();
  const measureCanvas = document.createElement('canvas');
  const doc = {
    w,
    opts,
    measure: measureCanvas.getContext('2d'),
    gstates: new Map(),
    imageCount: 0,
    uses: new Map(),
    fontUse(face) {
      let u = this.uses.get(face.key);
      if (!u) {
        u = new FontUse(face, this.uses.size + 1);
        u.ref = w.alloc();
        this.uses.set(face.key, u);
      }
      return u;
    },
  };

  const catalog = w.alloc();
  const pagesRef = w.alloc();
  const kids = [];
  const pageBuilders = [];
  for (const page of pages) {
    const pb = new PageBuilder(doc);
    // كل الرسم بوحدات بكسل الصفحة ومحور y لتحت، زي الكانفس
    pb.op(`${num(PT)} 0 0 ${num(-PT)} 0 ${num(A4[1])} cm`);
    const bg = parseColor(page.bg, '#FBF4E4');
    pb.op(`${rgb(bg)} rg 0 0 ${PAGE_W} ${PAGE_H} re f`);
    const els = [...(page.elements || [])].sort((a, b) => (a.z || 0) - (b.z || 0));
    doc.measure.direction = 'rtl';
    for (const el of els) {
      const box = computeBox(doc.measure, el, opts);
      await pb.element(el, box);
    }
    pageBuilders.push(pb);
  }

  const gsRefs = new Map();
  for (const [key, name] of doc.gstates) gsRefs.set(name, w.add(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`));
  for (const use of doc.uses.values()) await writeFont(w, use);

  for (const pb of pageBuilders) {
    const content = await w.stream('', new TextEncoder().encode(pb.ops.join('\n')));
    const fonts = [...pb.fonts].map((u) => `/${u.name} ${u.ref} 0 R`).join(' ');
    const xo = [...pb.xobjects].map(([n, r]) => `/${n} ${r} 0 R`).join(' ');
    const gs = [...pb.gstates.keys()].map((n) => `/${n} ${gsRefs.get(n)} 0 R`).join(' ');
    const res = `<< /ProcSet [/PDF /Text /ImageB /ImageC] /Font << ${fonts} >> /XObject << ${xo} >> /ExtGState << ${gs} >> >>`;
    kids.push(w.add(`<< /Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${A4[0]} ${A4[1]}] /Resources ${res} /Contents ${content} 0 R >>`));
  }
  w.set(pagesRef, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`);
  w.set(catalog, `<< /Type /Catalog /Pages ${pagesRef} 0 R /Lang (ar) /ViewerPreferences << /Direction /R2L >> >>`);
  const info = w.add(`<< /Producer <FEFF${utf16Hex('توثيق — تصميم محمد سراج')}>${opts.title ? ` /Title <FEFF${utf16Hex(opts.title)}>` : ''} >>`);
  return w.build(catalog, info);
}
