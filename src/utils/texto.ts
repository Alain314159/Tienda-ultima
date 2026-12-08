/**
 * Texto para la interfaz: plegado de acentos y plurales (lote FIX-C
 * de la revisión final).
 *
 * - `plegarAcentos`: quita diacríticos para comparar («café» = «cafe»)
 *   sin tocar lo que se muestra: la búsqueda pliega acentos (R4 P1) y
 *   los nombres se siguen mostrando con sus tildes.
 * - `plural`: plural real en vez de «(s)» (R3 P8): «1 venta» / «2 ventas».
 *
 * Funciones puras (sin Pinia ni DOM) para poder probarlas sin montar
 * la app.
 */

/**
 * Quita los acentos/diacríticos de un texto y lo pasa a minúsculas:
 * «Café» → «cafe», «Árbol» → «arbol». NFD separa la letra base de su
 * tilde y el rango U+0300–U+036F las borra.
 */
export function plegarAcentos(texto: string): string {
  return (texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * ¿`texto` contiene a `consulta` ignorando mayúsculas y acentos?
 * «café» contiene a «cafe», «CAFÉ» contiene a «Cafe».
 */
export function contienePlegado(texto: string, consulta: string): boolean {
  const q = plegarAcentos(consulta).trim();
  if (!q) return true;
  return plegarAcentos(texto).includes(q);
}

/**
 * Forma plural de un sustantivo según la cantidad: 1 → singular,
 * resto → plural. El plural por defecto es singular + «s»; para los
 * que terminan en consonante se pasa explícito («deudor» → «deudores»).
 */
export function plural(cantidad: number, singular: string, pluralForma?: string): string {
  if (cantidad === 1) return singular;
  return pluralForma ?? singular + 's';
}
