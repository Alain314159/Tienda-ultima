/**
 * E2E del lote r9 (B9 — Rendimiento) en Chromium real contra el preview
 * local (`npm run build` + `npx vite preview --port 4173 --strictPort` +
 * `BASE_URL=http://localhost:4173/Tienda-ultima/ npx playwright test tests/e2e-r9.spec.ts`).
 *
 * REN-E1: Inicio no carga gráficos (2026-12-22: viven en Resúmenes
 * bajo demanda; chart-vendor solo llega al tocar «Ver gráficos»).
 * Sin PDF ni escáner (retirados 2026-12-22): ningún chunk jspdf/zxing
 * se pide en toda la sesión.
 * REN-P2: sin sesión guardada no hay petición a supabase.co ni descarga
 * de supabase-vendor en los primeros segundos (la primera vuelta de
 * fondo espera ~30 s y no restaura sesión al arrancar).
 * REN-P5: el historial de Ventas muestra la más reciente primero
 * (orden único del store, sin re-orden en la vista).
 * REN-P6: Inventario (25 productos), Fiados pagados (21) y el
 * historial de movimientos de Caja (21 movimientos del dueño; sin
 * socios desde ADR-0016) muestran 20 y un «Mostrar más (N
 * restantes)» que revela el resto.
 */
import { test, expect } from '@playwright/test';
import type { Page, ConsoleMessage, Request } from '@playwright/test';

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

/** Peticiones con marca de tiempo desde el inicio de la página. */
function vigilarPeticiones(page: Page) {
  const inicio = Date.now();
  const peticiones: { url: string; ms: number }[] = [];
  page.on('request', (req: Request) => peticiones.push({ url: req.url(), ms: Date.now() - inicio }));
  return peticiones;
}

async function sembrarYRecargar(page: Page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    for (const db of dbs) if (db.name) indexedDB.deleteDatabase(db.name);
  });
  await esperar(500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  // Siembra directa en Dexie (la app ya creó la BD al arrancar): 25
  // productos con 1 lote cada uno (stock 8, valor 800), 3 ventas
  // desordenadas por fecha, 21 fiados pagados y 21 movimientos del
  // dueño (capital; ADR-0016: ya no hay socios).
  await page.evaluate(async () => {
    const abrir = () =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('TiendaProDB');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const poner = (db: IDBDatabase, store: string, rows: unknown[]) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        for (const row of rows) tx.objectStore(store).put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    const db = await abrir();
    const productos = Array.from({ length: 25 }, (_, i) => ({
      id: 'pr' + (i + 1),
      nombre: 'Prod ' + String(i + 1).padStart(2, '0'),
      precio: 200,
      stockMinimo: 3,
    }));
    const lotes = Array.from({ length: 25 }, (_, i) => ({
      id: 'lt' + (i + 1),
      productoId: 'pr' + (i + 1),
      fecha: '2026-12-01T10:00:00.000Z',
      cantidadInicial: 10,
      cantidadVendida: 2,
      costo: 100,
    }));
    const item = (productoId: string, nombre: string) => ({
      id: 'it-' + productoId,
      productoId,
      nombre,
      cantidad: 1,
      precio: 200,
      costo: 100,
      ganancia: 100,
    });
    // Las ventas van HOY a distintas horas: el período actual empieza
    // hoy a las 00:00 (config.periodoInicio por defecto) y las ventas
    // de días anteriores caen en «Anteriores al primer cierre», un
    // grupo colapsado que no renderiza sus filas. Con fecha de hoy las
    // tres están en «Período actual», en orden desc v2 > v3 > v1.
    const hoyA = (hora: number) => {
      const d = new Date();
      d.setHours(hora, 0, 0, 0);
      return d.toISOString();
    };
    const ventas = [
      { id: 'v1', fecha: hoyA(8), items: [item('pr1', 'Prod 01')], total: 200, ganancia: 100, metodoPago: 'efectivo' },
      { id: 'v2', fecha: hoyA(16), items: [item('pr2', 'Prod 02')], total: 200, ganancia: 100, metodoPago: 'efectivo' },
      { id: 'v3', fecha: hoyA(12), items: [item('pr3', 'Prod 03')], total: 200, ganancia: 100, metodoPago: 'efectivo' },
    ];
    const fiados = Array.from({ length: 21 }, (_, i) => ({
      id: 'f' + (i + 1),
      ventaId: 'v1',
      cliente: 'Cliente ' + String(i + 1).padStart(2, '0'),
      total: 100,
      abonado: 100,
      saldoPendiente: 0,
      fechaVenta: '2026-12-01T10:00:00.000Z',
      estado: 'pagado',
      abonos: [],
    }));
    const movimientos = Array.from({ length: 21 }, (_, i) => ({
      id: 'cap' + (i + 1),
      monto: 1000,
      nota: 'Movimiento ' + String(i + 1).padStart(2, '0'),
      fecha: '2026-12-01T10:00:00.000Z',
    }));
    await poner(db, 'productos', productos);
    await poner(db, 'lotes', lotes);
    await poner(db, 'ventas', ventas);
    await poner(db, 'fiados', fiados);
    await poner(db, 'capital', movimientos);
    db.close();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  await esperar(1500);
}

async function irMas(page: Page, nombre: string) {
  await page.locator('nav.nav button', { hasText: 'Más' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: nombre, exact: true }).click();
  await esperar(1200);
}

test('REN-E1/REN-P2: sin gráficos en Inicio; chart-vendor solo al pedirlos en Resúmenes', async ({ page }) => {
  const errores = vigilarErrores(page);
  const peticiones = vigilarPeticiones(page);
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  await esperar(2000);
  // Inicio diario sin gráficos: ni tarjetas ni vendor descargado.
  await expect(page.locator('.chart-wrap')).toHaveCount(0);
  let urls = peticiones.map((p) => p.url);
  expect(urls.some((u) => u.includes('chart-vendor'))).toBe(false);
  expect(urls.some((u) => u.includes('supabase-vendor'))).toBe(false);
  expect(urls.some((u) => u.includes('supabase.co'))).toBe(false);
  // En Resúmenes, bajo demanda: al tocar «Ver gráficos» llega el vendor.
  await irMas(page, 'Resúmenes');
  urls = peticiones.map((p) => p.url);
  expect(urls.some((u) => u.includes('chart-vendor'))).toBe(false);
  await page.getByRole('button', { name: 'Ver gráficos' }).click();
  await expect(page.locator('.chart-wrap canvas').first()).toBeVisible({ timeout: 30000 });
  urls = peticiones.map((p) => p.url);
  expect(urls.some((u) => u.includes('chart-vendor'))).toBe(true);
  expect(urls.some((u) => u.includes('jspdf'))).toBe(false);
  expect(urls.some((u) => u.includes('zxing'))).toBe(false);
  expect(errores).toEqual([]);
});

test('REN-P6: Inventario pagina 20/pág + «Mostrar más (5 restantes)»', async ({ page }) => {
  const errores = vigilarErrores(page);
  await sembrarYRecargar(page);
  await page.locator('nav.nav button', { hasText: 'Inventario' }).click();
  await esperar(1500);
  const grupos = page.locator('.inv-group');
  await expect(grupos).toHaveCount(20);
  // REN-P3: el stock y el valor que se ven son los del mapa (8 uds, $800).
  await expect(grupos.first()).toContainText('8');
  const botonMas = page.locator('.hist-mas button', { hasText: 'Mostrar más (5 restantes)' });
  await expect(botonMas).toBeVisible();
  await botonMas.click();
  await expect(page.locator('.inv-group')).toHaveCount(25);
  expect(errores).toEqual([]);
});

test('REN-P5: el historial de Ventas muestra la más reciente primero', async ({ page }) => {
  const errores = vigilarErrores(page);
  await sembrarYRecargar(page);
  await page.locator('nav.nav button', { hasText: 'Ventas' }).click();
  await esperar(1500);
  const ids = await page.locator('.hist-grupo .item[id^="ref-v"]').evaluateAll((els) => els.map((el) => el.id));
  expect(ids).toEqual(['ref-v2', 'ref-v3', 'ref-v1']);
  expect(errores).toEqual([]);
});

test('REN-P6: Fiados pagados pagina 20/pág + «Mostrar más (1 restantes)»', async ({ page }) => {
  const errores = vigilarErrores(page);
  await sembrarYRecargar(page);
  await page.locator('nav.nav button', { hasText: 'Fiados' }).click();
  await esperar(1200);
  const tarjeta = page.locator('div.card', { has: page.locator('h2', { hasText: 'Pagados' }) });
  await expect(tarjeta.locator('h2')).toContainText('Pagados (21)');
  await expect(tarjeta.locator('.item')).toHaveCount(20);
  const botonMas = tarjeta.locator('.hist-mas button', { hasText: 'Mostrar más (1 restantes)' });
  await expect(botonMas).toBeVisible();
  await botonMas.click();
  await expect(tarjeta.locator('.item')).toHaveCount(21);
  expect(errores).toEqual([]);
});

test('REN-P6: historial de movimientos pagina 20/pág + «Mostrar más (1 restantes)»', async ({ page }) => {
  const errores = vigilarErrores(page);
  await sembrarYRecargar(page);
  await irMas(page, 'Caja');
  // ADR-0016 (sin socios): el equivalente paginado es el historial
  // único de movimientos del dueño en Caja.
  const tarjeta = page.locator('div.card', { has: page.locator('h2', { hasText: 'Historial de movimientos' }) });
  await expect(tarjeta.locator('.item[id^="ref-cap"]')).toHaveCount(20);
  const botonMas = tarjeta.locator('.hist-mas button', { hasText: 'Mostrar más (1 restantes)' });
  await expect(botonMas).toBeVisible();
  await botonMas.click();
  await expect(tarjeta.locator('.item[id^="ref-cap"]')).toHaveCount(21);
  expect(errores).toEqual([]);
});

test('sin PDF ni escáner: Resúmenes sin «Exportar PDF» y Ventas sin «Escanear código»', async ({ page }) => {
  const errores = vigilarErrores(page);
  const peticiones = vigilarPeticiones(page);
  await sembrarYRecargar(page);
  await irMas(page, 'Resúmenes');
  await page.getByRole('button', { name: 'Ver cuadre por producto' }).click();
  await esperar(500);
  await expect(page.getByRole('button', { name: 'Exportar PDF' })).toHaveCount(0);
  await page.locator('nav.nav button', { hasText: 'Ventas' }).click();
  await esperar(1000);
  await expect(page.getByRole('button', { name: 'Escanear código' })).toHaveCount(0);
  const urls = peticiones.map((p) => p.url);
  expect(urls.some((u) => u.includes('jspdf'))).toBe(false);
  expect(urls.some((u) => u.includes('zxing'))).toBe(false);
  expect(urls.some((u) => u.includes('canvg'))).toBe(false);
  expect(errores).toEqual([]);
});
