/**
 * Arqueo y cierre transaccionales (P1-A, oleada P1-A).
 *
 * Contrato:
 * - hacerArqueo guarda el arqueo y su movimiento de ajuste en UNA sola
 *   transacción Dexie (arqueos + movCaja + cambios): si la segunda
 *   escritura falla, no queda ni arqueo sin movimiento ni entrada
 *   huérfana en `cambios`, y la operación se puede reintentar tal cual;
 * - cerrarPeriodo guarda el cierre y el avance de periodoInicio en UNA
 *   sola transacción (cierres + config + cambios): si la escritura de
 *   config falla, no queda cierre sin avance de período (que haría que
 *   el siguiente cierre volviera a contar las mismas ventas), y el
 *   cierre se puede reintentar tal cual;
 * - en el camino feliz ambas escrituras dejan su entrada en `cambios`
 *   en la misma operación, sin pasar por el rescate aparte (invariante
 *   de la oleada P0-4).
 *
 * El fallo se inyecta como lo haría un apagón/cuota a mitad de la
 * operación: parcheando IDBObjectStore.prototype.put para que la
 * segunda escritura (movCaja / config) lance QuotaExceededError.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db, seguimiento } from '../src/db';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

const limpiar = async () => {
  // Las limpiezas también van con `cambios` en el alcance: un clear()
  // fuera de alcance dispara el rescate aparte y ensucia el contador.
  await db.transaction('rw', [...TABLAS_SINCRONIZABLES.map((t) => db.table(t)), db.cambios], async () => {
    for (const t of TABLAS_SINCRONIZABLES) await db.table(t).clear();
  });
  await db.cambios.clear();
  await db.descartes.clear();
  await db.syncMeta.clear();
  await db.config.clear();
};

beforeEach(async () => {
  await limpiar();
  setActivePinia(createPinia());
});

/**
 * Parchea el put de IndexedDB para que falle solo en el almacén dado,
 * como una cuota llena a mitad de la operación. Devuelve la función
 * que restaura el comportamiento original.
 */
function fallarPutEn(tabla) {
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === tabla) throw new DOMException('Cuota llena (simulado)', 'QuotaExceededError');
    return originalPut.apply(this, args);
  };
  return () => {
    IDBObjectStore.prototype.put = originalPut;
  };
}

describe('hacerArqueo atómico', () => {
  it('fallo en el movimiento de ajuste: no queda ni arqueo ni movimiento ni entrada en cambios', async () => {
    const caja = useCajaStore();
    const rescatesAntes = seguimiento.rescates;
    expect(caja.saldoCaja).toBe(0);

    const restaurar = fallarPutEn('movCaja');
    try {
      await expect(caja.hacerArqueo(40, 40, 'Sobrante')).rejects.toThrow();
    } finally {
      restaurar();
    }

    // CERO efectos parciales: ni arqueo sin movimiento, ni movimiento
    // sin arqueo, ni entrada huérfana en `cambios`.
    expect(await db.arqueos.count()).toBe(0);
    expect(await db.movCaja.count()).toBe(0);
    expect(await db.cambios.count()).toBe(0);
    // Ni en memoria: el store no se recargó a medias.
    expect(caja.arqueos).toHaveLength(0);
    expect(caja.movCaja).toHaveLength(0);
    expect(caja.saldoCaja).toBe(0);
    // El fallo se propagó, no se tragó con el rescate aparte.
    expect(seguimiento.rescates).toBe(rescatesAntes);
  });

  it('tras el fallo, el reintento guarda arqueo + ajuste y cuadra la caja', async () => {
    const caja = useCajaStore();
    const restaurar = fallarPutEn('movCaja');
    try {
      await expect(caja.hacerArqueo(40, 40, 'Sobrante')).rejects.toThrow();
    } finally {
      restaurar();
    }

    const arqueo = await caja.hacerArqueo(40, 40, 'Sobrante');
    expect(arqueo.cajaSistema).toBe(0);
    expect(await db.arqueos.count()).toBe(1);
    expect(await db.movCaja.count()).toBe(1);
    expect(caja.movCaja[0]).toMatchObject({ tipo: 'ingreso', monto: 40 });
    expect(caja.saldoCaja).toBe(40);
  });

  it('camino feliz: arqueo y ajuste dejan su entrada en cambios, sin rescate', async () => {
    const caja = useCajaStore();
    const rescatesAntes = seguimiento.rescates;

    const arqueo = await caja.hacerArqueo(40, 40, 'Sobrante');
    const ajuste = caja.movCaja[0];

    expect(await seguimiento.ultima('arqueos', arqueo.id)).toMatchObject({
      tipo: 'put',
      propagar: 1,
    });
    expect(await seguimiento.ultima('movCaja', ajuste.id)).toMatchObject({
      tipo: 'put',
      propagar: 1,
    });
    expect(seguimiento.rescates).toBe(rescatesAntes);
  });

  it('arqueo sin diferencia: el fallo en movCaja no existe y el arqueo solo se guarda', async () => {
    const caja = useCajaStore();
    const arqueo = await caja.hacerArqueo(0, 0); // auditoría 22: diff se recalcula fresco
    expect(arqueo.faltanteSobrante).toBe(0);
    expect(await db.arqueos.count()).toBe(1);
    expect(await db.movCaja.count()).toBe(0);
    expect(await seguimiento.ultima('arqueos', arqueo.id)).toMatchObject({ tipo: 'put', propagar: 1 });
  });
});

describe('cerrarPeriodo atómico', () => {
  function sembrarPeriodo() {
    useConfigStore().cfg.capitalInicial = 100;
    useConfigStore().cfg.periodoInicio = HACE(30);
    useVentasStore().ventas = [
      {
        id: 'v_1',
        fecha: HACE(1),
        items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30 }],
        total: 90,
        ganancia: 30,
        anulada: false,
      },
    ];
  }

  it('fallo en la escritura de config: no queda cierre ni avance de período ni entrada en cambios', async () => {
    sembrarPeriodo();
    const cierres = useCierresStore();
    const inicioAntes = useConfigStore().cfg.periodoInicio;
    const rescatesAntes = seguimiento.rescates;

    const restaurar = fallarPutEn('config');
    try {
      await expect(cierres.cerrarPeriodo()).rejects.toThrow();
    } finally {
      restaurar();
    }

    // CERO efectos parciales: sin cierre guardado y el período NO avanzó
    // ni en memoria ni en BD (un cierre sin avance haría que el siguiente
    // cierre volviera a contar las mismas ventas).
    expect(await db.cierres.count()).toBe(0);
    expect(await db.cambios.count()).toBe(0);
    expect(cierres.cierres).toHaveLength(0);
    expect(useConfigStore().cfg.periodoInicio).toBe(inicioAntes);
    expect(await db.config.get('cfg')).toBeUndefined();
    // El fallo se propagó, no se tragó con el rescate aparte.
    expect(seguimiento.rescates).toBe(rescatesAntes);
  });

  it('tras el fallo, el reintento cierra el mismo período una sola vez', async () => {
    sembrarPeriodo();
    const cierres = useCierresStore();
    const restaurar = fallarPutEn('config');
    try {
      await expect(cierres.cerrarPeriodo()).rejects.toThrow();
    } finally {
      restaurar();
    }

    const cierre = await cierres.cerrarPeriodo();
    expect(cierre.ventas).toBe(90);
    expect(cierre.numVentas).toBe(1);
    expect(cierre.cajaFinal).toBe(190);
    expect(await db.cierres.count()).toBe(1);
    // El período avanzó al fin del cierre, no se quedó en el inicio viejo.
    expect(useConfigStore().cfg.periodoInicio).toBe(cierre.periodoFin);
    expect((await db.config.get('cfg')).value.periodoInicio).toBe(cierre.periodoFin);
    // Y un segundo cierre ya no vuelve a contar esas ventas.
    const segundo = await cierres.cerrarPeriodo();
    expect(segundo.ventas).toBe(0);
    expect(await db.cierres.count()).toBe(2);
  });

  it('camino feliz: el cierre deja su entrada en cambios y el período avanza en BD, sin rescate', async () => {
    sembrarPeriodo();
    const cierres = useCierresStore();
    const rescatesAntes = seguimiento.rescates;

    const cierre = await cierres.cerrarPeriodo();
    expect(await seguimiento.ultima('cierres', cierre.id)).toMatchObject({
      tipo: 'put',
      propagar: 1,
    });
    expect((await db.config.get('cfg')).value.periodoInicio).toBe(cierre.periodoFin);
    expect(seguimiento.rescates).toBe(rescatesAntes);
  });
});
