/**
 * Bench r7 (B7 — Sync mejoras): coste de las tres piezas con trabajo
 * medible (W-M2 export desde Dexie, W-M3 latido, W-M4 restaurar con
 * descarte). Referencia para que un cambio futuro no las encarezca en
 * silencio.
 *
 * Se corre aparte: `npx vitest bench tests/lote-r7-sync-mejoras.bench.js`
 * (los *.bench.js no entran en `npm test`).
 */
import { test, expect } from 'vitest';
import 'fake-indexeddb/auto';

import { db } from '../src/db';
import { datosDeStores } from '../src/stores/exportar';
import { confirmarLatido } from '../src/sync/conectividad';
import { restaurarDescarte } from '../src/sync/descartes';

const clienteLatidoOk = { rpc: async () => ({ error: null }) };

test('r7: export, latido y restaurar con descarte', async ({ bench }) => {
  // Siembra DENTRO del test: el beforeEach global de tests/setup.js
  // vacía todas las tablas antes de cada test (incluido este), así que
  // sembrar en beforeAll se borraría antes de medir.
  const productos = [];
  const ventas = [];
  for (let i = 0; i < 500; i++) {
    productos.push({ id: 'p' + i, nombre: 'Producto ' + i, precio: 100 + i });
    ventas.push({
      id: 'v' + i,
      fecha: '2026-12-06T10:00:00.000Z',
      items: [{ productoId: 'p' + i, nombre: 'Producto ' + i, cantidad: 1, precio: 100 + i }],
      total: 100 + i,
    });
  }
  await db.productos.bulkPut(productos);
  await db.ventas.bulkPut(ventas);

  const result = await bench.compare(
    bench('W-M2 datosDeStores (500 productos + 500 ventas, desde Dexie)', async () => {
      const snap = await datosDeStores();
      if (snap.productos.length !== 500) throw new Error('export incompleto');
    }),
    bench('W-M3 confirmarLatido (rpc falso que responde)', async () => {
      if (!(await confirmarLatido(clienteLatidoOk))) throw new Error('latido falso');
    }),
    bench(
      'W-M4 restaurarDescarte (conserva la versión reemplazada)',
      { time: 500 },
      async () => {
        const id = await db.descartes.add({
          tabla: 'productos',
          registroId: 'p0',
          ts: 1000,
          origen: 'remoto',
          motivo: 'remoto-gana',
          datos: { nombre: 'Viejo' },
        });
        const { conservado } = await restaurarDescarte({
          id,
          tabla: 'productos',
          registroId: 'p0',
          ts: 1000,
          origen: 'remoto',
          motivo: 'remoto-gana',
          datos: { nombre: 'Viejo' },
        });
        if (!conservado) throw new Error('no conservó');
        // Dejar la BD como estaba para la siguiente iteración.
        await db.productos.put({ id: 'p0', nombre: 'Producto 0' });
        await db.descartes.clear();
      }
    ),
    { time: 500 }
  );
  for (const nombre of [
    'W-M2 datosDeStores (500 productos + 500 ventas, desde Dexie)',
    'W-M3 confirmarLatido (rpc falso que responde)',
    'W-M4 restaurarDescarte (conserva la versión reemplazada)',
  ]) {
    const r = result.get(nombre);
    expect(r).toBeTruthy();
    expect(r.throughput.mean).toBeGreaterThan(0);
  }
});
