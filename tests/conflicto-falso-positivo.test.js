/**
 * Regresión del hallazgo 2 (prueba en dos pestañas, 2026-12-09):
 * «Ventas en conflicto» marcaba como fuera de período dos ventas hechas
 * ANTES del cierre (efectivo $160 13:10 y fiado $80 13:11 del 09/12,
 * cierre ~13:12).
 *
 * Causa: el cierre avanza `periodoInicio` al instante del cierre, así
 * que toda venta de ese día queda con fecha anterior al nuevo período y
 * el resolutor la marcaba 'fuera-periodo' aunque el cierre acababa de
 * contarla — y el cierre siguiente la volvía a contar (doble conteo).
 *
 * Contrato nuevo:
 * - El cierre estampa `contadaEnCierre` en TODAS las ventas que cuenta.
 * - El resolutor nunca marca 'fuera-periodo' una venta ya contada (marca
 *   directa, reconciliación de totales del cierre o marca de agua de
 *   `cambios`); si traía una marca vieja de antes del arreglo, la limpia.
 * - Una venta tardía de verdad (llegó cuando su período ya estaba
 *   cerrado y su dinero no se contó en ningún período) SÍ se marca y se
 *   cuenta una sola vez en el cierre siguiente.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import {
  resolverConflictosStock,
  cierreQueCubreFecha,
  cierreReconciliaConVentas,
  rangoCierre,
} from '../src/services/conflictos';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { inicioDiaLocal } from '../src/utils/fecha';

const HACE_MIN = (min) => new Date(Date.now() - min * 60000).toISOString();
const HACE_DIAS = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

async function limpiarDb() {
  await Promise.all([
    db.ventas.clear(),
    db.lotes.clear(),
    db.fiados.clear(),
    db.cierres.clear(),
    db.config.clear(),
    db.cambios.clear(),
  ]);
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiarDb();
  setActivePinia(createPinia());
  const configStore = useConfigStore();
  configStore.cfg.capitalInicial = 100;
  // Primer período: arranca a medianoche local de hoy, como la app.
  configStore.cfg.periodoInicio = inicioDiaLocal(new Date()).toISOString();
});

/** Venta de 1 lb con su lote: Café $160 (costo $100) o Azúcar $80 (costo $50). */
function ventaCafeAzucar(id, fecha, producto, extra = {}) {
  const defs = {
    cafe: { productoId: 'p_cafe', nombre: 'Café molido', precio: 160, costo: 100, loteId: 'l_cafe' },
    azucar: { productoId: 'p_azucar', nombre: 'Azúcar Moreno', precio: 80, costo: 50, loteId: 'l_azucar' },
  };
  const d = defs[producto];
  return {
    id,
    fecha,
    items: [
      {
        productoId: d.productoId,
        nombre: d.nombre,
        cantidad: 1,
        precio: d.precio,
        costo: d.costo,
        ganancia: d.precio - d.costo,
        lotesUsados: [{ loteId: d.loteId, cantidad: 1, costo: d.costo }],
      },
    ],
    total: d.precio,
    ganancia: d.precio - d.costo,
    anulada: false,
    ...extra,
  };
}

async function sembrarLotes() {
  await db.lotes.put({
    id: 'l_cafe',
    productoId: 'p_cafe',
    cantidadInicial: 10,
    cantidadVendida: 1,
    costo: 100,
    fecha: HACE_DIAS(1),
  });
  await db.lotes.put({
    id: 'l_azucar',
    productoId: 'p_azucar',
    cantidadInicial: 10,
    cantidadVendida: 1,
    costo: 50,
    fecha: HACE_DIAS(1),
  });
}

describe('falso positivo: ventas de antes del cierre', () => {
  it('el caso exacto del informe: efectivo $160 (13:10) y fiado $80 (13:11), cierre ~13:12', async () => {
    await sembrarLotes();
    await db.ventas.put(ventaCafeAzucar('v_efectivo', HACE_MIN(2), 'cafe'));
    await db.ventas.put(ventaCafeAzucar('v_fiado', HACE_MIN(1), 'azucar'));
    await useVentasStore().cargarVentas();
    // Caja primero a propósito (ciclo caja → capital → cierres).
    useCajaStore();
    const cierres = useCierresStore();

    const cierre = await cierres.cerrarPeriodo();
    expect(cierre.numVentas).toBe(2);
    expect(cierre.ventas).toBe(240);

    // Al abrir «Ventas en conflicto» el resolutor corría y las marcaba.
    const resumen = await resolverConflictosStock(db);
    expect(resumen.fueraPeriodo).toBe(0);

    await useVentasStore().cargarVentas();
    expect(useVentasStore().ventasEnConflicto).toHaveLength(0);
    const v1 = await db.ventas.get('v_efectivo');
    const v2 = await db.ventas.get('v_fiado');
    expect(v1.estadoConflicto ?? null).toBe(null);
    expect(v2.estadoConflicto ?? null).toBe(null);
    expect(v1.contadaEnCierre).toBe(cierre.id);
    expect(v2.contadaEnCierre).toBe(cierre.id);
  });

  it('el cierre siguiente no las vuelve a contar (nada de doble conteo)', async () => {
    await sembrarLotes();
    await db.ventas.put(ventaCafeAzucar('v_efectivo', HACE_MIN(2), 'cafe'));
    await db.ventas.put(ventaCafeAzucar('v_fiado', HACE_MIN(1), 'azucar'));
    await useVentasStore().cargarVentas();
    useCajaStore();
    const cierres = useCierresStore();

    await cierres.cerrarPeriodo();
    await resolverConflictosStock(db);

    const cierre2 = await cierres.cerrarPeriodo();
    expect(cierre2.numVentas).toBe(0);
    expect(cierre2.ventas).toBe(0);
  });

  it('cierre hecho ANTES del arreglo (sin marca): la evidencia del cierre limpia el falso positivo', async () => {
    // Simula la BD del informe: el cierre ya existe con sus totales,
    // las ventas no traen `contadaEnCierre` y una ya está marcada
    // 'fuera-periodo' por el resolutor viejo.
    const ini = inicioDiaLocal(new Date()).toISOString();
    const fin = new Date().toISOString();
    await sembrarLotes();
    await db.ventas.put(ventaCafeAzucar('v_efectivo', HACE_MIN(2), 'cafe', { estadoConflicto: 'fuera-periodo' }));
    await db.ventas.put(ventaCafeAzucar('v_fiado', HACE_MIN(1), 'azucar'));
    await db.cierres.put({
      id: 'c_viejo',
      periodo: 'Período viejo',
      periodoInicio: ini,
      periodoFin: fin,
      fecha: fin,
      ventas: 240,
      numVentas: 2,
      ganancia: 90,
    });
    await db.config.put({ key: 'cfg', value: { periodoInicio: fin, capitalInicial: 100 } });

    const resumen = await resolverConflictosStock(db);

    expect(resumen.fueraPeriodo).toBe(0);
    expect(resumen.limpiadas).toBe(1);
    await useVentasStore().cargarVentas();
    expect(useVentasStore().ventasEnConflicto).toHaveLength(0);
    const v1 = await db.ventas.get('v_efectivo');
    const v2 = await db.ventas.get('v_fiado');
    expect(v1.contadaEnCierre).toBe('c_viejo');
    expect(v2.contadaEnCierre).toBe('c_viejo');
  });
});

describe('venta tardía de verdad: sí es conflicto y cuenta una sola vez', () => {
  it('llegó cuando su período ya estaba cerrado y ningún cierre la cubre', async () => {
    const configStore = useConfigStore();
    configStore.cfg.periodoInicio = HACE_DIAS(30);
    await db.config.put({ key: 'cfg', value: { periodoInicio: HACE_DIAS(30), capitalInicial: 100 } });
    await sembrarLotes();
    await db.ventas.put(ventaCafeAzucar('v_tardia', HACE_DIAS(40), 'cafe'));
    await useVentasStore().cargarVentas();

    const resumen = await resolverConflictosStock(db);

    expect(resumen.fueraPeriodo).toBe(1);
    expect((await db.ventas.get('v_tardia')).estadoConflicto).toBe('fuera-periodo');
    await useVentasStore().cargarVentas();
    expect(useVentasStore().ventasEnConflicto.map((v) => v.id)).toEqual(['v_tardia']);
  });

  it('la tardía cuenta en el cierre siguiente (una sola vez) y queda estampada', async () => {
    const configStore = useConfigStore();
    configStore.cfg.periodoInicio = HACE_DIAS(30);
    await db.config.put({ key: 'cfg', value: { periodoInicio: HACE_DIAS(30), capitalInicial: 100 } });
    await sembrarLotes();
    await db.ventas.put(ventaCafeAzucar('v_tardia', HACE_DIAS(40), 'cafe'));
    await db.ventas.put(ventaCafeAzucar('v_actual', HACE_MIN(5), 'azucar'));
    await useVentasStore().cargarVentas();
    useCajaStore();
    const cierres = useCierresStore();

    await resolverConflictosStock(db);
    // Como hace VentasConflictoView: recargar el store tras el resolver,
    // para que el cierre vea la marca en memoria.
    await useVentasStore().cargarVentas();
    const cierre = await cierres.cerrarPeriodo();

    expect(cierre.numVentas).toBe(2);
    expect(cierre.ventas).toBe(240);
    const tardia = await db.ventas.get('v_tardia');
    expect(tardia.estadoConflicto).toBe(null);
    expect(tardia.tardiaContadaEnCierre).toBe(cierre.id);
    expect(tardia.contadaEnCierre).toBe(cierre.id);

    // El resolutor ya no la vuelve a marcar.
    const resumen = await resolverConflictosStock(db);
    expect(resumen.fueraPeriodo).toBe(0);
    await useVentasStore().cargarVentas();
    expect(useVentasStore().ventasEnConflicto).toHaveLength(0);
  });
});

describe('evidencia de cierre (pura)', () => {
  const rango = {
    id: 'c1',
    iniMs: new Date('2026-12-09T00:00:00').getTime(),
    finMs: new Date('2026-12-09T13:12:00').getTime(),
    numVentas: 2,
    ventasTotal: 240,
  };

  it('cierreQueCubreFecha: dentro del rango sí, fuera no', () => {
    expect(cierreQueCubreFecha('2026-12-09T13:10:00', [rango])?.id).toBe('c1');
    expect(cierreQueCubreFecha('2026-12-09T13:13:00', [rango])).toBeUndefined();
    expect(cierreQueCubreFecha('2026-12-08T13:10:00', [rango])).toBeUndefined();
  });

  it('cierreReconciliaConVentas: nº y total exactos sí; una tardía extra, no', () => {
    const a = ventaCafeAzucar('a', HACE_MIN(2), 'cafe');
    const b = ventaCafeAzucar('b', HACE_MIN(1), 'azucar');
    expect(cierreReconciliaConVentas(rango, [a, b])).toBe(true);
    expect(cierreReconciliaConVentas(rango, [a])).toBe(false);
    const tarde = ventaCafeAzucar('c', HACE_MIN(1), 'azucar');
    expect(cierreReconciliaConVentas(rango, [a, b, tarde])).toBe(false);
  });

  it('rangoCierre: sin instantes no hay rango', () => {
    expect(rangoCierre({ id: 'x' })).toBe(null);
  });
});
