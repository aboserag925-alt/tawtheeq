import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:8123',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    // الاختبارات القديمة تختبر الأدوات المتقدمة؛ اختبارات الوضع المبسّط تبدأ بتخزين فارغ (زائر جديد)
    storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:8123', localStorage: [{ name: 'tawtheeq:mode', value: 'advanced' }] }] },
  },
  webServer: {
    command: 'python3 -m http.server 8123 --directory dist',
    url: 'http://127.0.0.1:8123/index.html',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
