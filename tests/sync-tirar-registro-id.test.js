/**
 * Regresión: la nube devuelve el id como `registro_id`, no como `id`.
 *
 * `sync_tirar` es `select * from sync_registros` (migración 0001), así que
 * cada fila baja con `registro_id` y sin `id`. El cliente (`FilaRemota`)
 * espera `id` y `esValida` (motor.ts) descarta la fila sin él: sin el
 * mapeo en `clienteNubeDe.tirar`, la vuelta ignoraba TODAS las filas en
 * silencio (`ignorados: 385` con la nube real) y ningún segundo
 * dispositivo podía bajar nada — el login online de empleado nuevo
 * fallaba siempre con «sin-registro». Los tests existentes no lo cazaban
 * porque sus nubes falsas devuelven filas con la forma del cliente (`id`).
 *
 * La nube falsa de este archivo devuelve filas con la FORMA REAL del
 * servidor (`registro_id`, sin `id`) a través de un `rpc` falso, y la
 * vuelta real (`sincronizarNube` + `clienteNubeDe`) debe aplicarlas.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

// Escenario empleado (login online): llave de cuentas encendida (ADR-0015);
// con la llave apagada las filas de equipo no se aplican (oleada 1).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarNube, clienteNubeDe } from '../src/sync/nube';
import { buscarEmpleadoPorUsuario } from '../src/services/sesionEmpleado';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const TS = 1796900000000; // 2026-12-10, en el pasado: no es marca futura.

/** Filas con la forma REAL que devuelve `sync_tirar` (sin `id`). */
function filasServidor() {
  return [
    {
      user_id: 'uid-jefe',
      tabla: 'empleados',
      registro_id: 'emp-muse',
      dispositivo: 'dev_jefe',
      ts: TS,
      borrado: false,
      datos: {
        nombre: 'muse',
        pinHash: '',
        usuario: 'muse',
        activo: true,
        caducidadCredencial: '2026-12-17T00:00:00.000Z',
        fechaRevocacion: null,
      },
      version: 1,
      actualizado_en: '2026-12-10T20:00:00.000Z',
    },
    {
      user_id: 'uid-jefe',
      tabla: 'productos',
      registro_id: 'p1',
      dispositivo: 'dev_jefe',
      ts: TS,
      borrado: false,
      datos: { nombre: 'Uno', precio: 10 },
      version: 2,
      actualizado_en: '2026-12-10T20:00:00.000Z',
    },
  ];
}

/** Cliente de Supabase falso: `rpc` devuelve filas con forma de servidor. */
function supabaseFalso(filas) {
  return {
    rpc: async (fn, params) => {
      if (fn === 'sync_tirar') {
        const desde = params?.desde ?? 0;
        const limite = params?.limite ?? 500;
        const lista = filas
          .filter((f) => f.version > desde)
          .sort((a, b) => a.version - b.version)
          .slice(0, limite);
        return { data: lista, error: null };
      }
      if (fn === 'sync_empujar') return { data: 0, error: null };
      return { data: null, error: new Error('rpc desconocido: ' + fn) };
    },
  };
}

const Empleado = new TiendaProDB('SyncTirarRegistroId');
const ctxEmpleado = { db: Empleado, seg: instalarSeguimiento(Empleado, { dispositivo: 'dev_ana' }) };

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(async () => {
  await limpiar(ctxEmpleado);
});

afterAll(async () => {
  await Empleado.delete();
});

describe('sync_tirar devuelve registro_id (no id)', () => {
  it('cliente.tirar mapea registro_id a id y conserva version y el resto', async () => {
    const cliente = clienteNubeDe(supabaseFalso(filasServidor()));
    const traidas = await cliente.tirar(0, 500);
    expect(traidas).toHaveLength(2);
    expect(traidas[0].id).toBe('emp-muse');
    expect(traidas[0].version).toBe(1);
    expect(traidas[0].tabla).toBe('empleados');
    expect(traidas[0].ts).toBe(TS);
    expect(traidas[0].datos).toEqual({
      nombre: 'muse',
      pinHash: '',
      usuario: 'muse',
      activo: true,
      caducidadCredencial: '2026-12-17T00:00:00.000Z',
      fechaRevocacion: null,
    });
    expect(traidas[1].id).toBe('p1');
    expect(traidas[1].version).toBe(2);
    expect(traidas.every((f) => typeof f.id === 'string' && f.id.length > 0)).toBe(true);
  });

  it('cliente.tirar respeta id cuando la fila ya lo trae', async () => {
    const fila = {
      tabla: 'productos',
      id: 'px',
      dispositivo: 'dev_jefe',
      ts: TS,
      borrado: false,
      datos: { nombre: 'X' },
      version: 7,
    };
    const cliente = clienteNubeDe(supabaseFalso([fila]));
    const traidas = await cliente.tirar(0, 500);
    expect(traidas).toHaveLength(1);
    expect(traidas[0].id).toBe('px');
    expect(traidas[0].version).toBe(7);
  });

  it('la vuelta aplica las filas con forma de servidor: el registro del empleado baja', async () => {
    const cliente = clienteNubeDe(supabaseFalso(filasServidor()));
    const r = await sincronizarNube(ctxEmpleado, cliente);
    expect(r.aplicados).toBe(2);
    expect(r.ignorados).toBe(0);
    expect(r.descartes).toBe(0);
    const empleado = buscarEmpleadoPorUsuario(await Empleado.empleados.toArray(), 'muse');
    expect(empleado).toBeDefined();
    expect(empleado?.activo).toBe(true);
    expect(empleado?.id).toBe('emp-muse');
    expect(await Empleado.productos.get('p1')).toMatchObject({ nombre: 'Uno' });
    // Segunda vuelta: el cursor avanzó (version) y no re-aplica nada.
    const r2 = await sincronizarNube(ctxEmpleado, cliente);
    expect(r2.aplicados).toBe(0);
    expect(r2.enviado).toBe(0);
  });
});
