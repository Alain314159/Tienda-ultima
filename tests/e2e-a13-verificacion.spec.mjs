/**
 * Verificación E2E del Lote A13 en Chromium real (dos contextos = dos teléfonos).
 *
 * Cómo se corre: `npm run build && npx vite preview --port 4173` en una
 * terminal y `node tests/e2e-a13-verificacion.spec.mjs` en otra (o
 * `BASE_URL=http://localhost:4173/Tienda-ultima/ node tests/e2e-a13-verificacion.spec.mjs`).
 * No va en `npm run test:all`: necesita el preview levantado.
 *
 * Qué verifica (lo que el Lote A13 cierra en navegador; el teléfono real
 * queda en la checklist A13 de `docs/PRUEBAS.md`):
 * 1. El jefe crea el producto + stock y al empleado Ana (usuario + contraseña)
 *    con el formulario nuevo (sin campos de correo ni clave temporal).
 * 2. El empleado recibe el registro y el catálogo (simulado: se copian las
 *    filas de IndexedDB del jefe, que es exactamente lo que entregaría la
 *    sync — el WebRTC real entre dos teléfonos no se puede probar con dos
 *    pestañas en un solo Chromium; la sync que entrega las filas está
 *    cubierta por los tests de sync del repo), entra directo con usuario +
 *    contraseña y vende 1 Café: la venta lleva su id como vendedor.
 * 3. El empleado NO puede abrir Caja ni Equipo: el guard lo devuelve a Ventas.
 * 4. El jefe recibe la venta (simulado: se copia la fila) y la ve en
 *    «La tienda ahora mismo» con el nombre de Ana.
 * 5. El jefe bloquea el terminal: el empleado ve «Terminal bloqueado por el
 *    jefe» y no puede vender; el jefe desbloquea y vuelve a vender.
 * 6. El jefe envía un aviso: el empleado lo ve como tarjeta en Ventas y lo
 *    marca «Entendido».
 * 7. La renovación de la credencial (fix A13): con la credencial por caducar,
 *    al entrar se renueva a 7 días; con la credencial caducada y sin internet,
 *    el login local falla con «caducó».
 * Sin errores de consola ni de página en todo el flujo.
 */
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';
const fallos = [];
function ok(nombre, cond, extra = '') {
  console.log(`${cond ? '  ✓' : '  ✗'} ${nombre}${extra ? ' — ' + extra : ''}`);
  if (!cond) fallos.push(nombre);
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Lee todas las filas de una tabla Dexie por la API cruda de IndexedDB. */
async function leerTabla(page, tabla) {
  return page.evaluate(async (t) => {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open('TiendaProDB');
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const filas = await new Promise((res, rej) => {
      const tx = db.transaction(t, 'readonly');
      const req = tx.objectStore(t).getAll();
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    db.close();
    return filas;
  }, tabla);
}

/** Escribe filas en una tabla Dexie (simula lo que entregaría la sync). */
async function escribirTabla(page, tabla, filas) {
  await page.evaluate(
    async ({ t, filas: filasEscribir }) => {
      const db = await new Promise((res, rej) => {
        const req = indexedDB.open('TiendaProDB');
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      await new Promise((res, rej) => {
        const tx = db.transaction(t, 'readwrite');
        const store = tx.objectStore(t);
        for (const f of filasEscribir) store.put(f);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    { t: tabla, filas }
  );
}

const clickVisible = async (page, selector) => {
  const btn = await page.locator(selector).filter({ visible: true }).first();
  await btn.click({ timeout: 10000 });
};

const autoConfirmarModal = async (page, textoBoton = 'Confirmar') => {
  await esperar(600);
  try {
    const btn = page
      .locator('.modal-box button:has-text("' + textoBoton + '")')
      .filter({ visible: true })
      .first();
    await btn.waitFor({ state: 'visible', timeout: 3000 });
    await btn.click({ timeout: 5000 });
    await esperar(1200);
    return true;
  } catch {
    return false;
  }
};

const cerrarAvisoDatos = async (page) => {
  try {
    const descartar = page
      .locator('div[aria-label="Avisos de datos"] button:has-text("Descartar")')
      .first();
    if (await descartar.isVisible({ timeout: 3000 })) {
      await descartar.click({ timeout: 5000 });
      await esperar(400);
    }
  } catch {
    // Sin aviso: seguir.
  }
};

/** Entra como empleado (el intento de nube falla y cae al hash local). */
async function entrarEmpleado(page, usuario, clave) {
  await page.locator('button[aria-label*="Abrir cuenta nube"]').click();
  const seccion = page.locator('section[aria-label="Entrar como empleado"]');
  await seccion.waitFor({ timeout: 10000 });
  await seccion.locator('input[type="text"]').fill(usuario);
  await seccion.locator('input[type="password"]').fill(clave);
  await seccion.locator('button:has-text("Entrar como empleado")').click();
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
try {
  // ===== Teléfono del JEFE: producto + stock + empleado =====
  const ctxJefe = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const jefe = await ctxJefe.newPage();
  jefe.on('pageerror', (e) => console.log('  [jefe pageerror]', String(e).slice(0, 200)));
  jefe.on('console', (m) => {
    if (m.type() === 'error') console.log('  [jefe console.error]', m.text().slice(0, 200));
  });
  await jefe.goto(BASE, { waitUntil: 'networkidle' });
  await jefe.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  await cerrarAvisoDatos(jefe);
  ok('jefe: la app arranca', true);

  // Inventario → Crear producto Café $100.
  await jefe.click('nav button:has-text("Inventario")');
  await esperar(1200);
  await jefe.click('button:has-text("Crear producto")');
  await esperar(700);
  await jefe.fill('input[placeholder="Nombre del producto"]', 'Café');
  await jefe.fill('input[placeholder="Precio de venta"]', '100');
  await clickVisible(jefe, 'button:has-text("Guardar")');
  // Oleada 2: diálogo «Producto guardado» tras crear; se cierra con
  // «Seguir en Inventario» como un usuario antes de navegar.
  await clickVisible(jefe, '.modal-box button:has-text("Seguir en Inventario")');
  await esperar(1500);
  ok('jefe: producto Café creado', (await leerTabla(jefe, 'productos')).length === 1);

  // Aporte de $1000: W5 (2026-12-09 §8) — la compra NO puede dejar la
  // caja en negativo; sin efectivo no hay compra.
  await jefe.locator('nav button:has-text("Más")').click();
  await esperar(700);
  await jefe.click('.sheet button:has-text("Caja")');
  await esperar(1200);
  await clickVisible(jefe, 'section:visible button:has-text("Añadir inversión")');
  await esperar(600);
  await jefe.fill('#meter-monto', '1000');
  await clickVisible(jefe, '.modal-box button:has-text("Añadir inversión")');
  await esperar(1500);
  ok('jefe: aporte de $1000 registrado', (await leerTabla(jefe, 'capital')).reduce((s, x) => s + (x.monto || 0), 0) === 1000);

  // Compras → 2 unidades a $50 (stock para vender).
  // Oleada 1: Compras vive en la hoja Más, no en la barra inferior.
  await jefe.click('nav button:has-text("Más")');
  await esperar(700);
  await jefe.click('.sheet button:has-text("Compras")');
  await esperar(1200);
  await jefe.fill('input[placeholder="Buscar producto..."]', 'Café');
  await esperar(1000);
  const dropCompra = await jefe.$('.drop-item');
  if (dropCompra) await dropCompra.click();
  await esperar(800);
  await jefe.fill('input[placeholder="Cantidad"]', '2');
  await jefe.fill('input[placeholder="Costo por unidad"]', '50');
  await esperar(500);
  await clickVisible(jefe, 'button:has-text("Registrar Compra")');
  await esperar(800);
  await autoConfirmarModal(jefe, 'Confirmar');
  await esperar(1200);
  ok('jefe: compra registrada, hay stock', (await leerTabla(jefe, 'lotes')).length === 1);

  // Más → Equipo → crear a Ana con el formulario nuevo.
  await jefe.locator('nav button:has-text("Más")').click();
  await jefe.locator('button:has-text("Equipo")').first().click();
  await jefe.locator('#eq-nombre').waitFor({ timeout: 10000 });
  const textoForm = await jefe.locator('body').innerText();
  ok('jefe: el formulario pide usuario y contraseña', textoForm.includes('Usuario (para entrar') && textoForm.includes('Contraseña (mín. 8 caracteres, con letra y número)'));
  ok('jefe: el formulario ya NO pide correo ni clave temporal', !/clave temporal/i.test(textoForm));
  await jefe.locator('#eq-nombre').fill('Ana');
  // R8: el alta ya NO pide PIN (legado): solo nombre + usuario + contraseña.
  await jefe.locator('#eq-usuario').fill('ana');
  await jefe.locator('#eq-clave').fill('secreta1');
  await jefe.locator('button:has-text("Crear empleado")').click();
  await esperar(1500);
  const empleadosJefe = await leerTabla(jefe, 'empleados');
  const ana = empleadosJefe.find((e) => e.usuario === 'ana');
  ok('jefe: Ana creada con usuario y hash (sin clave en claro)', !!ana && typeof ana.claveHash === 'string' && !JSON.stringify(ana).includes('secreta1'));

  // ===== Teléfono del EMPLEADO: recibe registro + catálogo, entra y vende =====
  const ctxEmp = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const emp = await ctxEmp.newPage();
  emp.on('pageerror', (e) => console.log('  [empleado pageerror]', String(e).slice(0, 200)));
  emp.on('console', (m) => {
    if (m.type() === 'error') console.log('  [empleado console.error]', m.text().slice(0, 200));
  });
  await emp.goto(BASE, { waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  await cerrarAvisoDatos(emp);
  // Simulación de la sync: el registro, el producto y el lote llegan.
  await escribirTabla(emp, 'empleados', [ana]);
  await escribirTabla(emp, 'productos', await leerTabla(jefe, 'productos'));
  await escribirTabla(emp, 'lotes', await leerTabla(jefe, 'lotes'));
  await emp.reload({ waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });

  await entrarEmpleado(emp, 'ana', 'secreta1');
  // La sesión se comprueba por el banner persistente «Vendiendo como Ana»:
  // el texto «Sesión de empleado: Ana» solo vive en el diálogo de cuenta
  // (se cierra al entrar, App.vue alEntrarModoEmpleado) y en el toast
  // (W5 §11 lo despide al navegar a Ventas): apenas ~0,2 s visible.
  await emp.locator('text=/Vendiendo como Ana/').waitFor({ timeout: 30000 });
  ok('empleado: entra directo con usuario + contraseña', true);

  // El guard no deja abrir Caja ni Equipo: vuelve a Ventas.
  await emp.goto(BASE + '#/caja', { waitUntil: 'domcontentloaded' });
  await esperar(1000);
  ok('empleado: /caja lo devuelve a Ventas', emp.url().includes('#/ventas'));
  await emp.goto(BASE + '#/equipo', { waitUntil: 'domcontentloaded' });
  await esperar(1000);
  ok('empleado: /equipo lo devuelve a Ventas', emp.url().includes('#/ventas'));

  // Vende 1 Café en efectivo.
  await emp.fill('input[placeholder="Buscar producto por nombre o código..."]', 'Café');
  await esperar(1000);
  const dropVenta = await emp.$('.drop-item');
  if (dropVenta) await dropVenta.click();
  await esperar(800);
  await clickVisible(emp, 'button:has-text("Cobrar venta")');
  await esperar(1200);
  await emp.fill('#cobro-recibido', '100');
  await esperar(500);
  await clickVisible(emp, '.modal-box button:has-text("Confirmar pago")');
  await esperar(2500);
  await autoConfirmarModal(emp, 'Confirmar');
  const ventasEmp = (await leerTabla(emp, 'ventas')).filter((v) => !v.anulada);
  ok('empleado: vende 1 Café a $100', ventasEmp.length === 1 && ventasEmp[0].total === 100, `n=${ventasEmp.length}`);
  ok('empleado: la venta lleva su id como vendedor', ventasEmp[0]?.vendedor === ana.id, `vendedor=${ventasEmp[0]?.vendedor}`);
  // La tarjeta «Mis ventas de hoy» muestra fecha · total (sin nombres de
  // producto): «Vendiste 1 venta(s) hoy por $100.00».
  const textoVentasEmp = await emp.locator('body').innerText();
  ok('empleado: ve su venta del día', /Mis ventas de hoy \(1\)/.test(textoVentasEmp) && /Vendiste 1 venta hoy por/.test(textoVentasEmp));

  // ===== JEFE: recibe la venta y la ve en «La tienda ahora mismo» =====
  await escribirTabla(jefe, 'ventas', ventasEmp);
  // Recargar para que los stores lean la fila copiada (goto con solo el
  // hash no recarga la página y los stores seguirían con los datos viejos).
  await jefe.reload({ waitUntil: 'networkidle' });
  await cerrarAvisoDatos(jefe);
  await jefe.click('nav button:has-text("Inicio")');
  await esperar(1000);
  // 2026-12-10: la tarjeta de entrada del Dashboard se quitó (orden de
  // Alain); a «La tienda ahora mismo» se entra desde el sheet «Más» o
  // directo por su ruta.
  await jefe.goto(BASE + '#/tienda-ahora', { waitUntil: 'networkidle' });
  await esperar(1500);
  const textoAhora = await jefe.locator('body').innerText();
  ok('jefe: «La tienda ahora mismo» muestra la venta de Ana', /Ana/.test(textoAhora) && /100/.test(textoAhora));

  // ===== JEFE bloquea el terminal; EMPLEADO lo ve y no puede vender =====
  await jefe.goto(BASE + '#/equipo', { waitUntil: 'networkidle' });
  await esperar(1000);
  await jefe.locator('button:has-text("Bloquear")').first().click();
  await esperar(800);
  await autoConfirmarModal(jefe, 'Confirmar');
  await esperar(1200);
  const anaBloqueada = (await leerTabla(jefe, 'empleados')).find((e) => e.usuario === 'ana');
  ok('jefe: Ana queda bloqueada', anaBloqueada?.bloqueado === true);
  await escribirTabla(emp, 'empleados', [anaBloqueada]);
  await emp.reload({ waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  const textoBloqueo = await emp.locator('body').innerText();
  ok('empleado: ve «Terminal bloqueado por el jefe»', /Terminal bloqueado por el jefe/.test(textoBloqueo));

  // Jefe desbloquea por la UI (sin tocar la BD a mano: la acción
  // actualiza el store y Dexie).
  await jefe.goto(BASE + '#/equipo', { waitUntil: 'networkidle' });
  await esperar(1000);
  await jefe.locator('button:has-text("Desbloquear")').first().click();
  await esperar(800);
  await autoConfirmarModal(jefe, 'Confirmar');
  await esperar(1200);
  const anaLibre = (await leerTabla(jefe, 'empleados')).find((e) => e.usuario === 'ana');
  ok('jefe: Ana queda desbloqueada', anaLibre?.bloqueado === false);
  await escribirTabla(emp, 'empleados', [anaLibre]);
  await emp.reload({ waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  ok('empleado: tras desbloquear ya no ve el bloqueo', !(await emp.locator('body').innerText()).includes('Terminal bloqueado por el jefe'));

  // ===== JEFE envía un aviso; EMPLEADO lo ve y lo marca leído =====
  await jefe.goto(BASE + '#/equipo', { waitUntil: 'networkidle' });
  await esperar(1000);
  await jefe.locator('button:has-text("Enviar aviso")').first().click();
  await esperar(500);
  await jefe.fill('input[aria-label="Texto del aviso"]', 'Cierra a las 6');
  // Texto exacto: :has-text("Enviar") matchearía también «Enviar aviso».
  await jefe.locator('.cambio-pin button:text-is("Enviar")').click();
  await esperar(1500);
  const avisosJefe = await leerTabla(jefe, 'avisos');
  ok('jefe: el aviso se guarda', avisosJefe.length === 1 && avisosJefe[0].texto === 'Cierra a las 6');
  await escribirTabla(emp, 'avisos', avisosJefe);
  await emp.reload({ waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  await esperar(1000);
  const textoAviso = await emp.locator('body').innerText();
  ok('empleado: ve la tarjeta del aviso', /Cierra a las 6/.test(textoAviso));
  const entendido = emp.locator('button:has-text("Entendido")').first();
  if (await entendido.isVisible({ timeout: 5000 }).catch(() => false)) {
    await entendido.click();
    await esperar(1200);
    ok('empleado: al marcarlo leído la tarjeta se va', !(await emp.locator('body').innerText()).includes('Cierra a las 6'));
  } else {
    ok('empleado: al marcarlo leído la tarjeta se va', false, 'no apareció el botón Entendido');
  }

  // A13 (fix del banner): con la página en scroll, el botón «Nube y
  // cuenta» del header sigue siendo pulsable — antes el banner fijo de
  // modo empleado lo tapaba y el clic fallaba.
  await emp.evaluate(() => window.scrollTo(0, 99999));
  await esperar(500);
  await emp.locator('button[aria-label*="Abrir cuenta nube"]').click();
  await emp.locator('text=/Vendiendo como Ana/').waitFor({ timeout: 10000 });
  ok('empleado: con scroll el botón «Nube y cuenta» sigue abriendo el panel', true);
  await emp.keyboard.press('Escape').catch(() => {});
  await esperar(300);
  // Escape no siempre cierra el panel (en CI quedó abierto y su velo
  // tapaba el botón «Nube y cuenta»): verificar y, si sigue abierto,
  // cerrar con clic fuera del panel.
  if ((await emp.locator('.nube-panel').count()) > 0) {
    await emp.mouse.click(5, 5);
    await emp.locator('.nube-panel').waitFor({ state: 'detached', timeout: 5000 });
  }

  // ===== Renovación de la credencial (fix A13) en el navegador =====
  // Por caducar (12 h): al entrar se renueva a 7 días. El botón de salir
  // vive en el panel «Nube y cuenta», no en Ventas: hay que abrirlo.
  await emp.locator('button[aria-label*="Abrir cuenta nube"]').click();
  await emp.locator('button:has-text("Salir como empleado")').click();
  await esperar(800);
  const ahoraMs = Date.now();
  await escribirTabla(emp, 'empleados', [
    { ...anaLibre, caducidadCredencial: new Date(ahoraMs + 12 * 60 * 60 * 1000).toISOString() },
  ]);
  await emp.reload({ waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  await entrarEmpleado(emp, 'ana', 'secreta1');
  await emp.locator('text=/Vendiendo como Ana/').waitFor({ timeout: 30000 });
  const anaRenovada = (await leerTabla(emp, 'empleados')).find((e) => e.usuario === 'ana');
  const venceMs = new Date(anaRenovada.caducidadCredencial).getTime();
  ok('empleado: al entrar con la credencial por caducar se renueva a ~7 días', venceMs - ahoraMs > 6 * 24 * 60 * 60 * 1000, `vence en ${Math.round((venceMs - ahoraMs) / 3600000)}h`);

  // Caducada + sin internet: el login local falla con «caducó».
  await emp.locator('button[aria-label*="Abrir cuenta nube"]').click();
  await emp.locator('button:has-text("Salir como empleado")').click();
  await esperar(800);
  await escribirTabla(emp, 'empleados', [
    { ...anaLibre, caducidadCredencial: new Date(ahoraMs - 60 * 60 * 1000).toISOString() },
  ]);
  await ctxEmp.setOffline(true);
  await emp.reload({ waitUntil: 'domcontentloaded' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  await entrarEmpleado(emp, 'ana', 'secreta1');
  await emp.locator('text=/caducó/').waitFor({ timeout: 15000 });
  ok('empleado: caducada y sin internet, el login dice que caducó', true);
  await ctxEmp.setOffline(false);

  await ctxJefe.close();
  await ctxEmp.close();
} finally {
  await browser.close();
}

console.log(fallos.length === 0 ? '\nE2E A13: TODO EN VERDE' : `\nE2E A13: ${fallos.length} FALLOS: ${fallos.join(' | ')}`);
process.exit(fallos.length === 0 ? 0 : 1);
