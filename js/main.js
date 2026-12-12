import { createProject, loadStoredProject } from './state.js';
import { ensureFonts } from './fonts.js';
import { initApp } from './panels.js';
import { initSimple, setMode } from './simple.js';

let appReady = null;
// الوضع المبسّط يشتغل فورًا، من غير ما يستنى تحميل المحرّر
const simple = initSimple({
  onAdvanced: () => appReady && appReady.then((app) => requestAnimationFrame(() => { app.refit(); app.render(); })),
});
globalThis.__tawtheeqSimple = simple;

async function boot() {
  try {
    await ensureFonts();
  } catch (err) {
    console.warn('fonts', err);
  }

  const stored = await loadStoredProject();
  const project = stored && Array.isArray(stored.pages) && stored.pages.length ? stored : createProject();
  const app = initApp(project);
  globalThis.__tawtheeq = app;
  await app.loadAssets();
  requestAnimationFrame(() => {
    app.refit();
    app.render();
  });

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
      document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('is-active', p.id === `panel-${tab.dataset.tab}`));
      if (tab.dataset.tab === 'editor') requestAnimationFrame(() => app.refit());
    });
  });

  let resizeTimer = null;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => app.refit(), 120);
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('sw', err));
  }

  const aboutBtn = document.getElementById('btn-about');
  const aboutDlg = document.getElementById('about-dialog');
  if (aboutBtn && aboutDlg && typeof aboutDlg.showModal === 'function') {
    aboutBtn.addEventListener('click', () => aboutDlg.showModal());
  } else if (aboutBtn) {
    aboutBtn.hidden = true;
  }

  const simpleBtn = document.getElementById('btn-simple-mode');
  if (simpleBtn) simpleBtn.addEventListener('click', () => setMode('simple'));

  document.body.dataset.ready = '1';
}

appReady = boot().then(() => globalThis.__tawtheeq);
appReady.catch((err) => {
  console.error(err);
  document.body.dataset.ready = 'error';
});
