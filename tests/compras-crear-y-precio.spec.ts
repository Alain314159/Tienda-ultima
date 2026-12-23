/**
 * E2E (2026-12-22) de las dos mejoras de Compras en Chromium real
 * contra el preview local (`npm run build && npm run preview` +
 * `npx playwright test tests/compras-crear-y-precio.spec.ts`):
 * A) buscar sin resultado → crear el producto (nombre precargado, sin
 *    stock ni coste) → el flujo vuelve solo a la compra y se completa.
 * B) en la compra, modificar el precio de venta sin perder cantidad
 *    ni costo tecleados; el precio nuevo queda guardado y visible.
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

const leerDB = (page: Page, store: string, fn: (arr: unknown[]) => unknown) =>
  page.evaluate(
    async ({ store: nombreStore, fnStr }: { store: string; fnStr: string }) => {
      const fnEval = eval('(' + fnStr + ')');
      const dbReq = indexedDB.open('TiendaProDB');
      return new Promise((resolve) => {
        dbReq.onsuccess = () => {
          const db = dbReq.result;
          const tx = db.transaction(nombreStore, 'readonly');
          const req = tx.objectStore(nombreStore).getAll();
          req.onsuccess = () => resolve(fnEval(req.result));
        };
      });
    },
    { store, fnStr: fn.toString() }
  );

// La compra no puede dejar la caja en negativo: se aporta como usuario.
async function aportar(page: Page, monto = '1000') {
  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Caja")');
  await esperar(1200);
  await page.locator('section:visible button:has-text("Añadir inversión")').first().click();
  await esperar(600);
  await page.fill('#meter-monto', monto);
  await page.locator('.modal-box button:has-text("Añadir inversión")').filter({ visible: true }).first().click();
  await esperar(1200);
}

test('A) Compras: buscar sin resultado → crear → compra completada', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  await aportar(page);

  // Oleada 1: Compras vive en la hoja Más, no en la barra inferior.
  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Compras")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto..."]', 'Yogur natural');
  await expect(page.getByText('Sin coincidencias')).toBeVisible();
  await page.getByRole('button', { name: 'Crear «Yogur natural»' }).click();

  // Formulario de producto existente, nombre precargado, sin stock/coste.
  await expect(page.locator('#prod-nombre')).toHaveValue('Yogur natural', { timeout: 10000 });
  await expect(page.locator('input[placeholder="Cantidad"]')).toHaveCount(0);
  await expect(page.locator('input[placeholder="Costo por unidad"]')).toHaveCount(0);
  await page.fill('#prod-precio', '300');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();

  // Al guardar vuelve solo a la compra, sin diálogo intermedio.
  await expect(page.locator('#compra-cantidad')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Registrar compra de este producto')).toHaveCount(0);
  await expect(page.locator('section:visible')).toContainText('Yogur natural');
  await expect(page.locator('section:visible')).toContainText('$300.00');
  expect(await leerDB(page, 'productos', (arr) => arr.length)).toBe(1);
  expect(await leerDB(page, 'lotes', (arr) => arr.length)).toBe(0);

  await page.fill('#compra-cantidad', '4');
  await page.fill('#compra-costo', '50');
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await esperar(1500);
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(1);
  expect(await leerDB(page, 'compras', (arr) => (arr[0] as { total?: unknown }).total)).toBe(200);
  expect(await leerDB(page, 'lotes', (arr) => (arr[0] as { cantidadInicial?: unknown }).cantidadInicial)).toBe(4);
  await expect(page.locator('section:visible')).toContainText('Yogur natural');
  expect(errores).toEqual([]);
});

test('B) Compras: cambiar el precio de venta sin perder cantidad ni costo', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);

  // Producto existente creado por la vía normal de Inventario.
  await page.click('nav button:has-text("Inventario")');
  await esperar(1200);
  await page.click('button:has-text("Crear producto")');
  await esperar(700);
  await page.fill('#prod-nombre', 'Aceite');
  await page.fill('#prod-precio', '200');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.locator('.modal-box button:has-text("Seguir en Inventario")').filter({ visible: true }).first().click();
  await esperar(1000);
  await aportar(page);

  // Oleada 1: Compras vive en la hoja Más, no en la barra inferior.
  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Compras")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto..."]', 'Aceite');
  await esperar(800);
  await page.locator('.drop-item').first().click();
  await expect(page.locator('section:visible')).toContainText('Precio de venta');
  await expect(page.locator('section:visible')).toContainText('$200.00');

  await page.fill('#compra-cantidad', '10');
  await page.fill('#compra-costo', '2');
  await page.getByRole('button', { name: 'Modificar precio de venta' }).click();
  await expect(page.locator('#compra-precio-venta')).toHaveValue('200');
  await page.fill('#compra-precio-venta', '250');
  await page.getByRole('button', { name: 'Guardar precio' }).click();

  // Precio guardado y visible; cantidad y costo intactos.
  await expect(page.locator('section:visible')).toContainText('$250.00', { timeout: 10000 });
  await expect(page.locator('#compra-cantidad')).toHaveValue('10');
  await expect(page.locator('#compra-costo')).toHaveValue('2');
  expect(await leerDB(page, 'productos', (arr) => (arr[0] as { precio?: unknown }).precio)).toBe(250);

  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await esperar(1500);
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(1);
  expect(await leerDB(page, 'compras', (arr) => (arr[0] as { total?: unknown }).total)).toBe(20);
  expect(errores).toEqual([]);
});
