/**
 * Restauración de descartes (W-M4).
 *
 * Un descarte es la versión local que perdió un conflicto de sync y quedó
 * guardada para poder recuperarla. Antes, restaurar hacía `put` + borrar
 * el descarte: si la versión restaurada volvía a perder en la siguiente
 * sync, ya no estaba en `descartes` y se perdía del todo.
 *
 * Ahora restaurar conserva: la versión que estaba puesta en la tabla se
 * guarda como descarte nuevo (motivo `reemplazado-al-restaurar`) antes de
 * poner la restaurada, así que siempre se puede volver atrás. Solo se
 * crea el descarte nuevo si había una versión distinta puesta; si la
 * tabla no tenía fila (se borró en el otro teléfono) o la versión puesta
 * era idéntica a la restaurada, no hay nada que conservar.
 */
import { db } from '../db';
import type { Descarte } from './tipos';

/** JSON estable (claves ordenadas) para comparar dos versiones sin que el orden de claves dé falsos distintos. */
function estable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? '';
  if (Array.isArray(v)) return `[${v.map(estable).join(',')}]`;
  const obj = v as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${estable(obj[k])}`)
    .join(',')}}`;
}

/**
 * Restaura un descarte: pone sus datos en la tabla (con su entrada en
 * `cambios`, como cualquier escritura local, para que viaje en la próxima
 * sync) y borra el descarte original. Devuelve si la versión reemplazada
 * quedó conservada como descarte nuevo.
 */
export async function restaurarDescarte(d: Descarte): Promise<{ conservado: boolean }> {
  const datos = d.datos as Record<string, unknown>;
  const restaurada = { ...datos, id: d.registroId };
  const tabla = db.table(d.tabla);
  let conservado = false;
  await db.transaction('rw', tabla, db.cambios, db.descartes, async () => {
    const actual = await tabla.get(d.registroId);
    await tabla.put(restaurada);
    if (actual && estable(actual) !== estable(restaurada)) {
      await db.descartes.add({
        tabla: d.tabla,
        registroId: d.registroId,
        ts: Date.now(),
        origen: 'local',
        motivo: 'reemplazado-al-restaurar',
        datos: actual,
      });
      conservado = true;
    }
    await db.descartes.delete(d.id as number);
  });
  return { conservado };
}
