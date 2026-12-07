/**
 * Tests de importar/exportar productos por CSV (falta #7).
 * - generarCSVProductos: cabecera, escape, costo del lote más reciente,
 *   stock actual, archivados fuera.
 * - parsearCSVProductos: válido, comillas, separador `;`, campo entre
 *   comillas con salto de línea (PapaParse), filas con error (se
 *   reportan, no se importan), archivo inválido (nada).
 * - importarProductosCSV: crea productos y lotes de existencia inicial,
 *   duplicados (catálogo y dentro del archivo) se reportan, las filas
 *   válidas no se bloquean por las inválidas.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import {
  generarCSVProductos,
  parsearCSVProductos,
  importarProductosCSV,
  ERROR_CSV_SIN_CABECERA,
} from '../src/services/csv';

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.cambios.clear()]);
});

describe('generarCSVProductos', () => {
  it('genera cabecera y una fila por producto activo, ordenado por nombre', () => {
    const csv = generarCSVProductos(
      [
        { id: 'p2', nombre: 'Yogur', precio: 25, archivado: false },
        { id: 'p1', nombre: 'Aceite', precio: 100, archivado: false },
        { id: 'p3', nombre: 'Viejo', precio: 1, archivado: true },
      ],
      [
        {
          id: 'l1',
          productoId: 'p1',
          cantidadInicial: 10,
          cantidadVendida: 2,
          costo: 60,
          fecha: '2026-11-01T10:00:00Z',
        },
        {
          id: 'l2',
          productoId: 'p1',
          cantidadInicial: 5,
          cantidadVendida: 0,
          costo: 70,
          fecha: '2026-12-01T10:00:00Z',
        },
      ]
    );
    const lineas = csv.trim().split('\r\n');
    expect(lineas[0]).toBe('nombre,precio,costo,stock');
    // Aceite primero (orden alfabético), costo del lote MÁS reciente (70), stock 8+5=13
    expect(lineas[1]).toBe('Aceite,100,70,13');
    // Yogur sin lotes: costo 0, stock 0; el archivado no sale
    expect(lineas[2]).toBe('Yogur,25,0,0');
    expect(lineas).toHaveLength(3);
  });

  it('escapa nombres con coma o comillas', () => {
    const csv = generarCSVProductos([{ id: 'p1', nombre: 'Café "Cubita", molido', precio: 50 }], []);
    expect(csv).toContain('"Café ""Cubita"", molido",50,0,0');
  });
});

describe('parsearCSVProductos', () => {
  it('parsea un archivo válido con columnas en otro orden', () => {
    const r = parsearCSVProductos('stock;precio;nombre;costo\r\n5;100;Aceite;60\r\n0;25;Yogur;');
    expect(r.errores).toEqual([]);
    expect(r.filas).toEqual([
      { linea: 2, nombre: 'Aceite', precio: 100, costo: 60, stock: 5 },
      { linea: 3, nombre: 'Yogur', precio: 25, costo: 0, stock: 0 },
    ]);
  });

  it('acepta cabecera sin costo ni stock (valen 0)', () => {
    const r = parsearCSVProductos('nombre,precio\nAceite,100\n');
    expect(r.filas).toEqual([{ linea: 2, nombre: 'Aceite', precio: 100, costo: 0, stock: 0 }]);
  });

  it('un campo entre comillas con salto de línea no rompe la fila (PapaParse)', () => {
    const r = parsearCSVProductos('nombre,precio,costo,stock\n"Arroz\nintegral",100,60,5\nYogur,25,0,0\n');
    expect(r.errores).toEqual([]);
    expect(r.filas).toHaveLength(2);
    expect(r.filas[0]).toEqual({ linea: 2, nombre: 'Arroz\nintegral', precio: 100, costo: 60, stock: 5 });
    expect(r.filas[1].nombre).toBe('Yogur');
  });

  it('las filas con error se reportan con su línea y no se importan', () => {
    const r = parsearCSVProductos(
      'nombre,precio,costo,stock\nAceite,100,60,5\n,50,10,1\nYogur,-5,0,0\nCafé,abc,0,0\nArroz,80,0,-2\n'
    );
    expect(r.filas).toHaveLength(1);
    expect(r.filas[0].nombre).toBe('Aceite');
    expect(r.errores.map((e) => e.linea)).toEqual([3, 4, 5, 6]);
    expect(r.errores[1].mensaje).toMatch(/Precio inválido/);
    expect(r.errores[3].mensaje).toMatch(/Stock inválido/);
  });

  it('sin cabecera válida lanza y no se importa nada', () => {
    expect(() => parsearCSVProductos('producto,valor\nAceite,100\n')).toThrow(ERROR_CSV_SIN_CABECERA);
    expect(() => parsearCSVProductos('')).toThrow();
    expect(() => parsearCSVProductos('nombre,precio\n')).toThrow(/no trae productos/);
  });
});

describe('importarProductosCSV', () => {
  it('crea productos y lotes de existencia inicial con su costo', async () => {
    const r = await importarProductosCSV('nombre,precio,costo,stock\nAceite,100,60,5\nYogur,25,0,0\n');
    expect(r).toEqual({ creados: 2, errores: [] });

    const productos = await db.productos.toArray();
    expect(productos.map((p) => p.nombre).sort()).toEqual(['Aceite', 'Yogur']);
    expect(productos.find((p) => p.nombre === 'Aceite').precio).toBe(100);

    const lotes = await db.lotes.toArray();
    expect(lotes).toHaveLength(1);
    expect(lotes[0].productoNombre).toBe('Aceite');
    expect(lotes[0].cantidadInicial).toBe(5);
    expect(lotes[0].cantidadVendida).toBe(0);
    expect(lotes[0].costo).toBe(60);
    // Sin compra asociada: la importación no toca la contabilidad
    expect(lotes[0].compraId).toBeUndefined();
    const compras = await db.compras.toArray();
    expect(compras).toHaveLength(0);
  });

  it('las filas válidas se importan aunque otras fallen; los duplicados se reportan', async () => {
    await db.productos.put({ id: 'p0', nombre: 'Aceite', precio: 90, archivado: false });
    const r = await importarProductosCSV(
      'nombre,precio,costo,stock\nAceite,100,60,5\nACEITE,100,60,5\nCafé,50,20,3\n,10,0,0\n'
    );
    expect(r.creados).toBe(1);
    expect(r.errores.map((e) => e.linea)).toEqual([2, 3, 5]);
    expect(r.errores[0].mensaje).toMatch(/Ya existe/);
    const productos = await db.productos.toArray();
    expect(productos.map((p) => p.nombre).sort()).toEqual(['Aceite', 'Café']);
  });

  it('el archivo inválido no importa nada', async () => {
    await expect(importarProductosCSV('producto,valor\nAceite,100\n')).rejects.toThrow(ERROR_CSV_SIN_CABECERA);
    expect(await db.productos.toArray()).toEqual([]);
    expect(await db.lotes.toArray()).toEqual([]);
  });
});
