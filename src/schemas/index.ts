/**
 * Schemas Zod para validación de formularios y datos.
 * Vivien en módulos puros → usables desde stores, servicios y componentes.
 *
 * CONTRATO NUMÉRICO (auditoría red-team): todo número de dinero/cantidad que
 * entra por un formulario debe ser FINITO. `z.coerce.number()` acepta
 * `Infinity` (parseFloat("1e999")) y `.positive()`/`.nonnegative()` lo dejan
 * pasar: un precio ∞ colaba como total $0 (m() sanitiza a 0) con mercancía
 * saliendo de verdad, y un costo ∞ envenenaba la valoración FIFO. Por eso
 * TODOS los campos numéricos llevan `.finite()` con mensaje propio.
 */
import { z, type ZodType } from 'zod';

/**
 * Zod 4 en modo `jitless` (sin JIT): Zod sondea `new Function("")` para
 * decidir si compila los parsers; bajo nuestra CSP (`script-src 'self'`
 * sin `unsafe-eval`, ver index.html) ese sondeo lanza una violación CSP
 * que Firefox reporta como console.error y tumba el smoke test, aunque
 * el throw se traga y el parseo seguiría igual. Con `jitless` Zod salta
 * el sondeo (ver `zod/v4/core/util.js`: `allowsEval`) y usa el
 * intérprete: mismo resultado, sin violación. No se añade `unsafe-eval`
 * a la CSP. Debe ir antes de cualquier parseo; este es el único módulo
 * que importa `zod`, así que aquí cubre toda la app.
 */
z.config({ jitless: true });

/**
 * Número finito (rechaza NaN/Infinity con mensaje de formulario).
 * OJO Zod 4 (lote r15): `z.number()` rechaza Infinity/NaN en el
 * chequeo de TIPO, antes de que `.finite(msg)` llegue a correr, y el
 * mensaje que salía era el de Zod («Invalid input: expected number,
 * received Infinity»). Por eso el mensaje propio va también en
 * `{ error: msg }` del `z.coerce.number()`: así el Infinity/NaN que
 * entra por un formulario («1e999») sale con el mensaje del campo.
 */
const numeroFin = (msg: string) => z.coerce.number({ error: msg }).finite(msg);

// ===== PRODUCTO =====
export const productoSchema = z.object({
  nombre: z.string().trim().min(1, 'Nombre obligatorio').max(120, 'Nombre demasiado largo'),
  precio: numeroFin('Precio debe ser un número válido').positive('Precio debe ser > 0'),
  stockMin: numeroFin('Stock mín. inválido').nonnegative().default(5),
  nota: z.string().max(500, 'Nota demasiado larga').optional().default(''),
  unidad: z.string().trim().max(20, 'Unidad demasiado larga').optional().default(''),
  // Código de barras del producto (EAN-13, UPC, Code128…): opcional, lo
  // usa el escáner de Ventas para meter el producto directo al carrito.
  // D4 de la auditoría: el campo existía en el tipo pero el formulario
  // no dejaba escribirlo.
  codigo: z.string().trim().max(50, 'Código demasiado largo').optional().default(''),
  // Venta por peso (#3, lote N1): cantidades fraccionarias (0.5 lb).
  porPeso: z.boolean().optional().default(false),
  // Favorito (#7, lote N1): fila de favoritos en Ventas.
  favorito: z.boolean().optional().default(false),
  // Precio único por producto: los escalones de precio por cantidad y los
  // empaques se eliminaron de la app. Los datos viejos que los traigan se
  // ignoran al leer (Zod descarta las claves desconocidas) y no rompen
  // la importación de respaldos viejos.
});

// ===== COMPRA =====
export const compraSchema = z.object({
  productoId: z.string().min(1, 'Selecciona producto'),
  cantidad: numeroFin('Cantidad inválida').positive('Cantidad debe ser > 0'),
  costo: numeroFin('Costo inválido').nonnegative('Costo inválido'),
});

// ===== VENTA =====
/**
 * Método de pago de una venta. 'fiado' es válido en el tipo y en el
 * schema: el cobro lo ofrece en el selector, exige el cliente en el
 * modal y crea el fiado con su por cobrar (ver useFiadosStore).
 * Las ventas viejas sin el campo se tratan como efectivo
 * (ver metodoPagoDeVenta en types).
 */
export const metodoPagoVentaSchema = z.enum(['efectivo', 'transferencia', 'tarjeta', 'fiado']).default('efectivo');

// ===== GASTO =====
export const gastoSchema = z.object({
  categoria: z.string().min(1, 'Categoría obligatoria'),
  concepto: z.string().min(1, 'Concepto obligatorio'),
  monto: numeroFin('Monto inválido').positive('Monto debe ser > 0'),
});

// ===== SOCIO =====
export const socioSchema = z.object({
  nombre: z.string().trim().min(1, 'Nombre obligatorio').max(80, 'Nombre demasiado largo'),
  // C-P4 (lote r15): el mínimo lleva su mensaje (antes el mensaje de
  // Zod por defecto no decía nada útil en el formulario).
  porcentaje: numeroFin('Porcentaje inválido').min(0, 'Porcentaje entre 0 y 100').max(100, 'Porcentaje entre 0 y 100'),
  aporte: numeroFin('Aporte inválido').nonnegative('Aporte inválido'),
});

// ===== RETIRO / APORTE =====
export const retiroSchema = z.object({
  monto: numeroFin('Monto inválido').positive('Monto inválido'),
  concepto: z.string().optional().default(''),
});

/**
 * Helper: valida con un schema y devuelve {ok, data?, error?}
 */
export function validar<T>(schema: ZodType<T>, datos: unknown): { ok: true; data: T } | { ok: false; error: string } {
  const r = schema.safeParse(datos);
  if (r.success) return { ok: true, data: r.data };
  return { ok: false, error: r.error.issues[0].message };
}
