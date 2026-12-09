import { PAGE_W, PAGE_H } from './state.js';
import { renderPage } from './render.js';

export function createEditor({ canvas, sel, stage, getPage, imageFor: imageForOpt, onChange, onSelect, onLayout }) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  let scale = 0.5;
  let zoomMult = 1;
  let boxes = {};
  let selectedId = null;
  let drag = null;

  const imageFor = (id) => (imageForOpt ? imageForOpt(id) : null);
  const page = () => getPage();
  const findEl = (id) => (page() ? page().elements.find((e) => e.id === id) || null : null);

  function fitScale() {
    // على الجوال: الصفحة بعرض الشاشة (والمسرح يتمرر رأسيًا) بدل أن تنكمش لتناسب الارتفاع
    const narrow = (globalThis.innerWidth || 1024) <= 600;
    const availW = Math.max(160, stage.clientWidth - (narrow ? 24 : 48));
    const availH = Math.max(160, stage.clientHeight - 48);
    scale = narrow ? availW / PAGE_W : Math.min(availW / PAGE_W, availH / PAGE_H);
    scale = Math.max(0.1, Math.min(scale * zoomMult, 2.4));
    return scale;
  }

  function render() {
    if (!page()) return;
    const s = scale * dpr;
    canvas.width = Math.round(PAGE_W * s);
    canvas.height = Math.round(PAGE_H * s);
    canvas.style.width = `${Math.round(PAGE_W * scale)}px`;
    canvas.style.height = `${Math.round(PAGE_H * scale)}px`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(s, s);
    boxes = renderPage(ctx, page(), { imageFor });
    updateSel();
  }

  function updateSel() {
    const el = selectedId ? findEl(selectedId) : null;
    const b = el ? boxes[el.id] : null;
    if (!el || !b) { sel.hidden = true; if (onLayout) onLayout(null, null); return; }
    sel.hidden = false;
    sel.classList.toggle('is-overflow', overflowOf(page(), el, b) > 0);
    if (onLayout) onLayout(el, b);
    sel.style.left = `${b.x * scale}px`;
    sel.style.top = `${b.y * scale}px`;
    sel.style.width = `${b.w * scale}px`;
    sel.style.height = `${b.h * scale}px`;
    sel.style.transform = el.rot ? `rotate(${el.rot}deg)` : '';
    const textish = el.type === 'text' || el.type === 'quote' || el.type === 'bar';
    sel.querySelectorAll('.handle').forEach((h) => {
      const k = h.dataset.h;
      h.style.display = textish && k !== 'e' && k !== 'w' ? 'none' : '';
    });
  }

  function select(id) {
    selectedId = id;
    updateSel();
    if (onSelect) onSelect(findEl(id));
  }

  function toPage(ev) {
    const r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
  }

  function hitTest(p) {
    const els = [...page().elements].sort((a, b) => (b.z || 0) - (a.z || 0));
    for (const el of els) {
      const b = boxes[el.id];
      if (!b) continue;
      let { x, y } = p;
      if (el.rot) {
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        const a = (-el.rot * Math.PI) / 180;
        const dx = x - cx;
        const dy = y - cy;
        x = cx + dx * Math.cos(a) - dy * Math.sin(a);
        y = cy + dx * Math.sin(a) + dy * Math.cos(a);
      }
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return el;
    }
    return null;
  }

  function begin(mode, ev, handle) {
    const el = findEl(selectedId);
    if (!el) return;
    const p = toPage(ev);
    const b = boxes[el.id];
    drag = {
      mode,
      handle,
      startP: p,
      snapshot: { x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot || 0 },
      box: { ...b },
      cx: b.x + b.w / 2,
      cy: b.y + b.h / 2,
      startAngle: Math.atan2(p.y - (b.y + b.h / 2), p.x - (b.x + b.w / 2)),
    };
    canvas.setPointerCapture?.(ev.pointerId);
  }

  function applyDrag(ev) {
    const el = findEl(selectedId);
    if (!el || !drag) return;
    const p = toPage(ev);
    const dx = p.x - drag.startP.x;
    const dy = p.y - drag.startP.y;
    if (drag.mode === 'move') {
      el.x = Math.round(drag.snapshot.x + dx);
      el.y = Math.round(drag.snapshot.y + dy);
    } else if (drag.mode === 'rotate') {
      const a = Math.atan2(p.y - drag.cy, p.x - drag.cx);
      let deg = drag.snapshot.rot + ((a - drag.startAngle) * 180) / Math.PI;
      deg = Math.max(-180, Math.min(180, Math.round(deg)));
      el.rot = deg;
    } else if (drag.mode === 'resize') {
      const h = drag.handle;
      const s = drag.snapshot;
      const minW = 40;
      let x = s.x;
      let y = s.y;
      let w = s.w;
      let hh = s.h;
      if (h.includes('e')) w = Math.max(minW, s.w + dx);
      if (h.includes('w')) { w = Math.max(minW, s.w - dx); x = s.x + (s.w - w); }
      if (h.includes('s')) hh = Math.max(16, s.h + dy);
      if (h.includes('n')) { hh = Math.max(16, s.h - dy); y = s.y + (s.h - hh); }
      el.x = Math.round(x);
      el.y = Math.round(y);
      el.w = Math.round(w);
      if (el.type === 'image' || el.type === 'line') el.h = Math.round(hh);
      if (el.type === 'bar' && (h === 'n' || h === 's')) el.h = Math.round(hh);
    }
    render();
    if (onChange) onChange('live');
  }

  function endDrag(ev) {
    if (!drag) return;
    drag = null;
    canvas.releasePointerCapture?.(ev?.pointerId);
    if (onChange) onChange('commit');
  }

  canvas.addEventListener('pointerdown', (e) => {
    const p = toPage(e);
    const hit = hitTest(p);
    if (hit) {
      if (hit.id !== selectedId) select(hit.id);
      begin('move', e);
      canvas.setPointerCapture(e.pointerId);
    } else {
      select(null);
    }
  });
  canvas.addEventListener('pointermove', (e) => { if (drag) { e.preventDefault(); applyDrag(e); } });
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  sel.addEventListener('pointerdown', (e) => {
    const handle = e.target.dataset ? e.target.dataset.h : null;
    if (e.target.id === 'rothandle') { begin('rotate', e); e.preventDefault(); }
    else if (handle) { begin('resize', e, handle); e.preventDefault(); }
  });
  sel.addEventListener('pointermove', (e) => { if (drag) { e.preventDefault(); applyDrag(e); } });
  sel.addEventListener('pointerup', endDrag);
  sel.addEventListener('pointercancel', endDrag);

  return {
    render,
    fit: () => { fitScale(); render(); },
    setZoom: (z) => { zoomMult = z; fitScale(); render(); },
    select,
    get selected() { return findEl(selectedId); },
    get selectedId() { return selectedId; },
    get boxes() { return boxes; },
    overflow: (el) => (boxes[el.id] ? overflowOf(page(), el, boxes[el.id]) : 0),
    get scale() { return scale; },
  };
}

// كم يتجاوز النص الحد السفلي المتاح: الخط الفاصل للتذييل تحته إن وُجد، وإلا حافة الصفحة.
export function bottomLimit(page, el) {
  let limit = PAGE_H;
  for (const o of page.elements) {
    if (o.type === 'line' && o.id !== el.id && o.y > el.y && o.y < limit) limit = o.y;
  }
  return limit;
}

export function overflowOf(page, el, box) {
  if (!page || (el.type !== 'text' && el.type !== 'quote') || el.sourceAuto || el.rot) return 0;
  return Math.max(0, Math.round(box.y + box.h - bottomLimit(page, el)));
}
