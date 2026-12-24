/**
 * Tiempo real (Lote A9b): suscripción de la app a Supabase Realtime.
 *
 * «La tienda ahora mismo» se actualiza en vivo: la app abre un canal
 * `postgres_changes` sobre `sync_registros`, filtrado por su tienda
 * (`user_id=eq.<tienda>`), y al llegar un cambio hace un tirón corto
 * (`sync_tirar`) que recarga las vistas. Realtime es solo la campana:
 * no se aplica el evento directamente, se vuelve a tirar con el motor
 * probado; por eso no hace falta `REPLICA IDENTITY FULL` y un evento
 * perdido no corrompe nada (la vuelta de fondo de 45 s lo recupera).
 *
 * Ciclo de vida: lo habilita App.vue al arrancar (`iniciarTiempoReal`
 * en el store); la suscripción arranca sola cuando hay sesión
 * (`setSesion` la asegura) y se corta al cerrar sesión. Sin sesión o
 * sin tienda no hay suscripción (estado `sin-sesion`).
 *
 * Caídas: si el canal no llega a SUBSCRIBED en 15 s (o falla al
 * unirse) se reintenta con backoff (1 s, 2 s, 4 s… hasta 30 s). Si un
 * canal ya vivo se cae, la librería lo reune sola; si pasado el
 * backoff sigue caído, se recrea el canal. La sync de fondo (45 s) y
 * «Sincronizar ahora» quedan como respaldo: sin tiempo real la app
 * sigue al día, solo con más retraso.
 *
 * Verificación en vivo PENDIENTE: el websocket de Realtime no conecta
 * desde la VM de desarrollo (timeout 15 s, cierre 1006; hasta un canal
 * Broadcast sin RLS falla igual), así que esta clase solo está
 * verificada con tests unitarios y revisión de código. La prueba en
 * vivo se hace desde una red donde el websocket funcione, con
 * `tests/migracion-0004-verificacion-real.mjs` (ver docs/SINCRONIZACION.md
 * «Tiempo real»).
 */
import { supabase, conTimeout } from './nube';
import { identidadTiendaActiva, motivoBloqueoNubeTienda, type IdentidadTienda } from './tiendaSync';
import { Log } from '../services/logger';
import type { RealtimeChannel, SupabaseClient, REALTIME_SUBSCRIBE_STATES } from '@supabase/supabase-js';

/** Estados que ve la interfaz. */
export type EstadoTiempoReal = 'apagado' | 'sin-sesion' | 'conectando' | 'en-vivo' | 'error';

/** Nombre del canal Realtime de la app (uno por teléfono). */
export const CANAL_TIEMPO_REAL = 'tp-tiempo-real';

/**
 * Tiempo máximo de espera a que el canal pase a SUBSCRIBED (igual que
 * `canalSenalWifi`: 15 s bastan en una red normal y no dejan la app
 * colgada en una red mala).
 */
export const TIEMPO_SUSCRIPCION_MS = 15_000;

/**
 * Ventana del acelerador de eventos: una ráfaga (el jefe vende 10
 * veces seguidas) dispara como mucho un tirón corto al empezar y otro
 * al terminar la ventana, no uno por venta.
 */
export const INTERVALO_ACELERADOR_MS = 2_000;

/** Retardo entre reintentos: 1 s, 2 s, 4 s… con tope de 30 s. */
export function retardoReintentoTiempoReal(intento: number): number {
  return Math.min(1000 * 2 ** intento, 30_000);
}

export interface DepsTiempoReal {
  /** Solo tests: sustituye el cliente perezoso real de `nube.ts`. */
  obtenerCliente?: () => Promise<SupabaseClient>;
  /** Solo tests: sustituye el `rpc('mi_tienda')` real. */
  obtenerTiendaId?: (cliente: SupabaseClient) => Promise<string | null>;
  /** Solo tests: tienda activa local (multi-tienda). Por defecto, la del registro. */
  tiendaLocal?: IdentidadTienda;
  /** Se llama al recibir un cambio (ya acelerado): el tirón corto. */
  alCambio: () => void | Promise<void>;
  /** Se llama en cada cambio de estado (para que el store lo refleje). */
  alEstado?: (estado: EstadoTiempoReal) => void;
  /** Se llama al recibir cada evento (para la hora del último evento). */
  alEvento?: () => void;
  /** Solo tests: reloj (por defecto `Date.now`). */
  ahora?: () => number;
  /** Solo tests: espera máxima a SUBSCRIBED (por defecto 15 s). */
  tiempoSuscripcionMs?: number;
  /** Solo tests: ventana del acelerador (por defecto 2 s). */
  intervaloAceleradorMs?: number;
  /** Solo tests: retardo entre reintentos (por defecto backoff 1 s…30 s). */
  retardoReintento?: (intento: number) => number;
}

/** Resuelve la tienda de la sesión actual (`mi_tienda`, migración 0004). */
async function obtenerTiendaIdPorDefecto(cliente: SupabaseClient): Promise<string | null> {
  const { data, error } = await conTimeout(cliente.rpc('mi_tienda'), TIEMPO_SUSCRIPCION_MS, 'tiempo-real: mi_tienda');
  if (error) throw error;
  return typeof data === 'string' && data.length > 0 ? data : null;
}

export class TiempoReal {
  private estadoActual: EstadoTiempoReal = 'apagado';
  private canal: RealtimeChannel | null = null;
  /** Generación: subirla invalida reintentos y esperas pendientes. */
  private generacion = 0;
  private intento = 0;
  private temporizadorReintento: ReturnType<typeof setTimeout> | undefined;
  private temporizadorAcelerador: ReturnType<typeof setTimeout> | undefined;
  /** Espera a SUBSCRIBED en curso (se limpia al suscribir: si no, el temporizador queda colgado 15 s). */
  private temporizadorSuscripcion: ReturnType<typeof setTimeout> | undefined;
  private ultimoDisparoMs = 0;
  private eventoPendiente = false;
  /** Hora ISO del último evento recibido (null = ninguno aún). */
  ultimoEventoEn: string | null = null;
  /** Mensaje del último error (null = ninguno). */
  ultimoError: string | null = null;

  private readonly deps: DepsTiempoReal;

  constructor(deps: DepsTiempoReal) {
    this.deps = deps;
  }

  get estado(): EstadoTiempoReal {
    return this.estadoActual;
  }

  private cambiarEstado(estado: EstadoTiempoReal): void {
    this.estadoActual = estado;
    this.deps.alEstado?.(estado);
  }

  /**
   * Abre la suscripción. Idempotente: si ya está conectando o en vivo
   * no hace nada. Si no hay tienda, queda en `sin-sesion` sin reintentar
   * (no es un fallo de red: no hay nada a lo que suscribirse).
   */
  async iniciar(): Promise<void> {
    if (this.estadoActual === 'conectando' || this.estadoActual === 'en-vivo') return;
    // Multi-tienda: en una tienda que no es la principal la nube está
    // bloqueada (el servidor aún no distingue tiendas, ver tiendaSync):
    // ni suscripción ni campana que dispare vueltas condenadas. Queda
    // apagado, sin error: el mensaje claro lo da la vuelta de nube.
    if (motivoBloqueoNubeTienda(this.deps.tiendaLocal ?? identidadTiendaActiva())) {
      this.cambiarEstado('apagado');
      return;
    }
    const gen = ++this.generacion;
    // Un intento anterior pudo dejar un canal a medias (caído o sin
    // suscribir): se cierra antes de abrir uno nuevo para no tener dos
    // canales sobre el mismo tema disparando el tirón por duplicado.
    await this.cerrarCanal();
    if (gen !== this.generacion) return;
    this.cambiarEstado('conectando');
    let cliente: SupabaseClient;
    try {
      cliente = await (this.deps.obtenerCliente ?? (async () => await supabase()))();
    } catch (e) {
      return this.fallar(gen, e, 'No se pudo abrir el cliente de Supabase');
    }
    let tiendaId: string | null;
    try {
      tiendaId = await (this.deps.obtenerTiendaId ?? obtenerTiendaIdPorDefecto)(cliente);
    } catch (e) {
      return this.fallar(gen, e, 'No se pudo resolver la tienda');
    }
    if (gen !== this.generacion) return;
    if (!tiendaId) {
      this.cambiarEstado('sin-sesion');
      return;
    }
    const canal = cliente.channel(CANAL_TIEMPO_REAL);
    canal.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sync_registros', filter: `user_id=eq.${tiendaId}` },
      () => this.alRecibirCambio()
    );
    this.canal = canal;
    const suscrito = await this.esperarSuscripcion(canal, gen);
    if (gen !== this.generacion) return;
    if (!suscrito) {
      return this.fallar(gen, new Error(this.ultimoError ?? 'sin suscripción'), 'No se pudo suscribir el canal');
    }
    this.intento = 0;
    this.cambiarEstado('en-vivo');
  }

  /**
   * Espera a SUBSCRIBED con tope. El callback queda puesto: si un canal
   * ya vivo se cae después, `alCaerCanal` lo registra y la librería
   * intenta reunirlo sola.
   */
  private esperarSuscripcion(canal: RealtimeChannel, gen: number): Promise<boolean> {
    const tiempo = this.deps.tiempoSuscripcionMs ?? TIEMPO_SUSCRIPCION_MS;
    return new Promise<boolean>((resolver) => {
      let resuelto = false;
      const terminar = (ok: boolean) => {
        if (resuelto) return;
        resuelto = true;
        if (this.temporizadorSuscripcion !== undefined) {
          clearTimeout(this.temporizadorSuscripcion);
          this.temporizadorSuscripcion = undefined;
        }
        resolver(ok);
      };
      canal.subscribe((estadoCanal: REALTIME_SUBSCRIBE_STATES, err?: Error) => {
        if (gen !== this.generacion) return;
        if (estadoCanal === 'SUBSCRIBED') {
          terminar(true);
          // Una re-suscripción tras una caída también es «en vivo».
          if (this.estadoActual !== 'en-vivo') this.cambiarEstado('en-vivo');
        } else if (estadoCanal === 'CHANNEL_ERROR' || estadoCanal === 'TIMED_OUT' || estadoCanal === 'CLOSED') {
          this.ultimoError = err?.message ?? estadoCanal;
          if (!resuelto) {
            terminar(false);
          } else {
            this.alCaerCanal(gen);
          }
        }
      });
      this.temporizadorSuscripcion = setTimeout(() => {
        this.temporizadorSuscripcion = undefined;
        if (!resuelto) this.ultimoError = 'sin suscripción (timeout)';
        terminar(false);
      }, tiempo);
    });
  }

  /**
   * Un canal que estaba vivo se cayó: se marca el error y se deja que
   * la librería lo reuna sola; si pasado el backoff sigue caído, se
   * recrea el canal desde cero.
   */
  private alCaerCanal(gen: number): void {
    this.cambiarEstado('error');
    const retardo = (this.deps.retardoReintento ?? retardoReintentoTiempoReal)(this.intento++);
    this.temporizadorReintento = setTimeout(() => {
      this.temporizadorReintento = undefined;
      if (gen !== this.generacion) return;
      if (this.estadoActual !== 'error') return;
      void this.recrearCanal(gen);
    }, retardo);
  }

  private async recrearCanal(gen: number): Promise<void> {
    await this.cerrarCanal();
    if (gen !== this.generacion) return;
    await this.iniciar();
  }

  private async fallar(gen: number, error: unknown, mensaje: string): Promise<void> {
    if (gen !== this.generacion) return;
    this.ultimoError = error instanceof Error ? error.message : String(error);
    Log.warn(`tiempo-real: ${mensaje}`, error);
    await this.cerrarCanal();
    if (gen !== this.generacion) return;
    this.cambiarEstado('error');
    const retardo = (this.deps.retardoReintento ?? retardoReintentoTiempoReal)(this.intento++);
    this.temporizadorReintento = setTimeout(() => {
      this.temporizadorReintento = undefined;
      if (gen !== this.generacion) return;
      void this.iniciar();
    }, retardo);
  }

  /** Un evento Realtime: se registra y se dispara el tirón, acelerado. */
  private alRecibirCambio(): void {
    this.ultimoEventoEn = new Date().toISOString();
    this.deps.alEvento?.();
    const ahora = (this.deps.ahora ?? Date.now)();
    const ventana = this.deps.intervaloAceleradorMs ?? INTERVALO_ACELERADOR_MS;
    if (ahora - this.ultimoDisparoMs >= ventana) {
      this.ultimoDisparoMs = ahora;
      void this.deps.alCambio();
      return;
    }
    if (this.eventoPendiente) return;
    this.eventoPendiente = true;
    const espera = ventana - (ahora - this.ultimoDisparoMs);
    this.temporizadorAcelerador = setTimeout(() => {
      this.temporizadorAcelerador = undefined;
      this.eventoPendiente = false;
      this.ultimoDisparoMs = (this.deps.ahora ?? Date.now)();
      void this.deps.alCambio();
    }, espera);
  }

  private async cerrarCanal(): Promise<void> {
    const canal = this.canal;
    this.canal = null;
    if (!canal) return;
    try {
      await canal.unsubscribe();
    } catch {
      // Ya cerrado: no hay nada que hacer.
    }
  }

  /**
   * Reintento manual (botón «Reintentar» de la vista): resetea el
   * backoff y vuelve a intentar ahora mismo.
   */
  async reintentar(): Promise<void> {
    this.intento = 0;
    if (this.temporizadorReintento) {
      clearTimeout(this.temporizadorReintento);
      this.temporizadorReintento = undefined;
    }
    if (this.estadoActual === 'en-vivo' || this.estadoActual === 'conectando') return;
    await this.iniciar();
  }

  /** Corta la suscripción (al cerrar sesión). Invalida todo lo pendiente. */
  async detener(): Promise<void> {
    this.generacion++;
    if (this.temporizadorSuscripcion) {
      clearTimeout(this.temporizadorSuscripcion);
      this.temporizadorSuscripcion = undefined;
    }
    if (this.temporizadorReintento) {
      clearTimeout(this.temporizadorReintento);
      this.temporizadorReintento = undefined;
    }
    if (this.temporizadorAcelerador) {
      clearTimeout(this.temporizadorAcelerador);
      this.temporizadorAcelerador = undefined;
    }
    this.eventoPendiente = false;
    await this.cerrarCanal();
    this.cambiarEstado('apagado');
  }
}

/** Fábrica por defecto (el store la sustituye en tests). */
export function crearTiempoReal(deps: DepsTiempoReal): TiempoReal {
  return new TiempoReal(deps);
}
