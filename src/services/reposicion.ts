/**
 * Sugerencia de reposición (#4, segundo informe de mercado).
 *
 * NO es un aviso de "stock bajo": calcula CUÁNTO pedir de cada producto
 * a partir de su velocidad de ventas (lo vendido en los últimos 30 días),
 * el stock actual y los días que se quieren cubrir:
 *
 *   aPedir = máx(0, ceil(ventasPorDía × díasACubrir − stockActual))
 *
 * El motor de recomendaciones (src/insights.ts) ya avisa de agotados,
 * stock bajo y productos sin movimiento, pero no calcula cantidades;
 * este servicio es el que pone el número concreto. Todo con datos
 * locales, sin internet. Fechas con date-fns (tree-shakeable).
 */
import { format, subDays } from 'date-fns';
import type { Producto, Venta } from '../types';
import { fechaMs } from '../utils/fecha';

/** Días de historial que se usan para medir la velocidad de ventas. */
export const DIAS_VENTANA_REPOSICION = 30;

/** Opciones de días a cubrir que ofrece la vista. */
export const OPCIONES_DIAS_CUBRIR = [7, 14, 30] as const;

/** Urgencia de una sugerencia (ordena la lista). */
export type UrgenciaReposicion = 'agotado' | 'urgente' | 'pronto';

/** Una línea de la lista: "compra X de Y". */
export interface SugerenciaReposicion {
  productoId: string;
  nombre: string;
  unidad?: string;
  /** Stock actual (suma de lotes). */
  stockActual: number;
  /** Unidades vendidas en la ventana de 30 días. */
  vendidas30: number;
  /** Velocidad: unidades vendidas por día (vendidas30 / 30). */
  ventasDia: number;
  /** Días que se quieren cubrir con el pedido. */
  diasCubrir: number;
  /** Unidades que harían falta para cubrir esos días. */
  necesidad: number;
  /** Cantidad concreta a pedir (>= 1 en la lista). */
  aPedir: number;
  /** Días que dura el stock actual al ritmo actual (null si no vende). */
  diasStock: number | null;
  urgencia: UrgenciaReposicion;
}

export interface EntradaReposicion {
  ventas: Venta[];
  productos: Producto[];
  /** Stock actual por producto (p. ej. useProductosStore().stock). */
  stockDe: (productoId: string) => number;
  /** Días a cubrir con el pedido (7/14/30). Por defecto 14. */
  diasCubrir?: number;
  /** Momento de referencia (tests). Por defecto ahora. */
  ahora?: Date;
}

/**
 * Calcula la lista de reposición, ordenada por urgencia: primero los
 * agotados, luego los que se quedan sin stock antes, y a igualdad de
 * urgencia, los de mayor cantidad a pedir.
 *
 * Solo entran productos con aPedir > 0: sin ventas en 30 días no hay
 * velocidad y no se sugiere pedir nada (tampoco se inventa demanda).
 */
export function calcularReposicion(entrada: EntradaReposicion): SugerenciaReposicion[] {
  const { ventas, productos, stockDe } = entrada;
  const diasCubrir = entrada.diasCubrir ?? 14;
  const ahora = entrada.ahora ?? new Date();
  const desdeMs = subDays(ahora, DIAS_VENTANA_REPOSICION).getTime();

  // Una sola pasada por las ventas: acumula lo vendido por producto en
  // la ventana. Ventas anuladas e items anulados no cuentan.
  const vendidasPorProducto = new Map<string, number>();
  for (const v of ventas) {
    if (v.anulada) continue;
    if (fechaMs(v.fecha) < desdeMs) continue;
    for (const it of v.items || []) {
      if (it.anulado) continue;
      // Venta rápida (#9): línea sin producto del catálogo, no reponer.
      if (it.ventaRapida) continue;
      const cant = Number(it.cantidad) || 0;
      if (cant <= 0) continue;
      vendidasPorProducto.set(it.productoId, (vendidasPorProducto.get(it.productoId) || 0) + cant);
    }
  }

  const out: SugerenciaReposicion[] = [];
  for (const p of productos) {
    if (p.archivado) continue;
    const vendidas30 = vendidasPorProducto.get(p.id) || 0;
    if (vendidas30 <= 0) continue;
    const ventasDia = vendidas30 / DIAS_VENTANA_REPOSICION;
    const necesidad = ventasDia * diasCubrir;
    const stockActual = Number(stockDe(p.id)) || 0;
    const aPedir = Math.max(0, Math.ceil(necesidad - stockActual - 1e-9));
    if (aPedir <= 0) continue;
    const diasStock = ventasDia > 0 ? stockActual / ventasDia : null;
    out.push({
      productoId: p.id,
      nombre: p.nombre,
      unidad: p.unidad,
      stockActual,
      vendidas30,
      ventasDia,
      diasCubrir,
      necesidad,
      aPedir,
      diasStock,
      urgencia: urgenciaDe(stockActual, diasStock),
    });
  }

  const ordenUrgencia: Record<UrgenciaReposicion, number> = { agotado: 0, urgente: 1, pronto: 2 };
  return out.sort((a, b) => {
    const u = ordenUrgencia[a.urgencia] - ordenUrgencia[b.urgencia];
    if (u !== 0) return u;
    // A igualdad de urgencia: primero el que se queda sin stock antes.
    const dA = a.diasStock ?? Infinity;
    const dB = b.diasStock ?? Infinity;
    if (dA !== dB) return dA - dB;
    return b.aPedir - a.aPedir;
  });
}

function urgenciaDe(stockActual: number, diasStock: number | null): UrgenciaReposicion {
  if (stockActual <= 0) return 'agotado';
  if (diasStock !== null && diasStock < 7) return 'urgente';
  return 'pronto';
}

/** Resumen de la lista para el encabezado de la vista y el borrador. */
export interface ResumenReposicion {
  lineas: number;
  unidades: number;
  agotados: number;
  urgentes: number;
}

export function resumirReposicion(sugerencias: SugerenciaReposicion[]): ResumenReposicion {
  return {
    lineas: sugerencias.length,
    unidades: sugerencias.reduce((s, x) => s + x.aPedir, 0),
    agotados: sugerencias.filter((x) => x.urgencia === 'agotado').length,
    urgentes: sugerencias.filter((x) => x.urgencia === 'urgente').length,
  };
}

/**
 * Borrador de pedido al proveedor (nota de texto, NO el flujo completo
 * de órdenes de compra — eso viene después). Texto copiable con las
 * cantidades por producto, el período cubierto y el total.
 */
export function generarBorradorPedido(
  sugerencias: SugerenciaReposicion[],
  opciones: { diasCubrir: number; ahora?: Date } = { diasCubrir: 14 }
): string {
  const ahora = opciones.ahora ?? new Date();
  const lineas = ['PEDIDO DE REPOSICIÓN — ' + format(ahora, 'dd/MM/yyyy')];
  lineas.push('Cubrir ' + opciones.diasCubrir + ' días (según ventas de los últimos 30 días)');
  lineas.push('');
  if (sugerencias.length === 0) {
    lineas.push('Sin productos para pedir: el stock cubre los próximos días.');
  } else {
    for (const s of sugerencias) {
      const unidad = s.unidad ? ' ' + s.unidad : '';
      lineas.push('• ' + s.nombre + ' — ' + s.aPedir + unidad + ' (stock: ' + s.stockActual + ')');
    }
    const r = resumirReposicion(sugerencias);
    lineas.push('');
    lineas.push('Total: ' + r.lineas + ' productos, ' + r.unidades + ' unidades.');
  }
  return lineas.join('\n');
}
