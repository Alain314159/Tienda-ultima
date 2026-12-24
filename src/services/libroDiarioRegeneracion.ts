/**
 * Libro diario: regeneración de asientos en IndexedDB (C-M3, lote r16).
 *
 * Parte 3 de 3 del viejo `libroDiario.ts`: los asientos NO se escriben
 * en cada operación, sino que se REGENERAN a partir del estado actual
 * de las tablas fuente (ventas, compras, gastos, capital, retiros,
 * movCaja, ajustes, cfg). Hay dos vías:
 *   - COMPLETA (`regenerarAsientos`): lee las tablas fuente y escribe solo el diff de asientos.
 *     Es la red de seguridad (recarga explícita, arranque de CajaView,
 *     fallback de la incremental): auto-reparable e idempotente.
 *   - INCREMENTAL POR REF (`regenerarAsientosPorRefs`, P2-B 4.4): solo los
 *     asientos afectados por los refs que la disparan se borran y se
 *     regeneran, leyendo solo sus filas fuente (+ la fecha mínima global
 *     para el asiento de capital inicial). Si detecta un caso que no puede
 *     resolver sin el historial (p. ej. un gasto borrado sin rastro de su
 *     movCaja espejo), cae a la completa y lo deja en el log.
 * Esto lo hace:
 *   - auto-reparable: cualquier drift se corrige en la próxima regeneración
 *   - idempotente: mismo estado de origen => mismos asientos (IDs estables)
 *   - innecesario respaldarlo: se excluye de los backups y se reconstruye
 *
 * Cada asiento es una partida equilibrada: un cargo (debe) y un abono
 * (haber) por el mismo monto, por lo que el libro SIEMPRE balancea.
 */
import type {
  Venta,
  Compra,
  Gasto,
  MovCapital,
  Retiro,
  MovCaja,
  Ajuste,
  Lote,
  Socio,
  Asiento,
  Fiado,
  Pasivo,
} from '../types';
import { abonosDeFiado } from '../types';
import { generarAsientos, type DatosLibro } from './libroDiarioGeneracion';
import { db } from '../db';

/** Estadística de regeneraciones (diagnóstico y tests): cuántas fueron incrementales, cuántas completas y cuántas incrementales acabaron en fallback a completa. */
export const statsRegeneracion = { incremental: 0, completa: 0, fallback: 0 };

/**
 * Lee las tablas fuente del libro (una sola definición de «de qué
 * sale el libro»): la regeneración completa y la tarjeta de
 * patrimonio de hoy (`patrimonioHoy`, que calcula en memoria sin
 * escribir asientos) leen exactamente lo mismo.
 */
export async function leerDatosLibro(): Promise<DatosLibro> {
  const [ventas, compras, gastos, capital, retiros, movCaja, ajustes, lotes, socios, fiados, pasivos, cfgRow] =
    await Promise.all([
      db.ventas.toArray(),
      db.compras.toArray(),
      db.gastos.toArray(),
      db.capital.toArray(),
      db.retiros.toArray(),
      db.movCaja.toArray(),
      db.ajustes.toArray(),
      db.lotes.toArray(),
      db.socios.toArray(),
      db.fiados.toArray(),
      db.pasivos.toArray(),
      db.config.get('cfg'),
    ]);
  return {
    capitalInicial: (cfgRow?.value as { capitalInicial?: number | string } | undefined)?.capitalInicial || 0,
    ventas,
    compras,
    gastos,
    capital,
    retiros,
    movCaja,
    ajustes,
    lotes,
    socios,
    fiados,
    pasivos,
  };
}

/** ¿Dos asientos con el mismo id son idénticos campo a campo? */
function mismoAsiento(a: Asiento, b: Asiento): boolean {
  return (
    a.fecha === b.fecha &&
    a.refTipo === b.refTipo &&
    a.refId === b.refId &&
    a.concepto === b.concepto &&
    a.cuentaDebe === b.cuentaDebe &&
    a.cuentaHaber === b.cuentaHaber &&
    a.monto === b.monto
  );
}

/**
 * Regenera la tabla asientos en IndexedDB a partir del estado actual.
 * Escribe solo el diff (z16 frente 42): antes `clear()` + `bulkPut()`
 * de TODOS los asientos en cada regeneración completa (cada entrada a
 * Resúmenes, cada recarga total), aunque el libro ya estuviera al día.
 * Ahora lee los actuales dentro de la misma transacción, borra los que
 * sobran y reescribe solo los nuevos o cambiados; el resultado final
 * es el mismo conjunto, idempotente como antes.
 * @returns número de asientos del libro regenerado */
export async function regenerarAsientos(): Promise<number> {
  const asientos = generarAsientos(await leerDatosLibro());

  await db.transaction('rw', db.asientos, async () => {
    const actuales = await db.asientos.toArray();
    const porId = new Map(actuales.map((a) => [a.id, a]));
    const idsNuevos = new Set(asientos.map((a) => a.id));
    const sobran = actuales.filter((a) => !idsNuevos.has(a.id)).map((a) => a.id);
    const aEscribir = asientos.filter((a) => {
      const previo = porId.get(a.id);
      return !previo || !mismoAsiento(previo, a);
    });
    if (sobran.length > 0) await db.asientos.bulkDelete(sobran);
    if (aEscribir.length > 0) await db.asientos.bulkPut(aEscribir);
  });

  statsRegeneracion.completa++;
  return asientos.length;
}

// ============================================================
// Regeneración incremental por ref (P2-B, 4.4)
// ============================================================
// La completa lee todas las tablas fuente en cada venta/compra/ajuste. La incremental solo toca los
// asientos de los refs que la disparan: los borra por id y los regenera
// con generarAsientos() sobre un snapshot parcial (la misma función pura
// que la completa, con la fechaRef global ya calculada), dentro de UNA
// transacción. Si un ref no se puede resolver sin el historial, devuelve
// null y el llamador cae a la completa (nunca deja el libro a medias).
//
// Límites conocidos (documentados en MEJORAS-PENDIENTES.md 4.4):
// - La fecha mínima global se lee con 7 seeks por índice `fecha` (no es
//   un escaneo), y el asiento de capital inicial se repone siempre: un
//   registro más viejo que todo lo anterior mueve su fecha.
// - El espejo gasto↔movCaja se resuelve por el movId del lote o con un
//   scan de `gastos` (sin índice `movId`): la tabla es pequeña y solo se
//   escanea para refs movCaja/gasto, no en cada regeneración.
// - Un gasto borrado sin su movId conocido, o un lote borrado (su compraId
//   se perdió con él), obligan al fallback a completa.

/** Tablas fuente del libro diario (las que generan asientos). */
export type TablaFuenteLibro =
  | 'ventas'
  | 'compras'
  | 'gastos'
  | 'capital'
  | 'retiros'
  | 'movCaja'
  | 'ajustes'
  | 'lotes'
  | 'socios'
  | 'fiados'
  | 'pasivos'
  | 'cfg';

const TABLAS_FUENTE_LIBRO: ReadonlySet<string> = new Set([
  'ventas',
  'compras',
  'gastos',
  'capital',
  'retiros',
  'movCaja',
  'ajustes',
  'lotes',
  'socios',
  'fiados',
  'pasivos',
  'cfg',
]);

/**
 * Una fila fuente cuyos asientos hay que recalcular.
 * `movId` solo vale para gastos: id del movCaja espejo si se conoce. Sin
 * él, un gasto borrado obliga al fallback a completa (su espejo podría
 * necesitar volver a ser ajuste de caja y no se sabría cuál es).
 *
 * Tras corregir (salida a errores), cada pieza regenera con refs:
 * abono → fiados (el fiado) + movCaja (su espejo); ajuste → ajustes
 * (el original y, en período cerrado, también el compensatorio
 * `corr-<id>`) + lotes tocados; arqueo → movCaja (el compensatorio
 * `mc-corr-arq-<id>`). La incremental borra por refId los asientos de
 * fiados/ajustes, así que ningún compensatorio viejo queda huérfano.
 */
export interface RefAfectado {
  tabla: TablaFuenteLibro;
  /** Id de la fila (para 'cfg' se ignora: es el capital inicial). */
  id: string;
  movId?: string | undefined;
}

/** Snapshot vacío (capitalInicial aparte): base de la generación parcial por ref. */
function snapshotVacio(capitalInicial: number | string): DatosLibro {
  return {
    capitalInicial,
    ventas: [],
    compras: [],
    gastos: [],
    capital: [],
    retiros: [],
    movCaja: [],
    ajustes: [],
    lotes: [],
    socios: [],
    fiados: [],
    pasivos: [],
  };
}

/**
 * Fecha mínima (lexicográfica = cronológica en ISO) entre las 7 tablas que
 * la aportan a fechaRef, con 7 seeks por índice `fecha` (sin escaneos).
 * Devuelve null si hay una fecha no textual: la mínima del sort() completo
 * no se puede asegurar sin leerlo todo.
 */
async function fechaRefMinima(): Promise<string | null> {
  const tablas = ['ventas', 'compras', 'gastos', 'capital', 'retiros', 'movCaja', 'ajustes'];
  let min: string | null = null;
  for (const nombre of tablas) {
    const primera = await db.table(nombre).where('fecha').above('').first();
    const f = (primera as { fecha?: unknown } | undefined)?.fecha;
    if (f === undefined || f === null || f === '') continue;
    if (typeof f !== 'string') return null;
    if (min === null || f < min) min = f;
  }
  return min ?? new Date().toISOString();
}

/**
 * Regeneración incremental SIN fallback: devuelve el total de asientos o
 * null si detecta un caso que solo la completa resuelve. Todo (lecturas,
 * decisiones y escrituras) va en UNA transacción y las escrituras solo
 * ocurren al final: un null o un error no deja medio libro escrito.
 */
async function regenerarPorRefsTx(refs: RefAfectado[]): Promise<number | null> {
  // Normalizar refs (un ref por tabla+id; el movId sobrevive si alguno lo trae).
  const porClave = new Map<string, RefAfectado>();
  for (const r of refs) {
    const k = r.tabla + '\u0000' + r.id;
    const prev = porClave.get(k);
    if (prev) {
      if (!prev.movId && r.movId) prev.movId = r.movId;
    } else porClave.set(k, { ...r });
  }
  const lista = [...porClave.values()];
  if (lista.some((r) => !TABLAS_FUENTE_LIBRO.has(r.tabla))) return null;

  return db.transaction(
    'rw',
    [
      db.asientos,
      db.ventas,
      db.compras,
      db.gastos,
      db.capital,
      db.retiros,
      db.movCaja,
      db.ajustes,
      db.lotes,
      db.socios,
      db.fiados,
      db.pasivos,
      db.config,
    ],
    async () => {
      // --- 1. Lectura de las filas afectadas (por tabla, en bloque) ---
      const porTabla = new Map<string, string[]>();
      for (const r of lista) {
        if (r.tabla === 'cfg') continue;
        const ids = porTabla.get(r.tabla);
        if (ids) ids.push(r.id);
        else porTabla.set(r.tabla, [r.id]);
      }
      const filas = new Map<string, Record<string, unknown> | undefined>();
      for (const [tabla, ids] of porTabla) {
        const leidas = await db.table(tabla).bulkGet(ids);
        ids.forEach((id, i) => filas.set(tabla + '\u0000' + id, leidas[i] as Record<string, unknown> | undefined));
      }
      const fila = <T>(tabla: string, id: string): T | undefined => filas.get(tabla + '\u0000' + id) as T | undefined;

      const idsBorrar = new Set<string>();
      // Salida a errores §2.4: un registro corregido genera asientos
      // compensatorios (reversión + nuevo) cuyos ids no se pueden
      // enumerar desde la fila actual si el rastro cambió (p. ej. una
      // fila que llega por sync con menos correcciones). Para fiados
      // y ajustes se borra TODO asiento con ese refId y refTipo de la
      // pieza (índice refId existente) antes de regenerar desde la
      // fila: ningún compensatorio viejo sobrevive. El filtro por
      // refTipo evita tocar asientos de otra pieza con el mismo refId.
      const borrarPorRefId = async (refId: string, refTipos: string[]) => {
        const previos = await db.asientos.where('refId').equals(refId).toArray();
        for (const a of previos) if (refTipos.includes(a.refTipo)) idsBorrar.add(a.id);
      };
      const nuevosPorId = new Map<string, Asiento>();
      const poner = (asientos: Asiento[]) => {
        for (const a of asientos) nuevosPorId.set(a.id, a);
      };
      // movIds de gastos presentes en este lote (para el espejo sin escanear gastos).
      const espejosDelLote = new Set<string>();
      for (const r of lista) {
        if (r.tabla !== 'gastos') continue;
        const movId = fila<Gasto>('gastos', r.id)?.movId;
        if (movId) espejosDelLote.add(movId);
      }
      // movIds de abonos de fiado presentes en este lote (mismo espejo).
      const espejosAbonoDelLote = new Set<string>();
      for (const r of lista) {
        if (r.tabla !== 'fiados') continue;
        const f = fila<Fiado>('fiados', r.id);
        for (const ab of f ? abonosDeFiado(f) : []) if (ab.movId) espejosAbonoDelLote.add(ab.movId);
      }
      // movIds de pagos a proveedor presentes en este lote (mismo espejo).
      const espejosPagoDelLote = new Set<string>();
      for (const r of lista) {
        if (r.tabla !== 'pasivos') continue;
        const x = fila<Pasivo>('pasivos', r.id);
        for (const pg of x?.pagos || []) if (pg.movId) espejosPagoDelLote.add(pg.movId);
      }
      // --- 2. Fecha de referencia global + capital inicial (siempre: un
      // ref más viejo que todo lo anterior mueve fechaRef y con ella el
      // asiento de capital inicial).
      const fechaRef = await fechaRefMinima();
      if (fechaRef === null) return null;
      const cfgRow = await db.config.get('cfg');
      const capitalInicial = (cfgRow?.value as { capitalInicial?: number | string } | undefined)?.capitalInicial || 0;
      idsBorrar.add('capitalInicial:cfg');
      poner(generarAsientos(snapshotVacio(capitalInicial), { fechaRef }));

      const generar = (parcial: DatosLibro): Asiento[] => generarAsientos(parcial, { fechaRef });

      // --- 3. Un trabajo por ref (borrar sus asientos y regenerarlos de su fila actual) ---
      for (const r of lista) {
        switch (r.tabla) {
          case 'ventas': {
            const v = fila<Venta>('ventas', r.id);
            idsBorrar.add('venta:' + r.id);
            idsBorrar.add('costo:' + r.id);
            idsBorrar.add('diferenciaCobro:' + r.id);
            // Devoluciones: sus asientos llevan refId de la venta y
            // ids no enumerables si el rastro cambió por sync.
            await borrarPorRefId(r.id, ['venta', 'costo']);
            if (v) poner(generar({ ...snapshotVacio(0), ventas: [v] }));
            break;
          }
          case 'compras': {
            const c = fila<Compra>('compras', r.id);
            idsBorrar.add('compra:' + r.id);
            if (c) poner(generar({ ...snapshotVacio(0), compras: [c] }));
            break;
          }
          case 'capital':
          case 'retiros': {
            // Oleada 2: un movimiento del dueño corregido genera
            // original+reversión+nuevo (ids no enumerables desde la
            // fila si el rastro cambió por sync) y el par «dejar
            // ganancia» asienta como unidad: el ref se expande a su
            // pareja en la otra tabla (escaneo sin índice, tablas
            // pequeñas) y se borra todo asiento de ambas filas y del
            // traspaso antes de regenerar. Fila borrada: sin saber si
            // era mitad de un par, solo la completa lo resuelve.
            const esCapital = r.tabla === 'capital';
            const x = esCapital ? fila<MovCapital>('capital', r.id) : fila<Retiro>('retiros', r.id);
            if (!x) return null;
            idsBorrar.add((esCapital ? 'aporte:' : 'retiro:') + r.id);
            await borrarPorRefId(r.id, ['aporte', 'retiro', 'traspasoGanancia']);
            if (x.traspasoId) {
              const [caps, rets] = await Promise.all([
                db.capital.filter((c) => c.traspasoId === x.traspasoId).toArray(),
                db.retiros.filter((c) => c.traspasoId === x.traspasoId).toArray(),
              ]);
              idsBorrar.add('traspasoGanancia:' + x.traspasoId);
              await borrarPorRefId(x.traspasoId, ['traspasoGanancia']);
              for (const c of caps) {
                idsBorrar.add('aporte:' + c.id);
                await borrarPorRefId(c.id, ['aporte', 'retiro', 'traspasoGanancia']);
              }
              for (const c of rets) {
                idsBorrar.add('retiro:' + c.id);
                await borrarPorRefId(c.id, ['aporte', 'retiro', 'traspasoGanancia']);
              }
              poner(generar({ ...snapshotVacio(0), capital: caps, retiros: rets }));
            } else if (esCapital) {
              poner(generar({ ...snapshotVacio(0), capital: [x as MovCapital] }));
            } else {
              poner(generar({ ...snapshotVacio(0), retiros: [x as Retiro] }));
            }
            break;
          }
          case 'socios': {
            const s = fila<Socio>('socios', r.id);
            idsBorrar.add('aporteInicial:' + r.id);
            if (s) poner(generar({ ...snapshotVacio(0), socios: [s] }));
            break;
          }
          case 'gastos': {
            const g = fila<Gasto>('gastos', r.id);
            idsBorrar.add('gasto:' + r.id);
            if (g) {
              poner(generar({ ...snapshotVacio(0), gastos: [g] }));
              // Su espejo nunca tiene asiento: si por drift lo tenía, se repara.
              if (g.movId) idsBorrar.add('ajusteCaja:' + g.movId);
            } else if (r.movId) {
              // Gasto borrado con espejo conocido: el espejo deja de serlo.
              const mov = (await db.table('movCaja').get(r.movId)) as MovCaja | undefined;
              idsBorrar.add('ajusteCaja:' + r.movId);
              if (mov && !espejosDelLote.has(r.movId)) {
                const espejo = await db.gastos.filter((x) => x.movId === r.movId).first();
                if (!espejo) poner(generar({ ...snapshotVacio(0), movCaja: [mov] }));
              }
            } else {
              // Gasto borrado sin rastro de su espejo: solo la completa
              // sabe si algún movCaja debe reaparecer como ajuste.
              return null;
            }
            break;
          }
          case 'movCaja': {
            const mov = fila<MovCaja>('movCaja', r.id);
            idsBorrar.add('ajusteCaja:' + r.id);
            if (mov) {
              // Espejo si algún gasto del lote lo referencia o si queda un
              // gasto en la BD con ese movId (scan de gastos: sin índice
              // movId; la tabla es pequeña y solo se escanea para este ref).
              // Igual para el abono de un fiado: su espejo nunca tiene
              // asiento de ajuste de caja (su asiento propio es (9)).
              const espejo =
                r.id.startsWith('mc-dev-') ||
                espejosDelLote.has(r.id) ||
                espejosAbonoDelLote.has(r.id) ||
                espejosPagoDelLote.has(r.id) ||
                (await db.pasivos.filter((x) => (x.pagos || []).some((pg) => pg.movId === r.id)).first()) !==
                  undefined ||
                (await db.gastos.filter((x) => x.movId === r.id).first()) !== undefined ||
                (await db.fiados.filter((x) => abonosDeFiado(x).some((a) => a.movId === r.id)).first()) !== undefined;
              if (!espejo) poner(generar({ ...snapshotVacio(0), movCaja: [mov] }));
            }
            break;
          }
          case 'fiados': {
            const f = fila<Fiado>('fiados', r.id);
            // Fiado borrado: sus abonos (y con ellos los ids de sus
            // asientos) se perdieron con él: solo la completa sabe
            // cuáles borrar (mismo criterio que el gasto sin movId).
            if (!f) return null;
            for (const ab of abonosDeFiado(f)) idsBorrar.add('abonoFiado:' + r.id + ':' + ab.id);
            await borrarPorRefId(r.id, ['abonoFiado']);
            poner(generar({ ...snapshotVacio(0), fiados: [f] }));
            break;
          }
          case 'pasivos': {
            const x = fila<Pasivo>('pasivos', r.id);
            // Deuda borrada: sus pagos (y los ids de sus asientos) se
            // perdieron con ella: solo la completa sabe cuáles borrar
            // (mismo criterio que el fiado borrado).
            if (!x) return null;
            await borrarPorRefId(r.id, ['pagoProveedor']);
            poner(generar({ ...snapshotVacio(0), pasivos: [x] }));
            break;
          }
          case 'ajustes': {
            const a = fila<Ajuste>('ajustes', r.id);
            idsBorrar.add('merma:' + r.id);
            idsBorrar.add('sobrante:' + r.id);
            await borrarPorRefId(r.id, ['merma', 'sobrante']);
            if (a) {
              // El sobrante se valora desde su lote origen (compraId 'aj-<id>').
              const lote = await db.lotes
                .where('compraId')
                .equals('aj-' + r.id)
                .first();
              poner(generar({ ...snapshotVacio(0), ajustes: [a], lotes: lote ? [lote] : [] }));
            }
            break;
          }
          case 'lotes': {
            const l = fila<Lote>('lotes', r.id);
            // Lote borrado: su compraId (¿'aj-'?) se perdió con él.
            if (!l) return null;
            if (typeof l.compraId === 'string' && l.compraId.startsWith('aj-')) {
              const ajusteId = l.compraId.slice(3);
              idsBorrar.add('merma:' + ajusteId);
              idsBorrar.add('sobrante:' + ajusteId);
              await borrarPorRefId(ajusteId, ['merma', 'sobrante']);
              const a = (await db.table('ajustes').get(ajusteId)) as Ajuste | undefined;
              if (a) poner(generar({ ...snapshotVacio(0), ajustes: [a], lotes: [l] }));
            }
            break;
          }
          case 'cfg': {
            // Solo dispara el recálculo global del punto 2 (capital inicial).
            break;
          }
        }
      }

      // --- 4. Escritura: borrar lo afectado y reponer solo lo regenerado ---
      if (idsBorrar.size > 0) await db.asientos.bulkDelete([...idsBorrar]);
      const nuevos = [...nuevosPorId.values()];
      if (nuevos.length > 0) await db.asientos.bulkPut(nuevos);
      return db.asientos.count();
    }
  );
}

/**
 * Regenera el libro solo para los refs indicados, con fallback a la
 * completa si la incremental no puede resolver el caso. Devuelve el total
 * de asientos, igual que regenerarAsientos().
 */
export async function regenerarAsientosPorRefs(refs: RefAfectado[]): Promise<number> {
  if (refs.length === 0) return regenerarAsientos();
  try {
    const total = await regenerarPorRefsTx(refs);
    if (total === null) {
      statsRegeneracion.fallback++;
      console.warn(
        'libro diario: regeneración incremental inviable, fallback a completa',
        refs.map((r) => r.tabla + ':' + r.id)
      );
      return regenerarAsientos();
    }
    statsRegeneracion.incremental++;
    return total;
  } catch (e) {
    statsRegeneracion.fallback++;
    console.warn('libro diario: regeneración incremental falló, fallback a completa', e);
    return regenerarAsientos();
  }
}

// ============================================================
// Coalescing / debounce de la regeneración (4.4)
// ============================================================
// La regeneración es idempotente (mismo estado => mismos asientos), pero
// la completa lee todas las tablas fuente. Antes cada
// venta/compra/retiro disparaba una: 3 ventas seguidas eran 3
// reconstrucciones completas. Las peticiones que llegan en la misma
// ventana comparten UNA regeneración; si llega una mientras otra corre,
// se programa otra al terminar (los cambios de en medio no se pierden).
// La ruta de recarga explícita (recarga.ts) sigue usando
// regenerarAsientos() directo: ahí quien llama espera el libro al día.
// P2-B: la ventana acumula además los refs de cada petición; la vuelta
// que dispara el temporizador regenera solo esos refs (incremental) y
// solo cae a la completa si no llega ningún ref o la incremental no puede.
const REGENERACION_DEBOUNCE_MS = 250;

let _promesaProgramada: Promise<number> | null = null;
let _enCurso: Promise<number> | null = null;
let _pedidaDuranteCurso = false;
/** Refs acumulados en la ventana de debounce (un ref por tabla+id). */
const _refsPendientes = new Map<string, RefAfectado>();

function tomarRefsPendientes(): RefAfectado[] {
  const refs = [..._refsPendientes.values()];
  _refsPendientes.clear();
  return refs;
}

function acumularRefs(refs: RefAfectado[]): void {
  for (const r of refs) {
    const k = r.tabla + '\u0000' + r.id;
    const prev = _refsPendientes.get(k);
    if (prev) {
      if (!prev.movId && r.movId) prev.movId = r.movId;
    } else _refsPendientes.set(k, { ...r });
  }
}

/** ¿Hay una regeneración programada (en espera) o en curso? */
export function hayRegeneracionAsientosPendiente(): boolean {
  return _promesaProgramada !== null || _enCurso !== null;
}

/**
 * Programa una regeneración del libro diario, coalescando las peticiones
 * que lleguen dentro de `retrasoMs` en una sola ejecución. Devuelve la
 * promesa compartida de esa ejecución (mismo objeto para todas las
 * peticiones de la ventana). Con `refs`, la ejecución es incremental por
 * esos refs; sin refs, completa e idempotente como antes. Los refs que
 * llegan mientras una regeneración corre se acumulan para la vuelta
 * siguiente (sus peticionarios quedan encadenados a ella).
 */
export function programarRegeneracionAsientos(
  retrasoMs = REGENERACION_DEBOUNCE_MS,
  refs: RefAfectado[] = []
): Promise<number> {
  acumularRefs(refs);
  // Una regeneración en curso ya leerá el estado que haya cuando corra...
  // salvo los cambios que lleguen DESPUÉS de sus lecturas: esos piden
  // otra vuelta al terminar, y sus peticionarios esperan a esa vuelta.
  if (_enCurso) {
    _pedidaDuranteCurso = true;
    return _enCurso.then(
      () => programarRegeneracionAsientos(retrasoMs),
      () => programarRegeneracionAsientos(retrasoMs)
    );
  }
  if (_promesaProgramada) return _promesaProgramada;

  _promesaProgramada = new Promise<number>((resolver, rechazar) => {
    setTimeout(() => {
      _promesaProgramada = null;
      // Los refs se toman al disparar: lo que llegó en la ventana va en esta vuelta.
      const refsPendientes = tomarRefsPendientes();
      _enCurso = refsPendientes.length > 0 ? regenerarAsientosPorRefs(refsPendientes) : regenerarAsientos();
      _enCurso.then(
        (count) => {
          _enCurso = null;
          resolver(count);
          if (_pedidaDuranteCurso) {
            _pedidaDuranteCurso = false;
            // Vuelta extra fire-and-forget: sus peticionarios ya están
            // encadenados a ella desde la rama _enCurso de arriba.
            void programarRegeneracionAsientos(retrasoMs);
          }
        },
        (e) => {
          _enCurso = null;
          rechazar(e);
          if (_pedidaDuranteCurso) {
            _pedidaDuranteCurso = false;
            void programarRegeneracionAsientos(retrasoMs);
          }
        }
      );
    }, retrasoMs);
  });
  return _promesaProgramada;
}
