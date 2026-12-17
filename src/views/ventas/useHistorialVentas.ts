/**
 * Historial de ventas de VentasView (oleada 4: extraído de la vista,
 * sin cambio de comportamiento): búsqueda local, agrupación por
 * períodos y aviso de precios anteriores.
 */
import { ref, computed } from 'vue';
import { fmt, fmtFH } from '../../utils/formato';
import { itemsVenta } from '../../types';
import type { Venta } from '../../types';
import { useVentasStore } from '../../stores/useVentasStore';
import { useConfigStore } from '../../stores/useConfigStore';
import { useHistorial } from '../../composables/useHistorial';
import { fechaEnPeriodoCerrado } from '../../utils/periodo';
import { contarVentasPrecioAnterior } from '../../services/conflictos';
import { contienePlegado, plegarAcentos } from '../../utils/texto';

export function useHistorialVentas() {
  const ventasStore = useVentasStore();
  const configStore = useConfigStore();

  // ===== BÚSQUEDA DEL HISTORIAL (local a la vista) =====
  const busqHist = ref('');
  // H-E4 (lote r2): ocultar el aviso de ventas en cuarentena solo para esta
  // sesión (la cuarentena sigue en el store; el aviso vuelve al recargar).
  const avisoCuarentenaOculto = ref(false);
  const ventasFiltradas = computed(() => {
    // R4 P1: la búsqueda del historial pliega acentos («cafe» = «Café»).
    const query = plegarAcentos(busqHist.value).trim();
    // REN-P5: la lista ya viene ordenada por fecha (desc) del store
    // (`ventasStore.ventasOrdenadas`): el re-orden de aquí era el segundo
    // sort de la misma lista en cada evaluación. Solo se aplica la
    // búsqueda local del historial (NO la de `ventasFiltradas` del store,
    // que filtra por la búsqueda del formulario de venta).
    let list = ventasStore.cargado ? ventasStore.ventasOrdenadas : ventasStore.ventasVentana;
    // P1-C: como el historial de compras (ComprasView): además del nombre
    // del producto, buscar por fecha (dd/mm/aaaa hh:mm) y por total
    // (monto con formato «$1,200.00» o número crudo «1200»).
    if (query)
      list = list.filter(
        (v) =>
          itemsVenta(v).some((i) => contienePlegado(i.nombre || '', query)) ||
          contienePlegado(fmtFH(v.fecha), query) ||
          contienePlegado(fmt(v.total), query) ||
          String(v.total).includes(query)
      );
    return list;
  });

  // ===== HISTORIAL AGRUPADO POR PERIODOS =====
  const hist = useHistorial(() => ventasFiltradas.value);

  /** E3 (lote C2): solo se puede anular lo del período actual; lo cerrado no
   *  ofrece el botón (el store además lo rechaza). */
  function ventaEditable(v: Venta) {
    return !fechaEnPeriodoCerrado(v.fecha, configStore.cfg.periodoInicio);
  }
  const ventasPorPeriodo = computed(() => hist.agruparActual());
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
