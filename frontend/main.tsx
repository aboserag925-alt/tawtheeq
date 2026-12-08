import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

type SavedProject = { id: string; name: string; pages: unknown[]; book?: { title?: string } };
type Template = { id: string; name: string; page: unknown };
type ProjectStore = { allProjects(): Promise<SavedProject[]>; allTemplates(): Promise<Template[]>; builtinTemplates(): Template[] };
async function templateAction(detail: {action: 'save'|'apply'|'new'; name?: string; page?: unknown}): Promise<boolean> {
  if (document.body.dataset.ready !== '1') return false;
  return new Promise(resolve => document.dispatchEvent(new CustomEvent('tawtheeq:template',{detail:{...detail,resolve}})));
}
type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{outcome: string}> };
const storeUrl = new URL('./js/state.js', document.baseURI).href;
async function projectStore(): Promise<ProjectStore> {
  return import(/* @vite-ignore */ storeUrl) as Promise<ProjectStore>;
}

function WorkspaceTools() {
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [install, setInstall] = useState<InstallPrompt | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const templatesDialog = useRef<HTMLDialogElement>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateName, setTemplateName] = useState('');
  const [templateMessage, setTemplateMessage] = useState('');
  async function refreshTemplates() {
    const store = await projectStore();
    setTemplates([...store.builtinTemplates(), ...await store.allTemplates()]);
  }
  async function openTemplates() {
    templatesDialog.current?.showModal();
    setTemplateMessage('');
    try { await refreshTemplates(); } catch { setTemplateMessage('تعذّر قراءة القوالب'); }
  }
  async function saveCurrentTemplate() {
    setBusy(true);
    try {
      if (!await templateAction({action:'save', name:templateName})) throw Error('save');
      await refreshTemplates();
      setTemplateName('');
      setTemplateMessage('تم حفظ القالب');
    } catch { setTemplateMessage('تعذّر حفظ القالب'); }
    finally { setBusy(false); }
  }
  async function applyTemplate(t: Template) {
    setBusy(true);
    try {
      if (!await templateAction({action:'apply', page:t.page})) throw Error('apply');
      templatesDialog.current?.close();
    } catch { setTemplateMessage('تعذّر إضافة القالب'); }
    finally { setBusy(false); }
  }
  async function newProject() {
    setBusy(true);
    try {
      if (!await templateAction({action:'new'})) throw Error('new');
      dialog.current?.close();
    } catch { setMessage('تعذّر إنشاء مشروع جديد'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    const controller = () => setReady(Boolean(navigator.serviceWorker?.controller));
    const prompt = (e: Event) => { e.preventDefault(); setInstall(e as InstallPrompt); };
    const installed = () => setInstall(null);
    controller();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    window.addEventListener('beforeinstallprompt', prompt);
    window.addEventListener('appinstalled', installed);
    navigator.serviceWorker?.addEventListener('controllerchange', controller);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      window.removeEventListener('beforeinstallprompt', prompt);
      window.removeEventListener('appinstalled', installed);
      navigator.serviceWorker?.removeEventListener('controllerchange', controller);
    };
  }, []);
  async function openLibrary() {
    setMessage('');
    setBusy(true);
    dialog.current?.showModal();
    try { setProjects(await (await projectStore()).allProjects()); }
    catch { setMessage('تعذّر قراءة المشاريع المحلية'); }
    finally { setBusy(false); }
  }
  async function openProject(project: SavedProject) {
    setBusy(true);
    setMessage('');
    try {
      const ok = await new Promise<boolean>(resolve => {
        document.dispatchEvent(new CustomEvent('tawtheeq:open-project', {detail: {project, resolve}}));
      });
      if (!ok) throw Error('open failed');
      dialog.current?.close();
    } catch { setMessage('تعذّر فتح المشروع'); }
    finally { setBusy(false); }
  }
  async function installApp() {
    if (!install) return;
    try { await install.prompt(); await install.userChoice; }
    finally { setInstall(null); }
  }
  return <div className="tw-flex tw-flex-wrap tw-items-center tw-gap-2" dir="rtl">
    <span id="offline-status" role="status" className="tw-text-xs tw-text-emerald-200">
      {ready ? (online ? 'جاهز للأوفلاين' : 'دون إنترنت') : 'تهيئة الأوفلاين'}
    </span>
    <button type="button" className="btn btn--ghost tw-min-h-11" onClick={openLibrary}>مشاريعي</button>
    <button type="button" className="btn btn--ghost tw-min-h-11" onClick={openTemplates}>القوالب</button>
    {install && <button type="button" className="btn btn--ghost tw-min-h-11" onClick={installApp}>تثبيت</button>}
    <dialog ref={dialog} aria-label="المشاريع المحلية" className="tw-w-[min(90vw,32rem)] tw-rounded-2xl tw-border tw-border-emerald-800 tw-bg-slate-900 tw-p-5 tw-text-white">
      <div className="tw-flex tw-items-center tw-justify-between tw-gap-3">
        <h2 className="tw-text-lg tw-font-bold">المشاريع المحلية</h2>
        <button type="button" className="btn btn--ghost" onClick={() => dialog.current?.close()}>إغلاق</button>
      </div>
      <p className="tw-text-sm tw-text-slate-300">تظل الملفات على هذا الجهاز فقط.</p>
      <button type="button" className="btn btn--ghost tw-min-h-11" disabled={busy} onClick={newProject}>مشروع جديد</button>
      {busy && <p role="status">جارٍ القراءة…</p>}
      {message && <p role="alert">{message}</p>}
      {!busy && !projects.length && !message && <p>لا توجد مشاريع محفوظة بعد.</p>}
      <div className="tw-grid tw-gap-2">
      {projects.map(p => <button key={p.id} type="button" disabled={busy} onClick={() => openProject(p)} className="tw-min-h-12 tw-rounded-lg tw-border tw-border-emerald-800 tw-bg-slate-800 tw-p-3 tw-text-right tw-text-white">
        <strong className="tw-block">{p.name}</strong><span className="tw-text-xs">{p.book?.title || 'بلا عنوان كتاب'} · {p.pages.length} صفحة</span>
      </button>)}
      </div>
    </dialog>
    <dialog ref={templatesDialog} aria-label="مكتبة القوالب" className="tw-w-[min(90vw,32rem)] tw-rounded-2xl tw-border tw-border-emerald-800 tw-bg-slate-900 tw-p-5 tw-text-white">
      <div className="tw-flex tw-items-center tw-justify-between tw-gap-3">
        <h2 className="tw-text-lg tw-font-bold">مكتبة القوالب</h2>
        <button type="button" className="btn btn--ghost" onClick={()=>templatesDialog.current?.close()}>إغلاق</button>
      </div>
      <p className="tw-text-sm tw-text-slate-300">اختر قالبًا لإضافة صفحة جديدة. تُحفظ هيئة العناصر دون نصوص الكتاب أو صوره.</p>
      <div className="tw-grid tw-gap-2">
        {templates.map(t=><button key={t.id} type="button" disabled={busy} onClick={()=>applyTemplate(t)} className="tw-min-h-12 tw-rounded-lg tw-border tw-border-emerald-800 tw-bg-slate-800 tw-p-3 tw-text-right tw-text-white">{t.name}</button>)}
      </div>
      <div className="tw-mt-4 tw-grid tw-gap-2">
        <label htmlFor="template-name">اسم قالب الصفحة الحالية</label>
        <input id="template-name" value={templateName} maxLength={80} onChange={e=>setTemplateName(e.target.value)} className="tw-rounded-lg tw-bg-slate-800 tw-p-3 tw-text-white"/>
        <button type="button" className="btn btn--ghost tw-min-h-11" disabled={busy||!templateName.trim()} onClick={saveCurrentTemplate}>حفظ قالب الصفحة</button>
        {templateMessage && <p role="status">{templateMessage}</p>}
      </div>
    </dialog>
  </div>;
}
const mount = document.getElementById('react-workspace-tools');
if (mount) createRoot(mount).render(<WorkspaceTools />);
