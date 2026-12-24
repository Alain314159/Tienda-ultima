/**
 * Motor de sincronización (puro): exportar cambios locales y aplicar los
 * remotos. No sabe nada del transporte: lo usan igual la nube y el WiFi directo.
 *
 * Regla de conflicto: gana la fila con mayor (ts, dispositivo). `ts` es la marca
 * lógica del dispositivo que hizo el cambio; 0 significa «edad desconocida»
 * (existía antes de que hubiera seguimiento) y pierde contra cualquier cambio
 * real. Un borrado solo se aplica si es más nuevo que el último cambio local de
 * esa fila, y la versión local que pierde se guarda en `descartes` para que
 * nada se pierda sin rastro.
 *
 * Excepciones semánticas (fusionSemantica.ts): un fiado une los abonos
 * de las dos versiones (cobrar en los dos teléfonos no pierde ninguno)
 * y el contador `cantidadVendida` de un lote solo sube tras aplicar,
 * hasta cubrir el consumo registrado; el resto sigue LWW por fila.
 *
 * Lo que se aplica desde aquí se anota con `propagar: 0` (nació en otro
 * dispositivo) y viaja igual: así el cambio de un tercer dispositivo sigue su
 * camino. En el que ya lo tenía no modifica nada (misma marca y contenido), así
 * que devolverlo no produce rebotes.
 */
import type Dexie from 'dexie';
import { ES_SYNC, TABLAS_SINCRONIZABLES, viajaAhora } from './tipos';
import { claveNombreCliente, claveNombreExactaCliente, normalizarNombreCliente } from '../utils/clienteNombre';
import type { Cambio, Descarte, FilaRemota } from './tipos';
import type { Seguimiento } from './seguimiento';
import { parsearFilaRemota, TS_FUTURO_NUEVO_MS, TS_FUTURO_RECONCILIADO_MS } from './validacionRemota';
// C-M3 (lote r16): la validación vive en validacionRemota.ts; se
// re-exporta para que los consumidores (tests, empleados) no cambien.
export {
  validarFilaRemota,
  parsearFilaRemota,
  TS_FUTURO_NUEVO_MS,
  TS_FUTURO_RECONCILIADO_MS,
} from './validacionRemota';
import { resolverConflictosStock } from '../services/conflictos';
import { avisoCambiosHuerfanos, reconciliarVentasCambioHuerfanas } from '../services/cambiosHuerfanos';
import { purgarDescartes } from './descartes';
import { fusionarFiado, fusionarPasivo, consumoRegistradoLotes, contadorLoteTrasSync } from './fusionSemantica';
export { fusionarFiado, fusionarPasivo } from './fusionSemantica';

export interface ContextoSync {
  db: Dexie;
  seg: Seguimiento;
}

export interface ResultadoAplicar {
  /** Filas insertadas, modificadas o borradas en este dispositivo. */
  aplicados: number;
  /** Filas que no cambiaron nada aquí (ya estaban igual, eran más viejas o no viajan). */
  ignorados: number;
  /** Versiones locales reemplazadas o borradas, guardadas en `descartes`. */
  descartes: number;
  /** Filas remotas rechazadas por contenido inválido (motivo 'remoto-invalido'). */
  invalidos: number;
  /**
   * Avisos para el usuario (W-E2, W-E3): descartes por remoto inválido y
   * ventas aplicadas cuyos lotes no cubren el consumo. Los transportes
   * los muestran con un toast y en su resumen; sin ellos el problema era
   * silencioso.
   */
  avisos: string[];
  /** Tablas tocadas: las que hay que recargar en los stores. */
  tablas: string[];
  /**
   * Filas tocadas (tabla + id): con ellas la recarga tras sync
   * regenera el libro diario solo por refs y no entero (oleada
   * batería/sync). Incluye las que nacen en reconciliaciones
   * internas (conversiones, fusión de clientes, contador de lote,
   * ventas de cambio huérfanas), no solo las que llegaron.
   */
  refs: { tabla: string; id: string }[];
}

const clave = (tabla: string, id: string): string => tabla + '\u0000' + id;

/**
 * Clave en `syncMeta`: hay filas de equipo (empleados/dispositivos/
 * miembros/avisos) que no viajaron por estar las cuentas desactivadas
 * (ADR-0015, oleada 1 punto 6). Los cursores avanzan sobre ellas (si
 * no, cada vuelta las reintentaría y la compactación se atascaría),
 * pero al reactivar las cuentas la nube debe re-subir el estado
 * completo una vez para que esas filas lleguen: `nube.ts` consume
 * este marcador. En WiFi el paso es manual (ver ADR-0015: borrar los
 * cursores de emparejamiento al reactivar).
 */
export const CLAVE_EQUIPO_RESUBIDA = 'equipo_resubida_pendiente';

async function marcarEquipoPendiente(db: Dexie): Promise<void> {
  try {
    await db.table('syncMeta').put({ clave: CLAVE_EQUIPO_RESUBIDA, value: 1 });
  } catch {
    // Sin syncMeta (BD de tests mínima): el marcador es best-effort.
  }
}

/** ¿Debe imponerse la fila remota sobre la local? Empate: gana el dispositivo mayor. */
export function ganaRemoto(tsRemoto: number, dispRemoto: string, tsLocal: number, dispLocal: string): boolean {
  if (tsRemoto !== tsLocal) return tsRemoto > tsLocal;
  return dispRemoto > dispLocal;
}

function canonico(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canonico).join(',') + ']';
  const o = v as Record<string, unknown>;
  const claves = Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined);
  return '{' + claves.map((k) => JSON.stringify(k) + ':' + canonico(o[k])).join(',') + '}';
}

/** Comparación de contenido independiente del orden de claves. */
export function mismoContenido(a: unknown, b: unknown): boolean {
  return canonico(a) === canonico(b);
}

function conDatos(f: FilaRemota): Record<string, unknown> {
  return { ...(f.datos as Record<string, unknown>), id: f.id };
}

function anotada(f: FilaRemota, tipo: Cambio['tipo'], origen: string): Cambio {
  return { tabla: f.tabla, registroId: f.id, tipo, ts: f.ts, dispositivo: f.dispositivo, propagar: 0, origen };
}

function esValida(f: FilaRemota): boolean {
  if (!f || typeof f !== 'object') return false;
  if (!ES_SYNC.has(f.tabla) || typeof f.id !== 'string' || !f.id) return false;
  if (f.borrado) return true;
  return typeof f.ts === 'number' && !!f.datos && typeof f.datos === 'object';
}

/**
 * Datos de un descarte por fila inválida, acotados: una fila gigante
 * no se copia entera a `descartes` (quedaría duplicada para siempre);
 * se guarda motivo + extracto truncado.
 */
function datosDescarteInvalido(motivo: string, cruda: unknown): Record<string, unknown> {
  let texto: string;
  try {
    texto = JSON.stringify(cruda) ?? 'null';
  } catch {
    texto = String(cruda);
  }
  if (texto.length <= 8000) return { motivo, fila: cruda };
  return { motivo, extracto: texto.slice(0, 8000), truncado: true };
}

// ============================================================
// Validación de contenido remoto (1.8)
// ============================================================
// Antes solo se comprobaban tabla, id, ts numérico y datos objeto: montos
// negativos, fechas imposibles o una lápida con ts futuro se aplicaban sin
// más. Ahora cada fila pasa por su especificación de tabla (montos finitos
// y >= 0 donde aplica, fechas en rango 2000–2100, ids válidos) y lo que no
// la cumple se descarta a `descartes` con motivo 'remoto-invalido' en vez
// de aplicarse. La validación es deliberadamente laxa en lo que no es
// peligroso (no exige los schemas de formulario: una fila vieja sin un
// campo opcional sigue siendo válida).

/**
 * Estado completo: todas las filas vivas con su marca (0 si no hay seguimiento
 * de ellas) y todas las lápidas. Es lo que se envía la primera vez que se une
 * a un dispositivo o a una cuenta.
 *
 * Se construye sobre el paginador (P2-B): mismo contenido y mismo orden, sin
 * cargar todo el negocio en memoria a la vez. Los transportes usan el
 * paginador directamente; esta función queda para tests y llamadas puntuales.
 */
export async function obtenerEstadoCompleto(ctx: ContextoSync): Promise<FilaRemota[]> {
  const filas: FilaRemota[] = [];
  for await (const pagina of iterarEstadoCompleto(ctx)) {
    filas.push(...pagina);
  }
  return filas;
}

/**
 * Punto de reanudación del estado completo paginado (P2-B). Es
 * serializable (JSON): la nube lo guarda en `syncMeta` tras cada página
 * confirmada y retoma ahí si la vuelta se interrumpe.
 */
export interface CursorEstadoCompleto {
  /**
   * Versión del formato del cursor. La v2 (2026-12-22) nació al salir
   * `pasivos`/`auditorias` de TABLAS_SINCRONIZABLES y la v3 (oleada
   * calma 2026-12-24) al reentrar `pasivos`: `tabla` es un índice en
   * esa lista y mover entradas desplaza los índices siguientes, así
   * que un cursor guardado por otra versión apuntaría a otra tabla y
   * se saltaría filas en silencio. Sin `v: 3` el cursor se descarta
   * y el estado completo empieza de cero (reenviar es idempotente).
   */
  v: 3;
  /** Índice en TABLAS_SINCRONIZABLES de la tabla en curso. */
  tabla: number;
  /** Último id enviado de esa tabla (exclusivo); null al empezar la tabla. */
  ultimoId: string | null;
  /** true cuando ya se enviaron todas las tablas y quedan las lápidas. */
  lapidas: boolean;
  /** Último id de `cambios` revisado en la fase de lápidas (exclusivo). */
  ultimoCambioId: number;
}

export interface PaginaEstadoCompleto {
  filas: FilaRemota[];
  /** null cuando no queda nada: la página actual es la última. */
  siguiente: CursorEstadoCompleto | null;
}

/** ¿Es un cursor de estado completo con forma válida? Si no, empezar de cero antes que saltarse filas en silencio. */
function cursorValido(c: CursorEstadoCompleto): boolean {
  return (
    c.v === 3 &&
    Number.isInteger(c.tabla) &&
    c.tabla >= 0 &&
    c.tabla <= TABLAS_SINCRONIZABLES.length &&
    (c.ultimoId === null || typeof c.ultimoId === 'string') &&
    typeof c.lapidas === 'boolean' &&
    typeof c.ultimoCambioId === 'number' &&
    c.ultimoCambioId >= 0
  );
}

/**
 * Una página del estado completo, en el mismo orden que
 * obtenerEstadoCompleto: tablas en el orden de TABLAS_SINCRONIZABLES,
 * filas por id ascendente dentro de cada tabla y lápidas al final (en
 * orden de `cambios.id`). Nunca carga más de `tamLote` filas: el
 * transporte envía por páginas sin tener todo el negocio en memoria.
 *
 * La reanudación es segura aunque el negocio cambie entre páginas: una
 * fila nueva (o modificada) que la paginación no alcance tiene su entrada
 * en `cambios` posterior al `hasta` del envío completo, así que la vuelta
 * incremental siguiente la recoge; una fila ya enviada que cambie después
 * de su página viaja también por esa vía.
 */
export async function obtenerPaginaEstadoCompleto(
  ctx: ContextoSync,
  cursor: CursorEstadoCompleto | null,
  tamLote = 500
): Promise<PaginaEstadoCompleto> {
  const { db, seg } = ctx;
  const lote = Math.max(1, Math.floor(tamLote) || 500);
  let cur: CursorEstadoCompleto =
    cursor && cursorValido(cursor)
      ? { ...cursor }
      : { v: 3, tabla: 0, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
  const filas: FilaRemota[] = [];

  while (filas.length < lote) {
    if (!cur.lapidas) {
      const tabla = TABLAS_SINCRONIZABLES[cur.tabla];
      if (!tabla) {
        // Cursor al final de las tablas (cursorValido admite
        // tabla === length): toca la fase de lápidas, no leer una
        // tabla inexistente.
        cur = { v: 3, tabla: cur.tabla, ultimoId: null, lapidas: true, ultimoCambioId: 0 };
        continue;
      }
      // Oleada 1 punto 6: con las cuentas desactivadas las tablas de
      // equipo no salen ni en el estado completo (claveHash incluidos).
      if (!viajaAhora(tabla)) {
        if ((await db.table(tabla).count()) > 0) await marcarEquipoPendiente(db);
        cur =
          cur.tabla + 1 >= TABLAS_SINCRONIZABLES.length
            ? { v: 3, tabla: cur.tabla, ultimoId: null, lapidas: true, ultimoCambioId: 0 }
            : { v: 3, tabla: cur.tabla + 1, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
        continue;
      }
      const restantes = lote - filas.length;
      const leidas = await db
        .table(tabla)
        .where(':id')
        .above(cur.ultimoId ?? '')
        .limit(restantes)
        .toArray();
      if (leidas.length > 0) {
        const ids = leidas.map((f) => String(f.id));
        const marcas = await seg.ultimas(tabla, ids);
        for (const f of leidas) {
          const e = marcas.get(String(f.id));
          const seguida = e !== undefined && e.tipo === 'put';
          filas.push({
            tabla,
            id: String(f.id),
            datos: f,
            borrado: false,
            ts: seguida ? e.ts : 0,
            dispositivo: seguida ? e.dispositivo : '',
          });
        }
        cur = { ...cur, ultimoId: String(leidas[leidas.length - 1].id) };
      }
      if (leidas.length < restantes) {
        // Tabla agotada: a la siguiente (o a las lápidas).
        cur =
          cur.tabla + 1 >= TABLAS_SINCRONIZABLES.length
            ? { v: 3, tabla: cur.tabla, ultimoId: null, lapidas: true, ultimoCambioId: 0 }
            : { v: 3, tabla: cur.tabla + 1, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
      }
      continue;
    }

    // Fase de lápidas: entradas de borrado de `cambios` en orden de id.
    // Una entrada solo es lápida si sigue siendo la última de su fila y la
    // fila ya no está viva (igual que obtenerEstadoCompleto).
    const entradas = await db
      .table<Cambio, number>('cambios')
      .where(':id')
      .above(cur.ultimoCambioId)
      .limit(100)
      .toArray();
    if (entradas.length === 0) return { filas, siguiente: null };
    let ultimoProcesado = cur.ultimoCambioId;
    for (const e of entradas) {
      if (filas.length >= lote) {
        // Página llena a mitad del lote de cambios: la próxima retoma
        // desde la entrada anterior (esta aún no se procesó).
        return { filas, siguiente: { ...cur, ultimoCambioId: ultimoProcesado } };
      }
      ultimoProcesado = e.id ?? ultimoProcesado;
      if (e.tipo !== 'delete') continue;
      if (!viajaAhora(e.tabla)) continue;
      const ult = await seg.ultima(e.tabla, e.registroId);
      if (!ult || ult.id !== e.id || ult.tipo !== 'delete') continue;
      const viva = await db.table(e.tabla).get(e.registroId);
      if (viva !== undefined) continue;
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: null,
        borrado: true,
        ts: e.ts,
        dispositivo: e.dispositivo,
      });
    }
    if (entradas.length < 100) return { filas, siguiente: null };
    cur = { ...cur, ultimoCambioId: ultimoProcesado };
  }
  return { filas, siguiente: cur };
}

/** El estado completo por páginas, en orden. */
export async function* iterarEstadoCompleto(
  ctx: ContextoSync,
  tamLote = 500
): AsyncGenerator<FilaRemota[], void, unknown> {
  let cursor: CursorEstadoCompleto | null = null;
  for (;;) {
    const pagina = await obtenerPaginaEstadoCompleto(ctx, cursor, tamLote);
    if (pagina.filas.length > 0) yield pagina.filas;
    cursor = pagina.siguiente;
    if (!cursor) break;
  }
}

/**
 * Número total de filas del estado completo (vivas + lápidas): para la
 * cabecera `cab` del WiFi sin cargar las filas. Las filas de `cambios`
 * son solo metadatos (sin el contenido de la fila), así que el conteo no
 * tiene el problema de memoria que se evita al paginar.
 */
export async function contarEstadoCompleto(ctx: ContextoSync): Promise<number> {
  const { db } = ctx;
  let total = 0;
  for (const tabla of TABLAS_SINCRONIZABLES) if (viajaAhora(tabla)) total += await db.table(tabla).count();
  const entradas = await db.table<Cambio, number>('cambios').toArray();
  const ultimaPorFila = new Map<string, Cambio>();
  for (const e of entradas) {
    const k = clave(e.tabla, e.registroId);
    const ant = ultimaPorFila.get(k);
    if (!ant || (e.id ?? 0) > (ant.id ?? 0)) ultimaPorFila.set(k, e);
  }
  const porTabla = new Map<string, string[]>();
  for (const e of ultimaPorFila.values()) {
    if (e.tipo !== 'delete' || !viajaAhora(e.tabla)) continue;
    const ids = porTabla.get(e.tabla);
    if (ids) ids.push(e.registroId);
    else porTabla.set(e.tabla, [e.registroId]);
  }
  for (const [tabla, ids] of porTabla) {
    const leidas = await db.table(tabla).bulkGet(ids);
    leidas.forEach((f) => {
      if (f === undefined) total++;
    });
  }
  return total;
}

/**
 * Cambios propios posteriores al cursor, con una entrada por fila (la última).
 * `hasta` es el nuevo cursor del emisor. Con `sinOrigen` se saltan los que
 * llegaron de ese transporte: no tiene sentido devolverlos al mismo sitio.
 */
export async function obtenerCambiosDesde(
  ctx: ContextoSync,
  desde: number,
  opciones: { sinOrigen?: string } = {}
): Promise<{ filas: FilaRemota[]; hasta: number }> {
  const { db, seg } = ctx;
  const entradas = await db.table<Cambio, number>('cambios').where('id').above(desde).toArray();

  const ultima = new Map<string, Cambio>();
  let hasta = desde;
  let equipoSaltado = false;
  for (const e of entradas) {
    // Oleada 1 punto 6: lo de equipo no viaja con las cuentas
    // apagadas, pero el cursor SÍ avanza sobre ello (si no, cada
    // vuelta lo reintentaría y compactar se atascaría); queda el
    // marcador para re-subir el estado completo al reactivar.
    if (!viajaAhora(e.tabla)) {
      equipoSaltado = true;
      if ((e.id ?? 0) > hasta) hasta = e.id ?? hasta;
      continue;
    }
    if (opciones.sinOrigen && e.origen === opciones.sinOrigen) continue;
    const k = clave(e.tabla, e.registroId);
    const anterior = ultima.get(k);
    if (!anterior || (e.id ?? 0) > (anterior.id ?? 0)) ultima.set(k, e);
    if ((e.id ?? 0) > hasta) hasta = e.id ?? hasta;
  }

  const filas: FilaRemota[] = [];
  // Precarga por tabla (3.6): antes cada fila costaba un get() + un
  // ultima() secuenciales; ahora son un bulkGet y una consulta por tabla.
  const porTabla = new Map<string, Cambio[]>();
  for (const e of ultima.values()) {
    if (e.tipo !== 'put') continue;
    const lista = porTabla.get(e.tabla);
    if (lista) lista.push(e);
    else porTabla.set(e.tabla, [e]);
  }
  const vivas = new Map<string, Record<string, unknown> | undefined>();
  const marcas = new Map<string, Cambio | undefined>();
  for (const [tabla, lista] of porTabla) {
    const ids = lista.map((e) => e.registroId);
    const leidas = await db.table(tabla).bulkGet(ids);
    lista.forEach((e, i) => vivas.set(clave(tabla, e.registroId), leidas[i] as Record<string, unknown> | undefined));
    const ult = await seg.ultimas(tabla, ids);
    for (const e of lista) marcas.set(clave(tabla, e.registroId), ult.get(e.registroId));
  }
  for (const e of ultima.values()) {
    if (e.tipo !== 'put') {
      // Borrado: viaja como lápida.
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: null,
        borrado: true,
        ts: e.ts,
        dispositivo: e.dispositivo,
      });
      continue;
    }
    const fila = vivas.get(clave(e.tabla, e.registroId));
    if (fila) {
      // La fila puede tener después una versión aplicada desde otro dispositivo:
      // la marca que la describe es la de esa versión, no la de la entrada propia.
      const real = marcas.get(clave(e.tabla, e.registroId));
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: fila,
        borrado: false,
        ts: real?.ts ?? e.ts,
        dispositivo: real?.dispositivo ?? e.dispositivo,
      });
    } else {
      // Fila que ya no existe: viaja como lápida.
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: null,
        borrado: true,
        ts: e.ts,
        dispositivo: e.dispositivo,
      });
    }
  }
  if (equipoSaltado) await marcarEquipoPendiente(db);
  return { filas, hasta };
}

/**
 * Reconciliación de conversiones «No era gasto» (revisión oleada 2,
 * P1-2). Los ids destino deterministas no bastaban: si un teléfono
 * convierte el gasto en compra y el otro en retiro (o en retiro con
 * otra división ganancia/capital), al sincronizar coexistían los dos
 * destinos y la caja salía dos veces (o el retiro sumaba de más).
 * Cada conversión sella sus filas con `origenGastoConversion`; aquí,
 * tras aplicar el lote, por cada gasto de origen con más de una
 * conversión viva sobrevive UNA: la de marca (ts, dispositivo) más
 * reciente entre sus filas, desempate por clave. Excepción: si la
 * compra ya tiene mercancía vendida, la compra sobrevive (deshacerla
 * inventaría stock negativo); el retiro perdedor se descarta.
 * La conversión perdedora se borra con lápida propagable (la otra
 * copia la borra al llegarle y una fila vieja que reaparezca pierde
 * contra la lápida) y queda rastro en `descartes` con motivo
 * 'conversion-gasto-duplicada'. Si pierde la compra, mueren también
 * su lote y el aporte de bolsillo vinculado (sin compra que lo
 * respalde sería capital fantasma). Filas viejas sin sello cuentan
 * como una conversión por tabla ('legacy-compra'/'legacy-retiro').
 * Corre dentro de la transacción de aplicarRemotas.
 */
async function reconciliarConversionesGasto(
  db: Dexie,
  seg: Seguimiento,
  cambios: Dexie.Table<Cambio, number>,
  descartes: Dexie.Table<Descarte, number>,
  res: ResultadoAplicar,
  tocadas: Set<string>,
  origen: string
): Promise<void> {
  type Fila = Record<string, unknown> & { id: string };
  const compras = ((await db.table('compras').toArray()) as Fila[]).filter(
    (c) => typeof c.origenGastoId === 'string' && c.origenGastoId && !c.anulada
  );
  const retiros = ((await db.table('retiros').toArray()) as Fila[]).filter(
    (r) => typeof r.origenGastoId === 'string' && r.origenGastoId && !r.anulado && Number(r.monto) > 0
  );
  if (compras.length === 0 && retiros.length === 0) return;
  interface Conversion {
    clave: string;
    filas: { tabla: string; fila: Fila }[];
    ts: number;
    dispositivo: string;
    compraVendida: boolean;
  }
  const porGasto = new Map<string, Map<string, Conversion>>();
  const anotar = async (tabla: string, fila: Fila): Promise<void> => {
    const gastoId = String(fila.origenGastoId);
    const claveConv =
      typeof fila.origenGastoConversion === 'string' && fila.origenGastoConversion
        ? fila.origenGastoConversion
        : 'legacy-' + tabla;
    let grupo = porGasto.get(gastoId);
    if (!grupo) porGasto.set(gastoId, (grupo = new Map()));
    let conv = grupo.get(claveConv);
    if (!conv)
      grupo.set(claveConv, (conv = { clave: claveConv, filas: [], ts: 0, dispositivo: '', compraVendida: false }));
    conv.filas.push({ tabla, fila });
    const ult = await seg.ultima(tabla, fila.id);
    const ts = ult?.tipo === 'put' ? ult.ts : 0;
    const disp = ult?.dispositivo ?? seg.idDispositivo;
    if (ts > conv.ts || (ts === conv.ts && disp > conv.dispositivo)) {
      conv.ts = ts;
      conv.dispositivo = disp;
    }
    if (tabla === 'compras') {
      const lote = (await db.table('lotes').where('compraId').equals(fila.id).first()) as Fila | undefined;
      if (lote && Number(lote.cantidadVendida) > 0) conv.compraVendida = true;
    }
  };
  for (const c of compras) await anotar('compras', c);
  for (const r of retiros) await anotar('retiros', r);

  for (const [gastoId, grupo] of porGasto) {
    if (grupo.size < 2) continue;
    const conversiones = [...grupo.values()];
    const vendida = conversiones.find((c) => c.compraVendida);
    const ganadora =
      vendida ??
      (conversiones.sort((a, b) =>
        a.ts !== b.ts
          ? b.ts - a.ts
          : a.dispositivo !== b.dispositivo
            ? a.dispositivo < b.dispositivo
              ? 1
              : -1
            : a.clave < b.clave
              ? 1
              : -1
      )[0] as Conversion);
    const ganadoraEsCompra = ganadora.filas.some((f) => f.tabla === 'compras');
    let concepto = '';
    for (const conv of conversiones) {
      if (conv === ganadora) continue;
      for (const { tabla, fila } of conv.filas) {
        concepto = concepto || String(fila.origenGastoConcepto || '');
        await descartes.add({
          tabla,
          registroId: fila.id,
          ts: Date.now(),
          origen,
          motivo: 'conversion-gasto-duplicada',
          datos: { ...fila, conversionSuperviviente: ganadora.clave },
        });
        res.descartes++;
        await db.table(tabla).delete(fila.id);
        await cambios.add({
          tabla,
          registroId: fila.id,
          tipo: 'delete',
          ts: seg.ahora(),
          dispositivo: seg.idDispositivo,
          propagar: 1,
        });
        tocadas.add(tabla);
        res.refs.push({ tabla, id: fila.id });
        if (tabla === 'compras') {
          const lote = (await db.table('lotes').where('compraId').equals(fila.id).first()) as Fila | undefined;
          if (lote) {
            await db.table('lotes').delete(lote.id);
            await cambios.add({
              tabla: 'lotes',
              registroId: lote.id,
              tipo: 'delete',
              ts: seg.ahora(),
              dispositivo: seg.idDispositivo,
              propagar: 1,
            });
            tocadas.add('lotes');
            res.refs.push({ tabla: 'lotes', id: lote.id });
          }
          if (!ganadoraEsCompra) {
            const aportes = ((await db.table('capital').toArray()) as Fila[]).filter((x) => x.gastoId === gastoId);
            for (const aporte of aportes) {
              await db.table('capital').delete(aporte.id);
              await cambios.add({
                tabla: 'capital',
                registroId: aporte.id,
                tipo: 'delete',
                ts: seg.ahora(),
                dispositivo: seg.idDispositivo,
                propagar: 1,
              });
              tocadas.add('capital');
              res.refs.push({ tabla: 'capital', id: aporte.id });
            }
          }
        }
      }
    }
    res.aplicados++;
    res.avisos.push(
      `El gasto${concepto ? ' «' + concepto + '»' : ''} se corrigió en los dos teléfonos de formas distintas: quedó una sola corrección y la otra se descartó (queda rastro en descartes).`
    );
  }
}

/** Aplica filas remotas con la regla de conflicto. Ver cabecera del archivo. */
export async function aplicarRemotas(
  ctx: ContextoSync,
  filas: readonly unknown[],
  origen: string
): Promise<ResultadoAplicar> {
  const { db, seg } = ctx;
  const res: ResultadoAplicar = {
    aplicados: 0,
    ignorados: 0,
    descartes: 0,
    invalidos: 0,
    avisos: [],
    tablas: [],
    refs: [],
  };
  // Puertas (tanda 1): parse-una-vez por fila ANTES de la transacción.
  // Una fila corrupta (incluso `null`, que antes tumbaba el lote entero
  // al leer `.tabla`) va a cuarentena y el resto entra; lo que no viaja
  // (tabla retirada o equipo dormido) se ignora como antes, sin descarte.
  // El futuro se comprueba dentro, cuando se sabe si es reconciliada.
  const parseadas: FilaRemota[] = [];
  const invalidas: { tabla: string; id: string; motivo: string; cruda: unknown }[] = [];
  for (const cruda of filas) {
    const tablaCruda = cruda && typeof cruda === 'object' ? (cruda as Record<string, unknown>).tabla : undefined;
    if (typeof tablaCruda === 'string' && !viajaAhora(tablaCruda)) {
      res.ignorados++;
      continue;
    }
    const r = parsearFilaRemota(cruda, { omitirFuturo: true });
    if (r.ok) parseadas.push(r.fila);
    else invalidas.push({ tabla: r.tabla ?? 'desconocida', id: r.id ?? 'sin-id', motivo: r.motivo, cruda });
  }
  const tocadas = new Set<string>();
  const cambios = db.table<Cambio, number>('cambios');
  const descartes = db.table<Descarte, number>('descartes');
  // Lotes a reconciliar al final (contador solo sube): los que llegan
  // y los referenciados por ventas/ajustes del lote. `previos` guarda
  // el contador local antes de aplicar, para que una fila ganadora
  // con contador menor no resucite stock sin explicación registrada.
  const lotesObjetivo = new Set<string>();
  const contadoresPrevios = new Map<string, number>();
  for (const f of parseadas) {
    if (f.borrado || !f.datos) continue;
    if (f.tabla === 'lotes') lotesObjetivo.add(f.id);
    const datos = f.datos as Record<string, unknown>;
    const items = f.tabla === 'ventas' && Array.isArray(datos.items) ? (datos.items as Record<string, unknown>[]) : [];
    const usos: unknown[] = [
      ...items.flatMap((it) => (Array.isArray(it?.lotesUsados) ? (it.lotesUsados as unknown[]) : [])),
      ...(f.tabla === 'ajustes' && Array.isArray(datos.lotesUsados) ? (datos.lotesUsados as unknown[]) : []),
    ];
    for (const u of usos) {
      if (u && typeof u === 'object' && typeof (u as Record<string, unknown>).loteId === 'string') {
        lotesObjetivo.add((u as Record<string, unknown>).loteId as string);
      }
    }
  }

  await db.transaction('rw', [...TABLAS_SINCRONIZABLES, 'cambios', 'descartes'], () =>
    seg.sinRegistrar(async () => {
      // Precarga por tabla (3.6): antes cada fila remota costaba un get() +
      // un ultima() secuenciales; ahora son un bulkGet y una consulta por
      // tabla al registro de cambios. Las escrituras siguen siendo por fila
      // porque dependen del resultado del conflicto de cada una.
      // Solo se precargan las filas válidas: una fila de una tabla que no
      // viaja no tiene almacén en esta transacción y su bulkGet la rompería
      // (el bucle las sigue contando como ignoradas, como antes).
      for (const inv of invalidas) {
        await descartes.add({
          tabla: inv.tabla,
          registroId: inv.id,
          ts: Date.now(),
          origen,
          motivo: 'remoto-invalido',
          datos: datosDescarteInvalido(inv.motivo, inv.cruda),
        });
        res.descartes++;
        res.invalidos++;
      }
      const porTabla = new Map<string, FilaRemota[]>();
      for (const f of parseadas) {
        if (!esValida(f)) continue;
        const lista = porTabla.get(f.tabla);
        if (lista) lista.push(f);
        else porTabla.set(f.tabla, [f]);
      }
      const locales = new Map<string, Record<string, unknown> | undefined>();
      const ultimas = new Map<string, Cambio | undefined>();
      for (const [tabla, lista] of porTabla) {
        const ids = [...new Set(lista.map((f) => f.id))];
        const leidas = await db.table(tabla).bulkGet(ids);
        ids.forEach((id, i) => locales.set(clave(tabla, id), leidas[i] as Record<string, unknown> | undefined));
        const ult = await seg.ultimas(tabla, ids);
        for (const id of ids) ultimas.set(clave(tabla, id), ult.get(id));
      }

      // ---- Fusión de clientes por nombre normalizado (oleada 1, punto 2) ----
      // Dos teléfonos pueden crear «María» sin conexión, cada uno con su
      // id. Al sincronizar no deben quedar dos Marías con la deuda
      // partida: sobrevive el id MENOR (determinista: los dos teléfonos
      // eligen el mismo sin hablarse), los campos salen de la versión
      // más nueva rellenando huecos con la otra, los fiados del
      // perdedor se re-enlazan al superviviente y el perdedor queda en
      // `descartes` (motivo 'fusionado-cliente', no restaurable:
      // restaurarlo resucitaría el duplicado). Las entradas de la
      // fusión nacen aquí (propagar 1, sin origen) para que la fusión
      // llegue también al otro teléfono y a la nube; si al llegar allí
      // ya está fusionado, no cambia nada y no hay ping-pong.
      // Se lee fresco en cada fila de clientes: el directorio es pequeño
      // y así una fila aplicada por el camino genérico en este mismo
      // lote también cuenta como duplicado potencial.
      const cargarClientesCache = (): Promise<Record<string, unknown>[]> =>
        db.table('clientes').toArray() as Promise<Record<string, unknown>[]>;
      const fusionarCliente = async (f: FilaRemota): Promise<boolean> => {
        const remoto = conDatos(f);
        const nombreNorm = normalizarNombreCliente(String(remoto.nombre ?? ''));
        if (!nombreNorm) return false;
        const todos = await cargarClientesCache();
        // Fusión automática SOLO con el nombre exacto normalizado
        // (oleada 2): «Maria» de un teléfono y «María» del otro podrían
        // ser dos personas, así que la variante de tilde no se fusiona
        // a ciegas al sincronizar — queda como propuesta visible en
        // Clientes para que Alain confirme si es la misma persona.
        const claveExacta = claveNombreExactaCliente(nombreNorm);
        const duplicados = todos.filter(
          (c) => String(c.id) !== f.id && claveNombreExactaCliente(String(c.nombre ?? '')) === claveExacta
        );
        if (duplicados.length === 0) {
          const clavePlegada = claveNombreCliente(nombreNorm);
          const variante = todos.find(
            (c) => String(c.id) !== f.id && claveNombreCliente(String(c.nombre ?? '')) === clavePlegada
          );
          const yaExiste = todos.some((c) => String(c.id) === f.id);
          if (variante && !yaExiste) {
            res.avisos.push(
              `«${nombreNorm}» y «${String(variante.nombre)}» solo difieren en una tilde: no se unieron solos. Si es la misma persona, únelos en Clientes.`
            );
          }
          // Sin duplicado exacto: camino genérico, pero el nombre se
          // guarda normalizado (invariante del directorio).
          if (remoto.nombre !== nombreNorm) f.datos = { ...(f.datos as Record<string, unknown>), nombre: nombreNorm };
          return false;
        }
        const localMismoId = locales.get(clave('clientes', f.id));
        const candidatos: { id: string; datos: Record<string, unknown>; ts: number; dispositivo: string }[] = [
          { id: f.id, datos: { ...remoto, nombre: nombreNorm }, ts: f.ts, dispositivo: f.dispositivo },
        ];
        if (localMismoId) {
          const ult = ultimas.get(clave('clientes', f.id));
          candidatos.push({
            id: f.id,
            datos: localMismoId,
            ts: ult?.tipo === 'put' ? ult.ts : 0,
            dispositivo: ult?.dispositivo ?? seg.idDispositivo,
          });
        }
        for (const dup of duplicados) {
          const ult = await seg.ultima('clientes', String(dup.id));
          candidatos.push({
            id: String(dup.id),
            datos: dup,
            ts: ult?.tipo === 'put' ? ult.ts : 0,
            dispositivo: ult?.dispositivo ?? seg.idDispositivo,
          });
        }
        const supervivienteId = candidatos.map((c) => c.id).sort()[0] as string;
        const perdedores = [...new Set(candidatos.map((c) => c.id))].filter((id) => id !== supervivienteId);
        // Campos: manda la versión más nueva (empate: dispositivo mayor,
        // la misma regla LWW); los huecos se rellenan con las demás.
        const ordenados = [...candidatos].sort((a, b) =>
          a.ts !== b.ts ? b.ts - a.ts : a.dispositivo < b.dispositivo ? 1 : -1
        );
        const fusionado: Record<string, unknown> = { ...(ordenados[0] as (typeof ordenados)[number]).datos };
        for (const c of ordenados.slice(1)) {
          for (const campo of ['telefono', 'notas', 'limiteCredito']) {
            if (fusionado[campo] === undefined || fusionado[campo] === null || fusionado[campo] === '') {
              if (c.datos[campo] !== undefined) fusionado[campo] = c.datos[campo];
            }
          }
        }
        const creados = candidatos
          .map((c) => (typeof c.datos.creadoEn === 'number' ? c.datos.creadoEn : null))
          .filter((v): v is number => v !== null);
        fusionado.id = supervivienteId;
        fusionado.nombre = nombreNorm;
        if (creados.length) fusionado.creadoEn = Math.min(...creados);
        for (const campo of ['telefono', 'notas', 'limiteCredito']) {
          if (fusionado[campo] === '' || fusionado[campo] === null) delete fusionado[campo];
        }

        const supervivienteLocal = todos.find((c) => String(c.id) === supervivienteId);
        const cambiaSuperviviente = !supervivienteLocal || !mismoContenido(supervivienteLocal, fusionado);
        const perdedoresLocales = perdedores.filter((id) => todos.some((c) => String(c.id) === id));
        // Fiados enlazados a un perdedor (incluido el id remoto si pierde
        // y aún no existe aquí: sus fiados pueden haber llegado antes).
        const fiadosAfectados = perdedores.length
          ? ((await db.table('fiados').where('clienteId').anyOf(perdedores).toArray()) as Record<string, unknown>[])
          : [];
        if (!cambiaSuperviviente && perdedoresLocales.length === 0 && fiadosAfectados.length === 0) {
          // Ya estaba fusionado así: nada que hacer (sin ping-pong).
          res.ignorados++;
          return true;
        }

        if (cambiaSuperviviente) {
          await db.table('clientes').put(fusionado);
          const entrada: Cambio = {
            tabla: 'clientes',
            registroId: supervivienteId,
            tipo: 'put',
            ts: seg.ahora(),
            dispositivo: seg.idDispositivo,
            propagar: 1,
          };
          await cambios.add(entrada);
          locales.set(clave('clientes', supervivienteId), fusionado);
          ultimas.set(clave('clientes', supervivienteId), entrada);
        }
        for (const id of perdedores) {
          const filaPerdedora = todos.find((c) => String(c.id) === id) ?? (id === f.id ? remoto : undefined);
          if (filaPerdedora) {
            await descartes.add({
              tabla: 'clientes',
              registroId: id,
              ts: Date.now(),
              origen,
              motivo: 'fusionado-cliente',
              // fusionadoEn: alias para un fiado tardío que aún apunte
              // al perdedor (otro teléfono sin conexión le fió).
              datos: { ...filaPerdedora, fusionadoEn: supervivienteId },
            });
            res.descartes++;
          }
          if (perdedoresLocales.includes(id)) await db.table('clientes').delete(id);
          const lapida: Cambio = {
            tabla: 'clientes',
            registroId: id,
            tipo: 'delete',
            ts: seg.ahora(),
            dispositivo: seg.idDispositivo,
            propagar: 1,
          };
          await cambios.add(lapida);
          locales.set(clave('clientes', id), undefined);
          ultimas.set(clave('clientes', id), lapida);
        }
        for (const fiado of fiadosAfectados) {
          const reenlazado = { ...fiado, clienteId: supervivienteId, cliente: nombreNorm };
          await db.table('fiados').put(reenlazado);
          await cambios.add({
            tabla: 'fiados',
            registroId: String(fiado.id),
            tipo: 'put',
            ts: seg.ahora(),
            dispositivo: seg.idDispositivo,
            propagar: 1,
          });
        }
        if (fiadosAfectados.length) {
          tocadas.add('fiados');
          for (const fiado of fiadosAfectados) res.refs.push({ tabla: 'fiados', id: String(fiado.id) });
        }
        tocadas.add('clientes');
        res.aplicados++;
        res.avisos.push(
          `El cliente «${nombreNorm}» existía en los dos teléfonos: se fusionó en uno solo y sus fiados quedaron enlazados.`
        );
        return true;
      };

      for (const f of parseadas) {
        // Contenido hostil o corrupto ya cayó en el parseo del lote
        // (cuarentena arriba). Aquí solo queda el futuro (W-P3): una
        // fila cuya marca ya está registrada aquí con ese mismo `ts` es
        // reconciliada (ts de fecha propia) y conserva la tolerancia de
        // 24 h; un cambio nuevo solo admite 5 min a futuro.
        const ultPrevia = ultimas.get(clave(f.tabla, f.id));
        const futuroMaxMs = ultPrevia?.ts === f.ts ? TS_FUTURO_RECONCILIADO_MS : TS_FUTURO_NUEVO_MS;
        if (f.ts > Date.now() + futuroMaxMs) {
          await descartes.add({
            tabla: f.tabla,
            registroId: f.id,
            ts: Date.now(),
            origen,
            motivo: 'remoto-invalido',
            datos: datosDescarteInvalido('marca temporal en el futuro', f),
          });
          res.descartes++;
          res.invalidos++;
          continue;
        }
        // Lote A8: la marca remota se adopta limitada al presente. Una
        // marca futura (reloj del otro teléfono adelantado) no debe
        // arrastrar el reloj lógico local hacia adelante: el registro del
        // cambio guarda `f.ts` tal cual (la identidad de la marca para
        // LWW no cambia), solo se limita lo que se adopta.
        seg.ver(Math.min(f.ts, Date.now()));
        if (f.tabla === 'clientes' && !f.borrado && (await fusionarCliente(f))) continue;
        // Alias de fusión (oleada 2): un fiado tardío puede apuntar a
        // un cliente ya unido a otro (el otro teléfono le fió sin
        // conexión). Si ese cliente ya no existe pero hay rastro de
        // unión, el fiado cae en el superviviente: la deuda se ve en
        // el directorio en vez de quedar huérfana.
        if (f.tabla === 'fiados' && !f.borrado && f.datos && typeof f.datos === 'object') {
          const datosFiado = f.datos as Record<string, unknown>;
          const clienteId = typeof datosFiado.clienteId === 'string' ? datosFiado.clienteId : '';
          if (clienteId && !(await db.table('clientes').get(clienteId))) {
            const rastros = await descartes.where('tabla').equals('clientes').toArray();
            const rastro = rastros
              .filter((d) => d.registroId === clienteId && d.motivo === 'fusionado-cliente')
              .sort((a, b) => (b.id || 0) - (a.id || 0))[0];
            const datosRastro = (rastro?.datos || {}) as Record<string, unknown>;
            const supervivienteId = typeof datosRastro.fusionadoEn === 'string' ? datosRastro.fusionadoEn : '';
            const superviviente = supervivienteId
              ? ((await db.table('clientes').get(supervivienteId)) as Record<string, unknown> | undefined)
              : undefined;
            if (superviviente) {
              f.datos = {
                ...datosFiado,
                clienteId: supervivienteId,
                cliente: String(superviviente.nombre ?? datosFiado.cliente ?? ''),
              };
            }
          }
        }
        const tabla = db.table(f.tabla);
        const local = locales.get(clave(f.tabla, f.id));
        // `ultPrevia` ya se leyó arriba para la validación (W-P3); es la
        // misma entrada del registro de cambios.
        const ult = ultPrevia;
        const tsLocal = local ? (ult?.tipo === 'put' ? ult.ts : 0) : -1;
        const dispLocal = ult?.tipo === 'put' ? ult.dispositivo : seg.idDispositivo;

        if (!local) {
          // Hay lápida local: una fila que llegue solo entra si es más nueva que el borrado.
          if (ult?.tipo === 'delete' && !f.borrado && !ganaRemoto(f.ts, f.dispositivo, ult.ts, ult.dispositivo)) {
            res.ignorados++;
            continue;
          }
          if (f.borrado) {
            if (ult?.tipo !== 'delete') {
              // Se anota la lápida para que una copia vieja que llegue después no resucite la fila.
              const lapida = anotada(f, 'delete', origen);
              await cambios.add(lapida);
              ultimas.set(clave(f.tabla, f.id), lapida);
            }
            res.ignorados++;
            continue;
          }
          const datosNuevos = conDatos(f);
          await tabla.put(datosNuevos);
          const entradaNueva = anotada(f, 'put', origen);
          await cambios.add(entradaNueva);
          locales.set(clave(f.tabla, f.id), datosNuevos);
          ultimas.set(clave(f.tabla, f.id), entradaNueva);
          res.aplicados++;
          tocadas.add(f.tabla);
          res.refs.push({ tabla: f.tabla, id: f.id });
          continue;
        }

        if (f.tabla === 'lotes' && !contadoresPrevios.has(f.id)) {
          const previo =
            typeof local.cantidadVendida === 'number' ? local.cantidadVendida : Number(local.cantidadVendida);
          if (isFinite(previo)) contadoresPrevios.set(f.id, previo);
        }

        // Fusión semántica de fiados (frente dos teléfonos): los abonos
        // cobrados en cada teléfono se unen por id aunque una versión
        // pierda el LWW; si no, el abono perdedor desaparecía del fiado
        // pero su espejo de caja sí sumaba y el dinero no cuadraba.
        // Solo se escribe aquí cuando la fusión difiere de las dos
        // versiones (o rescata abonos de una remota que pierde): si la
        // fusión es la remota ganadora, sigue el camino genérico; si es
        // la local, ya estaba unido y no hay nada que hacer.
        if (f.tabla === 'fiados' && !f.borrado) {
          const remotoGana = ganaRemoto(f.ts, f.dispositivo, tsLocal, dispLocal);
          const fusion = fusionarFiado(local, conDatos(f), remotoGana);
          if (mismoContenido(fusion.fila, local)) {
            res.ignorados++;
            continue;
          }
          if (!remotoGana || !mismoContenido(fusion.fila, conDatos(f))) {
            await tabla.put(fusion.fila);
            const entradaFusion: Cambio = {
              tabla: 'fiados',
              registroId: f.id,
              tipo: 'put',
              ts: seg.ahora(),
              dispositivo: seg.idDispositivo,
              propagar: 1,
            };
            await cambios.add(entradaFusion);
            locales.set(clave(f.tabla, f.id), fusion.fila);
            ultimas.set(clave(f.tabla, f.id), entradaFusion);
            res.aplicados++;
            tocadas.add('fiados');
            res.refs.push({ tabla: 'fiados', id: f.id });
            if (fusion.abonosRescatados > 0) {
              res.avisos.push(
                `El fiado de ${String(fusion.fila.cliente ?? '')} tenía abonos cobrados en los dos teléfonos: ` +
                  `se unieron y el saldo quedó en ${String(fusion.fila.saldoPendiente)}.`
              );
            }
            if (fusion.sobrepago > 0) {
              res.avisos.push(
                `El fiado de ${String(fusion.fila.cliente ?? '')} se cobró de más entre los dos teléfonos: ` +
                  `sobran ${fusion.sobrepago} a favor del cliente.`
              );
            }
            continue;
          }
        }

        // Fusión semántica de deudas a proveedores: mismo criterio que
        // fiados — los pagos parciales de los dos teléfonos se unen por
        // id para que ningún pago pierda su espejo de caja.
        if (f.tabla === 'pasivos' && !f.borrado) {
          const remotoGana = ganaRemoto(f.ts, f.dispositivo, tsLocal, dispLocal);
          const fusion = fusionarPasivo(local, conDatos(f), remotoGana);
          // Recurrente cubierto en los dos teléfonos: el aviso nace
          // aquí aunque la fila fusionada sea la remota ganadora
          // (camino genérico) — si no, el duplicado entraba en
          // silencio. Solo se avisa la primera vez: la marca queda
          // en la fila y en Proveedores hasta marcarla revisada.
          const avisoCicloNuevo =
            fusion.avisoCicloDuplicado && local.avisoCicloDuplicado !== fusion.avisoCicloDuplicado
              ? fusion.avisoCicloDuplicado
              : null;
          if (mismoContenido(fusion.fila, local) && !avisoCicloNuevo) {
            res.ignorados++;
            continue;
          }
          if (!remotoGana || !mismoContenido(fusion.fila, conDatos(f)) || avisoCicloNuevo) {
            await tabla.put(fusion.fila);
            const entradaFusion: Cambio = {
              tabla: 'pasivos',
              registroId: f.id,
              tipo: 'put',
              ts: seg.ahora(),
              dispositivo: seg.idDispositivo,
              propagar: 1,
            };
            await cambios.add(entradaFusion);
            locales.set(clave(f.tabla, f.id), fusion.fila);
            ultimas.set(clave(f.tabla, f.id), entradaFusion);
            res.aplicados++;
            tocadas.add('pasivos');
            res.refs.push({ tabla: 'pasivos', id: f.id });
            if (fusion.pagosRescatados > 0) {
              res.avisos.push(
                `La deuda con ${String(fusion.fila.acreedor ?? '')} tenía pagos hechos en los dos teléfonos: ` +
                  `se unieron y el saldo quedó en ${String(fusion.fila.saldoPendiente)}.`
              );
            }
            if (fusion.sobrepago > 0) {
              res.avisos.push(
                `La deuda con ${String(fusion.fila.acreedor ?? '')} se pagó de más entre los dos teléfonos: ` +
                  `sobran ${fusion.sobrepago} a favor de la tienda.`
              );
            }
            if (avisoCicloNuevo) {
              const ciclosDuplicados = avisoCicloNuevo
                .split(';')
                .map((claveAviso) => claveAviso.split('|')[0])
                .filter(Boolean);
              res.avisos.push(
                `El gasto fijo «${String(fusion.fila.acreedor ?? '')}» se cubrió en los dos teléfonos ` +
                  `(${ciclosDuplicados.length > 1 ? 'ciclos' : 'ciclo'} ${ciclosDuplicados.join(', ')}): ` +
                  'revisa en Caja si fue el mismo pago registrado dos veces y elimina el gasto que sobre. ' +
                  'Queda marcado en «Proveedores y gastos fijos».'
              );
            }
            continue;
          }
        }

        if (!ganaRemoto(f.ts, f.dispositivo, tsLocal, dispLocal)) {
          res.ignorados++;
          continue;
        }

        if (!f.borrado && mismoContenido(local, conDatos(f))) {
          // Mismo contenido: solo se anota la marca, sin tocar la fila ni alarmar con un descarte.
          if (ult?.tipo !== 'put' || ult.ts !== f.ts || ult.dispositivo !== f.dispositivo) {
            const entradaIgual = anotada(f, 'put', origen);
            await cambios.add(entradaIgual);
            ultimas.set(clave(f.tabla, f.id), entradaIgual);
          }
          res.ignorados++;
          continue;
        }

        await descartes.add({
          tabla: f.tabla,
          registroId: f.id,
          ts: Date.now(),
          origen,
          motivo: f.borrado ? 'borrado-remoto' : 'reemplazado',
          datos: local,
        });
        const datosFinales = f.borrado ? undefined : conDatos(f);
        if (f.borrado) await tabla.delete(f.id);
        else await tabla.put(datosFinales as Record<string, unknown>);
        const entradaFinal = anotada(f, f.borrado ? 'delete' : 'put', origen);
        await cambios.add(entradaFinal);
        locales.set(clave(f.tabla, f.id), datosFinales);
        ultimas.set(clave(f.tabla, f.id), entradaFinal);
        res.aplicados++;
        res.descartes++;
        tocadas.add(f.tabla);
        res.refs.push({ tabla: f.tabla, id: f.id });
      }

      // P1-2: un destino por gasto convertido (ver la función). Solo
      // se escanea si el lote tocó compras/retiros —un duplicado solo
      // nace cuando llega una fila destino— o si el lote viene vacío
      // (reconciliación explícita de un estado ya fusionado).
      if (filas.length === 0 || parseadas.some((f) => f.tabla === 'compras' || f.tabla === 'retiros')) {
        await reconciliarConversionesGasto(db, seg, cambios, descartes, res, tocadas, origen);
      }

      // W-E3 (mínimo): que el descarte por remoto inválido dispare un
      // aviso visible. Sin él, una fila inválida dejaba a sus hermanas
      // de la misma operación aplicadas (media operación) sin que nadie
      // se enterara salvo abriendo el panel WiFi.
      if (res.invalidos > 0) {
        res.avisos.push(
          res.invalidos === 1
            ? 'Se descartó 1 fila remota inválida sin aplicar: quedó guardada en descartes.'
            : `Se descartaron ${res.invalidos} filas remotas inválidas sin aplicar: quedaron guardadas en descartes.`
        );
      }
      // Contador de lote solo sube tras sincronizar (frente dos
      // teléfonos). Antes (W-E2) solo se avisaba de que
      // `cantidadVendida` quedaba por debajo del consumo cuando dos
      // teléfonos vendían offline del mismo lote y la fila perdedora
      // se descartaba entera: el stock resucitaba y se podía vender
      // dos veces. Ahora se reconcilia con el consumo registrado
      // (ventas vivas + mermas, fusionSemantica.ts): sube hasta
      // cubrirlo sin pasar del inicial, y no baja del que ya había
      // aquí salvo que una anulación/devolución registrada explique
      // la bajada. La subida nace aquí (propagar 1) para que llegue
      // también al otro teléfono; allí el contador ya cubre el
      // consumo y no se mueve (sin ping-pong). Inline en la
      // transacción, como el resto del motor: un helper async extra
      // al final dejaba la transacción sin petición pendiente y
      // Dexie la cerraba antes de tiempo (PrematureCommitError).
      if (lotesObjetivo.size > 0) {
        const lotesDb = (await db.table('lotes').toArray()) as Record<string, unknown>[];
        const enObjetivo = lotesDb.filter((l) => lotesObjetivo.has(String(l.id)));
        if (enObjetivo.length > 0) {
          const ventasDb = (await db.table('ventas').toArray()) as Record<string, unknown>[];
          const ajustesDb = (await db.table('ajustes').toArray()) as Record<string, unknown>[];
          const consumo = consumoRegistradoLotes(ventasDb, ajustesDb);
          for (const lote of enObjetivo) {
            const id = String(lote.id);
            const actual =
              typeof lote.cantidadVendida === 'number' ? lote.cantidadVendida : Number(lote.cantidadVendida) || 0;
            const objetivo = contadorLoteTrasSync(
              lote,
              contadoresPrevios.has(id) ? (contadoresPrevios.get(id) as number) : null,
              consumo.get(id)
            );
            const nombre = typeof lote.productoNombre === 'string' && lote.productoNombre ? lote.productoNombre : id;
            const consumoTotal = consumo.get(id)?.consumo ?? 0;
            const inicial =
              typeof lote.cantidadInicial === 'number' ? lote.cantidadInicial : Number(lote.cantidadInicial) || 0;
            if (objetivo > actual + 1e-6) {
              await db.table('lotes').put({ ...lote, cantidadVendida: objetivo });
              await cambios.add({
                tabla: 'lotes',
                registroId: id,
                tipo: 'put',
                ts: seg.ahora(),
                dispositivo: seg.idDispositivo,
                propagar: 1,
              });
              tocadas.add('lotes');
              res.refs.push({ tabla: 'lotes', id });
              res.avisos.push(
                `Tras sincronizar, los vendidos de ${nombre} quedaron en ${objetivo} (decía ${actual}): ` +
                  'las ventas hechas en los dos teléfonos se sumaron y el stock no resucita.'
              );
            }
            if (consumoTotal > inicial + 1e-6) {
              res.avisos.push(
                `La mercancía de ${nombre} registra ventas por ${consumoTotal} pero el lote era de ${inicial}: ` +
                  'quedó sin existencia; revisa «Ventas en conflicto».'
              );
            }
          }
        }
      }
    })
  );

  // Lote A8: si la sincronización tocó ventas o lotes, el stock pudo
  // cambiar por debajo: re-jugar el FIFO y marcar las ventas en
  // conflicto. Fuera de la transacción (el resolutor escribe con P(),
  // cada marca en su propia transacción). Si falla, la sincronización
  // NO falla: el conflicto se detecta en la próxima visita a la vista.
  if (tocadas.has('ventas') || tocadas.has('lotes') || filas.length === 0) {
    try {
      // P1-2: antes del re-juego, la venta de cambio huérfana de un
      // gesto divergente se anula con motivo (o revive si su
      // devolución llegó en este lote): no inventa caja/ganancia ni
      // consume stock en el re-juego. El aviso viaja en el resultado.
      const huerfanos = await reconciliarVentasCambioHuerfanas(db);
      const avisoHuerfanos = avisoCambiosHuerfanos(huerfanos);
      if (avisoHuerfanos) {
        res.avisos.push(avisoHuerfanos);
        tocadas.add('ventas');
        tocadas.add('lotes');
        tocadas.add('fiados');
        for (const v of [...huerfanos.anuladas, ...huerfanos.revividas]) res.refs.push({ tabla: 'ventas', id: v.id });
      }
      const resumen = await resolverConflictosStock(db);
      if (resumen.sinStock > 0) {
        res.avisos.push(
          resumen.sinStock === 1
            ? '1 venta quedó sin stock tras la sincronización: revísala en «Ventas en conflicto».'
            : `${resumen.sinStock} ventas quedaron sin stock tras la sincronización: revísalas en «Ventas en conflicto».`
        );
      }
      if (resumen.fueraPeriodo > 0) {
        res.avisos.push(
          resumen.fueraPeriodo === 1
            ? '1 venta llegó fuera de período: se contará en el período actual (ver «Ventas en conflicto»).'
            : `${resumen.fueraPeriodo} ventas llegaron fuera de período: se contarán en el período actual (ver «Ventas en conflicto»).`
        );
      }
    } catch (e) {
      console.warn('conflictos: no se pudo resolver tras aplicar remotas', e);
    }
  }

  // Retención de descartes (auditoría #8): best-effort, no tumba la sync.
  if (res.descartes > 0) {
    try {
      await purgarDescartes(db);
    } catch {
      /* la purga se reintenta en la próxima sync con descartes */
    }
  }
  res.tablas = [...tocadas];
  return res;
}
