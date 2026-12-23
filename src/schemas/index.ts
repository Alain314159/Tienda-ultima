/**
 * Schemas Zod para validación de formularios y datos.
 * Vivien en módulos puros → usables desde stores, servicios y componentes.
 *
 * CONTRATO NUMÉRICO (auditoría red-team): todo número de dinero/cantidad que
 * entra por un formulario debe ser FINITO: un precio ∞ colaba como total
 * $0 (m() sanitiza a 0) con mercancía saliendo de verdad, y un costo ∞
 * envenenaba la valoración FIFO. Por eso TODOS los campos numéricos
 * llevan chequeo de finito con mensaje propio.
 *
 * Oleada robustez (tanda 1): migrado de Zod clásico a `zod/mini`. El
 * chunk clásico ocupaba 84,6 KiB de un precache al ~100 % del
 * presupuesto y no cabía extender la validación a las fronteras
 * (`src/schemas/frontera.ts`); Mini tree-shakea y libera decenas de
 * KiB. Mismos esquemas, mismos mensajes en español, mismos defaults:
 * la equivalencia la fijan `tests/schemas.test.js` y `tests/lote-r15.test.js`.
 */
import * as z from 'zod/mini';

/**
 * Zod 4 en modo `jitless` (sin JIT): Zod sondea `new Function("")` para
 * decidir si compila los parsers; bajo nuestra CSP (`script-src 'self'`
 * sin `unsafe-eval`, ver index.html) ese sondeo lanza una violación CSP
 * que Firefox reporta como console.error y tumba el smoke test, aunque
 * el throw se traga y el parseo seguiría igual. Con `jitless` Zod salta
 * el sondeo y usa el intérprete: mismo resultado, sin violación. No se
 * añade `unsafe-eval` a la CSP. Debe ir antes de cualquier parseo;
 * este módulo y `frontera.ts` son los únicos que importan Zod.
 */
z.config({ jitless: true });

/**
 * Número finito de formulario (rechaza NaN/Infinity con el mensaje del
 * campo). Acepta number o texto numérico (inputs) y normaliza a
 * number; `true`/`[]` ya no coercionan a 1/0 como hacía
 * `z.coerce.number()`. El texto vacío vale 0 como antes, y el chequeo
 * de rango del campo (`> 0`, `>= 0`) decide si eso es válido.
 */
const numeroFin = (msg: string) =>
  z
    .pipe(
      z.union([z.number(), z.string()], { error: msg }),
      z.transform((v) => (typeof v === 'number' ? v : Number(v)))
    )
    .check(z.refine((v) => Number.isFinite(v), msg));

const textoRecortado = (minMsg: string, max: number, maxMsg: string) =>
  z.string().check(z.trim(), z.minLength(1, minMsg), z.maxLength(max, maxMsg));

// ===== PRODUCTO =====
export const productoSchema = z.object({
  nombre: textoRecortado('Nombre obligatorio', 120, 'Nombre demasiado largo'),
  precio: numeroFin('Precio debe ser un número válido').check(z.gt(0, 'Precio debe ser > 0')),
  stockMin: z._default(numeroFin('Stock mín. inválido').check(z.gte(0)), 5),
  nota: z._default(z.string().check(z.maxLength(500, 'Nota demasiado larga')), ''),
  unidad: z._default(z.string().check(z.trim(), z.maxLength(20, 'Unidad demasiado larga')), ''),
  // Código de barras del producto (EAN-13, UPC, Code128…): opcional, lo
  // usa el escáner de Ventas para meter el producto directo al carrito.
  codigo: z._default(z.string().check(z.trim(), z.maxLength(50, 'Código demasiado largo')), ''),
  // Venta por peso (#3, lote N1): cantidades fraccionarias (0.5 lb).
  porPeso: z._default(z.boolean(), false),
  // Favorito (#7, lote N1): fila de favoritos en Ventas.
  favorito: z._default(z.boolean(), false),
  // Precio único por producto: los escalones de precio por cantidad y los
  // empaques se eliminaron de la app. Los datos viejos que los traigan se
  // ignoran al leer (Zod descarta las claves desconocidas en formularios;
  // en las fronteras de datos se preservan, ver frontera.ts).
});

// ===== COMPRA =====
export const compraSchema = z.object({
  productoId: z.string().check(z.minLength(1, 'Selecciona producto')),
  cantidad: numeroFin('Cantidad inválida').check(z.gt(0, 'Cantidad debe ser > 0')),
  costo: numeroFin('Costo inválido').check(z.gte(0, 'Costo inválido')),
});

// ===== VENTA =====
/**
 * Método de pago de una venta. 'fiado' es válido en el tipo y en el
 * schema: el cobro lo ofrece en el selector, exige el cliente en el
 * modal y crea el fiado con su por cobrar (ver useFiadosStore).
 * Las ventas viejas sin el campo se tratan como efectivo
 * (ver metodoPagoDeVenta en types).
 */
export const metodoPagoVentaSchema = z._default(z.enum(['efectivo', 'transferencia', 'tarjeta', 'fiado']), 'efectivo');

// ===== GASTO =====
export const gastoSchema = z.object({
  categoria: z.string().check(z.minLength(1, 'Categoría obligatoria')),
  concepto: z.string().check(z.minLength(1, 'Concepto obligatorio')),
  monto: numeroFin('Monto inválido').check(z.gt(0, 'Monto debe ser > 0')),
});

// ===== SOCIO =====
export const socioSchema = z.object({
  nombre: textoRecortado('Nombre obligatorio', 80, 'Nombre demasiado largo'),
  porcentaje: numeroFin('Porcentaje inválido').check(
    z.gte(0, 'Porcentaje entre 0 y 100'),
    z.lte(100, 'Porcentaje entre 0 y 100')
  ),
  aporte: numeroFin('Aporte inválido').check(z.gte(0, 'Aporte inválido')),
});

// ===== RETIRO / APORTE =====
export const retiroSchema = z.object({
  monto: numeroFin('Monto inválido').check(z.gt(0, 'Monto inválido')),
  concepto: z._default(z.string(), ''),
});

/**
 * Helper: valida con un schema y devuelve {ok, data?, error?}
 */
export function validar<T>(
  schema: z.ZodMiniType<T>,
  datos: unknown
): { ok: true; data: T } | { ok: false; error: string } {
  const r = z.safeParse(schema, datos);
  if (r.success) return { ok: true, data: r.data as T };
  return { ok: false, error: r.error.issues[0]?.message ?? 'Datos inválidos' };
}
