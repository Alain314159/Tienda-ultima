/**
 * E2E del lote r6 (B6 — Sync problemas) en Chromium real contra el preview
 * local (`npm run preview` + `npx playwright test tests/e2e-r6.spec.ts`).
 *
 * - W-P4: sin el vendor de gráficos, Resúmenes (Ver gráficos) muestra el aviso «la
 *   primera vez necesita internet» (errorComponent de defineAsyncComponent);
 *   sin el vendor de búsqueda, la búsqueda global avisa lo mismo. Los
 *   vendors se bloquean con `context.route` (no `page.route`: las
 *   peticiones que sirve el service worker solo se interceptan a nivel de
 *   contexto) y ANTES de entrar, para que la instalación del SW tampoco
 *   los cachee (ambos van precacheados: ver vite.config.ts).
 * - W-P5: «Actualizar ahora» recarga la página (en `controllerchange` o
 *   por el tope de 3 s) y la app vuelve a aparecer.
 * - W-P6: el manifiesto lleva theme_color #15803d, icono maskable y las
 *   capturas reales; con un `beforeinstallprompt` sintético, Ajustes
 *   muestra «Instalar app».
 *
 * W-P1/W-P2 no se prueban en E2E (necesitarían descartes sembrados o la
 * pausa activada; están cubiertos en tests/lote-r6-componentes.test.js).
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

test('W-P4: sin chart-vendor Resúmenes avisa que los gráficos necesitan internet', async ({ page }) => {
  const errores = vigilarErrores(page);
  // El vendor va precacheado (W-P4): para forzar el fallo se bloquea
  // ANTES de entrar, así la instalación del SW tampoco lo cachea y el
  // `import()` del gráfico falla con el aviso en vez de con la caché.
  await page.context().route('**/chart-vendor-*.js', (route) => route.abort());
  await abrirApp(page);
  // Gráficos bajo demanda (2026-12-22): ya no están en Inicio; viven
  // en Resúmenes tras «Ver gráficos», que es lo que monta los dos
  // gráficos e intenta cargar el vendor bloqueado.
  await page.locator('nav.nav button', { hasText: 'Más' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Resúmenes', exact: true }).click();
  await page.getByRole('button', { name: 'Ver gráficos' }).click();
  await page.getByRole('heading', { name: /Ventas vs Ganancia/ }).scrollIntoViewIfNeeded();
  await page.getByRole('heading', { name: /Top productos/ }).scrollIntoViewIfNeeded();
  // Los dos gráficos (ventas y productos) avisan.
  await expect(page.getByText('Los gráficos necesitan internet la primera vez')).toHaveCount(2, { timeout: 20000 });

  const axe = await new AxeBuilder({ page }).include('.chart-aviso').analyze();
  expect(axe.violations).toEqual([]);
  // El recurso bloqueado deja su propio error de consola esperado.
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('W-P4: sin search-vendor la búsqueda global avisa y sigue por subcadena', async ({ page }) => {
  const errores = vigilarErrores(page);
  await page.context().route('**/search-vendor-*.js', (route) => route.abort());
  await abrirApp(page);
  await page.locator('header button[aria-label="Buscar"]').click();
  await expect(page.getByText(/La búsqueda rápida necesita internet la primera vez/)).toBeVisible({ timeout: 15000 });
  // La búsqueda sigue usable por subcadena: el campo está ahí.
  await expect(page.getByPlaceholder('Producto, cliente, venta o gasto...')).toBeVisible();
  // El recurso bloqueado deja su propio error de consola esperado.
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('W-P6: el manifiesto tiene theme_color, maskable y capturas reales', async ({ page }) => {
  await abrirApp(page);
  const manifest = await page.evaluate(async () => {
    const res = await fetch('manifest.webmanifest');
    return res.json();
  });
  expect(manifest.theme_color).toBe('#15803d');
  const maskable = (manifest.icons as Array<{ purpose?: string; sizes?: string }>).find((i) =>
    (i.purpose ?? '').includes('maskable')
  );
  expect(maskable).toBeTruthy();
  expect(maskable?.sizes).toBe('512x512');
  expect(manifest.screenshots.length).toBe(2);
  for (const shot of manifest.screenshots as Array<{ src: string; sizes: string }>) {
    expect(shot.sizes).toBe('540x720');
    const status = await page.evaluate(async (src: string) => (await fetch(src)).status, shot.src);
    expect(status).toBe(200);
  }
  // La meta theme-color de la página coincide con el manifiesto.
  const meta = await page.locator('meta[name="theme-color"]').getAttribute('content');
  expect(meta).toBe('#15803d');
});

test('W-P5: «Actualizar ahora» recarga la página y la app vuelve', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('pwa:update')));
  const banner = page.getByRole('group', { name: 'Nueva versión disponible' });
  await expect(banner).toBeVisible();
  await Promise.all([
    page.waitForEvent('load', { timeout: 15000 }),
    page.getByRole('button', { name: 'Actualizar ahora' }).click(),
  ]);
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  expect(errores).toEqual([]);
});

test('W-P6: con beforeinstallprompt, Ajustes muestra «Instalar app»', async ({ page }) => {
  await abrirApp(page);
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt');
    (e as unknown as { prompt: () => Promise<void> }).prompt = async () => undefined;
    (e as unknown as { userChoice: Promise<{ outcome: string; platform: string }> }).userChoice = Promise.resolve({
      outcome: 'accepted',
      platform: 'web',
    });
    window.dispatchEvent(e);
  });
  await page.locator('nav button', { hasText: 'Más' }).click();
  await page.locator('.sheet button', { hasText: 'Ajustes' }).click();
  // Ajustes (2026-12-22): «Instalar app» vive en Mantenimiento (antes
  // «Acerca de Tienda Pro», que ya no es sección del menú).
  await page.locator('.modal-box button[data-menu="mantenimiento"]').click();
  await expect(page.getByText('Instalar app')).toBeVisible({ timeout: 10000 });
});
