/**
 * Normalización e identidad del nombre de un cliente (directorio de
 * deudores).
 *
 * Funciones puras (sin Pinia ni Dexie): las usan el store de clientes y
 * el motor de sincronización, así no hay dos versiones de la verdad ni
 * un ciclo de imports store ↔ sync.
 *
 * Identidad (oleada 2, frente 21): al crear/fiar, «Maria» y «María» son
 * la misma persona — la deuda no se parte por una tilde que el teclado
 * puso o no puso. Se pliegan SOLO las vocales con tilde/diéresis
 * (áéíóúü → aeiouu); la ñ NO se pliega («Peña» ≠ «Pena»: pueden ser dos
 * personas). No se reutiliza `plegarAcentos` de texto.ts, que convierte
 * ñ→n: eso vale para BUSCAR, no para identificar.
 *
 * Ojo con sync: dos filas que ya existen con variante de tilde (una en
 * cada teléfono, o históricas) NO se fusionan a ciegas al sincronizar:
 * podrían ser dos personas. El motor solo fusiona automático el nombre
 * EXACTO normalizado (claveNombreExactaCliente) y las variantes quedan
 * como propuesta visible en Clientes, donde Alain confirma si es la
 * misma persona (fusión reversible con rastro).
 */

/**
 * Normaliza un nombre de cliente: quita espacios de más (también al
 * principio y al final) y deja la primera letra de cada palabra en
 * mayúscula y el resto en minúscula. Devuelve '' si no queda nada.
 * La tilde escrita se conserva en el nombre visible («María»).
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

/**
 * Clave de identidad al crear/fiar: el normalizado en minúsculas con
 * las vocales acentuadas plegadas y la ñ protegida. «Maria» = «María»,
 * «Güero» = «Guero», «Peña» ≠ «Pena».
 */
export function claveNombreCliente(nombre: string): string {
  const base = normalizarNombreCliente(nombre).toLocaleLowerCase('es-ES');
  // Proteger la ñ antes de descomponer: en NFD es n + U+0303 y el
  // plegado de marcas la convertiría en n.
  const protegida = base.replace(/ñ/g, '\u0001');
  const plegada = protegida
    .normalize('NFD')
    .replace(/[\u0301\u0308]/g, '')
    .normalize('NFC');
  return plegada.replace(/\u0001/g, 'ñ');
}

/**
 * Clave exacta (sin plegar tildes): el normalizado en minúsculas. Es la
 * que usa la fusión automática de sync: solo el mismo nombre escrito
 * igual se fusiona sin preguntar; la variante de tilde se propone.
 */
export function claveNombreExactaCliente(nombre: string): string {
  return normalizarNombreCliente(nombre).toLocaleLowerCase('es-ES');
}

/** Cuántas vocales con tilde/diéresis trae un nombre («María» = 1). */
export function tildesEnNombreCliente(nombre: string): number {
  return (String(nombre || '').match(/[áéíóúüÁÉÍÓÚÜ]/g) || []).length;
}

/**
 * Nombre visible al unir dos variantes: gana la que trae más tildes
 * («María» sobre «Maria»); en empate, la primera.
 */
export function nombreVisibleFusionClientes(a: string, b: string): string {
  return tildesEnNombreCliente(b) > tildesEnNombreCliente(a) ? b : a;
}
