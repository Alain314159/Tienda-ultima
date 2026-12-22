/**
 * Avisos útiles de Inicio (recorte 2026-12-22).
 *
 * Antes era un motor de ~20 recomendaciones (tendencias, proyecciones,
 * rachas, contexto temporal…) que obligaba a materializar el historial
 * entero (ventas, compras, gastos, ajustes, movCaja, cierres) en cada
 * arranque. Por decisión de Alain («Inicio solo avisos útiles») quedan
 * tres, y ninguno necesita el historial:
 *
 * 1. Fiados vencidos (cantidad y total ya agregados por useFiadosStore).
 * 2. Stock bajo / agotados (productos + stock, ya cargados al inicio).
 * 3. Caja sin cerrar: días desde el último cierre (agregado de
 *    arranque o cierres ya cargados) contra `cfg.umbralDiasCierre`.
 *
 * Puro: el estado lo inyecta useInsightsStore; aquí no se lee Dexie ni
 * ningún store.
 */
import type { Config, Producto, Recomendacion } from './types';
import { fechaMs, momentoActual } from './utils/fecha';
import { stockAgotado, stockBajo } from './utils/numero';

/** Estado que inyecta useInsightsStore al motor de avisos. */
export interface InsightsState {
  productos: Producto[];
  stockDe: (pid: string) => number;
  /** Fiados vencidos ya agregados (useFiadosStore.fiadosVencidos/totalVencido). */
  fiadosVencidos: { cantidad: number; total: number };
  /** Fecha del último cierre (ISO) o null si nunca se cerró. */
  ultimoCierreFecha: string | null;
  cfg: Pick<Config, 'periodoInicio' | 'umbralDiasCierre'>;
  formatMoney: (n: number) => string;
}

export function generarRecomendaciones(state: InsightsState): Recomendacion[] {
  const { productos, stockDe, fiadosVencidos, ultimoCierreFecha, cfg, formatMoney } = state;
  const out: Recomendacion[] = [];

  // 1. Fiados vencidos: dinero que ya debería estar en caja.
  if (fiadosVencidos.cantidad > 0) {
    out.push({
      nivel: 'urgente',
      peso: 92,
      icono: 'credit-card',
      titulo:
        fiadosVencidos.cantidad +
        (fiadosVencidos.cantidad === 1 ? ' fiado vencido: ' : ' fiados vencidos: ') +
        formatMoney(fiadosVencidos.total),
      detalle: 'El vencimiento ya pasó y siguen sin pagar',
      sec: 'fiados',
      clave: 'fiados-vencidos',
    });
  }

  // 2. Stock bajo / agotados: lo que hay que comprar antes de quedarse
  // sin vender. Sin umbral de cantidad: para una sola persona, un solo
  // agotado ya es aviso (los chips de Inicio muestran el mismo dato).
  const agotados = productos.filter((p) => !p.archivado && stockAgotado(stockDe(p.id)));
  const conStockBajo = productos.filter((p) => !p.archivado && stockBajo(stockDe(p.id), p.stockMinimo));
  if (agotados.length > 0 || conStockBajo.length > 0) {
    out.push({
      nivel: 'atencion',
      peso: 46,
      icono: 'bag',
      titulo: 'Revisa inventario: ' + agotados.length + ' agotados, ' + conStockBajo.length + ' bajos',
      detalle: 'Considera hacer una compra',
      sec: 'inventario',
      clave: 'revisa-inventario',
    });
  }

  // 3. Caja sin cerrar: días desde el último cierre (o desde el inicio
  // del período si nunca se cerró) contra el umbral de Ajustes.
  const ultimoCierreMs = ultimoCierreFecha ? fechaMs(ultimoCierreFecha) : fechaMs(cfg.periodoInicio);
  const diasSinCierre = Math.floor((momentoActual().getTime() - ultimoCierreMs) / 86400000);
  if (diasSinCierre >= Number(cfg.umbralDiasCierre || 30)) {
    out.push({
      nivel: 'atencion',
      peso: 70,
      icono: 'calendar',
      titulo: 'Cierre pendiente',
      detalle: diasSinCierre + ' días sin cerrar el período',
      sec: 'caja',
      clave: 'cierre-pendiente',
    });
  }

  const ordenNivel = { urgente: 0, atencion: 1, oportunidad: 2, info: 3 };
  return out.sort((a, b) => {
    const n = ordenNivel[a.nivel] - ordenNivel[b.nivel];
    if (n !== 0) return n;
    return (b.peso || 0) - (a.peso || 0);
  });
}
