/**
 * E2E de la zona RESPALDO-UI (Z4-02/03) en Chromium real contra el
 * preview local (`npm run build` + `npm run preview`, puerto 4173):
 *
 * - Ajustes → Datos y seguridad distingue «Copia en este teléfono» de
 *   «Copia fuera» y dice que la nube es un espejo.
 * - «Comprobar un respaldo» valida un archivo y muestra qué contiene
 *   sin restaurar nada.
 * - Exportar en plano descarga un archivo con fecha y hora en el
 *   nombre (dos exports el mismo día no se pisan).
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';

async function abrirDatosSeguridad(page: Page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  await page.locator('nav button', { hasText: 'Más' }).click();
  await page.locator('.sheet button', { hasText: 'Ajustes' }).click();
  await page.locator('button[data-menu="datos"]').click();
  await expect(page.locator('[data-seccion="datos"]')).toBeVisible();
}

test('etiquetas copia en este teléfono / copia fuera y nube espejo', async ({ page }) => {
  await abrirDatosSeguridad(page);
  await expect(page.locator('[data-copia-en-telefono]')).toContainText('Copia en este teléfono:');
  await expect(page.locator('[data-copia-fuera]')).toContainText('Copia fuera:');
  await expect(page.locator('[data-seccion="datos"]')).toContainText('La nube es un espejo');
  await expect(page.locator('button[data-accion="comprobar-respaldo"]')).toBeVisible();
});

test('comprobar un respaldo válido informa sin restaurar', async ({ page }) => {
  await abrirDatosSeguridad(page);
  const respaldo = {
    version: 17,
    fecha: '2026-12-20T10:00:00.000Z',
    cfg: { nombre: 'Tienda E2E' },
    productos: [{ id: 'p1', nombre: 'Café', precio: 100, stockMinimo: 1 }],
    lotes: [],
    ventas: [],
    compras: [],
    ajustes: [],
    arqueos: [],
    movCaja: [],
    cierres: [],
    capital: [],
    retiros: [],
    socios: [],
    distribuciones: [],
    gastos: [],
    asientos: [],
    pasivos: [],
    auditorias: [],
    fiados: [],
    clientes: [],
  };
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('button[data-accion="comprobar-respaldo"]').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'respaldo-tienda-2026-12-20-100000.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(respaldo)),
  });
  const resultado = page.locator('[data-comprobacion]');
  await expect(resultado).toBeVisible({ timeout: 15000 });
  await expect(resultado).toContainText('Respaldo válido');
  await expect(resultado).toContainText('Tienda E2E');
  await expect(resultado).toContainText('1 productos');
  await expect(resultado).toContainText('No se restauró nada');
});

test('exportar en plano descarga con fecha y hora en el nombre', async ({ page }) => {
  await abrirDatosSeguridad(page);
  await page.locator('[data-seccion="datos"] button', { hasText: 'Copia fuera' }).first().click();
  const descargaPromise = page.waitForEvent('download', { timeout: 20000 });
  await page.locator('[data-seccion="datos"] button', { hasText: 'Sin cifrar' }).click();
  const descarga = await descargaPromise;
  expect(descarga.suggestedFilename()).toMatch(/^respaldo-tienda-\d{4}-\d{2}-\d{2}-\d{6}\.json$/);
});
