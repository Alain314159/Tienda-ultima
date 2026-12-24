/**
 * «La tienda ahora mismo» (Lote A9b, diseño §7.1): resumen puro de la
 * tienda para el jefe, calculado sobre los datos locales ya cargados.
 *
 * Es una función pura: recibe ventas, empleados, presencia, dispositivos,
 * productos, arqueos y fiados, y devuelve totales + alertas. La vista
 * (`TiendaAhoraView.vue`) solo la llama con lo que ya tienen los stores
 * y la muestra; el tiempo real (`src/sync/tiempoReal.ts`) hace que esos
 * datos se actualicen solos cuando otro teléfono vende.
 *
 * Reglas que fija este resumen (todas del diseño §7.1 y del PLAN-LOTES
 * A9, no inventadas aquí):
 * - Ventas de hoy: por `fecha` local (YYYY-MM-DD), sin anuladas.
 * - Por empleado: las ventas viejas sin `vendedor` cuentan como jefe
 *   (D10, `vendedorDeVenta`); el jefe va primero, luego los empleados
 *   activos por total descendente.
 * - Efectivo desde el último arqueo: ventas en efectivo posteriores al
 *   último arqueo (`ventasEfectivo`) + abonos de fiado con `movId`
 *   (los que entraron a caja) posteriores a ese arqueo. Un abono sin
 *   `movId` no entró a caja y NO se cuenta. Sin arqueos, desde el
 *   principio.
 * - Presencia: del mapa de la red (`useRedTiendaStore.presencia`); si
 *   un empleado no tiene entrada viva, su último contacto es el latido
 *   más reciente de sus teléfonos vinculados (`dispositivos`).
 * - Alertas (4, las del diseño; la 5ª del borrador —«empleado que vende
 *   mucho menos que la media»— queda fuera a propósito: sin una línea
 *   base definida sería ruido, ver MEJORAS-PENDIENTES):
 *   1. productos agotados (una alerta agrupada),
 *   2. productos bajo stock (una alerta agrupada),
 *   3. ventas en conflicto (`estadoConflicto`),
 *   4. teléfono sin sincronizar: último contacto conocido hace más de
 *      30 min (solo si SE SABE el último contacto; «nunca» no es
 *      alerta, es ausencia de datos),
 *   5. revocación pendiente de entrega (`revocacionPendienteDeEntrega`).
 *   La 4ª y la 5ª son por empleado; las demás, una por tipo.
 */
import { hoyLocal } from '../utils/fecha';
import { m } from '../utils/numero';
import { fmt } from '../utils/formato';
import { abonosDeFiado, vendedorDeVenta } from '../types';
import { ventasEfectivo } from './saldoCaja';
import { dispositivosDeEmpleado, revocacionPendienteDeEntrega } from './empleados';
import type { Venta, Fiado } from '../types';
import type { Empleado, DispositivoEquipo } from '../types/empleado';
import type { PresenciaEmpleado, CaminoTienda } from '../stores/useRedTiendaStore';

/**
 * Un teléfono sin latido en 30 min se considera sin sincronizar (el
 * mismo umbral que la presencia de la red: un teléfono que vende
 * offline sin internet tampoco late, así que 30 min es «lleva rato sin
 * poder sincronizar», no «está apagado»).
 */
export const UMBRAL_SIN_SINCRONIZAR_MS = 30 * 60 * 1000;

export type TipoAlertaAhora = 'agotado' | 'bajo-stock' | 'conflicto' | 'sin-sincronizar' | 'revocacion-pendiente';

export interface AlertaAhora {
  tipo: TipoAlertaAhora;
  titulo: string;
  detalle: string;
  /** A dónde lleva la alerta al tocarla. */
  destino: 'inventario' | 'equipo' | 'ventas' | 'tienda-ahora';
  /** Solo 'conflicto': id del bloque al que hacer scroll (`ref-conflictos`). */
  refId?: string;
  /** Solo 'sin-sincronizar': último contacto ISO (la vista lo formatea). */
  ultimoContacto?: string;
  /** Solo 'sin-sincronizar': empleado al que se refiere. */
  empleadoId?: string;
}

export interface FilaEmpleadoAhora {
  empleadoId: string;
  nombre: string;
  total: number;
  cantidad: number;
}

export interface FilaPresenciaAhora {
  empleadoId: string;
  nombre: string;
  camino: CaminoTienda;
  /** Último contacto ISO (null = nunca se ha visto). */
  ultimoContacto: string | null;
}

export interface ResumenTiendaAhora {
  /** Total vendido hoy (sin anuladas). */
  ventasHoyTotal: number;
  /** Número de ventas de hoy (sin anuladas). */
  ventasHoyCantidad: number;
  /** Jefe primero, luego empleados activos por total descendente. */
  porEmpleado: FilaEmpleadoAhora[];
  /** Efectivo en caja desde el último arqueo (ventas + abonos con movId). */
  efectivoDesdeArqueo: number;
  /** Fecha ISO del último arqueo (null = nunca se ha arqueado). */
  ultimoArqueoFecha: string | null;
  /** Un fila por empleado activo. */
  presencia: FilaPresenciaAhora[];
  alertas: AlertaAhora[];
}

export interface EntradaTiendaAhora {
  ventas: Venta[];
  /** Todos los empleados (activos y revocados: la revocación es de revocados). */
  empleados: Empleado[];
  presencia: Record<string, PresenciaEmpleado>;
  dispositivos: DispositivoEquipo[];
  productosAgotados: { nombre: string }[];
  productosBajoStock: { nombre: string }[];
  arqueos: { fecha: string }[];
  fiados: Fiado[];
  /** Solo tests: día local YYYY-MM-DD (por defecto hoy). */
  hoy?: string;
  /** Solo tests: «ahora» en ms (por defecto `Date.now()`). */
  ahoraMs?: number;
}

function nombresLista(nombres: string[]): string {
  if (nombres.length <= 3) return nombres.join(', ');
  return `${nombres.slice(0, 3).join(', ')} y ${nombres.length - 3} más`;
}

function sumarTotales(ventas: Venta[]): number {
  return m(ventas.reduce((s, v) => s + (Number.isFinite(v.total) ? v.total : 0), 0));
}

export function resumenTiendaAhora(entrada: EntradaTiendaAhora): ResumenTiendaAhora {
  const hoy = entrada.hoy ?? hoyLocal();
  const ahoraMs = entrada.ahoraMs ?? Date.now();
  const ventasHoy = entrada.ventas.filter((v) => !v.anulada && v.fecha.startsWith(hoy));
  const activos = entrada.empleados.filter((e) => e.activo);
  const nombreDe = (id: string): string =>
    id === 'jefe'
      ? 'Jefe'
      : (activos.find((e) => e.id === id)?.nombre ?? entrada.empleados.find((e) => e.id === id)?.nombre ?? id);

  // Ventas por empleado (jefe primero, luego activos por total).
  const porEmpleado: FilaEmpleadoAhora[] = [];
  const ventasJefe = ventasHoy.filter((v) => vendedorDeVenta(v) === 'jefe');
  porEmpleado.push({
    empleadoId: 'jefe',
    nombre: 'Jefe',
    total: sumarTotales(ventasJefe),
    cantidad: ventasJefe.length,
  });
  const filasEmpleados = activos
    .map((e) => {
      const vs = ventasHoy.filter((v) => vendedorDeVenta(v) === e.id);
      return { empleadoId: e.id, nombre: e.nombre, total: sumarTotales(vs), cantidad: vs.length };
    })
    .sort((a, b) => b.total - a.total);
  porEmpleado.push(...filasEmpleados);

  // Efectivo desde el último arqueo (ventas en efectivo + abonos con movId).
  const ultimoArqueo =
    entrada.arqueos.length > 0 ? entrada.arqueos.reduce((a, b) => (a.fecha >= b.fecha ? a : b)) : null;
  const desde = ultimoArqueo?.fecha ?? '0000-01-01T00:00:00';
  const efectivoVentas = ventasEfectivo(entrada.ventas.filter((v) => v.fecha > desde));
  let efectivoAbonos = 0;
  for (const f of entrada.fiados) {
    for (const a of abonosDeFiado(f)) {
      if (a.movId && a.fecha > desde) efectivoAbonos = m(efectivoAbonos + a.monto);
    }
  }

  // Presencia: mapa vivo de la red, con el latido del teléfono de respaldo.
  const presencia: FilaPresenciaAhora[] = activos.map((e) => {
    const p = entrada.presencia[e.id];
    let ultimoContacto: string | null = p?.ultimoContacto ?? null;
    const camino: CaminoTienda = p?.camino ?? 'offline';
    if (!ultimoContacto) {
      const vistos = dispositivosDeEmpleado(e.id, entrada.dispositivos)
        .map((d) => d.ultimaVezVisto)
        .filter((f) => typeof f === 'string' && f.length > 0)
        .sort();
      ultimoContacto = vistos.length > 0 ? vistos[vistos.length - 1] : null;
    }
    return { empleadoId: e.id, nombre: e.nombre, camino, ultimoContacto };
  });

  // Alertas.
  const alertas: AlertaAhora[] = [];
  if (entrada.productosAgotados.length > 0) {
    const nombres = entrada.productosAgotados.map((p) => p.nombre);
    alertas.push({
      tipo: 'agotado',
      titulo: `${nombres.length} producto${nombres.length === 1 ? '' : 's'} agotado${nombres.length === 1 ? '' : 's'}`,
      detalle: nombresLista(nombres),
      destino: 'inventario',
    });
  }
  if (entrada.productosBajoStock.length > 0) {
    const nombres = entrada.productosBajoStock.map((p) => p.nombre);
    alertas.push({
      tipo: 'bajo-stock',
      titulo: `${nombres.length} producto${nombres.length === 1 ? '' : 's'} con poco stock`,
      detalle: nombresLista(nombres),
      destino: 'inventario',
    });
  }
  const conflictos = entrada.ventas.filter((v) => !v.anulada && v.estadoConflicto);
  if (conflictos.length > 0) {
    const primero = conflictos[0];
    alertas.push({
      tipo: 'conflicto',
      titulo: `${conflictos.length} venta${conflictos.length === 1 ? '' : 's'} en conflicto`,
      detalle: `La primera: ${fmt(primero.total)} de ${nombreDe(vendedorDeVenta(primero))} (${primero.estadoConflicto === 'sin-stock' ? 'sin stock' : 'fuera de período'})`,
      // 2026-12-10: los conflictos viven en el bloque de arriba de esta
      // misma vista: «Ver» hace scroll hasta ellos.
      destino: 'tienda-ahora',
      refId: 'conflictos',
    });
  }
  for (const p of presencia) {
    if (!p.ultimoContacto) continue;
    const ms = ahoraMs - new Date(p.ultimoContacto).getTime();
    if (Number.isFinite(ms) && ms > UMBRAL_SIN_SINCRONIZAR_MS) {
      const minutos = Math.floor(ms / 60_000);
      alertas.push({
        tipo: 'sin-sincronizar',
        titulo: `${p.nombre} lleva ${minutos} min sin sincronizar`,
        detalle: 'Su teléfono no ha enviado nada en más de 30 minutos.',
        destino: 'equipo',
        ultimoContacto: p.ultimoContacto,
        empleadoId: p.empleadoId,
      });
    }
  }
  for (const e of entrada.empleados) {
    if (revocacionPendienteDeEntrega(e, entrada.dispositivos)) {
      alertas.push({
        tipo: 'revocacion-pendiente',
        titulo: `La revocación de ${e.nombre} aún no llegó a su teléfono`,
        detalle: 'Su teléfono no se ha visto desde la revocación: aún puede vender hasta que sincronice.',
        destino: 'equipo',
      });
    }
  }

  return {
    ventasHoyTotal: sumarTotales(ventasHoy),
    ventasHoyCantidad: ventasHoy.length,
    porEmpleado,
    efectivoDesdeArqueo: m(efectivoVentas + efectivoAbonos),
    ultimoArqueoFecha: ultimoArqueo?.fecha ?? null,
    presencia,
    alertas,
  };
}
