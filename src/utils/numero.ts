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
 * Normaliza lo tecleado/pegado antes de parsear (frente 1): la coma
 * decimal no puede truncar dinero en silencio (`parseFloat('1,50')`
 * vale 1). Regla de miles:
 * - coma sin punto → decimal («1,50» → 1.5);
 * - punto y coma → manda el último separador, el otro es miles
 *   («1,234.56» y «1.234,56» → 1234.56; pegar lo que pinta fmt vale);
 * - solo puntos o solo comas repetidos → miles («1.234.567» →
 *   1234567); un solo separador es decimal, como siempre.
 * Solo se mira el primer token numérico, igual que parseFloat.
 */
function normalizarDecimal(texto: string): string {
  const limpio = texto.trim();
  // Notación científica: se deja a parseFloat tal cual, como siempre.
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)[eE][+-]?\d+/.test(limpio)) return texto;
  const token = limpio.match(/^[+-]?(?:\d[\d.,]*|[.,]\d+)/)?.[0];
  if (!token) return texto;
  const signo = token.startsWith('-') ? '-' : '';
  const cuerpo = token.replace(/^[+-]/, '').replace(/[.,]+$/, '');
  const puntos = (cuerpo.match(/\./g) || []).length;
  const comas = (cuerpo.match(/,/g) || []).length;
  if (puntos && comas) {
    const decimal = cuerpo.lastIndexOf('.') > cuerpo.lastIndexOf(',') ? '.' : ',';
    const miles = decimal === '.' ? ',' : '.';
    return signo + cuerpo.split(miles).join('').replace(decimal, '.');
  }
  if (comas === 1) return signo + cuerpo.replace(',', '.');
  if (comas > 1) return signo + cuerpo.split(',').join('');
  if (puntos > 1) return signo + cuerpo.split('.').join('');
  return signo + cuerpo;
}

export const n = (v: unknown): number => {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  const x = parseFloat(normalizarDecimal(String(v)));
  return isNaN(x) ? 0 : x;
};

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

function redondear(v: unknown, decimales: number): number {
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
 * mismo: half-away-from-zero, ver `redondear`). Si algún día deben
 * divergir, se separa `q()` aquí sin tocar los consumidores (C-M11).
 */
export const m = (v: unknown): number => redondear(v, 4);

/** Alias de `m()` para cantidades (kg, gr, litros): mismo redondeo. */
export const q = m;
