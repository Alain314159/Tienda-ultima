/**
 * Aserciones de tipos del Lote A1b (NO es un test de ejecución: vitest no
 * lo corre; lo verifica `npm run typecheck`, porque `tsconfig.json`
 * incluye `tests/**\/*.ts`).
 *
 * Comprueba en tiempo de compilación que los campos de
 * vendedor/dispositivo/conflicto existen, son opcionales y que
 * `estadoConflicto` solo acepta los valores del diseño §4. Cada
 * `@ts-expect-error` es una aserción negativa: si el tipo aceptara el
 * valor, el typecheck fallaría porque el error esperado no existiría.
 */
import type { Venta, Fiado, AbonoFiado } from '../src/types/index';
import { vendedorDeVenta } from '../src/types/index';

const item = {
  productoId: 'p1',
  nombre: 'Refresco',
  cantidad: 2,
  precio: 15,
  costo: 10,
  ganancia: 10,
};

// Venta vieja: sin los campos nuevos, sigue siendo una Venta válida.
const ventaVieja: Venta = {
  id: 'v-vieja',
  fecha: '2026-12-06T12:00:00.000Z',
  items: [item],
  total: 30,
  ganancia: 10,
};

// Venta del empleado: con los tres campos nuevos.
const ventaEmpleado: Venta = {
  ...ventaVieja,
  id: 'v-emp',
  vendedor: 'Ana',
  dispositivo: 'dev_aaa',
};

// Los dos valores de conflicto del diseño §4, y null (= sin conflicto).
const ventaSinStock: Venta = { ...ventaVieja, id: 'v-c1', estadoConflicto: 'sin-stock' };
const ventaFueraPeriodo: Venta = { ...ventaVieja, id: 'v-c2', estadoConflicto: 'fuera-periodo' };
const ventaSinConflicto: Venta = { ...ventaVieja, id: 'v-c3', estadoConflicto: null };

// Fiado y abono con y sin los campos nuevos.
const abonoViejo: AbonoFiado = { id: 'ab-viejo', fecha: '2026-12-06T12:00:00.000Z', monto: 100 };
const abonoEmpleado: AbonoFiado = {
  ...abonoViejo,
  id: 'ab-emp',
  cobradoPor: 'Ana',
  dispositivo: 'dev_aaa',
};
const fiadoViejo: Fiado = {
  id: 'f-viejo',
  ventaId: 'v-vieja',
  cliente: 'María',
  total: 300,
  abonado: 100,
  saldoPendiente: 200,
  fechaVenta: '2026-12-06T12:00:00.000Z',
  estado: 'pendiente',
  abonos: [abonoViejo],
};
const fiadoEmpleado: Fiado = {
  ...fiadoViejo,
  id: 'f-emp',
  cobradoPor: 'Ana',
  dispositivo: 'dev_aaa',
  abonos: [abonoEmpleado],
};

// D10: la ausencia de vendedor = jefe.
const vendedorVieja: string = vendedorDeVenta(ventaVieja);
const vendedorEmpleado: string = vendedorDeVenta(ventaEmpleado);

// Uso las constantes para que el compilador no las marque como sin uso.
void [ventaSinStock, ventaFueraPeriodo, ventaSinConflicto, fiadoEmpleado, vendedorVieja, vendedorEmpleado];

// Aserciones negativas: estos valores NO son válidos y deben fallar.
const ventaConflictoMalo: Venta = {
  ...ventaVieja,
  id: 'v-mala',
  // @ts-expect-error 'otro' no es un estado de conflicto del diseño §4.
  estadoConflicto: 'otro',
};
const ventaVendedorMalo: Venta = {
  ...ventaVieja,
  id: 'v-mala2',
  // @ts-expect-error vendedor es un nombre (o id), no un número.
  vendedor: 42,
};
const abonoCobradoPorMalo: AbonoFiado = {
  ...abonoViejo,
  id: 'ab-malo',
  // @ts-expect-error cobradoPor es un nombre (o id), no un número.
  cobradoPor: 7,
};
void [ventaConflictoMalo, ventaVendedorMalo, abonoCobradoPorMalo];
