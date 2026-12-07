/**
 * Verificación REAL de la migración 0004 (Lote A9a) contra el proyecto
 * Gestion-tienda-pro (chstqhjoizljlpgehdkn).
 *
 * NO lo corre Vitest: es un script manual con usuarios de prueba que se
 * crean para la verificación y se borran después. Se corre con:
 *
 *   CONFIRM_REAL_PROJECT=1 node tests/migracion-0004-verificacion-real.mjs
 *
 * Sin CONFIRM_REAL_PROJECT=1 no hace nada (para que nadie lo ejecute por
 * accidente en CI o en otro proyecto).
 *
 * Los 5 casos (PLAN-LOTES.md Lote A9):
 *  (1) el dueño ve sus filas por Realtime;
 *  (2) un miembro activo ve las filas de su tienda por Realtime;
 *  (3) una cuenta de OTRA tienda NO ve nada ni por Realtime ni por lectura directa;
 *  (4) una cuenta sin membresía no ve nada;
 *  (5) un miembro revocado deja de ver al instante.
 *
 * En cada caso se comprueban DOS vías: la entrega `postgres_changes`
 * (suscripción Realtime de verdad) y la lectura directa por PostgREST
 * (`from('sync_registros').select(...)`, que pasa por la misma política).
 *
 * Limpieza: los usuarios de prueba se crean con correo `prueba-a9a-*` y las
 * filas con `registro_id` `a9a-*`. El script NO puede borrar usuarios Auth
 * con la clave publicable: al final (también si algo falla) imprime el SQL
 * exacto para borrarlos por Management API (`supabase.py query`) y sale con
 * código distinto de cero si quedó algo por limpiar. Las filas de
 * `miembros_tienda` caen en cascada al borrar el usuario.
 *
 * Requisito: la 0004 tiene que estar aplicada. Si Realtime tarda en ver la
 * publicación nueva, el script espera a que cada canal quede SUBSCRIBED
 * antes de empujar las filas de prueba.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.CONFIRM_REAL_PROJECT !== '1') {
  console.log('Sin CONFIRM_REAL_PROJECT=1 no hago nada. Para verificar contra el proyecto real:');
  console.log('  CONFIRM_REAL_PROJECT=1 node tests/migracion-0004-verificacion-real.mjs');
  process.exit(0);
}

// La URL y la clave publicable son públicas: viven en src/sync/config.ts.
const config = readFileSync(join(RAIZ, 'src/sync/config.ts'), 'utf8');
const URL = /URL_NUBE = '([^']+)'/.exec(config)?.[1];
const ANON = /CLAVE_PUBLICA_NUBE = '([^']+)'/.exec(config)?.[1];
if (!URL || !ANON) throw new Error('No se pudo leer URL_NUBE / CLAVE_PUBLICA_NUBE de src/sync/config.ts');

const SUFIJO = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const PREFIJO_CORREO = 'prueba-a9a-';
const PREFIJO_FILA = 'a9a-';
const CLAVE = `Prueba-A9a-${SUFIJO}!`;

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

function fila(tabla, id) {
  return { tabla, id, dispositivo: `a9a-${SUFIJO}`, ts: Date.now(), datos: { id, prueba: 'a9a' } };
}

async function empujar(c, filas) {
  const { data, error } = await c.rpc('sync_empujar', { filas });
  if (error) throw new Error(`sync_empujar: ${error.message}`);
  return data;
}

async function leerDirecto(c) {
  const { data, error } = await c.from('sync_registros').select('tabla,registro_id');
  if (error) throw new Error(`lectura directa: ${error.message} (código ${error.code})`);
  return (data ?? []).filter((f) => f.registro_id.startsWith(PREFIJO_FILA));
}

function suscribir(c, recogidos) {
  return new Promise((resolve, reject) => {
    const canal = c
      .channel(`a9a-${SUFIJO}-${Math.random().toString(36).slice(2, 6)}`)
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

const limpiezaSQL = [
  `-- Borrar filas de prueba y usuarios de prueba de la verificación 0004 (${SUFIJO}):`,
  `delete from public.sync_registros where registro_id like '${PREFIJO_FILA}%';`,
  `delete from auth.users where email like '${PREFIJO_CORREO}%';`,
].join('\n');

let dueno;
let dueno2;
let empleado;
let nadie;
try {
  console.log(`Verificación 0004 contra ${URL} (sufijo ${SUFIJO})`);
  dueno = await crearUsuario('dueno');
  dueno2 = await crearUsuario('dueno2');
  empleado = await crearUsuario('empleado');
  nadie = await crearUsuario('nadie');
  console.log('Usuarios de prueba creados (4).');

  // Tienda del dueño: una venta (la ve el empleado) y un arqueo (solo el jefe).
  const ventaJefe = fila('ventas', `${PREFIJO_FILA}${SUFIJO}-v1`);
  const arqueoJefe = fila('arqueos', `${PREFIJO_FILA}${SUFIJO}-a1`);
  await empujar(dueno.client, [ventaJefe, arqueoJefe]);
  // Tienda del segundo dueño: una venta propia.
  const ventaOtro = fila('ventas', `${PREFIJO_FILA}${SUFIJO}-v2`);
  await empujar(dueno2.client, [ventaOtro]);
  // El dueño añade al empleado a SU tienda.
  const { error: errorMiembro } = await dueno.client.rpc('agregar_miembro', { miembro: empleado.id });
  if (errorMiembro) throw new Error(`agregar_miembro: ${errorMiembro.message}`);
  console.log('Miembro añadido a la tienda del dueño.');

  // Suscripciones Realtime de los 4, antes de empujar las filas de prueba.
  const eventos = { dueno: [], dueno2: [], empleado: [], nadie: [] };
  const canales = await Promise.all([
    suscribir(dueno.client, eventos.dueno),
    suscribir(dueno2.client, eventos.dueno2),
    suscribir(empleado.client, eventos.empleado),
    suscribir(nadie.client, eventos.nadie),
  ]);
  console.log('4 suscripciones Realtime en SUBSCRIBED.');

  // Filas de prueba DESPUÉS de suscribirse: una venta (empleado sí) y un
  // arqueo (empleado no), en la tienda del dueño.
  const ventaVivo = fila('ventas', `${PREFIJO_FILA}${SUFIJO}-vivo-v`);
  const arqueoVivo = fila('arqueos', `${PREFIJO_FILA}${SUFIJO}-vivo-a`);
  await empujar(dueno.client, [ventaVivo, arqueoVivo]);
  await sleep(12000); // Realtime no es instantáneo: dar tiempo a la entrega.

  const ids = (lista) => lista.map((f) => f.registro_id ?? f.new?.registro_id).filter(Boolean);
  const vio = (lista, id) => ids(lista).includes(id);

  // Caso 1: el dueño ve sus filas por Realtime.
  caso(
    1,
    'el dueño ve sus filas por Realtime',
    vio(eventos.dueno, ventaVivo.id) && vio(eventos.dueno, arqueoVivo.id),
    `recibió ${ids(eventos.dueno).length} eventos`
  );

  // Caso 2: el miembro activo ve las filas de su tienda por Realtime (venta
  // sí, arqueo no: cerrojo por rol).
  caso(
    2,
    'un miembro activo ve las filas de su tienda por Realtime (sin las de caja)',
    vio(eventos.empleado, ventaVivo.id) && !vio(eventos.empleado, arqueoVivo.id),
    `recibió ${ids(eventos.empleado).length} eventos`
  );

  // Caso 3: otra tienda no ve nada, ni por Realtime ni por lectura directa.
  const directoOtro = await leerDirecto(dueno2.client);
  const directoEmpleadoOtra = await leerDirecto(empleado.client);
  caso(
    3,
    'una cuenta de OTRA tienda NO ve nada ni por Realtime ni por lectura directa',
    eventos.dueno2.length === 0 &&
      !directoOtro.some((f) => f.registro_id === ventaVivo.id || f.registro_id === ventaJefe.id) &&
      directoOtro.some((f) => f.registro_id === ventaOtro.id) &&
      !directoEmpleadoOtra.some((f) => f.registro_id === ventaOtro.id),
    `dueño2 recibió ${eventos.dueno2.length} eventos; lectura directa suya: ${directoOtro.length} filas propias`
  );

  // Caso 4: sin membresía no se ve nada.
  const directoNadie = await leerDirecto(nadie.client);
  caso(
    4,
    'una cuenta sin membresía no ve nada',
    eventos.nadie.length === 0 && directoNadie.length === 0,
    `recibió ${eventos.nadie.length} eventos; lectura directa: ${directoNadie.length} filas`
  );

  // Caso 5: revocar corta al instante. Primero el empleado sí veía la
  // tienda por lectura directa; tras revocar, nada por ninguna vía.
  const antes = await leerDirecto(empleado.client);
  const veiaAntes = antes.some((f) => f.registro_id === ventaJefe.id) && !antes.some((f) => f.registro_id === arqueoJefe.id);
  const { error: errorRevocar } = await dueno.client.rpc('revocar_miembro', { miembro: empleado.id });
  if (errorRevocar) throw new Error(`revocar_miembro: ${errorRevocar.message}`);
  const despues = await leerDirecto(empleado.client);
  const ventaTrasRevocar = fila('ventas', `${PREFIJO_FILA}${SUFIJO}-tras-revocar`);
  await empujar(dueno.client, [ventaTrasRevocar]);
  await sleep(12000);
  const eventosEmpleadoTras = eventos.empleado.filter((f) => (f.registro_id ?? f.new?.registro_id) === ventaTrasRevocar.id);
  caso(
    5,
    'un miembro revocado deja de ver al instante',
    veiaAntes && despues.length === 0 && eventosEmpleadoTras.length === 0,
    `antes veía la tienda: ${veiaAntes}; tras revocar, lectura directa: ${despues.length} filas, eventos nuevos: ${eventosEmpleadoTras.length}`
  );

  for (const canal of canales) await canal.unsubscribe();
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  resultados.push({ numero: 0, nombre: 'ejecución', pasa: false });
} finally {
  console.log('\n--- LIMPIEZA (correr por Management API, supabase.py query) ---');
  console.log(limpiezaSQL);
  console.log('--- FIN LIMPIEZA ---\n');
}

const fallos = resultados.filter((r) => !r.pasa);
console.log(fallos.length === 0 ? 'VERIFICACIÓN 0004: 5/5 casos en verde.' : `VERIFICACIÓN 0004: ${fallos.length} caso(s) en rojo.`);
process.exit(fallos.length === 0 ? 0 : 1);
