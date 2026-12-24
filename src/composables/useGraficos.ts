/**
 * Composable de datos para los gráficos de Resúmenes (bajo demanda).
 *
 * Puro: sin DOM ni instancias de Chart.js. La presentación vive en
 * `components/charts/ChartVentas.vue` y `ChartProductos.vue` (vue-chartjs
 * declarativo) y se actualiza sola por reactividad cuando cambian las
 * ventas o la configuración.
 */
import { useConfigStore } from '../stores/useConfigStore';
import { useVentasStore } from '../stores/useVentasStore';
import { agregadoVigente, rangosGraficos } from '../stores/agregadosArranque';
import { n } from '../utils/numero';
import { fmt, fmtCant } from '../utils/formato';
import { momentoActual, desplazarDias, inicioDiaDe, inicioMesRelativo, fechaMs } from '../utils/fecha';
import { diferenciaCobroDeVenta, devolucionesVenta } from '../types';

export interface BucketVentas {
  ini: Date;
  fin: Date;
  label: string;
  v: number;
  g: number;
  tipo: 'dia' | 'semana' | 'mes';
}

export interface ProductoTop {
  id: string;
  nombre: string;
  cantidad: number;
  ganancia: number;
  ingresos: number;
}

/** Resumen textual del gráfico de ventas (A-P2): nombre accesible del
 *  canvas — vue-chartjs pone role="img" sin aria-label si no se le pasa
 *  (axe: role-img-alt) — y texto del <details> de Resúmenes. Pura. */
export function resumenVentas(buckets: BucketVentas[]): string {
  const primero = buckets[0];
  if (!primero) return 'Gráfico de ventas: sin datos en este período.';
  const total = buckets.reduce((a, b) => a + n(b.v), 0);
  const ganancia = buckets.reduce((a, b) => a + n(b.g), 0);
  const periodo =
    primero.tipo === 'dia' ? 'últimos 14 días' : primero.tipo === 'semana' ? 'últimas 8 semanas' : 'últimos 6 meses';
  if (total <= 0 && ganancia <= 0) return `Gráfico de ventas (${periodo}): sin ventas en este período.`;
  const mejor = buckets.reduce((m, b) => (b.v > m.v ? b : m), primero);
  return (
    `Gráfico de ventas (${periodo}): total ${fmt(total)}, ganancia ${fmt(ganancia)}. ` +
    `Mejor período: ${mejor.label} con ${fmt(mejor.v)} en ventas.`
  );
}

/** Resumen textual del top de productos (A-P2): mismo uso que
 *  resumenVentas. Pura. */
export function resumenTopProductos(items: ProductoTop[], tipo: 'vendidos' | 'margen'): string {
  if (items.length === 0) return 'Gráfico de top productos: sin ventas en este periodo.';
  const criterio = tipo === 'margen' ? 'por margen' : 'por cantidad vendida';
  const lista = items
    .map((it, i) => `${i + 1}. ${it.nombre} (${tipo === 'margen' ? fmt(it.ganancia) : fmtCant(it.cantidad) + ' u'})`)
    .join(', ');
  return `Top productos ${criterio}: ${lista}.`;
}

export function useGraficos() {
  const configStore = useConfigStore();
  const ventasStore = useVentasStore();

  /** Buckets de ventas/ganancia según vista (dia = 14 días, semana = 8, mes = 6). */
  function datosVentas(): BucketVentas[] {
    const vista = (configStore.cfg.graficoVista || 'mes') as 'dia' | 'semana' | 'mes';
    const data = rangosGraficos(vista, momentoActual());
    // Oleada 4: sin el historial en memoria, las series vienen del
    // agregado de arranque (mismos buckets, calculados en streaming).
    if (!ventasStore.cargado && ventasStore.ventas.length === 0) {
      const a = agregadoVigente();
      if (a) {
        data.forEach((b, i) => {
          const serie = a.ventas.series[vista][i];
          if (serie) {
            b.v = serie.v;
            b.g = serie.g;
          }
        });
        return data;
      }
    }
    // Límites pre-parseados a timestamp: cada venta se parsea una vez
    // con fechaMs (antes `new Date(v.fecha)` por registro, oleada 3).
    const limites = data.map((b) => ({ b, iniMs: b.ini.getTime(), finMs: b.fin.getTime() }));
    ventasStore.ventas
      .filter((x) => !x.anulada)
      .forEach((v) => {
        const f = fechaMs(v.fecha);
        const bucket = limites.find((l) => f >= l.iniMs && f <= l.finMs)?.b;
        if (bucket) {
          bucket.v += n(v.total);
          // Ganancia NETA de la diferencia de cobro (zona F 7.11,
          // residual de MEJORAS-PENDIENTES): la falta confirmada no
          // entró a caja, así que el gráfico no la pinta como
          // ganancia. Misma fórmula que la neta del período y que la
          // serie del agregado de arranque.
          bucket.g += n(v.ganancia) - diferenciaCobroDeVenta(v);
        }
        // Devoluciones fechadas en su bucket (igual que el agregado):
        // sin esto, en memoria el gráfico sumaba lo devuelto y el
        // mismo gráfico daba dos números según la carga.
        for (const d of devolucionesVenta(v)) {
          const fd = fechaMs(d.fecha);
          const bd = limites.find((l) => fd >= l.iniMs && fd <= l.finMs)?.b;
          if (bd) {
            bd.v -= n(d.totalDevuelto);
            bd.g -= n(d.gananciaRevertida) - n(d.diferenciaExtinguida);
          }
        }
      });
    return data;
  }

  /** Top 6 productos del periodo (semana/mes) por cantidad o margen. */
  function topProductos(): ProductoTop[] {
    const ahora = momentoActual();
    const periodo = configStore.cfg.graficoProdPeriodo || 'mes';
    const ini = periodo === 'semana' ? inicioDiaDe(desplazarDias(ahora, -6)) : inicioMesRelativo(ahora, 0);
    const iniMs = ini.getTime();
    const tipo = (configStore.cfg.graficoProdTipo || 'vendidos') as 'vendidos' | 'margen';
    if (!ventasStore.cargado && ventasStore.ventas.length === 0) {
      const a = agregadoVigente();
      if (a) return a.ventas.top[periodo === 'semana' ? 'semana' : 'mes'][tipo];
    }
    const map: Record<string, ProductoTop> = {};
    ventasStore.ventas
      .filter((v) => !v.anulada && fechaMs(v.fecha) >= iniMs)
      .forEach((v) => {
        v.items.forEach((it) => {
          // Ítem anulado en una venta viva: no es una venta (la venta
          // anulada entera ya se filtró arriba, como en más vendidos).
          if (it.anulado) return;
          let entrada = map[it.productoId];
          if (!entrada) {
            entrada = { id: it.productoId, nombre: it.nombre, cantidad: 0, ganancia: 0, ingresos: 0 };
            map[it.productoId] = entrada;
          }
          entrada.cantidad += n(it.cantidad);
          entrada.ganancia += n(it.ganancia);
          entrada.ingresos += n(it.precio) * n(it.cantidad);
        });
      });
    const lista = Object.values(map);
    if (tipo === 'margen') {
      lista.sort((a, b) => b.ganancia - a.ganancia);
    } else {
      lista.sort((a, b) => b.cantidad - a.cantidad);
    }
    return lista.slice(0, 6);
  }

  function setGraficoVista(vista: 'dia' | 'semana' | 'mes') {
    if (configStore.cfg.graficoVista === vista) return;
    configStore.cfg.graficoVista = vista;
    configStore.guardarCfg();
  }

  function setGraficoProdTipo(t: 'vendidos' | 'margen') {
    if (configStore.cfg.graficoProdTipo === t) return;
    configStore.cfg.graficoProdTipo = t;
    configStore.guardarCfg();
  }

  function setGraficoProdPeriodo(p: 'semana' | 'mes') {
    if (configStore.cfg.graficoProdPeriodo === p) return;
    configStore.cfg.graficoProdPeriodo = p;
    configStore.guardarCfg();
  }

  return {
    datosVentas,
    topProductos,
    setGraficoVista,
    setGraficoProdTipo,
    setGraficoProdPeriodo,
  };
}
