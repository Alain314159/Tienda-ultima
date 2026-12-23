/**
 * «Tu tienda hoy» (oleada 2, frente 06): cuánto vale la tienda en
 * lenguaje llano, desde la ÚNICA fuente que cuadra con el libro:
 * `balanceGeneral(generarAsientos(datos))` de todo el historial,
 * calculado en memoria desde las tablas fuente. No se leen los
 * asientos guardados (pueden estar viejos si una mutación no programó
 * regeneración), no se escribe nada y no se filtra por período: es
 * foto de hoy. Nada de getters vivos (caja+stock+fiados no cuadra
 * con banco viejo, fuera de caja ni lotes negativos).
 */
import type { DatosLibro } from './libroDiarioGeneracion';
import { generarAsientos } from './libroDiarioGeneracion';
import { balanceGeneral, type BalanceGeneral } from './libroDiarioConsultas';
import { leerDatosLibro } from './libroDiarioRegeneracion';
import { esCapitalInicial } from '../types';
import { n, m } from '../utils/numero';
import { EPSILON_STOCK } from '../utils/numero';

export interface PatrimonioHoy {
  bg: BalanceGeneral;
  /** Lo que pusiste: capital inicial + aportes + socios activos,
   * sin la mitad capital de la ganancia dejada en la tienda (esa
   * ganancia ya cuenta en `ganado`; contarla aquí la duplicaría). */
  pusiste: number;
  /** Parte de `pusiste` que es de socios activos (0 en el caso normal). */
  pusisteSocios: number;
  /** Ganancia dejada en la tienda que sigue dentro (pares vivos). */
  dejadoEnTienda: number;
  /** Lo que ha ganado (o perdido) la tienda desde que empezaste. */
  ganado: number;
  /** Lo que sacaste de verdad (sin la mitad retiro del traspaso). */
  sacaste: number;
  /** Lotes con stock y sin costo: cuentan $0 en la mercancía. */
  sinCosto: { lotes: number; unidades: number };
  /** Sin ningún movimiento todavía: la tarjeta lo dice, no pinta $0. */
  vacio: boolean;
}

/** Cálculo puro desde datos ya leídos (testeable sin IndexedDB). */
export function patrimonioDesdeDatos(datos: DatosLibro): PatrimonioHoy {
  const bg = balanceGeneral(generarAsientos(datos));
  const dejadoEnTienda = m(
    datos.capital.filter((x) => x.traspasoId && !esCapitalInicial(x)).reduce((s, x) => s + n(x.monto), 0)
  );
  const aportes = datos.capital
    .filter((x) => !esCapitalInicial(x) && !x.traspasoId)
    .reduce((s, x) => s + n(x.monto), 0);
  const pusisteSocios = m((datos.socios || []).filter((s) => s.activo !== false).reduce((s, x) => s + n(x.aporte), 0));
  const pusiste = m(n(datos.capitalInicial) + aportes + pusisteSocios);
  const sacaste = m(datos.retiros.filter((r) => !r.traspasoId).reduce((s, r) => s + n(r.monto), 0));
  let lotesSinCosto = 0;
  let unidadesSinCosto = 0;
  for (const l of datos.lotes) {
    const stock = n(l.cantidadInicial) - n(l.cantidadVendida);
    if (stock > EPSILON_STOCK && n(l.costo) <= 0) {
      lotesSinCosto++;
      unidadesSinCosto = m(unidadesSinCosto + stock);
    }
  }
  const vacio =
    pusiste === 0 &&
    bg.resultado === 0 &&
    sacaste === 0 &&
    bg.totalPatrimonio === 0 &&
    datos.ventas.length === 0 &&
    datos.capital.length === 0 &&
    datos.retiros.length === 0;
  return {
    bg,
    pusiste,
    pusisteSocios,
    dejadoEnTienda,
    ganado: bg.resultado,
    sacaste,
    sinCosto: { lotes: lotesSinCosto, unidades: unidadesSinCosto },
    vacio,
  };
}

/** Foto de hoy: lee las tablas fuente y calcula en memoria. */
export async function calcularPatrimonioHoy(): Promise<PatrimonioHoy> {
  return patrimonioDesdeDatos(await leerDatosLibro());
}
