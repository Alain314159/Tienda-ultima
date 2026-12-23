/**
 * E2E del respaldo en web (hallazgos 3 y 4 de la prueba en dos pestañas
 * 2026-12-09) en Chromium real contra el preview local
 * (`npm run build` + `npm run preview`, puerto 4173).
 *
 * - Hallazgo 3: «Backup ahora» decía que el respaldo estaba creado pero
 *   la lista seguía en «Sin backups todavía» y «Restaurar el más
 *   reciente» desactivado; Ajustes decía que había un respaldo mientras
 *   «Ver respaldos» decía que no había ninguno. Aquí se verifica el flujo
 *   completo en web: crear → listar → restaurar, y que Ajustes y el
 *   panel no se contradigan.
 * - Hallazgo 4: al pulsar «Importar datos» no apareció ningún selector
 *   de archivo en el navegador de pruebas. Aquí se verifica en Chromium
 *   real que el clic abre el selector (`filechooser`) y que la
 *   importación de un respaldo real generado por la exportación
 *   reemplaza los datos de extremo a extremo.
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';

async function abrirApp(page: Page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
}

async function limpiarBD(page: Page) {
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    for (const db of dbs) {
      if (db.name) indexedDB.deleteDatabase(db.name);
    }
    localStorage.clear();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20000 });
  // La BD se limpió a propósito: descartar el aviso de posible pérdida
  // de datos (H-E1) si aparece, como haría un usuario.
  try {
    const descartar = page.locator('div[aria-label="Avisos de datos"] button:has-text("Descartar")').first();
    if (await descartar.isVisible({ timeout: 3000 })) await descartar.click({ timeout: 5000 });
  } catch {
    // Sin aviso: seguir.
  }
}

async function nombresProductos(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const req = indexedDB.open('TiendaProDB');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('productos')) return resolve([]);
          const tx = db.transaction('productos', 'readonly');
          const getAll = tx.objectStore('productos').getAll();
          getAll.onsuccess = () => resolve((getAll.result as Array<{ nombre?: string }>).map((p) => p.nombre ?? ''));
          getAll.onerror = () => resolve([]);
        };
        req.onerror = () => resolve([]);
      })
  );
}

async function crearProducto(page: Page, nombre: string, precio: string) {
  await page.locator('nav button:has-text("Inventario")').click();
  await page.locator('button:has-text("Crear producto")').first().click();
  await page.fill('input[placeholder="Nombre del producto"]', nombre);
  await page.fill('input[placeholder="Precio de venta"]', precio);
  await page.locator('.modal-box button:has-text("Guardar")').filter({ visible: true }).first().click();
  // Oleada 2: diálogo «Producto guardado» tras crear; se cierra con
  // «Seguir en Inventario» como un usuario antes de navegar.
  await page.locator('.modal-box button:has-text("Seguir en Inventario")').filter({ visible: true }).first().click();
  // La app normaliza el nombre al guardar (primera en mayúscula, resto
  // en minúscula: «Cafe E2E» queda «Cafe e2e»).
  const esperado = nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase();
  await expect.poll(() => nombresProductos(page), { timeout: 15000 }).toContain(esperado);
}

async function abrirDatos(page: Page) {
  // Ajustes puede abrir ya en Datos (la sección persiste entre
  // aperturas): en ese caso no hay menú que pulsar.
  if (
    await page
      .locator('[data-seccion="datos"]')
      .isVisible()
      .catch(() => false)
  )
    return;
  await page.locator('button[aria-label="Ajustes"]').click();
  // isVisible() no espera: sin esperar al modal, en CI rápido el menú
  // aún no existía y se saltaba el clic. Esperar a menú o sección.
  const menu = page.locator('button[data-menu="datos"]');
  const seccion = page.locator('[data-seccion="datos"]');
  await expect(menu.or(seccion)).toBeVisible({ timeout: 10000 });
  if (await menu.isVisible().catch(() => false)) await menu.click();
  await expect(seccion).toBeVisible({ timeout: 10000 });
}

async function confirmarModal(page: Page) {
  const btn = page.locator('.modal-box button:has-text("Confirmar")').filter({ visible: true }).first();
  await btn.waitFor({ state: 'visible', timeout: 10000 });
  await btn.click({ timeout: 5000 });
}

async function cerrarAjustes(page: Page) {
  // Volver al menú (si estamos en una sección) y pulsar Cerrar. La
  // sección Datos no tiene botón «Cerrar» (solo «‹ Volver»): no se puede
  // condicionar el cierre a ver «Cerrar» antes de volver al menú.
  // Si Ajustes ya está cerrado, no hay nada que hacer.
  const volver = page.locator('.modal-box button:has-text("‹ Volver")').filter({ visible: true }).first();
  if (await volver.isVisible({ timeout: 2000 }).catch(() => false)) await volver.click();
  const cerrar = page.locator('.modal-box button:text-is("Cerrar")').filter({ visible: true }).first();
  if (await cerrar.isVisible({ timeout: 2000 }).catch(() => false)) await cerrar.click();
}

test('respaldo web: importar un export real reemplaza los datos (hallazgo 4)', async ({ page }) => {
  const errores: string[] = [];
  page.on('pageerror', (err: Error) => errores.push('pageerror: ' + err.message));

  await abrirApp(page);
  await limpiarBD(page);

  // 1. Un producto y un export real (sin cifrar) de la app.
  await crearProducto(page, 'Cafe e2e', '160');
  await abrirDatos(page);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tienda-e2e-'));
  const rutaRespaldo = path.join(tmp, 'respaldo-e2e.json');
  await page
    .locator('.modal-box button:has-text("Sacar una copia fuera del teléfono")')
    .filter({ visible: true })
    .first()
    .click();
  const descarga = page.waitForEvent('download', { timeout: 15000 });
  await page.locator('.modal-box button:has-text("Sin cifrar")').filter({ visible: true }).first().click();
  await (await descarga).saveAs(rutaRespaldo);
  const exportado = JSON.parse(fs.readFileSync(rutaRespaldo, 'utf-8')) as { productos?: Array<{ nombre?: string }> };
  expect(exportado.productos?.map((p) => p.nombre)).toContain('Cafe e2e');

  // 2. Un segundo producto DESPUÉS del export: la importación debe
  // hacerlo desaparecer (los datos se reemplazan por los del archivo).
  await cerrarAjustes(page);
  await crearProducto(page, 'Azucar e2e', '80');

  // 3. «Importar datos» ABRE el selector de archivos en Chromium real
  // (hallazgo 4: en el navegador de pruebas no apareció ninguno).
  await abrirDatos(page);
  const selector = page.waitForEvent('filechooser', { timeout: 10000 });
  await page.locator('.modal-box button:has-text("Importar datos")').filter({ visible: true }).first().click();
  const chooser = await selector;
  await chooser.setFiles(rutaRespaldo);

  // 4. Confirmar la importación y verificar el reemplazo real.
  await expect(page.getByRole('alertdialog', { name: 'Importar datos' })).toBeVisible({ timeout: 10000 });
  await confirmarModal(page);
  await expect.poll(() => nombresProductos(page), { timeout: 30000 }).toEqual(expect.arrayContaining(['Cafe e2e']));
  await expect.poll(() => nombresProductos(page), { timeout: 30000 }).not.toContain('Azucar e2e');

  // 5. Ajustes ya no dice «ninguno todavía»: hay respaldo.
  // Los datos cambian en IndexedDB antes de que ejecutarImport termine
  // de cerrar Ajustes: esperar a que se cierre antes de reabrirlo.
  await expect(page.locator('[data-seccion="datos"]')).toHaveCount(0, { timeout: 15000 });
  await abrirDatos(page);
  await expect(page.locator('[data-seccion="datos"]', { hasText: 'Copia en este teléfono:' })).toBeVisible();
  expect(await page.locator('[data-seccion="datos"]').innerText()).not.toContain('ninguno todavía');

  expect(errores).toEqual([]);
});

test('respaldo web: Guardar copia ahora → lista → restaurar el más reciente (hallazgo 3)', async ({ page }) => {
  const errores: string[] = [];
  page.on('pageerror', (err: Error) => errores.push('pageerror: ' + err.message));

  await abrirApp(page);
  await limpiarBD(page);

  await crearProducto(page, 'Cafe e2e', '160');
  await abrirDatos(page);
  await page.locator('.modal-box button:has-text("Ver respaldos")').filter({ visible: true }).first().click();
  const panel = page.locator('.modal-box', { hasText: 'Copia en este teléfono' });
  await expect(panel).toBeVisible({ timeout: 10000 });

  // «Backup ahora»: se crea Y aparece en la lista (antes la lista se
  // quedaba en «Sin backups todavía»). El nombre del creado sale en el
  // mensaje: esa misma fila debe existir en la lista.
  await panel.locator('button:has-text("Guardar copia ahora")').click();
  const creado = panel.locator('text=Copia guardada en este teléfono:');
  await expect(creado).toBeVisible({ timeout: 15000 });
  const nombreCreado = (await creado.innerText()).replace('Copia guardada en este teléfono:', '').trim();
  expect(nombreCreado).toMatch(/^backup-\d{4}-\d{2}-\d{2}-\d{6}\.json\.gz$/);
  // La lista muestra fecha + etiqueta honesta (Z4-09), no el nombre de
  // archivo; el nombre sí aparece en «Último backup».
  await expect(panel.locator('text=' + nombreCreado).first()).toBeVisible({ timeout: 15000 });
  await expect(panel.locator('small', { hasText: 'Copia en este teléfono' }).first()).toBeVisible({
    timeout: 15000,
  });
  await expect(panel.locator('text=Sin copias todavía')).toHaveCount(0);
  await expect(panel.locator('button:has-text("Restaurar el más reciente")')).toBeEnabled();
  // La copia en archivo sigue siendo posible desde cada entrada.
  const descarga = page.waitForEvent('download', { timeout: 15000 });
  await panel.locator('button:has-text("Descargar")').first().click();
  const archivo = await descarga;
  expect(archivo.suggestedFilename()).toMatch(/^backup-.*\.json$/);

  // Un producto creado DESPUÉS del backup debe desaparecer al restaurar.
  await panel.locator('button[aria-label="Cerrar"]').click();
  await cerrarAjustes(page);
  await crearProducto(page, 'Miel e2e', '50');
  await abrirDatos(page);
  await page.locator('.modal-box button:has-text("Ver respaldos")').filter({ visible: true }).first().click();
  const panel2 = page.locator('.modal-box', { hasText: 'Copia en este teléfono' });
  await expect(panel2).toBeVisible({ timeout: 10000 });
  await panel2.locator('button:has-text("Restaurar el más reciente")').click();
  await expect(page.getByRole('alertdialog', { name: 'Restaurar copia de este teléfono' })).toBeVisible({
    timeout: 10000,
  });
  await confirmarModal(page);
  await expect.poll(() => nombresProductos(page), { timeout: 30000 }).not.toContain('Miel e2e');
  await expect.poll(() => nombresProductos(page), { timeout: 30000 }).toContain('Cafe e2e');
  await expect(panel2.locator('text=Copia restaurada')).toBeVisible({ timeout: 15000 });

  // Ajustes y el panel dicen lo mismo: hay respaldo, no «ninguno».
  await panel2.locator('button[aria-label="Cerrar"]').click();
  await abrirDatos(page);
  expect(await page.locator('[data-seccion="datos"]').innerText()).not.toContain('ninguno todavía');

  expect(errores).toEqual([]);
});
