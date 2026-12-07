/**
 * E2E del lote r7 (B7 — Sync mejoras) en Chromium real contra el preview
 * local (`npm run preview` + `npx playwright test tests/e2e-r7.spec.ts`).
 *
 * W-M5: el banner de actualización ofrece «Actualizar ahora» y
 * «Actualizar más tarde». Posponerlo lo oculta sin recargar (el SW ya
 * instalado se activará en la próxima apertura) y la app sigue usable;
 * actualizar ahora recarga la página. Sin el evento `pwa:update` el
 * banner no aparece.
 *
 * No hay prueba de dos pestañas jefe+empleado: W-M3 (latido) y W-M5
 * (banner) no tocan la vista en vivo entre dispositivos; el latido se
 * prueba con clientes falsos en tests/lote-r7-sync-mejoras.test.js.
 */
import { test, expect } from '@playwright/test';
import type { Page, ConsoleMessage } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';

function vigilarErrores(page: Page) {
  const errores: string[] = [];
  page.on('pageerror', (err: Error) => errores.push('pageerror: ' + err.message));
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error') errores.push('console.error: ' + msg.text());
  });
  return errores;
}

async function abrirApp(page: Page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
}

function mostrarBanner(page: Page) {
  return page.evaluate(() => window.dispatchEvent(new CustomEvent('pwa:update')));
}

test('W-M5: el banner tiene «más tarde» y posponer no recarga', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);

  await expect(page.getByRole('button', { name: 'Actualizar más tarde' })).toHaveCount(0);

  await mostrarBanner(page);
  const banner = page.getByRole('group', { name: 'Nueva versión disponible' });
  await expect(banner).toBeVisible();
  await expect(page.getByRole('button', { name: 'Actualizar ahora' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Actualizar más tarde' })).toBeVisible();

  const axe = await new AxeBuilder({ page }).include('.banner.upd').analyze();
  expect(axe.violations).toEqual([]);

  await page.getByRole('button', { name: 'Actualizar más tarde' }).click();
  await expect(banner).toHaveCount(0);
  // La app sigue usable tras posponer: el header y la vista siguen ahí.
  await expect(page.locator('header.header')).toBeVisible();
  expect(errores).toEqual([]);
});

test('W-M5: «Actualizar ahora» recarga la página', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  await mostrarBanner(page);
  await expect(page.getByRole('button', { name: 'Actualizar ahora' })).toBeVisible();

  const recarga = page.waitForEvent('load', { timeout: 20000 });
  await page.getByRole('button', { name: 'Actualizar ahora' }).click();
  await recarga;
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  expect(errores).toEqual([]);
});
