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
  lotesUsados?: LoteUsado[] | undefined;
  /**
   * Rastro de correcciones (salida a errores): antes/después de
   * cantidad y valor, motivo y fecha por corrección. Ausente =
   * nunca corregido. En período cerrado la corrección lleva
   * `compensatorioId` y esta fila solo recibe el rastro.
   */
  correcciones?: CorreccionAjuste[];
  /** true si la corrección lo dejó en cantidad 0. Ausente = no anulado. */
  anulado?: boolean | undefined;
  /**
   * Solo en la fila compensatoria de período cerrado (`corr-<id>`):
   * id del ajuste original que corrige. Esa fila no se lista como
   * ajuste suelto; se muestra como rastro bajo el original. En la
   * versión anterior se ve como un ajuste normal fechado hoy.
   */
  corrigeA?: string;
  /**
   * Conteo físico guiado (frente 44): sesión que originó el ajuste y
   * foto esperado/contado al contar. Viajan por sync y respaldo dentro
   * de la fila (campos opcionales, sin migración): el resumen del
   * conteo se reconstruye desde estos ajustes aunque se pierda el
   * borrador local de la sesión. Ausentes = ajuste suelto de siempre.
   */
  conteoId?: string;
  esperado?: number;
  contado?: number;
  /**
   * Solo en la fila compensatoria (`corrigeA`): cuánto mueve la
   * ganancia del período en que cae (frente 44). Sin este campo, un
   * compensatorio positivo se leería como sobrante (no suma) y uno
   * negativo como merma (resta), y corregir una merma cerrada a
   * menos o un sobrante de cierre nuevo a menos descuadraría el
   * acumulado. Ausente en compensatorios viejos = regla clásica.
   */
  aporteGanancia?: number;
}
