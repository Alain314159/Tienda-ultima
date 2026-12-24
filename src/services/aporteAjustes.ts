/**
 * Aporte de los ajustes de inventario a la ganancia (frente 44).
 *
 * Regla nueva: la mercancía que apareció (sobrante) NO es ganancia
 * hasta venderla — al venderla, la ganancia bruta ya trae
 * precio − costo. La merma sí resta al ocurrir.
 *
 * Excepción necesaria: el compensatorio de corregir un ajuste de un
 * período cerrado. Su cantidad puede ser positiva sin ser un
 * sobrante nuevo (devolver parte de una merma ya restada en el
 * cierre) o negativa sin ser una merma nueva (quitar parte de un
 * sobrante que el cierre nuevo nunca sumó). Por eso la fila
 * compensatoria guarda `aporteGanancia`: cuánto debe mover la
 * ganancia del período en que cae para que el acumulado quede en lo
 * corregido, respetando la época del original (un sobrante de un
 * cierre anterior al frente 44 sí sumó en su cierre y su corrección
 * revierte contra eso; uno de un cierre nuevo nunca sumó).
 * Compensatorios viejos sin el campo aportan como antes
 * (contribución clásica), porque la ganancia de su período ya los
 * contó así.
 */
import { n, m } from '../utils/numero';
import type { Ajuste, Lote } from '../types';

/** Valor de la fila: pérdida en merma, lote origen en sobrante. */
export function valorFilaAjuste(a: Ajuste, lotesPorOrigen: Map<string, Lote>): number {
  if (n(a.cantidad) < 0) return n(a.costoPerdida);
  const lote = lotesPorOrigen.get('aj-' + a.id);
  return lote ? m(n(lote.cantidadInicial) * n(lote.costo)) : 0;
}

export function mapaLotesPorOrigen(lotes: Lote[]): Map<string, Lote> {
  return new Map(lotes.filter((l) => l.compraId).map((l) => [l.compraId as string, l]));
}

/** Cuánto mueve este ajuste la ganancia del período en que cae. */
export function aporteGananciaAjuste(a: Ajuste, lotesPorOrigen: Map<string, Lote>): number {
  if (a.corrigeA) {
    if (typeof a.aporteGanancia === 'number' && Number.isFinite(a.aporteGanancia)) {
      return m(a.aporteGanancia);
    }
    // Compensatorio anterior al campo: aportó con la regla clásica.
    const valor = valorFilaAjuste(a, lotesPorOrigen);
    return n(a.cantidad) > 0 ? valor : n(a.cantidad) < 0 ? m(-valor) : 0;
  }
  return n(a.cantidad) < 0 ? m(-n(a.costoPerdida)) : 0;
}

/** Suma de aportes de los ajustes cuya fecha cae en el rango. */
export function sumaAporteAjustes(ajustes: Ajuste[], lotes: Lote[], enRango: (fecha: string) => boolean): number {
  const porOrigen = mapaLotesPorOrigen(lotes);
  return m(ajustes.filter((a) => enRango(a.fecha)).reduce((s, a) => s + aporteGananciaAjuste(a, porOrigen), 0));
}
