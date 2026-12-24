/**
 * Historial de ventas de VentasView: búsqueda en todo el historial,
 * agrupación por períodos y aviso de precios anteriores.
 *
 * Sin texto manda la ventana de ventas recientes. Con texto la
 * búsqueda recorre el historial completo en el store (streaming sobre
 * IndexedDB, sin cargar la tabla): mientras no termina se dice que se
 * está buscando y nunca «sin coincidencias», que solo aparece cuando
 * el recorrido completo terminó sin encontrar nada.
 */
import { ref, computed, watch, onUnmounted } from 'vue';
import type { Venta } from '../../types';
import { useVentasStore } from '../../stores/useVentasStore';
import { useConfigStore } from '../../stores/useConfigStore';
import { useHistorial } from '../../composables/useHistorial';
import { fechaEnPeriodoCerrado } from '../../utils/periodo';
import { contarVentasPrecioAnterior } from '../../services/conflictos';
import { normalizarConsultaHistorial } from '../../services/buscarHistorialVentas';

/** Espera antes de recorrer el historial: una pulsación no lanza un recorrido. */
const ESPERA_BUSQUEDA_MS = 200;

export function useHistorialVentas() {
  const ventasStore = useVentasStore();
  const configStore = useConfigStore();

  // ===== BÚSQUEDA DEL HISTORIAL (local a la vista) =====
  const busqHist = ref('');
  // H-E4 (lote r2): ocultar el aviso de ventas en cuarentena solo para esta
  // sesión (la cuarentena sigue en el store; el aviso vuelve al recargar).
  const avisoCuarentenaOculto = ref(false);
  // La búsqueda anterior no sobrevive a una entrada nueva a Ventas: el
  // campo nace vacío y los resultados retenidos se sueltan.
  ventasStore.limpiarBusquedaHistorial();

  const consultaHist = computed(() => normalizarConsultaHistorial(busqHist.value));
  /** Hay una búsqueda pedida en espera de su recorrido. */
  const pendienteHist = ref(false);
  /** La búsqueda vigente aún no ha terminado (espera o recorrido). */
  const buscandoHist = computed(
    () =>
      pendienteHist.value ||
      (!!consultaHist.value &&
        ventasStore.busquedaHistorial.consulta === consultaHist.value &&
        ventasStore.busquedaHistorial.buscando)
  );
  let temporizador: ReturnType<typeof setTimeout> | null = null;

  function cancelarTemporizador() {
    if (temporizador !== null) {
      clearTimeout(temporizador);
      temporizador = null;
    }
  }

  function ejecutarBusquedaHist() {
    cancelarTemporizador();
    if (!consultaHist.value) {
      pendienteHist.value = false;
      ventasStore.limpiarBusquedaHistorial();
      return;
    }
    // La espera terminó; desde aquí manda el estado del store, que
    // marca la búsqueda en curso de forma síncrona al llamarla.
    pendienteHist.value = false;
    void ventasStore.buscarHistorialVentas(consultaHist.value);
  }

  watch(busqHist, () => {
    cancelarTemporizador();
    if (!consultaHist.value) {
      pendienteHist.value = false;
      ventasStore.limpiarBusquedaHistorial();
      return;
    }
    pendienteHist.value = true;
    // Con la tabla ya cargada el filtro es inmediato; sin cargar, la
    // espera evita un recorrido completo por pulsación.
    if (ventasStore.cargado) ejecutarBusquedaHist();
    else temporizador = setTimeout(ejecutarBusquedaHist, ESPERA_BUSQUEDA_MS);
  });
  onUnmounted(() => {
    cancelarTemporizador();
    ventasStore.limpiarBusquedaHistorial();
  });

  /** La búsqueda vigente terminó de recorrer todo el historial. */
  const busquedaHistCompleta = computed(
    () =>
      !!consultaHist.value &&
      !buscandoHist.value &&
      ventasStore.busquedaHistorial.consulta === consultaHist.value &&
      ventasStore.busquedaHistorial.completa
  );
  /** Error de la búsqueda vigente; vacío si no lo hay. */
  const errorHist = computed(() =>
    consultaHist.value && ventasStore.busquedaHistorial.consulta === consultaHist.value
      ? ventasStore.busquedaHistorial.error
      : ''
  );

  const ventasFiltradas = computed<Venta[]>(() => {
    if (!consultaHist.value) {
      return ventasStore.cargado ? ventasStore.ventasOrdenadas : ventasStore.ventasVentana;
    }
    // Solo valen los resultados de ESTA consulta: los de la anterior no
    // se muestran como si respondieran a lo que se está escribiendo.
    return ventasStore.busquedaHistorial.consulta === consultaHist.value
      ? ventasStore.busquedaHistorial.resultados
      : [];
  });

  // ===== HISTORIAL AGRUPADO POR PERIODOS =====
  const hist = useHistorial(() => ventasFiltradas.value);

  /** E3 (lote C2): solo se puede anular lo del período actual; lo cerrado no
   *  ofrece el botón (el store además lo rechaza). */
  function ventaEditable(v: Venta) {
    return !fechaEnPeriodoCerrado(v.fecha, configStore.cfg.periodoInicio);
  }
  const ventasPorPeriodo = computed(() => hist.agruparActual());
  // Al terminar una búsqueda, los períodos cerrados con coincidencias se
  // abren: encontrar la venta y esconderla tras un grupo plegado sería
  // otro «sin coincidencias» de hecho. Plegarlo a mano después se respeta
  // (el grupo no se reabre hasta la siguiente búsqueda).
  watch([busquedaHistCompleta, ventasPorPeriodo], ([completa, periodos]) => {
    if (!completa) return;
    for (const grupo of periodos.cerrados) {
      if (grupo.items.length) hist.historial.abiertos[grupo.cierre.id] = true;
    }
  });
  // Lote A8, diseño §4.2: ventas del período cobradas con un precio anterior
  // al cambio de catálogo (aviso discreto para el jefe, arriba del historial).
  const ventasPrecioAnterior = computed(() =>
    ventasStore.cargado
      ? contarVentasPrecioAnterior(ventasStore.ventas, configStore.cfg.periodoInicio)
      : ventasStore.ventasPrecioAnteriorAgg
  );
  // LOTE UX-1 (E17): paginación por grupo ('actual' es un grupo más).
  const histVentasMostrados = computed(() => hist.itemsMostradosGrupo(ventasPorPeriodo.value.actual, 'actual'));
  const histVentasHayMas = computed(() => hist.hayMasGrupo(ventasPorPeriodo.value.actual, 'actual'));
  const histVentasRestantes = computed(() => hist.restantesGrupo(ventasPorPeriodo.value.actual, 'actual'));
  const histItemsMostradosGrupo = (items: Venta[], grupoId: string) => hist.itemsMostradosGrupo(items, grupoId);
  const histHayMasGrupo = (items: Venta[], grupoId: string) => hist.hayMasGrupo(items, grupoId);
  const histRestantesGrupo = (items: Venta[], grupoId: string) => hist.restantesGrupo(items, grupoId);
  const histMostrarMasGrupo = (grupoId: string) => hist.mostrarMasGrupo(grupoId);
  const histMostrarMas = () => hist.mostrarMasGrupo('actual');
  const histToggle = (id: string) => hist.toggle(id);
  const histAbierto = (id: string) => hist.abierto(id);

  return {
    busqHist,
    buscandoHist,
    busquedaHistCompleta,
    errorHist,
    reintentarBusquedaHist: ejecutarBusquedaHist,
    avisoCuarentenaOculto,
    ventasFiltradas,
    hist,
    ventasPorPeriodo,
    ventasPrecioAnterior,
    histVentasMostrados,
    histVentasHayMas,
    histVentasRestantes,
    histItemsMostradosGrupo,
    histHayMasGrupo,
    histRestantesGrupo,
    histMostrarMasGrupo,
    histMostrarMas,
    histToggle,
    histAbierto,
    ventaEditable,
  };
}
