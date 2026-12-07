/**
 * Importar/exportar productos por CSV (falta #7 del análisis de mercado).
 *
 * - Exportar: el catálogo a CSV (nombre, precio, costo, stock) para
 *   revisarlo fuera de la app. El costo es el del lote más reciente del
 *   producto (0 si no tiene lotes); el stock, la existencia actual.
 * - Importar: crea productos desde un CSV con esas mismas columnas.
 *   Cada fila válida se importa; cada fila con error se reporta y NO se
 *   importa (todo o nada por fila). Si el archivo es inválido (sin
 *   cabecera válida o sin productos), no se importa nada.
 *
 * El stock importado entra como lote de existencia inicial (sin compra):
 * el producto queda vendible de inmediato, pero NO se registra una
 * compra ni se mueve la caja ni se genera asiento — la importación no
 * toca la contabilidad. Si el stock importado no corresponde a una
 * compra real, el valor del inventario sube sin su compra asociada.
 */
import { n, m } from '../utils/numero';
import { P, genId } from '../utils/id';
import { db } from '../db';
import { normalizarNombreProducto } from '../utils/nombre';
import type { Lote, Producto } from '../types';

/** Columnas del CSV, en orden. `costo` y `stock` son opcionales (0 si faltan). */
export const CSV_COLUMNAS = ['nombre', 'precio', 'costo', 'stock'] as const;

/** Fila válida del CSV, lista para importar. */
export interface FilaCSV {
  /** Nº de línea del archivo (1 = cabecera). */
  linea: number;
  nombre: string;
  precio: number;
  costo: number;
  stock: number;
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

/** Error de archivo inválido: no se importa nada. */
export const ERROR_CSV_ARCHIVO_VACIO = 'El archivo CSV está vacío';
export const ERROR_CSV_SIN_CABECERA = 'La cabecera del CSV debe traer al menos las columnas «nombre» y «precio»';
export const ERROR_CSV_SIN_PRODUCTOS = 'El archivo no trae productos para importar';

// ===== ESCRITURA =====

/** Escapa un campo según RFC 4180 (comillas si trae coma, comilla o salto). */
export function escaparCampoCSV(valor: string | number): string {
  const texto = String(valor);
  if (/[",\n\r]/.test(texto)) return '"' + texto.replace(/"/g, '""') + '"';
  return texto;
}

/**
 * Genera el CSV del catálogo (nombre, precio, costo, stock), ordenado
 * por nombre. `costo` es el costo del lote más reciente del producto.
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

  const lineas = [CSV_COLUMNAS.join(',')];
  const ordenados = productos
    .filter((p) => !p.archivado)
    .slice()
    .sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
  for (const p of ordenados) {
    lineas.push(
      [
        escaparCampoCSV(p.nombre || ''),
        escaparCampoCSV(m(n(p.precio))),
        escaparCampoCSV(m(ultimoCosto[p.id] ? ultimoCosto[p.id].costo : 0)),
        escaparCampoCSV(m(stockPorProducto[p.id] || 0)),
      ].join(',')
    );
  }
  return lineas.join('\r\n') + '\r\n';
}

// ===== LECTURA =====

/** Divide una línea CSV en campos (comillas dobles y "" escapado). */
export function dividirLineaCSV(linea: string, separador: string): string[] {
  const campos: string[] = [];
  let campo = '';
  let entreComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (entreComillas) {
      if (c === '"') {
        if (linea[i + 1] === '"') {
          campo += '"';
          i++;
        } else {
          entreComillas = false;
        }
      } else {
        campo += c;
      }
    } else if (c === '"') {
      entreComillas = true;
    } else if (c === separador) {
      campos.push(campo);
      campo = '';
    } else {
      campo += c;
    }
  }
  campos.push(campo);
  return campos;
}

/**
 * Parsea un CSV de productos. No toca la base de datos: solo valida.
 * Lanza Error si el archivo es inválido (vacío, sin cabecera válida o
 * sin filas de datos); las filas con error van en `errores` y no se
 * importan, las válidas van en `filas`.
 *
 * La cabecera debe traer «nombre» y «precio» (sin importar el orden ni
 * las mayúsculas); «costo» y «stock» son opcionales y valen 0 si faltan.
 * El separador se detecta en la cabecera: `;` si la trae, `,` si no.
 */
export function parsearCSVProductos(texto: string): ResultadoParseoCSV {
  const sinBom = (texto || '').replace(/^\uFEFF/, '');
  const lineas = sinBom.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
  if (lineas.length === 0) throw new Error(ERROR_CSV_ARCHIVO_VACIO);

  const cabecera = lineas[0];
  const separador = cabecera.includes(';') ? ';' : ',';
  const columnas = dividirLineaCSV(cabecera, separador).map((c) => c.trim().toLowerCase());
  const idxNombre = columnas.indexOf('nombre');
  const idxPrecio = columnas.indexOf('precio');
  if (idxNombre === -1 || idxPrecio === -1) throw new Error(ERROR_CSV_SIN_CABECERA);
  const idxCosto = columnas.indexOf('costo');
  const idxStock = columnas.indexOf('stock');
  if (lineas.length === 1) throw new Error(ERROR_CSV_SIN_PRODUCTOS);

  const filas: FilaCSV[] = [];
  const errores: ErrorCSV[] = [];
  for (let i = 1; i < lineas.length; i++) {
    const lineaNum = i + 1;
    const campos = dividirLineaCSV(lineas[i], separador);
    if (campos.length < columnas.length) {
      errores.push({ linea: lineaNum, mensaje: 'Faltan columnas (se esperaban ' + columnas.length + ')' });
      continue;
    }
    const nombre = (campos[idxNombre] || '').trim();
    const precioTxt = (campos[idxPrecio] || '').trim();
    const costoTxt = idxCosto === -1 ? '' : (campos[idxCosto] || '').trim();
    const stockTxt = idxStock === -1 ? '' : (campos[idxStock] || '').trim();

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
    filas.push({ linea: lineaNum, nombre, precio: m(precio), costo: m(costo), stock: m(stock) });
  }
  return { filas, errores };
}

// ===== IMPORTACIÓN =====

/**
 * Importa productos desde un CSV: crea el producto y, si trae stock,
 * su lote de existencia inicial. Todo o nada por fila válida; las filas
 * con error (incluidos los nombres duplicados, contra el catálogo o
 * dentro del propio archivo) se reportan y no se importan. El archivo
 * inválido lanza Error y no importa nada.
 */
export async function importarProductosCSV(texto: string): Promise<ResultadoImportacionCSV> {
  const { filas, errores } = parsearCSVProductos(texto);
  const erroresFinal = errores.slice();

  // Anti-duplicados (misma regla que guardarProducto): contra el
  // catálogo y dentro del propio archivo, con el nombre normalizado.
  const existentes = new Set(
    (await db.productos.toArray()).filter((p) => !p.archivado).map((p) => (p.nombre || '').toLowerCase())
  );
  const vistos = new Set<string>();
  const validas: FilaCSV[] = [];
  for (const f of filas) {
    const nombreNormalizado = normalizarNombreProducto(f.nombre);
    const clave = nombreNormalizado.toLowerCase();
    if (existentes.has(clave) || vistos.has(clave)) {
      erroresFinal.push({ linea: f.linea, mensaje: 'Ya existe un producto con ese nombre' });
      continue;
    }
    vistos.add(clave);
    validas.push({ ...f, nombre: nombreNormalizado });
  }

  if (validas.length > 0) {
    const ahora = new Date().toISOString();
    await db.transaction('rw', [db.productos, db.lotes, db.cambios], async () => {
      for (const f of validas) {
        const id = genId('p');
        await P(db.productos, {
          id,
          nombre: f.nombre,
          precio: f.precio,
          stockMinimo: 5,
          archivado: false,
        });
        if (f.stock > 0) {
          await P(db.lotes, {
            id: genId('l'),
            productoId: id,
            productoNombre: f.nombre,
            cantidadInicial: f.stock,
            cantidadVendida: 0,
            costo: f.costo,
            fecha: ahora,
          });
        }
      }
    });
  }

  return { creados: validas.length, errores: erroresFinal.sort((a, b) => a.linea - b.linea) };
}
