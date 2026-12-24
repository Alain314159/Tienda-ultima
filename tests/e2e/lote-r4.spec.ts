/**
 * E2E del lote r4 (B4 — Robustez resto) en Chromium real contra el
 * preview local (`npm run build` + `npx vite preview --port 4173`).
 *
 * - H-P3/H-P4: los avisos de SW fallido, BD bloqueada y versión nueva
 *   aparecen al disparar sus eventos; el escaneo axe va acotado a los
 *   banners; y con los tres visibles, «Ver diagnóstico» (Resúmenes)
 *   sigue siendo clicable — la lección del fix E2E (el banner fijo
 *   «Avisos de datos» tapaba ese botón).
 * - H-P1: gasto con fecha futura se rechaza en el navegador (toast y
 *   nada guardado en IndexedDB).
 * - H-M5: fiado con vencimiento pasado se rechaza en el navegador.
 * - H-M2: el carrito restaurado avisa cuántos ítems se descartaron.
 * - H-M4: una venta con fecha inválida aparece en su grupo
 *   «Fechas inválidas» con el badge «⚠ Revisar».
 *
 * La siembra se hace con IndexedDB cruda (sin pasar por la app), como
 * en el spec del lote r3. Los eventos de SW/BD se disparan por
 * `dispatchEvent`, que es el mismo canal que usan main.ts (`pwa:sw-error`)
 * y db.ts (`db:blocked`, `db:versionchange`).
 */
import { test, expect } from '@playwright/test';
import type { Page, ConsoleMessage } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';

declare global {
  interface Window {
    __r4fallo?: boolean;
  }
}

/** Errores de página y console.error recogidos durante el test. */
function vigilarErrores(page: Page) {
  const errores: string[] = [];
  page.on('pageerror', (err: Error) => {
    errores.push('pageerror: ' + err.message);
  });
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error') return;
    if (msg.text().includes('navigator.vibrate')) return;
    errores.push('console.error: ' + msg.text());
  });
  return errores;
}

const mananaISO = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const ayerISO = () => new Date(Date.now() - 86400000).toISOString().slice(0, 10);

/** Siembra tienda mínima: config con nombre + producto con stock + cliente. */
async function sembrarTienda(page: Page, conVentas = false) {
  await page.evaluate((conVentasFlag) => {
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['config', 'productos', 'lotes', 'clientes', 'ventas'], 'readwrite');
        tx.objectStore('config').put({
          key: 'cfg',
          value: { nombre: 'Mi Tienda', periodoInicio: '2026-01-01T00:00:00.000Z' },
        });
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
        tx.objectStore('clientes').put({ id: 'c_1', nombre: 'Juan Pérez', creadoEn: new Date().toISOString() });
        if (conVentasFlag) {
          tx.objectStore('ventas').put({
            id: 'v_mala',
            fecha: '2026-02-30',
            items: [{ productoId: 'p_1', nombre: 'Plátano', cantidad: 1, precio: 100, costo: 50, ganancia: 50 }],
            total: 100,
            ganancia: 50,
            anulada: false,
          });
          tx.objectStore('ventas').put({
            id: 'v_buena',
            fecha: new Date().toISOString(),
            items: [{ productoId: 'p_1', nombre: 'Arroz', cantidad: 1, precio: 100, costo: 50, ganancia: 50 }],
            total: 100,
            ganancia: 50,
            anulada: false,
          });
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, conVentas);
}

/** Número de registros de una tabla (IndexedDB cruda). */
async function contarTabla(page: Page, tabla: string): Promise<number> {
  return page.evaluate((t) => {
    return new Promise<number>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const r = db.transaction(t, 'readonly').objectStore(t).count();
        r.onsuccess = () => {
          const n = r.result;
          db.close();
          resolve(n);
        };
        r.onerror = () => reject(r.error);
      };
    });
  }, tabla);
}

const BANNER_SW = 'El modo sin conexión no está disponible';
const BANNER_BLOQUEADA = 'Cierra la otra pestaña o ventana de Tienda Pro';
const BANNER_VERSION = 'Hay una versión nueva de Tienda Pro';

test.describe('lote r4 — H-P3/H-P4 en el navegador', () => {
  test('los tres avisos aparecen, pasan axe y no tapan «Ver diagnóstico»', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();

    // Los tres eventos que disparan main.ts (SW) y db.ts (blocked/versionchange).
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('pwa:sw-error'));
      window.dispatchEvent(new CustomEvent('db:blocked'));
      window.dispatchEvent(new CustomEvent('db:versionchange'));
    });
    await expect(page.getByText(BANNER_SW)).toBeVisible();
    await expect(page.getByText(BANNER_BLOQUEADA)).toBeVisible();
    await expect(page.getByText(BANNER_VERSION)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reintentar', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recargar ahora', exact: true })).toBeVisible();

    // Escaneo axe acotado a los banners (pieza del lote r4).
    const axe = await new AxeBuilder({ page }).include('[role="alert"]').analyze();
    expect(axe.violations).toEqual([]);

    // El banner de BD bloqueada es descartable; el de SW, persistente.
    await page.getByRole('button', { name: 'Entendido', exact: true }).click();
    await expect(page.getByText(BANNER_BLOQUEADA)).toBeHidden();
    await expect(page.getByText(BANNER_SW)).toBeVisible();

    // Lección del fix E2E: con los avisos visibles, «Ver diagnóstico»
    // tiene que seguir siendo clicable (los banners van en flujo normal,
    // arriba del todo, no fijos abajo).
    await page.goto(BASE_URL + '#/resumenes', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(BANNER_SW)).toBeVisible();
    await page.getByRole('button', { name: 'Ver diagnóstico', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Ocultar diagnóstico', exact: true })).toBeVisible();

    expect(errores).toEqual([]);
  });
});

test.describe('lote r4 — H-P1/H-M5: rechazos de fecha en el navegador', () => {
  test('gasto con fecha futura: toast y nada guardado', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarTienda(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    // Si se navega a #/caja antes de que el arranque termine, la
    // navegación inicial de la app pisa el hash y la página queda en
    // Inicio (fallo CI 2026-12-24, snapshot en Inicio): reintentar
    // hasta ver el título de Caja.
    await expect(async () => {
      await page.goto(BASE_URL + '#/caja', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Caja', exact: true })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30000 });

    await page.getByRole('button', { name: 'Registrar gasto' }).first().click();
    await expect(page.locator('#ref-gasto')).toBeVisible();
    // Gasto corto (2026-12-22): fecha y categoría viven plegadas en
    // «Más datos (opcional)»; se abre como haría un usuario.
    await page.locator('#ref-gasto summary', { hasText: 'Más datos' }).click();
    await page.locator('#gasto-fecha').fill(mananaISO());
    await page.locator('#gasto-categoria').selectOption('Luz');
    await page.locator('#gasto-concepto').fill('Luz de mañana');
    await page.locator('#gasto-monto').fill('100');
    await page.locator('#ref-gasto button.btn.warn').click();

    // El texto vive en dos sitios: el toast visible y la región sr-only
    // `#anuncios-errores` (que lo repite para lectores de pantalla): se
    // acota a la región de notificaciones para no violar el strict mode.
    const toasts = page.getByRole('region', { name: 'Notifications alt+T' });
    await expect(toasts.getByText('La fecha no puede ser futura')).toBeVisible();
    expect(await contarTabla(page, 'gastos')).toBe(0);
    expect(await contarTabla(page, 'movCaja')).toBe(0);
    expect(errores).toEqual([]);
  });

  test('fiado con vencimiento pasado: toast y venta no creada', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarTienda(page);
    // Carrito pre-llenado por localStorage: la app lo restaura al arrancar.
    // OJO: con `evaluate` + `reload` NO vale: el flush de `beforeunload`
    // reescribe `carritoPro` con el carrito en memoria (vacío) ANTES de
    // que la página nueva lo lea. `addInitScript` corre antes que los
    // scripts de la app en la carga nueva, así que la siembra sobrevive.
    await page.addInitScript(
      (carrito: string) => {
        localStorage.setItem('carritoPro', carrito);
      },
      JSON.stringify([{ productoId: 'p_1', nombre: 'Arroz', cant: 1, precio: 100 }])
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.goto(BASE_URL + '#/ventas', { waitUntil: 'domcontentloaded' });

    await page.getByRole('button', { name: 'Cobrar venta' }).click();
    await expect(page.locator('[data-metodo="fiado"]')).toBeVisible();
    await page.locator('[data-metodo="fiado"]').click();
    await page.locator('#cobro-cliente').fill('Juan');
    await page.getByRole('button', { name: /Juan Pérez/ }).click();
    await page.getByText('Fecha de vencimiento (opcional)').click();
    await page.locator('#cobro-vencimiento').fill(ayerISO());
    await page.getByRole('button', { name: 'Confirmar pago', exact: true }).click();

    const toasts = page.getByRole('region', { name: 'Notifications alt+T' });
    await expect(toasts.getByText('ya pasó')).toBeVisible();
    expect(await contarTabla(page, 'ventas')).toBe(0);
    expect(errores).toEqual([]);
  });
});

test.describe('lote r4 — H-M2/H-M4 en el navegador', () => {
  test('carrito restaurado: toast con los ítems descartados', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarTienda(page);
    // Siembra con `addInitScript` (ver el test del fiado): el flush de
    // `beforeunload` borraría un `localStorage.setItem` hecho con
    // `evaluate` antes del reload.
    await page.addInitScript(
      (carrito: string) => {
        localStorage.setItem('carritoPro', carrito);
      },
      JSON.stringify([
        { productoId: 'p_1', nombre: 'Arroz', cant: 1, precio: 100 },
        { productoId: 'p_x', nombre: 'Fantasma', cant: 1, precio: 50 },
      ])
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    // El ítem válido se restaura y el otro se cuenta en el toast.
    await expect(page.getByText(/ya no está en el catálogo/)).toBeVisible();
    await expect(page.getByText(/Carrito restaurado \(1/)).toBeVisible();
    expect(errores).toEqual([]);
  });

  test('venta con fecha inválida: grupo «Fechas inválidas» con badge Revisar', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('nav button:has-text("Ventas")').first()).toBeVisible();
    await sembrarTienda(page, true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    // Ídem gasto: reintentar la navegación hasta salir de Inicio
    // (la navegación inicial puede pisar el hash).
    await expect(async () => {
      await page.goto(BASE_URL + '#/ventas', { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('Fechas inválidas')).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30000 });

    // La venta válida está en el grupo actual; la inválida, en su grupo.
    await expect(page.getByText('Fechas inválidas')).toBeVisible();
    await expect(page.getByText('⚠ Revisar')).toBeVisible();
    await page.getByText('Fechas inválidas').click();
    await expect(page.getByText('Plátano ×1')).toBeVisible();
    // Y la venta válida NO se mezcló en ese grupo (sigue en el actual).
    await expect(page.getByText('Arroz ×1')).toBeVisible();
    expect(errores).toEqual([]);
  });
});
