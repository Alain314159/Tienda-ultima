/**
 * E2E del lote r2 (B2 — Robustez errores A) en Chromium real contra el
 * preview local (`npm run preview` + `npx playwright test`).
 *
 * H-E4: una venta sin `items` en IndexedDB (fila vieja/corrupta) no tumba
 * la app — Ventas renderiza el historial con su total, el aviso de
 * cuarentena es visible y el cuadre se genera con sus ingresos intactos.
 * Además: web-vitals reales (LCP/CLS/INP) en la vista de Ventas y escaneo
 * axe del aviso de cuarentena.
 *
 * La siembra se hace con IndexedDB cruda (sin pasar por la app), como
 * llegaría una fila vieja: la app la lee al recargar con cargarVentas.
 */
import { test, expect } from '@playwright/test';
import type { Page, ConsoleMessage } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';
// web-vitals v6 no expone ./dist/* en su `exports`, pero el iife existe en
// el disco: se lee por ruta absoluta desde este spec (tests/e2e/).
const WEB_VITALS_IIFE = readFileSync(
  new URL('../../node_modules/web-vitals/dist/web-vitals.iife.js', import.meta.url).pathname,
  'utf8'
);

declare global {
  interface Window {
    __r2vitals?: { lcp?: number; cls?: number; inp?: number };
  }
}

/** Errores de página y console.error recogidos durante el test. */
function vigilarErrores(page: Page) {
  const errores: string[] = [];
  page.on('pageerror', (err: Error) => errores.push('pageerror: ' + err.message));
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error') errores.push('console.error: ' + msg.text());
  });
  return errores;
}

/** Siembra una venta SIN items + una buena, con IndexedDB cruda. */
async function sembrarVentas(page: Page) {
  await page.evaluate(() => {
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('ventas', 'readwrite');
        const store = tx.objectStore('ventas');
        store.put({ id: 'v-mala-e2e', fecha: new Date().toISOString(), total: 500, ganancia: 100 });
        store.put({
          id: 'v-buena-e2e',
          fecha: new Date().toISOString(),
          items: [
            {
              productoId: 'p1',
              nombre: 'Prod E2E',
              cantidad: 1,
              unidad: '',
              precio: 90,
              costo: 60,
              ganancia: 30,
              lotesUsados: [],
            },
          ],
          total: 90,
          ganancia: 30,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
}

/** Registra web-vitals (LCP/CLS/INP) en window.__r2vitals desde el arranque. */
async function medirWebVitals(page: Page) {
  await page.addInitScript(
    WEB_VITALS_IIFE +
      `
      window.__r2vitals = {};
      webVitals.onLCP((m) => { window.__r2vitals.lcp = m.value; });
      webVitals.onCLS((m) => { window.__r2vitals.cls = m.value; });
      webVitals.onINP((m) => { window.__r2vitals.inp = m.value; });
    `
  );
}

test.describe('lote r2 — H-E4 en el navegador', () => {
  test('venta sin items: historial renderiza y aviso de cuarentena visible', async ({ page }) => {
    const errores = vigilarErrores(page);
    await medirWebVitals(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarVentas(page);
    await page.reload({ waitUntil: 'domcontentloaded' });

    await page.locator('nav button:has-text("Ventas")').first().click();
    await expect(page.getByRole('heading', { name: 'Ventas', exact: true })).toBeVisible();

    // El aviso de cuarentena (role=alert) con el conteo. Se acota por
    // texto: la live region assertiva #anuncios-errores (A-M4, r13)
    // también es role=alert y sin acotar el localizador es ambiguo
    // (violación de strict mode).
    const aviso = page.getByRole('alert').filter({ hasText: 'sin detalle de productos' });
    await expect(aviso).toBeVisible();
    await expect(aviso).toContainText('sin detalle de productos');
    await expect(aviso).toContainText('1 venta');

    // El historial muestra la venta mala por su total, sin romperse.
    await expect(page.getByText('$500.00').first()).toBeVisible();
    await expect(page.getByText('$90.00').first()).toBeVisible();

    // Sin errores de página ni console.error (la venta mala no lanza).
    expect(errores).toEqual([]);

    // Web Vitals reales de la vista de Ventas (se registran en el log).
    const vitals = await page.evaluate(() => window.__r2vitals || {});
    console.log('[web-vitals r2] Ventas: ' + JSON.stringify(vitals));
    if (vitals.lcp !== undefined) expect(vitals.lcp).toBeLessThan(5000);
    if (vitals.cls !== undefined) expect(vitals.cls).toBeLessThan(0.1);
    if (vitals.inp !== undefined) expect(vitals.inp).toBeLessThan(500);
  });

  test('venta sin items: el cuadre se genera con los ingresos intactos', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarVentas(page);
    await page.reload({ waitUntil: 'domcontentloaded' });

    // El router es hash history (createWebHashHistory): la ruta va tras
    // '#/'. Un goto a '.../resumenes' carga la app pero deja la ruta en
    // Inicio; con '#/resumenes' el router sí navega a Resúmenes.
    await page.goto(BASE_URL + '#/resumenes', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Hoy', exact: true }).click();
    // Sin botón «Actualizar cuadre» (FIX-C): el cuadre se regenera solo
    // al cambiar el período; la aserción de abajo ya espera el resultado.
    // Ingresos = 500 (mala, sin items) + 90 (buena).
    await expect(page.getByText('$590.00').first()).toBeVisible();

    expect(errores).toEqual([]);
  });

  test('accesibilidad: el aviso de cuarentena no tiene violaciones axe', async ({ page }) => {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarVentas(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('nav button:has-text("Ventas")').first().click();
    await expect(page.getByRole('alert').filter({ hasText: 'sin detalle de productos' })).toBeVisible();

    // Escaneo estricto acotado al aviso (pieza del lote r2). Se acota
    // por .card: #anuncios-errores (A-M4) también es role=alert.
    // Con poll: al recargar, el tema transiciona y axe puede medir el
    // color a mitad de camino (#be6d30, 3,81:1) aunque ambos temas
    // pasan AA (#b45309 5,02:1 claro, #fbbf24 8,76:1 oscuro). Si el
    // contraste real fallara, el poll agota y el test sigue rojo.
    await expect
      .poll(async () => (await new AxeBuilder({ page }).include('.card[role="alert"]').analyze()).violations.length, {
        timeout: 10000,
      })
      .toBe(0);

    // Escaneo de toda la vista: SOLO SE REGISTRA, no se exige cero
    // (la vista arrastra deuda previa de otros lotes: las filas de venta
    // —con y sin items— violan `label-content-name-mismatch` (serious)
    // por su aria-label "Ver detalle de la venta del ..." en
    // VentasView.vue:235,329; eso es ámbito de los lotes de
    // accesibilidad B11–B13, no del r2, y no lo causa la venta mala).
    const todo = await new AxeBuilder({ page }).analyze();
    if (todo.violations.length > 0) {
      console.log(
        '[axe r2] Ventas, violaciones (deuda previa, no del lote r2): ' +
          todo.violations.map((v) => v.id + '(' + v.impact + ')').join(', ')
      );
    }
  });
});
