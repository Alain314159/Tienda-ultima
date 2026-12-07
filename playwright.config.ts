/**
 * Configuración de Playwright para las pruebas E2E del repo (lote B8).
 *
 * Solo cubre `tests/e2e` con archivos `*.e2e.ts` (vitest no los toca:
 * su `include` es `tests/**\/*.test.js`). El servidor se levanta aparte
 * con `npm run preview` y la URL se pasa por BASE_URL (por defecto el
 * preview local en 4173 con la base /Tienda-ultima/).
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/',
    headless: true,
  },
  reporter: [['list']],
});
