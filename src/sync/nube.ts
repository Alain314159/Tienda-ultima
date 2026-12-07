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
import { aplicarRemotas, obtenerCambiosDesde, obtenerPaginaEstadoCompleto } from './motor';
import type { ContextoSync, CursorEstadoCompleto, ResultadoAplicar } from './motor';
import { CLAVE_PUBLICA_NUBE, ENLACE_DE_REGRESO, URL_NUBE } from './config';
import { TABLAS_SINCRONIZABLES } from './tipos';
import type { Cambio, FilaRemota, RegistroSync } from './tipos';
import type { SenalWifi } from './webrtc';
import type { Venta } from '../types';
import { Log } from '../services/logger';

/** Punto local hasta el que ya se subió (`cambios.id`) y punto de la nube hasta el que se leyó. */
export const CLAVE_ENVIADO = 'nube_enviado_hasta';
export const CLAVE_TIRADO = 'nube_tirado_desde';
/** Punto de reanudación de la primera subida (estado completo paginado, P2-B): `{ hasta, cursor }`. */
export const CLAVE_ESTADO_COMPLETO = 'nube_estado_completo';
export const LOTE_NUBE = 500;

export interface FilaNube extends FilaRemota {
  version: number;
}

/** Lo mínimo que se le pide a la nube; las pruebas usan una versión en memoria. */
export interface ClienteNube {
  empujar(filas: FilaRemota[]): Promise<number>;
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
 *   vivas de este dispositivo (las del jefe que bajaron por nube/WiFi
 *   llevan su marca, no la de este teléfono).
 */
export async function contarVentasEnCola(ctx: ContextoSync): Promise<number> {
  const { db, seg } = ctx;
  const meta = db.table<RegistroSync, string>('syncMeta');
  const guardado = (await meta.get(CLAVE_ENVIADO))?.value;
  const enviado = typeof guardado === 'number' ? guardado : -1;
  if (enviado < 0) {
    // `ventas` no tiene índice por dispositivo: el filtro recorre la
    // tabla en JS. Es un conteo puntual (arranque, panel, tras sync o
    // tras cobrar), no una consulta por tecla.
    const propias = await db
      .table<Venta, string>('ventas')
      .filter((v) => v.dispositivo === seg.idDispositivo && !v.anulada)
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

async function unaVueltaSinReintento(
  ctx: ContextoSync,
  cliente: ClienteNube,
  timeoutMs?: number
): Promise<ResultadoNube> {
  const topeMs = timeoutMs ?? TIMEOUT_NUBE_MS;
  const cambios = ctx.db.table<Cambio, number>('cambios');
  const meta = ctx.db.table<RegistroSync, string>('syncMeta');
  const res: ResultadoNube = { enviado: 0, aplicados: 0, ignorados: 0, descartes: 0, avisos: [], tablas: [] };
  const tocadas = new Set<string>();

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
        if (pagina.filas.length > 0) {
          // H-E5: cada empujar con su propio tope (el cliente real ya lo
          // trae en `clienteNubeDe`, pero aquí se cubre también cualquier
          // cliente inyectado: una petición colgada no puede matar la vuelta).
          await conTimeout(cliente.empujar(pagina.filas), topeMs, 'nube: empujar');
          res.enviado += pagina.filas.length;
        }
        cursor = pagina.siguiente;
        if (!cursor) break;
        await meta.put({ clave: CLAVE_ESTADO_COMPLETO, value: { hasta, cursor } });
      }
      await meta.delete(CLAVE_ESTADO_COMPLETO);
      await meta.put({ clave: CLAVE_ENVIADO, value: hasta });
    } else {
      const { filas, hasta } = await obtenerCambiosDesde(ctx, enviado, { sinOrigen: 'nube' });
      for (let i = 0; i < filas.length; i += LOTE_NUBE) {
        await conTimeout(cliente.empujar(filas.slice(i, i + LOTE_NUBE)), topeMs, 'nube: empujar');
        res.enviado += Math.min(LOTE_NUBE, filas.length - i);
      }
      await meta.put({ clave: CLAVE_ENVIADO, value: hasta });
    }
  }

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
  // correcta; solo se deja constancia.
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

// ============================================================
// Reintento con backoff (3.4)
// ============================================================

export interface OpcionesReintento {
  /** Intentos totales (incluido el primero). Por defecto 3. */
  intentos?: number;
  /** Espera base en ms; se duplica en cada reintento. Por defecto 1000. */
  esperaBaseMs?: number;
  /** Si se pasa, solo se reintenta cuando devuelve true para el error. */
  soloSi?: (e: unknown) => boolean;
  /** Espera inyectable (tests). Por defecto setTimeout. */
  esperar?: (ms: number) => Promise<void>;
  /** Tope por intento en ms (H-E5, solo lo usa quien envuelve su llamada con `conTimeout`). */
  timeoutMs?: number;
}

const esperarReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reintenta `fn` con espera creciente. Lanza el último error si se agotan los intentos. */
export async function reintentarConBackoff<T>(fn: () => Promise<T>, opciones: OpcionesReintento = {}): Promise<T> {
  const intentos = Math.max(1, opciones.intentos ?? 3);
  const base = opciones.esperaBaseMs ?? 1000;
  const esperar = opciones.esperar ?? esperarReal;
  let ultimoError: unknown;
  for (let i = 0; i < intentos; i++) {
    try {
      return await fn();
    } catch (e) {
      ultimoError = e;
      if (opciones.soloSi && !opciones.soloSi(e)) throw e;
      if (i === intentos - 1) throw e;
      await esperar(base * 2 ** i);
    }
  }
  throw ultimoError;
}

function mensajeDe(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as Record<string, unknown>;
    return [o.message, o.code, o.error_description].filter((x) => typeof x === 'string').join(' ');
  }
  return String(e);
}

/**
 * ¿El error es de red/transitorio y merece reintento? Sí: fallos de fetch,
 * timeouts y 5xx del servidor. No: errores 4xx ni de autenticación (reintentar
 * un 401 no arregla nada y solo gasta datos).
 */
export function esErrorTransitorio(e: unknown): boolean {
  if (e instanceof TypeError) return true; // «Failed to fetch» y familia
  // H-E5: un timeout (de `conTimeout` o de `AbortSignal.timeout`, nombre
  // 'TimeoutError'/'AbortError') es transitorio: entra en el backoff.
  const nombre = (e as { name?: unknown } | null | undefined)?.name;
  if (nombre === 'TimeoutError' || nombre === 'AbortError') return true;
  const o = (e ?? {}) as Record<string, unknown>;
  const status = typeof o.status === 'number' ? o.status : typeof o.code === 'number' ? o.code : undefined;
  // status 0 = sin respuesta HTTP (red caída, túnel/proxy roto): es un
  // fallo de red, no un 4xx. Sin este caso, el `AuthRetryableFetchError`
  // de supabase-js (status 0, «Failed to fetch») caía en el genérico y
  // el login decía «No se pudo entrar» en vez de «Sin conexión».
  if (status !== undefined) return status === 0 || status >= 500;
  return /network|fetch|timeout|timed out|temporal|econn|eai_again|503|502|504|500/i.test(mensajeDe(e));
}

/**
 * ¿El error dice que la sesión es inválida (refresh token revocado, caducado
 * o desconocido)? Solo en ese caso la sesión se cierra: un fallo de red al
 * refrescar NO es una sesión inválida y no debe desconectar al usuario.
 */
export function esSesionInvalida(e: unknown): boolean {
  const o = (e ?? {}) as Record<string, unknown>;
  if (o.code === 'refresh_token_not_found' || o.error_code === 'refresh_token_not_found') return true;
  return /refresh_token_not_found|invalid refresh token|invalid_grant|refresh token (not found|expired|invalid)/i.test(
    mensajeDe(e)
  );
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

/** El mismo contrato de `ClienteNube` sobre un cliente real de Supabase. */
export function clienteNubeDe(s: SupabaseClient, timeoutMs: number = TIMEOUT_NUBE_MS): ClienteNube {
  return {
    async empujar(filas) {
      // H-E5: el rpc sin tope se quedaba colgado para siempre.
      const { data, error } = await conTimeout(s.rpc('sync_empujar', { filas }), timeoutMs, 'nube: empujar');
      if (error) throw error;
      return data ?? 0;
    },
    async tirar(desde, limite) {
      const { data, error } = await conTimeout(s.rpc('sync_tirar', { desde, limite }), timeoutMs, 'nube: tirar');
      if (error) throw error;
      return (data ?? []) as FilaNube[];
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
// por sala (`tp-wifi-<código>`) basta, no hace falta migración ni RLS, y
// no se escribe nada en la base de datos. Por el canal solo viajan las
// descripciones SDP; los datos de la tienda siguen yendo directos entre
// los teléfonos por WebRTC, y el código de la sala es el mismo código de
// emparejamiento de 6 dígitos (no hay otro código que dictar).
//
// SEG-P1 (riesgo conocido, documentado): el canal es público — se abre
// solo con la clave publicable, sin autenticación — y el código de 6
// dígitos ES a la vez el nombre del canal y el secreto de emparejamiento.
// Quien conozca o adivine el código (900.000 valores, sala abierta 5 min)
// puede, desde cualquier lugar de internet y sin estar en la misma WiFi,
// hacerse pasar por creador o por invitado y quedarse con la conexión;
// como conoce el código, el handshake `auth` del canal WebRTC también lo
// supera. La mitigación que queda es el propio handshake (3 intentos,
// comparación en tiempo constante, muerte del código) y que el código se
// comparta solo en persona o por un canal de confianza. La vía segura es
// el QR: el intercambio de SDP por QR no pasa por Broadcast y el código
// de emparejamiento nunca viaja como nombre de canal. La separación
// completa (id de sala largo y aleatorio + código solo como secreto de
// emparejamiento) queda como trabajo futuro: exige cambiar cómo el que se
// une conoce la sala (QR con el id, no 6 dígitos dictados).
// Ver docs/SEGURIDAD.md, «Sincronización por WiFi (Broadcast)».
//
// No hace falta haber entrado con Google: el canal se abre con la clave
// publicable y el código de la sala es el secreto. Si Realtime está
// desactivado en el proyecto o no hay internet, la suscripción falla y
// la app avisa que se use el QR en su lugar (ver SyncWifi.vue).
const EVENTOS_SENAL_WIFI = ['pide-oferta', 'oferta', 'respuesta'] as const;

/**
 * Canal de señalización para una sala WiFi con el código dado. Lanza
 * `senal-no-disponible` si no se puede suscribir (sin internet, Realtime
 * desactivado…). El `clienteSupabase` opcional es solo para las pruebas.
 */
export async function canalSenalWifi(codigo: string, clienteSupabase?: SupabaseClient): Promise<SenalWifi> {
  const s = clienteSupabase ?? (await supabase());
  const canal = s.channel(`tp-wifi-${codigo}`, { config: { broadcast: { self: false } } });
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
export function mensajeErrorEntrarCorreo(e: unknown): string {
  const o = (e ?? {}) as Record<string, unknown>;
  const codigo = typeof o.code === 'string' ? o.code : typeof o.error_code === 'string' ? o.error_code : '';
  if (codigo === 'invalid_credentials' || /invalid login credentials/i.test(mensajeDe(e))) {
    return 'Correo o clave incorrectos. Revisa el correo y la clave e inténtalo de nuevo.';
  }
  if (esErrorTransitorio(e)) {
    return 'Sin conexión a internet. Revisa la conexión e inténtalo de nuevo.';
  }
  return 'No se pudo entrar. Inténtalo de nuevo.';
}

/**
 * Entra con correo y contraseña (Lote A2, Hito 4). La cuenta la crea el
 * jefe (Corrección 1): NO hay auto-registro en la app; la llamada `signUp`
 * corre en el teléfono del empleado al entrar con su usuario y contraseña
 * (Lote A5, D9 nuevo, ver ADR-0013). Aquí solo se entra con una cuenta
 * que ya existe.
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
 * defecto no se borra ningún archivo. Import dinámico: la nube no arrastra
 * Filesystem en todos los tests que importan este módulo.
 */
export async function borrarCarpetaRespaldos(): Promise<number> {
  const { BackupFolder } = await import('../services/backupFolder');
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
