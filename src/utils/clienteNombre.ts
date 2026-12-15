/**
 * Normalización del nombre de un cliente (directorio de deudores).
 *
 * Funciones puras (sin Pinia ni Dexie): las usan el store de clientes y
 * el motor de sincronización (fusión por nombre normalizado al aplicar
 * filas remotas, oleada 1 punto 2), así no hay dos versiones de la
 * verdad ni un ciclo de imports store ↔ sync.
 */

/**
 * Normaliza un nombre de cliente: quita espacios de más (también al
 * principio y al final) y deja la primera letra de cada palabra en
 * mayúscula y el resto en minúscula. Devuelve '' si no queda nada.
 */
export function normalizarNombreCliente(nombre: string): string {
  const limpio = String(nombre || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!limpio) return '';
  return limpio
    .split(' ')
    .map((palabra) => palabra.charAt(0).toLocaleUpperCase('es-ES') + palabra.slice(1).toLocaleLowerCase('es-ES'))
    .join(' ');
}

/** Clave de igualdad entre nombres: el normalizado en minúsculas. */
export function claveNombreCliente(nombre: string): string {
  return normalizarNombreCliente(nombre).toLocaleLowerCase('es-ES');
}
