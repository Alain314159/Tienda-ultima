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
  /** Ganancia dejada en la tienda que sigue dentro: la parte COMÚN
   * de cada par (min de las mitades). El exceso de un medio par no
   * es ganancia dejada: cuenta en `pusiste`/`sacaste` (ver abajo). */
  dejadoEnTienda: number;
  /** Exceso de medios pares «dejar ganancia» (sync a medias): lo que
   * falta o sobra para que cada par cuadre. 0 = todo entero. */
  dejadoAMedias: number;
  /** Lo que ha ganado (o perdido) la tienda desde que empezaste. */
  ganado: number;
  /** Sobrantes de inventario: mercancía que apareció y aún no es
   * ganancia (frente 44). pusiste + ganado + sobrantes − sacaste es
   * el patrimonio del balance. */
  sobrantes: number;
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
  // Medio par por TOTALES vigentes (P2-1): de cada traspaso, la
  // parte común es ganancia dejada; el exceso de capital es dinero
  // que entró como aporte (pusiste) y el exceso de retiro salió
  // como sacada (sacaste), igual que asienta el libro (6b). Sin
  // esto, pusiste+ganado-sacaste no daba el patrimonio con un par a
  // medias (capital 50 / retiros 80 descuadraba 30).
  const pares = new Map<string, { enCapital: number; enRetiros: number }>();
  for (const x of datos.capital) {
    if (!x.traspasoId || esCapitalInicial(x)) continue;
    const par = pares.get(x.traspasoId) ?? { enCapital: 0, enRetiros: 0 };
    par.enCapital = m(par.enCapital + n(x.monto));
    pares.set(x.traspasoId, par);
  }
  for (const r of datos.retiros) {
    if (!r.traspasoId) continue;
    const par = pares.get(r.traspasoId) ?? { enCapital: 0, enRetiros: 0 };
    par.enRetiros = m(par.enRetiros + n(r.monto));
    pares.set(r.traspasoId, par);
  }
  let dejadoEnTienda = 0;
  let dejadoAMedias = 0;
  let excesoCapital = 0;
  let excesoRetiro = 0;
  for (const par of pares.values()) {
    const comun = Math.min(par.enCapital, par.enRetiros);
    dejadoEnTienda = m(dejadoEnTienda + comun);
    excesoCapital = m(excesoCapital + Math.max(0, par.enCapital - comun));
    excesoRetiro = m(excesoRetiro + Math.max(0, par.enRetiros - comun));
    dejadoAMedias = m(dejadoAMedias + Math.abs(par.enCapital - par.enRetiros));
  }
  const aportes = datos.capital
    .filter((x) => !esCapitalInicial(x) && !x.traspasoId)
    .reduce((s, x) => s + n(x.monto), 0);
  const pusisteSocios = m((datos.socios || []).filter((s) => s.activo !== false).reduce((s, x) => s + n(x.aporte), 0));
  const pusiste = m(n(datos.capitalInicial) + aportes + pusisteSocios + excesoCapital);
  const sacaste = m(datos.retiros.filter((r) => !r.traspasoId).reduce((s, r) => s + n(r.monto), 0) + excesoRetiro);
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
    dejadoAMedias,
    ganado: bg.resultado,
    sobrantes: bg.sobrantes,
    sacaste,
    sinCosto: { lotes: lotesSinCosto, unidades: unidadesSinCosto },
    vacio,
  };
}

/** Foto de hoy: lee las tablas fuente y calcula en memoria. */
export async function calcularPatrimonioHoy(): Promise<PatrimonioHoy> {
  return patrimonioDesdeDatos(await leerDatosLibro());
}
