/**
 * Pruebas de RENDIMIENTO del CSV (falta #7) — regla de Alain: cada lote
 * lleva tests + pruebas de rendimiento, no solo unitarios.
 *
 * - Parsear 500 filas: rápido (PapaParse).
 * - Importar 500 productos (con lotes): acotado (una transacción Dexie).
 * - Generar el CSV de 500 productos: rápido.
 *
 * Los umbrales son generosos (la VM compartida es lenta y varía); lo
 * que se vigila es el orden de magnitud, no el milisegundo. Cada test
 * registra el tiempo real para verlo en la salida.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { generarCSVProductos, parsearCSVProductos, importarProductosCSV } from '../src/services/csv';

const N = 500;

function csvGrande(n) {
  const lineas = ['nombre,precio,costo,stock'];
  for (let i = 0; i < n; i++) {
    lineas.push(`Producto ${i},${100 + i},${50 + i},${i % 20}`);
  }
  return lineas.join('\r\n') + '\r\n';
}

function productosGrandes(n) {
  const productos = [];
  const lotes = [];
  for (let i = 0; i < n; i++) {
    productos.push({ id: `p${i}`, nombre: `Producto ${i}`, precio: 100 + i, archivado: false });
    lotes.push({
      id: `l${i}`,
      productoId: `p${i}`,
      cantidadInicial: 10,
      cantidadVendida: 2,
      costo: 50 + i,
      fecha: '2026-12-01T10:00:00Z',
    });
  }
  return { productos, lotes };
}

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.cambios.clear()]);
});

describe('rendimiento CSV', () => {
  it(`parsea ${N} filas en menos de 2 s`, () => {
    const texto = csvGrande(N);
    const t0 = performance.now();
    const r = parsearCSVProductos(texto);
    const ms = performance.now() - t0;
    console.log(`  parsear ${N} filas: ${ms.toFixed(0)} ms`);
    expect(r.filas).toHaveLength(N);
    expect(r.errores).toEqual([]);
    expect(ms).toBeLessThan(2000);
  });

  it(`importa ${N} productos en menos de 15 s`, async () => {
    const texto = csvGrande(N);
    const t0 = performance.now();
    const r = await importarProductosCSV(texto);
    const ms = performance.now() - t0;
    console.log(`  importar ${N} productos: ${ms.toFixed(0)} ms`);
    expect(r.creados).toBe(N);
    expect(r.errores).toEqual([]);
    expect(ms).toBeLessThan(15000);
  });

  it(`genera el CSV de ${N} productos en menos de 1 s`, () => {
    const { productos, lotes } = productosGrandes(N);
    const t0 = performance.now();
    const csv = generarCSVProductos(productos, lotes);
    const ms = performance.now() - t0;
    console.log(`  generar CSV de ${N} productos: ${ms.toFixed(0)} ms`);
    expect(csv.split('\r\n')).toHaveLength(N + 2); // cabecera + N filas + '' final
    expect(ms).toBeLessThan(1000);
  });
});
