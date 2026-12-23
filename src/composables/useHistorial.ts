/**
 * Composable de historial paginado por períodos.
 * Agrupa registros en "período actual" y "períodos cerrados",
 * con paginación incremental y filas expandibles.
 * Cada vista (ventas/compras/gastos) crea su propia instancia.
 */
import { reactive, ref } from 'vue';
import { fechaMs, fechaValida, enPeriodo } from '../utils/fecha';
import { useConfigStore } from '../stores/useConfigStore';
import { useCierresStore } from '../stores/useCierresStore';
import type { Cierre } from '../types';

const POR_PAGINA = 20;

/**
 * @param {() => Array} getItems getter de los registros (p.ej. () => ventasStore.ventas)
 */
export function useHistorial<T extends { id: string; fecha: string }>(getItems: () => T[]) {
  const configStore = useConfigStore();
  const cierresStore = useCierresStore();

  const historial = reactive<{
    pagina: number;
    abiertos: Record<string, boolean>;
    /** LOTE UX-1 (E17): página por grupo (p. ej. 'actual' o el id del
     *  cierre). Antes había una sola `pagina` compartida: "Mostrar más"
     *  en un grupo cerrado avanzaba también el resto de grupos. */
    paginasPorGrupo: Record<string, number>;
  }>({
    pagina: 1,
    abiertos: {},
    paginasPorGrupo: {},
  });
  const porPagina = ref(POR_PAGINA);

  // NOTA: hubo aquí una caché por firma (length + id primero/último) que
  // devolvía grupos con referencias VIEJAS tras mutaciones que no cambian
  // la firma (anular venta, editar compra/gasto): la UI quedaba congelada
  // hasta recargar. El computed que llama a agruparActual() ya evita
  // recomputar sin necesidad, así que la caché se eliminó.

  /**
   * Agrupa registros por período (actual + cerrados).
   * @param {Array} items
   * @param {string} keyFecha campo de fecha
   */
  function agrupar(items: T[], keyFecha: 'fecha' = 'fecha') {
    // Límites de cada cierre pre-parseados una sola vez (antes se hacía
    // new Date() por registro y por cierre dentro del bucle).
    const cierresProc = cierresStore.cierres
      .filter((c) => !c.deshechoEn && !c.descartadoPorSolape)
      .map((c) => ({
        cierre: c,
        ci: fechaMs(c.periodoInicio || c.fechaCierre || ''),
        cf: fechaMs(c.periodoFin || c.fechaCierre || ''),
      }));
    const ini = configStore.cfg.periodoInicio;
    const actual: T[] = [];
    const cerradosMap: Record<string, { cierre: Cierre; items: T[] }> = {};
    const cerrados: { cierre: Cierre; items: T[] }[] = [];
    const sinCierre: T[] = [];
    // H-M4: registros con fecha inválida, aparte y con marca visible.
    // `fechaMs` los convierte en 0 (época) y antes caían en «Anteriores
    // al primer cierre» mezclados con el histórico real, sin señalarse.
    // Van a su propio grupo (id '__fecha-invalida__'), que las vistas
    // muestran con el badge «⚠ Revisar» en vez de «CERRADO».
    const fechaInvalida: T[] = [];

    for (const it of items) {
      if (!fechaValida(it[keyFecha])) {
        fechaInvalida.push(it);
        continue;
      }
      const f = fechaMs(it[keyFecha]);
      if (enPeriodo(f, ini)) {
        actual.push(it);
        continue;
      }
      let match: Cierre | null = null;
      for (const cp of cierresProc) {
        if (f >= cp.ci && f < cp.cf) {
          match = cp.cierre;
          break;
        }
      }
      if (match) {
        let grupo = cerradosMap[match.id];
        if (!grupo) {
          grupo = { cierre: match, items: [] };
          cerradosMap[match.id] = grupo;
          cerrados.push(grupo);
        }
        grupo.items.push(it);
      } else {
        sinCierre.push(it);
      }
    }

    if (sinCierre.length) {
      const cierreAntiguos: Cierre = {
        id: '__antiguos__',
        periodo: 'Anteriores al primer cierre',
        fechaCierre: '',
        ganancia: 0,
      };
      cerrados.push({ cierre: cierreAntiguos, items: sinCierre });
    }
    if (fechaInvalida.length) {
      // H-M4: el grupo va al final (fechaCierre vacía → 0 al ordenar) y
      // su título dice qué son: registros cuya fecha no se pudo leer y
      // que hay que revisar, no historia contable.
      const cierreInvalidos: Cierre = {
        id: '__fecha-invalida__',
        periodo: '⚠ Fechas inválidas (revisar)',
        fechaCierre: '',
        ganancia: 0,
      };
      cerrados.push({ cierre: cierreInvalidos, items: fechaInvalida });
    }
    cerrados.sort((a, b) => {
      const fa = a.cierre.fechaCierre ? fechaMs(a.cierre.fechaCierre) : 0;
      const fb = b.cierre.fechaCierre ? fechaMs(b.cierre.fechaCierre) : 0;
      return fb - fa;
    });

    const data = { actual, cerrados };
    return data;
  }

  /** Agrupa los registros actuales del getter. */
  function agruparActual() {
    return agrupar(getItems(), 'fecha');
  }

  function itemsMostrados(items: T[]) {
    return items.slice(0, historial.pagina * porPagina.value);
  }

  function hayMas(items: T[]) {
    return items.length > historial.pagina * porPagina.value;
  }

  function restantes(items: T[]) {
    return Math.max(0, items.length - historial.pagina * porPagina.value);
  }

  function mostrarMas() {
    historial.pagina++;
  }

  /** LOTE UX-1 (E17): paginación por grupo, independiente por grupo. */
  function paginaGrupo(grupoId: string): number {
    return historial.paginasPorGrupo[grupoId] || 1;
  }

  function itemsMostradosGrupo(items: T[], grupoId: string) {
    return items.slice(0, paginaGrupo(grupoId) * porPagina.value);
  }

  function hayMasGrupo(items: T[], grupoId: string) {
    return items.length > paginaGrupo(grupoId) * porPagina.value;
  }

  function restantesGrupo(items: T[], grupoId: string) {
    return Math.max(0, items.length - paginaGrupo(grupoId) * porPagina.value);
  }

  function mostrarMasGrupo(grupoId: string) {
    historial.paginasPorGrupo[grupoId] = paginaGrupo(grupoId) + 1;
  }

  /** LOTE UX-1 (E17): texto único del botón "Mostrar más" en todas las
   *  vistas (antes: "Mostrar 20 mas (X restantes)" en el grupo actual y
   *  "Mostrar Y mas" en los cerrados). */
  function etiquetaMostrarMas(quedan: number): string {
    return 'Mostrar más (' + Math.max(0, quedan) + ' restantes)';
  }

  function toggle(id: string) {
    historial.abiertos[id] = !historial.abiertos[id];
  }

  function abierto(id: string) {
    return !!historial.abiertos[id];
  }

  function reset() {
    historial.pagina = 1;
    historial.abiertos = {};
    historial.paginasPorGrupo = {};
  }

  return {
    historial,
    porPagina,
    agrupar,
    agruparActual,
    itemsMostrados,
    hayMas,
    restantes,
    mostrarMas,
    itemsMostradosGrupo,
    hayMasGrupo,
    restantesGrupo,
    mostrarMasGrupo,
    etiquetaMostrarMas,
    toggle,
    abierto,
    reset,
  };
}
