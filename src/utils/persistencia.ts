/**
 * Helpers de persistencia en Dexie (C-M7, lote r16).
 *
 * Antes vivían en `utils/id.ts` (que es solo para IDs); se mueven aquí
 * porque `P` es el helper de persistencia más importado del repo y
 * `clean` es su clonado previo. `id.ts` los re-exporta de forma
 * temporal para no romper importadores externos.
 */
import type { Table } from 'dexie';
import { ES_SYNC } from '../sync/tipos';

/** ¿Es un objeto plano (no Date, Map, Array...)? Solo a estos se les quitan claves undefined. */
function esPojo(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Elimina recursivamente claves con valor undefined (contrato histórico de clean). */
function sinUndefined<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => sinUndefined(x)) as unknown as T;
  if (esPojo(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) out[k] = sinUndefined(val);
    }
    return out as T;
  }
  return v;
}

/**
 * Clona profundamente. Usa structuredClone() nativo (preserva Date, Map,
 * Set, RegExp, ArrayBuffer y es más rápido que JSON) y elimina las claves
 * undefined para mantener el contrato histórico requerido por IndexedDB.
 * Fallback a JSON si el clon falla (p.ej. funciones en el objeto).
 */
export const clean = <T>(obj: T): T => {
  try {
    return sinUndefined(structuredClone(obj));
  } catch {
    return JSON.parse(JSON.stringify(obj));
  }
};

/**
 * Put helper: guarda un objeto limpio en la tabla.
 *
 * En una tabla sincronizable la escritura va en una transacción que incluye
 * `cambios`: el gancho de seguimiento (ver `sync/seguimiento.ts`) solo puede
 * escribir la entrada en la MISMA transacción de IndexedDB si `cambios`
 * está en su alcance; si no, la entrada cae al rescate aparte (otra
 * transacción, sin await) y una venta guardada puede no volver a subirse
 * nunca. Dentro de una transacción exterior que ya incluya `cambios`,
 * Dexie reutiliza la exterior (el alcance pedido es subconjunto); si la
 * exterior NO incluye `cambios`, Dexie rechaza con SubTransaction a
 * propósito: eso es un alcance sin actualizar, no algo que tragar en
 * silencio. Las tablas que no viajan (`config`, `asientos`) hacen el put
 * directo de siempre.
 */
export const P = <T>(table: Table<T, string>, obj: T): Promise<unknown> => {
  const limpio = clean(obj);
  if (!ES_SYNC.has(table.name)) return table.put(limpio);
  let cambios: Table<unknown, number>;
  try {
    cambios = table.db.table('cambios');
  } catch {
    // Base sin tabla `cambios`: la escritura sigue; el reconciliador de
    // arranque (`sync/reconciliador.ts`) recupera la entrada que falta.
    return table.put(limpio);
  }
  return table.db.transaction('rw', [table, cambios], () => table.put(limpio));
};
