/**
 * Sincronización por un canal directo (WiFi, cable, lo que sea). No sabe cómo
 * viajan los mensajes: solo pide un `Canal` que los entregue en orden. Usa el
 * mismo motor que la nube.
 *
 * Protocolo, idéntico en los dos extremos:
 * 1. `hola`: quién soy. Hace falta saberlo antes de pedir: el punto hasta el
 *    que el otro me envió está guardado bajo su identificador, no bajo el mío.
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
}

export interface OpcionesSesion {
  enProgreso?: (p: ProgresoSync) => void;
  /** Milisegundos sin recibir nada antes de dar el enlace por perdido. */
  sinActividadMs?: number;
  /** Lo mismo mientras el otro teléfono aún no se ha conectado, que suele tardar más. */
  esperaConexionMs?: number;
  filasPorLote?: number;
  /**
   * Autenticación de emparejamiento (1.7): el canal WebRTC va cifrado pero
   * cualquiera con el QR podía conectar. Ahora hace falta además el código
   * de 6 dígitos que muestra el creador del enlace.
   * - El creador pasa `{ esperado: codigo }`: verifica lo que envía el otro.
   * - El que se une pasa `{ enviar: codigo }`: lo escribe el usuario.
   * Sin `auth` no hay verificación (solo para pruebas locales).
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
  | { t: 'auth'; prueba: string }
  | { t: 'auth-ok' }
  | { t: 'auth-no' };

/**
 * Huella SHA-256 del secreto de emparejamiento: por el canal viaja la
 * huella, no el código. Sin WebCrypto (pruebas viejas) se usa el código
 * tal cual con un prefijo: el canal ya va cifrado (DTLS) y el código no
 * está en el QR, así que el secreto sigue siendo el código mismo.
 *
 * Exportada para el canal persistente (Lote A7): el emparejamiento
 * recordado guarda la huella, no el código, y la reapertura la verifica
 * con la misma función que la sesión puntual.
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
    const aplicado = { filas: 0, descartes: 0, invalidos: 0, avisos: [] as string[], tablas: new Set<string>() };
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
        enviado: propio.filas,
        aplicados: aplicado.filas,
        invalidos: aplicado.invalidos,
        cursorAvanzado,
        descartes: aplicado.descartes,
        avisos: aplicado.avisos,
        tablas: [...aplicado.tablas],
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
    const enviarHola = (): void => {
      enviar({ t: 'hola', dispositivo: ctx.seg.idDispositivo });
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
        for await (const pagina of iterarEstadoCompleto(ctx, filasPorLote)) {
          await enviarLote(n, pagina);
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
      if (!autenticado && m.t !== 'auth' && m.t !== 'auth-ok' && m.t !== 'auth-no') return;
      switch (m.t) {
        case 'auth':
          // Lado creador: verifica la huella que envía el otro.
          if (!auth?.esperado || autenticado) return;
          // Desde aquí el temporizador lo lleva el handshake (no el de
          // inactividad): la espera entre intentos es parte del intento.
          clearTimeout(temporizador);
          clearTimeout(temporizadorAuth);
          if (huellasIguales(m.prueba, await huellaSecreto(auth.esperado))) {
            autenticado = true;
            fallosAuth = 0;
            enviar({ t: 'auth-ok' });
            enviarHola();
            armar();
          } else {
            fallosAuth++;
            // W-P9: el fallo cuenta también fuera de la sesión: el creador
            // lo persiste por código/sala y la próxima sesión empieza ahí.
            auth?.alFalloAuth?.(fallosAuth);
            // Espera creciente antes de responder: probar códigos no puede
            // ser gratis ni instantáneo. Al llegar al máximo se corta la
            // sesión y el código viejo queda muerto (la UI genera uno nuevo).
            await esperarAuth(ESPERA_BASE_AUTH_MS * 2 ** (fallosAuth - 1));
            if (terminado) return;
            enviar({ t: 'auth-no' });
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
          }
          break;
        case 'auth-ok':
          // Lado que se une: el creador aceptó el código.
          if (!auth?.enviar || autenticado) return;
          autenticado = true;
          enviarHola();
          break;
        case 'auth-no':
          fallar(new Error('codigo-emparejamiento-incorrecto'));
          break;
        case 'hola':
          if (remoto) return;
          remoto = m;
          // Ya se conectó: desde aquí cuenta la espera corta.
          armar();
          void pedir().catch(fallar);
          break;
        case 'pide':
          if (pedido || !remoto) return;
          pedido = true;
          void emitir(m).catch(fallar);
          break;
        case 'cab':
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
          if (!cabRemota || m.n !== loteEsperado) {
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
          // Quien se une se autentica primero con el código que escribió.
          enviar({ t: 'auth', prueba: await huellaSecreto(auth.enviar) });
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
