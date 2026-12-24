/**
 * Utilidades numéricas de dinero y cantidades.
 *
 * n(): parsea a número, devuelve 0 si falla.
 * m(): redondea a 4 decimales para almacenar dinero internamente
 *      (los redondeos a 2 en cada operación acumulan errores de centavos)
 *      y para cantidades (kg, gr, litros).
 * q(): alias de m() para cantidades (C-M11, lote r16): hoy el redondeo
 *      de dinero y el de cantidades son el mismo; si algún día deben
 *      divergir, se separa q() sin tocar los consumidores.
 *
 * El redondeo es half-away-from-zero (convención contable: 0.00005 → 0.0001,
 * -0.00005 → -0.0001) con un épsilon relativo a la magnitud del valor, que
 * neutraliza la representación binaria de coma flotante también en cifras
 * grandes (donde sumar Number.EPSILON fijo no tiene efecto).
 */

/**
 * Parseo de lo tecleado/pegado (frente 1 + miles con un separador):
 * la coma decimal no puede truncar en silencio (`parseFloat('1,50')`
 * vale 1) y lo que la app pinta con miles en-US («10,000») no puede
 * entrar como 10 en un campo de dinero.
 *
 * Reglas comunes (dinero y cantidad):
 * - punto y coma → manda el último separador, el otro es miles
 *   («1,234.56» y «1.234,56» → 1234.56; pegar lo que pinta fmt vale);
 * - solo puntos o solo comas repetidos → miles SOLO si los grupos
 *   cuadran (primero 1–3 dígitos, resto exactamente 3:
 *   «1.234.567» → 1234567). Basura como «1..5» o «1.000.50» no
 *   inventa 15 ni 100050: no parsea (NaN; n() lo deja en 0 y el
 *   diálogo de corregir lo rechaza con su frase);
 * - un solo separador es decimal («1,50» → 1.5), salvo la heurística
 *   de dinero de abajo.
 *
 * Heurística SOLO dinero (`dinero: true`): un separador con
 * exactamente 3 dígitos detrás y parte entera corta (1–3 dígitos, sin
 * cero a la izquierda salvo el propio 0) es miles: «10,000» → 10000,
 * «12.300» → 12300, «1,000» → 1000. En cantidad NO se aplica:
 * «1,500» puede ser 1.5 kg y sigue valiendo 1.5. Tampoco rompe
 * «1,50» (2 dígitos detrás = decimal) ni «0,500» (cero a la
 * izquierda = decimal 0.5, no 500).
 *
 * Solo se mira el primer token numérico, igual que parseFloat,
 * salvo en el parseo estricto del diálogo (`parsearNumeroTexto`),
 * que exige que todo el texto sea el número.
 */
function gruposMilesValidos(partes: string[]): boolean {
  const primero = partes[0];
  return (
    partes.length > 1 &&
    primero !== undefined &&
    primero.length >= 1 &&
    primero.length <= 3 &&
    partes.slice(1).every((p) => p.length === 3)
  );
}

function parsearToken(token: string, dinero: boolean): number {
  const signo = token.startsWith('-') ? -1 : 1;
  const cuerpo = token.replace(/^[+-]/, '').replace(/[.,]+$/, '');
  if (!cuerpo || !/\d/.test(cuerpo)) return NaN;
  const puntos = (cuerpo.match(/\./g) || []).length;
  const comas = (cuerpo.match(/,/g) || []).length;
  if (puntos && comas) {
    const decimal = cuerpo.lastIndexOf('.') > cuerpo.lastIndexOf(',') ? '.' : ',';
    const miles = decimal === '.' ? ',' : '.';
    const [entera, ...resto] = cuerpo.split(decimal);
    const parteDecimal = resto[0];
    if (entera === undefined || resto.length !== 1 || parteDecimal === undefined || !/^\d+$/.test(parteDecimal))
      return NaN;
    const grupos = entera.split(miles);
    if (grupos.length > 1 && !gruposMilesValidos(grupos)) return NaN;
    if (!/^\d+$/.test(grupos.join(''))) return NaN;
    return signo * Number(grupos.join('') + '.' + parteDecimal);
  }
  const separadores = puntos + comas;
  if (separadores === 0) return signo * Number(cuerpo);
  const sep = puntos ? '.' : ',';
  const partes = cuerpo.split(sep);
  if (separadores > 1) {
    // Repetidos: miles solo si los grupos cuadran; si no, basura.
    if (!gruposMilesValidos(partes)) return NaN;
    return signo * Number(partes.join(''));
  }
  const [entera, decimal] = partes;
  if (entera === undefined || decimal === undefined || decimal === '') return signo * Number(entera || '0');
  if (
    dinero &&
    decimal.length === 3 &&
    entera.length >= 1 &&
    entera.length <= 3 &&
    !(entera.length > 1 && entera.startsWith('0')) &&
    entera !== '0'
  ) {
    return signo * Number(entera + decimal);
  }
  return signo * Number((entera || '0') + '.' + decimal);
}

function parsearTexto(texto: string, dinero: boolean, estricto: boolean): number {
  const limpio = texto.trim();
  if (!limpio) return NaN;
  // Notación científica: como siempre (solo en el parseo laxo; el
  // diálogo no la acepta, igual que antes).
  if (!estricto && /^[+-]?(?:\d+\.?\d*|\.\d+)[eE][+-]?\d+/.test(limpio)) return parseFloat(limpio);
  const token = estricto
    ? /^[+-]?(?:\d[\d.,]*|[.,]\d+)$/.test(limpio)
      ? limpio
      : null
    : limpio.match(/^[+-]?(?:\d[\d.,]*|[.,]\d+)/)?.[0];
  if (!token) return NaN;
  return parsearToken(token, dinero);
}

export const n = (v: unknown): number => {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  const x = parsearTexto(String(v), false, false);
  return isNaN(x) ? 0 : x;
};

/**
 * Como `n()` pero para campos de DINERO: «10,000» vale 10000 (la
 * app pinta los miles con coma en-US y teclear/pegar eso no puede
 * truncar a 10). No usar en cantidades: ahí «1,500» es 1.5.
 */
export const nDinero = (v: unknown): number => {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  const x = parsearTexto(String(v), true, false);
  return isNaN(x) ? 0 : x;
};

/**
 * Parseo estricto para diálogos: todo el texto debe ser el número
 * (vacío, texto o basura de separadores → NaN, para rechazar con
 * frase simple en vez de guardar un 0 que parezca anulación).
 * `dinero` aplica la heurística de miles de un separador.
 */
export function parsearNumeroTexto(texto: string, dinero: boolean): number {
  return parsearTexto(texto || '', dinero, true);
}

/**
 * Stock mínimo efectivo de un producto.
 *
 * 0 es un valor VÁLIDO y significa "no avisar" (schema: nonnegative).
 * Solo se aplica el default 5 cuando el campo no existe (datos viejos).
 * `|| 5` tragaba el 0 y generaba alertas falsas de stock bajo.
 */
export const stockMinEfectivo = (v: unknown): number => {
  if (v == null || v === '') return 5;
  const x = Number(v);
  return isNaN(x) ? 5 : x;
};

/**
 * Épsilon único de stock casi-cero (M3, lote C2b): un resto de stock
 * ≤ 0.001 unidades es polvo de redondeo, no existencia. Antes cada
 * sitio tenía su propio umbral (0.001 en el filtro y en agotados, 0
 * exacto en el badge y en los lotes) y el badge contradecía al filtro.
 * Todos los umbrales casi-cero de stock (filtro, badge, lotes,
 * insights) usan ESTA constante y nada más.
 */
export const EPSILON_STOCK = 0.001;

/**
 * ¿Stock agotado? Resto ≤ épsilon (incluye el stock negativo: un
 * producto con -2 tampoco tiene nada que vender).
 */
export const stockAgotado = (s: unknown): boolean => n(s) <= EPSILON_STOCK;

/**
 * ¿Stock bajo? Hay existencia (más que el épsilon) pero no llega al
 * mínimo efectivo del producto. Sin `stockMinimo` el mínimo es 5
 * (stockMinEfectivo); con 0 explícito nunca es bajo ("no avisar").
 * Es LA regla de "bajo" — la usan el badge y el filtro, así que no
 * pueden contradecirse (E13).
 */
export const stockBajo = (s: unknown, stockMinimo: unknown): boolean => {
  const x = n(s);
  return x > EPSILON_STOCK && x <= stockMinEfectivo(stockMinimo);
};

/** Redondeo canónico a N decimales (half-away-from-zero). Lo usa el
 * núcleo de dinero para liquidar a centavos con UN solo redondeo. */
export function redondearA(v: unknown, decimales: number): number {
  const x = n(v);
  if (!isFinite(x)) return 0;
  const factor = 10 ** decimales;
  const y = x * factor;
  const abs = Math.abs(y);
  // Épsilon relativo a la magnitud: cota del error de representación de x*factor.
  const eps = Number.EPSILON * abs * 2;
  const frac = abs % 1;
  // Solo se corrige lo pegado a la mitad exacta (0.49999… es un 0.5 mal
  // representado): se lleva a 0.5 y el redondeo half-away-from-zero (convención
  // contable) decide. La corrección es segura mientras eps < 0.25: por debajo
  // de ese umbral un "entero mal representado" (frac ≈ 0) nunca puede colarse
  // en la ventana de la mitad, y el error de ida y vuelta (x→m(x)→m(m(x)),
  // ≤ 2·eps) queda por debajo de 0.5, garantizando idempotencia.
  // Con |x| ≳ 5.6e10 la malla de 4 decimales pierde precisión frente a la
  // representación double y con |x| ≳ 1.1e11 deja de ser idempotente por
  // física de coma flotante (2·eps ≥ 0.5): mil veces el dominio de la app.
  const corregir = eps < 0.25 && Math.abs(frac - 0.5) <= eps;
  const absCorregido = corregir ? Math.floor(abs) + 0.5 : abs;
  // "+ 0" normaliza el -0 que produce round(0) * signo negativo
  return (Math.round(absCorregido) * Math.sign(y)) / factor + 0;
}

/**
 * Redondeo canónico a 4 decimales (dinero y cantidades comparten el
 * mismo: half-away-from-zero, ver `redondearA`). Si algún día deben
 * divergir, se separa `q()` aquí sin tocar los consumidores (C-M11).
 */
export const m = (v: unknown): number => redondearA(v, 4);

/** Alias de `m()` para cantidades (kg, gr, litros): mismo redondeo. */
export const q = m;
