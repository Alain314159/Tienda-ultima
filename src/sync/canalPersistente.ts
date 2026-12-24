/**
 * Canal persistente local (Lote A7, diseño §3.2–§3.4, piezas 3, 4 y 17).
 *
 * El emparejamiento WiFi pasa de puntual a persistente: una vez emparejados,
 * el canal WebRTC entre jefe y empleado vive abierto mientras estén en la
 * misma red, con latido/presencia, reconexión automática y empuje inmediato
 * de `cambios` al cobrar (< 1 s en la misma WiFi).
 *
 * Qué reutiliza y qué NO toca:
 * - Reutiliza `Canal` y `cursorDe` de `enlace.ts`, y `obtenerCambiosDesde` /
 *   `aplicarRemotas` de `motor.ts`: el mismo registro de `cambios` y las
 *   mismas reglas de conflicto que la sync puntual y que la nube. La
 *   diferencia con `sincronizarPorCanal` es que esa sesión CIERRA el canal
 *   al terminar; aquí el canal vive abierto y los deltas viajan sueltos.
 * - NO toca `nube.ts`: la señalización (Supabase Broadcast) la abre quien
 *   crea el canal, vía la fábrica `abrirCanal` inyectada (en la app, el
 *   store; en las pruebas, un par de canales de memoria). A9b lo evita.
 * - NO compacta `cambios`: un delta que aún no ha recibido el otro lado
 *   tiene que seguir en la tabla para reenviarse al reconectar. La
 *   compactación la siguen haciendo las sesiones puntuales y la nube.
 *
 * Protocolo (JSON por el canal, en los dos sentidos — SYNC MUTUO):
 * - `latido` {dispositivo, nombre, rol, hora, empleadoId?, pendientes?}: presencia.
 *   Cada lado lo emite cada `latidoMs` y responde al primer latido del
 *   otro con uno propio, para que la presencia sea simétrica y rápida.
 *   `pendientes` (Lote A10) es el número de ventas sin sincronizar que
 *   anuncia el emisor: el jefe lo usa en el cierre de día
 *   («Falta Luis: 3 ventas sin sincronizar»).
 * - `pedir` {desde}: «envíame lo posterior a este cursor» (el cursor
 *   guardado en `syncMeta` con `cursorDe(peer)`, el mismo de enlace.ts).
 * - `delta` {de, filas, hasta}: filas de `cambios` (o vacías si no hay
 *   nada nuevo). Quien recibe las aplica con `aplicarRemotas` (idempotente:
 *   que el mismo cambio llegue por local y por nube no duplica nada) y
 *   guarda el cursor.
 * - `delta-ack` {hasta}: el otro confirma hasta dónde recibió; sirve para
 *   medir la latencia del empuje (del envío al acuse).
 *
 * Al cobrar, el empuje es inmediato: el controlador observa la tabla
 * `cambios` (gancho Dexie `creating`; las aplicaciones remotas pasan por
 * `sinRegistrar`, así que no se re-empuja lo que acaba de llegar) y empuja
 * lo pendiente sin esperar al siguiente latido. No toca `useCobro.ts`:
 *   el cobro ya registra la venta en `cambios` atómicamente.
 *
 * Redescubrimiento local (pieza 4): el jefe anuncia su presencia por
 * `BroadcastChannel` (`tp-red-tienda`) en cada latido; el empleado que
 * recuerda a ese jefe y está en `reconectando`/`sin-red` reintenta al
 * oírlo. LÍMITE HONESTO: `BroadcastChannel` solo llega a pestañas del
 * mismo origen (mismo navegador): es lo que permite probar jefe +
 * empleado en dos pestañas del navegador. Entre dos teléfonos distintos,
 * la reapertura usa la señalización (Supabase Broadcast, con internet) o
 * el QR de SyncWifi («Volver a conectar») si no hay internet: una PWA no
 * tiene UDP/mDNS para anunciarse en la red. El emparejamiento recordado
 * (dispositivo + código de sala) vive en `localStorage`, como las
 * invitaciones del jefe (`tp-equipo-invitaciones`).
 *
 * MODO SOLO: el controlador no se crea si no hay empleados emparejados
 * (lo decide el store): el jefe solo no ve nada ni gasta nada.
 */
import { aplicarRemotas, obtenerCambiosDesde, obtenerEstadoCompleto } from './motor';
import type { ContextoSync } from './motor';
import type { FilaRemota } from './tipos';
import { cursorDe } from './enlace';
import type { Canal } from './enlace';
import { parsearCursor, parsearMensajeCanal } from '../schemas/frontera';
import { claveLocal } from '../services/registroTiendas';

export type EstadoCanal = 'apagado' | 'conectando' | 'conectado' | 'reconectando' | 'sin-red';
export type RolCanal = 'jefe' | 'empleado';

/** Latido de presencia de un teléfono del equipo. */
export interface Latido {
  dispositivo: string;
  nombre: string;
  rol: RolCanal;
  /** ms (Date.now) del emisor. */
  hora: number;
  /** Id del empleado (solo lo lleva el latido del empleado). */
  empleadoId?: string | undefined;
  /**
   * Ventas sin sincronizar del emisor (Lote A10, cierre de día):
   * el jefe lo usa para saber si al empleado le falta algo por
   * mandar. Ausente = sin dato (el otro lado no lo anuncia).
   */
  pendientes?: number | undefined;
}

/** Emparejamiento recordado: con qué jefe/empleado reabrir el canal. */
export interface EmparejamientoRecordado {
  /** Marca `dispositivo` del otro teléfono (`dev_…`). */
  remotoDispositivo: string;
  /** Nombre para mostrar («Teléfono de Ana», «Jefe»). */
  remotoNombre: string;
  rolRemoto: RolCanal;
  /** Id del empleado, cuando se conoce (lado jefe). */
  empleadoId?: string;
  /**
   * De qué lado está ESTE teléfono en este emparejamiento (lo sabe
   * SyncWifi al emparejar: el creador es el jefe, quien se une es el
   * empleado). Sin él, el store lo deduce de la sesión del empleado;
   * con él, el lado es seguro incluso antes del primer inicio de sesión
   * del empleado (cuando su teléfono ya tiene la tabla `empleados`
   * sincronizada y parecería un jefe).
   */
  rolLocal?: RolCanal;
  /**
   * Código de sala de 6 dígitos para reabrir la señalización sin QR.
   * Sin él (emparejamiento solo por QR) la reapertura es manual
   * («Volver a conectar» en SyncWifi). Misma sensibilidad que las
   * invitaciones del jefe: vive solo en este teléfono, nunca se sincroniza.
   */
  codigoSala?: string;
  /** Último contacto ISO con ese teléfono. */
  ultimoContacto?: string;
}

/** Clave en `localStorage` de los emparejamientos recordados de ESTA tienda (histórica en la principal). */
export const CLAVE_EMPAREJAMIENTOS = claveLocal('tp-canal-persistente');
/** Nombre del canal de anuncio local (pestañas del mismo origen). */
export const CANAL_ANUNCIO = 'tp-red-tienda';

/** Latido cada 15 s; sin latido en 45 s el otro se da por desconectado. */
export const LATIDO_MS = 15_000;
export const PRESENCIA_MS = 45_000;
/**
 * Latido con la app oculta (oleada batería/sync): 60 s en vez de 15.
 * El latido anuncia `fondo: true` y el otro lado alarga su ventana
 * de presencia a `PRESENCIA_FONDO_MS`, así espaciar no se lee como
 * caída. Al volver a primer plano el latido retoma los 15 s en el
 * siguiente envío (y el store reintenta/reconecta al volver).
 */
export const LATIDO_FONDO_MS = 60_000;
export const PRESENCIA_FONDO_MS = LATIDO_FONDO_MS + 45_000;
/** Espera máxima a que el canal WebRTC se abra en cada intento. */
export const ESPERA_CONEXION_MS = 30_000;
/** Reintento del empuje tras un cambio local (debounce, ms). */
export const EMPUJE_DEBOUNCE_MS = 50;

/** Almacenamiento mínimo para los emparejamientos (localStorage o falso). */
export interface Almacen {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}

/** Anuncio local mínimo (BroadcastChannel real o falso en pruebas). */
export interface CanalAnuncio {
  postMessage(mensaje: unknown): void;
  onmessage: ((mensaje: unknown) => void) | null;
  close(): void;
}

export interface OpcionesCanalPersistente {
  ctx: ContextoSync;
  nombre: string;
  rol: RolCanal;
  /** Id del empleado (solo el lado empleado). */
  empleadoId?: string;
  /**
   * Ventas sin sincronizar que anuncia este lado en cada latido
   * (Lote A10, cierre de día). Sin proveedor, el latido no lleva
   * `pendientes`. Puede ser asíncrono (una lectura de Dexie).
   */
  pendientesActuales?: () => Promise<number> | number;
  /**
   * Abre un canal NUEVO en cada intento (un RTCPeerConnection cerrado no
   * se reutiliza: cada intento crea su oferta/respuesta). En la app es
   * WebRTC por señalización; en pruebas, un canal de memoria. Rechazar
   * con `sin-senal` significa «sin forma de reabrir solo» (p. ej. sin
   * código de sala y sin internet): el canal queda en `sin-red` sin
   * reintentar en bucle, a la espera de «Volver a conectar».
   */
  abrirCanal: () => Promise<Canal>;
  latidoMs?: number;
  /** Solo pruebas: latido espaciado con la app oculta. */
  latidoFondoMs?: number;
  /** Solo pruebas: visibilidad falsa (por defecto, la del documento). */
  esVisible?: () => boolean;
  presenciaMs?: number;
  esperaConexionMs?: number;
  /** Base del backoff de reconexión (1 s, 2 s, 4 s… hasta el tope). */
  reintentoBaseMs?: number;
  reintentoMaxMs?: number;
  /** Solo pruebas: reloj inyectado. */
  ahora?: () => number;
  /** Solo pruebas: emparejamientos en memoria en vez de localStorage. */
  almacen?: Almacen | null;
  /** Solo pruebas: anuncio local falso. `null` = sin anuncio. */
  anuncio?: CanalAnuncio | null;
  alEstado?: (estado: EstadoCanal) => void;
  alLatido?: (latido: Latido | null) => void;
  /** Resumen de cada delta aplicado: filas, tablas tocadas, origen. */
  alDelta?: (resumen: {
    aplicados: number;
    tablas: string[];
    refs: { tabla: string; id: string }[];
    de: string;
  }) => void;
}

/** Backoff de reconexión: base, doble en cada intento, con tope. */
export function retrasoReintento(intento: number, baseMs = 1000, maxMs = 30_000): number {
  if (intento < 1) intento = 1;
  return Math.min(baseMs * 2 ** (intento - 1), maxMs);
}

function esRegistro(v: unknown): v is EmparejamientoRecordado {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  const textoOk = (x: unknown, max: number) => x === undefined || (typeof x === 'string' && x.length <= max);
  return (
    typeof r.remotoDispositivo === 'string' &&
    r.remotoDispositivo.length > 0 &&
    r.remotoDispositivo.length <= 256 &&
    typeof r.remotoNombre === 'string' &&
    r.remotoNombre.length <= 300 &&
    (r.rolRemoto === 'jefe' || r.rolRemoto === 'empleado') &&
    textoOk(r.empleadoId, 256) &&
    textoOk(r.codigoSala, 32) &&
    textoOk(r.ultimoContacto, 64) &&
    (r.rolLocal === undefined || r.rolLocal === 'jefe' || r.rolLocal === 'empleado')
  );
}

/** Lee los emparejamientos recordados (lista vacía si no hay o están rotos). */
export function leerEmparejamientos(almacen: Almacen | null | undefined): EmparejamientoRecordado[] {
  if (!almacen) return [];
  try {
    const crudo = almacen.getItem(CLAVE_EMPAREJAMIENTOS);
    if (!crudo) return [];
    const lista = JSON.parse(crudo) as unknown;
    if (!Array.isArray(lista)) return [];
    return lista.filter(esRegistro);
  } catch {
    return [];
  }
}

/** Guarda (o actualiza) un emparejamiento, por dispositivo remoto. */
export function recordarEmparejamiento(almacen: Almacen | null | undefined, reg: EmparejamientoRecordado): void {
  if (!almacen) return;
  try {
    const lista = leerEmparejamientos(almacen).filter((r) => r.remotoDispositivo !== reg.remotoDispositivo);
    lista.push(reg);
    almacen.setItem(CLAVE_EMPAREJAMIENTOS, JSON.stringify(lista));
  } catch {
    // Sin almacenamiento: el emparejamiento solo vive en memoria.
  }
}

/** Olvida el emparejamiento con ese dispositivo remoto. */
export function olvidarEmparejamiento(almacen: Almacen | null | undefined, remotoDispositivo: string): void {
  if (!almacen) return;
  try {
    const lista = leerEmparejamientos(almacen).filter((r) => r.remotoDispositivo !== remotoDispositivo);
    if (lista.length) almacen.setItem(CLAVE_EMPAREJAMIENTOS, JSON.stringify(lista));
    else almacen.removeItem(CLAVE_EMPAREJAMIENTOS);
  } catch {
    // Best-effort.
  }
}

type MensajeCanal =
  | {
      t: 'latido';
      dispositivo: string;
      nombre: string;
      rol: RolCanal;
      hora: number;
      empleadoId?: string;
      pendientes?: number;
      fondo?: boolean;
    }
  | { t: 'pedir'; desde: number }
  | { t: 'delta'; de: string; filas: FilaRemota[]; hasta: number }
  | { t: 'delta-ack'; hasta: number };

// El sobre se parsea con la frontera compartida (`parsearMensajeCanal`):
// tipos, rangos y topes por mensaje; lo malformado se ignora sin tocar
// cursor ni aplicar filas a medias. Las filas del delta las parsea el
// motor fila a fila (cuarentena sin tumbar el lote).

/** Canal WebRTC que vive abierto y se reabre solo (diseño §3.2, pieza 3). */
export class CanalPersistente {
  readonly rol: RolCanal;
  estado: EstadoCanal = 'apagado';
  /** Último latido recibido del otro teléfono (null = sin presencia). */
  remoto: Latido | null = null;
  /** Latencia del último empuje confirmado (ms, del envío al acuse). */
  ultimaLatenciaMs: number | null = null;
  /** Intentos de reconexión seguidos (0 = conectado o aún no se intentó). */
  intentos = 0;

  private readonly opciones: OpcionesCanalPersistente;
  private canal: Canal | null = null;
  private generacion = 0;
  private temporizadorReconexion: ReturnType<typeof setTimeout> | undefined;
  private temporizadorLatido: ReturnType<typeof setTimeout> | undefined;
  /** Ventana de presencia que anuncia el otro lado (fondo = más larga). */
  private presenciaRemotaMs = 0;
  private intervaloVigilancia: ReturnType<typeof setInterval> | undefined;
  private temporizadorEmpuje: ReturnType<typeof setTimeout> | undefined;
  /** Hasta dónde envié ya por este canal (memoria; al reconectar manda `pedir`). */
  private enviadoHasta = 0;
  private empujePendiente: { hasta: number; t0: number } | null = null;
  private ultimoLatidoMs = 0;
  private ganchoCambios: ((...args: unknown[]) => void) | null = null;
  private anuncio: CanalAnuncio | null | undefined;

  constructor(opciones: OpcionesCanalPersistente) {
    this.opciones = opciones;
    this.rol = opciones.rol;
  }

  private ahora(): number {
    return this.opciones.ahora?.() ?? Date.now();
  }

  private avisarEstado(estado: EstadoCanal): void {
    this.estado = estado;
    this.opciones.alEstado?.(estado);
  }

  /** Abre el canal (si no está abierto) y empieza latido + vigilancia. */
  iniciar(): void {
    if (this.estado !== 'apagado') return;
    this.generacion++;
    this.avisarEstado('conectando');
    this.abrirAnuncio();
    try {
      document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    } catch {
      // Sin documento (pruebas): el latido sigue por su cadena.
    }
    void this.conectar();
  }

  /**
   * Al volver a primer plano, latido inmediato y ritmo corto: sin
   * esto la presencia tardaba hasta un latido espaciado (60 s) en
   * refrescarse tras volver, aunque el canal siguiera vivo.
   */
  private alCambiarVisibilidad = (): void => {
    if (this.estado !== 'conectado' || !this.esVisible()) return;
    void this.enviarLatido();
    this.programarLatido();
  };

  /** Cierra el canal y para latido, vigilancia y reintentos. */
  detener(): void {
    this.generacion++;
    try {
      document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
    } catch {
      // Best-effort.
    }
    clearTimeout(this.temporizadorReconexion);
    clearTimeout(this.temporizadorEmpuje);
    clearTimeout(this.temporizadorLatido);
    clearInterval(this.intervaloVigilancia);
    this.temporizadorReconexion = undefined;
    this.temporizadorEmpuje = undefined;
    this.temporizadorLatido = undefined;
    this.intervaloVigilancia = undefined;
    this.dejarDeObservarCambios();
    try {
      this.canal?.cerrar();
    } catch {
      // Ya estaba cerrado.
    }
    this.canal = null;
    try {
      this.anuncio?.close();
    } catch {
      // Best-effort.
    }
    this.anuncio = null;
    this.remoto = null;
    this.empujePendiente = null;
    this.avisarEstado('apagado');
  }

  /** Reintenta ahora mismo (al volver a primer plano o al oír el anuncio). */
  reintentarAhora(): void {
    if (this.estado === 'apagado' || this.estado === 'conectado') return;
    clearTimeout(this.temporizadorReconexion);
    this.temporizadorReconexion = undefined;
    void this.conectar();
  }

  /** El transporte avisa de que el canal se cayó (ICE failed, p. ej.). */
  notificarCaida(): void {
    if (this.estado !== 'conectado' && this.estado !== 'conectando') return;
    try {
      this.canal?.cerrar();
    } catch {
      // Ya estaba cerrado.
    }
    this.canal = null;
    this.pasarAReconexion();
  }

  /**
   * Empuja lo pendiente al otro teléfono AHORA (al cobrar, o al pulsar
   * «Sincronizar ahora»). Devuelve false si no hay canal o no hay nada
   * nuevo. La latencia real (hasta el acuse) queda en `ultimaLatenciaMs`.
   */
  async empujarCambiosPendientes(): Promise<boolean> {
    if (this.estado !== 'conectado' || !this.canal || !this.remoto) return false;
    const t0 = Date.now();
    const { filas, hasta } = await obtenerCambiosDesde(this.opciones.ctx, this.enviadoHasta, {
      sinOrigen: `wifi:${this.remoto.dispositivo}`,
    });
    if (filas.length === 0) return false;
    this.enviar({ t: 'delta', de: this.opciones.ctx.seg.idDispositivo, filas, hasta });
    this.enviadoHasta = hasta;
    this.empujePendiente = { hasta, t0 };
    return true;
  }

  /**
   * Pide al otro teléfono lo que me falta desde mi cursor guardado
   * (Lote A10, cierre de día: el jefe pide a cada empleado sus
   * cambios pendientes). El otro responde con un `delta`. No hace nada
   * si no hay canal o no se conoce al otro lado.
   */
  async pedirCambios(): Promise<void> {
    if (this.estado !== 'conectado' || !this.canal || !this.remoto) return;
    const desde = await this.cursorPara(this.remoto.dispositivo);
    this.enviar({ t: 'pedir', desde });
  }

  private abrirAnuncio(): void {
    if (this.opciones.anuncio !== undefined) {
      this.anuncio = this.opciones.anuncio;
    } else if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.anuncio = new BroadcastChannel(CANAL_ANUNCIO) as unknown as CanalAnuncio;
      } catch {
        this.anuncio = null;
      }
    } else {
      this.anuncio = null;
    }
    if (!this.anuncio) return;
    this.anuncio.onmessage = (mensaje: unknown) => {
      // Solo el empleado escucha: el jefe anuncia, no se re-conecta a sí mismo.
      if (this.rol !== 'empleado' || this.estado === 'apagado' || this.estado === 'conectado') return;
      const m = mensaje as Record<string, unknown>;
      if (!m || m.t !== 'anuncio' || typeof m.dispositivo !== 'string') return;
      const recordados = leerEmparejamientos(this.opciones.almacen ?? almacenGlobal());
      if (recordados.some((r) => r.remotoDispositivo === m.dispositivo)) this.reintentarAhora();
    };
  }

  private async conectar(): Promise<void> {
    const gen = this.generacion;
    // Sin red del sistema no hay señalización que reabrir: se queda en
    // `sin-red` hasta que vuelva (el store reintenta al oír `online`).
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (gen === this.generacion) this.avisarEstado('sin-red');
      return;
    }
    this.intentos++;
    if (this.estado !== 'conectando' && this.estado !== 'reconectando') this.avisarEstado('conectando');
    else if (this.intentos > 1) this.avisarEstado('reconectando');
    // Lo nuevo desde aquí es lo que el empuje proactivo envía: lo anterior
    // lo pide el otro lado con su cursor guardado (`pedir` al primer
    // latido). Se lee ANTES de abrir el canal: una venta en esa ventana
    // quedaría fuera del empuje si se leyera después.
    try {
      this.enviadoHasta = (await this.opciones.ctx.db.table('cambios').orderBy('id').last())?.id ?? 0;
    } catch {
      this.enviadoHasta = 0;
    }
    try {
      const canal = await this.opciones.abrirCanal();
      if (gen !== this.generacion) {
        try {
          canal.cerrar();
        } catch {
          // Best-effort.
        }
        return;
      }
      this.canal = canal;
      canal.alRecibir((texto) => {
        void this.alRecibir(texto).catch(() => undefined);
      });
      await conTope(canal.abierto, this.opciones.esperaConexionMs ?? ESPERA_CONEXION_MS);
      if (gen !== this.generacion) return;
      this.intentos = 0;
      this.avisarEstado('conectado');
      void this.enviarLatido();
      this.observarCambios();
      this.programarLatido();
      clearInterval(this.intervaloVigilancia);
      // La vigilancia corre al menos dos veces por ventana de presencia:
      // con presencia corta (pruebas) no puede esperar 5 s a detectar la caída.
      const cadaVigilancia = Math.min(5000, Math.max(100, (this.opciones.presenciaMs ?? PRESENCIA_MS) / 2));
      this.intervaloVigilancia = setInterval(() => this.vigilarPresencia(), cadaVigilancia);
    } catch (e) {
      if (gen !== this.generacion) return;
      // Sin forma de reabrir solo (sin código de sala, sin internet):
      // no se reintenta en bucle; lo reabre «Volver a conectar» (QR).
      if (e instanceof Error && e.message === 'sin-senal') {
        this.avisarEstado('sin-red');
        return;
      }
      this.pasarAReconexion();
    }
  }

  private pasarAReconexion(): void {
    const gen = this.generacion;
    clearTimeout(this.temporizadorLatido);
    clearInterval(this.intervaloVigilancia);
    this.temporizadorLatido = undefined;
    this.presenciaRemotaMs = 0;
    this.intervaloVigilancia = undefined;
    this.dejarDeObservarCambios();
    this.remoto = null;
    this.opciones.alLatido?.(null);
    this.avisarEstado('reconectando');
    const ms = retrasoReintento(this.intentos, this.opciones.reintentoBaseMs, this.opciones.reintentoMaxMs);
    clearTimeout(this.temporizadorReconexion);
    this.temporizadorReconexion = setTimeout(() => {
      if (gen === this.generacion) void this.conectar();
    }, ms);
  }

  private vigilarPresencia(): void {
    if (this.estado !== 'conectado' || !this.remoto) return;
    // Si el otro anunció latido espaciado en fondo, su ventana es la
    // larga: espaciar por batería no es una caída.
    const ventana = Math.max(this.opciones.presenciaMs ?? PRESENCIA_MS, this.presenciaRemotaMs);
    if (this.ahora() - this.ultimoLatidoMs > ventana) {
      // El otro dejó de latir: el canal está muerto aunque no avisara.
      this.notificarCaida();
    }
  }

  private enviar(m: MensajeCanal): void {
    try {
      this.canal?.enviar(JSON.stringify(m));
    } catch {
      // Enviar por un canal caído no puede tumbar el controlador.
    }
  }

  private esVisible(): boolean {
    if (this.opciones.esVisible) return this.opciones.esVisible();
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
  }

  /**
   * Cadena del latido: cada envío programa el siguiente según la
   * visibilidad de ese momento (15 s visible, 60 s oculta). No es
   * un intervalo fijo: al ocultar se espacia sin tocar el canal y
   * al volver se retoma el ritmo corto en el próximo latido.
   */
  private programarLatido(): void {
    clearTimeout(this.temporizadorLatido);
    const ms = this.esVisible()
      ? (this.opciones.latidoMs ?? LATIDO_MS)
      : (this.opciones.latidoFondoMs ?? LATIDO_FONDO_MS);
    this.temporizadorLatido = setTimeout(() => {
      this.temporizadorLatido = undefined;
      if (this.estado !== 'conectado') return;
      void this.enviarLatido();
      this.programarLatido();
    }, ms);
  }

  private async enviarLatido(): Promise<void> {
    if (this.estado !== 'conectado' || !this.canal) return;
    // El conteo puede ser asíncrono (lectura de Dexie); si falla, el
    // latido sale sin `pendientes` (sin dato, no con un cero falso).
    let pendientes: number | undefined;
    if (this.opciones.pendientesActuales) {
      try {
        pendientes = await this.opciones.pendientesActuales();
      } catch {
        pendientes = undefined;
      }
    }
    const latido: MensajeCanal = {
      t: 'latido',
      dispositivo: this.opciones.ctx.seg.idDispositivo,
      nombre: this.opciones.nombre,
      rol: this.opciones.rol,
      hora: this.ahora(),
      ...(this.opciones.empleadoId ? { empleadoId: this.opciones.empleadoId } : {}),
      ...(pendientes !== undefined ? { pendientes } : {}),
      ...(!this.esVisible() ? { fondo: true } : {}),
    };
    this.enviar(latido);
    // El jefe anuncia su presencia en la red en cada latido (pieza 4).
    if (this.rol === 'jefe') {
      try {
        this.anuncio?.postMessage({ t: 'anuncio', dispositivo: latido.dispositivo, nombre: latido.nombre });
      } catch {
        // Best-effort.
      }
    }
  }

  private async alRecibir(texto: string): Promise<void> {
    if (this.estado !== 'conectado' && this.estado !== 'conectando') return;
    const sobre = parsearMensajeCanal(texto);
    if (!sobre.ok) return;
    const m = sobre.mensaje as MensajeCanal;
    switch (m.t) {
      case 'latido': {
        const primero = !this.remoto || this.remoto.dispositivo !== m.dispositivo;
        this.remoto = {
          dispositivo: m.dispositivo,
          nombre: m.nombre,
          rol: m.rol,
          hora: m.hora,
          empleadoId: m.empleadoId,
          pendientes: m.pendientes,
        };
        this.ultimoLatidoMs = this.ahora();
        this.presenciaRemotaMs = m.fondo ? PRESENCIA_FONDO_MS : 0;
        this.opciones.alLatido?.(this.remoto);
        if (primero) {
          // Presencia simétrica y rápida: respondo con mi latido y le
          // pido lo que me falta desde mi cursor guardado.
          void this.enviarLatido();
          const desde = await this.cursorPara(m.dispositivo);
          this.enviar({ t: 'pedir', desde });
        }
        break;
      }
      case 'pedir': {
        await this.enviarDelta(m.desde);
        break;
      }
      case 'delta': {
        const r = await aplicarRemotas(this.opciones.ctx, m.filas, `wifi:${m.de}`);
        if (r.invalidos > 0) {
          // Parte del delta no se aplicó: ni cursor ni ack. Guardar el
          // cursor daba por recibido lo descartado y no se volvía a
          // pedir nunca; sin ack, el emisor sabe que no quedó
          // confirmado y al reconectar se pide desde el cursor viejo.
          this.opciones.alDelta?.({ aplicados: r.aplicados, tablas: r.tablas, refs: r.refs, de: m.de });
          break;
        }
        try {
          await this.opciones.ctx.db.table('syncMeta').put({ clave: cursorDe(m.de), value: m.hasta });
        } catch {
          // Sin cursor guardado, la próxima vez pide desde el último
          // válido: no se pierde nada, solo viaja de más.
        }
        this.enviar({ t: 'delta-ack', hasta: m.hasta });
        this.opciones.alDelta?.({ aplicados: r.aplicados, tablas: r.tablas, refs: r.refs, de: m.de });
        break;
      }
      case 'delta-ack': {
        if (this.empujePendiente && m.hasta >= this.empujePendiente.hasta) {
          this.ultimaLatenciaMs = Date.now() - this.empujePendiente.t0;
          this.empujePendiente = null;
        }
        break;
      }
    }
  }

  private async enviarDelta(desde: number): Promise<void> {
    if (this.estado !== 'conectado' || !this.canal || !this.remoto) return;
    const maximo = (await this.opciones.ctx.db.table('cambios').orderBy('id').last())?.id ?? 0;
    // Sin cursor (-1, primera vez) o con un cursor que ya no existe
    // aquí (base restaurada/borrada: los ids volvieron atrás), el
    // incremental no basta: desde -1 solo viajan filas con entrada en
    // `cambios` (las anteriores al seguimiento se quedaban fuera) y
    // desde un cursor mayor que el máximo no viaja nada nunca. Como
    // en la sesión puntual (enlace.ts), va el estado completo.
    if (desde < 0 || desde > maximo) {
      const filas = await obtenerEstadoCompleto(this.opciones.ctx);
      this.enviar({ t: 'delta', de: this.opciones.ctx.seg.idDispositivo, filas, hasta: maximo });
      this.enviadoHasta = Math.max(this.enviadoHasta, maximo);
      return;
    }
    const { filas, hasta } = await obtenerCambiosDesde(this.opciones.ctx, desde, {
      sinOrigen: `wifi:${this.remoto.dispositivo}`,
    });
    this.enviar({ t: 'delta', de: this.opciones.ctx.seg.idDispositivo, filas, hasta });
    this.enviadoHasta = Math.max(this.enviadoHasta, hasta);
  }

  private async cursorPara(dispositivoRemoto: string): Promise<number> {
    try {
      const guardado = await this.opciones.ctx.db.table('syncMeta').get(cursorDe(dispositivoRemoto));
      return parsearCursor(guardado?.value) ?? -1;
    } catch {
      return -1;
    }
  }

  /**
   * Observa `cambios`: cada escritura local nueva empuja lo pendiente
   * (debounce 50 ms, coalescido). Las aplicaciones remotas pasan por
   * `sinRegistrar`, así que no se re-empuja lo que acaba de llegar.
   */
  private observarCambios(): void {
    if (this.ganchoCambios) return;
    try {
      const tabla = this.opciones.ctx.db.table('cambios') as unknown as {
        hook?: (evento: string, fn: (...args: unknown[]) => void) => void;
      };
      if (typeof tabla.hook !== 'function') return;
      const fn = (): void => {
        clearTimeout(this.temporizadorEmpuje);
        this.temporizadorEmpuje = setTimeout(() => {
          void this.empujarCambiosPendientes().catch(() => undefined);
        }, EMPUJE_DEBOUNCE_MS);
      };
      this.ganchoCambios = fn;
      tabla.hook('creating', fn);
    } catch {
      // Sin gancho, el empuje sigue funcionando a mano y por latido.
    }
  }

  private dejarDeObservarCambios(): void {
    if (!this.ganchoCambios) return;
    try {
      const tabla = this.opciones.ctx.db.table('cambios') as unknown as {
        hook?: (evento: string) => { unsubscribe?: (fn: (...args: unknown[]) => void) => void };
      };
      tabla.hook?.('creating').unsubscribe?.(this.ganchoCambios);
    } catch {
      // Best-effort.
    }
    this.ganchoCambios = null;
  }
}

/** `localStorage` si existe; null en pruebas sin DOM. */
export function almacenGlobal(): Almacen | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Sin almacenamiento.
  }
  return null;
}

function conTope<T>(promesa: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolver, rechazar) => {
    const temporizador = setTimeout(() => rechazar(new Error('tiempo-agotado')), ms);
    promesa.then(
      (v) => {
        clearTimeout(temporizador);
        resolver(v);
      },
      (e: unknown) => {
        clearTimeout(temporizador);
        rechazar(e instanceof Error ? e : new Error(String(e)));
      }
    );
  });
}
