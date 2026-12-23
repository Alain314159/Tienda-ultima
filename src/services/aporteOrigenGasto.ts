/**
 * Aporte de bolsillo vinculado a una compra nacida de «No era gasto»
 * (P1-3 revisión oleada 2).
 *
 * Cuando el gasto era de bolsillo y se convierte en mercancía, el
 * aporte se queda: puso el dinero para comprar y sigue siendo
 * capital suyo, por el mismo total que la compra. Si después la
 * compra se corrige o se edita a otro total, el aporte tiene que
 * seguirla en la misma transacción; si no, la diferencia queda como
 * caja fantasma (aporte de 100 con compra de 80 = 20 que nadie puso).
 * Y si la compra se anula sin ventas, el aporte muere con ella.
 *
 * Solo actúa si el aporte existe (gasto de caja convertido a compra
 * no tiene aporte y no se inventa ninguno). Debe llamarse dentro de
 * una transacción que incluya `capital` y `cambios`.
 */
import { db } from '../db';
import { P } from '../utils/persistencia';
import { n, m } from '../utils/numero';
import type { MovCapital } from '../types';

/** Aporte vinculado al gasto de origen, si lo hay. */
export async function aporteDeCompraOrigen(origenGastoId: string): Promise<MovCapital | undefined> {
  const porGasto = await db.capital.filter((x) => x.gastoId === origenGastoId).first();
  return porGasto ?? (await db.capital.get('k-gasto-' + origenGastoId));
}

/**
 * Deja el aporte vinculado en el mismo total que la compra,
 * conservando el resto de la fila fresca. Devuelve el id tocado o
 * null si no había aporte (compra pagada de caja).
 */
export async function ajustarAporteCompraOrigen(
  origenGastoId: string | null | undefined,
  totalCompra: number
): Promise<string | null> {
  if (!origenGastoId) return null;
  const aporte = await aporteDeCompraOrigen(origenGastoId);
  if (!aporte) return null;
  if (m(n(aporte.monto)) !== m(totalCompra)) {
    await P(db.capital, { ...aporte, monto: m(totalCompra), gastoId: origenGastoId });
  }
  return aporte.id;
}

/** Borra el aporte vinculado (anular la compra sin ventas). */
export async function borrarAporteCompraOrigen(origenGastoId: string | null | undefined): Promise<string | null> {
  if (!origenGastoId) return null;
  const aporte = await aporteDeCompraOrigen(origenGastoId);
  if (!aporte) return null;
  await db.capital.delete(aporte.id);
  return aporte.id;
}
