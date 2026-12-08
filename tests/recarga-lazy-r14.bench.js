/**
 * Bench r14 (C-P1/C-P2): coste de la resolución perezosa de stores.
 *
 * C-P2 mueve la instanciación de stores del setup a los getters: cada
 * lectura de `listaVenta`, `saldoCaja` o `gananciaNetaPeriodo` resuelve
 * sus dependientes con `useXStore()` (un lookup en el mapa de Pinia).
 * C-P1 resuelve cada tabla de `recargarStores` con `import()` dinámico
 * (cacheado tras la primera vez).
 *
 * Se corre aparte: `npx vitest bench tests/recarga-lazy-r14.bench.js`
 * (los *.bench.js no entran en `npm test`). No es una comparativa
 * antes/después (el refactor es de comportamiento idéntico): es la
 * evidencia medida de que el lookup perezoso no pesa en las rutas
 * calientes de render ni en el dispatch de recarga.
 */
import { test } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { recargarStores } from '../src/stores/recarga';

const AHORA = new Date().toISOString();

async function semillar() {
  for (let i = 0; i < 50; i++) {
    await db.productos.put({ id: 'p_' + i, nombre: 'Prod ' + i, precio: 100 + i, stockMinimo: 1, archivado: false });
    await db.lotes.put({
      id: 'l_' + i,
      productoId: 'p_' + i,
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 50,
      fecha: AHORA,
    });
    await db.ventas.put({
      id: 'v_' + i,
      fecha: AHORA,
      items: [{ productoId: 'p_' + i, nombre: 'Prod ' + i, cantidad: 1, precio: 100 + i, costo: 50 }],
      total: 100 + i,
      ganancia: 50,
      anulada: false,
    });
  }
  await db.capital.put({ id: 'k_1', fecha: AHORA, monto: 500, nota: '', socioId: null });
}

test('coste de getters perezosos y dispatch de recarga (r14)', async ({ bench }) => {
  setActivePinia(createPinia());
  await semillar();
  const ventas = useVentasStore();
  const caja = useCajaStore();
  const cierres = useCierresStore();
  const capital = useCapitalStore();
  await Promise.all([
    ventas.cargarVentas(),
    caja.cargarMovCaja(),
    capital.cargarCapital(),
    useSociosStore().cargarSocios(),
  ]);
  // Primeras lecturas: resuelven los dependientes y cachean los computed.
  let sink;
  sink = ventas.listaVenta.length;
  sink = caja.saldoCaja;
  sink = cierres.gananciaNetaPeriodo;
  sink = capital.gananciasAcumuladas;
  await recargarStores('ventas');

  const result = await bench.compare(
    bench('listaVenta (cacheado, resuelve lotes+productos)', () => {
      sink = ventas.listaVenta.length;
    }),
    bench('saldoCaja (cacheado, resuelve config+capital+ventas+compras)', () => {
      sink = caja.saldoCaja;
    }),
    bench('gananciaNetaPeriodo (cacheado, resuelve ventas+gastos+ajustes+caja)', () => {
      sink = cierres.gananciaNetaPeriodo;
    }),
    bench('recargarStores ventas (import dinámico cacheado + relectura Dexie)', async () => {
      await recargarStores('ventas');
    })
  );
  // Evita que el motor elimine las lecturas por no tener efectos.
  if (sink === -1) throw new Error('sink imposible');
  void result;
});
