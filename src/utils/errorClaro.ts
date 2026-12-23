/**
 * Contrato único de error en superficie (frentes 41/42, oleada 1).
 *
 * Todo error que llega a pantalla dice tres cosas: qué pasó (español
 * llano, sin jerga ni códigos), si se guardó y qué tocar ahora.
 * La segunda solo se afirma cuando quien llama lo SABE de verdad:
 *
 *   mostrarError(e, { contexto: 'No se pudo guardar el gasto' })
 *   mostrarError(e, { contexto: '…', estado: 'no-se-guardo' })
 *   mostrarError(e, { contexto: '…', accion: { etiqueta: 'Reintentar', fn } })
 *
 * Regla dura: nadie declara `no-se-guardo` salvo que la operación sea
 * atómica y haya fallado antes de escribir, o la validación corra
 * antes de tocar datos. Afirmar «no se guardó» sin saberlo invita a
 * repetir y duplicar (un cobro, un gasto). Ante la duda, el defecto
 * `sin-afirmar` calla sobre el guardado.
 *
 * Los textos propios se escriben claros EN ORIGEN (allí se conserva la
 * causa accionable: «esta compra ya tiene ventas registradas»); aquí
 * solo se traduce lo técnico (navegador, Dexie, Supabase/PostgREST).
 * No hay filtro por vocabulario: borraría causas útiles.
 * El original no se conserva en el log: la consola se captura en el
 * log persistido y el mensaje puede interpolar datos del negocio.
 */
import { esErrorCuota } from '../services/backupFolder';
import { toastMsg } from './toast';
import { TOAST } from '../constants';

const GENERICO = 'No se pudo completar la operación. Inténtalo de nuevo.';

/** Si se guardó, según quien lo sabe. `sin-afirmar` es el defecto seguro. */
export type EstadoGuardado = 'no-se-guardo' | 'quedo-guardado' | 'revisa' | 'sin-afirmar';

/** Frase fija por estado; se añade solo si el llamador lo declara. */
const FRASE_ESTADO: Record<Exclude<EstadoGuardado, 'sin-afirmar'>, string> = {
  'no-se-guardo': 'No se guardó nada.',
  'quedo-guardado': 'Lo que escribiste quedó guardado en este teléfono.',
  revisa: 'Revisa si ya se guardó antes de volver a intentarlo.',
};

export interface OpcionesError {
  /**
   * Qué operación falló, en llano («No se pudo exportar la copia»).
   * Si el error trae causa propia clara, se conserva tras el contexto;
   * si es técnico, el contexto es el texto (no se filtra el técnico).
   */
  contexto?: string;
  /** Si se guardó; por defecto no se afirma nada. */
  estado?: EstadoGuardado;
  /** Qué tocar ahora, si hay algo útil que tocar. */
  accion?: { etiqueta: string; fn: () => void };
}

/** Patrones conocidos → mensaje claro. */
const TRADUCCIONES: [RegExp, string][] = [
  // Watchdog de cobro (useCobro/procesarVenta): el timeout no dice si la
  // venta se guardó; el texto claro manda revisar el historial antes de
  // volver a cobrar (el reintento con el mismo id no duplica, pero el
  // usuario no tiene por qué saberlo).
  [/tardo mas de/i, 'La operación tardó demasiado. Revisa si ya se guardó antes de volver a intentarlo.'],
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
  // Nube (Supabase/PostgREST/Auth): sesión caducada y permisos no son
  // «revisa la conexión» ni se arreglan reintentando a ciegas.
  [
    /JWT expired|invalid JWT|refresh token.*(not found|revoked|expired)|session.*expired/i,
    'Tu sesión de la nube caducó. Entra otra vez en «Nube y cuenta» cuando tengas internet. Tus datos de este teléfono están a salvo.',
  ],
  [
    /row-level security|permission denied for|violates row-level/i,
    'La nube rechazó la subida por permisos de la cuenta. No es la conexión y reintentar no lo arregla: revisa con qué cuenta entraste en «Nube y cuenta».',
  ],
  [/duplicate key|violates unique constraint/i, 'Eso ya existe: no se guardó dos veces.'],
  [
    /statement timeout|canceling statement/i,
    'La nube tardó demasiado en responder. Inténtalo de nuevo cuando tengas mejor conexión.',
  ],
  // Permisos del teléfono (acceso a archivos, cámara, notificaciones).
  [/NotAllowedError|Permission denied|not allowed/i, 'La app no tiene permiso para hacer eso.'],
];

/** ¿Huele a excepción técnica (navegador/JS/Dexie/PostgREST), no a mensaje propio? */
function esTecnico(msg: string): boolean {
  return (
    /^(TypeError|ReferenceError|RangeError|SyntaxError|Error|DOMException|Dexie|QuotaExceeded|InvalidState|NotFound|Constraint|DataError|TransactionInactive|UnknownError|AbortError|NetworkError|SecurityError|OperationError)\b/.test(
      msg
    ) ||
    msg.startsWith('Error: ') ||
    /Failed to |Cannot read propert|is not a function|is not defined|Unexpected/i.test(msg) ||
    // PostgREST/SQLSTATE: dato que no debió llegar; no inventar causa.
    /\bPGRST\d+\b/.test(msg) ||
    /\b(22|23|42)\d{3}\b/.test(msg) ||
    /violates (foreign key|check) constraint|null value in column|invalid input syntax/i.test(msg)
  );
}

/**
 * Devuelve el mensaje que debe ver el usuario para un error cualquiera.
 * Nunca devuelve una cadena vacía. `reserva` es el texto propio de la
 * pantalla («No se pudo generar el código»): se usa solo cuando el
 * error es técnico, para no perder el contexto ni filtrar el técnico.
 */
export function mensajeErrorClaro(e: unknown, reserva?: string): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : String(e ?? '');
  const msg = raw.trim();
  if (!msg) return reserva?.trim() || GENERICO;
  if (esErrorCuota(e)) return 'No hay espacio suficiente en el teléfono para guardar los datos.';
  for (const [patron, claro] of TRADUCCIONES) {
    if (patron.test(msg)) return claro;
  }
  if (esTecnico(msg)) {
    // El mensaje original NO se vuelca a la consola: la consola se
    // captura en el log persistido y el mensaje puede interpolar datos
    // del negocio (nombres, montos). Para depurar basta saber que se tradujo.
    console.warn('errorClaro: mensaje técnico traducido a genérico');
    return reserva?.trim() || GENERICO;
  }
  return msg;
}

/** ¿El texto ya dice el estado de guardado (no repetir la frase)? */
function yaDiceEstado(texto: string, frase: string): boolean {
  return (
    texto.includes(frase) || /ya se guardó|no se guardó|quedó guardado|no se tocó|quedaron como estaban/i.test(texto)
  );
}

/**
 * Texto del contrato sin mostrarlo: para avisos que viven en la propia
 * pantalla (`msg.value`, `aviso.value`) en vez de en un toast.
 * Qué pasó (contexto + causa si la hay) y, solo si se declara, si se guardó.
 */
export function textoError(e: unknown, opts: OpcionesError = {}): string {
  const contexto = opts.contexto?.trim().replace(/[:.]\s*$/, '');
  const base = mensajeErrorClaro(e, contexto);
  let texto: string;
  if (!contexto || base === contexto) {
    texto = base;
  } else if (base === GENERICO) {
    texto = contexto;
  } else if (base.toLowerCase().startsWith(contexto.toLowerCase())) {
    texto = base;
  } else {
    // Causa propia clara tras el contexto: «No se pudo anular la compra:
    // esta compra ya tiene ventas registradas.»
    texto = `${contexto}: ${base.charAt(0).toLowerCase()}${base.slice(1)}`;
  }
  if (!/[.!?…]$/.test(texto)) texto += '.';
  const estado = opts.estado ?? 'sin-afirmar';
  if (estado !== 'sin-afirmar') {
    const frase = FRASE_ESTADO[estado];
    if (!yaDiceEstado(texto, frase)) texto += ` ${frase}`;
  }
  return texto;
}

/**
 * Puerta única: muestra el error como toast con el contrato completo
 * (qué pasó / si se guardó / qué tocar). Devuelve el texto mostrado.
 */
export function mostrarError(e: unknown, opts: OpcionesError = {}): string {
  const texto = textoError(e, opts);
  toastMsg(texto, TOAST.BAD, opts.accion?.etiqueta ?? '', opts.accion?.fn ?? null);
  return texto;
}
