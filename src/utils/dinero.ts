/**
 * Núcleo de dinero con tipos propios (tanda 2, robustez 2026-12-23).
 *
 * REGLA DE ORO — lo guardado NO cambia: en IndexedDB/sync/respaldo el
 * dinero sigue siendo PESOS con 4 decimales (`m()`), como siempre. Un
 * teléfono viejo con la versión anterior lee esos campos tal cual; si
 * reinterpretáramos un campo guardado como centavos leería ×100. Por
 * eso `Centavos` vive SOLO en memoria (cálculo) y la conversión ocurre
 * una sola vez en cada borde:
 *
 *   guardado/tecleado ──pesosGuardados()──▶ PesosGuardados (4 dec)
 *   PesosGuardados ──liquidarCentavos()──▶ Centavos (entero, 1 redondeo)
 *   Centavos ──pesosDesdeCentavos()──▶ número listo para guardar (2 dec)
 *
 * `CostoUnitario` (pesos/unidad, precisión completa: un costo derivado
 * de total÷cantidad puede ser 0,00015 y redondearlo a 4 movería el
 * COGS) y `Cantidad` (unidades, 4 dec)
 * son marcas distintas: multiplicar costo×cantidad da un importe;
 * sumar una cantidad a un importe ya no compila. El importe interno
 * sigue a 4 decimales (`PesosGuardados`, la precisión histórica del
 * FIFO/libro: cambiarla a centavos movería el COGS sub-centavo); el
 * redondeo a centavos es ÚNICO y ocurre al liquidar, nunca dos veces
 * (costo×cantidad→centavos redondea el producto directo, sin pasar
 * por el redondeo a 4).
 *
 * Épsilon: la tolerancia de dinero es UNA constante (`EPSILON_DINERO`)
 * con ayudantes que nombran la comparación exacta. Ojo: el código
 * histórico usa `< 0.01` en unos sitios y `<= 0.01` en otros y NO son
 * intercambiables (un resto de exactamente 0,01 salda un fiado pero
 * no «cuadra» el libro); cada ayudante conserva su operador y el
 * sitio elige el que ya tenía. Quedan literales `0.01` fuera del
 * núcleo a propósito, documentados: atributos `step="0.01"` de
 * inputs (no es tolerancia, es el paso del teclado), umbrales de
 * pintado en vistas/componentes (✓/color), la validación de sync
 * (`validacionRemota`, frontera de otra zona: sus tolerancias llevan
 * términos por línea) y porcentajes de socios (no es dinero).
 */
import { n, m, q, nDinero, parsearNumeroTexto, redondearA } from './numero';

// ── Result casero (~30 líneas): errores como valor en el núcleo ──────
// Ya había 63 sitios con forma {ok}; esto les da un tipo común sin
// librería (Effect/neverthrow descartados en el informe: tamaño y
// coste para agentes). Solo el núcleo de dinero lo adopta por ahora.
export type Result<T, E = ErrorDinero> = { ok: true; valor: T } | { ok: false; error: E };
export interface ErrorDinero {
  codigo: 'numero-invalido' | 'monto-invalido' | 'reparto-invalido' | 'centavos-invalidos';
  mensaje: string;
}
export const ok = <T>(valor: T): Result<T, never> => ({ ok: true, valor });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
export function mapResult<T, U, E>(r: Result<T, E>, f: (v: T) => U): Result<U, E> {
  return r.ok ? ok(f(r.valor)) : r;
}
export function andThenResult<T, U, E>(r: Result<T, E>, f: (v: T) => Result<U, E>): Result<U, E> {
  return r.ok ? f(r.valor) : r;
}
/** Valor o un defecto explícito: el error nunca se traga en silencio. */
export function resultO<T, E>(r: Result<T, E>, defecto: T): T {
  return r.ok ? r.valor : defecto;
}

// ── Tipos con marca (branded): mismo number en runtime, distinto tipo ─
type Marca<T extends string> = number & { readonly __marcaDinero: T };
/** Centavos enteros, SOLO en memoria. Nunca se guarda tal cual. */
export type Centavos = Marca<'centavos'>;
/** Pesos con 4 decimales: el formato guardado de siempre. */
export type PesosGuardados = Marca<'pesos-guardados'>;
/** Costo (o precio) por unidad, pesos/unidad sin redondear al leer. */
export type CostoUnitario = Marca<'costo-unitario'>;
/** Cantidad de unidades (kg, litros…), 4 decimales. */
export type Cantidad = Marca<'cantidad'>;

export const CENTAVOS_CERO = 0 as Centavos;

// ── Bordes: conversión única guardado/tecleado ⇄ tipos ───────────────
/** Borde de lectura: lo guardado (o tecleado ya parseado) a PesosGuardados. */
export const pesosGuardados = (v: unknown): PesosGuardados => m(n(v)) as PesosGuardados;
/** Borde de lectura de un costo/precio unitario guardado. */
export const costoUnitarioDesdeGuardado = (v: unknown): CostoUnitario => n(v) as CostoUnitario;
/** Borde de lectura de una cantidad guardada/tecleada. */
export const cantidadDesde = (v: unknown): Cantidad => q(n(v)) as Cantidad;

/** Centavos desde un entero ya en centavos (valida: entero y seguro). */
export function centavosEnteros(v: unknown): Result<Centavos> {
  const x = typeof v === 'number' ? v : NaN;
  if (!Number.isSafeInteger(x)) {
    return err({ codigo: 'centavos-invalidos', mensaje: 'Los centavos deben ser un número entero.' });
  }
  return ok(x as Centavos);
}

/**
 * Liquidar: PesosGuardados → Centavos con UN redondeo half-away-from-
 * zero a 2 decimales (la convención contable de `m()`). Es el único
 * sitio donde el sub-centavo desaparece.
 */
export const liquidarCentavos = (p: PesosGuardados): Centavos => Math.round(redondearA(p, 2) * 100) as Centavos;

/** Borde de escritura: Centavos → pesos listos para guardar (2 dec). */
export const pesosDesdeCentavos = (c: Centavos): number => m(c / 100);

// ── Aritmética tipada ─────────────────────────────────────────────────
export const sumarCentavos = (a: Centavos, b: Centavos): Centavos => (a + b) as Centavos;
export const restarCentavos = (a: Centavos, b: Centavos): Centavos => (a - b) as Centavos;
export const negarCentavos = (a: Centavos): Centavos => (-a || 0) as Centavos;
export const sumarPesosGuardados = (...xs: PesosGuardados[]): PesosGuardados =>
  m(xs.reduce((s, x) => s + x, 0)) as PesosGuardados;
export const restarPesosGuardados = (a: PesosGuardados, b: PesosGuardados): PesosGuardados =>
  m(a - b) as PesosGuardados;

/** Importe interno costo×cantidad a 4 decimales (precisión histórica). */
export const importeGuardado = (costo: CostoUnitario, cantidad: Cantidad): PesosGuardados =>
  m(costo * cantidad) as PesosGuardados;

/**
 * Importe liquidado costo×cantidad → Centavos: redondeo ÚNICO sobre el
 * producto directo (sin redondear antes a 4, que movería el medio
 * centavo: 1,00499999 liquidaría 101¢ en vez de 100¢).
 */
export const importeCentavos = (costo: CostoUnitario, cantidad: Cantidad): Centavos =>
  Math.round(redondearA(costo * cantidad, 2) * 100) as Centavos;

/**
 * Reparto resto-mayor (largest remainder): reparte `total` entre
 * pesos relativos y la suma de las partes es EXACTAMENTE el total,
 * sin perder ni crear un centavo. Desempate determinista por índice
 * menor. Total negativo se reparte simétrico. Pesos negativos, no
 * finitos o todos cero → error como valor, no reparto inventado.
 */
export function repartirCentavos(total: Centavos, pesos: readonly number[]): Result<Centavos[]> {
  if (pesos.length === 0) {
    return total === 0 ? ok([]) : err({ codigo: 'reparto-invalido', mensaje: 'No hay entre quién repartir.' });
  }
  if (pesos.some((p) => !Number.isFinite(p) || p < 0)) {
    return err({ codigo: 'reparto-invalido', mensaje: 'Los pesos del reparto deben ser 0 o más.' });
  }
  const sumaPesos = pesos.reduce((s, p) => s + p, 0);
  if (sumaPesos <= 0) {
    return err({ codigo: 'reparto-invalido', mensaje: 'Los pesos del reparto suman cero.' });
  }
  const signo = total < 0 ? -1 : 1;
  const absoluto = Math.abs(total);
  const exactas = pesos.map((p) => (absoluto * p) / sumaPesos);
  const partes = exactas.map((x) => Math.floor(x));
  let resto = absoluto - partes.reduce((s, x) => s + x, 0);
  const orden = exactas
    .map((x, i) => ({ i, fraccion: x - Math.floor(x) }))
    .sort((a, b) => b.fraccion - a.fraccion || a.i - b.i);
  for (const { i } of orden) {
    if (resto <= 0) break;
    partes[i] = (partes[i] ?? 0) + 1;
    resto--;
  }
  return ok(partes.map((p) => (signo * p || 0) as Centavos));
}

// ── Parseo y validación como valor (donde hoy se lanzaba/ignoraba) ───
/** Texto tecleado de dinero → Centavos liquidados, o error como valor. */
export function parsearDineroTexto(texto: string): Result<Centavos> {
  const x = parsearNumeroTexto(texto || '', true);
  if (!Number.isFinite(x)) {
    return err({ codigo: 'numero-invalido', mensaje: 'Escribe un monto válido.' });
  }
  return ok(liquidarCentavos(pesosGuardados(x)));
}

/** Texto tecleado de cantidad → Cantidad, o error como valor. */
export function parsearCantidadTexto(texto: string): Result<Cantidad> {
  const x = parsearNumeroTexto(texto || '', false);
  if (!Number.isFinite(x)) {
    return err({ codigo: 'numero-invalido', mensaje: 'Escribe una cantidad válida.' });
  }
  return ok(cantidadDesde(x));
}

/** Dinero tecleado laxo (heurística de miles) ya liquidado a centavos. */
export const centavosDesdeTecleado = (v: unknown): Centavos => liquidarCentavos(pesosGuardados(nDinero(v)));

/**
 * Monto válido como valor: finito y > 0 (o ≥ 0 con `permitirCero`).
 * Sustituye el `if (...) throw` de validación en el núcleo: quien
 * llama decide si lanza con `error.mensaje` (mismo texto de siempre)
 * o lo muestra sin lanzar. El valor devuelto va a 4 decimales.
 */
export function validarMonto(
  v: unknown,
  opciones: { permitirCero?: boolean; mensaje: string }
): Result<PesosGuardados> {
  const x = n(v);
  // Con cero permitido manda el valor ya redondeado a 4, como la
  // guarda histórica de corregir abono (-0,00001 redondea a 0 y pasa).
  const valido = Number.isFinite(x) && (opciones.permitirCero ? m(x) >= 0 : x > 0);
  return valido ? ok(m(x) as PesosGuardados) : err({ codigo: 'monto-invalido', mensaje: opciones.mensaje });
}

// ── Épsilon único de dinero ───────────────────────────────────────────
/** Tolerancia de dinero: un centavo. La única del núcleo. */
export const EPSILON_DINERO = 0.01;
/** Medio centavo: umbral de «se mueve / no se mueve» en resúmenes. */
export const MEDIO_CENTAVO = 0.005;
/** |diferencia| < 1¢ (cuadre del libro, «cuadra ✓»): operador histórico. */
export const dentroDeUnCentavo = (diferencia: number): boolean => Math.abs(diferencia) < EPSILON_DINERO;
/** |diferencia| ≤ 1¢ (arqueo sin ajuste, resto que salda): histórico. */
export const aLoSumoUnCentavo = (diferencia: number): boolean => Math.abs(diferencia) <= EPSILON_DINERO;
/** ¿La diferencia supera la tolerancia y exige ajuste? (> 1¢) */
export const superaUnCentavo = (diferencia: number): boolean => Math.abs(diferencia) > EPSILON_DINERO;
/** Resto de fiado que se da por saldado: ≤ 1¢ (regla histórica). */
export const restoSaldado = (resto: number): boolean => resto <= EPSILON_DINERO;
/** a supera a b más allá de la tolerancia (a > b + 1¢): topes/caja. */
export const excedeConTolerancia = (a: number, b: number): boolean => a > b + EPSILON_DINERO;
