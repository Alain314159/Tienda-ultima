/**
 * Reloj local contra reloj del servidor (W-P3).
 *
 * Un teléfono con el reloj adelantado gana todos los conflictos de sync
 * (la marca `ts` decide el ganador), así que la app avisa cuando el
 * reloj local difiere del servidor. La hora del servidor sale de
 * `sync_latido` (RPC pública que devuelve `now()`, migración 0001); si el
 * RPC no está disponible, se intenta la cabecera `Date` de una respuesta
 * del proyecto Supabase. Sin librería nueva: el latido ya existía y
 * `date-fns` no hace falta para restar dos marcas.
 *
 * La corrección por mitad del ida y vuelta es aproximada (la red no es
 * simétrica), pero el umbral es de 5 minutos: un error de segundos no
 * cambia el aviso.
 */
import { Log } from '../services/logger';
import { supabase } from './nube';
import type { SupabaseClient } from '@supabase/supabase-js';

/** A partir de este desfase se avisa: 5 min, igual que la tolerancia a futuro de cambios nuevos. */
export const UMBRAL_DESFASE_RELOJ_MS = 5 * 60 * 1000;

/** Lo mínimo que se le pide al cliente de Supabase para el latido con hora. */
export interface ClienteLatidoHora {
  rpc: (fn: string) => Promise<{ data: unknown; error: unknown }>;
  /** URL del proyecto (supabase-js la expone como `supabaseUrl`): para el fallback por cabecera `Date`. */
  supabaseUrl?: string;
}

export interface MedidaReloj {
  /** Servidor menos local: positivo = el reloj local va atrasado. */
  desfaseMs: number;
  horaServidor: Date;
  idaVueltaMs: number;
}

function parsearHora(v: unknown): number | null {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return isNaN(t) ? null : t;
  }
  return null;
}

/**
 * Mide el desfase del reloj local contra el servidor. Devuelve null si no
 * se pudo medir (sin red, sin cliente, RPC sin hora): no medir no es un
 * error, solo no hay aviso.
 */
export async function medirDesfaseReloj(
  cliente?: SupabaseClient | ClienteLatidoHora | null
): Promise<MedidaReloj | null> {
  const c = (cliente ?? (await supabase().catch(() => null))) as ClienteLatidoHora | null;
  if (c && typeof c.rpc === 'function') {
    try {
      const t0 = Date.now();
      const { data, error } = await c.rpc('sync_latido');
      const t1 = Date.now();
      if (!error) {
        const horaServidorMs = parsearHora(data);
        if (horaServidorMs !== null) {
          return {
            desfaseMs: horaServidorMs - (t0 + t1) / 2,
            horaServidor: new Date(horaServidorMs),
            idaVueltaMs: t1 - t0,
          };
        }
      }
    } catch (e) {
      Log.warn('reloj: latido con hora falló, se intenta la cabecera Date', e);
    }
  }
  // Fallback: la cabecera `Date` de cualquier respuesta del proyecto.
  const url = c?.supabaseUrl;
  if (url && typeof fetch === 'function') {
    try {
      const t0 = Date.now();
      const r = await fetch(url + '/auth/v1/', { method: 'HEAD' });
      const t1 = Date.now();
      const horaServidorMs = parsearHora(r.headers.get('date'));
      if (horaServidorMs !== null) {
        return {
          desfaseMs: horaServidorMs - (t0 + t1) / 2,
          horaServidor: new Date(horaServidorMs),
          idaVueltaMs: t1 - t0,
        };
      }
    } catch (e) {
      Log.warn('reloj: no se pudo leer la cabecera Date del servidor', e);
    }
  }
  return null;
}

/** ¿El desfase merece aviso? */
export function desfaseExcesivo(desfaseMs: number): boolean {
  return Math.abs(desfaseMs) > UMBRAL_DESFASE_RELOJ_MS;
}

/** «12 min» / «2 h 5 min» para el aviso. */
export function formatearDesfase(desfaseMs: number): string {
  const min = Math.round(Math.abs(desfaseMs) / 60000);
  if (min < 60) return min + ' min';
  const h = Math.floor(min / 60);
  const resto = min % 60;
  return resto ? h + ' h ' + resto + ' min' : h + ' h';
}

/**
 * Aviso para el usuario, o null si el reloj está bien. No dice solo que
 * «hay desfase»: dice hacia dónde y qué hacer (ajustar la hora del
 * teléfono), porque el desfase decide quién gana los conflictos de sync.
 */
export function avisoDesfaseReloj(desfaseMs: number): string | null {
  if (!desfaseExcesivo(desfaseMs)) return null;
  const sentido = desfaseMs > 0 ? 'atrasado' : 'adelantado';
  return (
    'El reloj de este teléfono está ' +
    formatearDesfase(desfaseMs) +
    ' ' +
    sentido +
    ' respecto al servidor: los cambios de este teléfono pueden perder conflictos de sincronización aunque sean más nuevos. Ajusta la hora del teléfono (mejor en automático) y vuelve a sincronizar.'
  );
}
