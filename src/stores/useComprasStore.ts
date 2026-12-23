/**
 * Store de Compras
 * Gestiona compras, proveedores y lógica relacionada.
 *
 * NOTA: la escritura de compras (alta/edición) vive en ComprasView, que
 * enlaza lote↔compra vía `compraId`. La anulación SÍ vive aquí
 * (anularCompra, P6): la vista solo la dispara tras PIN + confirmación.
 * La vieja guardarCompra de este store se eliminó: era código muerto
 * (la vista nunca la llamó) y su reversión de lote era ambigua (matched
 * por cantidad+costo en vez de por enlace).
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Compra } from '../types';
import { n, m } from '../utils/numero';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { crearEnPeriodo, ordenarPorFecha } from '../utils/fecha';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { programarRegeneracionAsientos } from '../services/libroDiario';
import { useConfigStore } from './useConfigStore';
import { useLotesStore } from './useLotesStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';

export const useComprasStore = defineStore('compras', () => {
  // ===== STORES DEPENDIENTES =====
  const configStore = useConfigStore();
  const lotesStore = useLotesStore();

  // ===== ESTADO =====
  const compras = ref<Compra[]>([]);

  const cargas = crearRegistroCargas({ compras: cargarCompras });

  // ===== GETTERS =====

  /**
   * Compras ordenadas por fecha (más reciente primero)
   */
  const comprasOrdenadas = computed(() => {
    return ordenarPorFecha(compras.value, (a) => a.fecha);
  });

  /**
   * Compras del período actual
   */
  const comprasPeriodo = computed(() => {
    if (!cargas.compras.cargado.value && compras.value.length === 0) {
      const a = agregadoVigente(configStore.periodoInicio);
      if (a) return a.compras.periodo;
      if (agregadosArranque.value) return 0;
    }
    const enPeriodoActual = crearEnPeriodo(configStore.periodoInicio);
    return m(compras.value.filter((c) => !c.anulada && enPeriodoActual(c.fecha)).reduce((s, c) => s + n(c.total), 0));
  });

  /**
   * Total de compras (todas)
   */
  const comprasTotal = computed(() => {
    if (!cargas.compras.cargado.value && compras.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.compras.total;
    }
    return m(compras.value.filter((c) => !c.anulada).reduce((s, c) => s + n(c.total), 0));
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga las compras desde IndexedDB
   */
  async function cargarCompras() {
    try {
      compras.value = await db.compras.toArray();
      cargas.compras.marcarCargado();
    } catch (e) {
      console.error('Error cargando compras:', e);
      throw e;
    }
  }

  /**
   * Anula una compra (P6, lote C2b): la compra queda en el historial
   * como anulada (ya NO se borra en duro) y su lote se revierte entero.
   * Espejo de anularVenta: mismo guard E3 de período cerrado, mismo
   * flag optimista anti doble-tap, misma revalidación FRESCA dentro de
   * la transacción y misma regeneración de su asiento (el libro diario
   * ya excluye las compras anuladas, igual que las ventas).
   *
   * El lote solo revierte entero: si ya tiene ventas registradas la
   * compra no se puede anular —el stock vendido no se puede
   * "descomprar"— igual que editar/eliminar la bloqueaban antes.
   * FIX-A (R1 P-NUEVO): el motivo es OBLIGATORIO, igual que en
   * anularVenta: queda guardado en la compra (motivoAnulacion).
   */
  async function anularCompra(id: string, motivo?: string) {
    const c = compras.value.find((x) => x.id === id);
    if (!c || c.anulada) return;
    const motivoLimpio = (motivo || '').trim();
    if (!motivoLimpio) throw new Error('Escribe el motivo de la anulación');
    if (motivoLimpio.length > 200) throw new Error('El motivo es demasiado largo (máx. 200 caracteres)');
    // E3 (lote C2): una compra de un período cerrado no se puede anular:
    // el guard va ANTES del flag optimista para no dejar la UI marcada.
    assertFechaEnPeriodoActual(c.fecha, configStore.periodoInicio);

    // Guard anti doble-tap: se marca ANTES de la transacción para que una
    // segunda llamada salga por el check de arriba. Si la transacción
    // falla, el catch recarga desde la BD y el flag optimista se revierte.
    c.anulada = true;
    c.motivoAnulacion = motivoLimpio;

    try {
      await db.transaction('rw', db.compras, db.lotes, db.cambios, async () => {
        // Lectura FRESCA de la BD: la compra pudo cambiar en otra pestaña
        // (anulación) y escribir el objeto obsoleto pisaba esos cambios.
        const cDB = await db.compras.get(id);
        if (!cDB || cDB.anulada) throw new Error('La compra ya está anulada.');
        // E3 (lote C2): re-chequeo con el registro FRESCO — el período
        // pudo avanzar (otro cierre) entre el guard de arriba y la
        // transacción; el check reactivo no basta.
        assertFechaEnPeriodoActual(cDB.fecha, configStore.periodoInicio);
        const l = await db.lotes.where('compraId').equals(id).first();
        if (l && n(l.cantidadVendida) > 0)
          throw new Error('No se puede anular: esta compra ya tiene ventas registradas.');
        await P(db.compras, {
          ...cDB,
          anulada: true,
          fechaAnulacion: new Date().toISOString(),
          motivoAnulacion: motivoLimpio,
        });
        // La lápida del borrado nace en la misma transacción que el
        // borrado (P1-1): sin `cambios` en el alcance, el otro teléfono
        // nunca se enteraría y el lote resucitaría al sincronizar.
        if (l) await db.lotes.delete(l.id);
      });

      await cargarCompras();
      await lotesStore.cargarLotes();
      // El libro diario excluye compras anuladas: regenerar solo su asiento (P2-B, 4.4)
      programarRegeneracionAsientos(250, [{ tabla: 'compras', id }]).catch((e) =>
        console.warn('regenerar asientos', e)
      );
    } catch (e) {
      // La transacción revirtió la BD, pero el flag optimista del guard
      // anti doble-tap quedó puesto: resincronizar desde la BD
      await Promise.allSettled([cargarCompras(), lotesStore.cargarLotes()]);
      console.error('Error anulando compra:', e);
      throw e;
    }
  }

  // ===== EXPORTS =====
  return {
    compras,
    comprasOrdenadas,
    comprasPeriodo,
    comprasTotal,
    cargarCompras,
    cargado: cargas.compras.cargado,
    asegurarCompras: cargas.compras.asegurar,
    anularCompra,
    cargas,
  };
});

export default useComprasStore;
