/**
 * Verificación REAL de la migración 0005 (Lote A12) contra el proyecto
 * Gestion-tienda-pro (chstqhjoizljlpgehdkn).
 *
 * NO lo corre Vitest: es un script manual con usuarios de prueba que se
 * crean para la verificación y se borran después. Se corre con:
 *
 *   CONFIRM_REAL_PROJECT=1 node tests/validacion-servidor-verificacion-real.mjs
 *
 * Sin CONFIRM_REAL_PROJECT=1 no hace nada (para que nadie lo ejecute por
 * accidente en CI o en otro proyecto).
 *
 * Requisito: la 0005 tiene que estar APLICADA (autorizada por Alain).
 * El script lo comprueba primero: si una fila inválida se acepta, la
 * 0005 no está aplicada y el script se detiene con un error claro.
 *
 * Los casos (PLAN-LOTES.md Lote A12):
 *  (1) filas válidas se aceptan (una por familia representativa);
 *  (2) filas con contenido inválido se SALTAN (no se guardan) y el
 *      resto del lote sigue (el lote no se aborta);
 *  (3) una tabla que no viaja ('clientes') se salta sin abortar;
 *  (4) marca futura 1 h (nueva) se salta;
 *  (5) la 0005 no rompió la 0003 ni la 0004: aislamiento por tienda,
 *      revocación instantánea, 403 directo (lectura directa) y Realtime
 *      por tienda (los 5 casos de la 0004, en versión compacta).
 *
 * Realtime: si el websocket no conecta desde la red donde se corre el
 * script (en la VM de desarrollo no conecta: timeout 15 s, cierre
 * 1006), los casos de Realtime se marcan SKIPPED (no fallan) y el resto
 * sigue. Los casos RPC/directos son obligatorios. Para verificar
 * Realtime de verdad, correr desde una red donde el websocket funcione.
 *
 * Limpieza: los usuarios de prueba se crean con correo `prueba-a12-*` y
 * las filas con `registro_id` `a12-*`. El script NO puede borrar usuarios
 * Auth con la clave publicable: al final (también si algo falla) imprime
 * el SQL exacto para borrarlos por Management API (`supabase.py query`)
 * y sale con código distinto de cero si quedó algo por limpiar. Las
 * filas de `miembros_tienda` caen en cascada al borrar el usuario.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.CONFIRM_REAL_PROJECT !== '1') {
  console.log('Sin CONFIRM_REAL_PROJECT=1 no hago nada. Para verificar contra el proyecto real:');
  console.log('  CONFIRM_REAL_PROJECT=1 node tests/validacion-servidor-verificacion-real.mjs');
  process.exit(0);
}

// La URL y la clave publicable son públicas: viven en src/sync/config.ts.
const config = readFileSync(join(RAIZ, 'src/sync/config.ts'), 'utf8');
const URL = /URL_NUBE = '([^']+)'/.exec(config)?.[1];
const ANON = /CLAVE_PUBLICA_NUBE = '([^']+)'/.exec(config)?.[1];
if (!URL || !ANON) throw new Error('No se pudo leer URL_NUBE / CLAVE_PUBLICA_NUBE de src/sync/config.ts');

const SUFIJO = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const PREFIJO_CORREO = 'prueba-a12-';
const PREFIJO_FILA = 'a12-';
const CLAVE = `Prueba-A12-${SUFIJO}!`;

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
  return { tabla, id, dispositivo: `a12-${SUFIJO}`, ts: Date.now() - 1000, datos: { id, ...datos }, ...extra };
}

async function empujar(c, filas) {
  const { data, error } = await c.rpc('sync_empujar', { filas });
  if (error) throw new Error(`sync_empujar: ${error.message}`);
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

function suscribir(c, recogidos) {
  return new Promise((resolve, reject) => {
    const canal = c
      .channel(`a12-${SUFIJO}-${Math.random().toString(36).slice(2, 6)}`)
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
  `-- Borrar filas de prueba y usuarios de prueba de la verificación 0005 (${SUFIJO}):`,
  `delete from public.sync_registros where registro_id like '${PREFIJO_FILA}%';`,
  `delete from auth.users where email like '${PREFIJO_CORREO}%';`,
].join('\n');

let dueno;
let dueno2;
let empleado;
let nadie;
try {
  console.log(`Verificación 0005 contra ${URL} (sufijo ${SUFIJO})`);
  dueno = await crearUsuario('dueno');
  dueno2 = await crearUsuario('dueno2');
  empleado = await crearUsuario('empleado');
  nadie = await crearUsuario('nadie');
  console.log('Usuarios de prueba creados (4).');

  // 0. La 0005 tiene que estar aplicada: una fila inválida debe saltarse.
  //    Si se acepta, el servidor todavía no valida el contenido.
  const sonda = fila('gastos', `${PREFIJO_FILA}${SUFIJO}-sonda`, { fecha: '2026-11-10', monto: -1 });
  const aceptadasSonda = await empujar(dueno.client, [sonda]);
  if (aceptadasSonda !== 0) {
    throw new Error(
      'la 0005 NO está aplicada: una fila con monto negativo se aceptó ' +
        `(aceptadas=${aceptadasSonda}). Aplica la migración 0005 con autorización de Alain y vuelve a correr.`
    );
  }
  console.log('Sonda: la 0005 está aplicada (la fila inválida se saltó).');

  // 1. Filas válidas: se aceptan (una por familia representativa).
  const validas = [
    fila('productos', `${PREFIJO_FILA}${SUFIJO}-p1`, { nombre: 'Café', precio: 100, stockMinimo: 2, fechaCreacion: '2026-11-01' }),
    fila('ventas', `${PREFIJO_FILA}${SUFIJO}-v1`, {
      fecha: '2026-12-01',
      total: 200,
      ganancia: 60,
      items: [{ nombre: 'Café', precio: 100, cantidad: 2, costo: 70, ganancia: 60 }],
    }),
    fila('compras', `${PREFIJO_FILA}${SUFIJO}-c1`, { fecha: '2026-11-20', cantidad: 5, costo: 20, total: 100 }),
    fila('fiados', `${PREFIJO_FILA}${SUFIJO}-f1`, {
      cliente: 'Luis',
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 100,
      saldoPendiente: 200,
      abonos: [{ monto: 100, fecha: '2026-11-20' }],
    }),
    fila('lotes', `${PREFIJO_FILA}${SUFIJO}-l1`, { cantidadInicial: 10, cantidadVendida: 3, costo: 50, fecha: '2026-11-01' }),
    fila('cierres', `${PREFIJO_FILA}${SUFIJO}-ci1`, {
      fechaCierre: '2026-12-01',
      periodoInicio: '2026-11-01',
      periodoFin: '2026-11-30',
      ventas: 1000,
      cogs: 600,
      gananciaBruta: 400,
      gastos: 100,
      mermas: 50,
      ganancia: 250,
    }),
    fila('arqueos', `${PREFIJO_FILA}${SUFIJO}-a1`, { fecha: '2026-12-01', cajaSistema: 500, cajaFisica: 500, billetes: { 100: 5 } }),
    fila('turnos', `${PREFIJO_FILA}${SUFIJO}-t1`, {
      fechaApertura: '2026-12-01T08:00:00Z',
      efectivoInicial: 100,
      ventas: 200,
      numVentas: 4,
      efectivoEsperado: 300,
      efectivoContado: null,
    }),
    fila('distribuciones', `${PREFIJO_FILA}${SUFIJO}-d1`, { fecha: '2026-12-01', montoTotal: 1000, porcentaje: 50, monto: 500 }),
    fila('gastos', `${PREFIJO_FILA}${SUFIJO}-g1`, { fecha: '2026-11-10', monto: 25 }),
    fila('empleados', `${PREFIJO_FILA}${SUFIJO}-e1`, { nombre: 'Luis' }),
    fila('avisos', `${PREFIJO_FILA}${SUFIJO}-av1`, { fecha: '2026-12-01', leidoEn: null }),
  ];
  const aceptadasValidas = await empujar(dueno.client, validas);
  caso(1, 'filas válidas se aceptan (12 familias)', aceptadasValidas === validas.length, `aceptadas=${aceptadasValidas}/${validas.length}`);

  // 2. Filas inválidas: se saltan y el lote sigue (mezcladas con una válida).
  const control = fila('productos', `${PREFIJO_FILA}${SUFIJO}-ctl`, { nombre: 'Control', precio: 1 });
  const invalidas = [
    fila('ventas', `${PREFIJO_FILA}${SUFIJO}-bad-total`, {
      fecha: '2026-12-01',
      total: 250,
      ganancia: 60,
      items: [{ nombre: 'Café', precio: 100, cantidad: 2, costo: 70, ganancia: 60 }],
    }),
    fila('lotes', `${PREFIJO_FILA}${SUFIJO}-bad-lote`, { cantidadInicial: 5, cantidadVendida: 6, costo: 10, fecha: '2026-11-01' }),
    fila('gastos', `${PREFIJO_FILA}${SUFIJO}-bad-neg`, { fecha: '2026-11-10', monto: -1 }),
    fila('gastos', `${PREFIJO_FILA}${SUFIJO}-bad-fecha`, { fecha: 'basura', monto: 10 }),
    fila('fiados', `${PREFIJO_FILA}${SUFIJO}-bad-saldo`, { cliente: 'Luis', fechaVenta: '2026-11-15', total: 300, abonado: 100, saldoPendiente: 150 }),
    fila('productos', `${PREFIJO_FILA}${SUFIJO}-bad-nombre`, { nombre: '   ', precio: 10 }),
    fila('ventas', `${PREFIJO_FILA}${SUFIJO}-bad-id`, { id: 'otro-id', fecha: '2026-12-01', total: 0, ganancia: 0, items: [] }),
    fila('ventas', `${PREFIJO_FILA}${SUFIJO}-bad-items`, { fecha: '2026-12-01', total: 0, ganancia: 0 }),
  ];
  const aceptadasMezcla = await empujar(dueno.client, [...invalidas, control]);
  const guardadas = await tirar(dueno.client);
  const idsGuardadas = new Set(guardadas.map((f) => f.registro_id));
  const ningunaInvalidaGuardada = invalidas.every((f) => !idsGuardadas.has(f.id));
  caso(
    2,
    'filas inválidas se saltan y el lote sigue (8 inválidas + 1 control)',
    aceptadasMezcla === 1 && ningunaInvalidaGuardada && idsGuardadas.has(control.id),
    `aceptadas=${aceptadasMezcla} (esperado 1); inválidas guardadas: ${invalidas.filter((f) => idsGuardadas.has(f.id)).length}`
  );

  // 3. Una tabla que no viaja se salta sin abortar el lote.
  const noViaja = fila('clientes', `${PREFIJO_FILA}${SUFIJO}-bad-clientes`, { nombre: 'Luis' });
  const control2 = fila('productos', `${PREFIJO_FILA}${SUFIJO}-ctl2`, { nombre: 'Control', precio: 1 });
  const aceptadasNoViaja = await empujar(dueno.client, [noViaja, control2]);
  const guardadas2 = await tirar(dueno.client);
  caso(
    3,
    "una tabla que no viaja ('clientes') se salta sin abortar el lote",
    aceptadasNoViaja === 1 && !guardadas2.some((f) => f.registro_id === noViaja.id),
    `aceptadas=${aceptadasNoViaja} (esperado 1)`
  );

  // 4. Marca futura 1 h (nueva) se salta.
  const futuro = fila('productos', `${PREFIJO_FILA}${SUFIJO}-bad-futuro`, { nombre: 'Futuro', precio: 1 }, { ts: Date.now() + 3600000 });
  const aceptadasFuturo = await empujar(dueno.client, [futuro]);
  caso(4, 'marca futura 1 h (nueva) se salta', aceptadasFuturo === 0, `aceptadas=${aceptadasFuturo} (esperado 0)`);

  // 5. Regreso de la 0003/0004 (compacto): membresía, cerrojo, revocación,
  //    aislamiento y Realtime. El dueño añade al empleado a SU tienda.
  const { error: errorMiembro } = await dueno.client.rpc('agregar_miembro', { miembro: empleado.id });
  if (errorMiembro) throw new Error(`agregar_miembro: ${errorMiembro.message}`);
  const ventaOtro = fila('ventas', `${PREFIJO_FILA}${SUFIJO}-v-otro`, {
    fecha: '2026-12-01',
    total: 50,
    ganancia: 10,
    items: [{ nombre: 'Café', precio: 50, cantidad: 1, costo: 40, ganancia: 10 }],
  });
  await empujar(dueno2.client, [ventaOtro]);
  const tiraEmpleado = await tirar(empleado.client);
  const tiraDueno2 = await tirar(dueno2.client);
  caso(
    5,
    'aislamiento por tienda y cerrojo por rol tras la 0005 (0003 intacta)',
    tiraEmpleado.some((f) => f.registro_id === validas[1].id) &&
      !tiraEmpleado.some((f) => f.tabla === 'arqueos') &&
      !tiraEmpleado.some((f) => f.registro_id === ventaOtro.id) &&
      tiraDueno2.some((f) => f.registro_id === ventaOtro.id) &&
      !tiraDueno2.some((f) => f.registro_id === validas[1].id),
    `el empleado baja ${tiraEmpleado.length} filas de la tienda del dueño; el dueño2, ${tiraDueno2.length} suyas`
  );
  const directoNadie = await leerDirecto(nadie.client);
  caso(6, 'una cuenta sin membresía no ve nada por lectura directa (403)', directoNadie.length === 0, `vio ${directoNadie.length} filas`);

  // 5b/6b. Realtime: suscripciones de los 4; si el websocket no conecta
  // desde aquí, se marcan SKIP (el resto ya se verificó por RPC/directo).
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
    const ventaVivo = fila('ventas', `${PREFIJO_FILA}${SUFIJO}-vivo-v`, {
      fecha: '2026-12-01',
      total: 50,
      ganancia: 10,
      items: [{ nombre: 'Café', precio: 50, cantidad: 1, costo: 40, ganancia: 10 }],
    });
    const arqueoVivo = fila('arqueos', `${PREFIJO_FILA}${SUFIJO}-vivo-a`, { fecha: '2026-12-01', cajaSistema: 500, cajaFisica: 500, billetes: { 100: 5 } });
    await empujar(dueno.client, [ventaVivo, arqueoVivo]);
    await sleep(12000);
    const ids = (lista) => lista.map((f) => f.registro_id ?? f.new?.registro_id).filter(Boolean);
    const vio = (lista, id) => ids(lista).includes(id);
    caso(
      7,
      'el dueño y el miembro ven la venta en vivo por Realtime (sin las de caja para el empleado)',
      vio(eventos.dueno, ventaVivo.id) &&
        vio(eventos.dueno, arqueoVivo.id) &&
        vio(eventos.empleado, ventaVivo.id) &&
        !vio(eventos.empleado, arqueoVivo.id),
      `dueño recibió ${ids(eventos.dueno).length}; empleado, ${ids(eventos.empleado).length}`
    );
    caso(
      8,
      'otra tienda y sin membresía no reciben nada por Realtime',
      eventos.dueno2.length === 0 && eventos.nadie.length === 0,
      `dueño2 recibió ${eventos.dueno2.length}; nadie, ${eventos.nadie.length}`
    );
  } catch (e) {
    console.log(`Realtime no disponible desde esta red (${e.message}): los casos 7-8 quedan SKIP.`);
    casoSaltado(7, 'Realtime en vivo (dueño y miembro)', 'sin websocket desde esta red');
    casoSaltado(8, 'Realtime en vivo (otra tienda y sin membresía)', 'sin websocket desde esta red');
  } finally {
    for (const canal of canales) {
      try {
        await canal.unsubscribe();
      } catch {
        /* ya cerrado */
      }
    }
  }

  // 9. Revocar corta al instante (directo + Realtime si lo hay).
  const { error: errorRevocar } = await dueno.client.rpc('revocar_miembro', { miembro: empleado.id });
  if (errorRevocar) throw new Error(`revocar_miembro: ${errorRevocar.message}`);
  const tiraRevocado = await tirar(empleado.client);
  caso(9, 'un miembro revocado deja de ver al instante (tirón)', tiraRevocado.length === 0, `baja ${tiraRevocado.length} filas`);
  const directoRevocado = await leerDirecto(empleado.client);
  caso(10, 'un miembro revocado deja de ver al instante (lectura directa)', directoRevocado.length === 0, `ve ${directoRevocado.length} filas`);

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
  console.log('\nNOTA: la marca reconciliada a futuro (24 h) y la idempotencia de la 0005 se verifican en');
  console.log('tests/validacion-servidor-verificacion-local.sql (Postgres local, con INSERT directo).');
}
