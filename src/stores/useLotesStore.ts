/**
 * Store de Lotes
 * Gestiona el inventario por lotes y el cálculo FIFO
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Lote } from '../types';
import { n, m, q, EPSILON_STOCK } from '../utils/numero';
import { ordenarPorFecha } from '../utils/fecha';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { calcFIFO as _calcFIFOBase, compararLotesFIFO } from '../services/fifo';
import { crearRegistroCargas } from './cargaPerezosa';

/** Stock restante de un lote (cantidadInicial − cantidadVendida), a 4 decimales. */
export function stockLote(l: Lote): number {
  return q(n(l.cantidadInicial) - n(l.cantidadVendida));
}

/**
 * ¿El lote tiene stock aprovechable? Mismo épsilon que filtro/badge
 * (M3): un resto ≤ 0.001 es polvo de redondeo, no existencia.
 */
export function loteConStock(l: Lote): boolean {
  return stockLote(l) > EPSILON_STOCK;
}

export const useLotesStore = defineStore('lotes', () => {
  // ===== ESTADO =====
  const lotes = ref<Lote[]>([]);

  const cargas = crearRegistroCargas({ lotes: cargarLotes });

  // ===== GETTERS =====

  /**
   * Lotes activos (con stock disponible)
   */
  const lotesActivos = computed(() => {
    return lotes.value.filter(loteConStock);
  });

  /**
   * Lotes por producto (agrupados)
   */
  const lotesPorProducto = computed(() => {
    const map: Record<string, Lote[]> = {};
    for (const l of lotes.value) {
      const pid = l.productoId;
      if (!map[pid]) map[pid] = [];
      map[pid].push(l);
    }

    // Ordenar por fecha (FIFO). REN-P5: `ordenarPorFecha` pre-parsea
    // cada fecha una vez con fechaMs en vez de `new Date()` en cada
    // comparación del sort; el desempate es la secuencia de creación
    // (compararLotesFIFO, FIX-A R1 P9), no el id aleatorio.
    for (const pid in map) {
      map[pid] = ordenarPorFecha(map[pid], (l) => l.fecha, false, compararLotesFIFO);
    }

    return map;
  });

  /**
   * Mapa de stock por producto
   */
  const stockMap = computed(() => {
    const map: Record<string, number> = {};

    // Inicializar con 0 para todos los productos
    // (se actualizará cuando se carguen los productos)
    // Cada lote suma redondeado a 4 decimales (stockLote), igual que
    // hacía stock() lote a lote: m(stockMap[id]) === stock(id) exacto.
    for (const l of lotes.value) {
      if (map[l.productoId] === undefined) {
        map[l.productoId] = 0;
      }
      map[l.productoId] += stockLote(l);
    }

    return map;
  });

  /**
   * Valor de los lotes por producto, en UNA pasada (REN-P3): la misma
   * fórmula que `valorLotesProducto` (solo lotes con stock, a costo),
   * indexada por productoId. `invAgrupado` la usa con `valorMap[p.id]`
   * en vez de re-escanear todos los lotes por producto.
   */
  const valorMap = computed(() => {
    const map: Record<string, number> = {};
    for (const l of lotes.value) {
      if (!loteConStock(l)) continue;
      map[l.productoId] = (map[l.productoId] ?? 0) + stockLote(l) * n(l.costo);
    }
    for (const pid in map) map[pid] = m(map[pid]);
    return map;
  });

  /**
   * Valor total del inventario.
   * P10: los lotes sin stock (incluidos los de stock NEGATIVO, que antes
   * restaban valor) no valen nada: se excluyen igual que en
   * valorLotesProducto, que solo suma lotes con stock.
   */
  const valorInventario = computed(() => {
    return m(
      lotes.value.reduce((sum, l) => {
        if (!loteConStock(l)) return sum;
        return sum + stockLote(l) * n(l.costo);
      }, 0)
    );
  });

  /** Lotes con stock y sin costo: cuentan $0 en valorInventario
   * (frente 06: avisar donde se lee la cifra, no solo al crear). */
  const lotesSinCosto = computed(() => lotes.value.filter((l) => loteConStock(l) && n(l.costo) <= 0).length);

  /**
   * Obtiene el stock de un producto específico. Lee el mapa ya
   * calculado (z16 frente 26): antes filtraba TODOS los lotes en cada
   * llamada y las listas lo llaman por fila pintada (20 filas × miles
   * de lotes por tecla/render). Mismo resultado: stockMap suma
   * stockLote por lote y aquí se redondea igual que antes.
   */
  function stock(productoId: string) {
    return m(stockMap.value[productoId] ?? 0);
  }

  /**
   * Verifica si un lote tiene ventas registradas
   */
  function loteSinVentas(loteId: string) {
    const lote = lotes.value.find((l) => l.id === loteId);
    return lote && n(lote.cantidadVendida) <= 0;
  }

  /**
   * Calcula el costo FIFO para una cantidad de producto
   */
  function calcFIFO(productoId: string, cantidad: number) {
    return _calcFIFOBase(productoId, cantidad, lotes.value);
  }

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga los lotes desde IndexedDB
   */
  async function cargarLotes() {
    try {
      lotes.value = await db.lotes.toArray();
      cargas.lotes.marcarCargado();
    } catch (e) {
      console.error('Error cargando lotes:', e);
      throw e;
    }
  }

  /**
   * Guarda un lote
   */
  async function guardarLote(lote: Lote) {
    try {
      await P(db.lotes, lote);
      await cargarLotes();
    } catch (e) {
      console.error('Error guardando lote:', e);
      throw e;
    }
  }

  /**
   * Elimina un lote (solo si no tiene ventas)
   *
   * FIX-A (R1 P7): la revalidación de `cantidadVendida` va DENTRO de la
   * transacción, con lectura FRESCA de la BD (patrón de anularCompra):
   * antes se validaba fuera (`loteSinVentas` sobre el store reactivo)
   * y una venta que entraba entre la validación y el borrado dejaba el
   * lote borrado con ventas registradas. La validación de fuera sigue
   * como pre-chequeo rápido de UX; la de dentro es la autoritativa.
   */
  async function eliminarLote(loteId: string) {
    try {
      if (!loteSinVentas(loteId)) {
        throw new Error('No se puede eliminar: esta mercancía ya tiene ventas registradas.');
      }

      // La lápida del borrado nace en la misma transacción que el borrado
      // (P1-1): sin `cambios` en el alcance, el otro teléfono nunca se
      // enteraría y el lote resucitaría al sincronizar.
      await db.transaction('rw', db.lotes, db.cambios, async () => {
        const fresco = await db.lotes.get(loteId);
        if (!fresco) return; // ya lo borró otra pestaña: nada que hacer
        if (n(fresco.cantidadVendida) > 0) {
          throw new Error('No se puede eliminar: esta mercancía ya tiene ventas registradas.');
        }
        await db.lotes.delete(loteId);
      });
      await cargarLotes();
    } catch (e) {
      console.error('Error eliminando lote:', e);
      throw e;
    }
  }

  /**
   * Actualiza lotes en batch
   */
  async function actualizarLotesBatch(lotesActualizados: Lote[]) {
    try {
      // Igual que eliminarLote: las entradas en `cambios` nacen en la misma
      // transacción que las filas (P1-1).
      await db.transaction('rw', db.lotes, db.cambios, () => db.lotes.bulkPut(lotesActualizados));
      await cargarLotes();
    } catch (e) {
      console.error('Error actualizando lotes:', e);
      throw e;
    }
  }

  /**
   * Lotes de un producto específico (solo con stock aprovechable)
   */
  function lotesDeProducto(pid: string) {
    // REN-P5: `ordenarPorFecha` (pre-parseo con fechaMs).
    // REN-P3: `invAgrupado` ya no llama aquí por producto (usa
    // `lotesPorProducto[pid]` filtrado); esto queda para otros usos.
    // Desempate por secuencia de creación (FIX-A R1 P9).
    return ordenarPorFecha(
      lotes.value.filter((l) => l.productoId === pid && loteConStock(l)),
      (l) => l.fecha,
      false,
      compararLotesFIFO
    );
  }

  /**
   * Valor de lotes de un producto
   */
  function valorLotesProducto(pid: string) {
    return m(lotesDeProducto(pid).reduce((s, l) => s + stockLote(l) * n(l.costo), 0));
  }

  // ===== EXPORTS =====
  return {
    lotes,
    lotesActivos,
    lotesPorProducto,
    lotesDeProducto,
    valorLotesProducto,
    stockMap,
    valorMap,
    valorInventario,
    lotesSinCosto,
    stock,
    loteSinVentas,
    calcFIFO,
    cargarLotes,
    cargado: cargas.lotes.cargado,
    asegurarLotes: cargas.lotes.asegurar,
    guardarLote,
    eliminarLote,
    actualizarLotesBatch,
    cargas,
  };
});

export default useLotesStore;
