/**
 * E2E del lote r11 (B11 — Accesibilidad errores A-E1..A-E5) en Chromium
 * real contra el preview local (`npm run build` + preview en el puerto
 * que indique BASE_URL, p. ej. 4173).
 *
 * Con teclado real (Tab/Escape/Enter) y axe-core sobre las zonas tocadas:
 * - A-E1: contraste de --bad-txt (se verifica por calculo en vitest; aqui
 *   axe color-contrast corre con layout real sobre nav + dialogos).
 * - A-E2: etiquetas de AjustesModal (getByLabel).
 * - A-E3: trampa de foco + Escape + retorno de foco en los 5 dialogos
 *   reka-ui y en el modal de cobro.
 * - A-E4: el boton ⋯ por fila abre el sheet con teclado.
 * - A-E5: aria-current="page" en BottomNav.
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

/** Siembra un producto con stock (IndexedDB cruda, patron de tests/e2e/lote-r2.spec.ts). */
async function sembrarProductoConStock(page: Page) {
  await page.evaluate(() => {
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['productos', 'lotes'], 'readwrite');
        tx.objectStore('productos').put({
          id: 'p-r11',
          nombre: 'Aceite R11',
          precio: 200,
          archivado: false,
          stockMinimo: 1,
          unidad: 'und',
        });
        tx.objectStore('lotes').put({
          id: 'l-r11',
          productoId: 'p-r11',
          cantidadInicial: 10,
          cantidadVendida: 0,
          costo: 100,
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

async function sembrarYRecargar(page: Page) {
  await abrirApp(page);
  await sembrarProductoConStock(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
}

/** ¿El foco esta dentro del dialogo abierto? */
async function focoEnDialogo(page: Page) {
  return page.evaluate(() => {
    const dialogo = document.querySelector('[role="dialog"]');
    const activo = document.activeElement;
    return !!dialogo && !!activo && dialogo.contains(activo);
  });
}

/** Pulsa Tab varias veces: el foco no debe escapar del dialogo. */
async function tabNoEscapa(page: Page, veces = 14) {
  for (let i = 0; i < veces; i++) {
    await page.keyboard.press('Tab');
    expect(await focoEnDialogo(page), `Tab ${i + 1}: el foco escapo del dialogo`).toBe(true);
  }
}

async function axeSinViolaciones(page: Page, incluir: string) {
  const axe = await new AxeBuilder({ page }).include(incluir).analyze();
  expect(axe.violations).toEqual([]);
}

test('A-E5: BottomNav marca la seccion activa con aria-current="page"', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  const nav = page.locator('nav.nav');
  await expect(nav.getByRole('button', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('button', { name: 'Ventas' })).not.toHaveAttribute('aria-current', 'page');
  await nav.getByRole('button', { name: 'Ventas' }).click();
  await expect(nav.getByRole('button', { name: 'Ventas' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('button', { name: 'Inicio' })).not.toHaveAttribute('aria-current', 'page');
  await axeSinViolaciones(page, 'nav.nav');
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('A-E2 + A-E3: Ajustes tiene etiquetas, trampa de foco, Escape y retorno de foco', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  const botonAjustes = page.locator('nav button', { hasText: 'Más' });
  await botonAjustes.click();
  await page.locator('.sheet button', { hasText: 'Ajustes' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByText('Ajustes', { exact: true })).toBeVisible();
  await tabNoEscapa(page);
  // A-E2: etiquetas programaticas en Mi tienda.
  await dialogo.getByRole('button', { name: 'Mi tienda' }).click();
  await expect(page.getByLabel('Nombre', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Dirección', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Teléfonos', { exact: true })).toBeVisible();
  await expect(page.getByLabel('WhatsApp', { exact: true })).toBeVisible();
  await axeSinViolaciones(page, '[role="dialog"]');
  // Escape cierra y el foco vuelve al boton Ajustes.
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  await expect(botonAjustes).toBeFocused();
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('A-E3: SheetMas (Mas) con trampa de foco, Escape y retorno de foco', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  const botonMas = page.locator('nav.nav button', { hasText: 'Más' });
  await botonMas.click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByRole('button', { name: 'Compras' })).toBeVisible();
  await tabNoEscapa(page);
  await axeSinViolaciones(page, '[role="dialog"]');
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  await expect(botonMas).toBeFocused();
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('A-E3: busqueda global con trampa de foco y Escape', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  const botonBuscar = page.locator('header button[aria-label="Buscar"]');
  await botonBuscar.click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await expect(page.getByPlaceholder('Producto, cliente, venta o gasto...')).toBeVisible();
  await expect(page.getByPlaceholder('Producto, cliente, venta o gasto...')).toBeFocused();
  await tabNoEscapa(page, 8);
  await axeSinViolaciones(page, '[role="dialog"]');
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  await expect(botonBuscar).toBeFocused();
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('A-E3: Nube y sincronización con trampa de foco y Escape', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  // Dormir superficie (2026-12-22): la nube se abre desde el
  // indicador de sincronización de la cabecera, no desde «Más».
  await page.getByRole('button', { name: /Abrir nube y sincronización/ }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByText('Nube y sincronización', { exact: true })).toBeVisible();
  await tabNoEscapa(page);
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('A-E3: Compartir por WiFi con trampa de foco y Escape', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirApp(page);
  // Dormir superficie (2026-12-22): WiFi vive dentro de «Nube y
  // sincronización» (indicador de la cabecera > Compartir por WiFi).
  await page.getByRole('button', { name: /Abrir nube y sincronización/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Compartir por WiFi' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByText('Compartir por WiFi', { exact: true })).toBeVisible();
  await tabNoEscapa(page);
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('A-E4: el boton ⋯ por fila abre el sheet Editar/Archivar con teclado', async ({ page }) => {
  const errores = vigilarErrores(page);
  await sembrarYRecargar(page);
  await page.locator('nav.nav button', { hasText: 'Inventario' }).click();
  await expect(page.getByText('Aceite R11')).toBeVisible({ timeout: 10000 });
  const botonMas = page.getByRole('button', { name: /Opciones de Aceite R11: editar o archivar/ });
  await expect(botonMas).toBeVisible();
  await botonMas.focus();
  await page.keyboard.press('Enter');
  const sheet = page.locator('.sheet', { hasText: 'Aceite R11' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Editar' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Archivar' })).toBeVisible();
  await axeSinViolaciones(page, '.inv-group');
  await sheet.getByRole('button', { name: 'Cerrar' }).click();
  await expect(sheet).toBeHidden();
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('A-E3: modal de cobro con trampa de foco, Escape y retorno de foco', async ({ page }) => {
  const errores = vigilarErrores(page);
  await sembrarYRecargar(page);
  await page.locator('nav.nav button', { hasText: 'Ventas' }).click();
  await page.getByPlaceholder('Buscar producto...', { exact: true }).fill('Aceite');
  await expect(page.getByText('Aceite R11').first()).toBeVisible({ timeout: 10000 });
  // El resultado del buscador agrega al carrito.
  await page.locator('.drop-item', { hasText: 'Aceite R11' }).first().click();
  const botonCobrar = page.getByRole('button', { name: 'Cobrar venta' });
  await expect(botonCobrar).toBeVisible();
  await botonCobrar.click();
  const dialogo = page.getByRole('dialog', { name: 'Cobrar venta' });
  await expect(dialogo).toBeVisible();
  await tabNoEscapa(page);
  await axeSinViolaciones(page, '[role="dialog"]');
  // Escape cierra (cobro vacio: sin confirmacion) y el foco vuelve a Cobrar.
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  await expect(botonCobrar).toBeFocused();
  expect(errores.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});
