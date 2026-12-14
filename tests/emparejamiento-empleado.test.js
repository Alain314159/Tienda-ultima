/**
 * Emparejamiento jefe ↔ empleado por WiFi (Lote A5, D9 nuevo; requisito
 * de Alain 2026-12-07: «Los dos deben actualizarse mutuamente»).
 *
 * El emparejamiento inicial (SyncWifi, «Me uno como empleado») entrega
 * los datos en AMBOS sentidos, no solo el acceso: el teléfono del
 * empleado recibe el estado completo del jefe (productos con precios,
 * stock y su fila de empleado con usuario + contraseña) y el jefe recibe
 * lo del empleado (sus ventas). En los enlaces siguientes solo viaja lo
 * nuevo, también en los dos sentidos.
 *
 * Es la misma sesión que `sincronizarPorCanal` (src/sync/enlace.ts): dos
 * bases unidas por un canal de memoria, como en sync-enlace.test.js.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarPorCanal } from '../src/sync/enlace';
import { hashPin, verificarPin } from '../src/services/pin';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const Jefe = new TiendaProDB('EmpEmpleadoJefe');
const Empleado = new TiendaProDB('EmpEmpleadoEmpleado');
const ctxJefe = { db: Jefe, seg: instalarSeguimiento(Jefe, { dispositivo: 'dev_jefe' }) };
const ctxEmpleado = { db: Empleado, seg: instalarSeguimiento(Empleado, { dispositivo: 'dev_ana' }) };

/** Dos canales conectados entre sí; la entrega es diferida, como en la red. */
function parDeCanales() {
  const receptores = [[], []];
  const lado = (yo) => ({
    abierto: Promise.resolve(),
    enviar: (texto) => {
      setTimeout(() => {
        for (const f of receptores[1 - yo]) f(texto);
      }, 0);
    },
    alRecibir: (fn) => {
      receptores[yo].push(fn);
    },
    cerrar: () => {},
  });
  return { a: lado(0), b: lado(1) };
}

const emparejar = async (opciones) => {
  const { a, b } = parDeCanales();
  const [rj, re] = await Promise.all([
    sincronizarPorCanal(ctxJefe, a, opciones),
    sincronizarPorCanal(ctxEmpleado, b, opciones),
  ]);
  return { rj, re };
};

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(() => Promise.all([limpiar(ctxJefe), limpiar(ctxEmpleado)]));
afterAll(async () => {
  await Jefe.delete();
  await Empleado.delete();
});

async function filaEmpleadoAna() {
  return {
    id: 'emp_ana',
    nombre: 'Ana',
    pinHash: await hashPin('1234'),
    usuario: 'ana',
    claveHash: await hashPin('secreta1'),
    cuentaId: 'abcd1234',
    activo: true,
  };
}

const ventaEmpleado = (id) => ({
  id,
  fecha: '2026-12-07',
  items: [{ nombre: 'Arroz', precio: 500, cantidad: 1, costo: 450, ganancia: 50 }],
  total: 500,
  ganancia: 50,
  vendedor: 'emp_ana',
  dispositivo: 'dev_ana',
});

describe('emparejamiento jefe ↔ empleado por WiFi', () => {
  it('primer emparejamiento: el empleado recibe productos, precios, stock y su acceso; el jefe recibe la venta', async () => {
    await Jefe.productos.put({ id: 'p1', nombre: 'Arroz', precio: 250 });
    await Jefe.productos.put({ id: 'p2', nombre: 'Frijol', precio: 180 });
    await Jefe.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 200,
      fecha: '2026-12-07',
    });
    await Jefe.empleados.put(await filaEmpleadoAna());
    await Empleado.ventas.put(ventaEmpleado('v1'));

    const { rj, re } = await emparejar();

    // Jefe → empleado: todo el estado (productos, lotes, empleado).
    expect(re.aplicados).toBe(4);
    expect(await Empleado.productos.get('p1')).toMatchObject({ nombre: 'Arroz', precio: 250 });
    expect(await Empleado.productos.get('p2')).toMatchObject({ precio: 180 });
    expect(await Empleado.lotes.get('l1')).toMatchObject({ productoId: 'p1', cantidadInicial: 10 });
    const ana = await Empleado.empleados.get('emp_ana');
    expect(ana).toMatchObject({ nombre: 'Ana', usuario: 'ana', cuentaId: 'abcd1234' });
    // Con la fila recibida ya puede entrar: el hash verifica su contraseña.
    expect(await verificarPin('secreta1', ana.claveHash)).toBe(true);
    expect(await verificarPin('mala99', ana.claveHash)).toBe(false);

    // Empleado → jefe: la venta llega con su vendedor y su dispositivo.
    expect(rj.aplicados).toBe(1);
    expect(await Jefe.ventas.get('v1')).toMatchObject({ total: 500, vendedor: 'emp_ana', dispositivo: 'dev_ana' });
  });

  it('siguiente emparejamiento: el precio nuevo del jefe y la venta nueva del empleado viajan a la vez', async () => {
    await Jefe.productos.put({ id: 'p1', nombre: 'Arroz', precio: 250 });
    await Jefe.empleados.put(await filaEmpleadoAna());
    await emparejar();

    await Jefe.productos.update('p1', { precio: 300 });
    await Empleado.ventas.put(ventaEmpleado('v2'));
    const { rj, re } = await emparejar();

    expect(re.aplicados).toBe(1);
    expect((await Empleado.productos.get('p1')).precio).toBe(300);
    expect(rj.aplicados).toBe(1);
    expect(await Jefe.ventas.get('v2')).toMatchObject({ total: 500, vendedor: 'emp_ana' });
  });
});
