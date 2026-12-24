/**
 * SSOT caja/fiado (frente z17-datos-ssot).
 *
 * Caja: `saldoCajaDe` es la única fórmula. La caja de pantalla
 * (`useCajaStore.saldoCaja`, la que leen Dashboard/Caja/Resúmenes)
 * debe dar el mismo número con el agregado de arranque, con las
 * tablas enteras en memoria y con la lectura fresca de la BD
 * (`saldoCajaFresco`, la que validan compras/retiros/arqueos).
 *
 * Fiado: la fuente es `total + abonos[]`; `abonado`,
 * `saldoPendiente` y `estado` son copias derivadas. Una copia vieja
 * o contradictoria no esconde deuda ni la inventa en ninguna vista
 * (Fiados, Clientes, deuda total), y la caché de saldos por cliente
 * se refresca al recargar fiados: tras abonar/saldar sin tocar
 * Clientes, el saldo del cliente ya es el nuevo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { n, m } from '../src/utils/numero';
import { saldoCajaDe, saldoCajaFresco } from '../src/services/saldoCaja';
import {
  abonadoDe,
  clasificarFiado,
  copiasDerivadasDe,
  estadoFiadoDe,
  reconciliarFiado,
  saldoPendienteDe,
} from '../src/types';
import { cargarInicioStores, asegurarStores } from '../src/stores/recarga';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useFiadosStore, deudaTotalCliente, nuevoFiado } from '../src/stores/useFiadosStore';
import { useClientesStore } from '../src/stores/useClientesStore';

const SEMILLA = Number(process.env.FC_SEED) || 20261224;
const OPCIONES = (numRuns) => ({ seed: SEMILLA, numRuns });
const centavos = (min, max) => fc.integer({ min, max }).map((c) => c / 100);

const AHORA = '2026-12-24T12:00:00.000Z';

function fiado(extra = {}) {
  return {
    id: 'f1',
    ventaId: 'v1',
    cliente: 'Ana',
    clienteId: 'c1',
    total: 100,
    abonado: 0,
    saldoPendiente: 100,
    fechaVenta: AHORA,
    fechaVencimiento: null,
    estado: 'pendiente',
    abonos: [],
    ...extra,
  };
}

const abono = (id, monto) => ({ id, fecha: AHORA, registradaEn: AHORA, monto, movId: 'mc-' + id });

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.ajustes.clear(),
    db.fiados.clear(),
    db.clientes.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.socios.clear(),
    db.cierres.clear(),
    db.asientos.clear(),
    db.cambios.clear(),
    db.config.clear(),
  ]);
});

describe('SSOT fiado: copias derivadas de total + abonos[]', () => {
  it('propiedad: con copias basura, abonado + saldo = total y reconciliar es idempotente', () => {
    fc.assert(
      fc.property(
        centavos(0, 200000),
        fc.array(centavos(0, 100000), { maxLength: 6 }),
        centavos(0, 200000),
        centavos(0, 200000),
        fc.constantFrom('pendiente', 'pagado'),
        (total, montos, abonadoBasura, saldoBasura, estadoBasura) => {
          const f = fiado({
            total,
            abonado: abonadoBasura,
            saldoPendiente: saldoBasura,
            estado: estadoBasura,
            abonos: montos.map((monto, i) => abono('ab' + i, monto)),
          });
          const copias = copiasDerivadasDe(f);
          expect(m(copias.abonado + copias.saldoPendiente)).toBe(m(total));
          expect(copias.saldoPendiente).toBeGreaterThanOrEqual(0);
          expect(copias.estado).toBe(copias.saldoPendiente === 0 ? 'pagado' : 'pendiente');
          expect(abonadoDe(f)).toBe(copias.abonado);
          expect(saldoPendienteDe(f)).toBe(copias.saldoPendiente);
          expect(estadoFiadoDe(f)).toBe(copias.estado);
          const reconciliado = reconciliarFiado(f);
          expect(reconciliado.abonado).toBe(copias.abonado);
          expect(reconciliado.saldoPendiente).toBe(copias.saldoPendiente);
          expect(reconciliarFiado(reconciliado)).toBe(reconciliado);
          return true;
        }
      ),
      OPCIONES(300)
    );
  });

  it('copia vieja no esconde deuda: estado pagado y abonado viejo, abonos mandan', () => {
    const f = fiado({ abonado: 10, saldoPendiente: 999, estado: 'pagado', abonos: [abono('a1', 60)] });
    expect(saldoPendienteDe(f)).toBe(40);
    expect(abonadoDe(f)).toBe(60);
    expect(estadoFiadoDe(f)).toBe('pendiente');
    expect(clasificarFiado(f)).toMatchObject({ clase: 'pendiente', saldo: 40 });
  });

  it('copia vieja no inventa deuda: pendiente con abonos que saldan es pagado', () => {
    const f = fiado({ abonado: 10, saldoPendiente: 90, estado: 'pendiente', abonos: [abono('a1', 100)] });
    expect(saldoPendienteDe(f)).toBe(0);
    expect(estadoFiadoDe(f)).toBe('pagado');
    expect(clasificarFiado(f)).toMatchObject({ clase: 'saldado', saldo: 0 });
  });

  it('centavo: resto ≤ 0,01 con abono salda; total 0,01 sin abonos se debe; total 0 no debe', () => {
    const casi = fiado({ total: 50.005, abonos: [abono('a1', 50)] });
    expect(reconciliarFiado(casi)).toMatchObject({ abonado: 50.005, saldoPendiente: 0, estado: 'pagado' });
    const centavo = fiado({ total: 0.01, abonado: 0, saldoPendiente: 0, estado: 'pagado' });
    expect(saldoPendienteDe(centavo)).toBe(0.01);
    expect(estadoFiadoDe(centavo)).toBe('pendiente');
    const cero = nuevoFiado({ id: 'v0', fecha: AHORA, total: 0 }, 'Ana');
    expect(cero).toMatchObject({ abonado: 0, saldoPendiente: 0, estado: 'pagado' });
  });

  it('legado sin historial: abonado mayor que la suma no resucita deuda al abonar ni al corregir', async () => {
    await db.clientes.put({ id: 'c1', nombre: 'Ana', creadoEn: 1 });
    await db.fiados.put(fiado({ abonado: 40, saldoPendiente: 60, abonos: [] }));
    const fiados = useFiadosStore();
    await fiados.cargarFiados();
    expect(saldoPendienteDe(fiados.fiados[0])).toBe(60);
    expect(useClientesStore().saldoDe('c1')).toBe(60);

    const trasAbono = await fiados.registrarAbono('f1', 10);
    expect(trasAbono.abonado).toBe(50);
    expect(trasAbono.saldoPendiente).toBe(50);
    expect(trasAbono.abonos.reduce((s, a) => s + n(a.monto), 0)).toBe(10);
    expect(useClientesStore().saldoDe('c1')).toBe(50);

    const abonoNuevo = trasAbono.abonos[trasAbono.abonos.length - 1];
    const trasCorregir = await fiados.corregirAbono('f1', abonoNuevo.id, 0, 'Error al teclear');
    expect(trasCorregir.fiado.abonado).toBe(40);
    expect(trasCorregir.fiado.saldoPendiente).toBe(60);
    expect(useClientesStore().saldoDe('c1')).toBe(60);
  });
});

describe('SSOT fiado: propiedad entre vistas y caché de cliente', () => {
  it('Fiados, Clientes y deuda total dicen el mismo por cobrar con copias viejas', async () => {
    await db.clientes.bulkPut([
      { id: 'c1', nombre: 'Ana', creadoEn: 1 },
      { id: 'c2', nombre: 'Luis', creadoEn: 2 },
    ]);
    await db.fiados.bulkPut([
      // Debe 40 aunque la copia diga pagado/abonado 10.
      fiado({
        id: 'f1',
        clienteId: 'c1',
        abonado: 10,
        saldoPendiente: 999,
        estado: 'pagado',
        abonos: [abono('a1', 60)],
      }),
      // Saldado aunque la copia diga pendiente.
      fiado({ id: 'f2', clienteId: 'c1', total: 50, abonado: 0, saldoPendiente: 50, abonos: [abono('a2', 50)] }),
      fiado({ id: 'f3', cliente: 'Luis', clienteId: 'c2', total: 30, saldoPendiente: 30 }),
    ]);
    const fiados = useFiadosStore();
    await fiados.cargarFiados();
    const clientes = useClientesStore();
    await clientes.cargarClientes();

    expect(fiados.totalPorCobrar).toBe(70);
    expect(clientes.totalPorCobrarClientes).toBe(fiados.totalPorCobrar);
    expect(clientes.saldoDe('c1')).toBe(40);
    expect(deudaTotalCliente(fiados.fiados, { clienteId: 'c1', cliente: 'Ana' })).toBe(clientes.saldoDe('c1'));
    expect(fiados.fiadosPendientes.map((f) => f.id).sort()).toEqual(['f1', 'f3']);
    expect(fiados.fiadosPagados.map((f) => f.id)).toEqual(['f2']);
  });

  it('regresión caché: abonar y saldar refrescan el saldo del cliente sin pasar por Clientes', async () => {
    await db.clientes.put({ id: 'c1', nombre: 'Ana', creadoEn: 1 });
    await db.fiados.put(fiado({}));
    const fiados = useFiadosStore();
    await fiados.cargarFiados();
    const clientes = useClientesStore();
    await clientes.cargarClientes();
    expect(clientes.saldoDe('c1')).toBe(100);
    expect(clientes.deudores.map((c) => c.id)).toEqual(['c1']);

    await fiados.registrarAbono('f1', 30);
    expect(clientes.saldoDe('c1')).toBe(70);
    expect(fiados.totalPorCobrar).toBe(70);
    expect(clientes.totalPorCobrarClientes).toBe(70);

    await fiados.saldarFiado('f1');
    expect(clientes.saldoDe('c1')).toBe(0);
    expect(clientes.deudores).toEqual([]);
    expect(fiados.totalPorCobrar).toBe(0);
    const guardado = await db.fiados.get('f1');
    expect(guardado).toMatchObject({ abonado: 100, saldoPendiente: 0, estado: 'pagado' });
  });
});

describe('SSOT caja: una fórmula entre vistas', () => {
  it('pantalla (agregado y tablas enteras) = saldoCajaDe crudo = saldoCajaFresco', async () => {
    await db.config.put({ key: 'cfg', value: { periodoInicio: '2026-12-01T00:00:00.000Z', capitalInicial: 1000 } });
    await db.capital.bulkPut([
      // Fila portadora del capital inicial: ya está en cfg, no se suma dos veces.
      { id: 'capital-inicial', fecha: AHORA, monto: 1000, nota: 'Capital inicial', socioId: null, tipo: 'inicial' },
      { id: 'cap1', fecha: AHORA, monto: 200, nota: 'Aporte', socioId: null },
    ]);
    await db.socios.bulkPut([
      { id: 's1', nombre: 'Activo', porcentaje: 50, aporte: 300, activo: true },
      { id: 's2', nombre: 'Inactivo', porcentaje: 50, aporte: 999, activo: false },
    ]);
    await db.ventas.bulkPut([
      { id: 'v1', fecha: AHORA, items: [], total: 100, ganancia: 40, metodoPago: 'efectivo' },
      // Venta vieja sin método: cuenta como efectivo.
      { id: 'v2', fecha: AHORA, items: [], total: 50, ganancia: 20 },
      { id: 'v3', fecha: AHORA, items: [], total: 70, ganancia: 30, metodoPago: 'fiado' },
      { id: 'v4', fecha: AHORA, items: [], total: 80, ganancia: 30, metodoPago: 'efectivo', anulada: true },
    ]);
    await db.compras.bulkPut([
      { id: 'co1', fecha: AHORA, total: 120 },
      { id: 'co2', fecha: AHORA, total: 999, anulada: true },
    ]);
    await db.retiros.bulkPut([{ id: 'r1', fecha: AHORA, monto: 60, tipoRetiro: 'ganancia' }]);
    await db.movCaja.bulkPut([
      { id: 'mc1', fecha: AHORA, tipo: 'ingreso', monto: 25, concepto: 'Abono de fiado: Ana', metodoPago: 'efectivo' },
      { id: 'mc2', fecha: AHORA, tipo: 'egreso', monto: 15, concepto: 'Gasto: x', metodoPago: 'efectivo' },
    ]);

    // 1000 ini + (200+300) aportes + 150 efectivo − 120 compras − 60 retiros + 10 neto movCaja
    const esperado = 1480;
    const crudo = saldoCajaDe({
      capitalInicial: 1000,
      capital: await db.capital.toArray(),
      socios: await db.socios.toArray(),
      ventas: await db.ventas.toArray(),
      compras: await db.compras.toArray(),
      retiros: await db.retiros.toArray(),
      movCaja: await db.movCaja.toArray(),
    });
    expect(crudo).toBe(esperado);
    expect(await saldoCajaFresco(1000)).toBe(esperado);

    // Arranque: totales por agregado, tablas de historial sin materializar.
    await cargarInicioStores();
    expect(useConfigStore().capitalInicial).toBe(1000);
    expect(useCajaStore().saldoCaja).toBe(esperado);

    // Vistas que aseguran sus tablas: el número no se mueve.
    await asegurarStores('ventas', 'compras', 'capital', 'retiros', 'socios', 'movCaja');
    expect(useCajaStore().saldoCaja).toBe(esperado);
  });
});
