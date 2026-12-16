/**
 * Tipos de dominio: Lote de inventario y ajuste/merma.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */
import type { LoteUsado } from './productos';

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
}
