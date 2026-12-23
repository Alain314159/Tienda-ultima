/**
 * Tipos de dominio: Lote de inventario y ajuste/merma.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */
import type { LoteUsado } from './productos';
import type { CorreccionAjuste } from './correcciones';

export interface Lote {
  id: string;
  compraId?: string;
  productoId: string;
  productoNombre?: string;
  productoUnidad?: string;
  cantidadInicial: number;
  cantidadVendida: number;
  costo: number;
  fecha: string;
  /** Momento de registro si difiere del hecho (frente 48); opcional. */
  registradaEn?: string;
  nota?: string;
}

export interface Ajuste {
  id: string;
  fecha: string;
  productoId: string;
  productoNombre: string;
  cantidad: number;
  motivo: string;
  costoPerdida: number;
  lotesUsados?: LoteUsado[];
  /**
   * Rastro de correcciones (salida a errores): antes/después de
   * cantidad y valor, motivo y fecha por corrección. Ausente =
   * nunca corregido. En período cerrado la corrección lleva
   * `compensatorioId` y esta fila solo recibe el rastro.
   */
  correcciones?: CorreccionAjuste[];
  /** true si la corrección lo dejó en cantidad 0. Ausente = no anulado. */
  anulado?: boolean;
  /**
   * Solo en la fila compensatoria de período cerrado (`corr-<id>`):
   * id del ajuste original que corrige. Esa fila no se lista como
   * ajuste suelto; se muestra como rastro bajo el original. En la
   * versión anterior se ve como un ajuste normal fechado hoy.
   */
  corrigeA?: string;
}
