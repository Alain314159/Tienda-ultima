/**
 * Multi-tienda en sync (frente 04, zona sync).
 *
 * Contrato:
 * - WiFi: el saludo lleva tiendaId + nombre; cruzado se rechaza en el
 *   saludo con CERO filas aplicadas y mensaje llano con los nombres.
 * - Teléfono viejo (saludo sin tiendaId) = tienda principal: sincroniza
 *   con la principal y se rechaza contra cualquier otra.
 * - Nube: el servidor de hoy es tienda = uid (0001/0003), así que una
 *   tienda que no sea la principal no sube ni baja nada hasta que la
 *   migración 0010 esté aplicada y verificada; la principal sigue igual.
 * - La migración 0010 (entidad tienda) está preparada en el repo y NO
 *   aplicada: las RPC viejas quedan en principal y las v2 llevan tienda.
 * - La identidad es la tienda CARGADA en esta pestaña (congelada junto
 *   a la base, P1-1): otra pestaña que cambie de tienda no cambia el
 *   saludo ni el bloqueo de nube de esta. El almacén inyectado simula
 *   la carga de otra pestaña.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarPorCanal } from '../src/sync/enlace';
import { sincronizarNube } from '../src/sync/nube';
import {
  CLAVE_REGISTRO_TIENDAS,
  identidadTiendaActiva,
  identidadTiendaRemota,
  motivoBloqueoNubeTienda,
} from '../src/sync/tiendaSync';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const PRINCIPAL = { id: 'principal', nombre: 'Tienda de Alain' };
const TIENDA_B = { id: 'b7f2c1a0-0000-4000-8000-000000000001', nombre: 'Tienda B' };

const A = new TiendaProDB('SyncMultiA');
const B = new TiendaProDB('SyncMultiB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_bbb' }) };

/**
 * Par de canales de memoria que anota los tipos de mensaje enviados.
 * Con `viejoEn` (0 o 1), ese lado saluda como un teléfono sin
 * multi-tienda: su `hola` sale sin tiendaId ni nombreTienda.
 */
function parDeCanales({ viejoEn = -1 } = {}) {
  const receptores = [[], []];
  const tiposEnviados = [[], []];
  const lado = (yo) => ({
    abierto: Promise.resolve(),
    enviar: (texto) => {
      const m = JSON.parse(texto);
      tiposEnviados[yo].push(m.t);
      let salida = texto;
      if (yo === viejoEn && m.t === 'hola') {
        delete m.tiendaId;
        delete m.nombreTienda;
        salida = JSON.stringify(m);
      }
      setTimeout(() => {
        for (const f of receptores[1 - yo]) f(salida);
      }, 0);
    },
    alRecibir: (fn) => {
      receptores[yo].push(fn);
    },
    cerrar: () => {},
  });
  return { a: lado(0), b: lado(1), tiposEnviados };
}

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(async () => {
  localStorage.removeItem(CLAVE_REGISTRO_TIENDAS);
  await Promise.all([limpiar(ctxA), limpiar(ctxB)]);
});
afterAll(async () => {
  localStorage.removeItem(CLAVE_REGISTRO_TIENDAS);
  await Promise.all([A.delete(), B.delete()]);
});

describe('identidad de tienda (registro del contrato)', () => {
  it('sin registro o con registro corrupto, la activa es la principal', () => {
    expect(identidadTiendaActiva()).toEqual({ id: 'principal', nombre: 'la tienda de siempre' });
    localStorage.setItem(CLAVE_REGISTRO_TIENDAS, '{roto');
    expect(identidadTiendaActiva().id).toBe('principal');
    localStorage.setItem(
      CLAVE_REGISTRO_TIENDAS,
      JSON.stringify({ version: 1, activaId: 'principal', tiendas: [{ id: 'principal', nombre: 'Tienda de Alain' }] })
    );
    expect(identidadTiendaActiva()).toEqual(PRINCIPAL);
  });

  it('la carga de otra pestaña lee su activa; esta sigue en la cargada (dos pestañas)', () => {
    const registroB = JSON.stringify({
      version: 1,
      activaId: TIENDA_B.id,
      tiendas: [
        { id: 'principal', nombre: 'Tienda de Alain', dbNombre: 'TiendaProDB', rol: 'independiente' },
        { id: TIENDA_B.id, nombre: 'Tienda B', dbNombre: `TiendaProDB-${TIENDA_B.id}`, rol: 'independiente' },
      ],
    });
    // Almacén inyectado = la carga de la pestaña que abrió en Tienda B.
    const almacenB = { getItem: (clave) => (clave === CLAVE_REGISTRO_TIENDAS ? registroB : null) };
    expect(identidadTiendaActiva(almacenB)).toEqual(TIENDA_B);
    // Esta pestaña cargó en la principal: aunque el registro ahora
    // marque activa Tienda B (otra pestaña), su identidad no cambia.
    localStorage.setItem(CLAVE_REGISTRO_TIENDAS, registroB);
    expect(identidadTiendaActiva().id).toBe('principal');
    expect(motivoBloqueoNubeTienda()).toBeNull();
    // Activa que no está en la lista en la carga inyectada: no se lee
    // como principal (mezclaría) y la nube se bloquea para ella.
    const registroFantasma = JSON.stringify({
      version: 1,
      activaId: 'fantasma',
      tiendas: [{ id: 'principal', nombre: 'X' }],
    });
    const almacenFantasma = { getItem: () => registroFantasma };
    expect(identidadTiendaActiva(almacenFantasma).id).toBe('fantasma');
    expect(motivoBloqueoNubeTienda(identidadTiendaActiva(almacenFantasma))).toContain('no se guarda en la nube');
  });

  it('un saludo sin tiendaId es la principal (teléfono viejo)', () => {
    expect(identidadTiendaRemota({}).id).toBe('principal');
    expect(identidadTiendaRemota({ tiendaId: TIENDA_B.id, nombreTienda: 'Tienda B' })).toEqual(TIENDA_B);
  });
});

describe('WiFi entre tiendas', () => {
  it('cruzado (principal contra Tienda B): rechazo con cero filas y mensaje llano', async () => {
    await A.productos.put({ id: 'pA', nombre: 'De la principal', precio: 10 });
    await B.productos.put({ id: 'pB', nombre: 'De Tienda B', precio: 20 });
    const { a, b, tiposEnviados } = parDeCanales();
    const [ra, rb] = await Promise.allSettled([
      sincronizarPorCanal(ctxA, a, { tienda: PRINCIPAL }),
      sincronizarPorCanal(ctxB, b, { tienda: TIENDA_B }),
    ]);
    // Los dos lados rechazan en el saludo, con los nombres en el mensaje.
    expect(ra.status).toBe('rejected');
    expect(rb.status).toBe('rejected');
    expect(ra.reason.codigo).toBe('tiendas-distintas');
    expect(ra.reason.message).toContain('Este teléfono está en Tienda de Alain y el otro en Tienda B');
    expect(ra.reason.message).toContain('No se mezclaron los datos');
    expect(rb.reason.message).toContain('Este teléfono está en Tienda B y el otro en Tienda de Alain');
    // Cero filas: ni un pide/cab/lote salió de ningún lado…
    expect(tiposEnviados[0]).toEqual(['hola']);
    expect(tiposEnviados[1]).toEqual(['hola']);
    // …y cada base conserva solo lo suyo, sin cursores guardados.
    expect(await A.productos.count()).toBe(1);
    expect(await B.productos.count()).toBe(1);
    expect(await A.productos.get('pB')).toBeUndefined();
    expect(await B.productos.get('pA')).toBeUndefined();
    expect(await A.syncMeta.count()).toBe(0);
    expect(await B.syncMeta.count()).toBe(0);
  });

  it('misma tienda nueva en los dos teléfonos: sincroniza como siempre', async () => {
    await A.productos.put({ id: 'pB', nombre: 'De Tienda B', precio: 20 });
    const { a, b } = parDeCanales();
    const [ra, rb] = await Promise.all([
      sincronizarPorCanal(ctxA, a, { tienda: TIENDA_B }),
      sincronizarPorCanal(ctxB, b, { tienda: TIENDA_B }),
    ]);
    expect(rb.aplicados).toBe(1);
    expect(rb.tiendaRemota).toEqual(TIENDA_B);
    expect(ra.tiendaRemota).toEqual(TIENDA_B);
    expect((await B.productos.get('pB')).nombre).toBe('De Tienda B');
  });

  it('teléfono viejo (sin tiendaId) contra la principal: sincroniza', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    // El lado B saluda como viejo: sin tiendaId. Se trata principal.
    const { a, b } = parDeCanales({ viejoEn: 1 });
    const [ra, rb] = await Promise.all([
      sincronizarPorCanal(ctxA, a, { tienda: PRINCIPAL }),
      sincronizarPorCanal(ctxB, b, { tienda: PRINCIPAL }),
    ]);
    expect(rb.aplicados).toBe(1);
    expect(ra.tiendaRemota.id).toBe('principal');
    expect(await B.productos.count()).toBe(1);
  });

  it('teléfono viejo (principal implícita) contra Tienda B: rechazo, cero filas en B', async () => {
    await A.productos.put({ id: 'pA', nombre: 'De la principal', precio: 10 });
    await B.productos.put({ id: 'pB', nombre: 'De Tienda B', precio: 20 });
    const { a, b, tiposEnviados } = parDeCanales({ viejoEn: 0 });
    const [, rb] = await Promise.allSettled([
      sincronizarPorCanal(ctxA, a, { tienda: PRINCIPAL }),
      sincronizarPorCanal(ctxB, b, { tienda: TIENDA_B }),
    ]);
    expect(rb.status).toBe('rejected');
    expect(rb.reason.codigo).toBe('tiendas-distintas');
    expect(rb.reason.message).toContain('el otro en la tienda de siempre');
    // B no pidió ni envió nada: solo saludó.
    expect(tiposEnviados[1]).toEqual(['hola']);
    expect(await B.productos.count()).toBe(1);
    expect(await B.productos.get('pA')).toBeUndefined();
    expect(await A.productos.get('pB')).toBeUndefined();
  });
});

describe('nube por tienda (servidor tienda = uid)', () => {
  function clienteContador() {
    const llamadas = { empujar: 0, tirar: 0 };
    return {
      llamadas,
      async empujar(filas) {
        llamadas.empujar++;
        return { aceptadas: filas.length, rechazadas: [] };
      },
      async tirar() {
        llamadas.tirar++;
        return [];
      },
    };
  }

  it('segunda tienda: bloqueada con mensaje claro y cero llamadas a la red', async () => {
    await B.productos.put({ id: 'pB', nombre: 'De Tienda B', precio: 20 });
    const cliente = clienteContador();
    await expect(sincronizarNube(ctxB, cliente, { tienda: TIENDA_B })).rejects.toMatchObject({
      codigo: 'nube-tienda-no-principal',
    });
    await expect(sincronizarNube(ctxB, cliente, { tienda: TIENDA_B })).rejects.toThrow(
      /Tienda B todavía no se guarda en la nube/
    );
    expect(cliente.llamadas).toEqual({ empujar: 0, tirar: 0 });
    expect(motivoBloqueoNubeTienda(TIENDA_B)).toContain('funciona en este teléfono y por WiFi');
  });

  it('dos pestañas: otra deja Tienda B activa y esta, cargada en la principal, sigue sincronizando la suya', async () => {
    localStorage.setItem(
      CLAVE_REGISTRO_TIENDAS,
      JSON.stringify({
        version: 1,
        activaId: TIENDA_B.id,
        tiendas: [
          { id: 'principal', nombre: 'Tienda de Alain' },
          { id: TIENDA_B.id, nombre: 'Tienda B' },
        ],
      })
    );
    // Sin inyectar tienda manda la cargada (principal, la de la base
    // abierta ctxA): el bloqueo no se mueve por la otra pestaña.
    await A.productos.put({ id: 'pA', nombre: 'De la principal', precio: 10 });
    const cliente = clienteContador();
    const r = await sincronizarNube(ctxA, cliente);
    expect(r.enviado).toBe(1);
    expect(cliente.llamadas.empujar).toBeGreaterThan(0);
  });

  it('la principal sigue sincronizando igual que siempre', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteContador();
    const r = await sincronizarNube(ctxA, cliente, { tienda: PRINCIPAL });
    expect(r.enviado).toBe(1);
    expect(cliente.llamadas.empujar).toBeGreaterThan(0);
    expect(motivoBloqueoNubeTienda(PRINCIPAL)).toBeNull();
    // Y sin registro (una sola tienda, como hoy) tampoco se bloquea.
    const cliente2 = clienteContador();
    await A.productos.put({ id: 'p2', nombre: 'Dos', precio: 10 });
    await sincronizarNube(ctxA, cliente2);
    expect(cliente2.llamadas.empujar).toBeGreaterThan(0);
  });
});

describe('migración 0010 (entidad tienda, preparada sin aplicar)', () => {
  const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
  const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0010_tiendas_entidad.sql'), 'utf8');

  it('declara que no está aplicada y que el cliente sigue bloqueado hasta verificarla', () => {
    expect(SQL).toContain('PREPARADA, NO APLICADA');
    expect(SQL).toContain('No aplicar a producción sin autorización');
  });

  it('crea la entidad tienda y la PK por tienda, con lo viejo como principal', () => {
    expect(SQL).toContain('create table if not exists public.tiendas');
    expect(SQL).toContain("add column if not exists tienda_id text not null default 'principal'");
    expect(SQL).toContain('primary key (user_id, tienda_id, tabla, registro_id)');
    expect(SQL).toContain('enable row level security');
  });

  it('las RPC viejas quedan en principal y las v2 llevan tienda', () => {
    expect(SQL).toContain("return public.sync_empujar_detalle_tienda(filas, 'principal')");
    expect(SQL).toContain("sync_tirar_tienda(desde, limite, 'principal')");
    expect(SQL).toContain('create or replace function public.sync_empujar_detalle_v2(filas jsonb, tienda_id text)');
    expect(SQL).toContain(
      'create or replace function public.sync_tirar_v2(desde bigint, limite integer, tienda_id text)'
    );
    // El núcleo acota cada búsqueda e inserción a la tienda.
    expect(SQL).toContain('on conflict (user_id, tienda_id, tabla, registro_id)');
    expect(SQL).toContain('and r.tienda_id = p_tienda_id');
  });

  it('el empleado solo toca la principal y la tienda nueva exige registro', () => {
    expect(SQL).toContain("raise exception 'tienda-no-permitida'");
    expect(SQL).toContain("raise exception 'tienda-no-registrada'");
    expect(SQL).toContain("raise exception 'principal-no-se-borra'");
  });
});
