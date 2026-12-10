import { PAGE_W, PAGE_H, el, uid, createPage, createProject, toArabicDigits, saveProject, saveAll, allProjects, importProjects, validateProject, templatePage, saveTemplate, allTemplates, SAMPLE } from './state.js';
import { sourceLine, bookOf, printedPage } from './book.js';
import { createEditor, bottomLimit, overflowOf } from './editor.js';
import { layoutText, computeBox } from './render.js';
import { pageToPng, projectToPdf, download, shareBlob, canvasToBlob } from './export.js';
import * as pdfdoc from './pdfdoc.js';
import { createScanner } from './scanner.js';
import { ocrSupported, recognizeArabic, formatOcr, stopOcr } from './ocr.js';

const $ = (id) => document.getElementById(id);
const MARGIN = 64;

const ADD = {
  text: () => el('text', { x: MARGIN, y: 300, w: PAGE_W - MARGIN * 2, text: 'اكتب النص هنا…', size: 38 }),
  quote: () => el('quote', { x: MARGIN, y: 430, w: PAGE_W - MARGIN * 2, text: 'اقتباس مظلّل…', size: 36, highlight: true, highlightColor: '#F5A57C', padding: 18, lineHeight: 1.7 }),
  bar: () => el('bar', { x: 0, y: 0, w: PAGE_W, h: 104, text: 'عنوان جديد' }),
  line: () => el('line', { x: MARGIN, y: 700, w: PAGE_W - MARGIN * 2, h: 2 }),
  pageNumber: () => el('text', { x: 560, y: 1452, w: 120, text: '١', size: 34, align: 'center', padding: 0 }),
};

function toHex(c, fallback = '#111111') {
  if (!c) return fallback;
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  return fallback;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

export function initApp(project) {
  const proj = project;
  const imgCache = new Map();
  let saveTimer = null;
  let scanBase = null;
  let scanMode = 'crop';

  const page = () => proj.pages[proj.active];
  const imageFor = (id) => imgCache.get(id) || null;

  const editor = createEditor({
    canvas: $('canvas'),
    sel: $('sel'),
    stage: $('stage'),
    getPage: page,
    imageFor,
    onChange: (phase) => { if (phase !== 'live') markDirty(); },
    onSelect: () => { refreshInspector(); publishLayers(); },
    onLayout: (el) => showOverflow(el),
  });

  // ---------------- نص أطول من الصفحة ----------------
  const measureCtx = document.createElement('canvas').getContext('2d');
  function showOverflow(el) {
    document.body.classList.toggle('has-selection', !!el);
    const over = el ? editor.overflow(el) : 0;
    $('overflow-warn').hidden = !over;
    if (!over) return;
    const L = layoutText(measureCtx, el);
    const lines = Math.max(1, Math.ceil(over / L.lh));
    $('overflow-msg').textContent = `النص يتجاوز المساحة المتاحة بحوالي ${toArabicDigits(lines)} سطر، والجزء الزائد لن يظهر كاملًا في التصدير. صغّر الخط، أو انقل الزائد إلى صفحة جديدة.`;
  }

  // يقسم النص عند آخر سطر يتسع، وينقل الباقي إلى صفحة جديدة بعد الحالية بنفس التنسيق
  function splitOverflow(target) {
    const L = layoutText(measureCtx, target);
    const room = bottomLimit(page(), target) - target.y - L.pad * 2;
    const fit = Math.max(0, Math.floor(room / L.lh));
    if (fit >= L.lines.length) return false;
    const join = (lines) => lines.map((l, i) => l.text + (i === lines.length - 1 ? '' : l.paraEnd ? '\n' : ' ')).join('').trim();
    const keep = join(L.lines.slice(0, fit));
    const rest = join(L.lines.slice(fit));
    const title = page().elements.find((e) => e.type === 'bar')?.text || 'عنوان الصفحة';
    const next = createPage(title);
    const samples = new Set([SAMPLE.text1, SAMPLE.quote, SAMPLE.text2]);
    next.elements = next.elements.filter((e) => !samples.has(e.text));
    const moved = { ...JSON.parse(JSON.stringify(target)), id: uid(target.type), text: rest, y: 168 };
    next.elements.push(moved);
    if (keep) target.text = keep;
    else page().elements = page().elements.filter((e) => e.id !== target.id);
    proj.pages.splice(proj.active + 1, 0, next);
    gotoPage(proj.active + 1);
    editor.select(moved.id);
    markDirty();
    return true;
  }

  function overflowingPages() {
    const out = [];
    proj.pages.forEach((pg, i) => {
      if (pg.elements.some((e) => overflowOf(pg, e, computeBox(measureCtx, e)) > 0)) out.push(toArabicDigits(i + 1));
    });
    return out;
  }
  function warnOverflowAfterExport() {
    const bad = overflowingPages();
    if (bad.length) setTimeout(() => toast(`تنبيه: نص خارج حدود الصفحة ${bad.join('، ')}`), 1600);
  }

  let toastTimer = null;
  // تأكيد داخل التطبيق (بدل confirm الذي يوقف الصفحة)
  function confirmAction(message, okLabel = 'تأكيد') {
    const dlg = $('confirm-dialog');
    $('confirm-msg').textContent = message;
    $('confirm-ok').textContent = okLabel;
    dlg.returnValue = '';
    dlg.showModal();
    $('confirm-cancel').focus();
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    });
  }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
  }

  // Bounded in-memory undo/redo. A completed pointer drag is one edit.
  const past = [], future = [];
  const MAX_HISTORY = 30, MAX_CHARS = 8 * 1024 * 1024;
  let baseline = JSON.stringify(proj);
  let restoring = false;
  function historyButtons() {
    $('btn-undo').disabled = restoring || !past.length;
    $('btn-redo').disabled = restoring || !future.length;
  }
  function trimHistory(stack) {
    let chars = stack.reduce((n, item) => n + item.length, 0);
    while (stack.length > MAX_HISTORY || chars > MAX_CHARS) chars -= stack.shift().length;
  }
  function resetHistory() {
    past.length = future.length = 0;
    baseline = JSON.stringify(proj);
    historyButtons();
  }
  function captureHistory() {
    const next = JSON.stringify(proj);
    if (baseline === next) return;
    past.push(baseline);
    trimHistory(past);
    future.length = 0;
    baseline = next;
    historyButtons();
  }
  async function restoreHistory(direction) {
    if (restoring) return;
    const from = direction === 'undo' ? past : future;
    const to = direction === 'undo' ? future : past;
    if (!from.length) return;
    restoring = true;
    clearTimeout(saveTimer);
    const previous = JSON.stringify(proj);
    const target = from.pop();
    to.push(previous);
    trimHistory(to);
    historyButtons();
    const workspace = document.querySelector('main.app');
    if (workspace) workspace.inert = true;
    try {
      await setProject(JSON.parse(target), true);
      baseline = JSON.stringify(proj);
      const ok = await saveAll(proj);
      $('saved-tag').textContent = ok ? 'محفوظ' : 'تعذّر الحفظ';
      if (!ok) toast('تعذّر حفظ التعديل المستعاد');
    } finally {
      if (workspace) workspace.inert = false;
      restoring = false;
      historyButtons();
    }
  }
  $('btn-undo').addEventListener('click', () => void restoreHistory('undo'));
  $('btn-redo').addEventListener('click', () => void restoreHistory('redo'));
  historyButtons();

  function markDirty() {
    if (!restoring) captureHistory();
    publishLayers();
    $('saved-tag').textContent = 'يُحفظ…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const ok = await saveAll(proj);
      $('saved-tag').textContent = ok ? 'محفوظ' : 'تعذّر الحفظ';
    }, 600);
  }

  // ---------------- assets ----------------
  async function loadAsset(id) {
    const a = proj.assets[id];
    if (!a || !a.src) return null;
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { imgCache.set(id, img); resolve(img); };
      img.onerror = () => resolve(null);
      img.src = a.src;
    });
  }

  async function loadAssets() {
    await Promise.all(Object.keys(proj.assets || {}).map((id) => loadAsset(id)));
    syncThumbs();
    renderClips();
  }

  async function addAssetFromFile(file, prefix = 'img') {
    const src = await fileToDataUrl(file);
    const id = `${prefix}-${uid('a').split('-')[1]}`;
    proj.assets[id] = { src, name: file.name };
    await loadAsset(id);
    markDirty();
    return id;
  }

  function syncThumbs() {
    ['cover', 'logo', 'stamp'].forEach((k) => {
      const a = proj.assets[k];
      const t = $(`thumb-${k}`);
      if (!t) return;
      if (a && a.src) t.src = a.src;
      else t.removeAttribute('src');
    });
  }

  // ---------------- rendering ----------------
  function renderAll() {
    syncAutoSource();
    editor.render();
    updateChrome();
    publishLayers();
  }

  // React layer panel reads a small snapshot; the existing editor owns all mutations.
  function publishLayers() {
    const current = page();
    if (!current) return;
    const items = [...current.elements].sort((a,b)=>(a.z||0)-(b.z||0)).reverse().map(e=>({
      id:e.id, type:e.type, label: (e.type==='image' ? (proj.assets[e.asset]?.name || e.asset || '') : (e.text || '')).slice(0,90)
    }));
    document.dispatchEvent(new CustomEvent('tawtheeq:layers-state',{detail:{items,selectedId:editor.selectedId}}));
  }
  document.addEventListener('tawtheeq:layers-request', publishLayers);
  document.addEventListener('tawtheeq:layer-action', event=>{
    if (restoring) return;
    const d = event.detail;
    const current = page();
    if (!d || !current) return;
    const ordered = [...current.elements].sort((a,b)=>(a.z||0)-(b.z||0));
    const i = ordered.findIndex(e=>e.id===d.id);
    if (i<0) return;
    if (d.action==='select') { editor.select(d.id); return; }
    if (d.action==='up' || d.action==='down') {
      const j = i + (d.action==='up' ? 1 : -1);
      if (j<0 || j>=ordered.length) return;
      [ordered[i],ordered[j]]=[ordered[j],ordered[i]];
    } else if (d.action==='duplicate') {
      const copy = structuredClone(ordered[i]);
      copy.id=uid(copy.type);
      copy.x+=24; copy.y+=24;
      ordered.splice(i+1,0,copy);
      d.id=copy.id;
    } else if (d.action==='delete') {
      ordered.splice(i,1);
    } else return;
    ordered.forEach((e,j)=>{e.z=j+1;});
    current.elements=ordered;
    editor.select(d.action==='delete' ? null : d.id);
    renderAll();
    refreshInspector();
    markDirty();
  });

  function updateChrome() {
    const total = proj.pages.length;
    $('page-label').textContent = `صفحة ${toArabicDigits(proj.active + 1)} من ${toArabicDigits(total)}`;
    const strip = $('pagestrip');
    strip.innerHTML = '';
    proj.pages.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = toArabicDigits(i + 1);
      if (i === proj.active) b.classList.add('is-active');
      b.addEventListener('click', () => {
        proj.active = i;
        editor.select(null);
        renderAll();
      });
      strip.appendChild(b);
    });
    $('project-name').value = proj.name || '';
    $('source-page-number').value = page()?.sourcePdfPage ?? '';
    const locked = sourcePagesOf(page()).size > 0;
    $('source-page-number').readOnly = locked;
    $('source-lock-hint').hidden = !locked;
    const printed = printedPage(proj,page()?.sourcePdfPage);
    $('source-printed-number').textContent = printed === null ? 'رقم الصفحة المطبوع غير محدد' : 'الصفحة المطبوعة: '+toArabicDigits(printed);
  }

  // ---------------- inspector ----------------
  function refreshInspector() {
    const sel = editor.selected;
    $('inspector-empty').hidden = !!sel;
    $('inspector').hidden = !sel;
    if (!sel) return;
    const names = { text: 'نص', quote: 'اقتباس', bar: 'شريط عنوان', image: 'صورة', line: 'خط فاصل' };
    $('el-type').textContent = names[sel.type] || sel.type;
    const isText = sel.type === 'text' || sel.type === 'quote' || sel.type === 'bar';
    $('field-text').hidden = !isText;
    $('tashkeel').hidden = !isText;
    $('el-text').value = sel.text || '';
    $('el-font').value = sel.font || 'Amiri';
    $('el-size').value = sel.size || 38;
    $('el-color').value = toHex(sel.color || '#111111');
    $('el-align').value = sel.align || 'justify';
    $('el-lh').value = sel.lineHeight || 1.8;
    $('el-lh-val').textContent = (sel.lineHeight || 1.8).toFixed(2);
    $('el-highlight').checked = !!sel.highlight;
    $('el-highlight-color').value = toHex(sel.highlightColor || '#F5A57C', '#F5A57C');
    $('el-bold').checked = !!sel.bold;
    $('el-opacity').value = sel.opacity ?? 1;
    $('el-rot').value = sel.rot || 0;
    $('el-rot-val').textContent = `${sel.rot || 0}°`;
    $('image-controls').hidden = sel.type !== 'image';
    if (sel.type === 'image') {
      $('el-fit').value = sel.fit || 'contain';
      $('el-border').checked = !!sel.border;
    }
    $('el-font').closest('.row').hidden = !isText;
    $('el-lh').closest('.field').hidden = !isText;
  }

  function bindProp(id, prop, kind = 'value', cast = (v) => v, after) {
    const node = $(id);
    const ev = kind === 'value' ? 'input' : 'change';
    node.addEventListener(ev, () => {
      const sel = editor.selected;
      if (!sel) return;
      const raw = kind === 'checked' ? node.checked : node.value;
      sel[prop] = cast(raw);
      editor.render();
      markDirty();
      if (after) after(sel);
    });
  }

  bindProp('el-text', 'text');
  bindProp('el-size', 'size', 'value', (v) => Math.max(6, Math.min(240, +v || 38)));
  bindProp('el-color', 'color');
  bindProp('el-align', 'align', 'change');
  bindProp('el-lh', 'lineHeight', 'value', (v) => +v || 1.8, (sel) => { $('el-lh-val').textContent = (+sel.lineHeight).toFixed(2); });
  bindProp('el-highlight', 'highlight', 'checked');
  bindProp('el-highlight-color', 'highlightColor');
  bindProp('el-bold', 'bold', 'checked');
  bindProp('el-opacity', 'opacity', 'value', (v) => +v);
  bindProp('el-rot', 'rot', 'value', (v) => +v, (sel) => { $('el-rot-val').textContent = `${sel.rot}°`; });
  bindProp('el-fit', 'fit', 'change');
  bindProp('el-border', 'border', 'checked');

  $('tashkeel').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mark]');
    const sel = editor.selected;
    if (!btn || !sel) return;
    const ta = $('el-text');
    const mark = btn.dataset.mark;
    const start = ta.selectionStart ?? (sel.text || '').length;
    const end = ta.selectionEnd ?? start;
    const value = ta.value;
    ta.value = value.slice(0, start) + mark + value.slice(end);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = start + mark.length;
    sel.text = ta.value;
    editor.render();
    markDirty();
  });

  document.querySelectorAll('[data-layer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sel = editor.selected;
      if (!sel) return;
      const kind = btn.dataset.layer;
      const zs = page().elements.map((e) => e.z ?? 0);
      if (kind === 'del') {
        page().elements = page().elements.filter((e) => e.id !== sel.id);
        editor.select(null);
      } else if (kind === 'front') sel.z = Math.max(...zs) + 1;
      else if (kind === 'back') sel.z = Math.min(...zs) - 1;
      else if (kind === 'forward') sel.z = (sel.z ?? 0) + 1;
      else if (kind === 'backward') sel.z = (sel.z ?? 0) - 1;
      renderAll();
      refreshInspector();
      markDirty();
    });
  });

  document.querySelectorAll('[data-align]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sel = editor.selected;
      if (!sel) return;
      const box = editor.boxes[sel.id];
      if (!box) return;
      const a = btn.dataset.align;
      if (a[0] === 't') sel.y = 24;
      else if (a[0] === 'b') sel.y = PAGE_H - 24 - box.h;
      else if (a[0] === 'm') sel.y = Math.round((PAGE_H - box.h) / 2);
      if (a[1] === 'r') sel.x = PAGE_W - MARGIN - box.w;
      else if (a[1] === 'l') sel.x = MARGIN;
      else if (a[1] === 'c') sel.x = Math.round((PAGE_W - box.w) / 2);
      editor.render();
      markDirty();
    });
  });

  document.querySelectorAll('[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.add;
      if (type === 'image') { $('input-new-image').dataset.target = 'new'; $('input-new-image').click(); return; }
      const node = ADD[type]();
      node.z = Math.max(0, ...page().elements.map((e) => e.z ?? 0)) + 1;
      page().elements.push(node);
      editor.select(node.id);
      renderAll();
      refreshInspector();
      markDirty();
    });
  });

  $('input-new-image').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    const target = e.target.dataset.target;
    e.target.value = '';
    if (!file) return;
    const id = await addAssetFromFile(file, 'img');
    if (target === 'replace' && editor.selected && editor.selected.type === 'image') {
      editor.selected.asset = id;
      editor.render();
      markDirty();
      return;
    }
    addImageElement(id);
  });

  $('el-replace-image').addEventListener('click', () => {
    $('input-new-image').dataset.target = 'replace';
    $('input-new-image').click();
  });

  function addImageElement(assetId, box) {
    const img = imgCache.get(assetId);
    const ratio = img && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
    const w = box?.w ?? 420;
    const h = box?.h ?? Math.round(w / (ratio || 1));
    const node = el('image', {
      asset: assetId,
      x: box?.x ?? Math.round((PAGE_W - w) / 2),
      y: box?.y ?? 300,
      w,
      h,
      z: Math.max(0, ...page().elements.map((e) => e.z ?? 0)) + 1,
    });
    page().elements.push(node);
    editor.select(node.id);
    renderAll();
    refreshInspector();
    markDirty();
    return node;
  }

  ['cover', 'logo', 'stamp'].forEach((key) => {
    $(`input-${key}`).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      proj.assets[key] = { src: await fileToDataUrl(file), name: file.name };
      await loadAsset(key);
      syncThumbs();
      markDirty();
      const label = key === 'cover' ? 'الغلاف' : key === 'logo' ? 'اللوجو' : 'الختم';
      toast(`تم رفع ${label}`);
    });
  });

  document.querySelectorAll('[data-asset-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.assetAdd;
      if (!proj.assets[key]) return toast('ارفع الصورة أولًا');
      const existing = page().elements.find((e) => e.asset === key);
      if (existing) { editor.select(existing.id); return toast('موجود في الصفحة بالفعل'); }
      const img = imgCache.get(key);
      const ratio = img && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
      const w = key === 'cover' ? 96 : key === 'stamp' ? 130 : 220;
      addImageElement(key, { x: key === 'stamp' ? 1046 : key === 'cover' ? 64 : 500, y: 1600, w, h: Math.round(w / (ratio || 1)) });
    });
  });

  // ---------------- pages ----------------
  function gotoPage(i) {
    proj.active = Math.max(0, Math.min(proj.pages.length - 1, i));
    editor.select(null);
    renderAll();
  }
  $('btn-prev-page').addEventListener('click', () => gotoPage(proj.active - 1));
  $('btn-next-page').addEventListener('click', () => gotoPage(proj.active + 1));
  $('btn-add-page').addEventListener('click', () => {
    const title = page()?.elements.find((e) => e.type === 'bar')?.text || 'عنوان الصفحة';
    proj.pages.push(createPage(title));
    gotoPage(proj.pages.length - 1);
    markDirty();
  });
  $('btn-dup-page').addEventListener('click', () => {
    const copy = JSON.parse(JSON.stringify(page()));
    copy.id = uid('pg');
    copy.elements.forEach((e) => { e.id = uid(e.type); });
    proj.pages.splice(proj.active + 1, 0, copy);
    gotoPage(proj.active + 1);
    markDirty();
  });
  $('btn-del-page').addEventListener('click', async () => {
    if (proj.pages.length <= 1) return toast('لا يمكن حذف الصفحة الأخيرة');
    const n = toArabicDigits(proj.active + 1);
    if (!await confirmAction(`حذف الصفحة ${n} بكل ما فيها؟ لا يمكن التراجع عن الحذف.`, 'احذف الصفحة')) return;
    proj.pages.splice(proj.active, 1);
    gotoPage(Math.max(0, proj.active - 1));
    markDirty();
  });
  $('zoom').addEventListener('input', (e) => editor.setZoom(+e.target.value));

  // ---------------- export ----------------
  const safeName = () => (proj.name || 'توثيق').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'توثيق';

  $('btn-export-png').addEventListener('click', async () => {
    try {
      const { blob } = await pageToPng(page(), imageFor, 2);
      download(blob, `${safeName()}-${proj.active + 1}.png`);
      toast('تم تصدير الصفحة PNG بدقة مضاعفة');
      warnOverflowAfterExport();
    } catch (err) { console.error(err); toastExportError(err); }
  });

  $('btn-export-pdf').addEventListener('click', async () => {
    try {
      const blob = await projectToPdf(proj.pages, imageFor, 2, { title: proj.name });
      download(blob, `${safeName()}.pdf`);
      const kind = blob.textMode === 'text' ? 'نصّي قابل للبحث' : 'صور';
      toast(`تم تصدير PDF ${kind} (${toArabicDigits(proj.pages.length)} صفحة)`);
      warnOverflowAfterExport();
    } catch (err) { console.error(err); toastExportError(err); }
  });

  function toastExportError(err) {
    const msg = String(err?.message || '');
    if (msg.startsWith('font-missing:')) {
      toast(`الخط «${msg.split(':')[1]}» لم يُحمَّل — أعد المحاولة`);
      return;
    }
    toast('تعذّر التصدير');
  }

  // Preparation and sharing are separate gestures so mobile Web Share retains user activation.
  const exportDialog = $('export-dialog');
  let prepared = null;
  let preparing = false;
  function invalidateExport() {
    prepared = null;
    $('export-download').disabled = true;
    $('export-share').disabled = true;
    $('export-status').textContent = '';
    $('export-range').hidden = $('export-scope').value !== 'range';
  }
  function openExport() {
    if (preparing || exportDialog.open) return;
    $('export-scope').value = 'all';
    $('export-scale').value = '2';
    $('export-from').max = $('export-to').max = proj.pages.length;
    $('export-from').value = 1;
    $('export-to').value = proj.pages.length;
    invalidateExport();
    exportDialog.showModal();
  }
  $('btn-share').addEventListener('click',openExport);
  $('btn-export-options').addEventListener('click',openExport);
  for (const id of ['export-scope','export-from','export-to','export-scale']) $(id).addEventListener('change',invalidateExport);
  $('export-close').addEventListener('click',()=>{ if(!preparing) exportDialog.close(); });
  exportDialog.addEventListener('cancel',e=>{ if(preparing) e.preventDefault(); });
  exportDialog.addEventListener('close',invalidateExport);
  $('export-prepare').addEventListener('click',async()=>{
    if(preparing) return;
    invalidateExport();
    const scope=$('export-scope').value;
    let from=1,to=proj.pages.length;
    if(scope==='current') from=to=proj.active+1;
    if(scope==='range') { from=Number($('export-from').value); to=Number($('export-to').value); }
    if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to>proj.pages.length||from>to) {
      $('export-status').textContent='نطاق الصفحات غير صالح';
      return;
    }
    const scale=Number($('export-scale').value);
    const pages=structuredClone(proj.pages.slice(from-1,to));
    const filename=safeName()+(scope==='all'?'':'-'+from+'-'+to)+'.pdf';
    preparing=true;
    const controls=['export-scope','export-scale','export-from','export-to','export-prepare','export-close'];
    controls.forEach(id=>$(id).disabled=true);
    $('export-status').textContent='جارٍ تجهيز الملف…';
    try {
      const blob=await projectToPdf(pages,imageFor,scale,{title:proj.name});
      prepared={blob,filename,title:proj.name};
      $('export-download').disabled=false;
      $('export-share').disabled=false;
      $('export-status').textContent='الملف جاهز — '+toArabicDigits(pages.length)+' صفحة';
    } catch(err) {
      $('export-status').textContent='تعذّر تجهيز الملف. تحقّق من الخطوط والذاكرة.';
      console.error(err);
    } finally {
      preparing=false;
      controls.forEach(id=>$(id).disabled=false);
    }
  });
  $('export-download').addEventListener('click',()=>{
    if(prepared) download(prepared.blob,prepared.filename);
  });
  $('export-share').addEventListener('click',async()=>{
    if(!prepared) return;
    const {blob,filename,title}=prepared;
    try {
      const shared=await shareBlob(blob,filename,title);
      $('export-status').textContent=shared?'تمت المشاركة':'المشاركة غير متاحة؛ يمكنك تنزيل الملف';
    } catch(err) {
      $('export-status').textContent=err?.name==='AbortError'?'أُلغيت المشاركة':'تعذّرت المشاركة؛ يمكنك تنزيل الملف';
    }
  });

  $('project-name').addEventListener('input', (e) => { proj.name = e.target.value; markDirty(); });
  $('project-name').addEventListener('change', () => refreshProjectList());

  $('btn-insp-done').addEventListener('click', () => editor.select(null));
  $('btn-split-overflow').addEventListener('click', () => {
    const sel = editor.selected;
    if (sel && splitOverflow(sel)) toast('نُقل الجزء الزائد إلى صفحة جديدة');
  });

  // ---------------- مشاريع متعددة على الجهاز ----------------
  async function refreshProjectList() {
    const list = await allProjects().catch(() => []);
    if (!list.some((p) => p.id === proj.id)) list.unshift(proj);
    const select = $('project-switch');
    select.innerHTML = '';
    for (const p of list) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = (p.id === proj.id ? proj.name : p.name) || 'مشروع بلا اسم';
      opt.selected = p.id === proj.id;
      select.appendChild(opt);
    }
  }
  async function switchTo(next) {
    clearTimeout(saveTimer);
    if (!await saveAll(proj) || !await saveAll(next)) { toast('تعذّر الحفظ على الجهاز'); return false; }
    await setProject(next);
    return true;
  }
  $('project-switch').addEventListener('change', async (e) => {
    const target = (await allProjects().catch(() => [])).find((p) => p.id === e.target.value);
    if (!target || target.id === proj.id) return;
    if (await switchTo(structuredClone(target))) toast(`فُتح مشروع «${proj.name || 'بلا اسم'}»`);
  });
  $('btn-new-project').addEventListener('click', async () => {
    if (!await confirmAction('بدء مشروع جديد؟ المشروع الحالي يبقى محفوظًا على جهازك، وترجع إليه من قائمة «مشاريعك».', 'مشروع جديد')) return;
    const fresh = createProject();
    if (await switchTo(fresh)) toast('بدأ مشروع جديد');
  });
  refreshProjectList();

  $('btn-save-project').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(proj)], { type: 'application/json' });
    download(blob, `${safeName()}.tawtheeq.json`);
    toast('تم تنزيل ملف المشروع');
  });

  $('btn-open-project').addEventListener('click', () => $('input-open-project').click());
  $('input-open-project').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = validateProject(JSON.parse(await file.text()));
      clearTimeout(saveTimer);
      if (!await saveAll(proj) || !await saveAll(data)) throw new Error('save-failed');
      await setProject(data);
      toast('تم فتح المشروع');
    } catch (err) { toast('ملف مشروع غير صالح'); }
  });

  async function setProject(next, preserveHistory = false) {
    editor.select(null);
    Object.keys(proj).forEach(k => delete proj[k]);
    Object.assign(proj, next);
    imgCache.clear();
    await loadAssets();
    fillBookForm();
    renderAll();
    refreshInspector();
    refreshProjectList();
    $('saved-tag').textContent = 'محفوظ';
    if (!preserveHistory) resetHistory();
  }

  // Bridge for the React local-project library; the editor owns persistence.
  document.addEventListener('tawtheeq:open-project', async (event) => {
    const detail = event.detail;
    if (!detail || typeof detail.resolve !== 'function') return;
    try {
      const next = validateProject(detail.project);
      clearTimeout(saveTimer);
      if (!await saveAll(proj)) throw new Error('save-failed');
      if (next.id !== proj.id) {
        if (!await saveAll(next)) throw new Error('save-failed');
        await setProject(next);
      }
      detail.resolve(true);
    } catch { detail.resolve(false); }
  });

  // React templates and project creation use the same editor and persistence.
  document.addEventListener('tawtheeq:template', async (event) => {
    const d = event.detail;
    if (!d || typeof d.resolve !== 'function') return;
    try {
      if (restoring) throw Error('busy');
      if (d.action === 'save') {
        await saveTemplate(d.name, page());
      } else if (d.action === 'apply') {
        const next = templatePage(d.page);
        proj.pages.push(next);
        gotoPage(proj.pages.length - 1);
        markDirty();
      } else if (d.action === 'new') {
        clearTimeout(saveTimer);
        if (!await saveAll(proj)) throw Error('save-failed');
        const next = createProject();
        if (!await saveAll(next)) throw Error('save-failed');
        await setProject(next);
      } else throw Error('unknown-action');
      d.resolve(true);
    } catch { d.resolve(false); }
  });

  function sourcePagesOf(target) {
    const found=new Set();
    for (const element of target?.elements || []) {
      const origins=[element.origin,proj.assets[element.asset]?.origin,proj.assets[element.origin?.assetId]?.origin];
      for(const origin of origins) if(Number.isInteger(origin?.pdfPage) && origin.pdfPage>0) found.add(origin.pdfPage);
    }
    return found;
  }
  $('source-page-number').addEventListener('change',()=>{
    if(sourcePagesOf(page()).size) {
      $('source-page-number').value=page().sourcePdfPage??'';
      return toast('رقم المصدر مرتبط بالمقتطف الأصلي');
    }
    const raw=$('source-page-number').value;
    const n=Number(raw);
    page().sourcePdfPage=raw && Number.isInteger(n) && n>0 ? n : null;
    renderAll();markDirty();
  });

  // ---------------- source: PDF & images ----------------
  let visibleSource=null;
  let extractedSource=null;
  let renderQueue=Promise.resolve();
  let sourceEpoch=0;
  function clearExtraction(){ extractedSource=null; $('page-text-panel').hidden=true; $('page-text-area').value=''; }
  // علامة إن الصفحة المعروضة اترسمت بالكامل وجاهزة للقص واستخراج النص
  function markSourceReady(on){ $('viewer-inner').dataset.ready = on ? '1' : '0'; }
  function attachSource(target,origin){
    if(!origin?.pdfPage) return true;
    if(origin.fingerprint && proj.pdfSource?.fingerprint && proj.pdfSource.fingerprint!==origin.fingerprint) {
      toast('هذا PDF من كتاب مختلف — أنشئ مشروعًا جديدًا له');
      return false;
    }
    const existing=sourcePagesOf(target);
    if((target.sourcePdfPage && target.sourcePdfPage!==origin.pdfPage) || [...existing].some(n=>n!==origin.pdfPage)) {
      toast('المقتطف من صفحة أخرى — أضف صفحة توثيق جديدة');
      return false;
    }
    if(origin.fingerprint && !proj.pdfSource) proj.pdfSource={fingerprint:origin.fingerprint,name:origin.name};
    if(!target.sourcePdfPage) target.sourcePdfPage=origin.pdfPage;
    return true;
  }
  let sourceKind = null; // 'pdf' | 'image'
  const sourceOpen = () => !$('viewer-inner').hidden && $('pdf-canvas').width > 0;
  // PDF: نعيد رسم المنطقة بدقة عالية. صورة الصفحة معروضة بدقتها الأصلية أصلًا.
  async function cropSource(box) {
    const canvas = $('pdf-canvas');
    if (sourceKind === 'pdf') {
      try { return await pdfdoc.cropFromPdf(canvas, box); } catch (err) { console.error(err); }
    }
    return pdfdoc.cropFromCanvas(canvas, box);
  }
  $('input-pdf').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const epoch=++sourceEpoch;
      visibleSource=null; clearExtraction(); markSourceReady(false);
      await renderQueue.catch(()=>{});
      if(epoch!==sourceEpoch) return;
      await pdfdoc.openPdf(file);
      if(epoch!==sourceEpoch) return;
      sourceKind = 'pdf';
      $('viewer-hint').hidden = true;
      $('viewer-inner').hidden = false;
      // على الجوال يفتح الكتاب بعرض الشاشة بدل أن يكون أعرض منها
      if (window.innerWidth <= 600) {
        const fit = await pdfdoc.fitWidthScale($('pdf-viewer').clientWidth - 16);
        if (fit) { pdfdoc.doc.scale = fit; $('pdf-zoom').value = String(fit); }
      }
      await renderSource();
      toast('تم فتح الكتاب');
    } catch (err) {
      console.error(err);
      toast('تعذّر فتح ملف PDF');
    }
  });

  $('input-page-image').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const epoch=++sourceEpoch;
    visibleSource=null;clearExtraction();markSourceReady(false);
    await renderQueue.catch(()=>{});
    if(epoch!==sourceEpoch) return;
    const src = await fileToDataUrl(file);
    const img = new Image();
    img.onload = () => {
      if(epoch!==sourceEpoch) return;
      const canvas = $('pdf-canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.style.width = `${img.naturalWidth}px`;
      canvas.style.height = `${img.naturalHeight}px`;
      canvas.getContext('2d').drawImage(img, 0, 0);
      sourceKind = 'image';
      $('text-layer').innerHTML = '';
      $('viewer-hint').hidden = true;
      $('viewer-inner').hidden = false;
      $('pdf-pageinfo').textContent = 'صورة صفحة';
      visibleSource={kind:'image',name:file.name,pdfPage:null};
      markSourceReady(true);
    };
    img.src = src;
  });

  async function renderSource() {
    if (!pdfdoc.doc.pdf) return;
    const epoch=++sourceEpoch;
    visibleSource=null;clearExtraction();markSourceReady(false);
    const source={kind:'pdf',name:pdfdoc.doc.name,pdfPage:pdfdoc.doc.page,fingerprint:pdfdoc.doc.fingerprint};
    renderQueue=renderQueue.catch(()=>{}).then(async()=>{
      if(epoch!==sourceEpoch) return;
      $('pdf-pageinfo').textContent = 'صفحة '+toArabicDigits(source.pdfPage)+' من '+toArabicDigits(pdfdoc.doc.numPages);
      await pdfdoc.renderPdfPage({canvas:$('pdf-canvas'),textLayer:$('text-layer')});
      if(epoch===sourceEpoch){ visibleSource=source; markSourceReady(true); }
    });
    await renderQueue;
  }

  $('pdf-prev').addEventListener('click', async () => {
    if (!pdfdoc.doc.pdf) return;
    pdfdoc.doc.page = Math.max(1, pdfdoc.doc.page - 1);
    await renderSource();
  });
  $('pdf-next').addEventListener('click', async () => {
    if (!pdfdoc.doc.pdf) return;
    pdfdoc.doc.page = Math.min(pdfdoc.doc.numPages, pdfdoc.doc.page + 1);
    await renderSource();
  });
  $('pdf-zoom').addEventListener('input', async (e) => {
    pdfdoc.doc.scale = +e.target.value;
    if (pdfdoc.doc.pdf) await renderSource();
  });

  let cropStart = null;
  const cropMode = () => $('btn-crop-mode').classList.contains('is-on');
  $('btn-crop-mode').addEventListener('click', () => {
    const on = !cropMode();
    if (on && !sourceOpen()) return toast('افتح كتابًا أو صورة صفحة أولًا');
    $('btn-crop-mode').classList.toggle('is-on', on);
    // is-cropping يوقف تمرير الصفحة باللمس حتى يصل السحب للقص على الجوال
    $('viewer-inner').classList.toggle('is-cropping', on);
    $('viewer-inner').style.cursor = on ? 'crosshair' : '';
    toast(on ? 'اسحب على الصفحة لقص مقطع' : 'أُلغي وضع القص');
  });

  const inner = $('viewer-inner');
  inner.addEventListener('pointerdown', (e) => {
    if (!cropMode() || !visibleSource) return;
    const r = $('pdf-canvas').getBoundingClientRect();
    cropStart = { x: e.clientX - r.left, y: e.clientY - r.top };
    const rect = $('crop-rect');
    rect.hidden = false;
    rect.style.left = `${cropStart.x}px`;
    rect.style.top = `${cropStart.y}px`;
    rect.style.width = '0px';
    rect.style.height = '0px';
    inner.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  inner.addEventListener('pointermove', (e) => {
    if (!cropStart) return;
    const r = $('pdf-canvas').getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const rect = $('crop-rect');
    rect.style.left = `${Math.min(x, cropStart.x)}px`;
    rect.style.top = `${Math.min(y, cropStart.y)}px`;
    rect.style.width = `${Math.abs(x - cropStart.x)}px`;
    rect.style.height = `${Math.abs(y - cropStart.y)}px`;
  });
  inner.addEventListener('pointercancel', () => {
    cropStart = null;
    $('crop-rect').hidden = true;
  });
  inner.addEventListener('pointerup', async (e) => {
    if (!cropStart) return;
    const r = $('pdf-canvas').getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const box = {
      x: Math.min(x, cropStart.x),
      y: Math.min(y, cropStart.y),
      w: Math.abs(x - cropStart.x),
      h: Math.abs(y - cropStart.y),
    };
    cropStart = null;
    $('crop-rect').hidden = true;
    if (box.w < 20 || box.h < 20) return;
    const dataUrl = await cropSource(box);
    if (!dataUrl) return toast('المقطع صغير جدًا');
    const id = `clip-${uid('c').split('-')[1]}`;
    if(!visibleSource) return;
    proj.assets[id] = { src: dataUrl, name: 'مقطع', origin: structuredClone(visibleSource) };
    await loadAsset(id);
    renderClips();
    markDirty();
    toast('تم حفظ المقطع في المقتطفات');
  });

  $('btn-whole-page').addEventListener('click', async () => {
    const canvas = $('pdf-canvas');
    if (!visibleSource || !sourceOpen()) return toast('افتح صفحة أولًا');
    const dataUrl = await cropSource({
      x: 0, y: 0,
      w: parseFloat(canvas.style.width) || canvas.width,
      h: parseFloat(canvas.style.height) || canvas.height,
    });
    if (!dataUrl) return toast('تعذّر نسخ الصفحة');
    const id = `clip-${uid('c').split('-')[1]}`;
    if(!attachSource(page(),visibleSource)) return;
    proj.assets[id] = { src: dataUrl, name: 'صفحة', origin: structuredClone(visibleSource) };
    await loadAsset(id);
    addImageElement(id, { x: MARGIN, y: 168, w: PAGE_W - MARGIN * 2, h: 1200 });
    markDirty();
    toast('أُضيفت الصفحة كصورة في المحرّر');
  });

  // صورة الصفحة المعروضة كاملة: من الـPDF نفسه بدقة 300 نقطة، أو صورة الصفحة بدقتها
  async function visiblePageImage() {
    const canvas = $('pdf-canvas');
    if (sourceKind === 'pdf') {
      try {
        const full = await pdfdoc.renderPageCanvas(300);
        if (full) return full;
      } catch (err) { console.error(err); }
    }
    return canvas;
  }
  async function ocrVisiblePage() {
    if (!visibleSource || !sourceOpen()) return toast('افتح كتابًا أو صورة صفحة أولًا');
    const origin = structuredClone(visibleSource);
    const epoch = sourceEpoch;
    openOcr({ origin });
    const image = await visiblePageImage();
    if (epoch !== sourceEpoch) return closeOcr();
    void runOcr(image);
  }

  $('btn-page-text').addEventListener('click', async () => {
    if (visibleSource?.kind === 'image') return ocrVisiblePage();
    if (visibleSource?.kind!=='pdf') return toast('افتح كتابًا أولًا');
    const source=structuredClone(visibleSource);
    const epoch=sourceEpoch;
    const text = await pdfdoc.extractPageText(source.pdfPage);
    if(epoch!==sourceEpoch) return;
    // صفحة مصوّرة بلا طبقة نص: نقرأها بالتعرّف الضوئي مباشرة
    if (!text.trim()) {
      clearExtraction();
      if (ocrSupported()) return ocrVisiblePage();
      return toast('هذه الصفحة بلا نص قابل للاستخراج (صورة)');
    }
    extractedSource={...source,text:text.trim()};
    $('page-text-panel').hidden = false;
    $('page-text-area').value = text || '';
  });
  $('btn-page-ocr-instead').addEventListener('click', () => ocrVisiblePage());

  $('btn-use-text').addEventListener('click', () => {
    const text = $('page-text-area').value.trim();
    if (!text || !extractedSource) return toast('لا يوجد نص');
    const node = ADD.quote();
    node.text = text;
    node.origin=structuredClone(extractedSource);
    if(!attachSource(page(),node.origin)) return;
    node.z = Math.max(0, ...page().elements.map((e) => e.z ?? 0)) + 1;
    page().elements.push(node);
    editor.select(node.id);
    renderAll();
    refreshInspector();
    markDirty();
    toast('أُضيف النص كاقتباس');
  });

  function renderClips() {
    const wrap = $('clips');
    wrap.innerHTML = '';
    const clips = Object.entries(proj.assets).filter(([id]) => id.startsWith('clip-'));
    if (!clips.length) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = 'لا مقتطفات بعد.';
      wrap.appendChild(p);
      return;
    }
    clips.forEach(([id, a]) => {
      const card = document.createElement('div');
      card.className = 'clip';
      const img = document.createElement('img');
      img.src = a.src;
      img.alt = 'مقطع';
      const bar = document.createElement('div');
      bar.className = 'clip__bar';
      if(a.origin?.pdfPage){ const meta=document.createElement('p');meta.className='hint';meta.textContent=a.origin.name+' — PDF '+toArabicDigits(a.origin.pdfPage);card.append(meta); }
      const addBtn = document.createElement('button');
      addBtn.textContent = 'أضف للصفحة';
      addBtn.addEventListener('click', () => { if(attachSource(page(),a.origin)) addImageElement(id); });
      const quoteBtn = document.createElement('button');
      quoteBtn.textContent = 'اقتباس + صورة الأصل';
      quoteBtn.addEventListener('click', () => addQuoteWithSource(id));
      const ocrBtn = document.createElement('button');
      ocrBtn.textContent = 'استخراج النص';
      ocrBtn.addEventListener('click', () => {
        openOcr({ origin: { ...structuredClone(a.origin || {}), assetId: id } });
        void runOcr(a.src);
      });
      const delBtn = document.createElement('button');
      delBtn.textContent = 'حذف';
      delBtn.addEventListener('click', () => {
        const referenced=proj.pages.some(p=>p.elements.some(e=>e.asset===id || e.origin?.assetId===id));
        if(referenced) return toast('المقتطف مستخدم في صفحة توثيق — احذف عناصره أولًا');
        delete proj.assets[id];
        imgCache.delete(id);
        renderClips();
        markDirty();
      });
      bar.append(addBtn, quoteBtn, ocrBtn, delBtn);
      card.append(img, bar);
      wrap.appendChild(card);
    });
  }


  // ---------------- بطاقة الكتاب + فرق الصفحات + سطر المصدر ----------------
  function syncAutoSource() {
    for (const p of proj.pages) {
      for (const e of p.elements) {
        if (e.sourceAuto) e.text = sourceLine(proj, p.sourcePdfPage);
      }
    }
  }

  const BOOK_FIELDS = ['title', 'author', 'editor', 'publisher', 'edition', 'year', 'volume'];
  function fillBookForm() {
    const b = bookOf(proj);
    BOOK_FIELDS.forEach((k) => {
      const input = $(`b-${k}`);
      if (input) input.value = b[k] || '';
    });
    const off = $('b-offset');
    if (off) off.value = Number(b.offset) || 0;
  }
  BOOK_FIELDS.forEach((k) => {
    const input = $(`b-${k}`);
    if (!input) return;
    input.addEventListener('input', () => {
      bookOf(proj)[k] = input.value;
      renderAll();
      markDirty();
    });
  });
  const offsetInput = $('b-offset');
  if (offsetInput) {
    offsetInput.addEventListener('input', () => {
      bookOf(proj).offset = Number(offsetInput.value) || 0;
      renderAll();
      markDirty();
    });
  }

  // اقتباس + صورة الأصل جنب بعض
  function addQuoteWithSource(assetId) {
    const p = page();
    const imgW = 320;
    const gap = 24;
    const top = 380;
    const img = el('image', { x: MARGIN, y: top, w: imgW, h: 420, asset: assetId, fit: 'cover', border: true, z: 3 });
    const quote = el('quote', {
      x: MARGIN + imgW + gap,
      y: top,
      w: PAGE_W - MARGIN * 2 - imgW - gap,
      text: 'اكتب الاقتباس هنا…',
      size: 34,
      highlight: true,
      highlightColor: '#F5A57C',
      padding: 16,
      lineHeight: 1.7,
      z: 2,
    });
    quote.origin = { ...structuredClone(proj.assets[assetId]?.origin || {}), assetId, text: '' };
    if(!attachSource(p,quote.origin)) return;
    p.elements.push(img, quote);
    editor.select(quote.id);
    renderAll();
    refreshInspector();
    markDirty();
    toast('أُضيف الاقتباس مع صورة الأصل');
  }

  // ---------------- نسخة احتياطية لكل المشاريع ----------------
  $('btn-backup-export')?.addEventListener('click', async () => {
    try {
      const current = structuredClone(proj);
      const [projects, templates] = await Promise.all([allProjects({strict:true}), allTemplates()]);
      const others = projects.filter((p) => p.id !== current.id);
      const payload = { app: 'tawtheeq', version: 3, exportedAt: new Date().toISOString(), current, projects: others, templates };
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      download(blob, `tawtheeq-backup-${new Date().toISOString().slice(0, 10)}.json`);
      toast(`تم تصدير ${toArabicDigits(others.length + 1)} مشروع و${toArabicDigits(templates.length)} قالب`);
    } catch (err) {
      toast('تعذّر إنشاء نسخة احتياطية كاملة');
    }
  });
  $('btn-backup-import')?.addEventListener('click', () => $('input-backup')?.click());
  $('input-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      clearTimeout(saveTimer);
      if (!await saveAll(proj)) throw new Error('save-failed');
      const { saved, first, templatesSaved } = await importProjects(payload);
      if (!saved && !templatesSaved) return toast('الملف لا يحتوي مشاريع أو قوالب');
      toast(`تم استيراد ${toArabicDigits(saved)} مشروع و${toArabicDigits(templatesSaved)} قالب`);
      if (first) await setProject(first);
    } catch (err) {
      console.error(err);
      toast('تعذّر قراءة ملف النسخة الاحتياطية');
    }
  });

  // ---------------- scanner ----------------
  const scanner = createScanner();
  scanner.attachPointers($('scan-crop'));

  let cameraRequest=0;
  function stopCameraUI() {
    cameraRequest++;
    scanner.stopCamera($('scan-video'));
    $('scan-video').style.display='none';
    $('btn-cam-start').disabled=false;
    $('btn-cam-shot').disabled=true;
    $('btn-cam-stop').disabled=true;
    $('scan-hint').textContent='الكاميرا متوقفة — يمكنك اختيار صورة من الجهاز';
  }
  $('btn-cam-start').addEventListener('click', async () => {
    const request=++cameraRequest;
    $('btn-cam-start').disabled=true;
    $('btn-cam-stop').disabled=false;
    $('scan-hint').textContent='جارٍ طلب إذن الكاميرا…';
    try {
      const ok=await scanner.startCamera($('scan-video'));
      if(request!==cameraRequest) return;
      if(!ok) { stopCameraUI(); return; }
      $('btn-cam-shot').disabled=false;
      $('scan-video').style.display='block';
      $('scancanvaswrap').hidden=true;
      $('scan-hint').textContent='الكاميرا تعمل — وجّهها نحو الصفحة';
    } catch(err) {
      console.error(err);
      if(request!==cameraRequest) return;
      stopCameraUI();
      toast('تعذّر تشغيل الكاميرا — تحقّق من الإذن أو اختر صورة');
    }
  });
  $('btn-cam-stop').addEventListener('click',stopCameraUI);
  document.querySelectorAll('.tab:not([data-tab="scanner"])').forEach(tab=>tab.addEventListener('click',stopCameraUI));
  document.addEventListener('visibilitychange',()=>{if(document.hidden) stopCameraUI();});
  window.addEventListener('pagehide',stopCameraUI);

  $('btn-cam-shot').addEventListener('click',()=>{
    try {
      scanner.loadFromSource(scanner.capture($('scan-video')));
      showScanCanvas();
    } catch { toast('الصورة غير جاهزة بعد'); }
  });
  $('input-scan-image').addEventListener('change',async(e)=>{
    const file=e.target.files?.[0];
    e.target.value='';
    if(!file) return;
    stopCameraUI();
    try {
      await scanner.loadFile(file,$('scan-crop'));
      showScanCanvas();
    } catch { toast('تعذّر قراءة الصورة'); }
  });

  function showScanCanvas() {
    stopCameraUI();
    $('scancanvaswrap').hidden=false;
    $('btn-scan-apply').disabled=false;
    $('btn-scan-recrop').disabled=true;
    $('btn-scan-reset-corners').disabled=false;
    scanMode='crop';
    scanBase=null;
    $('scan-crop').dataset.mode='crop';
    scanner.draw($('scan-crop'));
  }
  $('btn-scan-recrop').addEventListener('click',showScanCanvas);
  $('btn-scan-reset-corners').addEventListener('click',()=>{
    scanner.resetCorners();
    scanner.draw($('scan-crop'));
  });

  $('btn-scan-apply').addEventListener('click', () => {
    const out = scanner.perspective();
    if (!out) return toast('رتّب الأركان الأربعة دون تقاطع');
    scanBase = out;
    scanMode = 'result';
    $('scan-crop').dataset.mode='result';
    $('btn-scan-recrop').disabled=false;
    $('btn-scan-reset-corners').disabled=true;
    $('btn-scan-apply').disabled=true;
    applyEnhance();
    toast('تم تصحيح المنظور');
  });

  function applyEnhance() {
    if (!scanBase) return;
    const canvas = $('scan-crop');
    canvas.width = scanBase.width;
    canvas.height = scanBase.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(scanBase, 0, 0);
    scanner.enhance(canvas, {
      gray: $('enh-gray').checked,
      brightness: +$('enh-brightness').value,
      contrast: +$('enh-contrast').value,
      threshold: +$('enh-threshold').value,
    });
  }

  [['enh-contrast', 'enh-contrast-val', (v) => (+v).toFixed(2)],
   ['enh-brightness', 'enh-brightness-val', (v) => (+v).toFixed(2)],
   ['enh-threshold', 'enh-threshold-val', (v) => (+v ? toArabicDigits(v) : 'معطّل')]].forEach(([id, label, fmt]) => {
    $(id).addEventListener('input', (e) => {
      $(label).textContent = fmt(e.target.value);
      if (scanMode === 'result') applyEnhance();
    });
  });
  $('enh-gray').addEventListener('change', () => { if (scanMode === 'result') applyEnhance(); });
  $('btn-enh-reset').addEventListener('click', () => {
    $('enh-gray').checked = false;
    $('enh-contrast').value = 1;
    $('enh-brightness').value = 1;
    $('enh-threshold').value = 0;
    $('enh-contrast-val').textContent = '1.00';
    $('enh-brightness-val').textContent = '1.00';
    $('enh-threshold-val').textContent = 'معطّل';
    if (scanMode === 'result') applyEnhance();
  });

  async function scanResultAsset() {
    if (scanMode !== 'result') return null;
    const canvas = $('scan-crop');
    const src = canvas.toDataURL('image/jpeg', 0.94);
    const id = `img-${uid('s').split('-')[1]}`;
    proj.assets[id] = { src, name: 'سكان' };
    await loadAsset(id);
    return id;
  }

  $('btn-scan-as-page').addEventListener('click', async () => {
    const id = await scanResultAsset();
    if (!id) return toast('صحّح المنظور أولًا');
    const img = imgCache.get(id);
    const ratio = img && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0.7;
    const w = PAGE_W - MARGIN * 2;
    const h = Math.min(1330, Math.round(w / ratio));
    proj.pages.push({
      id: uid('pg'),
      bg: '#FBF4E4',
      elements: [
        el('bar', { x: 0, y: 0, w: PAGE_W, h: 104, text: 'عنوان الصفحة' }),
        el('image', { asset: id, x: MARGIN, y: 150, w, h, z: 2 }),
      ],
    });
    gotoPage(proj.pages.length - 1);
    markDirty();
    document.querySelector('.tab[data-tab="editor"]').click();
    toast('أُضيفت صفحة من الصورة');
  });

  $('btn-scan-as-image').addEventListener('click', async () => {
    const id = await scanResultAsset();
    if (!id) return toast('صحّح المنظور أولًا');
    addImageElement(id);
    document.querySelector('.tab[data-tab="editor"]').click();
    toast('أُضيفت الصورة للمحرّر');
  });

  $('btn-scan-download').addEventListener('click', async () => {
    if (scanMode !== 'result') return toast('صحّح المنظور أولًا');
    const blob = await canvasToBlob($('scan-crop'), 'image/png');
    download(blob, `scan-${Date.now()}.png`);
  });

  $('btn-scan-ocr').addEventListener('click', () => {
    if (scanMode !== 'result') return toast('صحّح المنظور أولًا');
    const canvas = $('scan-crop');
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext('2d').drawImage(canvas, 0, 0);
    openOcr({ origin: null, toEditor: true });
    void runOcr(copy);
  });

  // ---------------- OCR: استخراج النص من الصور على الجهاز ----------------
  let ocrRun = 0;
  let ocrBusy = false;
  let ocrRaw = null;
  let ocrEdited = false;
  let ocrTarget = null;
  const ocrOptions = () => ({ keepTashkeel: $('ocr-keep-tashkeel').checked, keepLines: $('ocr-keep-lines').checked });
  function ocrSetStatus(text, progress = null) {
    $('ocr-status').textContent = text;
    $('ocr-progress').hidden = false;
    const bar = $('ocr-bar');
    if (progress === null) bar.removeAttribute('value');
    else bar.value = progress;
  }
  function ocrSetReady(ready) {
    $('ocr-use').disabled = !ready;
    $('ocr-copy').disabled = !ready;
    $('ocr-text').readOnly = !ready;
  }
  function openOcr(target) {
    ocrRun++;
    ocrTarget = target;
    ocrRaw = null;
    ocrEdited = false;
    $('ocr-text').value = '';
    ocrSetReady(false);
    if (!ocrSupported()) {
      ocrSetStatus('هذا المتصفح لا يدعم استخراج النص — حدّث المتصفح', 0);
    } else {
      ocrSetStatus('جارٍ تجهيز الصورة…', null);
    }
    const dlg = $('ocr-dialog');
    if (!dlg.open) dlg.showModal();
  }
  function closeOcr() {
    const dlg = $('ocr-dialog');
    if (dlg.open) dlg.close();
  }
  async function runOcr(image) {
    if (!ocrSupported()) return;
    const run = ocrRun;
    ocrBusy = true;
    try {
      const res = await recognizeArabic(image, {
        onProgress: ({ stage, progress }) => {
          if (run !== ocrRun) return;
          if (stage === 'read') ocrSetStatus(`جارٍ قراءة النص… ${toArabicDigits(Math.round(progress * 100))}٪`, progress);
          else ocrSetStatus('جارٍ تجهيز القارئ العربي…', null);
        },
      });
      if (run !== ocrRun) return;
      ocrRaw = res.paragraphs;
      $('ocr-text').value = formatOcr(ocrRaw, ocrOptions());
      ocrEdited = false;
      if (!$('ocr-text').value.trim()) {
        ocrSetStatus('لم يُعثر على نص واضح — جرّب صورة أوضح أو قصًّا أصغر حول النص', 1);
        return;
      }
      ocrSetReady(true);
      ocrSetStatus(`اكتملت القراءة — ثقة القارئ ${toArabicDigits(res.confidence)}٪`, 1);
    } catch (err) {
      if (run !== ocrRun) return;
      console.error(err);
      ocrSetStatus('تعذّرت قراءة النص من هذه الصورة', 0);
    } finally {
      if (run === ocrRun) ocrBusy = false;
    }
  }
  $('ocr-text').addEventListener('input', () => { ocrEdited = true; });
  ['ocr-keep-tashkeel', 'ocr-keep-lines'].forEach((id) => {
    $(id).addEventListener('change', async (e) => {
      if (!ocrRaw) return;
      if (ocrEdited && !await confirmAction('سيُعاد ترتيب النص وتضيع تعديلاتك عليه. متابعة؟', 'متابعة')) {
        e.target.checked = !e.target.checked;
        return;
      }
      $('ocr-text').value = formatOcr(ocrRaw, ocrOptions());
      ocrEdited = false;
    });
  });
  $('ocr-dialog').addEventListener('close', () => {
    ocrRun++;
    if (ocrBusy) { ocrBusy = false; void stopOcr(); }
  });
  $('ocr-close').addEventListener('click', closeOcr);
  $('ocr-copy').addEventListener('click', async () => {
    const text = $('ocr-text').value.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('نُسخ النص');
    } catch {
      $('ocr-text').select();
      toast('حدّد النص وانسخه يدويًا');
    }
  });
  $('ocr-use').addEventListener('click', () => {
    const text = $('ocr-text').value.trim();
    if (!text) return toast('لا يوجد نص');
    const node = ADD.quote();
    node.text = text;
    // نص التعرّف الضوئي ليس نصًّا أصليًا موثوقًا، فلا نعلّم تصحيحاته بشارة «معدّل»
    if (ocrTarget?.origin) {
      node.origin = { ...structuredClone(ocrTarget.origin), text: '', ocr: true };
      if (!attachSource(page(), node.origin)) return;
    }
    node.z = Math.max(0, ...page().elements.map((e) => e.z ?? 0)) + 1;
    page().elements.push(node);
    editor.select(node.id);
    renderAll();
    refreshInspector();
    markDirty();
    const toEditor = ocrTarget?.toEditor;
    closeOcr();
    if (toEditor) document.querySelector('.tab[data-tab="editor"]').click();
    toast('أُضيف النص كاقتباس في صفحة التوثيق');
  });

  // ---------------- shortcuts ----------------
  document.addEventListener('keydown', (e) => {
    // الاختصارات تعمل فقط والتركيز على الصفحة، لا على زر أو حقل أو نافذة
    if (e.target.closest?.('input, textarea, select, button, a, label, summary, dialog, [contenteditable]')) return;
    if (!$('panel-editor').classList.contains('is-active')) return;
    if (document.querySelector('dialog[open]') || restoring) return;
    if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      void restoreHistory(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
      return;
    }
    const sel = editor.selected;
    if (!sel) return;
    if (e.key === 'Escape') { editor.select(null); refreshInspector(); return; }
    const step = e.shiftKey ? 12 : 2;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      page().elements = page().elements.filter((x) => x.id !== sel.id);
      editor.select(null);
      renderAll();
      markDirty();
      e.preventDefault();
    } else if (e.key === 'ArrowRight') { sel.x += step; editor.render(); markDirty(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { sel.x -= step; editor.render(); markDirty(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel.y -= step; editor.render(); markDirty(); e.preventDefault(); }
    else if (e.key === 'ArrowDown') { sel.y += step; editor.render(); markDirty(); e.preventDefault(); }
  });

  return {
    editor,
    project: proj,
    render: renderAll,
    refit: () => editor.fit(),
    loadAssets,
    setProject,
    refreshInspector,
  };
}
