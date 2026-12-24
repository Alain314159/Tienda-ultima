/**
 * Densidad de Inicio/cabecera/nav en Chromium real (2026-12-24):
 * mismo diseño anterior, pero a 390 px la cabecera, el balance, las
 * tarjetas del período, la tabla de Hoy y la barra inferior ya no
 * son enormes; los accesos siguen grandes (48 px) sin ser enormes,
 * todo objetivo tocable mide >= 44 px, la fecha de la última sync
 * se ve en el chip y a fuente 2x nada desborda en horizontal.
 *
 * Se siembran en IndexedDB la fecha de sync y dos productos (uno
 * agotado y uno bajo) para que existan el chip con fecha y las
 * alertas de stock. Se corre con el preview levantado:
 * `npx playwright test tests/inicio-densidad.spec.ts`.
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('./#/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('TiendaProDB');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['config', 'productos', 'lotes'], 'readwrite');
      tx.objectStore('config').put({ key: 'ultimaSyncNube', value: new Date().toISOString() });
      tx.objectStore('productos').put({ id: 'densidad-agotado', nombre: 'Agotado', stockMinimo: 5, archivado: 0 });
      tx.objectStore('productos').put({ id: 'densidad-bajo', nombre: 'Bajo', stockMinimo: 5, archivado: 0 });
      tx.objectStore('lotes').put({
        id: 'densidad-lote',
        productoId: 'densidad-bajo',
        compraId: 'densidad-compra',
        fecha: new Date().toISOString(),
        cantidad: 2,
        cantidadInicial: 2,
        costoUnitario: 1,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.inicio .balance')).toBeVisible({ timeout: 20_000 });
  const puerta = page.locator('button:has-text("Iniciar sin efectivo")');
  if (await puerta.count()) await puerta.first().click();
  await expect(page.locator('.inicio .alert-chip')).toHaveCount(2, { timeout: 20_000 });
});

async function medir(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const caja = (s: string) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height, left: r.left, right: r.right };
    };
    const cajas = (s: string) =>
      [...document.querySelectorAll(s)].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          etiqueta: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || '',
          width: r.width,
          height: r.height,
          left: r.left,
          right: r.right,
        };
      });
    return {
      ancho: window.innerWidth,
      scrollW: document.documentElement.scrollWidth,
      cabecera: caja('header.header'),
      nav: caja('nav.nav'),
      balance: caja('.inicio .balance'),
      stats: cajas('.inicio .grid2 .stat'),
      accesos: cajas('.inicio .quick-row .btn'),
      alertas: cajas('.inicio .alert-chip'),
      sacos: cajas('.inicio .balance .saco'),
      botonesCabecera: cajas('header.header button'),
      botonesNav: cajas('nav.nav button'),
      syncTexto: document.querySelector('.sync-ind')?.textContent?.trim() || '',
      hoy: [...document.querySelectorAll('.inicio .card')].map((el) => el.getBoundingClientRect().height),
    };
  });
}

test('Inicio a 390 px: compacto, táctil >= 44 y fecha de sync visible', async ({ page }) => {
  const m = await medir(page);
  // Antes: cabecera 120, nav 66, balance 266, período 95, Hoy 278.
  expect(m.cabecera!.height).toBeLessThanOrEqual(112);
  expect(m.nav!.height).toBeLessThanOrEqual(60);
  expect(m.balance!.height).toBeLessThanOrEqual(205);
  for (const s of m.stats) expect(s.height).toBeLessThanOrEqual(78);
  expect(Math.max(...m.hoy)).toBeLessThanOrEqual(255);
  // Accesos grandes pero no enormes.
  for (const a of m.accesos) {
    expect(a.height, a.etiqueta).toBeGreaterThanOrEqual(48);
    expect(a.height, a.etiqueta).toBeLessThanOrEqual(56);
  }
  for (const b of [...m.botonesCabecera, ...m.botonesNav, ...m.alertas, ...m.sacos]) {
    expect(b.height, b.etiqueta).toBeGreaterThanOrEqual(44);
    expect(b.width, b.etiqueta).toBeGreaterThanOrEqual(44);
    expect(b.left, b.etiqueta).toBeGreaterThanOrEqual(0);
    expect(b.right, b.etiqueta).toBeLessThanOrEqual(m.ancho + 1);
  }
  // La fecha de la última sync va en el chip, visible.
  expect(m.syncTexto).toMatch(/hoy \d{1,2}:\d{2}/);
  expect(m.scrollW).toBeLessThanOrEqual(m.ancho + 1);
});

test('Inicio a fuente 2x en 390 px: sin desborde y fecha de sync visible', async ({ page }) => {
  await page.evaluate(() => document.documentElement.style.setProperty('--font-scale', '2'));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const m = await medir(page);
  expect(m.scrollW).toBeLessThanOrEqual(m.ancho + 1);
  expect(m.cabecera!.height).toBeLessThan(200);
  expect(m.syncTexto).toMatch(/hoy \d{1,2}:\d{2}/);
  for (const b of [...m.botonesCabecera, ...m.botonesNav, ...m.accesos, ...m.alertas, ...m.sacos]) {
    expect(b.height, b.etiqueta).toBeGreaterThanOrEqual(44);
    expect(b.left, b.etiqueta).toBeGreaterThanOrEqual(0);
    expect(b.right, b.etiqueta).toBeLessThanOrEqual(m.ancho + 1);
  }
  for (const s of [m.balance!, ...m.stats]) {
    expect(s.left).toBeGreaterThanOrEqual(0);
    expect(s.right).toBeLessThanOrEqual(m.ancho + 1);
  }
});
