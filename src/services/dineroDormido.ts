/**
 * Dinero dormido: mercancía con existencia que lleva demasiado tiempo
 * sin venderse. Es dinero parado en el estante: el informe dice cuánto
 * hay a costo, desde cuándo no rota y una sugerencia prudente según la
 * antigüedad. No cambia precios ni stock: decide el dueño.
 *
 * Puro: recibe productos, lotes y ventas ya leídos. La vista lo pide
 * solo cuando el dueño abre la tarjeta, para no materializar el
 * historial de ventas en cada entrada a Inventario.
 */
import type { Lote, Producto, Venta } from '../types';
import { itemsVenta } from '../types';
import { m, n, EPSILON_STOCK } from '../utils/numero';

export interface ProductoDormido {
  productoId: string;
  nombre: string;
  unidad?: string | undefined;
  stock: number;
  /** Valor a costo de lo que queda (suma de lotes con existencia). */
  valorCosto: number;
  precio: number;
  /** Última venta no anulada (ISO) o null si nunca se vendió. */
  ultimaVenta: string | null;
  /** Días desde la última venta; si nunca, desde el lote más viejo con stock. */
  diasSinVender: number;
  nuncaVendido: boolean;
  sugerencia: string;
}

export interface InformeDineroDormido {
  productos: ProductoDormido[];
  totalValorCosto: number;
  umbralDias: number;
}

function sugerenciaPara(dias: number, nuncaVendido: boolean): string {
  if (dias >= 180)
    return 'Lleva medio año o más parado: valora bajar el precio, armar un paquete con algo que sí rota o dejar de reponerlo hasta que salga.';
  if (dias >= 90)
    return 'Tres meses sin rotar: ponlo a la vista, ofrécelo junto a un producto que se venda y no compres más por ahora.';
  return nuncaVendido
    ? 'Aún no se ha vendido desde que entró: revisa el precio y que esté visible antes de comprar más.'
    : 'Rotación lenta: vigílalo unas semanas y no repongas hasta que baje la existencia.';
}

export function informeDineroDormido(
  productos: Producto[],
  lotes: Lote[],
  ventas: Venta[],
  opciones: { umbralDias?: number; ahora?: number } = {}
): InformeDineroDormido {
  const umbralDias = Math.max(1, Math.floor(n(opciones.umbralDias) || 60));
  const ahora = opciones.ahora ?? Date.now();

  const ultimaVentaPorProducto = new Map<string, number>();
  for (const v of ventas) {
    if (v.anulada) continue;
    const t = new Date(v.fecha).getTime();
    if (!isFinite(t)) continue;
    for (const item of itemsVenta(v)) {
      if (item.anulado || n(item.cantidad) <= 0) continue;
      const actual = ultimaVentaPorProducto.get(item.productoId);
      if (actual === undefined || t > actual) ultimaVentaPorProducto.set(item.productoId, t);
    }
  }

  const stockPorProducto = new Map<string, { stock: number; valor: number; loteMasViejo: number }>();
  for (const l of lotes) {
    const queda = n(l.cantidadInicial) - n(l.cantidadVendida);
    if (queda <= EPSILON_STOCK) continue;
    const t = new Date(l.fecha).getTime();
    const acc = stockPorProducto.get(l.productoId) ?? { stock: 0, valor: 0, loteMasViejo: Infinity };
    acc.stock = m(acc.stock + queda);
    acc.valor = m(acc.valor + queda * n(l.costo));
    if (isFinite(t) && t < acc.loteMasViejo) acc.loteMasViejo = t;
    stockPorProducto.set(l.productoId, acc);
  }

  const dormidos: ProductoDormido[] = [];
  for (const p of productos) {
    if (p.archivado) continue;
    const acc = stockPorProducto.get(p.id);
    if (!acc || acc.stock <= EPSILON_STOCK) continue;
    const ultima = ultimaVentaPorProducto.get(p.id);
    const referencia = ultima ?? (acc.loteMasViejo === Infinity ? null : acc.loteMasViejo);
    if (referencia === null) continue;
    const dias = Math.floor((ahora - referencia) / 86400000);
    if (dias < umbralDias) continue;
    dormidos.push({
      productoId: p.id,
      nombre: p.nombre,
      unidad: p.unidad || undefined,
      stock: acc.stock,
      valorCosto: acc.valor,
      precio: m(n(p.precio)),
      ultimaVenta: ultima === undefined ? null : new Date(ultima).toISOString(),
      diasSinVender: dias,
      nuncaVendido: ultima === undefined,
      sugerencia: sugerenciaPara(dias, ultima === undefined),
    });
  }
  dormidos.sort((a, b) => b.valorCosto - a.valorCosto || b.diasSinVender - a.diasSinVender);
  return {
    productos: dormidos,
    totalValorCosto: m(dormidos.reduce((s, p) => s + p.valorCosto, 0)),
    umbralDias,
  };
}
