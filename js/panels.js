import { PAGE_W, PAGE_H, el, uid, createPage, createProject, toArabicDigits, saveProject, saveAll, allProjects, importProjects, validateProject, SAMPLE } from './state.js';
import { sourceLine, bookOf } from './book.js';
import { createEditor, bottomLimit, overflowOf } from './editor.js';
import { layoutText, computeBox } from './render.js';
import { pageToPng, projectToPdf, download, shareBlob, canvasToBlob } from './export.js';
import * as pdfdoc from './pdfdoc.js';
import { createScanner } from './scanner.js';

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
    onChange: () => markDirty(),
    onSelect: () => refreshInspector(),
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

  function markDirty() {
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
  }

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

  $('btn-share').addEventListener('click', async () => {
    try {
      const blob = await projectToPdf(proj.pages, imageFor, 2, { title: proj.name });
      const ok = await shareBlob(blob, `${safeName()}.pdf`, proj.name).catch(() => false);
      if (!ok) { download(blob, `${safeName()}.pdf`); toast('المشاركة غير متاحة هنا — تم تنزيل الملف'); }
    } catch (err) { console.error(err); toast('تعذّرت المشاركة'); }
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

  async function setProject(next) {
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
  }

  // ---------------- source: PDF & images ----------------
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
      await pdfdoc.openPdf(file);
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
    const src = await fileToDataUrl(file);
    const img = new Image();
    img.onload = () => {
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
    };
    img.src = src;
  });

  async function renderSource() {
    if (!pdfdoc.doc.pdf) return;
    $('pdf-pageinfo').textContent = `صفحة ${toArabicDigits(pdfdoc.doc.page)} من ${toArabicDigits(pdfdoc.doc.numPages)}`;
    await pdfdoc.renderPdfPage({ canvas: $('pdf-canvas'), textLayer: $('text-layer') });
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
    if (!cropMode()) return;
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
    proj.assets[id] = { src: dataUrl, name: 'مقطع' };
    await loadAsset(id);
    renderClips();
    markDirty();
    toast('تم حفظ المقطع في المقتطفات');
  });

  $('btn-whole-page').addEventListener('click', async () => {
    const canvas = $('pdf-canvas');
    if (!sourceOpen()) return toast('افتح صفحة أولًا');
    const dataUrl = await cropSource({
      x: 0, y: 0,
      w: parseFloat(canvas.style.width) || canvas.width,
      h: parseFloat(canvas.style.height) || canvas.height,
    });
    if (!dataUrl) return toast('تعذّر نسخ الصفحة');
    const id = `clip-${uid('c').split('-')[1]}`;
    proj.assets[id] = { src: dataUrl, name: 'صفحة' };
    await loadAsset(id);
    addImageElement(id, { x: MARGIN, y: 168, w: PAGE_W - MARGIN * 2, h: 1200 });
    markDirty();
    toast('أُضيفت الصفحة كصورة في المحرّر');
  });

  $('btn-page-text').addEventListener('click', async () => {
    if (!pdfdoc.doc.pdf) return toast('افتح كتابًا أولًا');
    const text = await pdfdoc.extractPageText();
    $('page-text-panel').hidden = false;
    $('page-text-area').value = text || '';
    if (!text) toast('هذه الصفحة بلا نص قابل للاستخراج (صورة)');
  });

  $('btn-use-text').addEventListener('click', () => {
    const text = $('page-text-area').value.trim();
    if (!text) return toast('لا يوجد نص');
    const node = ADD.quote();
    node.text = text;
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
      const addBtn = document.createElement('button');
      addBtn.textContent = 'أضف للصفحة';
      addBtn.addEventListener('click', () => addImageElement(id));
      const quoteBtn = document.createElement('button');
      quoteBtn.textContent = 'اقتباس + صورة الأصل';
      quoteBtn.addEventListener('click', () => addQuoteWithSource(id));
      const delBtn = document.createElement('button');
      delBtn.textContent = 'حذف';
      delBtn.addEventListener('click', () => {
        delete proj.assets[id];
        imgCache.delete(id);
        renderClips();
        markDirty();
      });
      bar.append(addBtn, quoteBtn, delBtn);
      card.append(img, bar);
      wrap.appendChild(card);
    });
  }


  // ---------------- بطاقة الكتاب + فرق الصفحات + سطر المصدر ----------------
  function syncAutoSource() {
    for (const p of proj.pages) {
      for (const e of p.elements) {
        if (e.sourceAuto) e.text = sourceLine(proj, p.sourcePdfPage ?? 0);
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
    quote.origin = { assetId, text: '', pdfPage: p.sourcePdfPage ?? 0 };
    p.elements.push(img, quote);
    editor.select(quote.id);
    renderAll();
    refreshInspector();
    markDirty();
    toast('أُضيف الاقتباس مع صورة الأصل');
  }

  // ---------------- نسخة احتياطية لكل المشاريع ----------------
  $('btn-backup-export')?.addEventListener('click', async () => {
    const projects = await allProjects();
    const others = projects.filter((p) => p.id !== proj.id);
    const payload = { app: 'tawtheeq', version: 2, exportedAt: new Date().toISOString(), current: proj, projects: others };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    download(blob, `tawtheeq-backup-${new Date().toISOString().slice(0, 10)}.json`);
    toast(`تم تصدير نسخة احتياطية (${toArabicDigits(others.length + 1)} مشروع)`);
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
      const { saved, first } = await importProjects(payload);
      if (!saved) return toast('الملف لا يحتوي مشاريع');
      toast(`تم استيراد ${toArabicDigits(saved)} مشروع`);
      if (first) await setProject(first);
    } catch (err) {
      console.error(err);
      toast('تعذّر قراءة ملف النسخة الاحتياطية');
    }
  });

  // ---------------- scanner ----------------
  const scanner = createScanner();
  scanner.attachPointers($('scan-crop'));

  $('btn-cam-start').addEventListener('click', async () => {
    try {
      await scanner.startCamera($('scan-video'));
      $('btn-cam-shot').disabled = false;
      $('scan-video').style.display = 'block';
      $('scancanvaswrap').hidden = true;
      toast('الكاميرا تعمل');
    } catch (err) {
      console.error(err);
      toast('تعذّر تشغيل الكاميرا — استخدم «اختيار صورة»');
    }
  });

  $('btn-cam-shot').addEventListener('click', () => {
    const canvas = scanner.capture($('scan-video'));
    scanner.loadFromSource(canvas);
    showScanCanvas();
  });

  $('input-scan-image').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await scanner.loadFile(file, $('scan-crop'));
    showScanCanvas();
  });

  function showScanCanvas() {
    $('scancanvaswrap').hidden = false;
    $('scan-video').style.display = 'none';
    scanner.stopCamera($('scan-video'));
    $('btn-cam-shot').disabled = true;
    $('btn-scan-apply').disabled = false;
    scanMode = 'crop';
    scanBase = null;
    scanner.draw($('scan-crop'));
  }

  $('btn-scan-apply').addEventListener('click', () => {
    const out = scanner.perspective();
    if (!out) return toast('حدّد الأركان الأربعة أولًا');
    scanBase = out;
    scanMode = 'result';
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

  // ---------------- shortcuts ----------------
  document.addEventListener('keydown', (e) => {
    // الاختصارات تعمل فقط والتركيز على الصفحة، لا على زر أو حقل أو نافذة
    if (e.target.closest?.('input, textarea, select, button, a, label, summary, dialog, [contenteditable]')) return;
    if (!$('panel-editor').classList.contains('is-active')) return;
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
