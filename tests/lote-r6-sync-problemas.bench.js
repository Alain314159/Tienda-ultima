/**
 * Bench r6 (B6 — Sync problemas): coste de las piezas con trabajo medible
 * (W-P1 paginación de descartes, W-P7 validarEsquema, W-P3 validarFilaRemota
 * en bucle). Referencia para que un cambio futuro no las encarezca en
 * silencio.
 *
 * Se corre aparte: `npx vitest bench tests/lote-r6-sync-problemas.bench.js`
 * (los *.bench.js no entran en `npm test`).
 */
import { test, expect } from 'vitest';
import 'fake-indexeddb/auto';

import { db } from '../src/db';
import { listarDescartesPagina } from '../src/sync/descartes';
import { validarFilaRemota } from '../src/sync/motor';
import { validarEsquema } from '../src/stores/backup/validarEsquema';

test('r6: paginación de descartes, validarEsquema y validarFilaRemota', async ({ bench }) => {
  // Siembra DENTRO del test: el beforeEach global de tests/setup.js vacía
  // todas las tablas antes de cada test (incluido este).
  const descartes = [];
  for (let i = 0; i < 200; i++) {
    descartes.push({
      tabla: 'ventas',
      registroId: 'v' + i,
      ts: 1000 + i,
      origen: 'nube',
      motivo: 'reemplazado',
      datos: { id: 'v' + i, fecha: '2026-12-07', total: 10 + i, items: [] },
    });
  }
  await db.descartes.bulkAdd(descartes);

  const respaldo = { productos: [], ventas: [], lotes: [] };
  for (let i = 0; i < 500; i++) {
    respaldo.productos.push({ id: 'p' + i, nombre: 'Producto ' + i });
    respaldo.ventas.push({
      id: 'v' + i,
      fecha: '2026-12-07',
      total: 200,
      ganancia: 40,
      items: [{ nombre: 'Arroz', precio: 100, cantidad: 2, costo: 80 }],
    });
    respaldo.lotes.push({ id: 'l' + i, fecha: '2026-12-07', cantidadInicial: 10, cantidadVendida: 4, costo: 5 });
  }

  const filaValida = {
    tabla: 'gastos',
    id: 'g1',
    datos: { fecha: '2026-12-07', monto: 10 },
    borrado: false,
    ts: 1000,
    dispositivo: 'dev_zzz',
  };

  const result = await bench.compare(
    bench('W-P1 listarDescartesPagina (200 descartes, página de 20)', async () => {
      const p = await listarDescartesPagina();
      if (p.items.length !== 20) throw new Error('página incompleta');
    }),
    bench('W-P7 validarEsquema (500 productos + 500 ventas + 500 lotes)', async () => {
      const r = validarEsquema(respaldo);
      if (!r.ok) throw new Error('respaldo válido rechazado: ' + r.errores.join('; '));
    }),
    bench('W-P3 validarFilaRemota (1 fila válida)', async () => {
      if (validarFilaRemota(filaValida) !== null) throw new Error('fila válida rechazada');
    }),
    { time: 500 }
  );
  for (const nombre of [
    'W-P1 listarDescartesPagina (200 descartes, página de 20)',
    'W-P7 validarEsquema (500 productos + 500 ventas + 500 lotes)',
    'W-P3 validarFilaRemota (1 fila válida)',
  ]) {
    const r = result.get(nombre);
    expect(r).toBeTruthy();
    expect(r.throughput.mean).toBeGreaterThan(0);
  }
});
