/**
 * Conectividad real para la sync de fondo (W-M3).
 *
 * Antes, «sin conexión» dependía solo de `navigator.onLine` (App.vue →
 * SyncIndicador): un portal cautivo o una ruta sin salida reportan
 * `online=true`, la vuelta fallaba, reintentaba 3 veces con backoff y
 * gastaba datos. Ahora, antes de cada vuelta de fondo se confirma
 * conectividad real en dos pasos:
 *
 * 1. Estado de red del sistema con `@capacitor/network` (informe de
 *    librerías §2.3): en Android lee el estado real de la interfaz, no
 *    solo el flag del navegador. En web cae a `navigator.onLine`.
 * 2. Latido contra Supabase (`sync_latido`, RPC pública que solo
 *    devuelve `now()`, sin datos): prueba que hay ruta real hasta el
 *    servidor, no solo «wifi conectado».
 *
 * Si cualquiera de los dos falla, la vuelta se trata como «sin
 * conexión» (no como «error de sync»): no hay toast, no hay estado de
 * error y el ritmo sigue siendo el normal de 45 s, no el de fallo de
 * 5 min. El primer fallo real de sync (con latido correcto) sí sigue
 * el camino de error de siempre.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { Log } from '../services/logger';
import { supabase } from './nube';

/** Tope para el latido: más que esto, se da por sin conexión. */
export const LATIDO_TIMEOUT_MS = 8000;

/** Lo mínimo que se le pide al cliente de Supabase para el latido. */
export interface ClienteLatido {
  rpc: (fn: string) => Promise<{ error: unknown }>;
}

/**
 * Estado de red del sistema (`@capacitor/network`, cargado bajo demanda
 * para no pesar en el arranque). Si el plugin no está disponible (tests,
 * web sin Capacitor), cae a `navigator.onLine`.
 */
export async function estadoRedLocal(): Promise<boolean> {
  try {
    const { Network } = await import('@capacitor/network');
    return (await Network.getStatus()).connected;
  } catch (e) {
    Log.warn('conectividad: Network no disponible, se usa navigator.onLine', e);
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  }
}

/**
 * Latido contra Supabase: `true` si el servidor responde (o si el
 * cliente no tiene `rpc` y no se puede comprobar, como los clientes
 * falsos de los tests: no bloquear la vuelta por no poder verificar).
 * `false` ante cualquier error o si expira el tope.
 */
export async function confirmarLatido(
  cliente: SupabaseClient | ClienteLatido,
  timeoutMs: number = LATIDO_TIMEOUT_MS
): Promise<boolean> {
  const rpc = (cliente as ClienteLatido | null)?.rpc;
  if (typeof rpc !== 'function') return true;
  try {
    const { error } = await Promise.race([
      rpc.call(cliente, 'sync_latido'),
      new Promise<never>((_resolver, rechazar) => setTimeout(() => rechazar(new Error('latido-timeout')), timeoutMs)),
    ]);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Conectividad real completa: red local + latido al servidor. Sin
 * cliente se usa el cliente Supabase de la app.
 */
export async function hayConectividadReal(
  opciones: {
    clienteSupabase?: SupabaseClient | ClienteLatido | undefined;
    latidoTimeoutMs?: number;
  } = {}
): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (!(await estadoRedLocal())) return false;
  const cliente = opciones.clienteSupabase ?? (await supabase());
  return confirmarLatido(cliente, opciones.latidoTimeoutMs);
}
