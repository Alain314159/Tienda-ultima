/**
 * Bench REN-P3 / REN-P4 / REN-P5 (lote r9): antes vs. después.
 *
 * Cada comparativa corre la implementación VIEJA (la del plan, copiada
 * tal cual: escaneos N+1, Object.keys por producto, `new Date()` en el
 * comparador) contra la NUEVA (mapas indexados, fechaMs). Los datos son
 * sintéticos pero con la forma real (200 productos × 1000 lotes; 200
 * productos × ~1500 claves de cuadre; 2000 ventas). No es un microbench
 * de juguete: la "nueva" es el mismo código que corre en la app
 * (funciones reales del store donde se puede).
 *
 * Se corre aparte: `npx vitest bench tests/rendimiento-r9.bench.js`
 * (los *.bench.js no entran en `npm test`).
 */
import { test, expect } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { useLotesStore, loteConStock } from '../src/stores/useLotesStore';
import { ordenarPorFecha } from '../src/utils/fecha';
import { m, n } from '../src/utils/numero';

// Alias locales: el bench no debe medir el sobrecoste de los getters de
// exportación ESM del runner de Vitest (ver aviso de tinybench), sino el
// algoritmo. En el bundle real no hay getters: es código empaquetado.
const _ordenarPorFecha = ordenarPorFecha;
const _m = m;
const _n = n;

// ---------- Datos sintéticos ----------
const P = 200;
const LOTES_POR_PRODUCTO = 5;
const productos = [];
for (let i = 0; i < P; i++) {
  productos.push({ id: 'p' + i, nombre: 'Producto ' + i, archivado: false });
}
const lotes = [];
for (let i = 0; i < P; i++) {
  for (let j = 0; j < LOTES_POR_PRODUCTO; j++) {
    lotes.push({
      id: 'l' + i + '-' + j,
      productoId: 'p' + i,
      fecha: '2026-0' + ((j % 9) + 1) + '-1' + (j % 10) + 'T10:00:00.000Z',
      cantidadInicial: 10 + j,
      cantidadVendida: j,
      costo: 100 + i,
    });
  }
}

// Ventas para el sort: 2000 registros con ISO y algún 'YYYY-MM-DD'.
const ventas = [];
for (let i = 0; i < 2000; i++) {
  const dia = String((i % 28) + 1).padStart(2, '0');
  ventas.push({
    id: 'v' + i,
    fecha: i % 7 === 0 ? '2026-12-' + dia : '2026-12-' + dia + 'T' + String(i % 24).padStart(2, '0') + ':00:00.000Z',
  });
}

// Claves del cuadre: ~1500 ventas, ~600 stock, ~600 compras, 200 productos.
const ventasPorClave = {};
for (let i = 0; i < P; i++) {
  for (let k = 0; k < 7; k++) {
    const costo = 100 + i + k;
    const key = 'p' + i + '|' + costo + '|350|fifo';
    ventasPorClave[key] = {
      productoId: 'p' + i,
      costo,
      precio: 350,
      cantVend: 3,
      ingresos: 1050,
      costoTotal: costo * 3,
      sinDesglose: false,
    };
  }
  const keySin = 'p' + i + '|90|300|sin';
  ventasPorClave[keySin] = {
    productoId: 'p' + i,
    costo: 90,
    precio: 300,
    cantVend: 2,
    ingresos: 600,
    costoTotal: 180,
    sinDesglose: true,
  };
}
const stockPorProdCosto = {};
const comprasPorProdCosto = {};
for (let i = 0; i < P; i++) {
  for (let k = 0; k < 3; k++) {
    const costo = 100 + i + k;
    stockPorProdCosto['p' + i + '|' + costo] = 12 - k;
    comprasPorProdCosto['p' + i + '|' + costo] = { cant: 10, total: costo * 10 };
  }
}

// ---------- REN-P3: invAgrupado ----------
function invAgrupadoViejo(lotesStore) {
  return productos.map((p) => {
    const lts = lotesStore.lotesDeProducto(p.id);
    return {
      id: p.id,
      stockTotal: lotesStore.stock(p.id),
      valorTotal: lotesStore.valorLotesProducto(p.id),
      lotes: lts,
    };
  });
}

function invAgrupadoNuevo(lotesStore) {
  const porProducto = lotesStore.lotesPorProducto;
  const stocks = lotesStore.stockMap;
  const valores = lotesStore.valorMap;
  return productos.map((p) => {
    const lts = (porProducto[p.id] ?? []).filter(loteConStock);
    return {
      id: p.id,
      stockTotal: _m(stocks[p.id] ?? 0),
      valorTotal: valores[p.id] ?? 0,
      lotes: lts,
    };
  });
}

test('REN-P3 invAgrupado: mapas O(1) vs 3 escaneos por producto', async ({ bench }) => {
  setActivePinia(createPinia());
  const lotesStore = useLotesStore();
  lotesStore.lotes = lotes;
  // Mismo resultado (el bench compara velocidad, no corrige: si difieren, falla aquí).
  expect(invAgrupadoNuevo(lotesStore)).toEqual(invAgrupadoViejo(lotesStore));
  let sink;
  const result = await bench.compare(
    bench('viejo: lotesDeProducto+stock+valor por producto', () => {
      sink = invAgrupadoViejo(lotesStore);
    }),
    bench('nuevo: stockMap+lotesPorProducto+valorMap', () => {
      sink = invAgrupadoNuevo(lotesStore);
    }),
    { time: 500 }
  );
  expect(sink.length).toBe(P);
  for (const nombre of [
    'viejo: lotesDeProducto+stock+valor por producto',
    'nuevo: stockMap+lotesPorProducto+valorMap',
  ]) {
    expect(result.get(nombre).throughput.mean).toBeGreaterThan(0);
  }
});

// ---------- REN-P4: ensamblaje del cuadre ----------
function ensamblarViejo() {
  return productos.map((p) => {
    const prodId = p.id;
    const claves = new Set();
    Object.keys(ventasPorClave).forEach((k) => {
      if (ventasPorClave[k].productoId === prodId)
        claves.add(
          ventasPorClave[k].costo +
            '|' +
            ventasPorClave[k].precio +
            '|' +
            (ventasPorClave[k].sinDesglose ? 'sin' : 'fifo')
        );
    });
    Object.keys(stockPorProdCosto).forEach((k) => {
      if (!k.startsWith(prodId + '|')) return;
      const costo = _n(k.split('|')[1]);
      const stock = stockPorProdCosto[k];
      let tieneFila = false;
      claves.forEach((ck) => {
        if (_n(ck.split('|')[0]) === costo) tieneFila = true;
      });
      if (!tieneFila && stock > 0) claves.add(costo + '|stock');
    });
    const comprasProdCant = _m(
      Object.keys(comprasPorProdCosto)
        .filter((k) => k.startsWith(prodId + '|'))
        .reduce((s, k) => s + comprasPorProdCosto[k].cant, 0)
    );
    const comprasProdTotal = _m(
      Object.keys(comprasPorProdCosto)
        .filter((k) => k.startsWith(prodId + '|'))
        .reduce((s, k) => s + comprasPorProdCosto[k].total, 0)
    );
    return { id: prodId, claves: [...claves].sort(), comprasProdCant, comprasProdTotal };
  });
}

function ensamblarNuevo() {
  const clavesVentasPorProd = new Map();
  for (const k of Object.keys(ventasPorClave)) {
    const v = ventasPorClave[k];
    const ck = v.costo + '|' + v.precio + '|' + (v.sinDesglose ? 'sin' : 'fifo');
    const arr = clavesVentasPorProd.get(v.productoId);
    if (arr) arr.push(ck);
    else clavesVentasPorProd.set(v.productoId, [ck]);
  }
  const stockPorProd = new Map();
  for (const k of Object.keys(stockPorProdCosto)) {
    const sep = k.indexOf('|');
    const prodId = k.slice(0, sep);
    const entrada = { costo: _n(k.slice(sep + 1)), stock: stockPorProdCosto[k] };
    const arr = stockPorProd.get(prodId);
    if (arr) arr.push(entrada);
    else stockPorProd.set(prodId, [entrada]);
  }
  const comprasTotalesPorProd = new Map();
  for (const k of Object.keys(comprasPorProdCosto)) {
    const sep = k.indexOf('|');
    const prodId = k.slice(0, sep);
    const acc = comprasTotalesPorProd.get(prodId) ?? { cant: 0, total: 0 };
    acc.cant += comprasPorProdCosto[k].cant;
    acc.total += comprasPorProdCosto[k].total;
    comprasTotalesPorProd.set(prodId, acc);
  }
  return productos.map((p) => {
    const prodId = p.id;
    const claves = new Set(clavesVentasPorProd.get(prodId) ?? []);
    for (const { costo, stock } of stockPorProd.get(prodId) ?? []) {
      let tieneFila = false;
      claves.forEach((ck) => {
        if (_n(ck.split('|')[0]) === costo) tieneFila = true;
      });
      if (!tieneFila && stock > 0) claves.add(costo + '|stock');
    }
    const comprasProd = comprasTotalesPorProd.get(prodId) ?? { cant: 0, total: 0 };
    return {
      id: prodId,
      claves: [...claves].sort(),
      comprasProdCant: _m(comprasProd.cant),
      comprasProdTotal: _m(comprasProd.total),
    };
  });
}

test('REN-P4 ensamblaje del cuadre: índice por producto vs Object.keys por producto', async ({ bench }) => {
  expect(ensamblarNuevo()).toEqual(ensamblarViejo());
  let sink;
  const result = await bench.compare(
    bench('viejo: 4× Object.keys por producto', () => {
      sink = ensamblarViejo();
    }),
    bench('nuevo: claves indexadas una vez', () => {
      sink = ensamblarNuevo();
    }),
    { time: 500 }
  );
  expect(sink.length).toBe(P);
  for (const nombre of ['viejo: 4× Object.keys por producto', 'nuevo: claves indexadas una vez']) {
    expect(result.get(nombre).throughput.mean).toBeGreaterThan(0);
  }
});

// ---------- REN-P5: pre-parseo con ordenarPorFecha vs new Date() ----------
// OJO: `fechaMs` por comparación NO es más rápida que `new Date()` por
// comparación (medido: ~1,4x más lenta por llamada: regex + normalización
// local). La ganancia de REN-P5 está en parsear UNA vez por registro
// (n parses) en vez de 2 por comparación (O(n log n) parses): por eso la
// comparativa es viejo-comparador vs `ordenarPorFecha` (pre-parseo).
test('REN-P5 sort por fecha: pre-parseo vs new Date() en el comparador', async ({ bench }) => {
  const viejo = () => ventas.slice().sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  const nuevo = () => _ordenarPorFecha(ventas, (v) => v.fecha);
  expect(nuevo().map((v) => v.id)).toEqual(viejo().map((v) => v.id));
  let sink;
  const result = await bench.compare(
    bench('viejo: new Date() por comparación', () => {
      sink = viejo();
    }),
    bench('nuevo: ordenarPorFecha (pre-parseo)', () => {
      sink = nuevo();
    }),
    { time: 500 }
  );
  expect(sink.length).toBe(ventas.length);
  for (const nombre of ['viejo: new Date() por comparación', 'nuevo: ordenarPorFecha (pre-parseo)']) {
    expect(result.get(nombre).throughput.mean).toBeGreaterThan(0);
  }
});
