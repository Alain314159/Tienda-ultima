/**
 * Sync mutuo por nube entre jefe y empleado (Lote A5, requisito de Alain
 * 2026-12-07: «Los dos deben actualizarse mutuamente»).
 *
 * El servidor falso modela el contrato de la migración 0003
 * (supabase/migrations/0003_miembros_tienda.sql, aplicada y verificada):
 * `tienda_de(uid)` resuelve la tienda por membresía activa (miembro ->
 * tienda del jefe; si no, su propio uid), `sync_empujar` guarda bajo el
 * uid del DUEÑO y `sync_tirar` devuelve las filas de la tienda con el
 * cerrojo por rol (el empleado solo recibe 8 tablas: productos, lotes,
 * ventas, fiados, empleados, dispositivos, miembros, avisos).
 *
 * Contrato: las ventas del empleado van al jefe y los productos/precios/
 * stock del jefe van al empleado; sin membresía no hay intercambio; y el
 * empleado no recibe las tablas del jefe fuera de su cerrojo.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarNube } from '../src/sync/nube';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

/** Tablas que el cerrojo por rol (D2, migración 0003 §4) deja bajar al empleado. */
const TABLAS_EMPLEADO = ['productos', 'lotes', 'ventas', 'fiados', 'empleados', 'dispositivos', 'miembros', 'avisos'];

/** Nube en memoria con la misma regla que el SQL 0003: gana (ts, dispositivo) mayor. */
function nubeTiendaFalsa() {
  const miembros = new Map();
  const porTienda = new Map();
  let version = 0;
  const filasDe = (tienda) => {
    if (!porTienda.has(tienda)) porTienda.set(tienda, new Map());
    return porTienda.get(tienda);
  };
  const tiendaDe = (uid) => miembros.get(uid) ?? uid;
  return {
    reset: () => {
      miembros.clear();
      porTienda.clear();
    },
    aprobar: (tiendaUid, miembroUid) => miembros.set(miembroUid, tiendaUid),
    revocar: (miembroUid) => miembros.delete(miembroUid),
    para(uid) {
      return {
        async empujar(lote) {
          const tienda = tiendaDe(uid);
          let aceptadas = 0;
          for (const f of lote) {
            const m = filasDe(tienda);
            const actual = m.get(f.tabla + '|' + f.id);
            const gana = !actual || f.ts > actual.ts || (f.ts === actual.ts && f.dispositivo > actual.dispositivo);
            if (gana) {
              m.set(f.tabla + '|' + f.id, { ...f, version: ++version });
              aceptadas++;
            }
          }
          return aceptadas;
        },
        async tirar(desde) {
          const tienda = tiendaDe(uid);
          const esEmpleado = miembros.has(uid);
          return [...filasDe(tienda).values()]
            .filter((f) => f.version > desde)
            .filter((f) => !esEmpleado || TABLAS_EMPLEADO.includes(f.tabla))
            .sort((a, b) => a.version - b.version);
        },
      };
    },
  };
}

const nube = nubeTiendaFalsa();
const Jefe = new TiendaProDB('SyncTiendaJefe');
const Empleado = new TiendaProDB('SyncTiendaEmpleado');
const Ajeno = new TiendaProDB('SyncTiendaAjeno');
const ctxJefe = { db: Jefe, seg: instalarSeguimiento(Jefe, { dispositivo: 'dev_jefe' }) };
const ctxEmpleado = { db: Empleado, seg: instalarSeguimiento(Empleado, { dispositivo: 'dev_ana' }) };
const ctxAjeno = { db: Ajeno, seg: instalarSeguimiento(Ajeno, { dispositivo: 'dev_xxx' }) };
const clienteJefe = nube.para('uid-jefe');
const clienteAna = nube.para('uid-ana');
const clienteAjeno = nube.para('uid-ajeno');

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(async () => {
  nube.reset();
  await Promise.all([limpiar(ctxJefe), limpiar(ctxEmpleado), limpiar(ctxAjeno)]);
});
afterAll(async () => {
  await Promise.all([Jefe.delete(), Empleado.delete(), Ajeno.delete()]);
});

const aprobarAna = () => nube.aprobar('uid-jefe', 'uid-ana');

describe('sync mutuo por nube entre jefe y empleado', () => {
  it('jefe → empleado: productos, precios y stock llegan al empleado', async () => {
    await Jefe.productos.put({ id: 'p1', nombre: 'Arroz', precio: 250 });
    await Jefe.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 200,
      fecha: '2026-12-07',
    });
    await sincronizarNube(ctxJefe, clienteJefe);
    aprobarAna();
    const r = await sincronizarNube(ctxEmpleado, clienteAna);
    expect(r.aplicados).toBe(2);
    expect(await Empleado.productos.get('p1')).toMatchObject({ nombre: 'Arroz', precio: 250 });
    expect(await Empleado.lotes.get('l1')).toMatchObject({ productoId: 'p1', cantidadInicial: 10 });
  });

  it('empleado → jefe: la venta del empleado llega al jefe', async () => {
    aprobarAna();
    await Empleado.ventas.put({
      id: 'v1',
      fecha: '2026-12-07',
      items: [{ nombre: 'Arroz', precio: 500, cantidad: 1, costo: 450, ganancia: 50 }],
      total: 500,
      ganancia: 50,
      vendedor: 'emp_ana',
      dispositivo: 'dev_ana',
    });
    await sincronizarNube(ctxEmpleado, clienteAna);
    const r = await sincronizarNube(ctxJefe, clienteJefe);
    expect(r.aplicados).toBe(1);
    expect(await Jefe.ventas.get('v1')).toMatchObject({ total: 500, vendedor: 'emp_ana', dispositivo: 'dev_ana' });
  });

  it('los dos sentidos a la vez: el precio nuevo del jefe y la venta nueva del empleado', async () => {
    await Jefe.productos.put({ id: 'p1', nombre: 'Arroz', precio: 250 });
    await sincronizarNube(ctxJefe, clienteJefe);
    aprobarAna();
    await sincronizarNube(ctxEmpleado, clienteAna);
    await Jefe.productos.update('p1', { precio: 300 });
    await Empleado.ventas.put({
      id: 'v2',
      fecha: '2026-12-07',
      items: [{ nombre: 'Arroz', precio: 700, cantidad: 1, costo: 630, ganancia: 70 }],
      total: 700,
      ganancia: 70,
      vendedor: 'emp_ana',
      dispositivo: 'dev_ana',
    });
    await sincronizarNube(ctxEmpleado, clienteAna);
    await sincronizarNube(ctxJefe, clienteJefe);
    await sincronizarNube(ctxEmpleado, clienteAna);
    expect((await Empleado.productos.get('p1')).precio).toBe(300);
    expect(await Jefe.ventas.get('v2')).toMatchObject({ total: 700 });
  });

  it('sin membresía no hay intercambio en ningún sentido', async () => {
    await Jefe.productos.put({ id: 'p1', nombre: 'Arroz', precio: 250 });
    await sincronizarNube(ctxJefe, clienteJefe);
    await Empleado.ventas.put({
      id: 'v1',
      fecha: '2026-12-07',
      items: [{ nombre: 'Arroz', precio: 500, cantidad: 1, costo: 450, ganancia: 50 }],
      total: 500,
      ganancia: 50,
      vendedor: 'emp_ana',
      dispositivo: 'dev_ana',
    });
    await sincronizarNube(ctxEmpleado, clienteAna);
    expect((await sincronizarNube(ctxEmpleado, clienteAna)).aplicados).toBe(0);
    expect(await Empleado.productos.count()).toBe(0);
    expect((await sincronizarNube(ctxJefe, clienteJefe)).aplicados).toBe(0);
    expect(await Jefe.ventas.count()).toBe(0);
  });

  it('el empleado no recibe las tablas del jefe fuera de su cerrojo (D2)', async () => {
    await Jefe.socios.put({ id: 's1', nombre: 'Socio', fecha: '2026-12-07', aporte: 1000, porcentaje: 50 });
    await Jefe.productos.put({ id: 'p1', nombre: 'Arroz', precio: 250 });
    await sincronizarNube(ctxJefe, clienteJefe);
    aprobarAna();
    const r = await sincronizarNube(ctxEmpleado, clienteAna);
    expect(r.aplicados).toBe(1);
    expect(await Empleado.productos.get('p1')).toMatchObject({ precio: 250 });
    expect(await Empleado.socios.count()).toBe(0);
  });

  it('una cuenta ajena no ve nada de la tienda', async () => {
    await Jefe.productos.put({ id: 'p1', nombre: 'Arroz', precio: 250 });
    await sincronizarNube(ctxJefe, clienteJefe);
    aprobarAna();
    await Empleado.ventas.put({
      id: 'v1',
      fecha: '2026-12-07',
      items: [{ nombre: 'Arroz', precio: 500, cantidad: 1, costo: 450, ganancia: 50 }],
      total: 500,
      ganancia: 50,
      vendedor: 'emp_ana',
      dispositivo: 'dev_ana',
    });
    await sincronizarNube(ctxEmpleado, clienteAna);
    expect((await sincronizarNube(ctxAjeno, clienteAjeno)).aplicados).toBe(0);
    expect(await Ajeno.productos.count()).toBe(0);
    expect(await Ajeno.ventas.count()).toBe(0);
  });
});
