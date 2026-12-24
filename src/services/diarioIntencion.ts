/**
 * Diario de intención ante apagón + idempotencia fuerte generalizada
 * (tanda 4 de robustez, 2026-12-23).
 *
 * El cobro ya tenía el patrón (P0-2+3): el id de la venta se decide
 * ANTES de tocar la BD y se persiste en localStorage con la huella
 * del carrito; un reintento con la misma huella reutiliza el id y
 * comprueba si ya quedó guardada, así nunca se cobra dos veces.
 * Compra, abono, gasto, arqueo, retiro, añadir inversión y
 * capitalizar ganancias solo tenían anti-doble-toque en memoria: un apagón tras confirmar (o un timeout sin confirmar)
 * dejaba al usuario sin saber si se guardó, y reintentar duplicaba
 * dinero o stock. Este servicio generaliza el patrón del cobro:
 *
 * 1. Antes de la transacción se persiste la INTENCIÓN: tipo, id ya
 *    decidido, huella del contenido y un resumen legible. Si ya hay
 *    una intención con la misma huella (reintento), se reutiliza su
 *    id; si la huella difiere, es otra operación y nace un id nuevo.
 * 2. Los ids espejo se DERIVAN del id principal (lote de la compra,
 *    movCaja del gasto/abono/arqueo, fiado y abono inicial de la
 *    venta): re-ejecutar la misma operación escribe las mismas
 *    filas, nunca espejos gemelos. Mismo criterio que el aporte de
 *    bolsillo del gasto (`k-gasto-<id>`), que ya era determinista.
 * 3. Antes de ejecutar se comprueba si la operación ya quedó
 *    guardada (por su id): si sí, se limpia la intención y se
 *    devuelve lo guardado como éxito, sin duplicar.
 * 4. La intención se limpia SOLO tras confirmar la transacción y
 *    los pasos posteriores que pueden fallar (recargas): si algo
 *    falla después del commit, la intención sigue ahí y el
 *    reintento cae en el punto 3 en vez de duplicar.
 * 5. Al arrancar, `reconciliarIntenciones` resuelve lo que un
 *    apagón dejó a medias: si la operación quedó guardada, se
 *    completa la limpieza (y el carrito de esa venta se retira);
 *    si no quedó, se descarta la intención SIN registrarla a
 *    ciegas — el contexto pudo cambiar (saldo, caja, stock, otro
 *    teléfono ya lo registró) y completar sin el usuario delante
 *    es justo como nacen los duplicados — y se avisa para que la
 *    vuelva a hacer si aún la quiere. Ni duplicar ni perder en
 *    silencio.
 *
 * Compatibilidad OTA: la intención vive solo en localStorage de
 * este teléfono (no viaja por sync ni entra en respaldos) y los
 * ids derivados son cadenas como las de siempre: un teléfono en la
 * versión anterior lee y suma estas filas igual. Sin migración.
 * La venta conserva su clave histórica `ventaEnCursoPro` (con los
 * campos nuevos opcionales `ts`/`resumen`, que el código viejo
 * ignora) para que una intención escrita antes de actualizar se
 * siga reconociendo después.
 */
import { db } from '../db';
import { genId } from '../utils/id';
import { n, m, nDinero } from '../utils/numero';
import { Log } from './logger';
import { claveLocal, esClavePrefijoDeTienda, tiendaCargada } from './registroTiendas';

export type TipoIntencion =
  | 'venta'
  | 'abono'
  | 'abonoTotal'
  | 'compra'
  | 'gasto'
  | 'arqueo'
  | 'retiro'
  | 'aporte'
  | 'capitalizar'
  | 'pagoProveedor'
  | 'pagoRecurrente'
  | 'ajuste';

export interface Intencion {
  tipo: TipoIntencion;
  /** Id ya decidido de la fila principal (venta, abono, compra…). */
  id: string;
  /** Huella del contenido: misma huella = misma operación. */
  huella: string;
  /** Cuándo se persistió (ms). Las intenciones viejas pueden no traerlo. */
  ts: number;
  /** Frase legible para el aviso de reconciliación («el abono de $50 a María»). */
  resumen: string;
  /** Datos para comprobar si quedó guardada (p. ej. el fiado del abono). */
  extra?: Record<string, string>;
}

/** Prefijo de las claves del diario en localStorage. */
export const PREFIJO_INTENCION = 'intencionPro:';

/**
 * Tienda de esta carga (multi-tienda): el diario es de la tienda
 * abierta, como su base. Fuera de la principal cada clave del diario
 * lleva `:<tiendaId>` al final; en la principal, las históricas.
 */
const ID_TIENDA_DIARIO = tiendaCargada().id;

/** Clave de la venta en curso (P0-2+3): histórica en la principal, con sufijo en las demás. */
export const CLAVE_VENTA_EN_CURSO = claveLocal('ventaEnCursoPro', ID_TIENDA_DIARIO);

/**
 * Clave del diario para una operación. El abono lleva el fiado como
 * sufijo: dos fiados distintos pueden tener intención a la vez sin
 * pisarse. El resto tiene un solo formulario, un solo hueco.
 */
export function claveIntencion(tipo: TipoIntencion, sufijo?: string): string {
  if (tipo === 'venta') return CLAVE_VENTA_EN_CURSO;
  return claveLocal(PREFIJO_INTENCION + tipo + (sufijo ? ':' + sufijo : ''), ID_TIENDA_DIARIO);
}

/** ¿Es una clave del diario de ESTA tienda? (venta histórica o prefijo propio). */
function esClaveDelDiario(clave: string): boolean {
  return clave === CLAVE_VENTA_EN_CURSO || esClavePrefijoDeTienda(clave, [PREFIJO_INTENCION], ID_TIENDA_DIARIO);
}

/** Huella estable de una operación a partir de sus partes ya normalizadas. */
export function huellaDe(partes: unknown[]): string {
  return JSON.stringify(partes);
}

/** Huella del contenido del carrito: dos cobros con la misma huella son la misma venta. */
export function huellaCarrito(
  items: {
    productoId: string;
    cant: number | string;
    precio: number | string;
    descuento?: number | string;
    unidad?: string;
  }[]
): string {
  // P12: el descuento forma parte de la huella — el mismo carrito con
  // otro descuento es otra venta (otro total) y no debe reutilizar el id
  // de la anterior. Precio/descuento parsean como dinero («10,000»
  // = 10000), igual que el cobro: la huella no debe diferir por formato.
  return JSON.stringify(
    items.map((it) => [it.productoId, n(it.cant), nDinero(it.precio), nDinero(it.descuento ?? 0), it.unidad || ''])
  );
}

// ===== Ids espejo derivados =====
// Re-ejecutar la misma operación (reintento tras apagón) escribe las
// mismas filas espejo en vez de crear gemelas. Son cadenas opacas
// para el resto de la app y para un teléfono en versión anterior.

/** Lote que nace con una compra. */
export const idLoteDeCompra = (compraId: string): string => 'lote-' + compraId;
/** movCaja espejo de un gasto. */
export const idMovDeGasto = (gastoId: string): string => 'mc-gasto-' + gastoId;
/** movCaja espejo de un abono de fiado. */
export const idMovDeAbono = (abonoId: string): string => 'mc-' + abonoId;
/** movCaja de ajuste de un arqueo. */
export const idMovDeArqueo = (arqueoId: string): string => 'mc-arq-' + arqueoId;
/** Fiado que nace con una venta fiada. */
export const idFiadoDeVenta = (ventaId: string): string => 'f-' + ventaId;
/** Abono inicial del fiado parcial («fiar lo que falta»). */
export const idAbonoInicialDeVenta = (ventaId: string): string => 'ab-inicial-' + ventaId;
/** Mitad retiro del par de «Capitalizar ganancias» (id = traspasoId). */
export const idRetiroDeCapitalizacion = (traspasoId: string): string => 'r-trasp-' + traspasoId;
/** Mitad inversión del par de «Capitalizar ganancias» (id = traspasoId). */
export const idAporteDeCapitalizacion = (traspasoId: string): string => 'k-trasp-' + traspasoId;
/** movCaja espejo del abono inicial del fiado parcial. */
export const idMovInicialDeVenta = (ventaId: string): string => 'mc-inicial-' + ventaId;

function almacenamiento(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Lee la intención de una clave; null si no hay o está corrupta. */
export function leerIntencion(clave: string): Intencion | null {
  const ls = almacenamiento();
  if (!ls) return null;
  try {
    const raw = ls.getItem(clave);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Intencion>;
    if (!v || typeof v.id !== 'string' || typeof v.huella !== 'string') return null;
    return {
      tipo: (v.tipo as TipoIntencion) || (clave === CLAVE_VENTA_EN_CURSO ? 'venta' : 'compra'),
      id: v.id,
      huella: v.huella,
      ts: typeof v.ts === 'number' && isFinite(v.ts) ? v.ts : 0,
      resumen: typeof v.resumen === 'string' && v.resumen ? v.resumen : 'la operación en curso',
      ...(v.extra && typeof v.extra === 'object' ? { extra: v.extra as Record<string, string> } : {}),
    };
  } catch {
    return null;
  }
}

/** Persiste la intención. Devuelve false si localStorage falló (se sigue sin diario). */
export function guardarIntencion(clave: string, intencion: Intencion): boolean {
  const ls = almacenamiento();
  if (!ls) return false;
  try {
    ls.setItem(clave, JSON.stringify(intencion));
    return true;
  } catch (e) {
    // Sin diario se pierde la idempotencia ante reintento: que quede
    // rastro, aunque la operación sigue (mismo criterio que el cobro).
    console.warn('diario de intención: no se pudo guardar', clave, e);
    return false;
  }
}

/**
 * Limpia la intención de una clave. Con `id`, solo si sigue siendo
 * esa intención: una operación nueva pudo ocupar el hueco mientras
 * la anterior terminaba, y borrar la suya le quitaría la red.
 */
export function limpiarIntencion(clave: string, id?: string): void {
  const ls = almacenamiento();
  if (!ls) return;
  try {
    if (id && leerIntencion(clave)?.id !== id) return;
    ls.removeItem(clave);
  } catch {
    // Best-effort: una intención que sobrevive la resuelve el arranque.
  }
}

/**
 * Prepara la intención de una operación ANTES de tocar la BD: si ya
 * hay una con la misma huella (reintento tras apagón/timeout) se
 * reutiliza su id; si no, nace un id nuevo y se persiste. El
 * llamador comprueba después si ese id ya quedó guardado.
 */
export function prepararIntencion(datos: {
  clave: string;
  tipo: TipoIntencion;
  huella: string;
  resumen: string;
  prefijoId: string;
  extra?: Record<string, string>;
}): { id: string; reutilizada: boolean } {
  const previa = leerIntencion(datos.clave);
  if (previa && previa.huella === datos.huella) {
    return { id: previa.id, reutilizada: true };
  }
  const intencion: Intencion = {
    tipo: datos.tipo,
    id: genId(datos.prefijoId),
    huella: datos.huella,
    ts: Date.now(),
    resumen: datos.resumen,
    ...(datos.extra ? { extra: datos.extra } : {}),
  };
  guardarIntencion(datos.clave, intencion);
  return { id: intencion.id, reutilizada: false };
}

/** Todas las intenciones vivas de ESTA tienda (diario + venta en curso). Las de otra tienda se quedan para cuando se abra esa tienda: reconciliarlas contra esta base las descartaría o las completaría mal. */
export function listarIntenciones(): { clave: string; intencion: Intencion }[] {
  const ls = almacenamiento();
  if (!ls) return [];
  const out: { clave: string; intencion: Intencion }[] = [];
  try {
    for (let i = 0; i < ls.length; i++) {
      const clave = ls.key(i);
      if (!clave) continue;
      if (!esClaveDelDiario(clave)) continue;
      const intencion = leerIntencion(clave);
      if (intencion) out.push({ clave, intencion });
    }
  } catch {
    // Sin lectura del diario no hay nada que reconciliar.
  }
  return out;
}

/** Borra el diario de ESTA tienda (borrado total / restaurar respaldo). El de las demás tiendas no se toca. */
export function purgarIntenciones(): void {
  const ls = almacenamiento();
  if (!ls) return;
  try {
    const claves: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const clave = ls.key(i);
      if (clave && esClaveDelDiario(clave)) claves.push(clave);
    }
    for (const clave of claves) ls.removeItem(clave);
  } catch {
    // Best-effort, como el resto de la purga local.
  }
}

/** ¿Quedó guardada la operación de esta intención? Lanza si no se puede comprobar. */
async function quedoGuardada(intencion: Intencion): Promise<boolean> {
  switch (intencion.tipo) {
    case 'venta':
      return (await db.ventas.get(intencion.id)) != null;
    case 'compra':
      return (await db.compras.get(intencion.id)) != null;
    case 'gasto':
      return (await db.gastos.get(intencion.id)) != null;
    case 'arqueo':
      return (await db.arqueos.get(intencion.id)) != null;
    case 'retiro':
      return (await db.retiros.get(intencion.id)) != null;
    case 'aporte':
      return (await db.capital.get(intencion.id)) != null;
    case 'capitalizar': {
      // El id de la intención es el traspasoId del par: quedó guardada
      // si existe alguna de sus dos mitades derivadas. La transacción
      // local escribe ambas o ninguna; una sola mitad solo llega por
      // sincronización y la resuelve la reparación de registro
      // incompleto en Caja, no un re-registro a ciegas.
      const [retiro, aporte] = await Promise.all([
        db.retiros.get(idRetiroDeCapitalizacion(intencion.id)),
        db.capital.get(idAporteDeCapitalizacion(intencion.id)),
      ]);
      return retiro != null || aporte != null;
    }
    case 'abono': {
      const fiadoId = intencion.extra?.fiadoId;
      if (!fiadoId) return false;
      const fiado = await db.fiados.get(fiadoId);
      return !!fiado && (fiado.abonos || []).some((a) => a.id === intencion.id);
    }
    case 'abonoTotal': {
      // El id de la intención es el grupo: cada parte lleva ese
      // `grupoAbonoId` en su fiado. La transacción escribe todas las
      // partes o ninguna, así que basta encontrar una.
      let fiadoIds: unknown = [];
      try {
        fiadoIds = JSON.parse(intencion.extra?.fiadoIds || '[]');
      } catch {
        return false;
      }
      if (!Array.isArray(fiadoIds)) return false;
      for (const fiadoId of fiadoIds) {
        if (typeof fiadoId !== 'string') continue;
        const fiado = await db.fiados.get(fiadoId);
        if (fiado && (fiado.abonos || []).some((a) => a.grupoAbonoId === intencion.id)) return true;
      }
      return false;
    }
    case 'pagoProveedor': {
      const pasivoId = intencion.extra?.pasivoId;
      if (!pasivoId) return false;
      const pasivo = await db.pasivos.get(pasivoId);
      return !!pasivo && (pasivo.pagos || []).some((p) => p.id === intencion.id);
    }
    case 'pagoRecurrente':
      // El id de la intención es el gasto del ciclo pagado.
      return (await db.gastos.get(intencion.id)) != null;
    case 'ajuste':
      return (await db.ajustes.get(intencion.id)) != null;
  }
}

/**
 * Si la venta de la intención quedó guardada, el carrito persistido
 * con esa misma huella es el de esa venta: se retira para que el
 * arranque no lo restaure y se cobre otra vez. Un carrito distinto
 * (otra venta a medias) no se toca.
 */
function retirarCarritoDeVentaGuardada(huella: string): void {
  const ls = almacenamiento();
  if (!ls) return;
  try {
    const raw = ls.getItem(claveLocal('carritoPro', ID_TIENDA_DIARIO));
    if (!raw) return;
    const items = JSON.parse(raw) as unknown;
    if (Array.isArray(items) && huellaCarrito(items as Parameters<typeof huellaCarrito>[0]) === huella) {
      ls.removeItem(claveLocal('carritoPro', ID_TIENDA_DIARIO));
    }
  } catch {
    // Carrito ilegible: lo resuelve la restauración del arranque.
  }
}

export interface ResultadoReconciliacion {
  /** Quedaron guardadas: solo faltaba la limpieza. */
  completadas: Intencion[];
  /** No quedaron guardadas: se descartaron sin registrar, hay que avisar. */
  descartadas: Intencion[];
  /** Recientes o no comprobables: se dejan para el reintento o el próximo arranque. */
  vivas: Intencion[];
}

/**
 * Reconciliación al arrancar del diario de intención. Solo resuelve
 * intenciones con cierta antigüedad: una recién escrita puede ser
 * de otra pestaña que está confirmando ahora mismo, y descartarla
 * (con su aviso falso de «no se registró») sería peor que esperar
 * al reintento, que ya sabe reutilizar el id. Las intenciones
 * viejas sin `ts` (venta de antes de esta tanda) se resuelven ya:
 * un apagón + reinicio tarda más que el umbral en la práctica.
 */
export async function reconciliarIntenciones(
  opciones: { ahora?: number; antiguedadMinMs?: number } = {}
): Promise<ResultadoReconciliacion> {
  const ahora = opciones.ahora ?? Date.now();
  const antiguedadMinMs = opciones.antiguedadMinMs ?? 15000;
  const resultado: ResultadoReconciliacion = { completadas: [], descartadas: [], vivas: [] };
  for (const { clave, intencion } of listarIntenciones()) {
    if (intencion.ts > 0 && ahora - intencion.ts < antiguedadMinMs) {
      resultado.vivas.push(intencion);
      continue;
    }
    let guardada: boolean;
    try {
      guardada = await quedoGuardada(intencion);
    } catch (e) {
      // Sin comprobación no hay veredicto: la intención se queda y
      // el próximo arranque (o el reintento) la resuelve.
      Log.warn('diario de intención: no se pudo comprobar ' + intencion.tipo, e);
      resultado.vivas.push(intencion);
      continue;
    }
    limpiarIntencion(clave, intencion.id);
    if (guardada) {
      if (intencion.tipo === 'venta') retirarCarritoDeVentaGuardada(intencion.huella);
      resultado.completadas.push(intencion);
    } else {
      resultado.descartadas.push(intencion);
    }
  }
  return resultado;
}

/**
 * Invariante barato tras escribir: el espejo existe y lleva el
 * monto esperado. Solo avisa en el log, nunca lanza ni bloquea la
 * operación que ya se guardó (la venta/abono/gasto manda; si el
 * espejo faltara, la regeneración del libro y el reconciliador de
 * arranque son la red, y este rastro dice dónde mirar).
 */
export async function verificarEspejo(tabla: string, id: string, montoEsperado?: number): Promise<void> {
  try {
    const fila = (await db.table(tabla).get(id)) as { monto?: unknown } | undefined;
    if (!fila) {
      Log.warn('invariante: falta el espejo ' + tabla + '/' + id + ' tras guardar');
      return;
    }
    if (montoEsperado !== undefined && m(n(fila.monto)) !== m(montoEsperado)) {
      Log.warn(
        'invariante: el espejo ' + tabla + '/' + id + ' lleva ' + String(fila.monto) + ' y se esperaba ' + montoEsperado
      );
    }
  } catch (e) {
    Log.warn('invariante: no se pudo verificar el espejo ' + tabla + '/' + id, e);
  }
}
