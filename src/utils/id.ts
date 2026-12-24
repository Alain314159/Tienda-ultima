/**
 * Generación de IDs únicos.
 *
 * Solo IDs: los helpers de persistencia (`clean`, `P`) viven en
 * `utils/persistencia.ts` (C-M7, lote r16). Se re-exportan aquí de
 * forma temporal para no romper importadores externos; los internos
 * ya importan de `persistencia`.
 */
export { clean, P } from './persistencia';

const ABC36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Sufijo aleatorio base36 a partir de crypto (impredecible, sin sesgo práctico). */
function sufijo(largo: number): string {
  const buf = new Uint8Array(largo);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
  } else {
    // Entornos sin Web Crypto (no deberían darse en WebView modernas)
    for (let i = 0; i < largo; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < largo; i++) out += ABC36.charAt((buf[i] ?? 0) % 36);
  return out;
}

/**
 * ID único con prefijo legible y ordenable por tiempo de creación
 * (Date.now en base36 va primero). El sufijo usa crypto.getRandomValues:
 * ~41 bits de entropía (8 chars), colisiones despreciables.
 */
export const genId = (prefix: string): string => prefix + '_' + Date.now().toString(36) + sufijo(8);
