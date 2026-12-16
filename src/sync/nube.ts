/**
 * Transporte de nube (Supabase) sobre el mismo motor que el WiFi directo.
 *
 * Sube lo que nació en este teléfono o llegó por WiFi, y baja lo nuevo de la
 * cuenta. En la nube cada fila se guarda una vez por usuario con su marca
 * `(ts, dispositivo)`; una función SQL aplica allí la misma regla «gana la más
 * nueva», así que dos teléfonos que escribieron sin conexión acaban iguales.
 *
 * El acceso es con Google o con correo y contraseña. En la app instalada
 * el acceso con Google se abre en el navegador del teléfono y vuelve por
 * un enlace profundo (`tiendapro://auth`).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { App as CapApp } from '@capacitor/app';
import { aplicarRemotas, obtenerCambiosDesde, obtenerPaginaEstadoCompleto, CLAVE_EQUIPO_RESUBIDA } from './motor';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { nombreCanalEncuentro, nombreCanalSala } from './salaWifi';
import type { ContextoSync, CursorEstadoCompleto, ResultadoAplicar } from './motor';
import { CLAVE_PUBLICA_NUBE, ENLACE_DE_REGRESO, URL_NUBE } from './config';
import { TABLAS_SINCRONIZABLES } from './tipos';
import type { Cambio, Descarte, FilaRemota, RegistroSync } from './tipos';
import type { SenalWifi } from './webrtc';
import type { Venta } from '../types';
import { Log } from '../services/logger';
// Oleada 3: estático — backupFolder ya estaba en el grafo inicial
// (App.vue/autosave/useBackupStore lo importan estático), así que el
// import() dinámico era inefectivo (warning INEFFECTIVE_DYNAMIC_IMPORT).
import { BackupFolder } from '../services/backupFolder';
import { reintentarConBackoff, esErrorTransitorio, esSesionInvalida, mensajeDe } from './reintentos';
import type { OpcionesReintento } from './reintentos';
// C-M3 (lote r16): los reintentos viven en reintentos.ts; se
// re-exportan para que los consumidores (tests) no cambien.
export { reintentarConBackoff, esErrorTransitorio, esSesionInvalida, mensajeDe } from './reintentos';
export type { OpcionesReintento } from './reintentos';

/** Punto local hasta el que ya se subió (`cambios.id`) y punto de la nube hasta el que se leyó. */
export const CLAVE_ENVIADO = 'nube_enviado_hasta';
export const CLAVE_TIRADO = 'nube_tirado_desde';
/** Punto de reanudación de la primera subida (estado completo paginado, P2-B): `{ hasta, cursor }`. */
export const CLAVE_ESTADO_COMPLETO = 'nube_estado_completo';
export const LOTE_NUBE = 500;

export interface FilaNube extends FilaRemota {
  version: number;
}

/** Una fila que el servidor rechazó al subir (migración 0006). */
export interface FilaRechazada {
  tabla: string;
  id: string;
  motivo: string;
}

/** Resultado de subir un lote: aceptadas + rechazadas con motivo. */
export interface ResultadoEmpujar {
  aceptadas: number;
  rechazadas: FilaRechazada[];
}

/**
 * Lo mínimo que se le pide a la nube; las pruebas usan una versión en
 * memoria. `empujar` devuelve el detalle (aceptadas/rechazadas, oleada
 * 1 punto 1); un número suelto se acepta por compatibilidad con
 * clientes viejos y significa «aceptadas, sin detalle de rechazos».
 */
export interface ClienteNube {
  empujar(filas: FilaRemota[]): Promise<ResultadoEmpujar | number>;
  tirar(desde: number, limite: number): Promise<FilaNube[]>;
}

/**
 * Tope de cada petición a la nube (H-E5): 30 s. `fetch` no tiene timeout
 * por defecto y `.rpc()` es POST, así que una petición colgada (conexión
 * abierta sin bytes, lo normal con datos móviles intermitentes en Cuba)
 * dejaba la sync muerta para siempre: `sincronizando` en true, `enCurso`
 * sin resolverse y cada sync posterior uniéndose a la misma promesa
 * colgada. El error de timeout se clasifica como transitorio
 * (`esErrorTransitorio`) y entra en el backoff existente; al agotar los
 * intentos, `sincronizarNube` libera `enCurso` (`.finally`) y
 * `useNubeStore` pone `estado='error'` con el toast de reintento (3.2).
 */
export const TIMEOUT_NUBE_MS = 30_000;

/**
 * Corre `promesa` con tope: si no resuelve en `ms`, rechaza con un error
 * `TimeoutError` (mensaje con «timeout», que `esErrorTransitorio`
 * reconoce). La promesa original sigue su curso por debajo, pero el que
 * la espera ya no queda colgado.
 */
export function conTimeout<T>(promesa: PromiseLike<T>, ms: number, etiqueta: string): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => {
      const e = new Error(etiqueta + ': timeout a los ' + ms + ' ms');
      e.name = 'TimeoutError';
      rechazar(e);
    }, ms);
  });
  return Promise.race([promesa, tope]).finally(() => {
    if (temporizador !== undefined) clearTimeout(temporizador);
  });
}

export interface ResultadoNube {
  enviado: number;
  /** Filas que el servidor rechazó en esta vuelta (no cuentan como enviadas). */
  rechazados: number;
  /** Filas en cuarentena tras esta vuelta (rechazadas sin subir aún). */
  enCuarentena: number;
  aplicados: number;
  ignorados: number;
  descartes: number;
  /** Avisos de aplicarRemotas (W-E2, W-E3): el store los muestra. */
  avisos: string[];
  tablas: string[];
}

export interface SesionNube {
  correo: string | null;
}

let enCurso: Promise<ResultadoNube> | null = null;

/** Sube y baja con el mismo motor del WiFi. Si ya hay otra vuelta en marcha, se une a ella. */
export function sincronizarNube(
  ctx: ContextoSync,
  cliente: ClienteNube,
  opciones: { timeoutMs?: number } = {}
): Promise<ResultadoNube> {
  enCurso ??= unaVuelta(ctx, cliente, opciones.timeoutMs).finally(() => {
    enCurso = null;
  });
  return enCurso;
}

/**
 * Ventas de ESTE teléfono que aún no subieron a la nube (Lote A5,
 * requisito de Alain 2026-12-07: «N ventas en cola, se pasarán solas»).
 *
 * Misma definición que la próxima subida, para que el número no mienta:
 * - Subida incremental (ya se subió alguna vez): ventas distintas con un
 *   cambio `put` posterior al cursor de subida y que no llegó de la nube
 *   (lo que llegó de la nube no vuelve a subir). Si el último cambio de
 *   la venta es un borrado (anulada y ya borrada), no cuenta: esa venta
 *   ya no existe.
 * - Primera subida o re-subida tras vincularse (sin cursor): la subida
 *   completa manda todo el estado local, así que cuentan las ventas
 *   vivas de este dispositivo y las viejas sin dispositivo (creadas
 *   antes de que se guardara la marca). Las del jefe que bajaron por
 *   nube/WiFi llevan su marca, no la de este teléfono.
 */
export async function contarVentasEnCola(ctx: ContextoSync): Promise<number> {
  const { db, seg } = ctx;
  const meta = db.table<RegistroSync, string>('syncMeta');
  const guardado = (await meta.get(CLAVE_ENVIADO))?.value;
  const enviado = typeof guardado === 'number' ? guardado : -1;
  if (enviado < 0) {
    // `ventas` no tiene índice por dispositivo: el filtro recorre la
    // tabla en JS. Es un conteo puntual (arranque, panel, tras sync o
    // tras cobrar), no una consulta por tecla. Cuentan las ventas vivas
    // de este dispositivo Y las viejas sin dispositivo (creadas antes de
    // que se guardara la marca): la primera subida manda todo el estado
    // local, así que esas también suben. Las que bajaron por nube/WiFi
    // llevan la marca de otro teléfono y no cuentan.
    const propias = await db
      .table<Venta, string>('ventas')
      .filter((v) => (!v.dispositivo || v.dispositivo === seg.idDispositivo) && !v.anulada)
      .toArray();
    return propias.length;
  }
  const entradas = await db.table<Cambio, number>('cambios').where('id').above(enviado).toArray();
  const ultima = new Map<string, Cambio>();
  for (const e of entradas) {
    if (e.origen === 'nube') continue;
    const ant = ultima.get(e.registroId);
    if (!ant || (e.id ?? 0) > (ant.id ?? 0)) ultima.set(e.registroId, e);
  }
  let n = 0;
  for (const e of ultima.values()) {
    if (e.tabla === 'ventas' && e.tipo === 'put') n++;
  }
  return n;
}

async function unaVuelta(ctx: ContextoSync, cliente: ClienteNube, timeoutMs?: number): Promise<ResultadoNube> {
  // Reintento con backoff (3.4): un error de red transitorio no aborta la
  // vuelta. Los cursores son reanudables y el push es idempotente en el
  // servidor, así que repetir la vuelta entera es seguro: lo ya subido no
  // se vuelve a subir (el cursor solo avanza al completar el push) y lo ya
  // bajado no se vuelve a bajar (el cursor avanza por ventana).
  return reintentarConBackoff(() => unaVueltaSinReintento(ctx, cliente, timeoutMs), {
    intentos: 3,
    soloSi: esErrorTransitorio,
  });
}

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
  const hasta = guardado?.hasta;
  const cursor = guardado?.cursor as CursorEstadoCompleto | undefined;
  if (
    typeof hasta !== 'number' ||
    hasta < 0 ||
    hasta > maximo ||
    !cursor ||
    typeof cursor !== 'object' ||
    !Number.isInteger(cursor.tabla) ||
    cursor.tabla < 0 ||
    cursor.tabla > TABLAS_SINCRONIZABLES.length ||
    (cursor.ultimoId !== null && typeof cursor.ultimoId !== 'string') ||
    typeof cursor.lapidas !== 'boolean' ||
    typeof cursor.ultimoCambioId !== 'number' ||
    cursor.ultimoCambioId < 0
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

type Cuarentena = Record<string, EntradaCuarentena>;
const claveCuarentena = (tabla: string, id: string): string => tabla + '\u0000' + id;

async function leerCuarentena(meta: { get(clave: string): Promise<RegistroSync | undefined> }): Promise<Cuarentena> {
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

async function unaVueltaSinReintento(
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
    enCuarentena: 0,
    aplicados: 0,
    ignorados: 0,
    descartes: 0,
    avisos: [],
    tablas: [],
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
        res.avisos.push(
          `Una fila de ${f.tabla} fue rechazada por el servidor ${intentos} veces (${rechazo.motivo}) y quedó en cuarentena sin subir: revísala en «Nube y sincronización».`
        );
      } else if (!previa) {
        res.avisos.push(
          `El servidor rechazó una fila de ${f.tabla} (${rechazo.motivo}): no se contó como enviada y se reintentará.`
        );
      }
    }
    res.enviado += filas.length - rechazadas.size;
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
  const leido = (await meta.get(CLAVE_TIRADO))?.value;
  let desde = typeof leido === 'number' ? leido : 0;
  for (;;) {
    const traidas = await conTimeout(cliente.tirar(desde, LOTE_NUBE), topeMs, 'nube: tirar');
    if (traidas.length === 0) break;
    const r: ResultadoAplicar = await aplicarRemotas(ctx, traidas, 'nube');
    res.aplicados += r.aplicados;
    res.ignorados += r.ignorados;
    res.descartes += r.descartes;
    res.avisos.push(...r.avisos);
    for (const tabla of r.tablas) tocadas.add(tabla);
    desde = Math.max(...traidas.map((f) => f.version));
    await meta.put({ clave: CLAVE_TIRADO, value: desde });
    if (traidas.length < LOTE_NUBE) break;
  }
  res.tablas = [...tocadas];

  // 3. Compactar el registro de cambios hasta lo ya subido (3.5): la tabla
  // `cambios` crecía sin límite porque nadie llamaba a compactar().
  // Solo se compacta hasta el cursor de subida, nunca más allá: lo que aún
  // no se subió debe seguir ahí. Si compactar falla, la vuelta sigue siendo
  // correcta; solo se deja constancia. Las filas en cuarentena no
  // dependen de `cambios` para reintentarse (la cuarentena guarda su
  // marca y la fila viva se lee de su tabla), así que compactar no las
  // pierde.
  try {
    const enviadoFinal = (await meta.get(CLAVE_ENVIADO))?.value;
    if (typeof enviadoFinal === 'number' && enviadoFinal > 0) {
      await ctx.seg.compactar(enviadoFinal);
    }
  } catch (e) {
    Log.warn('nube: compactar tras sync falló', e);
  }
  return res;
}

/** Clave de localStorage donde Supabase persiste la sesión de nube. */
export const CLAVE_SESION_NUBE = 'tp-nube-sesion';

/**
 * ¿Hay una sesión de nube guardada en este teléfono? Solo mira si existe
 * la clave, sin comprobarla ni tocar la red: la vuelta de fondo (W-M3)
 * no tiene nada que sincronizar — ni latido que hacer — si nunca se
 * entró con Google en este teléfono.
 */
export function haySesionNubeGuardada(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(CLAVE_SESION_NUBE) !== null;
  } catch {
    return false;
  }
}

let cliente: Promise<SupabaseClient> | null = null;

/** Cliente de Supabase, creado la primera vez que hace falta (no pesa en el arranque). */
export function supabase(): Promise<SupabaseClient> {
  cliente ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL_NUBE, CLAVE_PUBLICA_NUBE, {
      // La sesión DEBE sobrevivir a reinicios de la app: se persiste en
      // localStorage (clave 'tp-nube-sesion') y el cliente refresca el
      // access token solo antes de que caduque. Se dejan explícitos aunque
      // sean los valores por defecto, para que nadie los quite sin saber.
      // SEG-E1: flujo PKCE (no implícito): el regreso trae `?code=` y el
      // intercambio se hace con `exchangeCodeForSession`, sin que ningún
      // token viaje en la URL. Ver `verificarRegresoGoogle`.
      auth: {
        detectSessionInUrl: false,
        storageKey: CLAVE_SESION_NUBE,
        persistSession: true,
        autoRefreshToken: true,
        flowType: 'pkce',
      },
    })
  );
  return cliente;
}

/**
 * Clave de la sesión del cliente secundario de alta de empleados
 * (rediseño login directo 2026-12-07): distinta de la del cliente
 * principal para que las dos sesiones no se pisen.
 */
export const CLAVE_SESION_ALTA_EMPLEADO = 'tp-nube-alta-empleado';

let clienteAlta: Promise<SupabaseClient> | null = null;

/**
 * Cliente SECUNDARIO de Supabase, solo para crear la cuenta de Auth de
 * un empleado (rediseño login directo 2026-12-07, ver ADR-0013): el
 * `signUp` inicia sesión en el cliente que lo hace, así que si el jefe
 * creara la cuenta con el cliente principal, su propia sesión se
 * pisaría con la del empleado. Este cliente tiene su propia
 * `storageKey` (`tp-nube-alta-empleado`) y su sesión se cierra siempre
 * tras crear la cuenta (o cambiar su clave). Nunca se usa para
 * sincronizar ni para entrar: para eso está el principal.
 */
export function supabaseAltaEmpleado(): Promise<SupabaseClient> {
  clienteAlta ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL_NUBE, CLAVE_PUBLICA_NUBE, {
      auth: {
        detectSessionInUrl: false,
        storageKey: CLAVE_SESION_ALTA_EMPLEADO,
        persistSession: true,
        autoRefreshToken: true,
        flowType: 'pkce',
      },
    })
  );
  return clienteAlta;
}

/** El mismo contrato de `ClienteNube` sobre un cliente real de Supabase. */
export function clienteNubeDe(s: SupabaseClient, timeoutMs: number = TIMEOUT_NUBE_MS): ClienteNube {
  return {
    async empujar(filas) {
      // H-E5: el rpc sin tope se quedaba colgado para siempre.
      // Oleada 1 punto 1: se consume `sync_empujar_detalle` (migración
      // 0006) para saber qué filas rechazó el servidor y por qué; antes
      // se contaban como enviadas. Si el proyecto aún no tuviera la
      // 0006 (función inexistente), se cae a `sync_empujar` y el
      // detalle va vacío: comportamiento viejo, documentado, solo
      // hasta aplicar la migración.
      const { data, error } = await conTimeout(s.rpc('sync_empujar_detalle', { filas }), timeoutMs, 'nube: empujar');
      if (error) {
        const codigo = (error as { code?: string }).code ?? '';
        const mensaje = (error as { message?: string }).message ?? '';
        if (codigo === 'PGRST202' || codigo === '42883' || /sync_empujar_detalle/.test(mensaje)) {
          Log.warn('nube: sync_empujar_detalle no existe en el servidor; se usa sync_empujar sin detalle', error);
          const viejo = await conTimeout(s.rpc('sync_empujar', { filas }), timeoutMs, 'nube: empujar');
          if (viejo.error) throw viejo.error;
          return { aceptadas: viejo.data ?? 0, rechazadas: [] };
        }
        throw error;
      }
      const detalle = (data ?? {}) as { aceptadas?: unknown; rechazadas?: unknown };
      return {
        aceptadas: typeof detalle.aceptadas === 'number' ? detalle.aceptadas : 0,
        rechazadas: Array.isArray(detalle.rechazadas)
          ? (detalle.rechazadas as FilaRechazada[]).filter(
              (r) => r && typeof r.tabla === 'string' && typeof r.id === 'string'
            )
          : [],
      };
    },
    async tirar(desde, limite) {
      const { data, error } = await conTimeout(s.rpc('sync_tirar', { desde, limite }), timeoutMs, 'nube: tirar');
      if (error) throw error;
      // La nube devuelve cada fila de `sync_registros` con el id en
      // `registro_id` (migración 0001: `sync_tirar` es `select * from
      // sync_registros`); el cliente espera `id` (`FilaRemota`, y
      // `esValida` descarta la fila sin él). Sin este mapeo la bajada
      // ignoraba TODAS las filas en silencio y ningún segundo
      // dispositivo podía descargar nada. Se conserva el resto de
      // campos, incluido `version` (cursor de bajada). Si la fila ya
      // trae `id`, se respeta.
      const filas = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
      return filas.map((f) => ({ ...f, id: f.registro_id ?? f.id })) as FilaNube[];
    },
  };
}

function sesionDe(s: SupabaseClient): Promise<SesionNube | null> {
  // H-E5: `getSession` también puede colgarse (refresh por red): con tope.
  return conTimeout(
    s.auth.getSession().then(({ data }) => (data.session?.user ? { correo: data.session.user.email ?? null } : null)),
    TIMEOUT_NUBE_MS,
    'nube: getSession'
  );
}

// ============================================================
// Señalización WiFi por Realtime Broadcast (sin tabla ni migración)
// ============================================================
// Decisión: Broadcast y no una tabla. El intercambio de oferta/respuesta
// es efímero (dura segundos) y no necesita guardarse: un canal Broadcast
// por sala basta, no hace falta migración ni RLS, y no se escribe nada
// en la base de datos. Por el canal solo viajan las descripciones SDP;
// los datos de la tienda siguen yendo directos entre los teléfonos por
// WebRTC.
//
// Oleada 1, punto 4 (cierra SEG-P1): el código de 6 dígitos ya NO es el
// nombre del canal. La sala tiene un id largo y aleatorio (128 bits) y
// su canal es `tp-wifi-sala-<id>`. Quien se une tecleando el código
// entra primero al canal de encuentro `tp-wifi-encuentro-<huella del
// código>`, donde el creador anuncia el id de sala CIFRADO con clave
// derivada del código (PBKDF2-SHA256 600k + AES-256-GCM, salaWifi.ts):
// capturar el anuncio no permite adivinar el código sin fuerza bruta
// con 600k iteraciones por intento, y adivinarlo en línea exige entrar
// canal a canal esperando respuesta (la sala vive 5 min y el anuncio
// se sirve un número acotado de veces). El QR sigue sin internet y no
// pasa por Broadcast. El handshake `auth` del canal WebRTC (3
// intentos, muerte del código) sigue siendo obligatorio además.
// Compatibilidad: una versión vieja busca la sala en `tp-wifi-<código>`
// y no encontrará a una nueva por código (ni al revés); entre versiones
// distintas el emparejamiento por código falla con «sala no
// encontrada» y queda el QR, que no depende de la sala. Ver
// docs/SEGURIDAD.md, «Sincronización por WiFi (Broadcast)».
//
// No hace falta haber entrado con Google: los canales se abren con la
// clave publicable. Si Realtime está desactivado en el proyecto o no
// hay internet, la suscripción falla y la app avisa que se use el QR en
// su lugar (ver SyncWifi.vue).
const EVENTOS_SENAL_WIFI = ['pide-oferta', 'oferta', 'respuesta', 'pide-anuncio', 'anuncio'] as const;

/**
 * Canal Broadcast con ese nombre. Lanza `senal-no-disponible` si no se
 * puede suscribir (sin internet, Realtime desactivado…). El
 * `clienteSupabase` opcional es solo para las pruebas.
 */
async function canalBroadcast(nombre: string, clienteSupabase?: SupabaseClient): Promise<SenalWifi> {
  const s = clienteSupabase ?? (await supabase());
  const canal = s.channel(nombre, { config: { broadcast: { self: false } } });
  let receptor: ((evento: string, datos: Record<string, unknown>) => void) | null = null;
  for (const evento of EVENTOS_SENAL_WIFI) {
    canal.on('broadcast', { event: evento }, (mensaje) => {
      receptor?.(evento, (mensaje.payload ?? {}) as Record<string, unknown>);
    });
  }
  // subscribe() no devuelve promesa: avisa por callback. Si no se suscribe
  // en 15 s, la sala no sirve.
  const estado = await new Promise<string>((resolver) => {
    const tope = setTimeout(() => resolver('TIMED_OUT'), 15_000);
    canal.subscribe((status) => {
      clearTimeout(tope);
      resolver(status);
    });
  });
  if (estado !== 'SUBSCRIBED') {
    await canal.unsubscribe().catch(() => undefined);
    throw new Error('senal-no-disponible');
  }
  return {
    enviar(evento, datos) {
      void canal.send({ type: 'broadcast', event: evento, payload: datos }).catch(() => undefined);
    },
    alRecibir(fn) {
      receptor = fn;
    },
    cerrar() {
      void canal.unsubscribe().catch(() => undefined);
    },
  };
}

/**
 * Canal de la SALA WiFi (oleada 1, punto 4): el nombre lleva el id de
 * sala largo y aleatorio (128 bits, `salaWifi.ts`), NO el código de 6
 * dígitos. Quien no conoce el id no puede ni encontrar el canal.
 */
export async function canalSenalWifi(idSala: string, clienteSupabase?: SupabaseClient): Promise<SenalWifi> {
  return canalBroadcast(nombreCanalSala(idSala), clienteSupabase);
}

/**
 * Canal de ENCUENTRO (oleada 1, punto 4): por donde quien se une con
 * el código de 6 dígitos pide el anuncio cifrado del id de sala. El
 * nombre es la huella SHA-256 del código, no el código; el id viaja
 * cifrado con clave derivada del código (PBKDF2 600k + AES-256-GCM,
 * ver `salaWifi.ts` y `webrtc.ts`).
 */
export async function canalEncuentroWifi(codigo: string, clienteSupabase?: SupabaseClient): Promise<SenalWifi> {
  return canalBroadcast(await nombreCanalEncuentro(codigo), clienteSupabase);
}

export async function sesionNube(): Promise<SesionNube | null> {
  return sesionDe(await supabase());
}

/**
 * Resultado de restaurar la sesión al arrancar.
 * - `sesion`: hay sesión válida (restaurada del almacenamiento o refrescada).
 * - `sin-sesion`: nunca se entró con Google (o se cerró sesión): nada que restaurar.
 * - `transitorio`: no se pudo comprobar (sin red, servidor caído…): la sesión
 *   NO se cierra; se reintenta más tarde. Un fallo de refresh no desconecta.
 * - `invalida`: Supabase dice explícitamente que el refresh token no vale
 *   (revocado/caducado): solo entonces se cierra la sesión y hay que volver
 *   a entrar con Google.
 */
export type ResultadoRestaurar =
  { sesion: SesionNube } | { error: 'sin-sesion' } | { error: 'transitorio' } | { error: 'invalida' };

/**
 * Restaura la sesión guardada al arrancar la app. Lee la sesión persistida
 * (`tp-nube-sesion` en localStorage); si el access token caducó, el cliente
 * la refresca solo con el refresh token. Ante un fallo transitorio reintenta
 * con backoff y NO cierra la sesión; solo la cierra si Supabase dice que el
 * refresh token es inválido. Se llama una vez al arrancar (App.vue) y la
 * sync de fondo la reintenta mientras siga pendiente.
 */
export async function restaurarSesionNube(
  clienteSupabase?: SupabaseClient,
  opciones: OpcionesReintento = {}
): Promise<ResultadoRestaurar> {
  // REN-P2 (lote r9): sin cliente inyectado (tests) y sin sesión guardada
  // en localStorage, NO se importa el cliente de Supabase (226 KB): no
  // hay nada que restaurar — getSession devolvería «sin sesión» igual.
  // El arranque en frío de un teléfono que nunca entró a la nube no
  // descarga supabase-vendor. Con sesión guardada sí se importa: el
  // cliente la refresca si el token caducó.
  if (!clienteSupabase && !haySesionNubeGuardada()) return { error: 'sin-sesion' };
  const s = clienteSupabase ?? (await supabase());
  // Nota: no se usa sesionDe() aquí porque traga el error de getSession y
  // un refresh fallido parecería «sin sesión». Se lee { data, error } para
  // distinguir «sin sesión», «fallo transitorio» y «sesión inválida».
  let resultado: Awaited<ReturnType<SupabaseClient['auth']['getSession']>>;
  try {
    // H-E5: `getSession` con tope dentro del backoff: un refresh colgado
    // reintenta en vez de dejar la restauración de sesión muerta.
    resultado = await reintentarConBackoff(
      () => conTimeout(s.auth.getSession(), opciones.timeoutMs ?? TIMEOUT_NUBE_MS, 'nube: getSession'),
      {
        intentos: opciones.intentos ?? 3,
        esperaBaseMs: opciones.esperaBaseMs ?? 1000,
        esperar: opciones.esperar,
        soloSi: esErrorTransitorio,
      }
    );
  } catch (e) {
    if (esSesionInvalida(e)) {
      await cerrarSesionLocal(s);
      return { error: 'invalida' };
    }
    Log.warn('nube: no se pudo restaurar la sesión (se reintentará)', e);
    return { error: 'transitorio' };
  }
  const { data, error } = resultado;
  if (error) {
    if (esSesionInvalida(error)) {
      await cerrarSesionLocal(s);
      return { error: 'invalida' };
    }
    Log.warn('nube: getSession devolvió error (se reintentará)', error);
    return { error: 'transitorio' };
  }
  if (!data.session?.user) return { error: 'sin-sesion' };
  return { sesion: { correo: data.session.user.email ?? null } };
}

/** Cierra la sesión en el cliente sin tocar la BD (best-effort: nunca lanza). */
async function cerrarSesionLocal(s: SupabaseClient): Promise<void> {
  try {
    await s.auth.signOut();
  } catch (e) {
    Log.warn('nube: signOut al invalidar la sesión falló', e);
  }
}

/** Si el proyecto ya tiene Google conectado; sin eso el acceso con Google no funciona. */
export async function googleListo(): Promise<boolean> {
  try {
    // H-E5: el fetch sin tope se quedaba colgado como el resto.
    const r = await fetch(`${URL_NUBE}/auth/v1/settings`, {
      headers: { apikey: CLAVE_PUBLICA_NUBE, Authorization: `Bearer ${CLAVE_PUBLICA_NUBE}` },
      signal: AbortSignal.timeout(TIMEOUT_NUBE_MS),
    });
    if (!r.ok) return false;
    const datos = (await r.json()) as { external?: { google?: boolean } };
    return datos.external?.google === true;
  } catch {
    return false;
  }
}

/**
 * El error de entrar con correo, ya en español. `invalid_credentials` es
 * correo o clave incorrectos; un fallo de red es «sin internet»; el resto
 * es un fallo genérico sin detalles técnicos (el original queda en el log
 * de quien llama).
 */
/** ¿Es este error «credenciales incorrectas» de Supabase Auth? */
export function esCredencialesInvalidas(e: unknown): boolean {
  const o = (e ?? {}) as Record<string, unknown>;
  const codigo = typeof o.code === 'string' ? o.code : typeof o.error_code === 'string' ? o.error_code : '';
  return codigo === 'invalid_credentials' || /invalid login credentials/i.test(mensajeDe(e));
}

export function mensajeErrorEntrarCorreo(e: unknown): string {
  if (esCredencialesInvalidas(e)) {
    return 'Correo o clave incorrectos. Revisa el correo y la clave e inténtalo de nuevo.';
  }
  if (esErrorTransitorio(e)) {
    return 'Sin conexión a internet. Revisa la conexión e inténtalo de nuevo.';
  }
  return 'No se pudo entrar. Inténtalo de nuevo.';
}

/**
 * Entra con correo y contraseña (Lote A2, Hito 4). La cuenta la crea el
 * jefe (Corrección 1): NO hay auto-registro en la app; aquí solo se
 * entra con una cuenta que ya existe. (Rediseño login directo
 * 2026-12-07, ver ADR-0013: la cuenta del empleado la crea el jefe
 * con `crearCuentaEmpleadoNube`, y el empleado entra con ella por
 * `entrarEmpleadoNube` en `src/services/sesionEmpleado.ts`.)
 *
 * Reutiliza el mismo cliente PKCE de `supabase()` y la misma sesión
 * persistida (`tp-nube-sesion`) que el acceso con Google: una sola sesión,
 * no dos. El proveedor Email ya está habilitado en el proyecto con la
 * confirmación desactivada (A0), así que el login funciona sin más pasos.
 * El `clienteSupabase` opcional es solo para las pruebas.
 */
export async function entrarConCorreo(
  correo: string,
  clave: string,
  clienteSupabase?: SupabaseClient
): Promise<SesionNube> {
  const correoLimpio = correo.trim();
  if (!correoLimpio || !clave) {
    throw new Error('Escribe el correo y la clave.');
  }
  const s = clienteSupabase ?? (await supabase());
  let resultado: Awaited<ReturnType<SupabaseClient['auth']['signInWithPassword']>>;
  try {
    resultado = await s.auth.signInWithPassword({ email: correoLimpio, password: clave });
  } catch (e) {
    Log.warn('nube: entrar con correo falló (red)', e);
    throw new Error(mensajeErrorEntrarCorreo(e));
  }
  const { data, error } = resultado;
  if (error) {
    Log.warn('nube: entrar con correo falló', error.message);
    throw new Error(mensajeErrorEntrarCorreo(error));
  }
  return { correo: data.session?.user?.email ?? data.user?.email ?? null };
}

/** Abre el acceso con Google en el navegador del teléfono; el regreso llega por `alVolverDeGoogle`. */
export async function entrarConGoogle(): Promise<void> {
  const s = await supabase();
  // state/nonce anti-CSRF (1.6): se genera al iniciar el flujo y se verifica
  // al volver; sin flujo iniciado no se acepta ningún token. Se pasa a
  // Google como parámetro de la URL de autorización.
  const state = iniciarFlujoAuth();
  const { data, error } = await s.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: ENLACE_DE_REGRESO, skipBrowserRedirect: true, queryParams: { state } },
  });
  if (error) {
    limpiarEstadoAuth();
    throw error;
  }
  if (!data.url) {
    limpiarEstadoAuth();
    throw new Error('sin-url');
  }
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url: data.url });
}

// ============================================================
// state/nonce del flujo de Google (1.6, endurecido P1-B; PKCE en SEG-E1)
// ============================================================
// El regreso `tiendapro://auth` aceptaba cualquier access_token/
// refresh_token sin comprobar nada: una app o enlace malicioso podía
// vincular la cuenta del atacante. El flujo deja un `state` aleatorio
// guardado (localStorage: la app pasa a segundo plano mientras el
// navegador está abierto) y al volver solo se acepta el regreso si hay un
// flujo iniciado y vigente Y la URL trae el mismo `state` guardado.
// El state es de un solo uso y caduca a los 10 minutos. Fail-closed:
// sin state en la URL, o con uno distinto, el regreso se rechaza.
//
// SEG-E1: el flujo es PKCE (`flowType: 'pkce'` en createClient): el
// regreso trae `?code=` y la sesión se obtiene con
// `exchangeCodeForSession(code)`, sin que ningún token viaje en la URL.
// Los tokens en URL solo se aceptan como fallback explícito y
// documentado (si el proyecto devolviera el flujo implícito), y solo
// tras la misma verificación de `state`.
//
// PENDIENTE de verificar en teléfono real: que Supabase preserve el
// `state` que se le pasa en `queryParams` hasta `tiendapro://auth` y que
// el flujo PKCE funcione con Google. El código lo pasa como parámetro
// de la URL de autorización (signInWithOAuth con queryParams.state) y lo
// exige al volver; si en el teléfono real el callback NO trae el state,
// el login con Google se rompería y habría que revisar el flujo (ver
// MEJORAS-PENDIENTES.md, 1.6). No se afloja el check sin esa
// verificación.
const CLAVE_ESTADO_AUTH = 'tp_nube_estado_auth';
const ESTADO_AUTH_TTL_MS = 10 * 60_000;

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Genera y guarda el state del flujo que empieza; devuelve el state. */
export function iniciarFlujoAuth(): string {
  const state = base64url(crypto.getRandomValues(new Uint8Array(24)));
  try {
    localStorage.setItem(CLAVE_ESTADO_AUTH, JSON.stringify({ state, creado: Date.now() }));
  } catch {
    // Sin almacenamiento no se puede verificar el regreso: el flujo se
    // rechaza al volver (fail-closed).
  }
  return state;
}

/** State del flujo en curso, o null si no hay ninguno o caducó. */
export function estadoAuthPendiente(): { state: string; creado: number } | null {
  try {
    const crudo = localStorage.getItem(CLAVE_ESTADO_AUTH);
    if (!crudo) return null;
    const parsed = JSON.parse(crudo) as { state?: unknown; creado?: unknown };
    if (typeof parsed.state !== 'string' || typeof parsed.creado !== 'number') return null;
    if (Date.now() - parsed.creado > ESTADO_AUTH_TTL_MS) {
      localStorage.removeItem(CLAVE_ESTADO_AUTH);
      return null;
    }
    return { state: parsed.state, creado: parsed.creado };
  } catch {
    return null;
  }
}

/** Borra el state guardado (al completar o abortar el flujo). */
export function limpiarEstadoAuth(): void {
  try {
    localStorage.removeItem(CLAVE_ESTADO_AUTH);
  } catch {
    // Sin almacenamiento: nada que borrar.
  }
}

/** Los dos datos de sesión que trae la dirección de regreso, o null si no los trae.
 * Fallback explícito y documentado (SEG-E1): solo se usa si el proyecto
 * devuelve el flujo implícito; el camino principal es PKCE (`?code=`, ver
 * `leerCodigoAuth`). En ambos casos `verificarRegresoGoogle` exige antes
 * el `state` del flujo iniciado. */
export function leerTokens(url: string): { access_token: string; refresh_token: string; state?: string | null } | null {
  const crudo = url.includes('#') ? (url.split('#')[1] ?? '') : (url.split('?')[1] ?? '');
  const params = new URLSearchParams(crudo);
  const acceso = params.get('access_token');
  const refresco = params.get('refresh_token');
  if (!acceso || !refresco) return null;
  // El state puede venir en el fragmento o en la query (depende de si el
  // callback de Supabase lo preserva); se lee de ambos.
  const query = url.includes('?') ? (url.split('?')[1]?.split('#')[0] ?? '') : '';
  const state = params.get('state') ?? new URLSearchParams(query).get('state');
  return { access_token: acceso, refresh_token: refresco, state };
}

/**
 * El código de autorización PKCE que trae la dirección de regreso
 * (`tiendapro://auth?code=…`), o null si no lo trae. El `state` se lee
 * igual que en `leerTokens` (fragmento o query).
 */
export function leerCodigoAuth(url: string): { code: string; state?: string | null } | null {
  const query = url.includes('?') ? (url.split('?')[1]?.split('#')[0] ?? '') : '';
  const params = new URLSearchParams(query);
  const code = params.get('code');
  if (!code) return null;
  const fragmento = url.includes('#') ? (url.split('#')[1] ?? '') : '';
  const state = params.get('state') ?? new URLSearchParams(fragmento).get('state');
  return { code, state };
}

/** Avisa cuando el acceso con Google termina y vuelve a la app. Devuelve cómo dejar de escuchar. */
export function alVolverDeGoogle(alEntrar: (sesion: SesionNube | null) => void): () => void {
  let quitar: (() => void) | undefined;
  let terminado = false;
  void (async () => {
    // P2-A: import estático (antes dinámico: inefectivo porque main.ts
    // y autosave.ts ya importan @capacitor/app estático; ver logger.ts).
    const s = await supabase();
    const escucha = await CapApp.addListener('appUrlOpen', async ({ url }) => {
      if (!url.startsWith(ENLACE_DE_REGRESO)) return;
      const verificado = verificarRegresoGoogle(url);
      if (!verificado.ok) {
        console.warn('[nube] regreso rechazado (' + verificado.motivo + ')');
        return;
      }
      if (verificado.modo === 'pkce') {
        // Camino principal (SEG-E1): el código se intercambia por la
        // sesión; ningún token viajó en la URL.
        const { error } = await s.auth.exchangeCodeForSession(verificado.code);
        if (error) {
          console.error('[nube] intercambio PKCE falló', error.message);
          return;
        }
      } else {
        // Fallback explícito (SEG-E1): el proyecto devolvió tokens en la
        // URL (flujo implícito). Solo se aceptan porque el `state` ya se
        // verificó arriba; si el proyecto impone PKCE este camino no se
        // usa nunca.
        const { error } = await s.auth.setSession(verificado.tokens);
        if (error) {
          console.error('[nube] sesion no aceptada', error.message);
          return;
        }
      }
      const { Browser } = await import('@capacitor/browser');
      await Browser.close().catch(() => undefined);
      alEntrar(await sesionDe(s));
    });
    if (terminado) await escucha.remove();
    else quitar = () => void escucha.remove();
  })();
  return () => {
    terminado = true;
    quitar?.();
  };
}

/**
 * Verifica un regreso `tiendapro://auth` antes de aceptar nada de él
 * (fail-closed, P1-B + SEG-E1). Devuelve cómo completar el login si hay
 * un flujo iniciado y vigente y la URL trae el mismo `state` guardado;
 * si no, el motivo del rechazo. El state se borra al aceptar (un solo
 * uso) y al rechazar por state distinto (un state robado no se puede
 * reintentar); si la URL ni trae código ni tokens, el flujo sigue vivo
 * (puede ser una apertura espuria).
 *
 * Dos modos, en este orden: `pkce` si la URL trae `?code=` (el camino
 * principal: la sesión se obtiene con `exchangeCodeForSession`, sin
 * tokens en la URL) y `tokens` si trae `access_token` + `refresh_token`
 * (fallback explícito para el flujo implícito, documentado en SEG-E1).
 */
export function verificarRegresoGoogle(
  url: string
):
  | { ok: true; modo: 'pkce'; code: string }
  | { ok: true; modo: 'tokens'; tokens: { access_token: string; refresh_token: string } }
  | { ok: false; motivo: 'sin-flujo' | 'sin-tokens' | 'state-ausente' | 'state-distinto' } {
  const pendiente = estadoAuthPendiente();
  if (!pendiente) return { ok: false, motivo: 'sin-flujo' };
  const codigo = leerCodigoAuth(url);
  const tokens = leerTokens(url);
  if (!codigo && !tokens) return { ok: false, motivo: 'sin-tokens' };
  const state = codigo?.state ?? tokens?.state ?? null;
  if (!state) {
    limpiarEstadoAuth();
    return { ok: false, motivo: 'state-ausente' };
  }
  if (state !== pendiente.state) {
    limpiarEstadoAuth();
    return { ok: false, motivo: 'state-distinto' };
  }
  limpiarEstadoAuth();
  if (codigo) return { ok: true, modo: 'pkce', code: codigo.code };
  if (!tokens) return { ok: false, motivo: 'sin-tokens' };
  return {
    ok: true,
    modo: 'tokens',
    tokens: { access_token: tokens.access_token, refresh_token: tokens.refresh_token },
  };
}

/**
 * Borra los datos locales de la tienda (tablas de datos, registro de
 * cambios, descartes y cursores de sync, más los respaldos guardados en
 * config). La configuración (nombre, tema, PIN…) se conserva: el teléfono
 * sigue protegido por su PIN y no queda abierto sin más.
 */
export async function borrarDatosLocales(ctx: ContextoSync): Promise<void> {
  const tablas = [...TABLAS_SINCRONIZABLES, 'asientos', 'cambios', 'descartes', 'syncMeta'];
  await ctx.db.transaction('rw', tablas, async () => {
    for (const t of tablas) await ctx.db.table(t).clear();
  });
  await ctx.db.table('config').bulkDelete(['preImportBackup', 'backupAuto']);
}

/**
 * Borra la carpeta de respaldos (Documents/backups/) del teléfono (P1-B).
 * Devuelve cuántos respaldos borró. Solo se llama cuando el usuario lo
 * pide explícitamente al cerrar sesión (con PIN, opción aparte); por
 * defecto no se borra ningún archivo.
 */
export async function borrarCarpetaRespaldos(): Promise<number> {
  return BackupFolder.borrarTodo();
}

/**
 * Cierra la sesión de la nube. Siempre borra los cursores de sync (subida y
 * bajada) para que la próxima cuenta empiece desde cero y no se mezcle con
 * los datos locales de la anterior.
 *
 * El `signOut` cierra la sesión sea de Google o de correo: ambas usan la
 * misma sesión persistida (`tp-nube-sesion`), así que no hay nada que
 * cerrar por separado para el correo. El `clienteSupabase` opcional es
 * solo para las pruebas.
 *
 * Con `borrarDatosLocales: true` además borra los datos locales de la
 * tienda: es lo que debe ofrecer la pantalla «Nube y cuenta» al salir
 * (con confirmación + PIN), porque si no la IndexedDB completa queda en el
 * teléfono y se mezcla con la siguiente cuenta (1.10).
 *
 * Con `borrarRespaldos: true` además borra la carpeta de respaldos
 * (Documents/backups/). Es una opción aparte y explícita (P1-B): por
 * defecto los archivos NO se borran, solo la base de datos. Los
 * respaldos sueltos en Documents/ y los logs no se tocan nunca.
 */
export async function salirDeNube(
  ctx: ContextoSync,
  opciones: { borrarDatosLocales?: boolean; borrarRespaldos?: boolean } = {},
  clienteSupabase?: SupabaseClient
): Promise<void> {
  const s = clienteSupabase ?? (await supabase());
  const { error } = await s.auth.signOut();
  if (error) throw error;
  // La próxima cuenta que entre en este teléfono recibe todo lo suyo desde el principio.
  const meta = ctx.db.table<RegistroSync, string>('syncMeta');
  await meta.delete(CLAVE_TIRADO);
  await meta.delete(CLAVE_ENVIADO);
  if (opciones.borrarDatosLocales) await borrarDatosLocales(ctx);
  if (opciones.borrarRespaldos) await borrarCarpetaRespaldos();
}
