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
 * Segunda revisión: si la cuenta por pagar ya no existe (se borró en
 * el otro teléfono, una copia la reemplazó…), el gasto queda
 * huérfano y la guarda NO lo encierra: sin pasivo no hay saldo que
 * descuadrar, y mandarlo a Proveedores era una calle sin salida.
 * Ese gasto se edita, elimina y reclasifica como uno normal; al
 * editarlo se le quita la marca de vínculo (ver GastoForm).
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

/**
 * Pasivo (deuda) al que pertenece un gasto, si es su devengado y la
 * deuda existe. Un gasto marcado cuya deuda ya no está devuelve
 * undefined: es huérfano y tiene salida desde Caja.
 */
export async function pasivoDeGasto(gastoId: string): Promise<Pasivo | undefined> {
  const gasto = await db.gastos.get(gastoId);
  if (gasto?.origenPasivo === 'deuda' && gasto.pasivoId) {
    const pasivo = await db.pasivos.get(gasto.pasivoId);
    return pasivo && pasivo.tipo !== 'recurrente' ? pasivo : undefined;
  }
  // Filas anteriores a la marca en el gasto: el vínculo vive solo en
  // el pasivo (`gastoId`). La tabla es pequeña; se escanea.
  return db.pasivos.filter((p) => p.gastoId === gastoId && p.tipo !== 'recurrente').first();
}

/** ¿El gasto (fila ya leída) trae la marca de devengado de una deuda? */
export function esGastoDeDeuda(gasto: Pick<Gasto, 'origenPasivo'> | undefined | null): boolean {
  return gasto?.origenPasivo === 'deuda';
}

/**
 * ¿El gasto trae marca de vínculo con un pasivo que ya no existe?
 * Al editarlo se le quita la marca y queda como gasto normal.
 */
export async function esGastoHuerfanoPasivo(gasto: Gasto): Promise<boolean> {
  if (gasto.pasivoId) return !(await db.pasivos.get(gasto.pasivoId));
  if (gasto.origenPasivo === 'deuda') return !(await pasivoDeGasto(gasto.id));
  return false;
}

/**
 * Lanza si el gasto es el devengado de una deuda a proveedor viva.
 * Debe llamarse dentro de la transacción que va a tocar el gasto,
 * con `db.pasivos` incluido en ella.
 */
export async function assertGastoNoVinculadoPasivo(gastoId: string): Promise<void> {
  if (await pasivoDeGasto(gastoId)) throw new Error(ERROR_GASTO_PASIVO);
}
