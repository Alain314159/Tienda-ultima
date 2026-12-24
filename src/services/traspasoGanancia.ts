/**
 * «Capitalizar ganancias» (oleada 2, frente 05): par enlazado
 * con tipos de siempre — fila en `retiros` (tipoRetiro 'ganancia') +
 * fila en `capital`, mismo `traspasoId`, mismo monto y fecha. El
 * teléfono viejo suma el par tal cual (caja neta cero, ganancia baja,
 * capital sube); esta versión además lo lee como UN movimiento.
 *
 * El riesgo es el medio par por sync (subida parcial, cuarentena,
 * descarte restaurado de una sola fila, deshacer que llega a medias):
 * solo el aporte crea dinero fantasma sacable y solo el retiro esconde
 * dinero. Este módulo puro detecta esos huérfanos para avisar, capar
 * el retiro máximo y reparar guiado; no escribe nada.
 */
import type { MovCapital, Retiro } from '../types';
import { n, m } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';

/** Concepto/nota de las dos filas del par (lo que ve el teléfono viejo). */
export const CONCEPTO_TRASPASO = 'Ganancias capitalizadas';

export interface HuerfanoTraspaso {
  traspasoId: string;
  /** Qué mitad falta (o quedó por debajo) para completar el par. */
  falta: 'aporte' | 'retiro';
  /** Diferencia entre mitades: lo que falta o sobra. */
  monto: number;
  /** Fecha de la mitad presente (para completar con la misma). */
  fecha: string;
  /** Suma viva de cada mitad hoy. */
  enCapital: number;
  enRetiros: number;
}

interface Mitades {
  enCapital: number;
  enRetiros: number;
  fecha: string;
}

function mitadesPorTraspaso(capital: MovCapital[], retiros: Retiro[]): Map<string, Mitades> {
  const map = new Map<string, Mitades>();
  const entrada = (id: string, fecha: string) => {
    let e = map.get(id);
    if (!e) {
      e = { enCapital: 0, enRetiros: 0, fecha };
      map.set(id, e);
    }
    return e;
  };
  for (const x of capital) {
    if (!x.traspasoId) continue;
    const e = entrada(x.traspasoId, x.fecha);
    e.enCapital = m(e.enCapital + n(x.monto));
  }
  for (const r of retiros) {
    if (!r.traspasoId) continue;
    const e = entrada(r.traspasoId, r.fecha);
    e.enRetiros = m(e.enRetiros + n(r.monto));
  }
  return map;
}

/**
 * Medios pares: `traspasoId` cuyas mitades no suman lo mismo (falta
 * una fila, o una corrección/deshacer llegó a medias). Un par anulado
 * completo (0 y 0) no es huérfano. Sin índice nuevo: tablas pequeñas.
 */
export function detectarHuerfanosTraspaso(capital: MovCapital[], retiros: Retiro[]): HuerfanoTraspaso[] {
  const out: HuerfanoTraspaso[] = [];
  for (const [traspasoId, e] of mitadesPorTraspaso(capital, retiros)) {
    const diff = m(e.enCapital - e.enRetiros);
    if (Math.abs(diff) <= EPSILON_DINERO) continue;
    out.push({
      traspasoId,
      falta: diff > 0 ? 'retiro' : 'aporte',
      monto: Math.abs(diff),
      fecha: e.fecha,
      enCapital: e.enCapital,
      enRetiros: e.enRetiros,
    });
  }
  return out.sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}

/**
 * Dinero fantasma sacable: lo que los medios pares solo-aporte
 * inflaron el capital (y la caja). El retiro máximo se limita restando
 * esto hasta reparar; un huérfano solo-retiro no crea dinero.
 */
export function fantasmaTraspaso(capital: MovCapital[], retiros: Retiro[]): number {
  return m(
    detectarHuerfanosTraspaso(capital, retiros)
      .filter((h) => h.falta === 'retiro')
      .reduce((s, h) => s + h.monto, 0)
  );
}

/** Total vivo dejado en la tienda (mitad capital de pares completos o no). */
export function totalDejadoEnTienda(capital: MovCapital[]): number {
  return m(capital.filter((x) => x.traspasoId).reduce((s, x) => s + n(x.monto), 0));
}
