import { defineConfig } from '@playwright/test';

/**
 * Config E2E del lote B13 (accesibilidad). Solo cubre el spec de este
 * lote; la suite de humo/funcional sigue en tests/*.spec.mjs con
 * playwright-core. El preview sirve el build (dist) en /Tienda-ultima/.
 * Puerto 4193: el 4173 habitual lo ocupa el preview de otro lote (r5).
 */
export default defineConfig({
  testDir: './tests',
  testMatch: '**/a11y-b13.spec.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:4193/Tienda-ultima/',
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run preview -- --port 4193 --strictPort',
    url: 'http://localhost:4193/Tienda-ultima/',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
