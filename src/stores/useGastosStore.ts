/**
 * Store de Gastos Operativos
 * Gestiona gastos, categorías y reportes
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Gasto } from '../types';
import { n, m } from '../utils/numero';
import { db } from '../db';
import { crearEnPeriodo, ordenarPorFecha } from '../utils/fecha';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { useConfigStore } from './useConfigStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';
import { assertGastoNoVinculadoPasivo } from '../services/gastoPasivo';

export const useGastosStore = defineStore('gastos', () => {
  // ===== STORES DEPENDIENTES =====
  const configStore = useConfigStore();

  // ===== ESTADO =====
  const gastos = ref<Gasto[]>([]);

  const cargas = crearRegistroCargas({ gastos: cargarGastos });

  // ===== GETTERS =====

  /**
   * Gastos ordenados por fecha (más reciente primero).
   * Antes había dos computed con el mismo contenido (gastosOrdenadas /
   * gastosOrdenados): solo se usaba gastosOrdenados (GastoForm en Caja + tests),
   * así que queda uno solo con el nombre que usan los consumidores.
   */
  const gastosOrdenados = computed(() => {
    return ordenarPorFecha(gastos.value, (a) => a.fecha);
  });

  /**
   * Total de gastos acumulados
   */
  const gastosTotalAcumulado = computed(() => {
    if (!cargas.gastos.cargado.value && gastos.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.gastos.total;
    }
    return m(gastos.value.reduce((s, g) => s + n(g.monto), 0));
  });

  /**
   * Gastos del período actual
   */
  const gastosOpPeriodo = computed(() => {
    if (!cargas.gastos.cargado.value && gastos.value.length === 0) {
      const a = agregadoVigente(configStore.periodoInicio);
      if (a) return a.gastos.periodo;
      if (agregadosArranque.value) return 0;
    }
    const enPeriodoActual = crearEnPeriodo(configStore.periodoInicio);
    return m(gastos.value.filter((g) => enPeriodoActual(g.fecha)).reduce((s, g) => s + n(g.monto), 0));
  });

  /**
   * Gastos por categoría
   */
  const gastosPorCategoria = computed(() => {
    if (!cargas.gastos.cargado.value && gastos.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.gastos.porCategoria;
    }
    const map: Record<string, number> = {};
    gastos.value.forEach((g) => {
      const c = g.categoria || 'Sin categoría';
      if (!map[c]) map[c] = 0;
      map[c] += n(g.monto);
    });
    return Object.keys(map)
      .map((k) => ({ cat: k, monto: m(map[k]) }))
      .sort((a, b) => b.monto - a.monto);
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga los gastos desde IndexedDB
   */
  async function cargarGastos() {
    try {
      gastos.value = await db.gastos.toArray();
      cargas.gastos.marcarCargado();
    } catch (e) {
      console.error('Error cargando gastos:', e);
      throw e;
    }
  }

  /**
   * E3 (lote C2): lanza si la fecha pertenece a un período cerrado. La
   * escritura de gastos vive en GastoForm (Caja; sin acción en este store), así
   * que la vista llama a este guard antes de guardar; el store es la
   * barrera, no solo el formulario.
   */
  function assertFechaEnPeriodo(fecha: string) {
    assertFechaEnPeriodoActual(fecha, configStore.periodoInicio);
  }

  /**
   * Elimina un gasto
   */
  async function eliminarGasto(gastoId: string) {
    try {
      const gasto = gastos.value.find((x) => x.id === gastoId) ?? (await db.gastos.get(gastoId));
      // E3 (lote C2): borrar un gasto de un período cerrado también es
      // reescribir historia cerrada.
      if (gasto) assertFechaEnPeriodo(gasto.fecha);
      // El espejo en movCaja debe morir con el gasto: si sobrevive, saldoCaja
      // lo sigue restando mientras el libro diario lo excluye (movIdsDeGastos
      // solo contiene gastos vivos) → descuadre permanente libro vs sistema.
      // Oleada 2: el aporte de bolsillo vinculado muere también, sin
      // dejar capital huérfano.
      await db.transaction('rw', [db.gastos, db.movCaja, db.capital, db.cambios, db.pasivos], async () => {
        // Devengado de una deuda: solo se elimina con la deuda, en Proveedores.
        await assertGastoNoVinculadoPasivo(gastoId);
        const fresco = await db.gastos.get(gastoId);
        await db.gastos.delete(gastoId);
        const movId = fresco?.movId || gasto?.movId;
        if (movId) await db.movCaja.delete(movId);
        if (fresco?.aporteId) await db.capital.delete(fresco.aporteId);
      });
      await cargarGastos();
    } catch (e) {
      console.error('Error eliminando gasto:', e);
      throw e;
    }
  }

  // ===== EXPORTS =====
  // (guardarGasto/editarGasto/gastoForm del store eliminados: eran código
  // muerto — GastoForm (en Caja) tiene su propia implementación con el espejo contable
  // en movCaja, que la versión del store ni siquiera creía. Un duplicado que
  // no sincroniza es peor que no tenerlo.)
  return {
    gastos,
    gastosOrdenados,
    gastosTotalAcumulado,
    gastosOpPeriodo,
    gastosPorCategoria,
    assertFechaEnPeriodo,
    cargarGastos,
    cargado: cargas.gastos.cargado,
    asegurarGastos: cargas.gastos.asegurar,
    eliminarGasto,
    cargas,
  };
});

export default useGastosStore;
