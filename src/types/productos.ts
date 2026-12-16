/**
 * Tipos de dominio: Producto y lote usado en FIFO.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */

export interface Producto {
  id: string;
  nombre: string;
  precio: number | string;
  stockMinimo?: number | string;
  codigo?: string;
  unidad?: string;
  nota?: string;
  archivado?: boolean;
  fechaCreacion?: string;
  /**
   * Venta por peso (#3, lote N1): el producto se vende en cantidades
   * fraccionarias (0.5 lb, 0.25 kg) a precio por unidad de peso.
   * La `unidad` (lb/kg) es la unidad de peso y de stock. Sin la marca,
   * la cantidad es entera (1, 2, 3…) como siempre.
   */
  porPeso?: boolean;
  /**
   * Favorito (#7, lote N1): el jefe lo marca para que aparezca en la
   * fila de favoritos de Ventas y se venda con un toque.
   */
  favorito?: boolean;
}

export interface LoteUsado {
  loteId: string;
  cantidad: number;
  costo: number;
}
