import { createProject, loadStoredProject } from './state.js';
import { initApp } from './panels.js';

async function boot() {
  try {
    await Promise.all([
      document.fonts.load('400 40px Amiri'),
      document.fonts.load('700 40px Amiri'),
      document.fonts.load('400 16px Cairo'),
      document.fonts.load('700 16px Cairo'),
    ]);
    await document.fonts.ready;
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

  document.body.dataset.ready = '1';
}

boot().catch((err) => {
  console.error(err);
  document.body.dataset.ready = 'error';
});
