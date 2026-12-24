/**
 * Tipos de dominio: Producto y lote usado en FIFO.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */

/** De dónde salió un cambio de precio de venta. */
export type OrigenCambioPrecio = 'alta' | 'manual' | 'bloque' | 'deshacer';

/**
 * Un cambio del precio de venta (oleada calma, precios). Vive dentro
 * del producto, como las correcciones de una compra o las prórrogas
 * de un fiado: viaja en sync y en el respaldo sin tabla nueva, y un
 * teléfono viejo lo conserva tal cual (frontera «loose»). `antes` es
 * null solo en el alta. `loteId` agrupa los cambios de un mismo
 * ajuste en bloque y permite deshacerlo entero; `modo`/`valor`
 * guardan cómo se calculó ese ajuste (porcentaje o importe).
 */
export interface CambioPrecio {
  id: string;
  /** Cuándo se cambió (ISO). */
  fecha: string;
  antes: number | null;
  despues: number;
  origen: OrigenCambioPrecio;
  loteId?: string;
  modo?: 'porcentaje' | 'importe';
  valor?: number;
}

export interface Producto {
  id: string;
  nombre: string;
  precio: number | string;
  stockMinimo?: number | string | undefined;
  codigo?: string | undefined;
  unidad?: string | undefined;
  nota?: string | undefined;
  archivado?: boolean | undefined;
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
  /**
   * Historial del precio de venta (oleada calma, precios), del más
   * viejo al más nuevo, con tope (ver services/precios). Ausente =
   * producto anterior a esta función: su historial empieza en el
   * primer cambio que se registre.
   */
  historialPrecios?: CambioPrecio[] | undefined;
}

export interface LoteUsado {
  loteId: string;
  cantidad: number;
  costo: number;
}
