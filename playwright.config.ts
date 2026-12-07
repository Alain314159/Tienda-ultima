import { defineConfig } from '@playwright/test';

/**
 * Configuración Playwright del repo (lotes B2 y B8): pruebas E2E en Chromium
 * real contra el preview local (`npm run preview`, puerto 4173).
 * testDir acotado a tests/e2e para no recoger los scripts .mjs
 * (smoke/functional) que se ejecutan con `node` directamente.
 * Vitest no toca estos archivos: su `include` es `tests/**\/*.test.js`.
 * El servidor se levanta aparte con `npm run preview` y la URL se pasa
 * por BASE_URL (por defecto el preview local en 4173 con la base
 * /Tienda-ultima/).
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/',
    headless: true,
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
});
