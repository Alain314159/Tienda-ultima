/**
 * Tests de los campos de vendedor/dispositivo/conflicto (Lote A1b).
 *
 * Los tipos son contrato en tiempo de compilación (los verifica
 * `npm run typecheck` y las aserciones de `tests/tipos-vendedor.tipos.ts`);
 * aquí se comprueba en ejecución que los campos existen, son opcionales y
 * que las ventas viejas sin vendedor quedan como «jefe» (D10), y que los
 * campos nuevos sobreviven a un ciclo Dexie (put/get) sin migración de
 * esquema: son propiedades de la fila, no índices nuevos.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';

import { vendedorDeVenta } from '../src/types/index';
import { TiendaProDB } from '../src/db';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const ventaBase = (over = {}) => ({
  id: 'v1',
  fecha: '2026-12-06T12:00:00.000Z',
  items: [
    {
      productoId: 'p1',
      nombre: 'Refresco',
      cantidad: 2,
      precio: 15,
      costo: 10,
      ganancia: 10,
    },
  ],
  total: 30,
  ganancia: 10,
  ...over,
});

const abonoBase = (over = {}) => ({
  id: 'ab1',
  fecha: '2026-12-06T12:00:00.000Z',
  monto: 100,
  ...over,
});

const fiadoBase = (over = {}) => ({
  id: 'f1',
  ventaId: 'v1',
  cliente: 'María',
  total: 300,
  abonado: 100,
  saldoPendiente: 200,
  fechaVenta: '2026-12-06T12:00:00.000Z',
  estado: 'pendiente',
  abonos: [abonoBase()],
  ...over,
});

describe('Venta: vendedor / dispositivo / estadoConflicto son opcionales', () => {
  it('una venta vieja (sin los campos) es válida y queda como «jefe» (D10)', () => {
    const v = ventaBase();
    expect('vendedor' in v).toBe(false);
    expect('dispositivo' in v).toBe(false);
    expect('estadoConflicto' in v).toBe(false);
    expect(vendedorDeVenta(v)).toBe('jefe');
  });

  it('la venta del empleado lleva su vendedor y su dispositivo', () => {
    const v = ventaBase({ vendedor: 'Ana', dispositivo: 'dev_aaa' });
    expect(vendedorDeVenta(v)).toBe('Ana');
    expect(v.dispositivo).toBe('dev_aaa');
  });

  it('el jefe puede estampar su propio nombre, pero nunca es obligatorio', () => {
    expect(vendedorDeVenta(ventaBase({ vendedor: 'jefe' }))).toBe('jefe');
    expect(vendedorDeVenta(ventaBase({ vendedor: undefined }))).toBe('jefe');
  });

  it('estadoConflicto acepta los dos valores del diseño §4 y null/ausente', () => {
    for (const estado of ['sin-stock', 'fuera-periodo', null, undefined]) {
      const v = estado === undefined ? ventaBase() : ventaBase({ estadoConflicto: estado });
      expect(v.estadoConflicto ?? null).toBe(estado ?? null);
    }
    // Un valor fuera de la unión no es un estado de conflicto válido.
    expect(['sin-stock', 'fuera-periodo']).not.toContain('otro');
  });
});

describe('Fiado / AbonoFiado: cobradoPor / dispositivo son opcionales', () => {
  it('un fiado viejo (sin los campos) es válido', () => {
    const f = fiadoBase();
    expect('cobradoPor' in f).toBe(false);
    expect('dispositivo' in f).toBe(false);
    expect(f.abonos[0].cobradoPor).toBeUndefined();
  });

  it('el abono del empleado lleva quién lo cobró y desde qué teléfono', () => {
    const f = fiadoBase({
      cobradoPor: 'Ana',
      dispositivo: 'dev_aaa',
      abonos: [abonoBase({ cobradoPor: 'Ana', dispositivo: 'dev_aaa' })],
    });
    expect(f.cobradoPor).toBe('Ana');
    expect(f.dispositivo).toBe('dev_aaa');
    expect(f.abonos[0].cobradoPor).toBe('Ana');
    expect(f.abonos[0].dispositivo).toBe('dev_aaa');
  });
});

describe('Dexie: los campos nuevos sobreviven sin migración de esquema', () => {
  const NOMBRE = 'TiendaProDB-tipos-vendedor';
  let base;

  afterEach(async () => {
    if (base) {
      try {
        await base.close();
      } catch {
        // Ya cerrada: no pasa nada.
      }
    }
    base = undefined;
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(NOMBRE);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('deleteDatabase bloqueado'));
    });
  });

  it('una venta con vendedor/dispositivo/estadoConflicto se lee igual que se guardó', async () => {
    base = new TiendaProDB(NOMBRE);
    await base.open();
    await base.ventas.put(ventaBase({ vendedor: 'Ana', dispositivo: 'dev_aaa', estadoConflicto: 'sin-stock' }));
    const leida = await base.ventas.get('v1');
    expect(leida.vendedor).toBe('Ana');
    expect(leida.dispositivo).toBe('dev_aaa');
    expect(leida.estadoConflicto).toBe('sin-stock');
    expect(vendedorDeVenta(leida)).toBe('Ana');
  });

  it('una venta vieja sin los campos se lee igual y queda como «jefe»', async () => {
    base = new TiendaProDB(NOMBRE);
    await base.open();
    await base.ventas.put(ventaBase({ id: 'v-vieja' }));
    const leida = await base.ventas.get('v-vieja');
    expect(leida.vendedor).toBeUndefined();
    expect(leida.dispositivo).toBeUndefined();
    expect(leida.estadoConflicto).toBeUndefined();
    expect(vendedorDeVenta(leida)).toBe('jefe');
  });

  it('un fiado con cobradoPor/dispositivo se lee igual que se guardó', async () => {
    base = new TiendaProDB(NOMBRE);
    await base.open();
    await base.fiados.put(
      fiadoBase({
        cobradoPor: 'Luis',
        dispositivo: 'dev_bbb',
        abonos: [abonoBase({ cobradoPor: 'Luis', dispositivo: 'dev_bbb' })],
      })
    );
    const leido = await base.fiados.get('f1');
    expect(leido.cobradoPor).toBe('Luis');
    expect(leido.dispositivo).toBe('dev_bbb');
    expect(leido.abonos[0].cobradoPor).toBe('Luis');
    expect(leido.abonos[0].dispositivo).toBe('dev_bbb');
  });
});
