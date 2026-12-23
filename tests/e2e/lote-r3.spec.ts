/**
 * E2E del lote r3 (B3 — Robustez errores B) en Chromium real contra el
 * preview local (`npm run build` + `npx vite preview --port 4173`).
 *
 * H-E2: con IndexedDB degradada (la lectura de `ventas` rota por
 * `getAll` y por cursor, inyectado con `addInitScript` como llegaría
 * una BD corrupta) la app muestra el
 * banner persistente no descartable con «Reintentar» en vez de un
 * dashboard en ceros sin aviso; arqueo y cobro quedan bloqueados; al
 * reintentar con la BD sana, el banner desaparece y los datos aparecen.
 * H-E1: con nombre configurado y las tres tablas vacías, el banner de
 * pérdida de datos se dispara; con datos, no se dispara.
 * Además: web-vitals reales (LCP/CLS/INP) y escaneo axe del banner.
 *
 * La siembra se hace con IndexedDB cruda (sin pasar por la app), como
 * en el spec del lote r2. El fallo se inyecta parcheando
 * `IDBObjectStore.prototype.getAll` y `openCursor` antes de que cargue
 * la app: Dexie convierte el lanzamiento síncrono en un rechazo de la
 * promesa, así que la carga lo ve como un fallo de lectura real. Hay
 * que romper las DOS vías porque desde la oleada 4 el arranque no
 * materializa `ventas` con `getAll` (`toArray`): calcula agregados en
 * streaming con cursor (`each()`), y solo las vistas (y el idle de
 * recomendaciones) leen la tabla entera con `getAll`. Romper solo
 * `getAll` ya no toca el arranque y el banner H-E2 no sale; romper
 * solo el cursor dejaría la tabla legible para las vistas. El flag
 * `window.__r3falloVentas` permite «reparar» la BD antes de Reintentar.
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
    __r3vitals?: { lcp?: number; cls?: number; inp?: number };
    __r3falloVentas?: boolean;
  }
}

/**
 * Errores de página y console.error recogidos durante el test.
 * Se filtran dos ruidos conocidos, ambos preexistentes/consecuencia
 * directa del flujo de BD degradada (no errores del lote):
 * - El aviso de `navigator.vibrate` de Chromium: cualquier toast antes
 *   del primer gesto del usuario lo registra (el aviso de fallo del
 *   autosave al arrancar, preexistente, lo dispara en este flujo).
 * - El fallo inyectado (`IDB simulada`) resurgiendo como rechazo no
 *   manejado / «Vue Error:»: las vistas aseguran sus tablas al montar
 *   con `void` o en `onMounted` sin catch (diseño previo: `asegurar`
 *   nunca rechazaba). Con la carga rota, ese rechazo se registra en
 *   consola; la superficie visible para el usuario es el banner, y la
 *   app no se rompe. Un lote posterior puede envolver esos `asegurar`
 *   de vista en best-effort con log.
 */
function vigilarErrores(page: Page) {
  const errores: string[] = [];
  page.on('pageerror', (err: Error) => {
    if (!err.message.includes('IDB simulada')) errores.push('pageerror: ' + err.message);
  });
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error') return;
    if (msg.text().includes('navigator.vibrate')) return;
    if (msg.text().includes('Vue Error:')) return;
    errores.push('console.error: ' + msg.text());
  });
  return errores;
}

/**
 * Inyecta el fallo de lectura de `ventas` antes de que cargue la app.
 * Rompe `getAll` (lectura entera de las vistas) y `openCursor`
 * (agregados de arranque en streaming, oleada 4): la tabla queda
 * ilegible por cualquier vía, como una BD corrupta real.
 */
async function inyectarFalloVentas(page: Page) {
  await page.addInitScript(() => {
    window.__r3falloVentas = true;
    const origGetAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args: Parameters<typeof origGetAll>): ReturnType<typeof origGetAll> {
      if (window.__r3falloVentas && this.name === 'ventas') {
        throw new Error('IDB simulada: getAll de ventas roto');
      }
      return origGetAll.apply(this, args);
    };
    const origOpenCursor = IDBObjectStore.prototype.openCursor;
    IDBObjectStore.prototype.openCursor = function (
      ...args: Parameters<typeof origOpenCursor>
    ): ReturnType<typeof origOpenCursor> {
      if (window.__r3falloVentas && this.name === 'ventas') {
        throw new Error('IDB simulada: openCursor de ventas roto');
      }
      return origOpenCursor.apply(this, args);
    };
  });
}

/** «Repara» la BD: la próxima lectura de ventas vuelve a funcionar. */
async function repararVentas(page: Page) {
  await page.evaluate(() => {
    window.__r3falloVentas = false;
  });
}

/** Siembra tienda con datos (config con nombre + producto + lote + venta). */
async function sembrarTienda(page: Page) {
  await page.evaluate(() => {
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['config', 'productos', 'lotes', 'ventas'], 'readwrite');
        tx.objectStore('config').put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
        tx.objectStore('productos').put({
          id: 'p_1',
          nombre: 'Arroz',
          precio: 100,
          stockMinimo: 1,
          archivado: false,
        });
        tx.objectStore('lotes').put({
          id: 'l_1',
          productoId: 'p_1',
          cantidadInicial: 10,
          cantidadVendida: 0,
          costo: 50,
          fecha: new Date().toISOString(),
        });
        tx.objectStore('ventas').put({
          id: 'v_1',
          fecha: new Date().toISOString(),
          items: [],
          total: 200,
          ganancia: 100,
          anulada: false,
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

/** Siembra solo la config con nombre (tablas de datos vacías). */
async function sembrarConfigNombre(page: Page) {
  await page.evaluate(() => {
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('config', 'readwrite');
        tx.objectStore('config').put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
}

/** Siembra un producto con stock (para el negativo de H-E1). */
async function sembrarProducto(page: Page) {
  await page.evaluate(() => {
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['productos', 'lotes'], 'readwrite');
        tx.objectStore('productos').put({
          id: 'p_1',
          nombre: 'Arroz',
          precio: 100,
          stockMinimo: 1,
          archivado: false,
        });
        tx.objectStore('lotes').put({
          id: 'l_1',
          productoId: 'p_1',
          cantidadInicial: 10,
          cantidadVendida: 0,
          costo: 50,
          fecha: new Date().toISOString(),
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

/** Registra web-vitals (LCP/CLS/INP) en window.__r3vitals desde el arranque. */
async function medirWebVitals(page: Page) {
  await page.addInitScript(
    WEB_VITALS_IIFE +
      `
      window.__r3vitals = {};
      webVitals.onLCP((m) => { window.__r3vitals.lcp = m.value; });
      webVitals.onCLS((m) => { window.__r3vitals.cls = m.value; });
      webVitals.onINP((m) => { window.__r3vitals.inp = m.value; });
    `
  );
}

const BANNER_CARGA = 'No se pudieron cargar los datos';
const BANNER_PERDIDA = 'Tus datos parecen haberse perdido';

test.describe('lote r3 — H-E2 en el navegador', () => {
  test('fallo de carga: banner persistente con Reintentar; el reintento con BD sana lo quita', async ({ page }) => {
    const errores = vigilarErrores(page);
    await medirWebVitals(page);
    await inyectarFalloVentas(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarTienda(page);
    await page.reload({ waitUntil: 'domcontentloaded' });

    // El banner de error de carga, persistente y con la tabla fallida.
    // (role=alert no expone nombre accesible: se localiza por texto.)
    const banner = page.locator('div[role="alert"]', { hasText: BANNER_CARGA });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('ventas');
    await expect(page.getByRole('button', { name: 'Reintentar', exact: true })).toBeVisible();
    // El dashboard muestra ceros, PERO con el banner que lo explica.
    await expect(page.getByText('VENTAS').first()).toBeVisible();
    // El banner de pérdida de datos NO sale: no se puede distinguir
    // «BD vacía» de «carga fallida» y ese caso lo cubre este banner.
    await expect(page.getByText(BANNER_PERDIDA)).toHaveCount(0);

    // Reintentar con la BD aún rota: el banner sigue (no es descartable).
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
    await page.waitForTimeout(1000);
    await expect(banner).toBeVisible();

    // Reparar la BD y reintentar: el banner desaparece y los datos aparecen.
    await repararVentas(page);
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
    await expect(banner).toBeHidden({ timeout: 8000 });
    await expect(page.getByText('$200.00').first()).toBeVisible();

    expect(errores).toEqual([]);

    const vitals = await page.evaluate(() => window.__r3vitals || {});
    console.log('[web-vitals r3] H-E2: ' + JSON.stringify(vitals));
    if (vitals.lcp !== undefined) expect(vitals.lcp).toBeLessThan(5000);
    if (vitals.cls !== undefined) expect(vitals.cls).toBeLessThan(0.1);
    if (vitals.inp !== undefined) expect(vitals.inp).toBeLessThan(500);
  });

  test('fallo de carga: arqueo y cobro bloqueados hasta que la carga tenga éxito', async ({ page }) => {
    const errores = vigilarErrores(page);
    await inyectarFalloVentas(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarTienda(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(BANNER_CARGA)).toBeVisible();

    // Arqueo: abrir el formulario y comprobar que el botón de confirmar
    // está deshabilitado con su aviso (Caja vive en #/caja; el formulario
    // está tras el botón que lo abre, y el botón de confirmar vive en
    // #ref-arqueo).
    await page.goto(BASE_URL + '#/caja', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Registrar arqueo' }).first().click();
    const btnArqueo = page.locator('#ref-arqueo').getByRole('button', { name: 'Registrar arqueo' });
    await expect(btnArqueo).toBeVisible();
    await expect(btnArqueo).toBeDisabled();
    await expect(page.getByText('La carga de datos falló: reintenta desde el aviso de arriba')).toBeVisible();

    // Cobro: con un producto en el carrito, «Cobrar venta» deshabilitado.
    // La lista de productos aparece al enfocar el buscador.
    await page.goto(BASE_URL + '#/ventas', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Ventas', exact: true })).toBeVisible();
    await page.locator('#busq-venta').click();
    await page.getByRole('button', { name: 'Agregar Arroz al carrito' }).click();
    const btnCobrar = page.getByRole('button', { name: 'Cobrar venta' });
    await expect(btnCobrar).toBeVisible();
    await expect(btnCobrar).toBeDisabled();

    // Tras reparar y reintentar, ambos se desbloquean.
    await repararVentas(page);
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
    await expect(page.getByText(BANNER_CARGA)).toBeHidden({ timeout: 8000 });
    await expect(btnCobrar).toBeEnabled();
    await page.goto(BASE_URL + '#/caja', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Registrar arqueo' }).first().click();
    await expect(page.locator('#ref-arqueo').getByRole('button', { name: 'Registrar arqueo' })).toBeEnabled();

    expect(errores).toEqual([]);
  });

  test('accesibilidad: el banner de error de carga no tiene violaciones axe', async ({ page }) => {
    await inyectarFalloVentas(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarTienda(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(BANNER_CARGA)).toBeVisible();

    // Escaneo estricto acotado al banner (pieza del lote r3).
    const banner = await new AxeBuilder({ page }).include('[role="alert"]').analyze();
    expect(banner.violations).toEqual([]);
  });
});

test.describe('lote r3 — H-E1 en el navegador', () => {
  test('evidencia de que hubo datos y tablas vacías: banner de pérdida; con datos, no sale', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarConfigNombre(page);
    // Oleada 1 (extra 6): el nombre ya no es evidencia; el banner solo
    // sale con el marcador «hubo datos» que deja un arranque con datos.
    await page.evaluate(() => localStorage.setItem('tiendaProHuboDatos', JSON.stringify({ huboDatos: true })));
    await page.reload({ waitUntil: 'domcontentloaded' });

    await expect(page.getByText(BANNER_PERDIDA)).toBeVisible();
    // El «Descartar» del banner (el Dashboard tiene otro «Descartar»
    // para sus anomalías: se acota al banner de pérdida de datos).
    const bannerPerdida = page.locator('.multi-tab-warn', { hasText: BANNER_PERDIDA });
    await expect(bannerPerdida.getByRole('button', { name: 'Descartar' })).toBeVisible();
    await expect(page.getByText(BANNER_CARGA)).toHaveCount(0);

    // Con datos, el detector no se dispara.
    await sembrarProducto(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(page.getByText(BANNER_PERDIDA)).toHaveCount(0);

    expect(errores).toEqual([]);
  });
});
