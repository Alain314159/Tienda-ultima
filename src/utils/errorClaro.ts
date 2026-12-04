/**
 * Traductor de errores técnicos a lenguaje claro (oleada P1-C).
 *
 * Los `catch` de la app volcaban `e.message` tal cual en el toast, y
 * varios errores llegan en inglés o con nombres de excepción del
 * navegador («Unexpected token», «QuotaExceededError», «Operacion
 * "venta" tardo mas de 15s...»). El usuario ve el mensaje traducido;
 * el original no se conserva en el log: la consola se captura en el log
 * persistido y el mensaje puede interpolar datos del negocio.
 *
 * Reglas:
 * - Mensajes conocidos (tabla de abajo) → su traducción fija.
 * - Mensajes que ya son español claro (FIFO, anulaciones, validaciones
 *   propias) → se devuelven tal cual.
 * - Lo demás que huela a excepción técnica (nombre de error JS/Dexie,
 *   «Failed to...», «Error: ...») → genérico, sin inventar detalle.
 * No se inventan códigos de error nuevos.
 */
import { esErrorCuota } from '../services/backupFolder';

const GENERICO = 'No se pudo completar la operación. Inténtalo de nuevo.';

/** Patrones conocidos → mensaje claro. */
const TRADUCCIONES: [RegExp, string][] = [
  // Watchdog de cobro (useCobro/procesarVenta): el timeout no dice si la
  // venta se guardó; el texto claro manda revisar el historial antes de
  // volver a cobrar (el reintento con el mismo id no duplica, pero el
  // usuario no tiene por qué saberlo).
  [
    /tardo mas de/i,
    'La operación tardó demasiado. Revisa si ya se guardó antes de volver a intentarlo.',
  ],
  // Importación de respaldo: JSON roto o archivo que no es un respaldo.
  [/Archivo invalido/i, 'El archivo no es un respaldo válido de Tienda Pro.'],
  [
    /Unexpected token|Unexpected end of JSON|JSON at position|is not valid JSON/i,
    'El archivo no es un respaldo válido: no se pudo leer.',
  ],
  // Base de datos no disponible (pestaña cerrada a mitad de operación,
  // IndexedDB bloqueada).
  [
    /DatabaseClosedError|InvalidStateError|VersionError|la base de datos no/i,
    'La base de datos no está disponible. Cierra y vuelve a abrir la app.',
  ],
  // Red (sync, descargas): el mensaje del navegador no dice nada útil.
  [
    /Failed to fetch|NetworkError|network request failed|Load failed|Failed to load/i,
    'No hay conexión. Revisa la red e inténtalo de nuevo.',
  ],
  // Permisos (acceso a archivos, cámara, notificaciones).
  [/NotAllowedError|Permission denied|not allowed/i, 'La app no tiene permiso para hacer eso.'],
];

/** ¿Huele a excepción técnica del navegador/JS, no a mensaje propio? */
function esTecnico(msg: string): boolean {
  return (
    /^(TypeError|ReferenceError|RangeError|SyntaxError|Error|DOMException|Dexie|QuotaExceeded|InvalidState|NotFound|Constraint|DataError|TransactionInactive|UnknownError|AbortError|NetworkError|SecurityError|OperationError)\b/.test(
      msg
    ) ||
    msg.startsWith('Error: ') ||
    /Failed to |Cannot read propert|is not a function|is not defined|Unexpected/i.test(msg)
  );
}

/**
 * Devuelve el mensaje que debe ver el usuario para un error cualquiera.
 * Nunca devuelve una cadena vacía.
 */
export function mensajeErrorClaro(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const msg = raw.trim();
  if (!msg) return GENERICO;
  if (esErrorCuota(e)) return 'No hay espacio suficiente en el teléfono para guardar los datos.';
  for (const [patron, claro] of TRADUCCIONES) {
    if (patron.test(msg)) return claro;
  }
  if (esTecnico(msg)) {
    // P1-D: el mensaje original NO se vuelca a la consola: la consola se
    // captura en el log persistido y el mensaje puede interpolar datos del
    // negocio (nombres, montos). Para depurar basta saber que se tradujo.
    console.warn('errorClaro: mensaje técnico traducido a genérico');
    return GENERICO;
  }
  return msg;
}
