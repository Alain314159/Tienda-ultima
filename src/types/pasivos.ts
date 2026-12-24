/**
 * Tipos de dominio: obligaciones (cuentas por pagar a proveedores y
 * gastos recurrentes con aviso), oleada calma 2026-12-24.
 *
 * Viven en la tabla Dexie `pasivos`, que existía desde la v4 y quedó
 * dormida (fuera de sync y respaldo el 2026-12-22) porque nadie la
 * escribía. Revive con escritor: no se inventa tabla nueva ni se sube
 * la versión del esquema, y el aviso de deuda vencida que ya leía
 * `pasivos` pasa a leer datos vivos. Ahora sincroniza y se respalda
 * como el resto (ver `src/tablasDatos.ts` y la frontera en
 * `src/schemas/frontera.ts`).
 *
 * Modelo de dinero (mismo patrón que fiados):
 * - Deuda a proveedor: al registrarla nace un gasto devengado fuera
 *   de caja (`gastoId`, saleDeCaja=false): la ganancia baja y el
 *   libro asienta Debe Gastos / Haber Pagos fuera de caja (pasivo).
 *   La caja NO se mueve hasta pagar. Cada pago parcial vive embebido
 *   en `pagos[]` con su espejo `movCaja` de egreso (`movId`): la caja
 *   baja al pagar y el libro asienta Debe Pagos fuera de caja /
 *   Haber Caja. Pagar no crea otro gasto: no se cuenta dos veces.
 * - Gasto recurrente: es una plantilla, no un hecho. No crea gasto,
 *   no mueve caja y no asienta hasta que se paga; al pagar nace el
 *   gasto de caja normal (con su espejo) y el vencimiento avanza un
 *   ciclo. Saltar un ciclo avanza sin gasto.
 * - Filas viejas (anteriores a esta oleada) no traen `tipo`: se leen
 *   como deuda a proveedor sin gasto vinculado. Su pago asienta
 *   contra Ajustes de caja (nunca se acreditó el pasivo), así el
 *   resultado refleja la salida sin inventar un pasivo negativo.
 */
import { m, n } from '../utils/numero';

/** Pago parcial de una deuda a proveedor. `movId` enlaza su egreso en caja. */
export interface PagoPasivo {
  id: string;
  /** Fecha del hecho: cuándo se pagó (ISO). */
  fecha: string;
  monto: number;
  /** Id del movCaja espejo (egreso en caja). */
  movId?: string | null;
  nota?: string | undefined;
}

export type TipoPasivo = 'proveedor' | 'recurrente';
export type PeriodicidadPasivo = 'semanal' | 'mensual';

/**
 * Un ciclo cubierto de un gasto fijo (pagado o saltado). Es el rastro
 * que permite detectar en la fusión de dos teléfonos que el MISMO
 * ciclo se pagó en ambos (dos gastos de caja por un solo alquiler):
 * sin historial, solo quedaba el último gasto y el duplicado se
 * escondía en cuanto se cubría el ciclo siguiente. Se conserva un
 * historial acotado (ver usePasivosStore) y viaja en la fila.
 */
export interface CicloPasivo {
  /** Vencimiento cubierto (YYYY-MM-DD). */
  ciclo: string;
  accion: 'pagado' | 'saltado';
  /** Gasto de caja que nació del pago (solo si accion='pagado'). */
  gastoId?: string | null;
  monto?: number;
  /** Cuándo se cubrió (ISO). */
  fecha?: string;
}

export interface Pasivo {
  id: string;
  /** Ausente en filas viejas = 'proveedor'. */
  tipo?: TipoPasivo;
  /** Alta de la obligación (ISO). En recurrentes, cuándo se creó la plantilla. */
  fecha: string;
  /** Proveedor o nombre del gasto fijo (p. ej. «Alquiler del local»). */
  acreedor: string;
  concepto?: string;
  /** Categoría del gasto (recurrentes y gasto devengado de la deuda). */
  categoria?: string;
  /** Deuda: total que se debe. Recurrente: monto habitual de cada ciclo. */
  monto: number;
  /** Próximo vencimiento (YYYY-MM-DD). En deuda saldada se conserva. */
  vencimiento?: string | null;
  /** Días antes del vencimiento en que empieza el aviso. Ausente = 3. */
  avisoDias?: number;
  nota?: string | undefined;
  // --- Solo deuda a proveedor ---
  /** Gasto devengado vinculado (fuera de caja). Ausente en filas viejas. */
  gastoId?: string | null;
  /** Pagos parciales embebidos, como los abonos de un fiado. */
  pagos?: PagoPasivo[];
  /** Copia derivada de la suma de `pagos` (SSOT: `pagos`). */
  pagadoTotal?: number;
  /** Copia derivada: max(0, monto − pagadoTotal). */
  saldoPendiente?: number;
  /** Marca vieja de «ya pagado» (filas anteriores a esta oleada). */
  pagado?: boolean;
  // --- Solo gasto recurrente ---
  periodicidad?: PeriodicidadPasivo;
  /** Plantilla pausada: no avisa ni vence hasta reactivarla. */
  activo?: boolean;
  /** Último ciclo pagado o saltado (YYYY-MM-DD del vencimiento cubierto). */
  ultimoCiclo?: string | null;
  /** Gasto que nació del último pago (rastro, no se reescribe). */
  ultimoGastoId?: string | null;
  /** Cómo se cubrió el último ciclo (ausente en filas anteriores). */
  ultimoCicloAccion?: 'pagado' | 'saltado';
  /** Historial acotado de ciclos cubiertos (detección de duplicados). */
  ciclosCubiertos?: CicloPasivo[];
  /**
   * Aviso vivo de ciclos cubiertos dos veces entre dos teléfonos,
   * detectado al fusionar: una clave `ciclo|gastoId,gastoId` (o
   * `ciclo|pagado+saltado`) por cada ciclo duplicado sin revisar,
   * separadas por `;` cuando son varios. Se muestra en Proveedores
   * hasta que el dueño lo marca revisado; las claves revisadas se
   * acumulan en `cicloDuplicadoRevisado` (también separadas por `;`)
   * para que la fusión no reavise ningún ciclo.
   */
  avisoCicloDuplicado?: string | null;
  cicloDuplicadoRevisado?: string | null;
}

export const AVISO_DIAS_DEFECTO = 3;

export function esRecurrente(p: Pasivo): boolean {
  return p.tipo === 'recurrente';
}

/** Suma de pagos embebidos (fuente única; `pagadoTotal` es copia). */
export function pagadoDePasivo(p: Pasivo): number {
  if (Array.isArray(p.pagos) && p.pagos.length > 0) {
    return m(p.pagos.reduce((s, x) => s + n(x.monto), 0));
  }
  // Fila vieja marcada pagada sin pagos embebidos: saldada entera.
  if (p.pagado) return m(n(p.monto));
  return m(n(p.pagadoTotal));
}

/** Lo que aún se debe de una deuda a proveedor (0 en recurrentes). */
export function saldoDePasivo(p: Pasivo): number {
  if (esRecurrente(p)) return 0;
  return m(Math.max(0, n(p.monto) - pagadoDePasivo(p)));
}

/** Pagado por encima del total (dos teléfonos pagando a la vez). */
export function sobrepagoDePasivo(p: Pasivo): number {
  if (esRecurrente(p)) return 0;
  return m(Math.max(0, pagadoDePasivo(p) - n(p.monto)));
}

/** Reconcilia las copias derivadas antes de escribir la fila. */
export function reconciliarPasivo(p: Pasivo): Pasivo {
  if (esRecurrente(p)) return p;
  const pagadoTotal = pagadoDePasivo(p);
  return {
    ...p,
    pagadoTotal,
    saldoPendiente: m(Math.max(0, n(p.monto) - pagadoTotal)),
    pagado: n(p.monto) > 0 && pagadoTotal >= n(p.monto) - 0.005,
  };
}

/** Día (YYYY-MM-DD) del vencimiento, o '' si no tiene. */
export function diaVencimiento(p: Pasivo): string {
  return typeof p.vencimiento === 'string' ? p.vencimiento.slice(0, 10) : '';
}

/**
 * Estado frente a hoy (YYYY-MM-DD local): 'vencido' si el día ya pasó
 * y aún se debe / el ciclo sigue sin pagar; 'proximo' si entra en la
 * ventana de aviso; 'al-dia' en el resto. Una deuda saldada y una
 * plantilla pausada nunca avisan.
 */
export function estadoAvisoPasivo(p: Pasivo, hoy: string): 'vencido' | 'proximo' | 'al-dia' {
  const dia = diaVencimiento(p);
  if (!dia) return 'al-dia';
  if (esRecurrente(p)) {
    if (p.activo === false) return 'al-dia';
  } else if (saldoDePasivo(p) <= 0) {
    return 'al-dia';
  }
  if (dia < hoy) return 'vencido';
  const aviso = Number.isFinite(p.avisoDias) ? Math.max(0, Math.floor(n(p.avisoDias))) : AVISO_DIAS_DEFECTO;
  const limite = sumarDias(hoy, aviso);
  return dia <= limite ? 'proximo' : 'al-dia';
}

/** Partes [año, mes, día] de un YYYY-MM-DD; null si no trae las tres. */
function partesDia(dia: string): [number, number, number] | null {
  const [y, mo, d] = dia.split('-').map(Number);
  if (y === undefined || mo === undefined || d === undefined) return null;
  return [y, mo, d];
}

/** Suma días de calendario a un YYYY-MM-DD (aritmética local, sin UTC). */
export function sumarDias(dia: string, dias: number): string {
  const partes = partesDia(dia);
  // Sin las tres partes no es un día: se devuelve tal cual, sin
  // inventar una fecha a partir de un dato corrupto.
  if (!partes) return dia;
  const [y, mo, d] = partes;
  const f = new Date(y, mo - 1, d + dias);
  return formatearDia(f);
}

export function formatearDia(f: Date): string {
  const mm = String(f.getMonth() + 1).padStart(2, '0');
  const dd = String(f.getDate()).padStart(2, '0');
  return f.getFullYear() + '-' + mm + '-' + dd;
}

/**
 * Siguiente vencimiento tras cubrir el ciclo de `dia`: semanal suma 7
 * días; mensual suma un mes conservando el día del mes y recortando
 * al último día si el mes destino es más corto (31 ene → 28 feb, y
 * el ciclo siguiente vuelve a 31 mar porque se calcula desde el
 * vencimiento cubierto, no desde el recortado... salvo que el
 * cubierto ya venga recortado: 28 feb → 28 mar. Se acepta: el aviso
 * llega igual y la fecha se puede corregir editando la plantilla).
 */
export function siguienteVencimiento(dia: string, periodicidad: PeriodicidadPasivo): string {
  if (periodicidad === 'semanal') return sumarDias(dia, 7);
  const partes = partesDia(dia);
  if (!partes) return dia;
  const [y, mo, d] = partes;
  const destino = new Date(y, mo, 1); // mes siguiente (mo es 1-12, índice = mes siguiente)
  const ultimoDia = new Date(destino.getFullYear(), destino.getMonth() + 1, 0).getDate();
  destino.setDate(Math.min(d, ultimoDia));
  return formatearDia(destino);
}
