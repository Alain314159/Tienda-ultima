/**
 * Registro de cambios atómico (P1-1, oleada P0-4).
 *
 * Contrato:
 * - una venta guardada en su transacción (ventas + lotes + cambios) deja
 *   su entrada en `cambios` en la misma operación, sin pasar por el
 *   rescate aparte (transacción separada, fire-and-forget);
 * - si el registro de la entrada falla, la venta NO queda guardada como
 *   «sincronizada»: la transacción se deshace y el error se propaga;
 * - el reconciliador de arranque recupera las filas huérfanas (sin
 *   entrada) sin duplicar las que ya tienen una;
 * - importar un respaldo registra cambios para las filas importadas.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { TiendaProDB, db, seguimiento } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { reconciliarCambiosHuerfanos } from '../src/sync/reconciliador';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { P } from '../src/utils/persistencia';
import { useBackupStore } from '../src/stores/useBackupStore';

const C = new TiendaProDB('SyncRegistroAtomico');
const seg = instalarSeguimiento(C, { dispositivo: 'dev_atomico' });

const limpiar = async () => {
  // Las limpiezas también van con `cambios` en el alcance: un clear() fuera
  // de alcance dispara el rescate aparte y ensucia el contador.
  await C.transaction('rw', [...TABLAS_SINCRONIZABLES.map((t) => C.table(t)), C.cambios], async () => {
    for (const t of TABLAS_SINCRONIZABLES) await C.table(t).clear();
  });
  await C.cambios.clear();
  await C.descartes.clear();
  await C.syncMeta.clear();
};

beforeEach(limpiar);
afterAll(async () => {
  await C.delete();
});

/** Venta + lote como los guarda useCobro (ventas + lotes + cambios). */
const guardarVentaAtomica = (ventaId) =>
  C.transaction('rw', C.ventas, C.lotes, C.cambios, async () => {
    await P(C.ventas, {
      id: ventaId,
      fecha: '2026-12-03T10:00:00.000Z',
      items: [],
      total: 100,
      ganancia: 20,
      anulada: false,
    });
    await C.lotes.bulkPut([
      {
        id: 'l_' + ventaId,
        compraId: 'c1',
        productoId: 'p1',
        productoNombre: 'Arroz',
        cantidadInicial: 10,
        cantidadVendida: 2,
        costo: 5,
        fecha: '2026-12-03T10:00:00.000Z',
      },
    ]);
  });

describe('registro atómico del cambio', () => {
  it('la venta queda registrada en cambios en la misma operación, sin rescate', async () => {
    await guardarVentaAtomica('v_atomica');
    expect(await C.ventas.get('v_atomica')).toBeTruthy();
    const entrada = await seg.ultima('ventas', 'v_atomica');
    expect(entrada).toMatchObject({ tabla: 'ventas', registroId: 'v_atomica', tipo: 'put', propagar: 1 });
    expect(entrada.ts).toBeGreaterThan(0);
    expect(await seg.ultima('lotes', 'l_v_atomica')).toMatchObject({ tipo: 'put', propagar: 1 });
    // Sin rescate aparte: el camino feliz no pasa por la transacción separada.
    expect(seg.rescates).toBe(0);
  });

  it('un fallo en el registro deshace la venta: no queda como sincronizada', async () => {
    const rescatesAntes = seg.rescates;
    const originalAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'cambios') throw new DOMException('Cuota llena (simulado)', 'QuotaExceededError');
      return originalAdd.apply(this, args);
    };
    try {
      await expect(guardarVentaAtomica('v_fallo')).rejects.toThrow();
      // La transacción abortó: la venta no quedó guardada ni registrada.
      expect(await C.ventas.get('v_fallo')).toBeUndefined();
      expect(await seg.ultima('ventas', 'v_fallo')).toBeUndefined();
      expect(await C.cambios.count()).toBe(0);
      // El fallo no se tragó con el rescate aparte: se propagó.
      expect(seg.rescates).toBe(rescatesAntes);
    } finally {
      IDBObjectStore.prototype.add = originalAdd;
    }
  });

  it('P() fuera de transacción también registra atómico (sin rescate)', async () => {
    const rescatesAntes = seg.rescates;
    await P(C.productos, { id: 'p_suelto', nombre: 'Arroz' });
    expect(await seg.ultima('productos', 'p_suelto')).toMatchObject({ tipo: 'put', propagar: 1 });
    expect(seg.rescates).toBe(rescatesAntes);
  });
});

describe('reconciliador de huérfanas', () => {
  it('recupera filas sin entrada y no duplica las que ya tienen una', async () => {
    // Huérfanas: existen pero nunca se registraron (sinRegistrar simula el
    // camino viejo, sin `cambios` en el alcance).
    await seg.sinRegistrar(() =>
      C.ventas.put({
        id: 'v_huerfana',
        fecha: '2026-12-01T10:00:00.000Z',
        items: [],
        total: 50,
        ganancia: 5,
        anulada: false,
      })
    );
    await seg.sinRegistrar(() => C.productos.put({ id: 'p_huerfana', nombre: 'Azúcar', precio: 10 }));
    // Con entrada propia: no se toca.
    await P(C.gastos, {
      id: 'g_con_entrada',
      fecha: '2026-12-02T10:00:00.000Z',
      categoria: 'Luz',
      concepto: 'Luz',
      monto: 10,
    });
    // Con entrada remota (propagar 0): tampoco se toca ni se duplica.
    await seg.sinRegistrar(() =>
      C.compras.put({
        id: 'c_remota',
        fecha: '2026-12-02T10:00:00.000Z',
        productoId: 'p1',
        cantidad: 1,
        costo: 5,
        total: 5,
      })
    );
    await C.cambios.add({
      tabla: 'compras',
      registroId: 'c_remota',
      tipo: 'put',
      ts: 1000,
      dispositivo: 'dev_otro',
      propagar: 0,
    });

    const antes = await C.cambios.count();
    expect(antes).toBe(2);
    const r1 = await reconciliarCambiosHuerfanos(C, seg);
    expect(r1.recuperadas).toBe(2);
    expect(r1.porTabla).toEqual({ ventas: 1, productos: 1 });
    expect(r1.revisadas).toBe(4);
    expect(r1.enviadoHasta).toBeNull();

    // La marca recuperada es la fecha propia de la fila, no «ahora»: así no
    // resucita una fila que el otro teléfono ya borró.
    const eV = await seg.ultima('ventas', 'v_huerfana');
    expect(eV).toMatchObject({ tipo: 'put', propagar: 1 });
    expect(eV.ts).toBe(Date.parse('2026-12-01T10:00:00.000Z'));
    // Sin fecha legible: edad desconocida (0), que pierde contra lo real.
    expect((await seg.ultima('productos', 'p_huerfana')).ts).toBe(0);
    expect(await C.cambios.count()).toBe(antes + 2);

    // Idempotente: la segunda vuelta no añade nada.
    const r2 = await reconciliarCambiosHuerfanos(C, seg);
    expect(r2.recuperadas).toBe(0);
    expect(await C.cambios.count()).toBe(antes + 2);
  });

  it('recupera huérfanas aunque el cursor de subida ya haya avanzado', async () => {
    await C.syncMeta.put({ clave: 'nube_enviado_hasta', value: 5 });
    await seg.sinRegistrar(() =>
      C.ventas.put({
        id: 'v_tardia',
        fecha: '2026-12-02T10:00:00.000Z',
        items: [],
        total: 30,
        ganancia: 3,
        anulada: false,
      })
    );
    const r = await reconciliarCambiosHuerfanos(C, seg);
    expect(r.recuperadas).toBe(1);
    expect(r.enviadoHasta).toBe(5);
    expect(await seg.ultima('ventas', 'v_tardia')).toMatchObject({ tipo: 'put', propagar: 1 });
  });
});

describe('importar registra cambios', () => {
  it('las filas importadas quedan con entrada propia y sin rescate', async () => {
    setActivePinia(createPinia());
    const b = useBackupStore();
    // Limpieza de la base compartida (la de importarData, no la de pruebas C).
    await db.config.clear();
    for (const t of TABLAS_SINCRONIZABLES) await db.table(t).clear();
    await db.cambios.clear();
    const rescatesAntes = seguimiento.rescates;

    await b.importarData({
      version: 11,
      fecha: '2026-11-27T12:00:00.000Z',
      cfg: {},
      productos: [{ id: 'p1', nombre: 'Arroz', precio: 10 }],
      ventas: [
        {
          id: 'v1',
          fecha: '2026-11-27T12:00:00.000Z',
          items: [{ nombre: 'Arroz', precio: 10, cantidad: 1, costo: 5, ganancia: 5 }],
          total: 10,
          ganancia: 5,
        },
      ],
      lotes: [],
      compras: [],
      ajustes: [],
      arqueos: [],
      movCaja: [],
      cierres: [],
      capital: [],
      retiros: [],
      socios: [],
      distribuciones: [],
      gastos: [],
      pasivos: [],
      auditorias: [],
      turnos: [],
      asientos: [],
    });

    expect(await db.ventas.get('v1')).toBeTruthy();
    expect(await seguimiento.ultima('ventas', 'v1')).toMatchObject({ tipo: 'put', propagar: 1 });
    expect(await seguimiento.ultima('productos', 'p1')).toMatchObject({ tipo: 'put', propagar: 1 });
    expect(seguimiento.rescates).toBe(rescatesAntes);
  });
});
