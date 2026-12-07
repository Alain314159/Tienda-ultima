import { defineConfig } from '@playwright/test';

/**
 * Configuración Playwright del repo (lote r2): pruebas E2E en Chromium
 * real contra el preview local (`npm run preview`, puerto 4173).
 * testDir acotado a tests/e2e para no recoger los scripts .mjs
 * (smoke/functional) que se ejecutan con `node` directamente.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/',
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
});
