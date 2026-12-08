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
 * Lo que se aplica desde aquí se anota con `propagar: 0` (nació en otro
 * dispositivo) y viaja igual: así el cambio de un tercer dispositivo sigue su
 * camino. En el que ya lo tenía no modifica nada (misma marca y contenido), así
 * que devolverlo no produce rebotes.
 */
import type Dexie from 'dexie';
import { ES_SYNC, TABLAS_SINCRONIZABLES } from './tipos';
import type { Cambio, Descarte, FilaRemota } from './tipos';
import type { Seguimiento } from './seguimiento';
import { validarFilaRemota } from './validacionRemota';
// C-M3 (lote r16): la validación vive en validacionRemota.ts; se
// re-exporta para que los consumidores (tests, empleados) no cambien.
export { validarFilaRemota, TS_FUTURO_NUEVO_MS, TS_FUTURO_RECONCILIADO_MS } from './validacionRemota';
import { resolverConflictosStock } from '../services/conflictos';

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
}

const clave = (tabla: string, id: string): string => tabla + '\u0000' + id;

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
  if (!ES_SYNC.has(f.tabla) || typeof f.id !== 'string' || !f.id) return false;
  if (f.borrado) return true;
  return typeof f.ts === 'number' && !!f.datos && typeof f.datos === 'object';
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
    cursor && cursorValido(cursor) ? { ...cursor } : { tabla: 0, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
  const filas: FilaRemota[] = [];

  while (filas.length < lote) {
    if (!cur.lapidas) {
      const tabla = TABLAS_SINCRONIZABLES[cur.tabla];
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
            ? { tabla: cur.tabla, ultimoId: null, lapidas: true, ultimoCambioId: 0 }
            : { tabla: cur.tabla + 1, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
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
  for (const tabla of TABLAS_SINCRONIZABLES) total += await db.table(tabla).count();
  const entradas = await db.table<Cambio, number>('cambios').toArray();
  const ultimaPorFila = new Map<string, Cambio>();
  for (const e of entradas) {
    const k = clave(e.tabla, e.registroId);
    const ant = ultimaPorFila.get(k);
    if (!ant || (e.id ?? 0) > (ant.id ?? 0)) ultimaPorFila.set(k, e);
  }
  const porTabla = new Map<string, string[]>();
  for (const e of ultimaPorFila.values()) {
    if (e.tipo !== 'delete') continue;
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
  for (const e of entradas) {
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
  return { filas, hasta };
}

/**
 * W-E2 (mínimo): tras aplicar ventas, comprobar que el contador
 * `cantidadVendida` de cada lote referenciado cubre el consumo total de
 * todas las ventas guardadas (no solo de la venta que acaba de llegar).
 * El LWW por fila puede dejar el contador por debajo del consumo real
 * cuando dos teléfonos venden offline del mismo lote: la fila del lote
 * que pierde se descarta entera y el consumo de la venta ganadora queda
 * sin reflejar. No se corrige el contador aquí (sin el historial de
 * deltas no se sabe cuánto falta: fusionarlo con max/suma inventaría
 * consumo), se avisa para que el usuario lo revise y lo corrija.
 * Un lote que aún no llegó no se puede comprobar y no avisa.
 */
async function avisarConsumosSinCubrir(db: Dexie, ventasAplicadas: FilaRemota[], avisos: string[]): Promise<void> {
  const referenciados = new Set<string>();
  for (const v of ventasAplicadas) {
    const datos = v.datos as Record<string, unknown> | null;
    if (!datos || datos.anulada) continue;
    const items = datos.items;
    if (!Array.isArray(items)) continue;
    for (const it of items as unknown[]) {
      if (!it || typeof it !== 'object' || (it as Record<string, unknown>).anulado) continue;
      const usos = (it as Record<string, unknown>).lotesUsados;
      if (!Array.isArray(usos)) continue;
      for (const u of usos as unknown[]) {
        if (u && typeof u === 'object' && typeof (u as Record<string, unknown>).loteId === 'string') {
          referenciados.add((u as Record<string, unknown>).loteId as string);
        }
      }
    }
  }
  if (referenciados.size === 0) return;
  const ids = [...referenciados];
  const lotes = await db.table('lotes').bulkGet(ids);
  const ventas = (await db.table('ventas').toArray()) as Record<string, unknown>[];
  const usoTotal = new Map<string, number>();
  for (const venta of ventas) {
    if (!venta || venta.anulada) continue;
    const items = venta.items;
    if (!Array.isArray(items)) continue;
    for (const it of items as Record<string, unknown>[]) {
      if (!it || typeof it !== 'object' || it.anulado) continue;
      const usos = it.lotesUsados;
      if (!Array.isArray(usos)) continue;
      for (const u of usos as Record<string, unknown>[]) {
        if (!u || typeof u !== 'object' || typeof u.loteId !== 'string') continue;
        const cant = typeof u.cantidad === 'number' ? u.cantidad : Number(u.cantidad);
        if (!isFinite(cant)) continue;
        usoTotal.set(u.loteId, (usoTotal.get(u.loteId) ?? 0) + cant);
      }
    }
  }
  ids.forEach((id, i) => {
    const lote = lotes[i] as Record<string, unknown> | undefined;
    if (!lote) return; // aún no llegó: no se puede comprobar
    const vendida = typeof lote.cantidadVendida === 'number' ? lote.cantidadVendida : Number(lote.cantidadVendida);
    const usado = usoTotal.get(id) ?? 0;
    if (!isFinite(vendida) || usado <= vendida + 1e-6) return;
    const nombre = typeof lote.productoNombre === 'string' && lote.productoNombre ? lote.productoNombre : id;
    avisos.push(
      `El lote de ${nombre} registra ${vendida} vendidos, pero las ventas suman ${usado}: el stock puede estar sobrevalorado por ventas hechas sin sincronizar en otro teléfono.`
    );
  });
}

/** Aplica filas remotas con la regla de conflicto. Ver cabecera del archivo. */
export async function aplicarRemotas(
  ctx: ContextoSync,
  filas: FilaRemota[],
  origen: string
): Promise<ResultadoAplicar> {
  const { db, seg } = ctx;
  const res: ResultadoAplicar = { aplicados: 0, ignorados: 0, descartes: 0, invalidos: 0, avisos: [], tablas: [] };
  const tocadas = new Set<string>();
  const cambios = db.table<Cambio, number>('cambios');
  const descartes = db.table<Descarte, number>('descartes');
  // Ventas aplicadas en este lote (W-E2): su consumo de lotes se verifica
  // al final, con el estado ya aplicado.
  const ventasAplicadas: FilaRemota[] = [];

  await db.transaction('rw', [...TABLAS_SINCRONIZABLES, 'cambios', 'descartes'], () =>
    seg.sinRegistrar(async () => {
      // Precarga por tabla (3.6): antes cada fila remota costaba un get() +
      // un ultima() secuenciales; ahora son un bulkGet y una consulta por
      // tabla al registro de cambios. Las escrituras siguen siendo por fila
      // porque dependen del resultado del conflicto de cada una.
      // Solo se precargan las filas válidas: una fila de una tabla que no
      // viaja no tiene almacén en esta transacción y su bulkGet la rompería
      // (el bucle las sigue contando como ignoradas, como antes).
      const porTabla = new Map<string, FilaRemota[]>();
      for (const f of filas) {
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

      for (const f of filas) {
        if (!esValida(f)) {
          res.ignorados++;
          continue;
        }
        // Contenido hostil o corrupto: no se aplica; se guarda en
        // `descartes` con motivo 'remoto-invalido' para que quede rastro
        // (1.8). No se ofrece para restaurar desde la UI. W-E3: el
        // descarte dispara además un aviso visible (ver el final de esta
        // función): antes era silencioso y la media operación pasaba
        // desapercibida.
        // W-P3: una fila cuya marca ya está registrada aquí con ese mismo
        // `ts` es reconciliada (ts de fecha propia) y conserva la
        // tolerancia de 24 h; un cambio nuevo solo admite 5 min a futuro.
        const ultPrevia = ultimas.get(clave(f.tabla, f.id));
        const motivoInvalido = validarFilaRemota(f, { reconciliada: ultPrevia?.ts === f.ts });
        if (motivoInvalido) {
          await descartes.add({
            tabla: f.tabla,
            registroId: f.id,
            ts: Date.now(),
            origen,
            motivo: 'remoto-invalido',
            datos: { motivo: motivoInvalido, fila: f },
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
          if (f.tabla === 'ventas') ventasAplicadas.push(f);
          res.aplicados++;
          tocadas.add(f.tabla);
          continue;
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
        if (f.tabla === 'ventas' && !f.borrado) ventasAplicadas.push(f);
        res.aplicados++;
        res.descartes++;
        tocadas.add(f.tabla);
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
      // W-E2 (mínimo): avisar si una venta ganadora referencia lotes cuya
      // cantidadVendida no cubre el consumo total.
      if (ventasAplicadas.length > 0) {
        await avisarConsumosSinCubrir(db, ventasAplicadas, res.avisos);
      }
    })
  );

  // Lote A8: si la sincronización tocó ventas o lotes, el stock pudo
  // cambiar por debajo: re-jugar el FIFO y marcar las ventas en
  // conflicto. Fuera de la transacción (el resolutor escribe con P(),
  // cada marca en su propia transacción). Si falla, la sincronización
  // NO falla: el conflicto se detecta en la próxima visita a la vista.
  if (tocadas.has('ventas') || tocadas.has('lotes')) {
    try {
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

  res.tablas = [...tocadas];
  return res;
}
