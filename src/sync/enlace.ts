/**
 * Sincronización por un canal directo (WiFi, cable, lo que sea). No sabe cómo
 * viajan los mensajes: solo pide un `Canal` que los entregue en orden. Usa el
 * mismo motor que la nube.
 *
 * Protocolo, idéntico en los dos extremos:
 * 0. Autenticación mutua del código de emparejamiento (ver `auth` en
 *    OpcionesSesion): nadie saluda ni pide datos hasta que los DOS
 *    extremos han demostrado conocer el código.
 * 1. `hola`: quién soy y en qué tienda estoy (`tiendaId` + `nombreTienda`,
 *    multi-tienda). Hace falta saberlo antes de pedir: el punto hasta el
 *    que el otro me envió está guardado bajo su identificador, no bajo el
 *    mío. Si el otro está en otra tienda se rechaza aquí, antes de pedir
 *    o aplicar una sola fila: cero filas y mensaje llano. Un saludo sin
 *    `tiendaId` es un teléfono viejo y se trata como la tienda principal
 *    (la única que conoce): sincroniza con la principal y se rechaza
 *    contra cualquier otra.
 * 2. `pide`: desde qué punto le pido que me envíe (-1 = todo).
 * 3. `cab` + `lote`*: lo que envío; cada lote se confirma con un `ack`.
 * 4. `fin` / `fin-ok`: cierre de cada sentido; quien recibe guarda el punto
 *    hasta el que le enviaron, para que la próxima vez viaje solo lo nuevo.
 *
 * Las dos direcciones van a la vez y no se esperan entre sí: por eso el envío
 * no corre dentro de la cola de recepción (si no, un `ack` nunca se procesaría).
 */
import type { Cambio, FilaRemota, RegistroSync } from './tipos';
import { aplicarRemotas, contarEstadoCompleto, iterarEstadoCompleto, obtenerCambiosDesde } from './motor';
import type { ContextoSync } from './motor';
import { parsearCursor, parsearMensajeEnlace } from '../schemas/frontera';
import {
  ErrorSyncTienda,
  identidadTiendaActiva,
  identidadTiendaRemota,
  mensajeTiendasDistintas,
  type IdentidadTienda,
} from './tiendaSync';

export interface Canal {
  /** Se resuelve cuando el canal puede enviar y recibir. */
  abierto: Promise<void>;
  enviar(texto: string): void;
  alRecibir(fn: (texto: string) => void): void;
  cerrar(): void;
}

export type FaseSync = 'conectando' | 'preparando' | 'enviando';

export interface ProgresoSync {
  fase: FaseSync;
  /** Filas que este teléfono ha enviado. */
  enviadas: number;
  porEnviar: number;
  /** Filas que este teléfono ha recibido. */
  recibidas: number;
  porRecibir: number;
}

export interface ResultadoSesion {
  dispositivoRemoto: string;
  /** Tienda que declaró el otro teléfono en su saludo (sin `tiendaId` = principal). */
  tiendaRemota: IdentidadTienda;
  /** Filas enviadas al otro teléfono. */
  enviado: number;
  /** Filas que cambiaron algo aquí. */
  aplicados: number;
  /** Filas recibidas descartadas por inválidas (no aplicadas). */
  invalidos: number;
  /**
   * ¿Avanzó el cursor de recepción? Solo si llegó todo lo anunciado en
   * la cabecera y nada cayó por inválido. Si no avanzó, la próxima
   * sesión vuelve a pedir desde el mismo punto: nada se da por
   * recibido sin haber llegado y aplicado.
   */
  cursorAvanzado: boolean;
  /** Versiones locales que perdieron y quedaron guardadas en `descartes`. */
  descartes: number;
  /** Avisos de aplicarRemotas (W-E2, W-E3): la vista los muestra. */
  avisos: string[];
  /** Tablas tocadas: las que hay que recargar en los stores. */
  tablas: string[];
  /** Filas tocadas (tabla + id): recarga selectiva y libro por refs. */
  refs: { tabla: string; id: string }[];
}

export interface OpcionesSesion {
  enProgreso?: (p: ProgresoSync) => void;
  /** Milisegundos sin recibir nada antes de dar el enlace por perdido. */
  sinActividadMs?: number;
  /** Lo mismo mientras el otro teléfono aún no se ha conectado, que suele tardar más. */
  esperaConexionMs?: number;
  filasPorLote?: number;
  /**
   * Autenticación de emparejamiento (1.7, mutua desde zona D): el canal
   * WebRTC va cifrado pero cualquiera con el QR podía conectar. Hace
   * falta además el código de 6 dígitos que muestra el creador.
   * - El creador pasa `{ esperado: codigo }`.
   * - El que se une pasa `{ enviar: codigo }`: lo escribe el usuario.
   * Sin `auth` no hay verificación (solo para pruebas locales).
   *
   * Mutua (v2): antes solo demostraba quien se unía (huella SHA-256 del
   * código) y aceptaba un `auth-ok` a ciegas: un falso creador con su
   * propio QR/sala se llevaba el estado completo de quien se unía y,
   * de paso, la huella sin sal de un código de 6 dígitos, recuperable
   * offline probando los 900.000 valores. Ahora:
   * 1. Quien se une envía `auth-reto` {sal, reto} — sin material del
   *    código — y deriva en paralelo K = PBKDF2-SHA256(código, sal,
   *    600k), las mismas iteraciones que el anuncio de sala y el PIN.
   * 2. El creador deriva K con su código y responde `auth` {v:2, reto,
   *    prueba: HMAC(K, "creador" + reto-unión + reto-creador)}.
   * 3. Quien se une verifica esa prueba ANTES de enviar la suya
   *    (`auth` {v:2, prueba: HMAC(K, "unión" + reto-creador +
   *    reto-unión)}); si no verifica, corta sin saludar ni enviar
   *    datos y avisa `auth-no` para que el creador cuente el fallo.
   * 4. El creador verifica y solo entonces manda `auth-ok` + `hola`;
   *    quien se une solo acepta `auth-ok` tras haber verificado la
   *    prueba del creador y enviado la suya (sin degradación: un
   *    `auth-ok` pelado de un falso creador se ignora).
   * Los retos son aleatorios por sesión y las pruebas llevan etiqueta
   * de rol: ni replay entre sesiones ni reflejo de una prueba como la
   * otra. Capturar una prueba no sirve para adivinar el código sin
   * fuerza bruta a 600k iteraciones por intento.
   *
   * Compatibilidad: el creador sigue aceptando la huella legacy de un
   * teléfono viejo que se une (demuestra el código igual; el riesgo de
   * filtrar su huella es del teléfono viejo y no se puede arreglar
   * desde aquí). Al revés no hay degradación posible sin reabrir el
   * agujero: quien se une con esta versión exige la prueba del
   * creador, así que emparejar contra un creador viejo falla por
   * tiempo agotado sin filtrar nada hasta que ese teléfono actualice.
   * El flujo QR/código que ve el usuario no cambia.
   *
   * Límite de intentos (P1-B + W-P9): el código tiene 1M de valores y sin contador
   * se podía probar sin freno. El creador tolera MAX_INTENTOS_AUTH códigos
   * incorrectos por sesión, con espera creciente antes de responder
   * (ESPERA_BASE_AUTH_MS, duplicando: 1 s, 2 s, 4 s); al llegar al máximo
   * corta la sesión con `codigo-emparejamiento-bloqueado` y la UI genera
   * un código nuevo (el viejo queda muerto). Entre intentos la sesión
   * sigue abierta solo VENTANA_REINTENTO_AUTH_MS por si el otro reintenta
   * con el código correcto en el mismo canal; si no llega nada, se corta.
   * W-P9: el contador ya no es solo de la sesión — `auth.fallosPrevios`
   * trae los fallos acumulados de sesiones anteriores de la misma sala
   * (los cuenta el creador en `sync/fallosAuth.ts`) y cada fallo nuevo se
   * comunica con `auth.alFalloAuth(total)`, así que abrir una sesión nueva
   * no resetea el freno.
   */
  auth?: { esperado?: string; enviar?: string; fallosPrevios?: number; alFalloAuth?: (total: number) => void };
  /** Espera inyectable para la pausa entre intentos (tests). Por defecto setTimeout. */
  esperarAuth?: (ms: number) => Promise<void>;
  /**
   * Tienda de ESTE teléfono para el saludo. Por defecto, la activa del
   * registro (`tiendaSync.ts`); inyectable solo para tests.
   */
  tienda?: IdentidadTienda;
}

/** Códigos incorrectos tolerados por sesión antes de cortar (P1-B). */
export const MAX_INTENTOS_AUTH = 3;
/** Espera base antes de responder a un código incorrecto; se duplica en cada intento. */
export const ESPERA_BASE_AUTH_MS = 1000;
/** Tras un código incorrecto, la sesión espera un reintento solo este tiempo. */
export const VENTANA_REINTENTO_AUTH_MS = 15_000;

/** Clave en `syncMeta` donde se guarda hasta qué punto envió `dispositivo`. */
export const cursorDe = (dispositivo: string): string => `wifi_desde:${dispositivo}`;

interface Hola {
  t: 'hola';
  dispositivo: string;
  /** Tienda activa del que saluda; ausente en un teléfono viejo (= principal). */
  tiendaId?: string;
  nombreTienda?: string;
}
interface Pide {
  t: 'pide';
  desde: number;
}
interface Cab {
  t: 'cab';
  filas: number;
  hasta: number;
}
interface Lote {
  t: 'lote';
  n: number;
  filas: FilaRemota[];
}
type Mensaje =
  | Hola
  | Pide
  | Cab
  | Lote
  | { t: 'ack'; n: number }
  | { t: 'fin' }
  | { t: 'fin-ok' }
  | { t: 'auth-reto'; v: 2; sal: string; reto: string }
  | { t: 'auth'; v?: 2; reto?: string; prueba: string }
  | { t: 'auth-ok' }
  | { t: 'auth-no' };

/**
 * Huella SHA-256 del secreto de emparejamiento (LEGACY, solo para
 * verificar a un teléfono viejo que se une): es una huella sin sal de
 * un código de 6 dígitos, recuperable offline probando los 900.000
 * valores, así que esta versión ya no la envía nunca — quien se une
 * usa el reto mutuo v2 de abajo. Sin WebCrypto se usa el código tal
 * cual con un prefijo, como en las versiones viejas.
 */
export async function huellaSecreto(secreto: string): Promise<string> {
  try {
    if (crypto?.subtle) {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secreto));
      return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Sin WebCrypto: cae al plano.
  }
  return 'plano:' + secreto;
}

/** Comparación de huellas sin atajos por el primer byte distinto. */
function huellasIguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// --- Autenticación mutua v2 (zona D) ---
/** Iteraciones PBKDF2 de la clave de emparejamiento: como el PIN y el anuncio de sala; no se bajan. */
export const ITERACIONES_AUTH_MUTUA = 600000;

const aHex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Hex válido de sal/reto/prueba v2 (16–32 bytes); cualquier otra forma se ignora antes de derivar. */
function esHexAuth(valor: unknown): valor is string {
  return typeof valor === 'string' && /^[0-9a-f]{32,64}$/.test(valor) && valor.length % 2 === 0;
}

function desdeHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Aleatorio hex de 16 bytes para sal y retos v2. */
function aleatorioHexAuth(): string {
  return aHex(crypto.getRandomValues(new Uint8Array(16)));
}

/**
 * Clave de emparejamiento K = PBKDF2-SHA256(código, sal, 600k) como
 * clave HMAC. Exige WebCrypto: sin él no hay prueba segura posible y
 * la sesión falla cerrada en vez de degradar a la huella legacy.
 */
async function derivarClaveMutua(codigo: string, salHex: string): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('auth-no-disponible');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(codigo), { name: 'PBKDF2' }, false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: desdeHex(salHex), iterations: ITERACIONES_AUTH_MUTUA, hash: 'SHA-256' },
    material,
    256
  );
  return crypto.subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

/**
 * Prueba de un rol sobre los dos retos de la sesión. La etiqueta de
 * rol impide reflejar la prueba del creador como si fuera la de quien
 * se une (y al revés); los retos frescos impiden el replay.
 */
async function pruebaMutua(
  clave: CryptoKey,
  quien: 'creador' | 'union',
  retoUnion: string,
  retoCreador: string
): Promise<string> {
  const datos = new TextEncoder().encode(`tp-wifi-auth-v2:${quien}:${retoUnion}:${retoCreador}`);
  return aHex(new Uint8Array(await crypto.subtle.sign('HMAC', clave, datos)));
}

export async function sincronizarPorCanal(
  ctx: ContextoSync,
  canal: Canal,
  opciones: OpcionesSesion = {}
): Promise<ResultadoSesion> {
  const meta = ctx.db.table<RegistroSync, string>('syncMeta');
  const cambios = ctx.db.table<Cambio, number>('cambios');
  const sinActividad = opciones.sinActividadMs ?? 60_000;
  const esperaConexion = opciones.esperaConexionMs ?? sinActividad;
  const filasPorLote = opciones.filasPorLote ?? 200;
  const avisar = opciones.enProgreso ?? (() => undefined);

  return new Promise<ResultadoSesion>((resolver, rechazar) => {
    const progreso: ProgresoSync = { fase: 'conectando', enviadas: 0, porEnviar: 0, recibidas: 0, porRecibir: 0 };
    avisar({ ...progreso });

    const publicar = (cambio: Partial<ProgresoSync>): void => {
      Object.assign(progreso, cambio);
      avisar({ ...progreso });
    };

    let remoto: Hola | undefined;
    let cabRemota: Cab | undefined;
    let pedido = false;
    // Tras fallar o terminar no se procesa nada más de lo que siga llegando.
    let terminado = false;
    let confirmacion: ((n: number) => void) | undefined;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    /** Ventana para un reintento tras un código incorrecto; si expira, se corta. */
    let temporizadorAuth: ReturnType<typeof setTimeout> | undefined;
    let cola: Promise<unknown> = Promise.resolve();
    let recepcionCerrada = false;
    let envioConfirmado = false;
    // Cursor de lo ya enviado al otro teléfono (el `hasta` de emitir):
    // al cerrar la sesión con éxito se compacta `cambios` hasta ahí.
    let enviadoHasta = 0;
    const propio = { filas: 0 };
    const aplicado = {
      filas: 0,
      descartes: 0,
      invalidos: 0,
      avisos: [] as string[],
      tablas: new Set<string>(),
      refs: [] as { tabla: string; id: string }[],
    };
    // Comprobación de llegada: filas recibidas contra lo anunciado en
    // la cabecera y lotes en secuencia. Antes el cursor se guardaba al
    // llegar `fin` sin comprobar nada: un lote perdido (o filas
    // inválidas descartadas) avanzaba el cursor igual y esas filas no
    // se volvían a pedir nunca.
    let filasRecibidas = 0;
    let loteEsperado = 0;
    let cursorAvanzado = false;

    const fallar = (e: unknown): void => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      clearTimeout(temporizadorAuth);
      canal.cerrar();
      rechazar(e instanceof Error ? e : new Error(String(e)));
    };
    const armar = (): void => {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => fallar(new Error('tiempo-agotado')), remoto ? sinActividad : esperaConexion);
    };
    const comprobar = async (): Promise<void> => {
      // Cada sentido cierra por su lado: el mío cuando el otro confirma (`fin-ok`)
      // y el suyo cuando me dice que terminó (`fin`). La sesión acaba con los dos.
      if (!recepcionCerrada || !envioConfirmado || !remoto) return;
      terminado = true;
      clearTimeout(temporizador);
      clearTimeout(temporizadorAuth);
      canal.cerrar();
      // 3.5: compactar `cambios` hasta lo ya enviado (igual que la vuelta
      // de nube en nube.ts): la tabla crecía sin límite porque nadie la
      // llamaba tras una sync WiFi. Solo hasta el cursor de envío: lo que
      // aún no se envió debe seguir ahí. Si compactar falla, la sesión
      // sigue siendo correcta; solo se deja constancia.
      try {
        if (enviadoHasta > 0) await ctx.seg.compactar(enviadoHasta);
      } catch (e) {
        try {
          console.warn('wifi: compactar tras sync falló', e);
        } catch {
          // Best-effort (P2-B, 4.6): si hasta la consola falla, no hay
          // dónde dejar constancia; la sesión ya terminó bien.
        }
      }
      resolver({
        dispositivoRemoto: remoto.dispositivo,
        tiendaRemota: identidadTiendaRemota(remoto),
        enviado: propio.filas,
        aplicados: aplicado.filas,
        invalidos: aplicado.invalidos,
        cursorAvanzado,
        descartes: aplicado.descartes,
        avisos: aplicado.avisos,
        tablas: [...aplicado.tablas],
        refs: aplicado.refs,
      });
    };
    const enviar = (m: Mensaje): void => {
      canal.enviar(JSON.stringify(m));
    };

    // --- Autenticación de emparejamiento (1.7, límite P1-B) ---
    // Sin autenticar no se envía ni se acepta ningún `hola`: el intercambio
    // de datos no empieza hasta que el otro demuestra conocer el código.
    const auth = opciones.auth;
    const esperarAuth = opciones.esperarAuth ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let autenticado = !auth;
    /** Códigos incorrectos (lado creador): empieza en los fallos acumulados de sesiones anteriores (W-P9). */
    let fallosAuth = auth?.fallosPrevios ?? 0;
    const tiendaLocal: IdentidadTienda = opciones.tienda ?? identidadTiendaActiva();
    const enviarHola = (): void => {
      enviar({
        t: 'hola',
        dispositivo: ctx.seg.idDispositivo,
        tiendaId: tiendaLocal.id,
        nombreTienda: tiendaLocal.nombre,
      });
    };

    // Estado del reto mutuo v2 (zona D). Lado que se une: su reto y la
    // derivación de K en curso; `pruebaUnionEnviada` solo pasa a true
    // tras verificar la prueba del creador, y es lo que habilita
    // aceptar un `auth-ok`. Lado creador: el intento en curso mientras
    // espera la prueba de quien se une.
    let retoUnionPropio: string | undefined;
    let claveMutuaPropia: Promise<CryptoKey> | undefined;
    let pruebaUnionEnviada = false;
    let intentoMutuo: { clave: CryptoKey; retoUnion: string; retoCreador: string } | undefined;

    /** El creador aceptó la autenticación (v2 o legacy): a saludar. */
    const autenticarCreador = (): void => {
      autenticado = true;
      fallosAuth = 0;
      intentoMutuo = undefined;
      enviar({ t: 'auth-ok' });
      enviarHola();
      armar();
    };

    /**
     * Un intento fallido en el creador (prueba v2 mala, huella legacy
     * mala o `auth-no` de quien se une porque la prueba del creador no
     * verificó con el código tecleado): cuenta dentro y fuera de la
     * sesión (W-P9), espera creciente y, al llegar al máximo, corta y
     * el código queda muerto. `responder` manda `auth-no` a quien se
     * une; cuando el fallo lo avisó él mismo no hace falta.
     */
    const registrarFalloAuth = async (responder: boolean): Promise<void> => {
      // Desde aquí el temporizador lo lleva el handshake (no el de
      // inactividad): la espera entre intentos es parte del intento.
      clearTimeout(temporizador);
      clearTimeout(temporizadorAuth);
      fallosAuth++;
      auth?.alFalloAuth?.(fallosAuth);
      await esperarAuth(ESPERA_BASE_AUTH_MS * 2 ** (fallosAuth - 1));
      if (terminado) return;
      if (responder) enviar({ t: 'auth-no' });
      if (fallosAuth >= MAX_INTENTOS_AUTH) {
        fallar(new Error('codigo-emparejamiento-bloqueado'));
      } else {
        // La ventana de reintento no supera el tiempo de inactividad
        // de la sesión: la sesión no puede vivir más que su propio
        // temporizador.
        temporizadorAuth = setTimeout(
          () => fallar(new Error('codigo-emparejamiento-incorrecto')),
          Math.min(VENTANA_REINTENTO_AUTH_MS, sinActividad)
        );
      }
    };

    /** Le pido al otro lo que me falta: lo posterior a la última vez que me envió. */
    async function pedir(): Promise<void> {
      if (!remoto) return;
      const guardado = await meta.get(cursorDe(remoto.dispositivo));
      // Cursor guardado corrupto (NaN/texto): se pide todo, no se
      // propaga un cursor que el otro lado no puede interpretar.
      enviar({ t: 'pide', desde: parsearCursor(guardado?.value) ?? -1 });
    }

    /** Envía un lote y espera su ack (o falla si la confirmación no coincide). */
    async function enviarLote(n: number, lote: FilaRemota[]): Promise<void> {
      const confirmado = new Promise<number>((resolverAck) => {
        confirmacion = resolverAck;
      });
      enviar({ t: 'lote', n, filas: lote });
      if ((await confirmado) !== n) throw new Error('confirmacion-invalida');
      propio.filas += lote.length;
      publicar({ enviadas: propio.filas });
    }

    async function emitir(pide: Pide): Promise<void> {
      publicar({ fase: 'preparando' });
      const maximo = (await cambios.orderBy('id').last())?.id ?? 0;
      let hasta: number;
      if (pide.desde >= 0 && pide.desde <= maximo) {
        // Lo que este teléfono recibió del otro no se le devuelve: ya lo tiene.
        const incremental = await obtenerCambiosDesde(ctx, pide.desde, {
          sinOrigen: `wifi:${remoto?.dispositivo ?? '?'}`,
        });
        hasta = incremental.hasta;
        enviadoHasta = hasta;
        publicar({ fase: 'enviando', porEnviar: incremental.filas.length });
        enviar({ t: 'cab', filas: incremental.filas.length, hasta });
        for (let n = 0, i = 0; i < incremental.filas.length; n++, i += filasPorLote) {
          await enviarLote(n, incremental.filas.slice(i, i + filasPorLote));
        }
      } else {
        // Primera unión: estado completo paginado (P2-B). Se cuenta primero
        // para la cabecera y se envía por páginas sin cargar todo el
        // negocio en memoria; el receptor aplica cada lote al llegar
        // (mismo contenido y orden que antes). Si la sesión se corta a
        // mitad, la próxima vuelve a pedir el estado completo desde cero
        // (la aplicación es idempotente: lo ya aplicado no cambia).
        hasta = maximo;
        const total = await contarEstadoCompleto(ctx);
        enviadoHasta = hasta;
        publicar({ fase: 'enviando', porEnviar: total });
        enviar({ t: 'cab', filas: total, hasta });
        let n = 0;
        let enviadasEstado = 0;
        for await (const pagina of iterarEstadoCompleto(ctx, filasPorLote)) {
          // Integración seguridad×sync: contar e iterar no es una foto
          // atómica. En una sync bidireccional puede llegar (o crearse)
          // una fila entre el conteo y su página; enviarla haría que
          // llegaran más filas de las anunciadas en `cab` y el receptor
          // —que ahora exige igualdad exacta para avanzar el cursor—
          // cortaría la sesión como recepción incompleta. Se recorta a
          // lo anunciado: esa fila tiene su cambio posterior a `hasta`
          // (o vino del propio par), así que la recoge el incremental
          // siguiente sin perderla. Si en cambio falta una contada
          // (borrada en curso), llegan menos y el receptor falla sin
          // avanzar el cursor: seguro, se reintenta en la próxima.
          if (enviadasEstado >= total) break;
          const recorte = pagina.slice(0, total - enviadasEstado);
          await enviarLote(n, recorte);
          enviadasEstado += recorte.length;
          n++;
        }
      }
      enviar({ t: 'fin' });
      void comprobar();
    }

    async function procesar(texto: string): Promise<void> {
      if (terminado) return;
      // Puertas (tanda 1): el sobre se parsea una vez. Antes era
      // `JSON.parse(texto) as Mensaje`: un `null` tumbaba la sesión,
      // `filas: [null]` tumbaba el lote entero y un `hasta: 'x'` se
      // guardaba como cursor. Ahora: tipo desconocido se ignora
      // (teléfono más nuevo), sobre conocido malformado antes de
      // autenticar se ignora y tras autenticar corta con motivo; las
      // filas del lote las parsea el motor fila a fila (cuarentena).
      const sobre = parsearMensajeEnlace(texto);
      if (!sobre.ok) {
        if (sobre.conocido && autenticado) fallar(new Error(sobre.motivo));
        return;
      }
      const m = sobre.mensaje as Mensaje;
      // Antes de autenticar solo valen los mensajes del handshake; lo demás
      // se ignora (un cliente viejo sin código se queda esperando hasta el
      // tiempo agotado, sin recibir ni enviar datos).
      if (!autenticado && m.t !== 'auth' && m.t !== 'auth-reto' && m.t !== 'auth-ok' && m.t !== 'auth-no') return;
      switch (m.t) {
        case 'auth-reto': {
          // Lado creador, reto mutuo v2: deriva K con su código y
          // demuestra conocerlo antes de pedir la prueba del otro. Un
          // reto malformado o con un intento ya en curso se ignora.
          if (!auth?.esperado || autenticado || intentoMutuo) return;
          if (m.v !== 2 || !esHexAuth(m.sal) || !esHexAuth(m.reto)) return;
          clearTimeout(temporizador);
          clearTimeout(temporizadorAuth);
          const clave = await derivarClaveMutua(auth.esperado, m.sal);
          if (terminado) return;
          const retoCreador = aleatorioHexAuth();
          intentoMutuo = { clave, retoUnion: m.reto, retoCreador };
          enviar({
            t: 'auth',
            v: 2,
            reto: retoCreador,
            prueba: await pruebaMutua(clave, 'creador', m.reto, retoCreador),
          });
          armar();
          break;
        }
        case 'auth': {
          if (autenticado) return;
          if (auth?.esperado) {
            // Lado creador.
            if (m.v === 2) {
              // Prueba de quien se une sobre los dos retos del intento.
              if (!intentoMutuo || !esHexAuth(m.prueba)) return;
              const intento = intentoMutuo;
              intentoMutuo = undefined;
              const esperada = await pruebaMutua(intento.clave, 'union', intento.retoUnion, intento.retoCreador);
              if (huellasIguales(m.prueba, esperada)) autenticarCreador();
              else await registrarFalloAuth(true);
            } else if (m.v === undefined && !intentoMutuo) {
              // Teléfono viejo que se une: huella legacy (compatibilidad;
              // demuestra el código, aunque filtrarla es su problema).
              if (huellasIguales(m.prueba, await huellaSecreto(auth.esperado))) autenticarCreador();
              else await registrarFalloAuth(true);
            }
            return;
          }
          if (auth?.enviar) {
            // Lado que se une: la prueba del creador se verifica ANTES
            // de enviar la propia o saludar. Una prueba que no verifica
            // (código tecleado mal o falso creador) corta la sesión sin
            // filtrar datos; el `auth-no` deja que el creador cuente el
            // fallo para el límite de intentos.
            if (m.v !== 2 || pruebaUnionEnviada || !retoUnionPropio || !claveMutuaPropia) return;
            if (!esHexAuth(m.reto) || !esHexAuth(m.prueba)) return;
            const clave = await claveMutuaPropia;
            const esperada = await pruebaMutua(clave, 'creador', retoUnionPropio, m.reto);
            if (!huellasIguales(m.prueba, esperada)) {
              enviar({ t: 'auth-no' });
              fallar(new Error('codigo-emparejamiento-incorrecto'));
              return;
            }
            pruebaUnionEnviada = true;
            enviar({
              t: 'auth',
              v: 2,
              prueba: await pruebaMutua(clave, 'union', retoUnionPropio, m.reto),
            });
          }
          break;
        }
        case 'auth-ok':
          // Lado que se une: solo vale tras verificar la prueba del
          // creador y enviar la propia. Un `auth-ok` pelado (falso
          // creador o degradación a un creador viejo) se ignora y la
          // sesión muere por tiempo agotado sin enviar nada.
          if (!auth?.enviar || autenticado || !pruebaUnionEnviada) return;
          autenticado = true;
          enviarHola();
          break;
        case 'auth-no':
          if (auth?.esperado && intentoMutuo && !autenticado) {
            // Quien se une no pudo verificar mi prueba: el código que
            // tecleó no es el mío. Cuenta como intento fallido y el
            // canal queda listo para el reintento.
            intentoMutuo = undefined;
            await registrarFalloAuth(false);
          } else if (auth?.enviar) {
            fallar(new Error('codigo-emparejamiento-incorrecto'));
          }
          break;
        case 'hola': {
          if (remoto) return;
          // Multi-tienda: la tienda se comprueba en el saludo, antes de
          // pedir ni emitir nada. Cruzado = cero filas aplicadas en los
          // dos sentidos (este lado no pide, no emite y corta el canal;
          // el otro hace lo mismo al recibir mi saludo). Sin `tiendaId`
          // el otro es un teléfono viejo: principal, y solo casa con la
          // principal de este lado.
          const tiendaRemota = identidadTiendaRemota(m);
          if (tiendaRemota.id !== tiendaLocal.id) {
            fallar(new ErrorSyncTienda('tiendas-distintas', mensajeTiendasDistintas(tiendaLocal, tiendaRemota)));
            return;
          }
          remoto = m;
          // Ya se conectó: desde aquí cuenta la espera corta.
          armar();
          void pedir().catch(fallar);
          break;
        }
        case 'pide':
          if (pedido || !remoto) return;
          pedido = true;
          void emitir(m).catch(fallar);
          break;
        case 'cab':
          // Sin saludo válido (tienda comprobada) no se acepta cabecera:
          // un lote no puede colarse antes del `hola` ni tras un rechazo
          // por tienda distinta. Cero filas sin identidad comprobada.
          if (!remoto) {
            fallar(new Error('recepcion-incompleta'));
            return;
          }
          if (cabRemota) {
            fallar(new Error('recepcion-incompleta'));
            return;
          }
          cabRemota = m;
          publicar({ porRecibir: m.filas });
          break;
        case 'lote': {
          // Sin cabecera o fuera de secuencia no se confirma nada: un
          // lote perdido o duplicado no puede contar como recibido.
          if (!remoto || !cabRemota || m.n !== loteEsperado) {
            fallar(new Error('recepcion-incompleta'));
            return;
          }
          loteEsperado++;
          const r = await aplicarRemotas(ctx, m.filas, `wifi:${remoto?.dispositivo ?? '?'}`);
          aplicado.filas += r.aplicados;
          aplicado.descartes += r.descartes;
          aplicado.invalidos += r.invalidos;
          aplicado.avisos.push(...r.avisos);
          for (const tabla of r.tablas) aplicado.tablas.add(tabla);
          aplicado.refs.push(...r.refs);
          filasRecibidas += m.filas.length;
          progreso.recibidas += m.filas.length;
          publicar({});
          enviar({ t: 'ack', n: m.n });
          break;
        }
        case 'ack':
          if (confirmacion) {
            confirmacion(m.n);
            confirmacion = undefined;
          }
          break;
        case 'fin': {
          // El cursor solo avanza si llegó TODO lo anunciado. Si falta
          // algo, la sesión falla sin guardar cursor ni confirmar: la
          // próxima vuelve a pedir desde el mismo punto y lo ya
          // aplicado es idempotente. Guardarlo igual era dar por
          // recibido lo que nunca llegó.
          if (!cabRemota || !remoto || filasRecibidas !== cabRemota.filas) {
            fallar(new Error('recepcion-incompleta'));
            return;
          }
          if (aplicado.invalidos > 0) {
            // Llegó todo, pero parte no se pudo aplicar: el cursor NO
            // avanza (esas filas se volverán a pedir) y se avisa. La
            // sesión sí cierra: el otro teléfono envió bien.
            aplicado.avisos.push(
              'Parte de lo recibido no se pudo aplicar y quedó en descartes: no se marcó como recibido y se volverá a pedir en la próxima sincronización.'
            );
          } else {
            await meta.put({ clave: cursorDe(remoto.dispositivo), value: cabRemota.hasta });
            cursorAvanzado = true;
          }
          enviar({ t: 'fin-ok' });
          recepcionCerrada = true;
          void comprobar();
          break;
        }
        case 'fin-ok':
          envioConfirmado = true;
          void comprobar();
          break;
      }
    }

    armar();
    canal.abierto
      .then(async () => {
        if (auth?.enviar) {
          // Quien se une abre el reto mutuo v2: sal y reto aleatorios,
          // sin material del código, y deriva K en paralelo mientras el
          // creador demuestra conocerlo. Sin WebCrypto no hay prueba
          // segura: se falla cerrado, nunca se degrada a la huella.
          if (!crypto?.subtle) throw new Error('auth-no-disponible');
          const sal = aleatorioHexAuth();
          retoUnionPropio = aleatorioHexAuth();
          claveMutuaPropia = derivarClaveMutua(auth.enviar, sal);
          // Si la derivación fallara y la sesión muere antes de usarla,
          // que no quede un rechazo sin atender.
          claveMutuaPropia.catch(() => undefined);
          enviar({ t: 'auth-reto', v: 2, sal, reto: retoUnionPropio });
        } else if (auth?.esperado) {
          // Quien creó espera la autenticación del otro antes de saludar.
        } else {
          enviarHola();
        }
      })
      .catch(fallar);
    canal.alRecibir((texto) => {
      armar();
      cola = cola.then(() => procesar(texto)).catch(fallar);
    });
  });
}
