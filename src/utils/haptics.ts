/**
 * Vibración háptica (C-M5, lote r16).
 *
 * Antes `vib()` vivía en `utils/formato.ts` y llamaba a
 * `navigator.vibrate` a mano. Ahora usa `@capacitor/haptics` donde
 * aporta algo y mantiene el camino web donde no:
 *
 * - Web (demo y tests): `navigator.vibrate(ms)` síncrono, como antes
 *   (misma firma, mismo comportamiento; el plugin web convertiría un
 *   número en patrón `[n]`, así que aquí no se usa).
 * - Nativo (APK): `Haptics.vibrate()` del plugin — en iOS
 *   `navigator.vibrate` no existe y en Android el plugin usa el
 *   vibrador del sistema. Los patrones `[on, off, on, …]` se
 *   reproducen segmento a segmento (el plugin no acepta patrones).
 *
 * Fire-and-forget: nunca lanza (no-op si el dispositivo no vibra).
 * La llamada nativa es asíncrona por dentro; los consumidores no
 * necesitan esperarla.
 */
import { Haptics } from '@capacitor/haptics';
import { esNativo } from '../services/platform';
import { Log } from '../services/logger';

// Log.warn?.(): algunos tests mockean el logger solo con init/evento;
// el ?. evita reventar ahí. En la app real Log.warn existe siempre.

/** Vibración háptica (no-op si el dispositivo no la soporta). */
export function vib(ms: number | number[]): void {
  try {
    if (esNativo()) {
      // Nativo: no se espera (fire-and-forget); el error se registra.
      void vibrarNativo(ms).catch((e) => Log.warn?.('haptics: vib', e));
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(ms);
  } catch (e) {
    Log.warn?.('haptics: vib', e);
  }
}

/** Reproduce un patrón [vibra, pausa, vibra, …] con Haptics.vibrate. */
async function vibrarNativo(ms: number | number[]): Promise<void> {
  const patron = Array.isArray(ms) ? ms : [ms];
  for (let i = 0; i < patron.length; i += 2) {
    const duracion = patron[i];
    if (duracion && duracion > 0) await Haptics.vibrate({ duration: duracion });
    // La pausa solo importa si queda otro segmento por vibrar.
    const pausa = patron[i + 1];
    if (pausa && i + 2 < patron.length) await new Promise((r) => setTimeout(r, pausa));
  }
}
