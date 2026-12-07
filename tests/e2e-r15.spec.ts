/**
 * E2E del lote r15 (B15 — Código problemas) en Chromium real contra el
 * preview local (`npm run preview` + `npx playwright test tests/e2e-r15.spec.ts`).
 *
 * C-P4: los formularios migrados a validar() rechazan en el navegador
 * real con los mensajes del schema (costo/monto ∞, porcentaje fuera de
 * rango) y los válidos se guardan por el camino real (DOM → Dexie).
 * C-P5: el selector de método de pago del cobro ofrece fiado sin
 * 'otro'; el de gastos ofrece 'otro' sin fiado (una sola lista
 * canónica con derivados por filtro).
 * C-P6: la búsqueda de Ventas y el filtro de Inventario se mueven por
 * useUIStore (el chip de agotados del Dashboard sigue abriendo
 * Inventario con el filtro puesto).
 */
import { test, expect } from '@playwright/test';
import type { Page, ConsoleMessage } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

function vigilarErrores(page: Page) {
  const errores: string[] = [];
  page.on('pageerror', (err: Error) => errores.push('pageerror: ' + err.message));
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error' && !msg.text().includes('favicon') && !msg.text().includes('workbox'))
      errores.push('console.error: ' + msg.text());
  });
  return errores;
}

async function abrirAppLimpia(page: Page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    for (const db of dbs) if (db.name) indexedDB.deleteDatabase(db.name);
  });
  await esperar(500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  await esperar(1500);
}

const leerDB = (page: Page, store: string, fn: (arr: any[]) => unknown) =>
  page.evaluate(
    async ({ store, fnStr }: { store: string; fnStr: string }) => {
      const fn = eval('(' + fnStr + ')');
      const dbReq = indexedDB.open('TiendaProDB');
      return new Promise((resolve) => {
        dbReq.onsuccess = () => {
          const db = dbReq.result;
          const tx = db.transaction(store, 'readonly');
          const req = tx.objectStore(store).getAll();
          req.onsuccess = () => resolve(fn(req.result));
        };
      });
    },
    { store, fnStr: fn.toString() }
  );

async function crearProducto(page: Page, nombre = 'Papa Test', precio = '8', esperados = 1) {
  await page.click('nav button:has-text("Inventario")');
  await esperar(1200);
  await page.click('button:has-text("Crear producto")');
  await esperar(700);
  await page.fill('input[placeholder="Nombre del producto"]', nombre);
  await page.fill('input[placeholder="Precio de venta"]', precio);
  await page.fill('input[placeholder="Stock mín."]', '3');
  await page.locator('section:visible button:has-text("Guardar")').first().click();
  await esperar(1500);
  expect(await leerDB(page, 'productos', (arr) => arr.length)).toBe(esperados);
}

async function comprar(page: Page, cantidad = '5', costo = '20') {
  await page.click('nav button:has-text("Compras")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto..."]', 'Papa');
  await esperar(1000);
  const dropItem = await page.$('.drop-item');
  if (dropItem) await dropItem.click();
  await esperar(800);
  await page.fill('input[placeholder="Cantidad"]', cantidad);
  await page.fill('input[placeholder="Costo por unidad"]', costo);
  await esperar(500);
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await esperar(800);
  // Caja insuficiente (capital inicial 0): confirmar para continuar.
  const confirmar = page.locator('.modal-box button:has-text("Confirmar")').filter({ visible: true }).first();
  if (await confirmar.isVisible().catch(() => false)) {
    await confirmar.click();
    await esperar(1500);
  }
}

async function toastCon(page: Page, texto: string) {
  await expect(page.locator('[data-sonner-toast]', { hasText: texto }).first()).toBeVisible({ timeout: 8000 });
}

test('C-P4 Compras: costo ∞ y costo 0 se rechazan; la compra válida se guarda', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  await crearProducto(page);

  await page.click('nav button:has-text("Compras")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto..."]', 'Papa');
  await esperar(1000);
  await page.locator('.drop-item').first().click();
  await esperar(800);
  await page.fill('input[placeholder="Cantidad"]', '5');

  await page.fill('input[placeholder="Costo por unidad"]', '1e999');
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await toastCon(page, 'Costo inválido');
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(0);

  await page.fill('input[placeholder="Costo por unidad"]', '0');
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await toastCon(page, 'El costo por unidad debe ser mayor que 0');
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(0);

  await page.fill('input[placeholder="Costo por unidad"]', '20');
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await esperar(800);
  const confirmar = page.locator('.modal-box button:has-text("Confirmar")').filter({ visible: true }).first();
  if (await confirmar.isVisible().catch(() => false)) {
    await confirmar.click();
    await esperar(1500);
  }
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(1);
  expect(await leerDB(page, 'compras', (arr) => (arr[0] as any).total)).toBe(100);
  expect(errores).toEqual([]);
});

test('C-P4 Gasto: monto ∞ se rechaza; el gasto válido se guarda', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);

  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Caja")');
  await esperar(1200);
  await page.locator('.card:has-text("Merma, gastos y arqueo") button:has-text("Registrar gasto")').click();
  await esperar(600);

  await page.selectOption('#ref-gasto select', 'Luz');
  await page.fill('#ref-gasto input[placeholder*="Concepto"]', 'Recibo prueba');
  await page.fill('#ref-gasto input[placeholder="Monto"]', '1e999');
  await page.locator('#ref-gasto button:has-text("Registrar gasto")').click();
  await toastCon(page, 'Monto inválido');
  expect(await leerDB(page, 'gastos', (arr) => arr.length)).toBe(0);

  await page.fill('#ref-gasto input[placeholder="Monto"]', '50');
  await page.locator('#ref-gasto button:has-text("Registrar gasto")').click();
  await esperar(1200);
  expect(await leerDB(page, 'gastos', (arr) => arr.length)).toBe(1);
  expect(errores).toEqual([]);
});

test('C-P4 Socio: porcentaje 101 se rechaza; el socio válido se guarda', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);

  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Caja")');
  await esperar(1200);

  await page.fill('#socio-nombre', 'Ana');
  await page.fill('#socio-porcentaje', '101');
  await page.fill('#socio-aporte', '1000');
  await page.locator('button.btn.pri:has-text("Agregar socio")').click();
  await toastCon(page, 'Porcentaje entre 0 y 100');
  expect(await leerDB(page, 'socios', (arr) => arr.length)).toBe(0);

  await page.fill('#socio-porcentaje', '50');
  await page.locator('button.btn.pri:has-text("Agregar socio")').click();
  await esperar(1200);
  expect(await leerDB(page, 'socios', (arr) => arr.length)).toBe(1);
  expect(errores).toEqual([]);
});

test('C-P5: el cobro ofrece fiado sin otro; el gasto ofrece otro sin fiado', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  await crearProducto(page);
  await comprar(page, '5', '20');

  // Gasto: 'Otro' sí, 'Fiado' no.
  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Caja")');
  await esperar(1200);
  await page.locator('.card:has-text("Merma, gastos y arqueo") button:has-text("Registrar gasto")').click();
  await esperar(600);
  const opcionesGasto = await page.locator('#gasto-metodo option').allTextContents();
  expect(opcionesGasto).toEqual(['Efectivo', 'Transferencia', 'Tarjeta', 'Otro']);

  // Cobro: 'Fiado' sí, 'Otro' no.
  await page.click('nav button:has-text("Ventas")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto por nombre o código..."]', 'Papa');
  await esperar(1000);
  await page.locator('.drop-item').first().click();
  await esperar(800);
  await page.locator('section:visible button:has-text("Cobrar venta")').first().click();
  await esperar(1200);
  const opcionesCobro = await page.locator('#cobro-metodo option').allTextContents();
  expect(opcionesCobro).toEqual(['Efectivo', 'Transferencia', 'Tarjeta', 'Fiado']);
  expect(errores).toEqual([]);
});

test('C-P6: la búsqueda de Ventas filtra por useUIStore y el chip del Dashboard filtra Inventario', async ({
  page,
}) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  await crearProducto(page, 'Papa Test', '8');
  await crearProducto(page, 'Café Molido', '10', 2);
  await comprar(page, '5', '20');

  // Ventas: la búsqueda deja solo el producto buscado.
  await page.click('nav button:has-text("Ventas")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto por nombre o código..."]', 'café');
  await esperar(1000);
  await expect(page.locator('.drop-item', { hasText: 'Café Molido' })).toHaveCount(1);
  await expect(page.locator('.drop-item', { hasText: 'Papa Test' })).toHaveCount(0);

  // Dashboard: el chip de agotados abre Inventario con el filtro puesto.
  await page.click('nav button:has-text("Dashboard")');
  await esperar(1200);
  const chip = page.locator('.alert-chip.alert-out');
  await expect(chip).toBeVisible();
  await chip.click();
  await esperar(1200);
  await expect(page.locator('text=Café Molido')).toBeVisible();
  expect(errores).toEqual([]);
});
