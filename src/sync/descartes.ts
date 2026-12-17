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
import { toRaw } from 'vue';
import type Dexie from 'dexie';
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
/**
 * Quita la reactividad de Vue en profundidad (W-P1): los proxies reactivos
 * no se pueden guardar en IndexedDB (structuredClone lanza DataCloneError)
 * y restaurar un descarte con datos anidados (p. ej. los `items` de una
 * venta) fallaba cuando los datos venían del listado. Las fechas se
 * conservan como Date.
 */
export function sinReactividad<T>(valor: T): T {
  if (Array.isArray(valor)) return valor.map((v) => sinReactividad(v)) as T;
  if (valor !== null && typeof valor === 'object') {
    const crudo = toRaw(valor) as Record<string, unknown>;
    if (crudo instanceof Date) return new Date(crudo.getTime()) as T;
    const salida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(crudo)) salida[k] = sinReactividad(v);
    return salida as T;
  }
  return valor;
}

export async function restaurarDescarte(d: Descarte): Promise<{ conservado: boolean }> {
  // W-P1: los datos se quitan de la reactividad de Vue en profundidad. El
  // listado los muestra desde un `ref`, así que `d.datos` llega como proxy
  // reactivo; IndexedDB no puede guardar proxies (structuredClone lanza
  // DataCloneError) y restaurar una venta (con su `items`) fallaba.
  const datos = sinReactividad(d.datos) as Record<string, unknown>;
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

/**
 * Nombre legible por tabla para el listado de descartes (W-P1). Antes
 * vivía solo en SyncDescartes.vue y le faltaban `turnos` y `fiados`, que
 * caían al nombre crudo de la tabla. Ahora es compartido: lo usan el
 * panel WiFi y «Nube y cuenta».
 */
export const NOMBRES_TABLAS_DESCARTES: Record<string, string> = {
  productos: 'Productos',
  lotes: 'Lotes',
  ventas: 'Ventas',
  compras: 'Compras',
  ajustes: 'Ajustes de stock',
  arqueos: 'Arqueos',
  movCaja: 'Movimientos de caja',
  cierres: 'Cierres de caja',
  capital: 'Aportes de capital',
  retiros: 'Retiros',
  socios: 'Socios',
  distribuciones: 'Distribuciones',
  gastos: 'Gastos',
  pasivos: 'Deudas',
  auditorias: 'Auditorías',
  turnos: 'Turnos',
  fiados: 'Fiados',
  clientes: 'Clientes',
};

/** Tamaño de página del listado de descartes (W-P1: antes `limit(30)` fijo). */
export const PAGINA_DESCARTES = 20;

export interface PaginaDescartes {
  /** Descartes restaurables de esta página (los más nuevos primero). */
  items: Descarte[];
  /** Quedan más páginas. */
  hayMas: boolean;
  /** Cursor para la siguiente página (id del último ítem), o null. */
  ultimoId: number | null;
  /** Descartes con motivo 'remoto-invalido': no se restauran (datos que nunca debieron aplicarse). */
  invalidos: number;
  /** Filas rechazadas por el servidor al subir (oleada 1, punto 1): no se
   * restauran (la fila sigue viva aquí; lo que falta es que suba). */
  rechazadosServidor: number;
  /** Clientes duplicados fusionados por nombre (oleada 1, punto 2): no se
   * restauran (restaurar resucitaría el duplicado). */
  fusionados: number;
}

/**
 * Lista los descartes paginados, los más nuevos primero (W-P1). Antes el
 * listado era `limit(30)`: a partir del descarte 31 no se veía nada. El
 * cursor es el id autoincremental (`++id`): estable aunque se restaure o
 * se borre un descarte entre páginas. Los no restaurables
 * ('remoto-invalido', 'rechazado-servidor', 'fusionado-cliente') no se
 * listan pero se cuentan, para que su aviso no dependa de abrir el
 * panel WiFi.
 */
export async function listarDescartesPagina(
  opciones: { limite?: number; ultimoId?: number | null } = {}
): Promise<PaginaDescartes> {
  const limite = opciones.limite ?? PAGINA_DESCARTES;
  let coleccion = db.descartes.orderBy('id').reverse();
  if (opciones.ultimoId !== undefined && opciones.ultimoId !== null) {
    coleccion = db.descartes.where('id').below(opciones.ultimoId).reverse() as typeof coleccion;
  }
  // +1 para saber si hay más página sin otra consulta.
  const NO_RESTAURABLES = new Set(['remoto-invalido', 'rechazado-servidor', 'fusionado-cliente']);
  const crudos = await coleccion
    .filter((d) => !NO_RESTAURABLES.has(d.motivo))
    .limit(limite + 1)
    .toArray();
  const hayMas = crudos.length > limite;
  const items = hayMas ? crudos.slice(0, limite) : crudos;
  const [invalidos, rechazadosServidor, fusionados] = await Promise.all([
    db.descartes.filter((d) => d.motivo === 'remoto-invalido').count(),
    db.descartes.filter((d) => d.motivo === 'rechazado-servidor').count(),
    db.descartes.filter((d) => d.motivo === 'fusionado-cliente').count(),
  ]);
  return {
    items,
    hayMas,
    ultimoId: items.length ? (items[items.length - 1].id as number) : null,
    invalidos,
    rechazadosServidor,
    fusionados,
  };
}

/** Retención de descartes (auditoría #8): sin purga crecían sin límite. */
export const DESCARTES_MAX_EDAD_DIAS = 90;
export const DESCARTES_MAX_CANTIDAD = 500;

/**
 * Purga descartes viejos (>90 días) y, si aún quedan más de 500, los más
 * antiguos hasta el tope. Los recientes se conservan siempre. Devuelve
 * cuántos se borraron. Best-effort para el llamador: no debe tumbar sync.
 */
export async function purgarDescartes(
  base: Dexie = db,
  opciones: { ahora?: number; maxEdadDias?: number; maxCantidad?: number } = {}
): Promise<number> {
  const ahora = opciones.ahora ?? Date.now();
  const corte = ahora - (opciones.maxEdadDias ?? DESCARTES_MAX_EDAD_DIAS) * 24 * 60 * 60 * 1000;
  const tabla = base.table<Descarte, number>('descartes');
  let borrados = await tabla.where('ts').below(corte).delete();
  const total = await tabla.count();
  const max = opciones.maxCantidad ?? DESCARTES_MAX_CANTIDAD;
  if (total > max) {
    const sobran = await tabla
      .orderBy('ts')
      .limit(total - max)
      .primaryKeys();
    await tabla.bulkDelete(sobran);
    borrados += sobran.length;
  }
  return borrados;
}
