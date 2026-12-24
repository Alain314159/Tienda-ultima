/**
 * Preparación del cierre de período con empleados (Lote A10): resumen puro por empleado. Cerrar el día (oleada 1) es arqueo + resumen de hoy + copia fuera, y no pasa por aquí.
 *
 * Antes de cerrar el período, el jefe pide a cada teléfono de empleado
 * sus cambios pendientes y ve, empleado por empleado: ventas de hoy,
 * efectivo de hoy, último contacto y cuántas ventas siguen sin
 * sincronizar. El empleado sin contacto se nombra («Falta Luis: 3
 * ventas sin sincronizar») y el jefe decide si esperar o cerrar con lo
 * que hay: las ventas que lleguen tarde caen en el período siguiente
 * (Lote A8, `esVentaTardiaSinContar`).
 *
 * Puro: no toca Dexie ni stores. La presencia la pasa quien llama
 * (mapa de `useRedTiendaStore`, latido con `pendientes`, Lote A10).
 */
import type { Empleado } from '../types/empleado';
import type { Venta } from '../types';
import { metodoPagoDeVenta, efectivoDeVenta } from '../types';
import { hoyLocal } from '../utils/fecha';
import { fmt, fmtFH } from '../utils/formato';
import { ventasDelDiaDe } from './modoEmpleado';

/**
 * CRITERIO ÚNICO DE RECUENTO (2026-12-09, hallazgo 7 de la prueba en dos
 * pestañas): las ventas ANULADAS no cuentan como ventas en NINGÚN
 * recuento — ni en el cierre (`numVentas` del Cierre), ni en el resumen
 * de cierre de día, ni en el cuadre de Resúmenes, ni en el historial de
 * cierres. El cierre decía «2 ventas» y el historial «3 ventas» porque
 * un recuento incluía la anulada. Una anulación es una venta revertida:
 * no es una venta realizada. Todos los recuentos pasan por aquí.
 */
export function esVentaContable(v: Venta): boolean {
  return !v.anulada;
}

/** Ventas contables de una lista (sin anuladas), para todos los recuentos. */
export function ventasContables(ventas: Venta[]): Venta[] {
  return ventas.filter(esVentaContable);
}

/** Estado de un empleado en el cierre de día. */
export type EstadoEmpleadoCierre = 'al-dia' | 'pendiente' | 'sin-contacto';

/** Presencia que el cierre necesita de cada empleado (la da la red local). */
export interface PresenciaCierre {
  empleadoId: string;
  /** ¿El teléfono está conectado por la red local ahora mismo? */
  conectadoLocal: boolean;
  /** Último contacto (ISO) o null si nunca se vio. */
  ultimoContacto: string | null;
  /**
   * Ventas sin sincronizar que anunció el teléfono en su último latido
   * (null = sin dato: no hay latido reciente).
   */
  pendientes: number | null;
}

/** Una fila del resumen: lo que hizo hoy un empleado y si le falta algo. */
export interface FilaEmpleadoCierre {
  empleadoId: string;
  nombre: string;
  /** Ventas de hoy (sin anular) de este empleado. */
  ventasHoy: number;
  /** Efectivo de hoy (ventas con metodoPago 'efectivo', sin anular). */
  efectivoHoy: number;
  ultimoContacto: string | null;
  conectadoLocal: boolean;
  pendientes: number | null;
  estado: EstadoEmpleadoCierre;
}

/** Resumen del cierre de día. */
export interface ResumenCierreDia {
  /** Día local (YYYY-MM-DD) del resumen. */
  fecha: string;
  filas: FilaEmpleadoCierre[];
  totalVentasHoy: number;
  totalEfectivoHoy: number;
  /** Empleados con algo pendiente o sin contacto (los que faltan). */
  faltan: FilaEmpleadoCierre[];
  /** ¿Nadie tiene nada pendiente ni está sin contacto? */
  listoParaCerrar: boolean;
}

/**
 * Estado de un empleado: con ventas sin sincronizar es 'pendiente';
 * sin contacto local (y sin dato de pendientes) es 'sin-contacto';
 * lo demás es 'al-dia'.
 */
export function estadoEmpleadoCierre(
  fila: Pick<FilaEmpleadoCierre, 'pendientes' | 'conectadoLocal'>
): EstadoEmpleadoCierre {
  if (fila.pendientes !== null && fila.pendientes > 0) return 'pendiente';
  if (!fila.conectadoLocal) return 'sin-contacto';
  return 'al-dia';
}

/** Texto que nombra lo que falta de un empleado («Falta Luis: …»). */
export function textoFaltaEmpleado(fila: FilaEmpleadoCierre): string {
  if (fila.estado === 'pendiente') {
    const n = fila.pendientes ?? 0;
    return `Falta ${fila.nombre}: ${n} venta${n === 1 ? '' : 's'} sin sincronizar`;
  }
  if (fila.estado === 'sin-contacto') {
    return `Falta ${fila.nombre}: sin contacto local (no se sabe si tiene ventas sin sincronizar)`;
  }
  return `${fila.nombre}: al día`;
}

/**
 * Arma el resumen del cierre de día para los empleados activos: ventas
 * y efectivo de hoy por empleado + presencia. `hoy` es el día local
 * (YYYY-MM-DD); por defecto, hoy.
 */
export function resumenCierreDia(
  empleados: Empleado[],
  ventas: Venta[],
  presencia: PresenciaCierre[],
  hoy: string = hoyLocal()
): ResumenCierreDia {
  const porEmpleado = new Map(presencia.map((p) => [p.empleadoId, p]));
  const filas: FilaEmpleadoCierre[] = empleados
    .filter((e) => e.activo)
    .map((empleado) => {
      const delDia = ventasContables(ventasDelDiaDe(ventas, empleado.id, hoy));
      const efectivoHoy = delDia
        .filter((v) => metodoPagoDeVenta(v) === 'efectivo')
        .reduce((s, v) => s + efectivoDeVenta(v), 0);
      const p = porEmpleado.get(empleado.id);
      const fila: FilaEmpleadoCierre = {
        empleadoId: empleado.id,
        nombre: empleado.nombre,
        ventasHoy: delDia.length,
        efectivoHoy,
        ultimoContacto: p?.ultimoContacto ?? null,
        conectadoLocal: p?.conectadoLocal ?? false,
        pendientes: p?.pendientes ?? null,
        estado: 'al-dia',
      };
      fila.estado = estadoEmpleadoCierre(fila);
      return fila;
    });
  const faltan = filas.filter((f) => f.estado !== 'al-dia');
  return {
    fecha: hoy,
    filas,
    totalVentasHoy: filas.reduce((s, f) => s + f.ventasHoy, 0),
    totalEfectivoHoy: filas.reduce((s, f) => s + f.efectivoHoy, 0),
    faltan,
    listoParaCerrar: faltan.length === 0,
  };
}

/** Datos del cierre del día que se comparte (los mismos de la tarjeta
 * «Cerrar el día» de Caja: solo se leen, compartir no toca dinero). */
export interface DatosTextoCierreDia {
  nombreTienda: string;
  /** Fecha y hora del resumen (ISO); por defecto, ahora. */
  fecha?: string;
  ventasMonto: number;
  ventasNum: number;
  gastosMonto: number;
  abonosMonto: number;
  /** Lo que deben los clientes en fiados (total vivo). */
  porCobrar: number;
  /** Lo que la tienda debe a proveedores (total vivo, sin pagar). */
  porPagarProveedores?: number;
  /** Efectivo en caja según la app. */
  efectivoCaja: number;
  /**
   * Arqueo de hoy si ya se contó: efectivo físico y diferencia
   * (positivo = sobró, negativo = faltó). null = aún sin contar, y el
   * texto lo dice en vez de inventar un cuadre.
   */
  arqueo?: { fisico: number; diferencia: number; hora?: string } | null;
  /** Estado de la copia fuera del teléfono, en lenguaje llano. */
  copiaFuera?: string;
}

/**
 * Texto del cierre del día, listo para compartir (WhatsApp u otra app)
 * o copiar. Serio y completo: ventas, gastos, abonos, por cobrar,
 * efectivo en caja, arqueo y copia fuera. Ejemplo:
 *
 * *TIENDA PRO*
 * _Cierre del día · 24/12/26 21:30_
 *
 * Ventas de hoy: $12,400.00 (38 ventas)
 * Gastos registrados hoy: $900.00
 * Abonos cobrados hoy: $1,500.00
 * Por cobrar a clientes: $6,200.00
 * Por pagar a proveedores: $2,000.00
 * Efectivo en caja: $18,750.00
 * Arqueo de hoy: $18,750.00 (cuadra)
 * Copia fuera del teléfono: al día
 */
export function generarTextoCierreDia(d: DatosTextoCierreDia): string {
  const nombre = (d.nombreTienda || 'Tienda Pro').trim() || 'Tienda Pro';
  const fecha = fmtFH(d.fecha || new Date().toISOString());
  const lineas: string[] = [];
  lineas.push('*' + nombre.toUpperCase() + '*');
  lineas.push('_Cierre del día' + (fecha ? ' · ' + fecha : '') + '_');
  lineas.push('');
  lineas.push(
    'Ventas de hoy: ' + fmt(d.ventasMonto) + ' (' + d.ventasNum + ' ' + (d.ventasNum === 1 ? 'venta' : 'ventas') + ')'
  );
  lineas.push('Gastos registrados hoy: ' + fmt(d.gastosMonto));
  lineas.push('Abonos cobrados hoy: ' + fmt(d.abonosMonto));
  lineas.push('Por cobrar a clientes: ' + fmt(d.porCobrar));
  if (d.porPagarProveedores !== undefined) {
    lineas.push('Por pagar a proveedores: ' + fmt(d.porPagarProveedores));
  }
  lineas.push('*Efectivo en caja: ' + fmt(d.efectivoCaja) + '*');
  if (d.arqueo) {
    const dif = d.arqueo.diferencia;
    const textoDif =
      Math.abs(dif) < 0.01 ? 'cuadra' : dif > 0 ? 'sobraron ' + fmt(Math.abs(dif)) : 'faltaron ' + fmt(Math.abs(dif));
    lineas.push(
      'Arqueo de hoy' +
        (d.arqueo.hora ? ' (' + d.arqueo.hora + ')' : '') +
        ': ' +
        fmt(d.arqueo.fisico) +
        ' (' +
        textoDif +
        ')'
    );
  } else {
    lineas.push('Arqueo de hoy: pendiente de contar');
  }
  if ((d.copiaFuera || '').trim()) lineas.push('Copia fuera del teléfono: ' + d.copiaFuera!.trim());
  return lineas.join('\n');
}
