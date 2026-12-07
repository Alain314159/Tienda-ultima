/**
 * Bench REN-M2 (lote r10): curva de coste de `JSON.stringify` del
 * respaldo según el tamaño. No es una comparativa entre
 * implementaciones (el nativo es imbatible en V8 para payloads
 * grandes; ver informe del lote), sino la evidencia medida de por
 * qué el tick se difiere a idle cuando el JSON supera el umbral.
 *
 * Se corre aparte: `npx vitest bench tests/backup-auto-rendimiento.bench.js`
 * (los *.bench.js no entran en `npm test`).
 */
import { test, expect } from 'vitest';

function respaldoDe(bytes) {
  const ventas = [];
  for (let i = 0; i < 200; i++) {
    ventas.push({
      id: 'v' + i,
      fecha: '2026-12-06T10:00:00.000Z',
      items: [
        { productoId: 'p1', nombre: 'Arroz 1kg', cantidad: 2, precio: 350 },
        { productoId: 'p2', nombre: 'Aceite 900ml', cantidad: 1, precio: 1200 },
      ],
      total: 1900,
      metodo: 'efectivo',
    });
  }
  const base = { productos: [], ventas, compras: [], fiados: [], relleno: '' };
  base.relleno = 'x'.repeat(Math.max(0, bytes - JSON.stringify(base).length));
  return base;
}

const KiB = 1024;
const MiB = 1024 * 1024;
const p100k = respaldoDe(100 * KiB);
const p1m = respaldoDe(1 * MiB);
const p5m = respaldoDe(5 * MiB);

test('curva de coste JSON.stringify del respaldo', async ({ bench }) => {
  // `sink` evita que el motor elimine el stringify por no tener efectos.
  let sink = '';
  const result = await bench.compare(
    bench('stringify 100 KiB', () => {
      sink = JSON.stringify(p100k);
    }),
    bench('stringify 1 MiB', () => {
      sink = JSON.stringify(p1m);
    }),
    bench('stringify 5 MiB', () => {
      sink = JSON.stringify(p5m);
    }),
    { time: 500 }
  );
  expect(sink.length).toBeGreaterThan(0);
  for (const nombre of ['stringify 100 KiB', 'stringify 1 MiB', 'stringify 5 MiB']) {
    const r = result.get(nombre);
    expect(r).toBeTruthy();
    expect(r.throughput.mean).toBeGreaterThan(0);
  }
});
