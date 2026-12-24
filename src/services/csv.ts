/**
 * Importar/exportar productos por CSV (falta #7 del análisis de mercado).
 *
 * - Exportar: el catálogo a CSV (nombre, precio, costo, stock, codigo,
 *   nota, unidad, porPeso) para revisarlo fuera de la app. El costo es
 *   el del lote más reciente del producto (0 si no tiene lotes); el
 *   stock, la existencia actual. Nota, unidad y porPeso viajan para
 *   que exportar y reimportar no pierda la nota ni convierta un
 *   producto por peso en uno por unidades.
 * - Importar: crea productos desde un CSV con esas mismas columnas,
 *   siempre con vista previa: nada se crea hasta que el dueño confirma
 *   viendo qué entra y qué filas tienen error. Cada fila válida se
 *   importa; cada fila con error se reporta y NO se importa (todo o
 *   nada por fila). Si el archivo es inválido (sin cabecera válida o
 *   sin productos), no se importa nada. `codigo`, `nota`, `unidad` y
 *   `porPeso` son opcionales: los archivos viejos sin esas columnas
 *   se importan igual.
 *
 * El producto importado nace SIN stock y SIN coste, como todo producto
 * nuevo: las columnas `costo` y `stock` del archivo se leen solo para
 * avisar en la vista previa de que se ignoran. La existencia y el coste
 * entran después por una compra real, que es la que mueve caja y libro.
 *
 * El CSV lo lee y lo escribe PapaParse (librería estándar): respeta
 * RFC 4180, incluidos los campos entre comillas con saltos de línea
 * dentro (un nombre con salto no rompe la fila).
 */
import Papa from 'papaparse';
import { n, m } from '../utils/numero';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { normalizarNombreProducto } from '../utils/nombre';
import type { Lote, Producto } from '../types';
import { conPrecioNuevo } from './precios';

/** Columnas del CSV, en orden. `costo`, `stock` y `codigo` son opcionales (0 / vacío si faltan). */
export const CSV_COLUMNAS = ['nombre', 'precio', 'costo', 'stock', 'codigo', 'nota', 'unidad', 'porPeso'] as const;

/** Fila válida del CSV, lista para importar. */
export interface FilaCSV {
  /** Nº de línea física del archivo (1 = cabecera). */
  linea: number;
  nombre: string;
  precio: number;
  costo: number;
  stock: number;
  /** Código de barras (opcional, vacío si el archivo no trae la columna). */
  codigo: string;
  /** Nota interna (opcional, vacía si el archivo no trae la columna). */
  nota: string;
  /** Unidad de venta/stock (opcional, p. ej. lb/kg). */
  unidad: string;
  /** Se vende por peso/fracción (opcional, false si no trae la columna). */
  porPeso: boolean;
}

/** Fila con error: se reporta y no se importa. */
export interface ErrorCSV {
  linea: number;
  mensaje: string;
}

export interface ResultadoParseoCSV {
  filas: FilaCSV[];
  errores: ErrorCSV[];
}

export interface ResultadoImportacionCSV {
  creados: number;
  errores: ErrorCSV[];
}

/** Vista previa: lo que entraría y lo que no, sin tocar la base. */
export interface VistaPreviaCSV {
  /** Filas que se crearían al confirmar (sin duplicados). */
  filas: FilaCSV[];
  errores: ErrorCSV[];
  /** Filas válidas cuyo costo/stock del archivo se ignorará (nace sin stock). */
  conCostoOStockIgnorado: number;
}

/** Error de archivo inválido: no se importa nada. */
export const ERROR_CSV_ARCHIVO_VACIO = 'El archivo CSV está vacío';
export const ERROR_CSV_SIN_CABECERA = 'La cabecera del CSV debe traer al menos las columnas «nombre» y «precio»';
export const ERROR_CSV_SIN_PRODUCTOS = 'El archivo no trae productos para importar';

// ===== ESCRITURA =====

/**
 * Genera el CSV del catálogo (nombre, precio, costo, stock, codigo,
 * nota, unidad, porPeso), ordenado por nombre. `costo` es el costo
 * del lote más reciente del producto.
 */
export function generarCSVProductos(productos: Producto[], lotes: Lote[]): string {
  const ultimoCosto: Record<string, { costo: number; fecha: number }> = {};
  for (const l of lotes) {
    const t = new Date(l.fecha).getTime() || 0;
    const actual = ultimoCosto[l.productoId];
    if (!actual || t >= actual.fecha) ultimoCosto[l.productoId] = { costo: n(l.costo), fecha: t };
  }
  const stockPorProducto: Record<string, number> = {};
  for (const l of lotes) {
    stockPorProducto[l.productoId] =
      (stockPorProducto[l.productoId] || 0) + (n(l.cantidadInicial) - n(l.cantidadVendida));
  }

  const ordenados = productos
    .filter((p) => !p.archivado)
    .slice()
    .sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
  const filas: string[][] = [CSV_COLUMNAS.slice() as unknown as string[]];
  for (const p of ordenados) {
    filas.push([
      p.nombre || '',
      String(m(n(p.precio))),
      String(m(ultimoCosto[p.id] ? ultimoCosto[p.id].costo : 0)),
      String(m(stockPorProducto[p.id] || 0)),
      p.codigo || '',
      p.nota || '',
      p.unidad || '',
      p.porPeso ? 'sí' : 'no',
    ]);
  }
  // escapeFormulae (robustez 2026-12-23): un nombre/código que empieza
  // por = + - @ (o tabulador) se antepone con ' para que Excel no lo
  // ejecute como fórmula al abrir el CSV (inyección de fórmulas). Al
  // reimportar, parsearCSVProductos quita ese ' (ver desescaparFormula).
  return Papa.unparse(filas, { newline: '\r\n', escapeFormulae: true }) + '\r\n';
}

/**
 * Quita el ' que `escapeFormulae` antepone a un campo que empieza por
 * = + - @ o tabulador, para que exportar y reimportar no renombre el
 * producto («=SUM(A1)» vuelve como «=SUM(A1)», no como «'=SUM(A1)»).
 */
function desescaparFormula(texto: string): string {
  return /^'[=+\-@\t\r]/.test(texto) ? texto.slice(1) : texto;
}

// ===== LECTURA =====

/**
 * Parsea un CSV de productos. No toca la base de datos: solo valida.
 * Lanza Error si el archivo es inválido (vacío, sin cabecera válida o
 * sin filas de datos); las filas con error van en `errores` y no se
 * importan, las válidas van en `filas`.
 *
 * La cabecera debe traer «nombre» y «precio» (sin importar el orden ni
 * las mayúsculas); «costo», «stock» y «codigo» son opcionales y valen 0
 * (vacío el código) si faltan. El separador se detecta en la cabecera:
 * `;` si la trae, `,` si no.
 *
 * Los números de línea de filas y errores son LÍNEAS FÍSICAS del archivo
 * (1 = cabecera): las líneas vacías se saltan pero se cuentan (R4 P5).
 */
export function parsearCSVProductos(texto: string): ResultadoParseoCSV {
  const sinBom = (texto || '').replace(/^\uFEFF/, '');
  if (sinBom.trim() === '') throw new Error(ERROR_CSV_ARCHIVO_VACIO);

  // El separador se detecta en la cabecera: `;` si la trae, `,` si no.
  const primeraLinea = sinBom.split(/\r\n|\n|\r/).find((l) => l.trim() !== '') || '';
  const separador = primeraLinea.includes(';') ? ';' : ',';

  // R4 P5: Papa.parse con skipEmptyLines:true BORRA las líneas vacías
  // y el índice de fila deja de ser el número de línea físico (una
  // fila con error tras dos líneas vacías se reportaba 2 líneas antes).
  // Se parsea sin saltarlas y se cuentan las líneas físicas que ocupa
  // cada fila: 1 + los saltos dentro de campos entre comillas (un nombre
  // con salto ocupa varias líneas). Las vacías se saltan pero se cuentan.
  // Las vacías iniciales se quitan antes para que la cabecera siga en
  // la línea 1, como antes.
  const sinBlancosIniciales = sinBom.replace(/^(?:\r\n|\n|\r)+/, '');
  const parsed = Papa.parse<string[]>(sinBlancosIniciales, {
    delimiter: separador,
    skipEmptyLines: false,
  });
  const lineas = parsed.data || [];
  if (lineas.length === 0) throw new Error(ERROR_CSV_ARCHIVO_VACIO);

  // Errores de parseo de PapaParse (robustez 2026-12-23): antes nunca
  // se leían y una comilla sin cerrar se reportaba como «faltan
  // columnas» o colaba media fila. Una fila con error de parseo no se
  // importa y se reporta con su línea física; si el error cae en la
  // cabecera, el archivo entero es inválido.
  const filasConErrorParseo = new Set<number>();
  for (const e of parsed.errors || []) {
    if (typeof e.row === 'number') filasConErrorParseo.add(e.row);
  }
  if (filasConErrorParseo.has(0)) throw new Error(ERROR_CSV_SIN_CABECERA);

  const columnas = (lineas[0] || []).map((c) =>
    (c || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '')
  );
  const idxNombre = columnas.indexOf('nombre');
  const idxPrecio = columnas.indexOf('precio');
  if (idxNombre === -1 || idxPrecio === -1) throw new Error(ERROR_CSV_SIN_CABECERA);
  const idxCosto = columnas.indexOf('costo');
  const idxStock = columnas.indexOf('stock');
  const idxCodigo = columnas.indexOf('codigo');
  const idxNota = columnas.indexOf('nota');
  const idxUnidad = columnas.indexOf('unidad');
  const idxPorPeso = columnas.indexOf('porpeso');
  if (lineas.length === 1) throw new Error(ERROR_CSV_SIN_PRODUCTOS);

  const filas: FilaCSV[] = [];
  const errores: ErrorCSV[] = [];
  // La cabecera es la línea 1; la primera fila de datos, la 2 (más las
  // vacías iniciales que se quitaron arriba: la línea física se cuenta
  // desde el archivo original, no desde el texto recortado).
  const prefijoBlanco = sinBom.match(/^(?:\r\n|\n|\r)+/)?.[0] ?? '';
  const blancosIniciales = prefijoBlanco === '' ? 0 : prefijoBlanco.split(/\r\n|\n|\r/).length - 1;
  let lineaFisica = 2 + blancosIniciales;
  for (let i = 1; i < lineas.length; i++) {
    const campos = lineas[i] || [];
    const ocupadas = 1 + campos.reduce((acc, c) => acc + (String(c ?? '').split('\n').length - 1), 0);
    const lineaNum = lineaFisica;
    lineaFisica += ocupadas;
    // Línea vacía (una sola columna vacía: el salto final del archivo
    // también llega así): se salta, pero ya contó como línea física.
    if (campos.length <= 1 && (campos[0] ?? '').trim() === '') continue;
    if (filasConErrorParseo.has(i)) {
      errores.push({ linea: lineaNum, mensaje: 'Comillas mal cerradas en esta fila' });
      continue;
    }
    if (campos.length < columnas.length) {
      errores.push({ linea: lineaNum, mensaje: 'Faltan columnas (se esperaban ' + columnas.length + ')' });
      continue;
    }
    const nombre = desescaparFormula((campos[idxNombre] || '').trim());
    const precioTxt = (campos[idxPrecio] || '').trim();
    const costoTxt = idxCosto === -1 ? '' : (campos[idxCosto] || '').trim();
    const stockTxt = idxStock === -1 ? '' : (campos[idxStock] || '').trim();
    const codigoTxt = idxCodigo === -1 ? '' : desescaparFormula((campos[idxCodigo] || '').trim());
    const notaTxt = idxNota === -1 ? '' : desescaparFormula((campos[idxNota] || '').trim());
    const unidadTxt = idxUnidad === -1 ? '' : desescaparFormula((campos[idxUnidad] || '').trim());
    const porPesoTxt = idxPorPeso === -1 ? '' : (campos[idxPorPeso] || '').trim().toLowerCase();

    if (!nombre) {
      errores.push({ linea: lineaNum, mensaje: 'Nombre vacío' });
      continue;
    }
    if (nombre.length > 120) {
      errores.push({ linea: lineaNum, mensaje: 'Nombre demasiado largo (máx. 120 caracteres)' });
      continue;
    }
    const precio = Number(precioTxt);
    if (precioTxt === '' || !isFinite(precio) || precio <= 0) {
      errores.push({ linea: lineaNum, mensaje: 'Precio inválido (debe ser un número mayor que 0)' });
      continue;
    }
    const costo = costoTxt === '' ? 0 : Number(costoTxt);
    if (!isFinite(costo) || costo < 0) {
      errores.push({ linea: lineaNum, mensaje: 'Costo inválido (debe ser un número mayor o igual que 0)' });
      continue;
    }
    const stock = stockTxt === '' ? 0 : Number(stockTxt);
    if (!isFinite(stock) || stock < 0) {
      errores.push({ linea: lineaNum, mensaje: 'Stock inválido (debe ser un número mayor o igual que 0)' });
      continue;
    }
    // El código de barras es opcional; el tope es el del esquema del
    // producto (50 caracteres, src/schemas/index.ts).
    if (codigoTxt.length > 50) {
      errores.push({ linea: lineaNum, mensaje: 'Código demasiado largo (máx. 50 caracteres)' });
      continue;
    }
    if (notaTxt.length > 500) {
      errores.push({ linea: lineaNum, mensaje: 'Nota demasiado larga (máx. 500 caracteres)' });
      continue;
    }
    if (unidadTxt.length > 20) {
      errores.push({ linea: lineaNum, mensaje: 'Unidad demasiado larga (máx. 20 caracteres)' });
      continue;
    }
    const porPeso =
      porPesoTxt === '' || ['no', 'false', '0'].includes(porPesoTxt)
        ? false
        : ['sí', 'si', 'true', '1', 'yes'].includes(porPesoTxt)
          ? true
          : null;
    if (porPeso === null) {
      errores.push({ linea: lineaNum, mensaje: 'porPeso inválido (escribe sí o no)' });
      continue;
    }
    filas.push({
      linea: lineaNum,
      nombre,
      precio: m(precio),
      costo: m(costo),
      stock: m(stock),
      codigo: codigoTxt,
      nota: notaTxt,
      unidad: unidadTxt,
      porPeso,
    });
  }
  // Cabecera sola (con o sin líneas vacías detrás): antes lo cazaba el
  // `lineas.length === 1` porque Papa borraba las vacías; sin saltarlas
  // hay que comprobarlo aquí o un archivo sin productos colaba vacío.
  if (filas.length === 0 && errores.length === 0) throw new Error(ERROR_CSV_SIN_PRODUCTOS);
  return { filas, errores };
}

// ===== IMPORTACIÓN =====

/**
 * Vista previa de la importación: parsea, marca duplicados (contra el
 * catálogo y dentro del archivo) y NO escribe nada. La vista la muestra
 * y solo al confirmar se llama a importarProductosCSV con el mismo texto.
 */
export async function vistaPreviaImportacionCSV(texto: string): Promise<VistaPreviaCSV> {
  const { filas, errores } = parsearCSVProductos(texto);
  const erroresFinal = errores.slice();
  const existentes = new Set(
    (await db.productos.toArray()).filter((p) => !p.archivado).map((p) => (p.nombre || '').toLowerCase())
  );
  const vistos = new Set<string>();
  const validas: FilaCSV[] = [];
  for (const f of filas) {
    const nombreNormalizado = normalizarNombreProducto(f.nombre);
    const clave = nombreNormalizado.toLowerCase();
    if (existentes.has(clave) || vistos.has(clave)) {
      erroresFinal.push({ linea: f.linea, mensaje: 'Ya existe un producto con ese nombre: no se crea otro' });
      continue;
    }
    vistos.add(clave);
    validas.push({ ...f, nombre: nombreNormalizado });
  }
  return {
    filas: validas,
    errores: erroresFinal.sort((a, b) => a.linea - b.linea),
    conCostoOStockIgnorado: validas.filter((f) => f.costo > 0 || f.stock > 0).length,
  };
}

/**
 * Importa productos desde un CSV ya confirmado en la vista previa.
 * Cada producto nace sin stock y sin coste (sin lote): la existencia
 * entra por una compra. Revalida contra el catálogo fresco, por si algo
 * cambió entre la vista previa y la confirmación. El precio inicial
 * queda anotado en el historial, como en el alta manual.
 */
export async function importarProductosCSV(texto: string): Promise<ResultadoImportacionCSV> {
  const previa = await vistaPreviaImportacionCSV(texto);
  if (previa.filas.length > 0) {
    const ahora = new Date().toISOString();
    await db.transaction('rw', [db.productos, db.cambios], async () => {
      for (const f of previa.filas) {
        await P(
          db.productos,
          conPrecioNuevo(
            {
              id: genId('p'),
              nombre: f.nombre,
              precio: f.precio,
              codigo: f.codigo,
              nota: f.nota,
              // Por peso sin unidad: libra, como en el alta manual.
              unidad: f.porPeso && !f.unidad ? 'lb' : f.unidad,
              porPeso: f.porPeso,
              stockMinimo: 5,
              archivado: false,
            },
            f.precio,
            'alta',
            { fecha: ahora }
          )
        );
      }
    });
  }
  return { creados: previa.filas.length, errores: previa.errores };
}
