/**
 * Guarda del gasto devengado de una cuenta por pagar (P1 revisión
 * oleada calma).
 *
 * Al registrar una deuda a proveedor nace su gasto fuera de caja
 * (`pasivo.gastoId`, y desde esta revisión también
 * `gasto.pasivoId`/`origenPasivo='deuda'`). Ese gasto se ve en el
 * historial de Caja, pero editarlo, eliminarlo o reclasificarlo
 * («No era gasto») desde ahí descuadra el saldo por pagar: el pasivo
 * seguiría debiendo un monto cuyo gasto ya cambió o desapareció, y
 * pagar después movería caja contra un devengo que ya no existe.
 * La única puerta es Proveedores (pagar o eliminar la deuda entera).
 *
 * La guarda vive en la escritura (no solo en ocultar botones): la
 * llaman GastoForm, useGastosStore.eliminarGasto y
 * reclasificarGasto dentro de su transacción, con la fila fresca.
 */
import { db } from '../db';
import type { Gasto, Pasivo } from '../types';

export const ERROR_GASTO_PASIVO =
  'Este gasto es de una cuenta por pagar a un proveedor: no se edita ni se elimina desde Caja. ' +
  'Gestiónalo en «Proveedores y gastos fijos» (pagar la deuda o eliminarla entera).';

/** Pasivo (deuda) al que pertenece un gasto, si es su devengado. */
export async function pasivoDeGasto(gastoId: string): Promise<Pasivo | undefined> {
  const gasto = await db.gastos.get(gastoId);
  if (gasto?.origenPasivo === 'deuda' && gasto.pasivoId) {
    return (await db.pasivos.get(gasto.pasivoId)) ?? ({ id: gasto.pasivoId } as Pasivo);
  }
  // Filas anteriores a la marca en el gasto: el vínculo vive solo en
  // el pasivo (`gastoId`). La tabla es pequeña; se escanea.
  return db.pasivos.filter((p) => p.gastoId === gastoId && p.tipo !== 'recurrente').first();
}

/** ¿El gasto (fila ya leída) es el devengado de una deuda? */
export function esGastoDeDeuda(gasto: Pick<Gasto, 'origenPasivo'> | undefined | null): boolean {
  return gasto?.origenPasivo === 'deuda';
}

/**
 * Lanza si el gasto es el devengado de una deuda a proveedor.
 * Debe llamarse dentro de la transacción que va a tocar el gasto,
 * con `db.pasivos` incluido en ella.
 */
export async function assertGastoNoVinculadoPasivo(gastoId: string): Promise<void> {
  if (await pasivoDeGasto(gastoId)) throw new Error(ERROR_GASTO_PASIVO);
}
