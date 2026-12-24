/**
 * Cantidad vendible canónica (oleada calma, venta por fracción/peso).
 *
 * Una sola regla para carrito, cobro, devolución y cambio:
 * - Producto marcado «se vende por peso» (`porPeso`): cualquier
 *   cantidad > 0 en la malla de 4 decimales de `q()` (0.25 lb, 1.5 kg),
 *   que es la misma malla que usa FIFO para los lotes. El precio del
 *   producto es por unidad de peso (por libra, por kilo) y el stock
 *   vive en esa misma unidad: total = precio × cantidad, sin
 *   conversión de unidades en ningún sitio.
 * - Venta rápida (sin catálogo ni stock): también admite fracción,
 *   porque el precio escrito es por la unidad que se teclea
 *   («media libra de queso» a precio por libra). No toca inventario.
 * - Resto de productos: unidades enteras ≥ 1. Media unidad de un
 *   producto por unidades no se vende, no se devuelve y no se lleva
 *   en un cambio: quien quiera venderlo por fracción marca el
 *   producto como por peso en Inventario.
 *
 * Normalizar es redondear a la malla `q()`, nunca inventar otra
 * cantidad: 0.123456 tecleado sin pasar por la validación del campo
 * se guarda 0.1235, y esa es la cantidad que consumen los lotes, la
 * que entra al total y la que restaura una anulación. Sin esto, el
 * ítem guardado y la suma de sus lotes diferían en el sexto decimal
 * y la devolución parcial dejaba de cuadrar.
 */
import { n, q } from './numero';

export type ResultadoCantidad = { ok: true; cantidad: number } | { ok: false; codigo: 'invalida' | 'entera' };

/**
 * Cantidad canónica de una línea de venta/devolución/cambio.
 * `permiteFraccion` = el producto se vende por peso o es venta rápida.
 */
export function normalizarCantidadVenta(cantidad: number | string, permiteFraccion: boolean): ResultadoCantidad {
  const cruda = n(cantidad);
  if (!Number.isFinite(cruda)) return { ok: false, codigo: 'invalida' };
  const cantidadQ = q(cruda);
  if (!(cantidadQ > 0)) return { ok: false, codigo: 'invalida' };
  if (!permiteFraccion && !Number.isInteger(cantidadQ)) return { ok: false, codigo: 'entera' };
  return { ok: true, cantidad: cantidadQ };
}

/** ¿La cantidad tiene parte fraccionaria en la malla de `q()`? */
export function esCantidadFraccionaria(cantidad: number | string): boolean {
  const cantidadQ = q(n(cantidad));
  return Number.isFinite(cantidadQ) && !Number.isInteger(cantidadQ);
}
