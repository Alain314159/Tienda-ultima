/**
 * Estados imposibles imposibles de escribir (tanda 2, robustez).
 *
 * Las filas guardadas NO cambian: un fiado sigue guardando
 * `estado: 'pendiente' | 'pagado'` + importes en pesos a 4 decimales,
 * y el teléfono viejo las lee igual. Lo que cambia es la LECTURA: al
 * leer, cada fila se clasifica una vez en una unión discriminada
 * donde el estado imposible no se puede ni escribir — un fiado
 * `saldado` lleva `saldo: 0` literal (no «casi cero»), una venta
 * `anulada` no tiene método de cobro que sumar a caja, un cierre
 * `deshecho` trae su `deshechoEn` obligatorio, un arqueo `cuadrado`
 * no tiene diferencia que ajustar.
 *
 * Las filas viejas/corruptas que contradicen su propio estado no se
 * «arreglan» en silencio ni se tiran: caen en la clase
 * `inconsistente`/`sin-datos` con el motivo, y cada consumidor decide
 * con un `switch` exhaustivo (el `never` de `inalcanzable` hace que
 * añadir una clase nueva rompa la compilación en cada consumidor
 * hasta que la trate). La clasificación reproduce las reglas
 * históricas de lectura (resto ≤ 1¢ salda, ausencia de método =
 * efectivo…), así que clasificar no cambia ningún total.
 */
import type { Fiado } from './compras-clientes';
import { copiasDerivadasDe, sumaEfectivaDe } from './fiadoSaldo';
import type { Venta, MetodoPagoVenta } from './ventas';
import { metodoPagoDeVenta } from './ventas';
import type { Cierre } from './socios';
import type { Arqueo } from './caja';
import { n, m } from '../utils/numero';
import {
  pesosGuardados,
  liquidarCentavos,
  aLoSumoUnCentavo,
  type Centavos,
  type PesosGuardados,
} from '../utils/dinero';

/** Exhaustividad: si un switch llega aquí, falta tratar una clase. */
export function inalcanzable(x: never): never {
  throw new Error('Estado no tratado: ' + JSON.stringify(x));
}

// ── Fiado ─────────────────────────────────────────────────────────────
export type FiadoClasificado =
  | {
      clase: 'saldado';
      fiado: Fiado;
      /** Sin saldo, literal: un saldado no puede deber. */
      saldo: 0;
      /** Resto sub-centavo guardado (≤ 1¢), solo para auditar. */
      restoGuardado: PesosGuardados;
    }
  | {
      clase: 'pendiente';
      fiado: Fiado;
      /** Lo que debe: total − abonado, a 4 decimales como siempre. */
      saldo: PesosGuardados;
      saldoCentavos: Centavos;
    }
  | {
      clase: 'inconsistente';
      fiado: Fiado;
      saldoGuardado: PesosGuardados;
      motivo: 'pagado-con-saldo' | 'pendiente-sin-saldo';
    };

/**
 * Clasifica un fiado al leerlo desde su fuente SSOT (`total +
 * abonos[]`, ver fiadoSaldo.ts): las copias guardadas `abonado`,
 * `saldoPendiente` y `estado` no mandan, así que una copia vieja o
 * contradictoria ya no esconde deuda ni la inventa — se lee
 * reconciliada. La clase `inconsistente` se conserva en la unión
 * para los consumidores exhaustivos, pero la derivación ya no la
 * produce: con la fuente manda, no hay estado que se contradiga.
 * Regla histórica del centavo: resto ≤ 1¢ con algo abonado es
 * saldado (el resto es polvo de redondeo); un pendiente debe su
 * saldo aunque sea sub-centavo, como sumaba antes.
 */
export function clasificarFiado(f: Fiado): FiadoClasificado {
  const copias = copiasDerivadasDe(f);
  if (copias.estado === 'pagado') {
    return {
      clase: 'saldado',
      fiado: f,
      saldo: 0,
      restoGuardado: pesosGuardados(m(n(f.total) - sumaEfectivaDe(f))),
    };
  }
  const saldo = pesosGuardados(copias.saldoPendiente);
  return { clase: 'pendiente', fiado: f, saldo, saldoCentavos: liquidarCentavos(saldo) };
}

// ── Venta ─────────────────────────────────────────────────────────────
export type VentaClasificada =
  | { clase: 'anulada'; venta: Venta; motivoAnulacion?: string }
  | {
      clase: 'vigente';
      venta: Venta;
      metodo: MetodoPagoVenta;
      total: PesosGuardados;
      totalCentavos: Centavos;
      /** Conflicto de sync sin resolver (dimensión aparte del cobro). */
      enConflicto: boolean;
    };

/** Clasifica una venta al leerla (sin método = efectivo, como siempre). */
export function clasificarVenta(v: Venta): VentaClasificada {
  if (v.anulada) {
    return { clase: 'anulada', venta: v, ...(v.motivoAnulacion ? { motivoAnulacion: v.motivoAnulacion } : {}) };
  }
  const total = pesosGuardados(v.total);
  return {
    clase: 'vigente',
    venta: v,
    metodo: metodoPagoDeVenta(v),
    total,
    totalCentavos: liquidarCentavos(total),
    enConflicto: !!v.estadoConflicto && !v.resolucionConflicto,
  };
}

// ── Cierre ────────────────────────────────────────────────────────────
export type CierreClasificado =
  | { clase: 'vigente'; cierre: Cierre }
  | { clase: 'deshecho'; cierre: Cierre; deshechoEn: string }
  | { clase: 'descartado'; cierre: Cierre; descartadoPorSolape: string };

/**
 * Clasifica un cierre al leerlo. Si una fila trajera las dos marcas
 * (no debería), manda `deshecho`: es la lápida que reabrió el período.
 */
export function clasificarCierre(c: Cierre): CierreClasificado {
  if (c.deshechoEn) return { clase: 'deshecho', cierre: c, deshechoEn: c.deshechoEn };
  if (c.descartadoPorSolape) return { clase: 'descartado', cierre: c, descartadoPorSolape: c.descartadoPorSolape };
  return { clase: 'vigente', cierre: c };
}

// ── Arqueo ────────────────────────────────────────────────────────────
export type ArqueoClasificado =
  | { clase: 'anulado'; arqueo: Arqueo; diferencia: PesosGuardados }
  | { clase: 'cuadrado'; arqueo: Arqueo; diferencia: PesosGuardados }
  | { clase: 'sobrante'; arqueo: Arqueo; diferencia: PesosGuardados }
  | { clase: 'faltante'; arqueo: Arqueo; diferencia: PesosGuardados }
  | { clase: 'sin-datos'; arqueo: Arqueo };

const numeroGuardado = (v: unknown): number | null =>
  v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;

/**
 * Clasifica un arqueo al leerlo. La diferencia es la guardada
 * (`faltanteSobrante`) o, en filas viejas sin ella, contado −
 * esperado. Cuadrado = |diferencia| ≤ 1¢, la misma tolerancia con la
 * que `hacerArqueo` decide no crear movimiento de ajuste. Anulado
 * manda sobre la diferencia (su rastro la llevó a 0, pero una fila
 * vieja puede conservarla). Sin diferencia derivable: `sin-datos`,
 * no un cero inventado.
 */
export function clasificarArqueo(a: Arqueo): ArqueoClasificado {
  const guardada = numeroGuardado(a.faltanteSobrante);
  const fisica = numeroGuardado(a.cajaFisica);
  const sistema = numeroGuardado(a.cajaSistema);
  const derivada = guardada ?? (fisica !== null && sistema !== null ? m(fisica - sistema) : null);
  if (derivada === null)
    return a.anulado
      ? { clase: 'anulado', arqueo: a, diferencia: pesosGuardados(0) }
      : { clase: 'sin-datos', arqueo: a };
  const diferencia = pesosGuardados(derivada);
  if (a.anulado) return { clase: 'anulado', arqueo: a, diferencia };
  if (aLoSumoUnCentavo(diferencia)) return { clase: 'cuadrado', arqueo: a, diferencia };
  return diferencia > 0 ? { clase: 'sobrante', arqueo: a, diferencia } : { clase: 'faltante', arqueo: a, diferencia };
}
