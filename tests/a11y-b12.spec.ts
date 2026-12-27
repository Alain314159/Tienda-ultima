/**
 * E2E del lote B12 (A-P1..A-P7) en Chromium real contra el preview del
 * build (`npm run preview`). Teclado de verdad (Tab/Enter/Espacio),
 * axe-core sin exclusiones y datos sembrados en IndexedDB. Se corre con:
 * `BASE_URL=http://localhost:4173/Tienda-ultima/ npx playwright test
 * tests/a11y-b12.spec.ts`.
 *
 * No toca la red ni Supabase: todo es UI local con la base del perfil
 * fresco de Playwright (un producto, un lote, una compra y una venta
 * sembrados por test cuando hacen falta, vía IndexedDB directa).
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.goto('./#/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('nav')).toBeVisible({ timeout: 15_000 });
});

/** Siembra un producto con stock, su compra y una venta de hoy, y recarga
 *  para que los stores los lean en el arranque. */
async function sembrar(page: Page) {
  await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open('TiendaProDB');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const poner = (tabla: string, valor: unknown) =>
      new Promise<void>((res, rej) => {
        const tx = db.transaction(tabla, 'readwrite');
        tx.objectStore(tabla).put(valor);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    const ahora = new Date().toISOString();
    await poner('productos', {
      id: 'p_e2e',
      nombre: 'Refresco E2E',
      precio: 100,
      archivado: false,
      stockMinimo: 2,
    });
    await poner('lotes', {
      id: 'l_e2e',
      productoId: 'p_e2e',
      compraId: 'c_e2e',
      cantidadInicial: 10,
      cantidadVendida: 2,
      costo: 50,
      fecha: ahora,
    });
    await poner('compras', {
      id: 'c_e2e',
      fecha: ahora,
      productoId: 'p_e2e',
      productoNombre: 'Refresco E2E',
      cantidad: 10,
      costo: 50,
      total: 500,
      anulada: false,
    });
    await poner('ventas', {
      id: 'v_e2e',
      fecha: ahora,
      items: [{ productoId: 'p_e2e', nombre: 'Refresco E2E', cantidad: 2, precio: 100, costo: 50, ganancia: 100 }],
      total: 200,
      ganancia: 100,
      anulada: false,
    });
    db.close();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('nav')).toBeVisible({ timeout: 15_000 });
}

/** Tabula hasta que el elemento con ese selector tenga el foco (o
 *  falla). Devuelve las pulsaciones usadas. */
async function tabularHasta(page: Page, selector: string, max = 40) {
  for (let i = 0; i < max; i++) {
    const ok = await page.evaluate((sel: string) => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && el.matches(sel);
    }, selector);
    if (ok) return i;
    await page.keyboard.press('Tab');
  }
  throw new Error(`no se llegó a ${selector} en ${max} Tab`);
}

async function abrirAjustes(page: Page, seccion: string) {
  const menu = page.locator(`.modal-box button[data-menu="${seccion}"]`);
  // Si Ajustes ya está abierto en una sección (p. ej. al volver de un
  // panel), el menú no está en el DOM: se vuelve a él con "‹ Volver".
  if ((await menu.count()) === 0) {
    const volver = page.locator('.modal-box button.ajustes-volver');
    if ((await volver.count()) > 0) {
      await volver.click();
    } else {
      await page.locator('nav button', { hasText: 'Más' }).click();
      await page.locator('.sheet button', { hasText: 'Ajustes' }).click();
      await expect(page.locator('.modal-box')).toBeVisible();
    }
  }
  await menu.click();
  await expect(page.locator(`.modal-box [data-seccion="${seccion}"]`)).toBeVisible();
}

test('A-P7: skip link primero con Tab, visible al enfocarlo, y lleva el foco al contenido', async ({ page }) => {
  await page.locator('.splash-screen').waitFor({ state: 'detached', timeout: 30_000 });
  const link = page.locator('a.skip-link');
  await expect(link).toHaveCount(1);
  // Antes del foco está fuera de la pantalla (top negativo).
  const antes = await link.boundingBox();
  expect(antes!.y).toBeLessThan(0);
  // La primera pulsación de Tab cae en el skip link (es lo primero del DOM).
  await page.keyboard.press('Tab');
  await expect
    .poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.className), { timeout: 5000 })
    .toBe('skip-link');
  // Al enfocarlo baja a la esquina superior y se ve (con transición:
  // hay que esperar a que termine de bajar, no medir a mitad).
  await expect.poll(async () => (await link.boundingBox())?.y ?? -999, { timeout: 5000 }).toBeGreaterThanOrEqual(0);
  const despues = await link.boundingBox();
  expect(despues!.y).toBeLessThan(100);
  // Enter mueve el foco al <main id="contenido"> (el href no cambia de
  // ruta: el router es hash y el clic va interceptado).
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => document.activeElement?.id), { timeout: 5000 }).toBe('contenido');
  await expect(page).toHaveURL(/#\/dashboard/);
});

test('A-P1: selector de Compras operable por teclado (Tab + Enter)', async ({ page }) => {
  await sembrar(page);
  await page.goto('./#/compras', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('nav')).toBeVisible({ timeout: 15_000 });
  const input = page.locator('input[placeholder="Buscar producto..."]');
  await input.click();
  await input.fill('refr');
  const item = page.locator('.drop-item', { hasText: 'Refresco E2E' });
  await expect(item).toBeVisible();
  await expect(item).toHaveAttribute('role', 'button');
  await expect(item).toHaveAttribute('tabindex', '0');
  await expect(item).toHaveAttribute('aria-label', 'Seleccionar Refresco E2E para comprar');
  // Tab real hasta el resultado y Enter lo selecciona (igual que el clic).
  await tabularHasta(page, '.drop-item');
  await page.keyboard.press('Enter');
  await expect(page.locator('input[placeholder="Buscar producto..."]')).toHaveCount(0);
  await expect(page.locator('button.btn.pri', { hasText: 'Registrar compra' })).toBeVisible();
});

test('A-P1: GlobalSearch con listbox/option, navegable con Tab + Enter', async ({ page }) => {
  await sembrar(page);
  await page.locator('header button[aria-label="Buscar"]').click();
  const dialogo = page.locator('[role="dialog"]');
  await expect(dialogo).toBeVisible();
  const input = dialogo.locator('input');
  await expect(input).toHaveAttribute('aria-label', 'Buscar en toda la app');
  await input.fill('refr');
  const lista = dialogo.locator('[role="listbox"]');
  await expect(lista).toBeVisible();
  // "refr" casa en 3 sitios: el producto, su venta y su compra.
  const opciones = dialogo.locator('[role="option"]');
  await expect(opciones).toHaveCount(3);
  const opcion = opciones.first();
  await expect(opcion).toBeVisible();
  await expect(opcion).toHaveAttribute('aria-selected', 'false');
  await tabularHasta(page, '[role="option"]');
  await page.keyboard.press('Enter');
  // El resultado navega a Inventario con el producto como referencia.
  await expect(page).toHaveURL(/#\/inventario/);
});

test('A-P2: toggles con aria-pressed y tablas de datos en <details>', async ({ page }) => {
  await sembrar(page);
  await page.locator('.splash-screen').waitFor({ state: 'detached', timeout: 30_000 });
  // Gráficos en Resúmenes bajo demanda (2026-12-22), no en Inicio.
  await page.goto('./#/resumenes', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Ver gráficos' }).click();
  await page.locator('#chartVentas').waitFor({ state: 'attached', timeout: 15_000 });
  const grupoVentas = page.getByRole('group', { name: 'Período del gráfico de ventas' });
  const dias = grupoVentas.getByRole('button', { name: 'Días' });
  const semana = grupoVentas.getByRole('button', { name: 'Semana' });
  await expect(dias).toHaveAttribute('aria-pressed', 'false');
  await expect(semana).toHaveAttribute('aria-pressed', 'false');
  const mes = grupoVentas.getByRole('button', { name: 'Mes' });
  await expect(mes).toHaveAttribute('aria-pressed', 'true');
  await semana.click();
  await expect(semana).toHaveAttribute('aria-pressed', 'true');
  await expect(mes).toHaveAttribute('aria-pressed', 'false');
  // Criterio del top: Más vendidos activo por defecto.
  const grupoTop = page.getByRole('group', { name: 'Criterio del top de productos' });
  await expect(grupoTop.getByRole('button', { name: 'Más vendidos' })).toHaveAttribute('aria-pressed', 'true');
  await expect(grupoTop.getByRole('button', { name: 'Más margen' })).toHaveAttribute('aria-pressed', 'false');
  // La tabla de ventas tiene una fila por bucket (vista semana = 8).
  const detalles = page.locator('details.chart-datos');
  await expect(detalles).toHaveCount(2);
  const tablaVentas = detalles.nth(0).locator('table');
  await detalles.nth(0).locator('summary').click();
  await expect(tablaVentas.locator('tbody tr')).toHaveCount(8);
  await expect(tablaVentas.locator('tbody tr').first().locator('td').nth(0)).toHaveText(/\$[\d,]+\.\d{2}/);
  // La tabla del top trae el producto sembrado con sus 2 unidades.
  const tablaTop = detalles.nth(1).locator('table');
  await detalles.nth(1).locator('summary').click();
  await expect(tablaTop.locator('tbody tr', { hasText: 'Refresco E2E' })).toHaveCount(1);
  await expect(tablaTop.locator('tbody tr', { hasText: 'Refresco E2E' })).toContainText('2 u');
});

test('A-P2: canvas de los gráficos con aria-label (sin role-img-alt)', async ({ page }) => {
  await sembrar(page);
  await page.locator('.splash-screen').waitFor({ state: 'detached', timeout: 30_000 });
  await page.goto('./#/resumenes', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Ver gráficos' }).click();
  const ventas = page.locator('#chartVentas');
  await expect(ventas).toBeVisible({ timeout: 15_000 });
  const resumenVentas = await ventas.getAttribute('aria-label');
  expect(resumenVentas).toMatch(/^Gráfico de ventas \(últimos 6 meses\): total \$200\.00, ganancia \$100\.00/);
  await page.getByRole('heading', { name: /Top productos/ }).scrollIntoViewIfNeeded();
  const productos = page.locator('#chartProductos');
  await expect(productos).toBeVisible({ timeout: 15_000 });
  const resumenTop = await productos.getAttribute('aria-label');
  expect(resumenTop).toContain('Top productos por cantidad vendida: 1. Refresco E2E (2 u).');
});

test('A-P2: axe en Resúmenes con gráficos sin violaciones (incluido role-img-alt)', async ({ page }) => {
  await sembrar(page);
  await page.locator('.splash-screen').waitFor({ state: 'detached', timeout: 30_000 });
  await page.goto('./#/resumenes', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Ver gráficos' }).click();
  await page.locator('#chartVentas').waitFor({ state: 'attached', timeout: 15_000 });
  await page.getByRole('heading', { name: /Top productos/ }).scrollIntoViewIfNeeded();
  await page.locator('#chartProductos').waitFor({ state: 'attached', timeout: 15_000 });
  const results = await new AxeBuilder({ page }).analyze();
  // Sin exclusiones: B13 dejaba fuera role-img-alt a la espera de este
  // lote; el canvas ya lleva aria-label con el resumen.
  expect(results.violations).toEqual([]);
});

test('A-P5: "Avisos: cuándo avisarme" se abre con Enter y el modal pasa axe', async ({ page }) => {
  await abrirAjustes(page, 'notificaciones');
  const fila = page.locator('[aria-label="Avisos: cuándo avisarme"]');
  await expect(fila).toHaveAttribute('role', 'button');
  await expect(fila).toHaveAttribute('aria-expanded', 'false');
  await fila.focus();
  await page.keyboard.press('Enter');
  await expect(fila).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('label[for="aj-umbral-cierre"]')).toBeVisible();
  await fila.focus();
  await page.keyboard.press(' ');
  await expect(fila).toHaveAttribute('aria-expanded', 'false');
  const results = await new AxeBuilder({ page }).include('.modal-box').analyze();
  expect(results.violations).toEqual([]);
});

test('A-P3: el × de BackupPanel tiene nombre accesible y Mantenimiento muestra Actualizaciones', async ({ page }) => {
  await abrirAjustes(page, 'datos');
  await page.locator('.modal-box button', { hasText: 'Ver respaldos' }).click();
  // "Última copia en este teléfono" solo existe en el BackupPanel (Ajustes también
  // menciona "Respaldo automático" en su fila de datos).
  const backup = page.locator('.modal-box', { hasText: 'Última copia en este teléfono' });
  await expect(backup).toBeVisible();
  const cerrarBackup = backup.locator('button[aria-label="Cerrar"]');
  await expect(cerrarBackup).toBeVisible();
  await expect(cerrarBackup).toHaveText('×');
  await cerrarBackup.click();
  await expect(page.locator('.modal-box', { hasText: 'Última copia en este teléfono' })).toHaveCount(0);
  // Al cerrar el panel se vuelve a la sección Datos y seguridad.
  await expect(page.locator('.modal-box [data-seccion="datos"]')).toBeVisible();
  // Superficie nueva (oleada 2): Mantenimiento ya no tiene botón
  // «Abrir» al StatusPanel; lleva la fila Actualizaciones con la
  // versión puesta. En web dice que se actualiza sola al recargar
  // (Buscar/Ver detalles son del APK; el × del StatusPanel lo cubre
  // tests/accesibilidad-r12.test.js).
  await abrirAjustes(page, 'mantenimiento');
  const mantenimiento = page.locator('.modal-box [data-seccion="mantenimiento"]');
  await expect(mantenimiento).toContainText('Actualizaciones');
  await expect(mantenimiento).toContainText('se actualiza sola al recargar');
  await expect(mantenimiento.locator('button', { hasText: 'Abrir' })).toHaveCount(0);
});

test('A-P6: el banner de actualización se opera con Tab + Enter', async ({ page }) => {
  await page.locator('.splash-screen').waitFor({ state: 'detached', timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('pwa:update')));
  const banner = page.getByRole('group', { name: 'Nueva versión disponible' });
  await expect(banner).toBeVisible();
  const actualizar = page.getByRole('button', { name: 'Actualizar ahora' });
  const masTarde = page.getByRole('button', { name: 'Actualizar más tarde' });
  await expect(actualizar).toBeVisible();
  await expect(masTarde).toBeVisible();
  // Tab real desde el inicio: el skip link es primero, el banner va
  // antes del header, así que "Actualizar ahora" llega en pocos Tab.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await tabularHasta(page, 'button.banner-btn', 12);
  const enfocado = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim());
  expect(enfocado).toBe('Actualizar ahora');
  await Promise.all([page.waitForEvent('load', { timeout: 15_000 }), page.keyboard.press('Enter')]);
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20_000 });
});

test('A-P4: SyncWifi abierto sin violaciones de axe', async ({ page }) => {
  // Dormir superficie (2026-12-22): WiFi ya no está en «Más»; se abre
  // desde el indicador de la cabecera > «Nube y sincronización» >
  // «Compartir por WiFi» («Pasar a otro teléfono sin internet»).
  await page.getByRole('button', { name: /Abrir nube y sincronización/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Compartir por WiFi' }).click();
  const panel = page.locator('.sync-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Compartir por WiFi');
  const results = await new AxeBuilder({ page }).include('.sync-panel').analyze();
  expect(results.violations).toEqual([]);
});
