/**
 * Sala WiFi separada del código de emparejamiento (oleada 1, punto 4;
 * cierra SEG-P1).
 *
 * Antes el canal Broadcast se llamaba `tp-wifi-<código de 6 dígitos>`:
 * el código era a la vez nombre de sala y secreto, y quien lo adivinara
 * desde cualquier internet en los 5 min de vida de la sala se quedaba
 * con la conexión. Ahora:
 *
 * - La sala tiene un id largo y aleatorio (128 bits). Su canal es
 *   `tp-wifi-sala-<id>`: sin el id no se puede ni encontrar.
 * - Quien se une tecleando el código de 6 dígitos entra al canal de
 *   encuentro `tp-wifi-encuentro-<huella SHA-256 del código>` (el
 *   código en claro no es nombre de ningún canal) y pide el anuncio.
 * - El creador anuncia el id de sala CIFRADO con una clave derivada
 *   del código: PBKDF2-SHA256 600k iteraciones (las mismas que el PIN
 *   y los respaldos; no se bajan) + AES-256-GCM, sal e IV aleatorios
 *   por anuncio. Capturar el anuncio no sirve para adivinar el código
 *   sin fuerza bruta a 600k iteraciones por intento (900.000 códigos:
 *   inviable en la vida de la sala y muy caro después, cuando la sala
 *   ya murió). Adivinarlo en línea exige entrar en el canal de
 *   encuentro de cada código candidato y esperar respuesta: con la
 *   sala viva 5 min y el anuncio servido un número acotado de veces
 *   (ver `anunciarSala` en webrtc.ts), el margen es mínimo.
 * - El código sigue siendo el secreto del handshake `auth` del canal
 *   WebRTC (3 intentos y muerte del código, enlace.ts): conocer el id
 *   de sala no basta para recibir datos.
 * - El QR no cambia: sin internet, oferta/respuesta por QR como antes.
 *
 * Compatibilidad entre versiones: una app vieja busca la sala en
 * `tp-wifi-<código>` y una nueva nunca abre ese canal, así que el
 * emparejamiento por código entre versiones distintas falla con «sala
 * no encontrada» (sin filtrar nada). El QR sí funciona entre versiones.
 */
import { derivarClave, aBase64, desdeBase64 } from '../services/backup';

/** Iteraciones PBKDF2 para derivar la clave del anuncio (como el PIN). */
export const ITERACIONES_ANUNCIO_SALA = 600000;

/** Id de sala aleatorio de 128 bits en hexadecimal (32 caracteres). */
export function generarIdSala(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** ¿Tiene forma de id de sala (128 bits hex)? */
export function esIdSala(valor: unknown): valor is string {
  return typeof valor === 'string' && /^[0-9a-f]{32}$/.test(valor);
}

/** Nombre del canal Broadcast de la sala (lleva el id, nunca el código). */
export function nombreCanalSala(idSala: string): string {
  return `tp-wifi-sala-${idSala}`;
}

/**
 * Nombre del canal de encuentro para un código de 6 dígitos: la huella
 * SHA-256 del código con dominio propio. El código en claro no aparece
 * como nombre de canal en ningún sitio.
 */
export async function nombreCanalEncuentro(codigo: string): Promise<string> {
  const datos = new TextEncoder().encode(`tp-wifi-encuentro:${codigo}`);
  const huella = new Uint8Array(await crypto.subtle.digest('SHA-256', datos));
  const hex = [...huella].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `tp-wifi-encuentro-${hex}`;
}

/** Anuncio cifrado del id de sala, tal como viaja por el encuentro. */
export interface AnuncioSala {
  v: 1;
  salt: string;
  iv: string;
  datos: string;
}

/** Cifra el id de sala con la clave derivada del código de 6 dígitos. */
export async function cifrarAnuncioSala(idSala: string, codigo: string): Promise<AnuncioSala> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const clave = await derivarClave(codigo, salt, ITERACIONES_ANUNCIO_SALA);
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, clave, new TextEncoder().encode(idSala));
  return { v: 1, salt: aBase64(salt), iv: aBase64(iv), datos: aBase64(new Uint8Array(cifrado)) };
}

/**
 * Descifra el anuncio con el código tecleado. Devuelve el id de sala o
 * null si el código no es el correcto o el anuncio está alterado
 * (AES-GCM lo detecta): nunca devuelve un id inventado.
 */
export async function descifrarAnuncioSala(anuncio: unknown, codigo: string): Promise<string | null> {
  if (!anuncio || typeof anuncio !== 'object') return null;
  const a = anuncio as Partial<AnuncioSala>;
  if (a.v !== 1 || typeof a.salt !== 'string' || typeof a.iv !== 'string' || typeof a.datos !== 'string') {
    return null;
  }
  try {
    const clave = await derivarClave(codigo, desdeBase64(a.salt), ITERACIONES_ANUNCIO_SALA);
    const plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: desdeBase64(a.iv) }, clave, desdeBase64(a.datos));
    const idSala = new TextDecoder().decode(plano);
    return esIdSala(idSala) ? idSala : null;
  } catch {
    return null;
  }
}
