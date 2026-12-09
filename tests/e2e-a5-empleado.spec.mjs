/**
 * Prueba E2E del Lote A5 en Chromium real (dos contextos = dos teléfonos).
 *
 * Cómo se corre: `npm run build && npx vite preview --port 4173` en una
 * terminal y `node tests/e2e-a5-empleado.spec.mjs` en otra (o
 * `BASE_URL=http://localhost:4173/Tienda-ultima/ node tests/e2e-a5-empleado.spec.mjs`).
 * No va en `npm run test:all`: necesita el preview levantado.
 *
 * Jefe: crea al empleado Ana (usuario ana, contraseña secreta1) en Equipo.
 * Empleado: recibe el registro (simulado: se copia la fila de IndexedDB
 * del jefe, que es exactamente lo que entregaría el emparejamiento
 * SyncWifi por la red local — el emparejamiento WebRTC real entre dos
 * teléfonos no se puede probar con dos pestañas en un solo Chromium sin
 * dos dispositivos físicos; la sync que entrega la fila está cubierta
 * por los tests de sync del repo) y entra con usuario + contraseña,
 * primero mal (error en español) y luego bien (sesión del día + vínculo
 * pendiente). Después se corta la red y la sesión sigue ahí.
 *
 * Rediseño login directo (2026-12-07, ver ADR-0013): el jefe NO tiene
 * sesión de nube en este E2E, así que la cuenta de Ana NO se crea en la
 * nube al crearla (queda pendiente) y el empleado entra en local (el
 * intento de nube falla y cae al hash local). El formulario de entrar
 * como empleado SIEMPRE se ve (ya no depende de tener empleados en el
 * teléfono). Los logins esperan el resultado con `waitFor` (no con
 * sueño fijo): el intento de nube puede tardar hasta 15 s si la red
 * cuelga.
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

const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
try {
  // ===== Teléfono del JEFE =====
  const ctxJefe = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const jefe = await ctxJefe.newPage();
  jefe.on('pageerror', (e) => console.log('  [jefe pageerror]', String(e).slice(0, 200)));
  await jefe.goto(BASE, { waitUntil: 'networkidle' });
  await jefe.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  ok('jefe: la app arranca', true);

  // Más → Equipo (el botón «Más» es el de la barra inferior, no los del dashboard).
  await jefe.locator('nav button:has-text("Más")').click();
  await jefe.locator('button:has-text("Equipo")').first().click();
  await jefe.locator('#eq-nombre').waitFor({ timeout: 10000 });
  ok('jefe: llega a Equipo', true);

  await jefe.locator('#eq-nombre').fill('Ana');
  // R8: el alta ya NO pide PIN (legado).
  await jefe.locator('#eq-usuario').fill('ana');
  await jefe.locator('#eq-clave').fill('secreta1');
  await jefe.locator('button:has-text("Crear empleado")').click();
  await esperar(1200);
  const textoEquipo = await jefe.locator('body').innerText();
  ok('jefe: el empleado aparece con @ana', textoEquipo.includes('@ana'));
  ok('jefe: la invitación muestra el usuario', textoEquipo.includes('@ana'));

  const empleados = await leerTabla(jefe, 'empleados');
  const ana = empleados.find((e) => e.usuario === 'ana');
  ok('jefe: la fila del empleado está en Dexie', !!ana, ana ? `id=${ana.id}` : '');
  ok('jefe: la contraseña NO está en claro en Dexie', ana && !JSON.stringify(ana).includes('secreta1'));
  ok('jefe: el PIN NO está en claro en Dexie', ana && !JSON.stringify(ana).includes('1234'));
  ok('jefe: la fila trae usuario y hash de clave (sin cuentaId: el correo ya es solo el usuario)', ana && ana.usuario === 'ana' && typeof ana.claveHash === 'string' && !ana.cuentaId);

  // ===== Teléfono del EMPLEADO =====
  const ctxEmp = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const emp = await ctxEmp.newPage();
  emp.on('pageerror', (e) => console.log('  [empleado pageerror]', String(e).slice(0, 200)));
  await emp.goto(BASE, { waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  // Simulación del emparejamiento: la fila llega por sync.
  await escribirTabla(emp, 'empleados', [ana]);
  await emp.reload({ waitUntil: 'networkidle' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });

  // Abrir «Nube y cuenta» desde el indicador del header.
  await emp.locator('button[aria-label*="Abrir cuenta nube"]').click();
  const seccionEmp = emp.locator('section[aria-label="Entrar como empleado"]');
  await seccionEmp.waitFor({ timeout: 10000 });
  ok('empleado: ve el formulario de entrar como empleado', true);

  // Contraseña mala → error en español, sin sesión. El login directo
  // intenta la nube primero (falla: la cuenta no existe) y cae al hash
  // local, así que se espera el error con margen (hasta 30 s).
  await seccionEmp.locator('input[type="text"]').fill('ana');
  await seccionEmp.locator('input[type="password"]').fill('mala99');
  await seccionEmp.locator('button:has-text("Entrar como empleado")').click();
  await emp.locator('text=/quedan 4 intentos/').waitFor({ timeout: 30000 });
  const textoError = await emp.locator('body').innerText();
  ok('empleado: clave mala muestra el error en español', /quedan 4 intentos/.test(textoError));

  // Contraseña buena → sesión del día + vínculo pendiente. La sesión se
  // comprueba por el banner persistente «Vendiendo como Ana»: el texto
  // «Sesión de empleado: Ana» solo vive ~0,2 s (el diálogo se cierra al
  // entrar y W5 §11 despide el toast al navegar a Ventas).
  await seccionEmp.locator('input[type="password"]').fill('secreta1');
  await seccionEmp.locator('button:has-text("Entrar como empleado")').click();
  await emp.locator('text=/Vendiendo como Ana/').waitFor({ timeout: 30000 });
  // Al entrar en modo empleado el panel «Nube y cuenta» se cierra y la
  // app va a Ventas (alEntrarModoEmpleado, Lote A6): la sesión y el
  // vínculo solo se ven reabriendo el panel desde el indicador.
  await emp.locator('button[aria-label*="Abrir cuenta nube"]').click();
  const seccionSesion = emp.locator('section[aria-label="Sesión de empleado"]');
  await seccionSesion.waitFor({ timeout: 10000 });
  const textoSesion = await seccionSesion.innerText();
  ok('empleado: entra y ve su sesión', /Sesión de empleado:\s*Ana\s*\(@ana\)/.test(textoSesion));
  ok('empleado: el vínculo está pendiente (sin internet no se crea la cuenta)', /Cuenta pendiente de vincular/.test(textoSesion));

  // Sin internet la sesión sigue ahí (sesión del día en localStorage).
  // La recarga offline solo la sirve el service worker: el registro es
  // diferido (requestIdleCallback en main.ts), así que se espera a que
  // el SW controle la página antes de cortar internet; sin esta espera
  // la recarga falla con ERR_INTERNET_DISCONNECTED según la carga.
  await emp.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 });
  await ctxEmp.setOffline(true);
  await emp.reload({ waitUntil: 'domcontentloaded' });
  await emp.locator('text=Ventas').first().waitFor({ timeout: 15000 });
  await emp.locator('button[aria-label*="Abrir cuenta nube"]').click();
  // REND-96: CuentaNube es perezoso (defineAsyncComponent): el panel
  // tarda un instante en cargar tras el clic, así que se espera al texto
  // de la sesión con waitFor en vez de un sueño fijo de 800 ms (que
  // fallaba 1 de 3 veces).
  await emp.locator('text=/Sesión de empleado:\\s*Ana/').waitFor({ timeout: 15000 });
  const textoOffline = await emp.locator('body').innerText();
  ok('empleado: sin internet la sesión del día sigue vigente', /Sesión de empleado:\s*Ana/.test(textoOffline));
  await ctxEmp.setOffline(false);

  // Salir como empleado cierra la sesión local.
  await emp.locator('button:has-text("Salir como empleado")').click();
  // REND-96: igual que arriba — esperar al formulario con waitFor, no
  // con sueño fijo (el panel perezoso compite con el esperar(800)).
  await emp.locator('text=/¿Eres empleado de una tienda\\?/').waitFor({ timeout: 15000 });
  const textoSalida = await emp.locator('body').innerText();
  ok('empleado: al salir vuelve el formulario de entrada', /¿Eres empleado de una tienda\?/.test(textoSalida));

  await ctxJefe.close();
  await ctxEmp.close();
} finally {
  await browser.close();
}

console.log(fallos.length === 0 ? '\nE2E A5: TODO EN VERDE' : `\nE2E A5: ${fallos.length} FALLOS: ${fallos.join(' | ')}`);
process.exit(fallos.length === 0 ? 0 : 1);
