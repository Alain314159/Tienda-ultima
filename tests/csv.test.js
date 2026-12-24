/**
 * Tests de importar/exportar productos por CSV (falta #7).
 * - generarCSVProductos: cabecera, escape, costo del lote más reciente,
 *   stock actual, archivados fuera.
 * - parsearCSVProductos: válido, comillas, separador `;`, campo entre
 *   comillas con salto de línea (PapaParse), filas con error (se
 *   reportan, no se importan), archivo inválido (nada).
 * - importarProductosCSV: crea productos SIN stock ni coste (sin lote),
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
    expect(lineas[0]).toBe('nombre,precio,costo,stock,codigo,nota,unidad,porPeso');
    // Aceite primero (orden alfabético), costo del lote MÁS reciente (70), stock 8+5=13
    expect(lineas[1]).toBe('Aceite,100,70,13,,,,no');
    // Yogur sin lotes: costo 0, stock 0; el archivado no sale
    expect(lineas[2]).toBe('Yogur,25,0,0,,,,no');
    expect(lineas).toHaveLength(3);
  });

  it('escapa nombres con coma o comillas', () => {
    const csv = generarCSVProductos([{ id: 'p1', nombre: 'Café "Cubita", molido', precio: 50 }], []);
    expect(csv).toContain('"Café ""Cubita"", molido",50,0,0,');
  });

  it('exporta el código de barras en su columna (R4 P4)', () => {
    const csv = generarCSVProductos(
      [{ id: 'p1', nombre: 'Aceite', precio: 100, codigo: '7501234567890', archivado: false }],
      []
    );
    expect(csv.trim().split('\r\n')[1]).toBe('Aceite,100,0,0,7501234567890,,,no');
  });
});

describe('parsearCSVProductos', () => {
  it('parsea un archivo válido con columnas en otro orden', () => {
    const r = parsearCSVProductos('stock;precio;nombre;costo\r\n5;100;Aceite;60\r\n0;25;Yogur;');
    expect(r.errores).toEqual([]);
    expect(r.filas).toEqual([
      {
        linea: 2,
        nombre: 'Aceite',
        precio: 100,
        costo: 60,
        stock: 5,
        codigo: '',
        nota: '',
        unidad: '',
        porPeso: false,
      },
      { linea: 3, nombre: 'Yogur', precio: 25, costo: 0, stock: 0, codigo: '', nota: '', unidad: '', porPeso: false },
    ]);
  });

  it('acepta cabecera sin costo ni stock (valen 0)', () => {
    const r = parsearCSVProductos('nombre,precio\nAceite,100\n');
    expect(r.filas).toEqual([
      { linea: 2, nombre: 'Aceite', precio: 100, costo: 0, stock: 0, codigo: '', nota: '', unidad: '', porPeso: false },
    ]);
  });

  it('un campo entre comillas con salto de línea no rompe la fila (PapaParse)', () => {
    const r = parsearCSVProductos('nombre,precio,costo,stock\n"Arroz\nintegral",100,60,5\nYogur,25,0,0\n');
    expect(r.errores).toEqual([]);
    expect(r.filas).toHaveLength(2);
    expect(r.filas[0]).toEqual({
      linea: 2,
      nombre: 'Arroz\nintegral',
      precio: 100,
      costo: 60,
      stock: 5,
      codigo: '',
      nota: '',
      unidad: '',
      porPeso: false,
    });
    expect(r.filas[1].nombre).toBe('Yogur');
    // R4 P5: la fila con salto ocupa las líneas físicas 2-3: la siguiente
    // es la 4, no la 3 (el salto dentro de las comillas también cuenta).
    expect(r.filas[1].linea).toBe(4);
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
  it('crea productos sin stock ni coste: costo/stock del archivo se ignoran', async () => {
    const r = await importarProductosCSV('nombre,precio,costo,stock\nAceite,100,60,5\nYogur,25,0,0\n');
    expect(r).toEqual({ creados: 2, errores: [] });

    const productos = await db.productos.toArray();
    expect(productos.map((p) => p.nombre).sort()).toEqual(['Aceite', 'Yogur']);
    expect(productos.find((p) => p.nombre === 'Aceite').precio).toBe(100);

    // Producto nace sin stock/coste: ningún lote, ninguna compra.
    expect(await db.lotes.toArray()).toEqual([]);
    expect(await db.compras.toArray()).toEqual([]);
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

  it('ida y vuelta con código: exportar→importar conserva el código (R4 P4)', async () => {
    const csv = generarCSVProductos(
      [{ id: 'p1', nombre: 'Aceite', precio: 100, codigo: '7501234567890', archivado: false }],
      []
    );
    const r = await importarProductosCSV(csv);
    expect(r).toEqual({ creados: 1, errores: [] });
    const productos = await db.productos.toArray();
    expect(productos).toHaveLength(1);
    expect(productos[0].codigo).toBe('7501234567890');
  });

  it('un archivo viejo sin columna codigo se importa igual, con código vacío (R4 P4)', async () => {
    const r = await importarProductosCSV('nombre,precio,costo,stock\nAceite,100,60,5\n');
    expect(r).toEqual({ creados: 1, errores: [] });
    expect((await db.productos.toArray())[0].codigo).toBe('');
  });

  it('un código de más de 50 caracteres se reporta y no se importa (R4 P4)', () => {
    const r = parsearCSVProductos('nombre,precio,codigo\nAceite,100,' + '1'.repeat(51) + '\n');
    expect(r.filas).toEqual([]);
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0].linea).toBe(2);
    expect(r.errores[0].mensaje).toMatch(/Código demasiado largo/);
  });
});

describe('parsearCSVProductos: líneas físicas con líneas vacías (R4 P5)', () => {
  it('las líneas vacías se saltan pero se cuentan: el error lleva su línea física', () => {
    const r = parsearCSVProductos('nombre,precio,costo,stock\nAceite,100,60,5\n\n,50,10,1\n\nYogur,25,10,2\n');
    expect(r.filas.map((f) => [f.nombre, f.linea])).toEqual([
      ['Aceite', 2],
      ['Yogur', 6],
    ]);
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0].linea).toBe(4);
    expect(r.errores[0].mensaje).toMatch(/Nombre vacío/);
  });

  it('cabecera sola con líneas vacías detrás sigue siendo «sin productos»', () => {
    expect(() => parsearCSVProductos('nombre,precio\n\n\n')).toThrow(/no trae productos/);
  });
});

describe('CSV robustez: anti-fórmula y errores de parseo', () => {
  it('exportar escapa nombres/códigos que Excel ejecutaría como fórmula', () => {
    const csv = generarCSVProductos(
      [
        { id: 'p1', nombre: '=SUM(A1:A9)', precio: 10, codigo: '@cmd', archivado: false },
        { id: 'p2', nombre: '+Aceite', precio: 10, codigo: '-123', archivado: false },
        { id: 'p3', nombre: 'Arroz', precio: 10, codigo: '7501', archivado: false },
      ],
      []
    );
    expect(csv).toContain("'=SUM(A1:A9)");
    expect(csv).toContain("'@cmd");
    expect(csv).toContain("'+Aceite");
    expect(csv).toContain("'-123");
    expect(csv).toContain('Arroz,10,0,0,7501,,,no');
    // Ninguna celda empieza por = sin el ' delante.
    expect(csv).not.toMatch(/(^|,)=/m);
  });

  it("reimportar lo exportado no renombra: el ' anti-fórmula se quita", () => {
    const csv = generarCSVProductos(
      [{ id: 'p1', nombre: '=SUM(A1:A9)', precio: 10, codigo: '@cmd', archivado: false }],
      []
    );
    const r = parsearCSVProductos(csv);
    expect(r.errores).toEqual([]);
    expect(r.filas[0].nombre).toBe('=SUM(A1:A9)');
    expect(r.filas[0].codigo).toBe('@cmd');
  });

  it('comilla sin cerrar: la fila se reporta con su línea y no se importa', () => {
    const r = parsearCSVProductos('nombre,precio\nAceite,100\n"Yogur,25\n');
    expect(r.filas.map((f) => f.nombre)).toEqual(['Aceite']);
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0].linea).toBe(3);
    expect(r.errores[0].mensaje).toMatch(/Comillas mal cerradas/);
  });
});
