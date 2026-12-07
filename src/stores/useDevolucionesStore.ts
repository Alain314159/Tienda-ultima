/**
 * Store de Devoluciones de cliente (#1, segundo informe de mercado).
 *
 * Guarda el historial de devoluciones (quién, qué, cuánto y por qué)
 * y delega el registro en services/devoluciones.ts, que hace la
 * transacción atómica (stock + caja + venta + libro diario).
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Devolucion } from '../types';
import { db } from '../db';
import { registrarDevolucion, type RegistrarDevolucionInput } from '../services/devoluciones';
import { crearCargaPerezosa } from './cargaPerezosa';
import { ordenarPorFecha } from '../utils/fecha';

export const useDevolucionesStore = defineStore('devoluciones', () => {
  // ===== ESTADO =====
  const devoluciones = ref<Devolucion[]>([]);

  // ===== GETTERS =====

  /** Devoluciones ordenadas por fecha (la más reciente primero). */
  const devolucionesOrdenadas = computed(() => {
    return ordenarPorFecha(devoluciones.value, (a) => a.fecha);
  });

  /** Dinero total devuelto a clientes (histórico). */
  const totalDevuelto = computed(() => {
    return devoluciones.value.reduce((s, d) => s + (d.monto || 0), 0);
  });

  /** Devoluciones de una venta (su historial). */
  function devolucionesDeVenta(ventaId: string): Devolucion[] {
    return devolucionesOrdenadas.value.filter((d) => d.ventaId === ventaId);
  }

  // ===== ACCIONES =====

  const cargaDevoluciones = crearCargaPerezosa(cargarDevoluciones);

  /**
   * Carga las devoluciones desde IndexedDB
   */
  async function cargarDevoluciones() {
    try {
      devoluciones.value = await db.devoluciones.toArray();
      cargaDevoluciones.marcarCargado();
    } catch (e) {
      console.error('Error cargando devoluciones:', e);
      throw e;
    }
  }

  /**
   * Registra una devolución (delega en el servicio) y refresca la lista.
   */
  async function registrar(input: RegistrarDevolucionInput): Promise<Devolucion> {
    const dev = await registrarDevolucion(input);
    await cargarDevoluciones();
    return dev;
  }

  // ===== EXPORTS =====
  return {
    devoluciones,
    devolucionesOrdenadas,
    totalDevuelto,
    devolucionesDeVenta,
    cargarDevoluciones,
    cargado: cargaDevoluciones.cargado,
    asegurarDevoluciones: cargaDevoluciones.asegurar,
    registrar,
  };
});

export default useDevolucionesStore;
