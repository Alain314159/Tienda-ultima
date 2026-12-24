/**
 * Una vuelta de sync con la nube y la cuarentena de filas rechazadas
 * (oleada 4: partido de nube.ts, sin cambio de comportamiento).
 */
import { aplicarRemotas, obtenerCambiosDesde, obtenerPaginaEstadoCompleto, CLAVE_EQUIPO_RESUBIDA } from './motor';
import type { ContextoSync, CursorEstadoCompleto, ResultadoAplicar } from './motor';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { TABLAS_SINCRONIZABLES } from './tipos';
import type { Cambio, Descarte, FilaRemota, RegistroSync } from './tipos';
import { Log } from '../services/logger';
import { ETIQUETAS_TABLAS } from '../tablasDatos';
import { parsearCursor } from '../schemas/frontera';
import {
  CLAVE_ENVIADO,
  CLAVE_TIRADO,
  CLAVE_ESTADO_COMPLETO,
  LOTE_NUBE,
  TIMEOUT_NUBE_MS,
  conTimeout,
  type ClienteNube,
  type ResultadoNube,
  type ResultadoEmpujar,
  type FilaRechazada,
} from './tiposNube';

/** Punto de reanudación del estado completo guardado en syncMeta. */
interface ReanudacionEstadoCompleto {
  hasta: number;
  cursor: CursorEstadoCompleto | null;
}

/**
 * Lee el punto de reanudación de la primera subida, si sigue siendo
 * válido: `hasta` no puede superar el máximo actual (una BD restaurada
 * tiene menos cambios) y el cursor debe tener forma válida. Si no, se
 * descarta y la subida completa empieza de cero.
 */
async function leerReanudacionEstadoCompleto(
  meta: { get(clave: string): Promise<RegistroSync | undefined> },
  maximo: number
): Promise<ReanudacionEstadoCompleto> {
  const guardado = (await meta.get(CLAVE_ESTADO_COMPLETO))?.value as { hasta?: unknown; cursor?: unknown } | undefined;
  const hasta = parsearCursor(guardado?.hasta);
  const cursor = guardado?.cursor as CursorEstadoCompleto | undefined;
  if (
    hasta === null ||
    hasta > maximo ||
    !cursor ||
    typeof cursor !== 'object' ||
    // v2 (2026-12-22): sin versión, el índice de tabla es de la lista
    // anterior a quitar pasivos/auditorias y apuntaría a otra tabla.
    cursor.v !== 2 ||
    !Number.isInteger(cursor.tabla) ||
    cursor.tabla < 0 ||
    cursor.tabla > TABLAS_SINCRONIZABLES.length ||
    (cursor.ultimoId !== null && typeof cursor.ultimoId !== 'string') ||
    typeof cursor.lapidas !== 'boolean' ||
    parsearCursor(cursor.ultimoCambioId) === null
  ) {
    return { hasta: maximo, cursor: null };
  }
  return { hasta, cursor };
}

// ============================================================
// Filas rechazadas por el servidor: cuarentena acotada (oleada 1, punto 1)
// ============================================================
// Antes el cliente llamaba `sync_empujar`, avanzaba el cursor y contaba
// como enviadas también las filas que el servidor había rechazado
// (contenido inválido según la 0005 o tabla no permitida para el rol,
// 0006): el dato quedaba solo en ese teléfono sin aviso y nunca se
// reintentaba. Ahora se consume `sync_empujar_detalle`:
//
// - Lo rechazado NO cuenta como enviado y deja rastro en `descartes`
//   (motivo 'rechazado-servidor', no restaurable: la fila sigue viva
//   aquí, lo que falta es que suba) más un aviso visible.
// - El cursor de subida avanza igual (si se quedara tras la fila mala,
//   cada vuelta reenviaría todo lo posterior y la compactación se
//   atascaría: bucle infinito ante una fila permanentemente inválida).
//   En su lugar la fila entra en CUARENTENA (`syncMeta`): cada vuelta
//   siguiente la reintenta explícitamente (con su versión actual: si
//   el usuario la corrige, sube) hasta MAX_INTENTOS_CUARENTENA veces.
// - Agotados los intentos queda en cuarentena visible (descartes +
//   resumen de sync) y deja de reintentarse: no hay bucle, pero
//   tampoco silencio. Si la fila cambia después, su nueva versión
//   viaja por la vía incremental normal y, si el servidor la acepta,
//   sale de la cuarentena sola.
export const CLAVE_CUARENTENA = 'nube_cuarentena';
export const MAX_INTENTOS_CUARENTENA = 3;
/**
 * Marca en `syncMeta`: una subida perdió contra la nube y la re-bajada
 * desde cero quedó pendiente o se cortó a mitad. Sin la marca, una
 * re-bajada interrumpida dejaba el cursor de bajada a mitad y la
 * siguiente vuelta (ya sin perdidas que detectar) volvía a «al día»
 * sin haber aplicado la ganadora. Con la marca, cada vuelta re-baja
 * desde cero hasta completar una.
 */
export const CLAVE_REBAJADA_PENDIENTE = 'nube_rebajada_pendiente';

export interface EntradaCuarentena {
  tabla: string;
  id: string;
  motivo: string;
  intentos: number;
  /** Marca de la versión rechazada (para no duplicar el descarte). */
  ts: number;
  dispositivo: string;
  desde: number;
}

export type Cuarentena = Record<string, EntradaCuarentena>;
const claveCuarentena = (tabla: string, id: string): string => tabla + '\u0000' + id;

/**
 * Lee la cuarentena persistida en `syncMeta` (saneada: entradas con forma
 * inválida se descartan). Exportada para el estado de pendientes de
 * revisión (`sync/estadoRevision.ts`): el badge persistente cuenta las
 * mismas entradas que el motor reintenta, sin duplicar el parseo.
 */
export async function leerCuarentena(meta: {
  get(clave: string): Promise<RegistroSync | undefined>;
}): Promise<Cuarentena> {
  const v = (await meta.get(CLAVE_CUARENTENA))?.value;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const salida: Cuarentena = {};
  for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
    const entrada = e as Partial<EntradaCuarentena> | null;
    if (
      entrada &&
      typeof entrada.tabla === 'string' &&
      typeof entrada.id === 'string' &&
      typeof entrada.intentos === 'number'
    ) {
      salida[k] = {
        tabla: entrada.tabla,
        id: entrada.id,
        motivo: typeof entrada.motivo === 'string' ? entrada.motivo : '',
        intentos: entrada.intentos,
        ts: typeof entrada.ts === 'number' ? entrada.ts : 0,
        dispositivo: typeof entrada.dispositivo === 'string' ? entrada.dispositivo : '',
        desde: typeof entrada.desde === 'number' ? entrada.desde : Date.now(),
      };
    }
  }
  return salida;
}

export async function unaVueltaSinReintento(
  ctx: ContextoSync,
  cliente: ClienteNube,
  timeoutMs?: number
): Promise<ResultadoNube> {
  const topeMs = timeoutMs ?? TIMEOUT_NUBE_MS;
  const cambios = ctx.db.table<Cambio, number>('cambios');
  const meta = ctx.db.table<RegistroSync, string>('syncMeta');
  const res: ResultadoNube = {
    enviado: 0,
    rechazados: 0,
    perdidas: 0,
    invalidos: 0,
    enCuarentena: 0,
    aplicados: 0,
    ignorados: 0,
    descartes: 0,
    avisos: [],
    tablas: [],
    refs: [],
  };
  const tocadas = new Set<string>();
  const cuarentena = await leerCuarentena(meta);
  /** Filas ya intentadas en esta vuelta (no contar dos veces el intento). */
  const intentadas = new Set<string>();

  /**
   * Sube un lote consumiendo el detalle: lo rechazado no cuenta como
   * enviado, entra en cuarentena con rastro en descartes y aviso; lo
   * aceptado que estaba en cuarentena sale de ella.
   */
  const empujarLote = async (filas: FilaRemota[]): Promise<void> => {
    if (filas.length === 0) return;
    // H-E5: cada empujar con su propio tope (el cliente real ya lo trae
    // en `clienteNubeDe`, pero aquí se cubre también cualquier cliente
    // inyectado: una petición colgada no puede matar la vuelta).
    const bruto = await conTimeout(cliente.empujar(filas), topeMs, 'nube: empujar');
    const detalle: ResultadoEmpujar = typeof bruto === 'number' ? { aceptadas: bruto, rechazadas: [] } : bruto;
    const rechazadas = new Map<string, FilaRechazada>();
    for (const r of detalle.rechazadas ?? []) {
      if (r && typeof r.tabla === 'string' && typeof r.id === 'string') {
        rechazadas.set(claveCuarentena(r.tabla, r.id), r);
      }
    }
    for (const f of filas) {
      const k = claveCuarentena(f.tabla, f.id);
      intentadas.add(k);
      const rechazo = rechazadas.get(k);
      if (!rechazo) {
        if (cuarentena[k]) delete cuarentena[k];
        continue;
      }
      res.rechazados++;
      const previa = cuarentena[k];
      const intentos = (previa?.intentos ?? 0) + 1;
      cuarentena[k] = {
        tabla: f.tabla,
        id: f.id,
        motivo: rechazo.motivo || 'rechazada por el servidor',
        intentos,
        ts: f.ts,
        dispositivo: f.dispositivo,
        desde: previa?.desde ?? Date.now(),
      };
      // Rastro en descartes, una vez por versión rechazada (no en cada
      // reintento de la misma versión: inundaría el listado).
      if (!previa || previa.ts !== f.ts) {
        await ctx.db.table<Descarte, number>('descartes').add({
          tabla: f.tabla,
          registroId: f.id,
          ts: Date.now(),
          origen: 'nube',
          motivo: 'rechazado-servidor',
          datos: { motivo: rechazo.motivo, fila: f },
        });
        res.descartes++;
      }
      if (intentos >= MAX_INTENTOS_CUARENTENA) {
        // El motivo crudo del servidor queda en el rastro de descartes,
        // no en la superficie: el aviso dice qué no subió, dónde sigue
        // y dónde mirarlo (frente 41).
        res.avisos.push(
          `Algo de ${ETIQUETAS_TABLAS[f.tabla] ?? 'tus datos'} no ha subido a la nube después de ${intentos} intentos. Sigue en este teléfono; la nube no lo tiene. Míralo en «Nube y sincronización».`
        );
      } else if (!previa) {
        res.avisos.push(
          `Algo de ${ETIQUETAS_TABLAS[f.tabla] ?? 'tus datos'} no subió a la nube. Sigue guardado en este teléfono y se reintentará solo.`
        );
      }
    }
    // Lo que ni se aceptó ni se rechazó perdió el LWW contra la nube
    // (versión más nueva ya guardada, o la misma): NO cuenta como
    // enviado. Antes se contaba (`filas - rechazadas`) y el cursor de
    // subida avanzaba sobre una fila que la nube nunca guardó; como el
    // cursor de bajada ya había pasado la versión ganadora, este
    // teléfono se quedaba con la versión perdedora para siempre y la
    // vuelta se marcaba completa («Al día» divergiendo). Ahora se
    // cuentan como perdidas y la bajada de esta misma vuelta re-baja
    // desde cero para aplicar la ganadora (ver paso 2).
    const aceptadas = Math.max(0, Math.min(detalle.aceptadas || 0, filas.length - rechazadas.size));
    res.enviado += aceptadas;
    res.perdidas += filas.length - rechazadas.size - aceptadas;
  };

  // Oleada 1 punto 6: si las cuentas se reactivaron y quedaron filas de
  // equipo sin viajar, la primera vuelta re-sube el estado completo
  // (el cursor había avanzado sobre ellas mientras dormían).
  if (CUENTAS_EMPLEADOS_ACTIVO && (await meta.get(CLAVE_EQUIPO_RESUBIDA))?.value) {
    await meta.delete(CLAVE_ENVIADO);
    await meta.delete(CLAVE_ESTADO_COMPLETO);
    await meta.delete(CLAVE_EQUIPO_RESUBIDA);
  }

  // 1. Subir. La primera vez va todo (también lo anterior al registro de cambios);
  //    después solo lo nuevo. Lo que llegó de la nube no vuelve a subir.
  const guardado = (await meta.get(CLAVE_ENVIADO))?.value;
  const enviado = typeof guardado === 'number' ? guardado : -1;
  const maximo = (await cambios.orderBy('id').last())?.id ?? 0;
  if (enviado < 0 || maximo > enviado) {
    if (enviado < 0) {
      // Primera subida: estado completo paginado y reanudable (P2-B).
      // Antes se cargaba entero en un array (obtenerEstadoCompleto) y se
      // troceaba al enviar; ahora cada página se lee y se sube sin tener
      // el negocio entero en memoria. Tras cada página confirmada se
      // guarda el punto en syncMeta: si la vuelta se interrumpe (apagón,
      // red), la siguiente retoma ahí sin reenviar lo ya subido. El
      // `hasta` es el del primer intento: lo que nazca después viaja por
      // la vía incremental de la próxima vuelta, no se pierde.
      const reanudar = await leerReanudacionEstadoCompleto(meta, maximo);
      let cursor: CursorEstadoCompleto | null = reanudar.cursor;
      const hasta = reanudar.hasta;
      for (;;) {
        const pagina = await obtenerPaginaEstadoCompleto(ctx, cursor, LOTE_NUBE);
        await empujarLote(pagina.filas);
        cursor = pagina.siguiente;
        if (!cursor) break;
        await meta.put({ clave: CLAVE_ESTADO_COMPLETO, value: { hasta, cursor } });
      }
      await meta.delete(CLAVE_ESTADO_COMPLETO);
      await meta.put({ clave: CLAVE_ENVIADO, value: hasta });
    } else {
      const { filas, hasta } = await obtenerCambiosDesde(ctx, enviado, { sinOrigen: 'nube' });
      for (let i = 0; i < filas.length; i += LOTE_NUBE) {
        await empujarLote(filas.slice(i, i + LOTE_NUBE));
      }
      await meta.put({ clave: CLAVE_ENVIADO, value: hasta });
    }
  }

  // 1b. Reintento acotado de la cuarentena (oleada 1, punto 1): las
  // filas rechazadas que no se intentaron ya en esta vuelta y aún no
  // agotaron sus intentos se reenvían con su versión actual.
  const reintentos: FilaRemota[] = [];
  for (const entrada of Object.values(cuarentena)) {
    const k = claveCuarentena(entrada.tabla, entrada.id);
    if (intentadas.has(k) || entrada.intentos >= MAX_INTENTOS_CUARENTENA) continue;
    const viva = (await ctx.db.table(entrada.tabla).get(entrada.id)) as Record<string, unknown> | undefined;
    const ult = await ctx.seg.ultima(entrada.tabla, entrada.id);
    reintentos.push(
      viva
        ? {
            tabla: entrada.tabla,
            id: entrada.id,
            datos: viva,
            borrado: false,
            ts: ult?.tipo === 'put' ? ult.ts : entrada.ts,
            dispositivo: ult?.tipo === 'put' ? ult.dispositivo : entrada.dispositivo,
          }
        : {
            tabla: entrada.tabla,
            id: entrada.id,
            datos: null,
            borrado: true,
            ts: ult?.ts ?? entrada.ts,
            dispositivo: ult?.dispositivo ?? entrada.dispositivo,
          }
    );
  }
  for (let i = 0; i < reintentos.length; i += LOTE_NUBE) {
    await empujarLote(reintentos.slice(i, i + LOTE_NUBE));
  }
  res.enCuarentena = Object.keys(cuarentena).length;
  if (res.enCuarentena > 0) await meta.put({ clave: CLAVE_CUARENTENA, value: cuarentena });
  else await meta.delete(CLAVE_CUARENTENA);

  // 2. Bajar por ventanas hasta que no quede nada posterior al punto de lectura.
  // Puertas (tanda 1): el cursor guardado y cada `version` se validan.
  // Antes un `version` ausente dejaba `desde = NaN` guardado y la
  // siguiente bajada pedía `desde: NaN` sin bajar nunca más en silencio.
  const leido = (await meta.get(CLAVE_TIRADO))?.value;
  // Con perdidas en la subida, la versión ganadora puede estar tras el
  // cursor de bajada (ya se bajó una vez y luego este teléfono escribió
  // una versión más vieja: reloj atrasado, restauración, edición sin
  // conexión contra una marca mayor). Re-bajar desde cero la aplica
  // (la perdedora queda en descartes) y la vuelta converge; aplicar es
  // idempotente y las lápidas locales siguen mandando sobre copias
  // viejas, así que nada resucita. Sin perdidas, el cursor manda como
  // siempre: el coste completo solo se paga cuando hubo divergencia.
  const rebajadaPendiente = res.perdidas > 0 || !!(await meta.get(CLAVE_REBAJADA_PENDIENTE))?.value;
  if (res.perdidas > 0) await meta.put({ clave: CLAVE_REBAJADA_PENDIENTE, value: 1 });
  let desde = rebajadaPendiente ? 0 : (parsearCursor(leido) ?? 0);
  if (res.perdidas > 0) {
    res.avisos.push(
      res.perdidas === 1
        ? 'Una versión de este teléfono perdió contra una más nueva de la nube: se bajó la ganadora y la tuya quedó guardada en versiones que perdieron.'
        : `${res.perdidas} versiones de este teléfono perdieron contra versiones más nuevas de la nube: se bajaron las ganadoras y las tuyas quedaron guardadas en versiones que perdieron.`
    );
  }
  for (;;) {
    const traidas = await conTimeout(cliente.tirar(desde, LOTE_NUBE), topeMs, 'nube: tirar');
    if (!Array.isArray(traidas)) throw new Error('nube: respuesta de bajada inválida (no es una lista)');
    if (traidas.length === 0) break;
    const r: ResultadoAplicar = await aplicarRemotas(ctx, traidas, 'nube');
    res.aplicados += r.aplicados;
    res.ignorados += r.ignorados;
    res.descartes += r.descartes;
    res.invalidos += r.invalidos;
    res.avisos.push(...r.avisos);
    for (const tabla of r.tablas) tocadas.add(tabla);
    res.refs.push(...r.refs);
    const versiones = traidas
      .map((f) => parsearCursor(f && typeof f === 'object' ? (f as { version?: unknown }).version : undefined))
      .filter((v): v is number => v !== null);
    const nuevoDesde = versiones.length ? Math.max(...versiones) : null;
    if (nuevoDesde === null || nuevoDesde <= desde) {
      // Ventana sin cursor válido o sin avance: lo aplicado queda, pero
      // no se guarda basura ni se repite la misma ventana en bucle. Si
      // era la última ventana parcial se termina; si venía llena, es un
      // servidor roto y se dice en voz alta para reintentar después.
      if (traidas.length < LOTE_NUBE) break;
      throw new Error('nube: cursor de bajada inválido (version ausente o sin avance)');
    }
    desde = nuevoDesde;
    await meta.put({ clave: CLAVE_TIRADO, value: desde });
    if (traidas.length < LOTE_NUBE) break;
  }
  res.tablas = [...tocadas];
  // Re-bajada completada entera: la marca cae. Si la bajada se cortó
  // (excepción arriba), la marca queda y la próxima vuelta repite.
  if (rebajadaPendiente) await meta.delete(CLAVE_REBAJADA_PENDIENTE);

  // 3. Compactar el registro de cambios hasta lo ya subido (3.5): la tabla
  // `cambios` crecía sin límite porque nadie llamaba a compactar().
  // Solo se compacta hasta el cursor de subida, nunca más allá: lo que aún
  // no se subió debe seguir ahí. Si compactar falla, la vuelta sigue siendo
  // correcta; solo se deja constancia. Las filas en cuarentena no
  // dependen de `cambios` para reintentarse (la cuarentena guarda su
  // marca y la fila viva se lee de su tabla), así que compactar no las
  // pierde.
  try {
    const enviadoFinal = parsearCursor((await meta.get(CLAVE_ENVIADO))?.value);
    if (enviadoFinal !== null && enviadoFinal > 0) {
      await ctx.seg.compactar(enviadoFinal);
    }
  } catch (e) {
    Log.warn('nube: compactar tras sync falló', e);
  }
  return res;
}
