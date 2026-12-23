/**
 * E2E del lote r15 (B15 — Código problemas) en Chromium real contra el
 * preview local (`npm run preview` + `npx playwright test tests/e2e-r15.spec.ts`).
 *
 * C-P4: los formularios migrados a validar() rechazan en el navegador
 * real con los mensajes del schema (porcentaje fuera de rango, costo
 * 0) y los válidos se guardan por el camino real (DOM → Dexie).
 * OJO: un <input type="number"> de Chromium NO admite '1e999': el
 * navegador lo sanitiza a vacío antes de que Vue lo lea, así que el
 * mensaje 'Costo inválido'/'Monto inválido' del schema para ∞ solo es
 * alcanzable a nivel unitario (cubierto en tests/lote-r15.test.js);
 * en E2E se comprueba que ese valor no se guarda y que dispara la
 * regla de negocio (costo/monto > 0).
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

async function crearProducto(page: Page, nombre = 'Papa Test', precio = '8', esperados = 1) {
  await page.click('nav button:has-text("Inventario")');
  await esperar(1200);
  await page.click('button:has-text("Crear producto")');
  await esperar(700);
  await page.fill('input[placeholder="Nombre del producto"]', nombre);
  await page.fill('input[placeholder="Precio de venta"]', precio);
  // Producto corto (UX 2026-12-22): el stock mínimo vive plegado.
  await page.locator('.modal-box summary:has-text("Más datos")').first().click();
  await esperar(300);
  await page.fill('input[placeholder="Stock mín."]', '3');
  await page.locator('.modal-box button:has-text("Guardar")').filter({ visible: true }).first().click();
  // Oleada 2: diálogo «Producto guardado» tras crear; se cierra con
  // «Seguir en Inventario» como un usuario antes de navegar.
  await page.locator('.modal-box button:has-text("Seguir en Inventario")').filter({ visible: true }).first().click();
  await esperar(1500);
  expect(await leerDB(page, 'productos', (arr) => arr.length)).toBe(esperados);
}

// W5: la compra no puede dejar la caja en negativo; sin aporte la app
// la rechaza con toast (antes pedía confirmar). Se aporta como un usuario.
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

async function comprar(page: Page, cantidad = '5', costo = '20', buscar = 'Papa') {
  await aportar(page);
  // Oleada 1: Compras vive en la hoja Más, no en la barra inferior.
  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Compras")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto..."]', buscar);
  await esperar(1000);
  const dropItem = await page.$('.drop-item');
  if (dropItem) await dropItem.click();
  await esperar(800);
  await page.fill('input[placeholder="Cantidad"]', cantidad);
  await page.fill('input[placeholder="Costo por unidad"]', costo);
  await esperar(500);
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await esperar(800);
  // Oleada 2 compras: costo >= precio pide «Comprar igual», no «Confirmar».
  const confirmar = page
    .locator('.modal-box button')
    .filter({ hasText: /Comprar igual|Confirmar/, visible: true })
    .first();
  if (await confirmar.isVisible().catch(() => false)) {
    await confirmar.click();
    await esperar(1500);
  }
}

async function toastCon(page: Page, texto: string) {
  await expect(page.locator('[data-sonner-toast]', { hasText: texto }).first()).toBeVisible({ timeout: 8000 });
}

test('C-P4 Compras: costo ∞ (el navegador lo vacía) y costo 0 se rechazan; la compra válida se guarda', async ({
  page,
}) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  await crearProducto(page);
  await aportar(page);

  // Oleada 1: Compras vive en la hoja Más, no en la barra inferior.
  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Compras")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto..."]', 'Papa');
  await esperar(1000);
  await page.locator('.drop-item').first().click();
  await esperar(800);
  await page.fill('input[placeholder="Cantidad"]', '5');

  // Chromium sanitiza '1e999' a vacío en un input number: nunca llega ∞
  // al schema; la compra se rechaza por la regla E11 (costo > 0).
  await page.fill('input[placeholder="Costo por unidad"]', '1e999');
  await expect(page.locator('input[placeholder="Costo por unidad"]')).toHaveValue('');
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await toastCon(page, 'El costo por unidad debe ser mayor que 0');
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(0);

  await page.fill('input[placeholder="Costo por unidad"]', '0');
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await toastCon(page, 'El costo por unidad debe ser mayor que 0');
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(0);

  await page.fill('input[placeholder="Costo por unidad"]', '20');
  await page.locator('section:visible button:has-text("Registrar compra")').first().click();
  await esperar(800);
  // Oleada 2 compras: costo >= precio pide «Comprar igual», no «Confirmar».
  const confirmar = page
    .locator('.modal-box button')
    .filter({ hasText: /Comprar igual|Confirmar/, visible: true })
    .first();
  if (await confirmar.isVisible().catch(() => false)) {
    await confirmar.click();
    await esperar(1500);
  }
  expect(await leerDB(page, 'compras', (arr) => arr.length)).toBe(1);
  expect(await leerDB(page, 'compras', (arr) => (arr[0] as { total?: unknown }).total)).toBe(100);
  expect(errores).toEqual([]);
});

test('C-P4 Gasto: monto ∞ (el navegador lo vacía) se rechaza; el gasto válido se guarda', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  // Auditoría 26: un gasto que sale de caja no puede dejarla negativa
  // (mismo criterio que compra/retiro). Sin saldo, el gasto válido de
  // $50 se rechaza con «No hay suficiente en caja», así que se aporta
  // primero como un usuario (aportar deja la vista en Caja).
  await aportar(page);

  await page.locator('.card:has-text("Merma, gastos y arqueo") button:has-text("Registrar gasto")').click();
  await esperar(600);

  // Gasto corto (UX 2026-12-22): la categoría vive plegada en «Más datos».
  await page.locator('#ref-gasto summary:has-text("Más datos")').click();
  await esperar(300);
  await page.selectOption('#ref-gasto select', 'Luz');
  await page.fill('#ref-gasto input[placeholder*="Concepto"]', 'Recibo prueba');
  // Igual que en Compras: Chromium vacía '1e999' en el input number.
  await page.fill('#ref-gasto input[placeholder="Monto"]', '1e999');
  await expect(page.locator('#ref-gasto input[placeholder="Monto"]')).toHaveValue('');
  await page.locator('#ref-gasto button:has-text("Registrar gasto")').click();
  await toastCon(page, 'Monto debe ser > 0');
  expect(await leerDB(page, 'gastos', (arr) => arr.length)).toBe(0);

  await page.fill('#ref-gasto input[placeholder="Monto"]', '50');
  await page.locator('#ref-gasto button:has-text("Registrar gasto")').click();
  await esperar(1200);
  expect(await leerDB(page, 'gastos', (arr) => arr.length)).toBe(1);
  expect(errores).toEqual([]);
});

test('Sin socios (ADR-0016): Caja no crea socios y ofrece meter/sacar dinero', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);

  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Caja")');
  await esperar(1200);

  await expect(page.locator('section:visible')).toContainText('Movimiento del dueño');
  await expect(page.locator('section:visible button:has-text("Añadir inversión")').first()).toBeVisible();
  await expect(page.locator('section:visible button:has-text("Retirar ganancias")').first()).toBeVisible();
  await expect(page.locator('#socio-nombre')).toHaveCount(0);
  expect(await leerDB(page, 'socios', (arr) => arr.length)).toBe(0);
  expect(errores).toEqual([]);
});

test('C-P5: solo efectivo (ADR-0014): el cobro ofrece efectivo y fiado; el gasto, solo efectivo', async ({ page }) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  await crearProducto(page);
  // Costo 4 < precio 8: sin pérdida, 'Cobrar venta' abre el modal de
  // cobro directo (con costo 20 saldría antes el diálogo de pérdida).
  await comprar(page, '5', '4');

  // Gasto: solo efectivo (ADR-0014); ni transferencia/tarjeta ni fiado.
  await page.click('nav button:has-text("Más")');
  await esperar(700);
  await page.click('.sheet button:has-text("Caja")');
  await esperar(1200);
  await page.locator('.card:has-text("Merma, gastos y arqueo") button:has-text("Registrar gasto")').click();
  await esperar(600);
  // Sin selector de método: solo efectivo y no se ofrece otro
  // (recorte/UX 2026-12-22).
  await expect(page.locator('#gasto-metodo')).toHaveCount(0);

  // Cobro: efectivo y fiado; nada más.
  await page.click('nav button:has-text("Ventas")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto por nombre o código..."]', 'Papa');
  await esperar(1000);
  await page.locator('.drop-item').first().click();
  await esperar(800);
  await page.locator('section:visible button:has-text("Cobrar venta")').first().click();
  await esperar(1200);
  await expect(page.locator('[data-metodo]')).toHaveCount(2);
  const opcionesCobro = await page.locator('[data-metodo]').allTextContents();
  expect(opcionesCobro).toEqual(['Efectivo', 'Fiado']);
  expect(errores).toEqual([]);
});

test('C-P6: la búsqueda de Ventas filtra por useUIStore y el chip del Dashboard filtra Inventario', async ({
  page,
}) => {
  const errores = vigilarErrores(page);
  await abrirAppLimpia(page);
  await crearProducto(page, 'Papa Test', '8');
  await crearProducto(page, 'Café Molido', '10', 2);
  await crearProducto(page, 'Yuca Test', '6', 3);
  // Café y Papa con stock (para que la búsqueda de Ventas los liste);
  // Yuca sin comprar queda agotada (para el chip del Dashboard).
  await comprar(page, '5', '20', 'Papa');
  await comprar(page, '5', '20', 'Café');

  // Ventas: la búsqueda deja solo el producto buscado.
  await page.click('nav button:has-text("Ventas")');
  await esperar(1200);
  await page.fill('input[placeholder="Buscar producto por nombre o código..."]', 'café');
  await esperar(1000);
  await expect(page.locator('.drop-item', { hasText: 'Café Molido' })).toHaveCount(1);
  await expect(page.locator('.drop-item', { hasText: 'Papa Test' })).toHaveCount(0);

  // Dashboard (botón "Inicio" en la navegación inferior): el chip de
  // agotados abre Inventario con el filtro puesto.
  await page.click('nav button:has-text("Inicio")');
  await esperar(1200);
  const chip = page.locator('.fila-alerta-stock button').first();
  await expect(chip).toBeVisible();
  await chip.click();
  await esperar(1200);
  await expect(page.locator('text=Yuca Test')).toBeVisible();
  await expect(page.locator('text=Papa Test')).toHaveCount(0);
  expect(errores).toEqual([]);
});
