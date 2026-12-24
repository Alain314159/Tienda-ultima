/**
 * Lote B5 — Dos pestañas en Chromium real (jefe y empleado), con
 * @playwright/test.
 *
 * Un contexto por identidad (contexto jefe + contexto empleado, cada
 * página una pestaña): los contextos no comparten IndexedDB, como dos
 * teléfonos. Comprueba en la app construida (preview) y, para el motor,
 * en el servidor de desarrollo (los módulos fuente se importan en la
 * página y corren sobre IndexedDB real):
 *
 * - W-E1: un cierre remoto sembrado en IndexedDB avanza `periodoInicio`
 *   al recargar; y cerrar el período con un cierre que solapa es
 *   rechazado con el mensaje visible en la UI.
 * - W-E2/W-E3: el motor real en el navegador detecta el consumo de lote
 *   sin cubrir y avisa por las filas remotas inválidas.
 * - W-E4: `#/auditoria` (atajo de manifiesto «Arqueo de Caja») aterriza
 *   en Caja con el arqueo visible.
 * - Offline (msw 2.x): con la nube caída, la app sigue funcionando
 *   offline y se recupera cuando vuelve.
 * - Accesibilidad (axe-core) y Web Vitals de la vista tocada por el lote.
 *
 * Uso (con el preview y el dev server levantados en el worktree):
 *   BASE_URL=http://localhost:4173/Tienda-ultima/ DEV_URL=http://localhost:5173/ \
 *     npx playwright test --config tests/playwright-b5.config.mjs
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';
const DEV_URL = process.env.DEV_URL || 'http://localhost:5173/';

/** Cierre con todos los campos que escribe cerrarPeriodo. */
const cierreEn = (id, inicio, fin) => ({
  id,
  periodo: `Período ${inicio} al ${fin}`,
  periodoInicio: inicio,
  periodoFin: fin,
  fecha: fin,
  ventas: 100,
  numVentas: 1,
  compras: 0,
  cogs: 60,
  gananciaBruta: 40,
  gastos: 0,
  mermas: 0,
  sobrantes: 0,
  ajustesArqueo: 0,
  ganancia: 40,
  porCobrar: 0,
  fiadosPendientes: 0,
  valorInventario: 0,
  cajaFinal: 0,
});

/** Lee periodoInicio de la config guardada en IndexedDB. */
const leerPeriodoInicio = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('TiendaProDB');
        req.onsuccess = () => {
          const tx = req.result.transaction(['config'], 'readonly');
          const get = tx.objectStore('config').get('cfg');
          get.onsuccess = () => resolve(get.result?.value?.periodoInicio ?? null);
          get.onerror = () => reject(get.error);
        };
        req.onerror = () => reject(req.error);
      })
  );

/** Siembra periodoInicio y (opcional) un cierre en IndexedDB. */
const sembrar = (page, periodoInicio, cierre) =>
  page.evaluate(
    ({ periodoInicio: inicio, cierre: cierreSembrado }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('TiendaProDB');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['config', 'cierres'], 'readwrite');
          tx.objectStore('config').put({ key: 'cfg', value: { periodoInicio: inicio } });
          if (cierreSembrado) tx.objectStore('cierres').put(cierreSembrado);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    { periodoInicio, cierre }
  );

/** Recoge pageerror/console.error de una página en un array. */
function vigilarErrores(page, nombre, errores) {
  page.on('pageerror', (err) => errores.push(`pageerror (${nombre}): ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errores.push(`console.error (${nombre}): ${msg.text()}`);
  });
}

test.describe('B5 dos pestañas (jefe y empleado)', () => {
  test('W-E4: el atajo de auditoría aterriza en Caja con el arqueo', async ({ browser }) => {
    const errores = [];
    const ctxJefe = await browser.newContext();
    const ctxEmpleado = await browser.newContext();
    const jefe = await ctxJefe.newPage();
    const empleado = await ctxEmpleado.newPage();
    vigilarErrores(jefe, 'jefe', errores);
    vigilarErrores(empleado, 'empleado', errores);
    try {
      await jefe.goto(BASE_URL);
      await empleado.goto(BASE_URL);
      await expect(jefe.locator('body')).toContainText('Tienda', { timeout: 15000 });
      await expect(empleado.locator('body')).toContainText('Tienda', { timeout: 15000 });

      await empleado.goto(BASE_URL + '#/auditoria');
      await expect(empleado).toHaveURL(/#\/caja/);
      await expect(empleado.locator('text=Merma · Gasto · Arqueo').first()).toBeVisible();
      // El formulario de arqueo se abre con su botón (v-show).
      await empleado.locator('button:has-text("Registrar arqueo")').first().click();
      await expect(empleado.locator('#ref-arqueo').getByRole('heading', { name: 'Arqueo', exact: true })).toBeVisible();

      // Accesibilidad de la vista tocada por el lote (axe-core).
      const axe = await new AxeBuilder({ page: empleado }).analyze();
      const criticos = axe.violations.filter((v) => v.impact === 'critical');
      if (axe.violations.length) {
        console.log(
          `[axe-b5] Caja: ${axe.violations.length} violaciones (${criticos.length} críticas): ` +
            axe.violations.map((v) => `${v.id}(${v.impact})`).join(', ')
        );
      }
      expect(criticos).toEqual([]);
    } finally {
      await ctxJefe.close();
      await ctxEmpleado.close();
    }
    expect(errores).toEqual([]);
  });

  test('W-E1: el cierre remoto avanza el período y el solape se rechaza', async ({ browser }) => {
    const errores = [];
    const ctxEmpleado = await browser.newContext();
    const empleado = await ctxEmpleado.newPage();
    vigilarErrores(empleado, 'empleado', errores);
    try {
      await empleado.goto(BASE_URL);
      await expect(empleado.locator('body')).toContainText('Tienda', { timeout: 15000 });

      await sembrar(
        empleado,
        '2026-11-01T00:00:00.000Z',
        cierreEn('c_remoto', '2026-11-01T00:00:00.000Z', '2026-11-20T10:00:00.000Z')
      );
      await empleado.reload();
      await expect
        .poll(() => leerPeriodoInicio(empleado), { timeout: 10000 })
        .toBe('2026-11-20T10:00:00.000Z');

      // Cierre con solape, sembrado SIN recargar: el store lo lee fresco
      // de la BD al cerrar.
      await empleado.goto(BASE_URL + '#/caja');
      await expect(empleado.locator('section:visible button:text-is("Cerrar período")').first()).toBeVisible({
        timeout: 10000,
      });
      await sembrar(
        empleado,
        '2026-11-20T10:00:00.000Z',
        cierreEn('c_solapa', '2026-11-20T10:00:00.000Z', '2026-11-25T10:00:00.000Z')
      );
      await empleado.locator('section:visible button:text-is("Cerrar período")').first().click();
      // Oleada 2 cierre: el botón de confirmar dice la acción.
      const btnConfirmar = empleado
        .locator('.modal-box button:has-text("Cerrar período")')
        .filter({ visible: true })
        .first();
      await btnConfirmar.click({ timeout: 5000 });
      await expect(empleado.locator('text=cubre parte de este período').first()).toBeVisible({ timeout: 8000 });
    } finally {
      await ctxEmpleado.close();
    }
    expect(errores).toEqual([]);
  });

  test('W-E2/W-E3: el motor real en el navegador detecta y avisa', async ({ browser }) => {
    const errores = [];
    const ctxJefe = await browser.newContext();
    const jefe = await ctxJefe.newPage();
    vigilarErrores(jefe, 'jefe', errores);
    try {
      await jefe.goto(DEV_URL);
      await expect(jefe.locator('body')).toContainText('Tienda', { timeout: 15000 });
      const motor = await jefe.evaluate(async () => {
        // La app vive bajo la base /Tienda-ultima/: resolver los módulos
        // relativos a la URL de la página, no a la raíz del origen.
        const { TiendaProDB } = await import(new URL('src/db.ts', document.baseURI));
        const { instalarSeguimiento } = await import(new URL('src/sync/seguimiento.ts', document.baseURI));
        const { aplicarRemotas, obtenerCambiosDesde } = await import(new URL('src/sync/motor.ts', document.baseURI));
        const A = new TiendaProDB('B5NavA');
        const B = new TiendaProDB('B5NavB');
        const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_nav_a' }) };
        const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_nav_b' }) };
        const venta = (id, cant) => ({
          id,
          fecha: '2026-11-24',
          items: [
            {
              productoId: 'p1',
              nombre: 'A',
              cantidad: cant,
              precio: 10,
              costo: 5,
              ganancia: 5 * cant,
              lotesUsados: [{ loteId: 'l1', cantidad: cant, costo: 5 }],
            },
          ],
          total: 10 * cant,
          ganancia: 5 * cant,
        });
        try {
          for (const ctx of [ctxA, ctxB]) {
            await ctx.db.lotes.put({
              id: 'l1',
              productoId: 'p1',
              cantidadInicial: 10,
              cantidadVendida: 0,
              costo: 5,
              fecha: '2026-11-20',
            });
          }
          await ctxA.db.ventas.put(venta('vA', 3));
          await ctxA.db.lotes.update('l1', { cantidadVendida: 3 });
          await new Promise((r) => setTimeout(r, 10));
          await ctxB.db.ventas.put(venta('vB', 4));
          await ctxB.db.lotes.update('l1', { cantidadVendida: 4 });
          const r2 = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
          const r3 = await aplicarRemotas(
            ctxA,
            [
              {
                tabla: 'lotes',
                id: 'l_roto',
                datos: { cantidadInicial: 2, cantidadVendida: 5, costo: 10, fecha: '2026-11-24' },
                borrado: false,
                ts: Date.now(),
                dispositivo: 'dev_otro',
              },
            ],
            'nube'
          );
          return {
            w2aplicados: r2.aplicados,
            w2avisos: r2.avisos,
            w3invalidos: r3.invalidos,
            w3avisos: r3.avisos,
          };
        } finally {
          await A.delete();
          await B.delete();
        }
      });
      expect(motor.w2aplicados).toBe(2);
      expect(motor.w2avisos).toHaveLength(1);
      expect(motor.w2avisos[0]).toMatch(/vendidos de l1 quedaron en 7 \(decía 4\)/);
      expect(motor.w3invalidos).toBe(1);
      expect(motor.w3avisos).toHaveLength(1);
      expect(motor.w3avisos[0]).toMatch(/inválida/);
    } finally {
      await ctxJefe.close();
    }
    expect(errores).toEqual([]);
  });

  test('offline con msw: sin nube la app sigue funcionando y se recupera', async ({ browser }) => {
    // Tres cargas completas de la app en el dev server bajo carga
    // compartida: 120 s no bastan (cada carga tarda ~30 s).
    test.setTimeout(300000);
    const errores = [];
    const ctxEmpleado = await browser.newContext();
    const empleado = await ctxEmpleado.newPage();
    vigilarErrores(empleado, 'empleado', errores);
    try {
      await empleado.goto(DEV_URL);
      await expect(empleado.locator('body')).toContainText('Tienda', { timeout: 15000 });

      // La nube stand-in responde antes del corte (ruta del mismo
      // origen: la CSP de la app bloquea fetch a otro origen).
      const antes = await empleado.evaluate(async () => {
        const r = await fetch(new URL('__b5-nube/ping', document.baseURI));
        return r.ok;
      });
      expect(antes).toBe(true);

      // msw 2.x: el Service Worker corta la nube (como si cayera internet).
      // El helper se importa relativo a la URL de la página (base /Tienda-ultima/).
      const helperUrl = await empleado.evaluate(() => new URL('tests/e2e-b5/msw-offline.mjs', document.baseURI).href);
      await empleado.evaluate((u) => import(u).then((m) => m.iniciarOffline()), helperUrl);
      await empleado.reload();
      await expect(empleado.locator('body')).toContainText('Tienda', { timeout: 15000 });
      // Los handlers viven en la página: tras recargar hay que volver a
      // arrancar el worker para que el Service Worker intercepte de nuevo.
      await empleado.evaluate((u) => import(u).then((m) => m.iniciarOffline()), helperUrl);
      const durante = await empleado.evaluate(async () => {
        try {
          await fetch(new URL('__b5-nube/ping', document.baseURI));
          return 'responde';
        } catch {
          return 'caída';
        }
      });
      expect(durante).toBe('caída');
      // Sin internet, la app sigue funcionando offline: Caja abre y el
      // arqueo se ve (el lote no depende de la red para la UI).
      await empleado.goto(DEV_URL + '#/caja');
      await expect(empleado.locator('text=Merma · Gasto · Arqueo').first()).toBeVisible({ timeout: 10000 });

      // Vuelve internet: se para el worker y la nube responde otra vez.
      await empleado.evaluate((u) => import(u).then((m) => m.pararOffline()), helperUrl);
      await empleado.reload();
      await expect(empleado.locator('body')).toContainText('Tienda', { timeout: 15000 });
      const despues = await empleado.evaluate(async () => {
        const r = await fetch(new URL('__b5-nube/ping', document.baseURI));
        return r.ok;
      });
      expect(despues).toBe(true);
    } finally {
      await ctxEmpleado.close();
    }
    // El fetch a la nube que el worker corta deja un console.error
    // ("Failed to load resource: net::ERR_FAILED"): es el propio corte
    // simulado, no un error de la app.
    expect(errores.filter((e) => !e.includes('ERR_FAILED'))).toEqual([]);
  });

  test('web-vitals de la build de preview (LCP/CLS)', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      // addScriptTag({ path }) inyecta el script en línea y la CSP de la
      // app (script-src 'self') lo bloquea; addInitScript se inyecta por
      // CDP antes de la carga y no lo bloquea la CSP. El IIFE declara
      // `var webVitals`, que en el script de init no queda como global de
      // window: se asigna explícito. Ruta absoluta desde este spec (no
      // depende del cwd al invocar).
      const iife = new URL('../../node_modules/web-vitals/dist/web-vitals.iife.js', import.meta.url).pathname;
      const iifeSrc = readFileSync(iife, 'utf8');
      await ctx.addInitScript({ content: iifeSrc + '\n;window.webVitals = webVitals;' });
      await page.goto(BASE_URL);
      await expect(page.locator('body')).toContainText('Tienda', { timeout: 15000 });
      await page.evaluate(() => {
        // CLS 0 por defecto: si no hay desplazamientos, no hay callback.
        window.__vitals = { CLS: 0 };
        // reportAllChanges: sin él, onLCP/onCLS solo reportan al ocultar
        // la página y el test leería undefined.
        window.webVitals.onLCP((m) => {
          window.__vitals.LCP = Math.round(m.value);
        }, { reportAllChanges: true });
        window.webVitals.onCLS((m) => {
          window.__vitals.CLS = Number(m.value.toFixed(3));
        }, { reportAllChanges: true });
      });
      await page.waitForTimeout(4000);
      const vitals = await page.evaluate(() => window.__vitals);
      console.log(`[web-vitals-b5] preview: ${JSON.stringify(vitals)}`);
      // Umbrales generosos para la VM compartida: lo que se protege es
      // el orden de magnitud, no el milisegundo.
      expect(vitals.LCP).toBeLessThan(10000);
      expect(vitals.CLS).toBeLessThan(0.25);
    } finally {
      await ctx.close();
    }
  });
});
