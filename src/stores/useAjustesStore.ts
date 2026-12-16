/**
 * Store de Ajustes de Inventario
 * Gestiona ajustes, mermas y correcciones de stock
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Ajuste } from '../types';
import { n, m } from '../utils/numero';
import { db } from '../db';
import { crearEnPeriodo, ordenarPorFecha } from '../utils/fecha';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { useConfigStore } from './useConfigStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';

export const useAjustesStore = defineStore('ajustes', () => {
  // ===== STORES DEPENDIENTES =====
  const configStore = useConfigStore();

  // ===== ESTADO =====
  const ajustes = ref<Ajuste[]>([]);

  const cargas = crearRegistroCargas({ ajustes: cargarAjustes });

  // ===== GETTERS =====

  /**
   * Ajustes ordenados por fecha (más reciente primero)
   */
  const ajustesOrdenados = computed(() => {
    return ordenarPorFecha(ajustes.value, (a) => a.fecha);
  });

  /**
   * Ajustes recientes (últimos 20)
   */
  const ajustesRecientes = computed(() => {
    return ajustesOrdenados.value.slice(0, 20);
  });

  /**
   * Mermas del período actual: ajustes de salida (cantidad < 0)
   * desde periodoInicio, valoradas a costoPerdida.
   */
  const mermasPeriodo = computed(() => {
    if (!cargas.ajustes.cargado.value && ajustes.value.length === 0) {
      const a = agregadoVigente(configStore.periodoInicio);
      if (a) return a.ajustes.mermasPeriodo;
      if (agregadosArranque.value) return 0;
    }
    const enPeriodoActual = crearEnPeriodo(configStore.periodoInicio);
    return m(
      ajustes.value
        .filter((a) => n(a.cantidad) < 0 && enPeriodoActual(a.fecha))
        .reduce((s, a) => s + n(a.costoPerdida), 0)
    );
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga los ajustes desde IndexedDB
   */
  async function cargarAjustes() {
    try {
      ajustes.value = await db.ajustes.toArray();
      cargas.ajustes.marcarCargado();
    } catch (e) {
      console.error('Error cargando ajustes:', e);
      throw e;
    }
  }

  /**
   * E3 (lote C2): lanza si la fecha pertenece a un período cerrado. La
   * escritura de ajustes vive en MermaAjuste.vue (sin acción en este
   * store), así que el componente llama a este guard antes de registrar;
   * el store es la barrera, no solo el formulario.
   */
  function assertFechaEnPeriodo(fecha: string) {
    assertFechaEnPeriodoActual(fecha, configStore.periodoInicio);
  }

  // ===== EXPORTS =====
  return {
    ajustes,
    ajustesOrdenados,
    ajustesRecientes,
    mermasPeriodo,
    assertFechaEnPeriodo,
    cargarAjustes,
    cargado: cargas.ajustes.cargado,
    asegurarAjustes: cargas.ajustes.asegurar,
    cargas,
  };
});

export default useAjustesStore;
