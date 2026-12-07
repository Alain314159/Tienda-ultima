/**
 * Bench r15 (C-P4/C-P5/C-P6/C-P8): coste de la validación por schema,
 * de la lista canónica derivada y de la función pura ventasEfectivo.
 *
 * C-P4 mueve la validación manual (3-4 `if` + isFinite) a
 * validar(schema): el schema añade coerción + finite + mensajes, y
 * aquí se mide que ese coste no pesa en el camino de guardar (una
 * validación por guardado, no por render). C-P6 mueve la búsqueda a
 * useUIStore: cada lectura de listaVenta/productosFiltrados resuelve
 * el UI store con un lookup de Pinia (mismo patrón perezoso que r14).
 * C-P8 sustituye 3 filtros inline por una función pura: se mide el
 * coste del total de efectivo sobre 10k ventas.
 *
 * Se corre aparte: `npx vitest bench tests/lote-r15.bench.js`
 * (los *.bench.js no entran en `npm test`).
 */
import { test } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useUIStore } from '../src/stores/useUIStore';
import { compraSchema, gastoSchema, socioSchema, validar } from '../src/schemas/index';
import { saldoCajaDe, ventasEfectivo } from '../src/services/saldoCaja';

const AHORA = new Date().toISOString();
const METODOS = ['efectivo', 'transferencia', 'tarjeta', 'fiado', undefined];

async function semillar() {
  for (let i = 0; i < 200; i++) {
    await db.productos.put({ id: 'p_' + i, nombre: 'Prod ' + i, precio: 100 + i, stockMinimo: 1, archivado: false });
    await db.lotes.put({
      id: 'l_' + i,
      productoId: 'p_' + i,
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 50,
      fecha: AHORA,
    });
  }
  // 10k ventas mezcladas (métodos, anuladas, sin método, totales string).
  for (let i = 0; i < 10000; i++) {
    const metodo = METODOS[i % METODOS.length];
    await db.ventas.put({
      id: 'v_' + i,
      fecha: AHORA,
      items: [],
      total: 100 + (i % 50),
      ganancia: 10,
      anulada: i % 97 === 0,
      ...(metodo === undefined ? {} : { metodoPago: metodo }),
    });
  }
}

test('coste de validar(), ventasEfectivo y getters con UI store (r15)', async ({ bench }) => {
  setActivePinia(createPinia());
  await semillar();
  const ventas = useVentasStore();
  const productos = useProductosStore();
  const ui = useUIStore();
  await Promise.all([ventas.cargarVentas(), productos.cargarProductos(), useLotesStore().cargarLotes()]);
  // Primeras lecturas: resuelven dependientes y cachean los computed.
  let sink = 0;
  sink += ventas.listaVenta.length;
  sink += productos.productosFiltrados.length;
  sink += ventas.ventasEfectivoTotal;
  const listaVentas = ventas.ventas;
  if (sink === -1) throw new Error('sink imposible');

  const compraValida = { productoId: 'p_1', cantidad: '5', costo: '20' };
  const compraInvalida = { productoId: 'p_1', cantidad: '1e999', costo: '20' };
  const gastoValido = { categoria: 'Luz', concepto: 'Recibo', monto: '50' };
  const socioValido = { nombre: 'Ana', porcentaje: 50, aporte: 1000 };

  const result = await bench.compare(
    bench('validar(compraSchema) válido', () => {
      sink += validar(compraSchema, compraValida).ok ? 1 : 0;
    }),
    bench('validar(compraSchema) inválido (Infinity)', () => {
      sink += validar(compraSchema, compraInvalida).ok ? 1 : 0;
    }),
    bench('validar(gastoSchema + socioSchema) válidos', () => {
      sink += validar(gastoSchema, gastoValido).ok ? 1 : 0;
      sink += validar(socioSchema, socioValido).ok ? 1 : 0;
    }),
    bench('ventasEfectivo (10k ventas)', () => {
      sink += ventasEfectivo(listaVentas);
    }),
    bench('saldoCajaDe (10k ventas, resto a cero)', () => {
      sink += saldoCajaDe({
        capitalInicial: 0,
        capital: [],
        socios: [],
        ventas: listaVentas,
        compras: [],
        retiros: [],
        movCaja: [],
      });
    }),
    bench('listaVenta cacheado (resuelve useUIStore)', () => {
      sink += ventas.listaVenta.length;
    }),
    bench('productosFiltrados cacheado (resuelve useUIStore)', () => {
      sink += productos.productosFiltrados.length;
    }),
    bench('listaVenta con búsqueda activa (ui.busqVenta)', () => {
      ui.busqVenta = 'prod 1';
      sink += ventas.listaVenta.length;
      ui.busqVenta = '';
    })
  );
  if (sink === -1) throw new Error('sink imposible');
  void result;
});
