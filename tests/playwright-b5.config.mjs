/**
 * Configuración de @playwright/test SOLO para el lote B5.
 *
 * El repo usa playwright-core con scripts node sueltos (smoke, functional);
 * este config existe únicamente para la suite B5, para no recoger esos
 * scripts en el corredor. testDir apunta a tests/e2e-b5.
 *
 * Uso (con el preview y el dev server levantados en el worktree):
 *   BASE_URL=http://localhost:4173/Tienda-ultima/ DEV_URL=http://localhost:5173/ \
 *     npx playwright test --config tests/playwright-b5.config.mjs
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-b5',
  timeout: 120000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/',
    viewport: { width: 390, height: 844 },
  },
});
