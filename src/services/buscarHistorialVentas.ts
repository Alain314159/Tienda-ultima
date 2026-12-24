/**
 * Predicado de la búsqueda del historial de ventas.
 *
 * La consulta se normaliza una sola vez y los nombres de producto se
 * pliegan con caché por búsqueda: en un historial largo los nombres se
 * repiten, así que recorrer la tabla en streaming no vuelve a
 * normalizar el mismo nombre en cada venta. Fecha y total solo se
 * formatean cuando la consulta podría aparecer en esos textos (dígitos
 * y los signos de la fecha o del importe); una búsqueda por nombre no
 * paga ese formato fila a fila.
 */
import { itemsVenta } from '../types';
import type { Venta } from '../types';
import { fmt, fmtFH } from '../utils/formato';
import { plegarAcentos } from '../utils/texto';

/** Consulta tal como se compara: sin acentos, en minúsculas y sin bordes. */
export function normalizarConsultaHistorial(consulta: string): string {
  return plegarAcentos(consulta || '').trim();
}

/**
 * Crea el predicado de una consulta ya normalizada. Coincide por nombre
 * de producto (sin acentos), por fecha visible (dd/mm/aa hh:mm) y por
 * total, con formato («$1,200.00») o crudo («1200»).
 */
export function crearPredicadoHistorialVentas(consultaNormalizada: string): (venta: Venta) => boolean {
  const consulta = consultaNormalizada;
  if (!consulta) return () => true;

  const nombresPlegados = new Map<string, string>();
  const nombrePlegado = (nombre: string): string => {
    let plegado = nombresPlegados.get(nombre);
    if (plegado === undefined) {
      plegado = plegarAcentos(nombre);
      nombresPlegados.set(nombre, plegado);
    }
    return plegado;
  };
  // La fecha visible y el total formateado solo contienen dígitos y
  // estos signos; con una letra en la consulta no pueden coincidir.
  const puedeSerFechaOTotal = /^[\d$.,:/ ]+$/.test(consulta);

  return (venta: Venta): boolean => {
    for (const item of itemsVenta(venta)) {
      if (nombrePlegado(item.nombre || '').includes(consulta)) return true;
    }
    if (!puedeSerFechaOTotal) return false;
    return (
      fmtFH(venta.fecha).includes(consulta) ||
      fmt(venta.total).includes(consulta) ||
      String(venta.total).includes(consulta)
    );
  };
}
