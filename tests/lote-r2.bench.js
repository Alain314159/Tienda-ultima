/**
 * Micro-benchmarks del lote r2 (Vitest bench / tinybench, incluido en
 * Vitest): coste del saneado H-E4 y del cuadre/libro con 500 ventas
 * (1 sin items). No corre en `vitest run`: se ejecuta con
 * `npx vitest bench tests/lote-r2.bench.js`.
 *
 * Vitest 5: `bench` ya no es un export de nivel superior de 'vitest';
 * es un fixture del contexto del test (`test('...', async ({ bench }) => …)`).
 */
import { test, describe, beforeAll } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCuadre } from '../src/composables/useCuadre';
import { generarAsientos } from '../src/services/libroDiario';

const AHORA = () => new Date().toISOString();

function ventaBuena(i) {
  return {
    id: 'v-' + i,
    fecha: AHORA(),
    items: [
      {
        productoId: 'p1',
        nombre: 'X',
        cantidad: 1,
        precio: 10,
        costo: 6,
        ganancia: 4,
        lotesUsados: [],
      },
    ],
    total: 10,
    ganancia: 4,
  };
}

describe('bench r2: H-E4 con 500 ventas (1 sin items)', () => {
  let lista;
  let datosLibro;
  let cuadre;

  beforeAll(async () => {
    setActivePinia(createPinia());
    lista = [];
    for (let i = 0; i < 499; i++) lista.push(ventaBuena(i));
    lista.push({ id: 'v-mala', fecha: AHORA(), total: 500, ganancia: 100 });
    await db.ventas.bulkPut(lista);
    useVentasStore().ventas = lista;
    cuadre = useCuadre();
    cuadre.setHoy();
    datosLibro = {
      capitalInicial: 0,
      ventas: lista,
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
      socios: [],
      fiados: [],
    };
  });

  test('cargarVentas (saneado + cuarentena)', async ({ bench }) => {
    await bench('cargarVentas 500 ventas', async () => {
      // La limpieza global entre tests puede vaciar la tabla: re-sembrar
      // solo si hace falta (el conteo es barato y no entra en la medida).
      if ((await db.ventas.count()) < 500) await db.ventas.bulkPut(lista);
      await useVentasStore().cargarVentas();
    }).run();
  });

  test('generarReporte (cuadre)', async ({ bench }) => {
    await bench('generarReporte 500 ventas', () => {
      cuadre.generarReporte();
    }).run();
  });

  test('generarAsientos (libro diario)', async ({ bench }) => {
    await bench('generarAsientos 500 ventas', () => {
      generarAsientos(datosLibro);
    }).run();
  });
});
