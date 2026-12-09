// كاتب PDF صغير بدون أي مكتبة خارجية:
// - buildPdf: صفحة A4 لكل صورة JPEG (التصدير القديم، احتياطي).
// - PdfWriter: كائنات عامة + ضغط Flate، يستخدمه textpdf.js للـPDF النصّي.
export const A4 = [595.276, 841.89];

// UTF-16BE بالـhex (لنصوص PDF وToUnicode)
export function utf16Hex(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return out;
}

// ضغط zlib (FlateDecode) بـ CompressionStream المدمج في المتصفح؛ null لو مش متاح
export async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (err) {
    return null;
  }
}

export class PdfWriter {
  constructor() {
    this.objs = [];
  }

  alloc() {
    this.objs.push(null);
    return this.objs.length;
  }

  set(ref, dict, data = null) {
    this.objs[ref - 1] = { dict, data };
  }

  add(dict, data = null) {
    const ref = this.alloc();
    this.set(ref, dict, data);
    return ref;
  }

  // stream مضغوط: extra = مفاتيح إضافية للقاموس بدون << >>
  async stream(extra, bytes) {
    const z = await deflate(bytes);
    const body = z && z.length < bytes.length ? z : bytes;
    const filter = body === z ? ' /Filter /FlateDecode' : '';
    return this.add(`<< ${extra}${filter} /Length ${body.length} >>`, body);
  }

  build(root, info) {
    const enc = new TextEncoder();
    const chunks = [];
    let len = 0;
    const push = (c) => {
      const b = typeof c === 'string' ? enc.encode(c) : c;
      chunks.push(b);
      len += b.length;
    };
    push('%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n');
    const offsets = [];
    this.objs.forEach((o, i) => {
      offsets[i] = len;
      push(`${i + 1} 0 obj\n`);
      push(o ? o.dict : 'null');
      if (o && o.data) {
        push('\nstream\n');
        push(o.data);
        push('\nendstream');
      }
      push('\nendobj\n');
    });
    const xref = len;
    const total = this.objs.length + 1;
    push(`xref\n0 ${total}\n0000000000 65535 f \n`);
    for (const off of offsets) push(`${String(off).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<< /Size ${total} /Root ${root} 0 R${info ? ` /Info ${info} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(len);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}

export function buildPdf(items) {
  const enc = new TextEncoder();
  const chunks = [];
  let len = 0;
  const push = (c) => {
    const b = typeof c === 'string' ? enc.encode(c) : c;
    chunks.push(b);
    len += b.length;
  };
  const offsets = [];
  const begin = (num) => { offsets[num] = len; push(`${num} 0 obj\n`); };
  const end = () => push('endobj\n');

  push('%PDF-1.4\n');
  const n = items.length;
  const total = 2 + n * 3;
  const kids = items.map((_, i) => `${3 + i * 3} 0 R`).join(' ');

  begin(1); push('<< /Type /Catalog /Pages 2 0 R >>\n'); end();
  begin(2); push(`<< /Type /Pages /Count ${n} /Kids [${kids}] >>\n`); end();

  items.forEach((it, i) => {
    const p = 3 + i * 3;
    const c = p + 1;
    const im = p + 2;
    begin(p);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4[0]} ${A4[1]}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${c} 0 R >>\n`);
    end();
    const content = `q ${A4[0]} 0 0 ${A4[1]} 0 0 cm /Im0 Do Q\n`;
    begin(c);
    push(`<< /Length ${content.length} >>\nstream\n${content}endstream\n`);
    end();
    begin(im);
    push(`<< /Type /XObject /Subtype /Image /Width ${it.w} /Height ${it.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${it.jpeg.length} >>\nstream\n`);
    push(it.jpeg);
    push('\nendstream\n');
    end();
  });

  const xrefStart = len;
  push(`xref\n0 ${total + 1}\n`);
  push('0000000000 65535 f \n');
  for (let i = 1; i <= total; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
