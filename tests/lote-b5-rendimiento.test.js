/**
 * Lote B5 — Pruebas de rendimiento (W-E2/W-E3).
 *
 * `aplicarRemotas` corre en cada vuelta de sync (nube y WiFi), así que su
 * coste con lotes grandes de filas remotas importa: la verificación W-E2
 * lee todas las ventas guardadas para sumar el consumo por lote. Estas
 * pruebas miden la duración real y la acotan con umbrales generosos para
 * la VM compartida (varios agentes corren suites a la vez): si el tiempo
 * se dispara, es una regresión, no un micro-opt.
 *
 * La duración medida se registra en la salida (`[rendimiento-b5] ...`).
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, validarFilaRemota } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const A = new TiendaProDB('PerfB5A');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_perf' }) };

beforeEach(async () => {
  for (const t of TABLAS_SINCRONIZABLES) await A.table(t).clear();
  await A.cambios.clear();
  await A.descartes.clear();
}, 60000);

afterAll(async () => {
  await A.delete();
});

// Umbrales generosos para la VM compartida (ver cabecera): lo que se
// protege es el orden de magnitud, no el milisegundo. Medido en esta VM
// con 6 suites en paralelo (load ~40): aplicar 500 filas tarda ~11 s,
// casi todo en las escrituras Dexie por fila (la verificación W-E2 es
// un solo escaneo: 300 ventas se verifican en <1 s, ver el tercer test;
// validar 1000 filas, 104 ms). En una máquina sin carga, lo mismo tarda
// del orden de 1 s. El beforeEach (limpiar tablas) lleva timeout 60 s:
// bajo load ~25 el hook por defecto (15 s) llegó a agotarse sin que el
// código medido fuera lento.
const UMBRAL_APLICAR_MS = 60000;
const UMBRAL_VALIDAR_MS = 5000;
const UMBRAL_VERIFICAR_MS = 5000;

const ventaQueUsaLote = (id, loteId, cant) => ({
  id,
  fecha: '2026-11-24',
  items: [
    {
      productoId: 'p0',
      nombre: 'A',
      cantidad: cant,
      precio: 10,
      costo: 5,
      ganancia: 5 * cant,
      lotesUsados: [{ loteId, cantidad: cant, costo: 5 }],
    },
  ],
  total: 10 * cant,
  ganancia: 5 * cant,
});

describe('rendimiento B5: aplicarRemotas con lote grande', () => {
  it('500 filas remotas (300 productos + 100 lotes + 100 ventas) en menos de 60 s', async () => {
    const filas = [];
    for (let i = 0; i < 300; i++) {
      filas.push({
        tabla: 'productos',
        id: 'p' + i,
        datos: { nombre: 'P' + i, precio: 10 },
        borrado: false,
        ts: 1000 + i,
        dispositivo: 'dev_remoto',
      });
    }
    for (let i = 0; i < 100; i++) {
      filas.push({
        tabla: 'lotes',
        id: 'l' + i,
        datos: { productoId: 'p0', cantidadInicial: 100, cantidadVendida: 0, costo: 5, fecha: '2026-11-20' },
        borrado: false,
        ts: 2000 + i,
        dispositivo: 'dev_remoto',
      });
    }
    // Las 100 ventas consumen 1 unidad cada una del lote l0, cuyo
    // contador queda en 0: la reconciliación de dos teléfonos sube el
    // contador hasta cubrir el consumo y avisa (una vez).
    for (let i = 0; i < 100; i++) {
      filas.push({
        tabla: 'ventas',
        id: 'v' + i,
        datos: ventaQueUsaLote('v' + i, 'l0', 1),
        borrado: false,
        ts: 3000 + i,
        dispositivo: 'dev_remoto',
      });
    }
    const inicio = performance.now();
    const res = await aplicarRemotas(ctxA, filas, 'prueba');
    const dur = performance.now() - inicio;
    console.log(
      `[rendimiento-b5] aplicarRemotas 500 filas: ${Math.round(dur)} ms (aplicados=${res.aplicados}, avisos=${res.avisos.length})`
    );
    expect(res.aplicados).toBe(500);
    expect(res.avisos).toHaveLength(1);
    expect(res.avisos[0]).toMatch(/vendidos de l0 quedaron en 100 \(decía 0\)/);
    expect(dur).toBeLessThan(UMBRAL_APLICAR_MS);
  });

  it('validarFilaRemota sobre 1000 filas en menos de 5 s', () => {
    const filas = [];
    for (let i = 0; i < 1000; i++) {
      filas.push({
        tabla: 'ventas',
        id: 'v' + i,
        datos: ventaQueUsaLote('v' + i, 'l0', 1),
        borrado: false,
        ts: 1,
        dispositivo: 'd',
      });
    }
    const inicio = performance.now();
    let invalidas = 0;
    for (const f of filas) if (validarFilaRemota(f)) invalidas++;
    const dur = performance.now() - inicio;
    console.log(`[rendimiento-b5] validarFilaRemota 1000 filas: ${Math.round(dur)} ms`);
    expect(invalidas).toBe(0);
    expect(dur).toBeLessThan(UMBRAL_VALIDAR_MS);
  });

  it('la verificación W-E2 con 300 ventas guardadas no se dispara en tiempo', async () => {
    // 300 ventas locales de 1 unidad del lote l0, con el contador en 301:
    // el consumo total (300 + 1 de la venta remota) queda cubierto.
    await A.lotes.put({
      id: 'l0',
      productoId: 'p0',
      cantidadInicial: 1000,
      cantidadVendida: 301,
      costo: 5,
      fecha: '2026-11-20',
    });
    const ventas = [];
    for (let i = 0; i < 300; i++) ventas.push(ventaQueUsaLote('vx' + i, 'l0', 1));
    await A.ventas.bulkPut(ventas);
    const inicio = performance.now();
    const res = await aplicarRemotas(
      ctxA,
      [
        {
          tabla: 'ventas',
          id: 'vNueva',
          datos: ventaQueUsaLote('vNueva', 'l0', 1),
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_remoto',
        },
      ],
      'prueba'
    );
    const dur = performance.now() - inicio;
    console.log(
      `[rendimiento-b5] aplicarRemotas con 300 ventas guardadas: ${Math.round(dur)} ms (avisos=${res.avisos.length})`
    );
    expect(res.aplicados).toBe(1);
    expect(res.avisos).toHaveLength(0);
    expect(dur).toBeLessThan(UMBRAL_VERIFICAR_MS);
  });
});
