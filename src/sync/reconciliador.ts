/**
 * Reconciliador de cambios huérfanos (P1-1).
 *
 * El registro de cambios solo es fiable desde que toda escritura de negocio
 * incluye `cambios` en su transacción (ver `seguimiento.ts`). Las filas
 * guardadas antes —o por un camino que se saltó el registro— existen en su
 * tabla pero no tienen entrada en `cambios`, así que el push incremental
 * (que solo lee `cambios`) no las vuelve a subir nunca. Este reconciliador
 * las detecta al arrancar y les crea su entrada.
 *
 * Idempotente: una fila con al menos una entrada (propia o aplicada, da
 * igual) no se toca; correrlo dos veces no duplica nada. Cada tabla se
 * reconcilia en una sola transacción (`[tabla, 'cambios']`): la
 * comprobación y la escritura de las entradas que faltan son atómicas
 * entre sí, así que dos arranques a la vez tampoco duplican.
 *
 * Sin leer el historial (z16 frente 2): la comprobación va por CLAVES
 * — `primaryKeys()` de la tabla contra las claves únicas del índice
 * `[tabla+registroId]` de `cambios` — sin deserializar ni una fila
 * (una venta con sus ítems pesaba lo mismo que su id). Solo las
 * huérfanas se leen (`bulkGet`), para su marca de fecha. Es exacto,
 * no una marca de agua: una huérfana creada por cualquier camino sin
 * registrar se recupera en el siguiente arranque igual que antes,
 * también tras restaurar/importar o con el cursor ya avanzado.
 *
 * La marca (`ts`) de la entrada recuperada es la fecha propia de la fila
 * (`fecha`, `fechaApertura`, `fechaCierre` o `fechaInicio`), o 0 si no
 * tiene fecha legible. A propósito NO es `ahora()`: una entrada con marca
 * fresca haría que la fila ganara cualquier conflicto, y una fila vieja
 * que el otro teléfono ya borró resucitaría al sincronizar. Con su fecha
 * real (o 0, «edad desconocida», que pierde contra cualquier cambio real)
 * la fila viaja sin imponer nada que no sea suyo.
 *
 * El cursor de subida (`nube_enviado_hasta`) solo se lee para informar:
 * si ya pasó de -1, la primera sync de estado completo quedó atrás y toda
 * huérfana es una fila que el push incremental no enviaría jamás; si aún
 * es -1, la próxima vuelta envía el estado completo de todos modos y la
 * entrada recuperada solo afina la marca con la que viaja cada fila.
 */
import Dexie from 'dexie';
import { TABLAS_SINCRONIZABLES } from './tipos';
import type { Cambio } from './tipos';
import type { Seguimiento } from './seguimiento';
import { CLAVE_ENVIADO } from './nube';
import { Log } from '../services/logger';

/** Campos de fecha que puede traer una fila, en orden de preferencia. */
const CAMPOS_FECHA = ['fecha', 'fechaApertura', 'fechaCierre', 'fechaInicio'] as const;

/** Marca de una fila a partir de su fecha propia; 0 si no tiene fecha legible. */
export function tsDeFila(fila: Record<string, unknown>): number {
  for (const campo of CAMPOS_FECHA) {
    const v = fila[campo];
    if (v === undefined || v === null || v === '') continue;
    const t = new Date(v as string | number | Date).getTime();
    if (isNaN(t)) continue;
    const anio = new Date(t).getUTCFullYear();
    // Fuera de rango o más de un día en el futuro: fecha corrupta o reloj
    // desajustado; mejor edad desconocida (0) que una marca inventada.
    if (anio < 2000 || anio > 2100 || t > Date.now() + 24 * 60 * 60 * 1000) return 0;
    return t;
  }
  return 0;
}

export interface ResultadoReconciliacion {
  /** Filas revisadas en todas las tablas. */
  revisadas: number;
  /** Filas huérfanas a las que se les creó su entrada. */
  recuperadas: number;
  /** Huérfanas por tabla (solo tablas con alguna). */
  porTabla: Record<string, number>;
  /** Cursor de subida leído (`nube_enviado_hasta`); null si nunca se sincronizó. */
  enviadoHasta: number | null;
}

/**
 * Registra las entradas que faltan para las filas sin entrada en `cambios`.
 * No toca filas que ya tienen al menos una entrada, ni borra nada.
 */
export async function reconciliarCambiosHuerfanos(db: Dexie, seg: Seguimiento): Promise<ResultadoReconciliacion> {
  const resultado: ResultadoReconciliacion = { revisadas: 0, recuperadas: 0, porTabla: {}, enviadoHasta: null };
  try {
    const guardado = await db.table('syncMeta').get(CLAVE_ENVIADO);
    const valor = (guardado as { value?: unknown } | undefined)?.value;
    resultado.enviadoHasta = typeof valor === 'number' ? valor : null;
  } catch (e) {
    Log.warn('reconciliador: no se pudo leer el cursor de subida', e);
  }

  for (const tabla of TABLAS_SINCRONIZABLES) {
    const tablaDb = db.table(tabla);
    const recuperadasTabla = await db.transaction('rw', [tablaDb, db.table('cambios')], async () => {
      const claves = await tablaDb.toCollection().primaryKeys();
      resultado.revisadas += claves.length;
      if (!claves.length) return 0;
      // Ids con al menos una entrada, desde el índice compuesto:
      // uniqueKeys devuelve las claves del índice sin tocar las filas.
      const registradas = new Set<string>();
      const clavesCambios = await db
        .table('cambios')
        .where('[tabla+registroId]')
        .between([tabla, Dexie.minKey], [tabla, Dexie.maxKey])
        .uniqueKeys();
      for (const clave of clavesCambios) {
        if (Array.isArray(clave) && typeof clave[1] === 'string') registradas.add(clave[1]);
      }
      const idsHuerfanas = claves.filter(
        (id): id is string => typeof id === 'string' && id !== '' && !registradas.has(id)
      );
      if (!idsHuerfanas.length) return 0;
      const filas = (await tablaDb.bulkGet(idsHuerfanas)) as (Record<string, unknown> | undefined)[];
      const huerfanas = filas.filter((f): f is Record<string, unknown> => !!f);
      for (const fila of huerfanas) {
        const entrada: Cambio = {
          tabla,
          registroId: String(fila.id),
          tipo: 'put',
          ts: tsDeFila(fila),
          dispositivo: seg.idDispositivo,
          propagar: 1,
        };
        await db.table<Cambio, number>('cambios').add(entrada);
      }
      return huerfanas.length;
    });
    if (recuperadasTabla > 0) {
      resultado.recuperadas += recuperadasTabla;
      resultado.porTabla[tabla] = recuperadasTabla;
    }
  }
  return resultado;
}
