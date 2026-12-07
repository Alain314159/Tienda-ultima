/**
 * Bench r4 (B4 — H-M4): coste de `fechaValida` en el bucle de `agrupar`.
 *
 * `agrupar` ahora valida cada fecha con `fechaValida` (date-fns
 * `parseISO` + `isValid`) antes del `fechaMs` que ya hacía: un parse
 * extra por registro en los historiales (ventas/compras/historial único
 * de caja). Se corre aparte: `npx vitest bench tests/robustez-b4.bench.js`
 * (los *.bench.js no entran en `npm test`).
 *
 * Referencia en esta VM (1,5 CPU compartidas): agrupar 2000 ventas
 * debe quedar en pocos ms; si superara ~50 ms habría que pre-validar
 * en la carga del store en vez de en cada render.
 */
import { test, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useHistorial } from '../src/composables/useHistorial';
import { useConfigStore } from '../src/stores/useConfigStore';
import { fechaValida } from '../src/utils/fecha';

const items = Array.from({ length: 2000 }, (_, i) => ({
  id: 'v' + i,
  fecha: i % 97 === 0 ? '2026-02-30' : '2026-10-' + String((i % 28) + 1).padStart(2, '0') + 'T12:00:00.000Z',
}));

beforeEach(async () => {
  setActivePinia(createPinia());
  await db.config.clear();
  useConfigStore().cfg.periodoInicio = '2026-10-01T00:00:00.000Z';
});

test('coste de agrupar 2000 ventas con fechaValida (r4)', async ({ bench }) => {
  const result = await bench.compare(
    bench('agrupar 2000 ventas (con ~20 fechas inválidas)', () => {
      const hist = useHistorial(() => items);
      const g = hist.agruparActual();
      if (g.actual.length + g.cerrados.reduce((s, c) => s + c.items.length, 0) !== 2000) {
        throw new Error('agrupar perdió registros');
      }
    }),
    bench('fechaValida sola: 2000 fechas', () => {
      let n = 0;
      for (const it of items) if (fechaValida(it.fecha)) n++;
      if (n === 0) throw new Error('sin válidas');
    })
  );
  // `bench.compare` ya imprime la tabla (hz y ms/op) en la salida.
  void result;
});
