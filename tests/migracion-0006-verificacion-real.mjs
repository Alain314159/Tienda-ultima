/**
 * Verificación REAL de la migración 0006 (revisión final, lote FIX-G)
 * contra el proyecto Gestion-tienda-pro (chstqhjoizljlpgehdkn).
 *
 * NO lo corre Vitest: es un script manual con usuarios de prueba que se
 * crean para la verificación y se borran después. Se corre con:
 *
 *   CONFIRM_REAL_PROJECT=1 node tests/migracion-0006-verificacion-real.mjs
 *
 * Sin CONFIRM_REAL_PROJECT=1 no hace nada (para que nadie lo ejecute por
 * accidente en CI o en otro proyecto).
 *
 * Requisito: la 0006 tiene que estar APLICADA (autorizada por Alain).
 * El script lo comprueba primero: si `sync_empujar_detalle` no existe,
 * la 0006 no está aplicada y el script se detiene con un error claro.
 *
 * Los casos (revisión final, R6 E2/P1/M1, R2 P4):
 *  (1) `sync_empujar_detalle` existe y devuelve los rechazados con
 *      motivo por contenido (la 0005 sigue intacta, ahora visible);
 *  (2) intento de secuestro rechazado: agregar a un dueño con datos da
 *      'miembro-con-tienda-propia', y un empleado no puede agregar a
 *      nadie ('solo-dueno');
 *  (3) `salir_de_tienda()`: el empleado abandona su tienda (deja de ver
 *      al instante) y el jefe puede volver a agregarlo (re-activación);
 *  (4) cerrojo por rol en la subida: el empleado sube ventas y avisos
 *      (permitidas) pero no productos (rechazada con motivo, sin
 *      abortar el lote, y la fila no se guarda);
 *  (5) `sync_empujar` sigue devolviendo solo el entero (contrato
 *      intacto, app vieja y nueva);
 *  (6) latido: anónimo da 401 y autenticado da 200 (R6 M1; el flujo
 *      del keep-alive de GitHub se verifica aparte con curl y JWT real);
 *  (7) regreso de la 0003/0004/0005: aislamiento por tienda y lectura
 *      directa sin membresía;
 *  (8-9) Realtime en vivo (los 2 casos de la 0005, en versión compacta);
 *  (10) revocación: el miembro revocado deja de ver al instante
 *      (tirón y lectura directa).
 *
 * Realtime: si el websocket no conecta desde la red donde se corre el
 * script (en la VM de desarrollo no conecta: timeout 15 s, cierre
 * 1006), los casos de Realtime se marcan SKIPPED (no fallan) y el resto
 * sigue. Los casos RPC/directos son obligatorios. Para verificar
 * Realtime de verdad, correr desde una red donde el websocket funcione.
 *
 * Limpieza: los usuarios de prueba se crean con correo `prueba-a13-*` y
 * las filas con `registro_id` `a13-*`. El script NO puede borrar usuarios
 * Auth con la clave publicable: al final (también si algo falla) imprime
 * el SQL exacto para borrarlos por Management API (`supabase.py query`)
 * y sale con código distinto de cero si quedó algo por limpiar. Las
 * filas de `miembros_tienda` caen en cascada al borrar el usuario.
 * (La limpieza real se hizo con la Auth Admin API + Management API;
 * ver el informe de aplicación en docs/SINCRONIZACION.md.)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.CONFIRM_REAL_PROJECT !== '1') {
  console.log('Sin CONFIRM_REAL_PROJECT=1 no hago nada. Para verificar contra el proyecto real:');
  console.log('  CONFIRM_REAL_PROJECT=1 node tests/migracion-0006-verificacion-real.mjs');
  process.exit(0);
}

// La URL y la clave publicable son públicas: viven en src/sync/config.ts.
const config = readFileSync(join(RAIZ, 'src/sync/config.ts'), 'utf8');
const URL = /URL_NUBE = '([^']+)'/.exec(config)?.[1];
const ANON = /CLAVE_PUBLICA_NUBE = '([^']+)'/.exec(config)?.[1];
if (!URL || !ANON) throw new Error('No se pudo leer URL_NUBE / CLAVE_PUBLICA_NUBE de src/sync/config.ts');

const SUFIJO = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const PREFIJO_CORREO = 'prueba-a13-';
const PREFIJO_FILA = 'a13-';
const CLAVE = `Prueba-A13-${SUFIJO}!`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cliente() {
  return createClient(URL, ANON, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function crearUsuario(rol) {
  const email = `${PREFIJO_CORREO}${rol}-${SUFIJO}@example.com`;
  const c = cliente();
  const { data, error } = await c.auth.signUp({ email, password: CLAVE });
  if (error) throw new Error(`signUp ${rol}: ${error.message}`);
  if (!data.user) throw new Error(`signUp ${rol}: sin usuario (¿confirmación por correo activa?)`);
  if (!data.session) throw new Error(`signUp ${rol}: sin sesión (la confirmación tiene que estar desactivada)`);
  return { rol, email, id: data.user.id, client: c };
}

function fila(tabla, id, datos, extra = {}) {
  return { tabla, id, dispositivo: `a13-${SUFIJO}`, ts: Date.now() - 1000, datos: { id, ...datos }, ...extra };
}

function ventaValida(id) {
  return fila('ventas', id, {
    fecha: '2026-12-01',
    total: 200,
    ganancia: 60,
    items: [{ nombre: 'Café', precio: 100, cantidad: 2, costo: 70, ganancia: 60 }],
  });
}

async function empujar(c, filas) {
  const { data, error } = await c.rpc('sync_empujar', { filas });
  if (error) throw new Error(`sync_empujar: ${error.message}`);
  return data;
}

async function empujarDetalle(c, filas) {
  const { data, error } = await c.rpc('sync_empujar_detalle', { filas });
  if (error) throw new Error(`sync_empujar_detalle: ${error.message}`);
  return data;
}

async function tirar(c, desde = 0, limite = 5000) {
  const { data, error } = await c.rpc('sync_tirar', { desde, limite });
  if (error) throw new Error(`sync_tirar: ${error.message}`);
  return (data ?? []).filter((f) => (f.registro_id ?? '').startsWith(PREFIJO_FILA));
}

async function leerDirecto(c) {
  const { data, error } = await c.from('sync_registros').select('tabla,registro_id');
  if (error) throw new Error(`lectura directa: ${error.message} (código ${error.code})`);
  return (data ?? []).filter((f) => f.registro_id.startsWith(PREFIJO_FILA));
}

async function latidoHttp(token) {
  const res = await fetch(`${URL}/rest/v1/rpc/sync_latido`, {
    method: 'POST',
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  return res.status;
}

function suscribir(c, recogidos) {
  return new Promise((resolve, reject) => {
    const canal = c
      .channel(`a13-${SUFIJO}-${Math.random().toString(36).slice(2, 6)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sync_registros' }, (p) => {
        recogidos.push(p.new);
      })
      .subscribe((estado) => {
        if (estado === 'SUBSCRIBED') resolve(canal);
        if (estado === 'CHANNEL_ERROR' || estado === 'TIMED_OUT') {
          reject(new Error(`suscripción Realtime: ${estado}`));
        }
      });
    setTimeout(() => reject(new Error('suscripción Realtime: sin SUBSCRIBED en 30 s')), 30000);
  });
}

const resultados = [];
function caso(numero, nombre, pasa, detalle) {
  resultados.push({ numero, nombre, pasa });
  console.log(`${pasa ? 'PASS' : 'FAIL'}  caso ${numero}: ${nombre}${detalle ? ` — ${detalle}` : ''}`);
}
function casoSaltado(numero, nombre, detalle) {
  resultados.push({ numero, nombre, pasa: null });
  console.log(`SKIP  caso ${numero}: ${nombre}${detalle ? ` — ${detalle}` : ''}`);
}

const limpiezaSQL = [
  `-- Borrar filas de prueba y usuarios de prueba de la verificación 0006 (${SUFIJO}):`,
  `delete from public.sync_registros where registro_id like '${PREFIJO_FILA}%';`,
  `delete from auth.users where email like '${PREFIJO_CORREO}%';`,
].join('\n');

let dueno;
let dueno2;
let empleado;
let nadie;
try {
  console.log(`Verificación 0006 contra ${URL} (sufijo ${SUFIJO})`);
  dueno = await crearUsuario('dueno');
  dueno2 = await crearUsuario('dueno2');
  empleado = await crearUsuario('empleado');
  nadie = await crearUsuario('nadie');
  console.log('Usuarios de prueba creados (4).');

  // 0. La 0006 tiene que estar aplicada: `sync_empujar_detalle` existe.
  //    Si la RPC no existe, PostgREST devuelve 404.
  let sonda;
  try {
    sonda = await empujarDetalle(dueno.client, []);
  } catch (e) {
    throw new Error(
      'la 0006 NO está aplicada: `sync_empujar_detalle` no existe ' +
        `(${e.message}). Aplica la migración 0006 con autorización de Alain y vuelve a correr.`
    );
  }
  console.log(`Sonda: la 0006 está aplicada (sync_empujar_detalle responde: ${JSON.stringify(sonda)}).`);

  // Datos previos: el dueño y el dueño2 tienen filas (tiendas con datos).
  const ventaDueno = ventaValida(`${PREFIJO_FILA}${SUFIJO}-v-dueno`);
  const ventaDueno2 = ventaValida(`${PREFIJO_FILA}${SUFIJO}-v-dueno2`);
  await empujar(dueno.client, [ventaDueno]);
  await empujar(dueno2.client, [ventaDueno2]);
  const arqueoDueno = fila('arqueos', `${PREFIJO_FILA}${SUFIJO}-a-dueno`, {
    fecha: '2026-12-01',
    cajaSistema: 500,
    cajaFisica: 500,
    billetes: { 100: 5 },
  });
  await empujar(dueno.client, [arqueoDueno]);

  // El dueño agrega al empleado a SU tienda (flujo legítimo).
  const { error: errorMiembro } = await dueno.client.rpc('agregar_miembro', { miembro: empleado.id });
  if (errorMiembro) throw new Error(`agregar_miembro: ${errorMiembro.message}`);

  // 1. sync_empujar_detalle devuelve los rechazados con motivo (contenido, 0005).
  const gastoInvalido = fila('gastos', `${PREFIJO_FILA}${SUFIJO}-bad-neg`, { fecha: '2026-11-10', monto: -1 });
  const control1 = fila('productos', `${PREFIJO_FILA}${SUFIJO}-ctl1`, { nombre: 'Control', precio: 1 });
  const detalle1 = await empujarDetalle(dueno.client, [gastoInvalido, control1]);
  const rechazadoContenido = (detalle1.rechazadas ?? []).find((r) => r.id === gastoInvalido.id);
  caso(
    1,
    'sync_empujar_detalle devuelve los rechazados con motivo (contenido, 0005 intacta)',
    detalle1.aceptadas === 1 && rechazadoContenido?.tabla === 'gastos' && typeof rechazadoContenido?.motivo === 'string' && rechazadoContenido.motivo.length > 0,
    `aceptadas=${detalle1.aceptadas}; rechazadas=${JSON.stringify(detalle1.rechazadas)}`
  );

  // 2. Secuestro rechazado: agregar a un dueño con datos, y un empleado
  //    que intenta agregar a alguien.
  const { error: errorSecuestro } = await dueno.client.rpc('agregar_miembro', { miembro: dueno2.id });
  const { error: errorSoloDueno } = await empleado.client.rpc('agregar_miembro', { miembro: nadie.id });
  caso(
    2,
    "secuestro rechazado ('miembro-con-tienda-propia') y empleado que no puede agregar ('solo-dueno')",
    (errorSecuestro?.message ?? '').includes('miembro-con-tienda-propia') &&
      (errorSoloDueno?.message ?? '').includes('solo-dueno'),
    `agregar dueño2: ${errorSecuestro?.message ?? 'SIN ERROR (mal)'}; empleado agrega: ${errorSoloDueno?.message ?? 'SIN ERROR (mal)'}`
  );

  // 3. salir_de_tienda: el empleado abandona su tienda y deja de ver;
  //    el jefe lo vuelve a agregar (re-activación).
  const tiraAntes = await tirar(empleado.client);
  const { error: errorSalir } = await empleado.client.rpc('salir_de_tienda');
  if (errorSalir) throw new Error(`salir_de_tienda: ${errorSalir.message}`);
  const tiraTrasSalir = await tirar(empleado.client);
  const { error: errorReagregar } = await dueno.client.rpc('agregar_miembro', { miembro: empleado.id });
  if (errorReagregar) throw new Error(`re-agregar tras salir: ${errorReagregar.message}`);
  const tiraTrasReagregar = await tirar(empleado.client);
  caso(
    3,
    'salir_de_tienda abandona la membresía (deja de ver) y se puede re-agregar',
    tiraAntes.length > 0 && tiraTrasSalir.length === 0 && tiraTrasReagregar.length > 0,
    `antes: ${tiraAntes.length} filas; tras salir: ${tiraTrasSalir.length}; tras re-agregar: ${tiraTrasReagregar.length}`
  );

  // 4. Cerrojo por rol: el empleado sube ventas y avisos (permitidas)
  //    pero no productos (rechazada con motivo, sin abortar el lote).
  const ventaEmpleado = ventaValida(`${PREFIJO_FILA}${SUFIJO}-v-emp`);
  const avisoEmpleado = fila('avisos', `${PREFIJO_FILA}${SUFIJO}-av-emp`, { fecha: '2026-12-01', leidoEn: null });
  const productoEmpleado = fila('productos', `${PREFIJO_FILA}${SUFIJO}-p-emp`, { nombre: 'No permitido', precio: 1 });
  const detalleRol = await empujarDetalle(empleado.client, [ventaEmpleado, productoEmpleado, avisoEmpleado]);
  const rechazadoRol = (detalleRol.rechazadas ?? []).find((r) => r.id === productoEmpleado.id);
  const guardadasDueno = await tirar(dueno.client);
  caso(
    4,
    "cerrojo por rol: el empleado sube ventas y avisos, pero no productos ('tabla no permitida para el rol empleado')",
    detalleRol.aceptadas === 2 &&
      rechazadoRol?.motivo === 'tabla no permitida para el rol empleado' &&
      guardadasDueno.some((f) => f.registro_id === ventaEmpleado.id) &&
      !guardadasDueno.some((f) => f.registro_id === productoEmpleado.id),
    `aceptadas=${detalleRol.aceptadas}; rechazadas=${JSON.stringify(detalleRol.rechazadas)}`
  );

  // 5. sync_empujar sigue devolviendo solo el entero (contrato intacto).
  const control5 = fila('productos', `${PREFIJO_FILA}${SUFIJO}-ctl5`, { nombre: 'Control', precio: 1 });
  const invalida5 = fila('gastos', `${PREFIJO_FILA}${SUFIJO}-bad5`, { fecha: '2026-11-10', monto: -1 });
  const aceptadas5 = await empujar(dueno.client, [invalida5, control5]);
  caso(5, 'sync_empujar sigue devolviendo solo el entero (1 válida + 1 inválida → 1)', aceptadas5 === 1, `devolvió ${aceptadas5}`);

  // 6. Latido: anónimo 401, autenticado 200 (R6 M1).
  const anonStatus = await latidoHttp(ANON);
  const { data: sesionDueno } = await dueno.client.auth.getSession();
  const authStatus = await latidoHttp(sesionDueno.session.access_token);
  caso(6, 'latido anónimo 401 y autenticado 200', anonStatus === 401 && authStatus === 200, `anónimo=${anonStatus}, autenticado=${authStatus}`);

  // 7. Regreso 0003/0004/0005: aislamiento por tienda y lectura directa.
  const tiraEmpleado = await tirar(empleado.client);
  const tiraDueno2 = await tirar(dueno2.client);
  const directoNadie = await leerDirecto(nadie.client);
  caso(
    7,
    'aislamiento por tienda intacto (empleado ve ventas, no arqueos; dueño2 no ve las del dueño; nadie no ve nada directo)',
    tiraEmpleado.some((f) => f.registro_id === ventaDueno.id) &&
      !tiraEmpleado.some((f) => f.tabla === 'arqueos') &&
      !tiraEmpleado.some((f) => f.registro_id === ventaDueno2.id) &&
      tiraDueno2.some((f) => f.registro_id === ventaDueno2.id) &&
      !tiraDueno2.some((f) => f.registro_id === ventaDueno.id) &&
      directoNadie.length === 0,
    `empleado baja ${tiraEmpleado.length}; dueño2, ${tiraDueno2.length}; nadie ve ${directoNadie.length} directo`
  );

  // 8-9. Realtime en vivo (compacto, como la 0005): si el websocket no
  // conecta desde aquí, se marcan SKIP.
  let canales = [];
  let eventos = null;
  try {
    eventos = { dueno: [], dueno2: [], empleado: [], nadie: [] };
    canales = await Promise.all([
      suscribir(dueno.client, eventos.dueno),
      suscribir(dueno2.client, eventos.dueno2),
      suscribir(empleado.client, eventos.empleado),
      suscribir(nadie.client, eventos.nadie),
    ]);
    console.log('4 suscripciones Realtime en SUBSCRIBED.');
    const ventaVivo = ventaValida(`${PREFIJO_FILA}${SUFIJO}-vivo-v`);
    const arqueoVivo = fila('arqueos', `${PREFIJO_FILA}${SUFIJO}-vivo-a`, { fecha: '2026-12-01', cajaSistema: 500, cajaFisica: 500, billetes: { 100: 5 } });
    await empujar(dueno.client, [ventaVivo, arqueoVivo]);
    await sleep(12000);
    const ids = (lista) => lista.map((f) => f.registro_id ?? f.new?.registro_id).filter(Boolean);
    const vio = (lista, id) => ids(lista).includes(id);
    caso(
      8,
      'el dueño y el miembro ven la venta en vivo por Realtime (sin las de caja para el empleado)',
      vio(eventos.dueno, ventaVivo.id) &&
        vio(eventos.dueno, arqueoVivo.id) &&
        vio(eventos.empleado, ventaVivo.id) &&
        !vio(eventos.empleado, arqueoVivo.id),
      `dueño recibió ${ids(eventos.dueno).length}; empleado, ${ids(eventos.empleado).length}`
    );
    caso(
      9,
      'otra tienda y sin membresía no reciben nada por Realtime',
      eventos.dueno2.length === 0 && eventos.nadie.length === 0,
      `dueño2 recibió ${eventos.dueno2.length}; nadie, ${eventos.nadie.length}`
    );
  } catch (e) {
    console.log(`Realtime no disponible desde esta red (${e.message}): los casos 8-9 quedan SKIP.`);
    casoSaltado(8, 'Realtime en vivo (dueño y miembro)', 'sin websocket desde esta red');
    casoSaltado(9, 'Realtime en vivo (otra tienda y sin membresía)', 'sin websocket desde esta red');
  } finally {
    for (const canal of canales) {
      try {
        await canal.unsubscribe();
      } catch {
        /* ya cerrado */
      }
    }
  }

  // 10. Revocar corta al instante (tirón + lectura directa).
  const { error: errorRevocar } = await dueno.client.rpc('revocar_miembro', { miembro: empleado.id });
  if (errorRevocar) throw new Error(`revocar_miembro: ${errorRevocar.message}`);
  const tiraRevocado = await tirar(empleado.client);
  const directoRevocado = await leerDirecto(empleado.client);
  caso(
    10,
    'un miembro revocado deja de ver al instante (tirón y lectura directa)',
    tiraRevocado.length === 0 && directoRevocado.length === 0,
    `tirón: ${tiraRevocado.length} filas; directo: ${directoRevocado.length}`
  );

  const fallos = resultados.filter((r) => r.pasa === false);
  const saltados = resultados.filter((r) => r.pasa === null);
  console.log(`\nResumen: ${resultados.length - fallos.length - saltados.length}/${resultados.length} casos PASS, ${fallos.length} FAIL, ${saltados.length} SKIP.`);
  if (fallos.length) {
    console.log('FAIL:', fallos.map((r) => `caso ${r.numero} (${r.nombre})`).join(', '));
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`\nERROR: ${e.message}`);
  process.exitCode = 1;
} finally {
  console.log(`\nLimpieza pendiente (los usuarios Auth no se pueden borrar con la clave publicable):\n${limpiezaSQL}`);
  console.log('\nNOTA: el latido con la cuenta dedicada del keep-alive se verifica');
  console.log('aparte con curl y JWT real (ver docs/SINCRONIZACION.md «Keep-alive»).');
}
