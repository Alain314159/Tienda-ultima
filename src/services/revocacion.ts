/**
 * Revocación de empleados (Lote A10, diseño §2.1): cortes de membresía
 * pendientes y registro de auditoría.
 *
 * La revocación viaja por los dos caminos (local al instante, nube
 * cuando hay internet: la fila `empleados` va por `cambios` como
 * cualquier fila). El corte en el SERVIDOR es otra cosa: la membresía
 * de la cuenta en `miembros_tienda` se corta con el RPC
 * `revocar_miembro` (Lote A3). Si no hay internet cuando el jefe
 * revoca, el corte queda PENDIENTE en este teléfono y se reintenta
 * tras cada sincronización correcta hasta que entre.
 *
 * El teléfono revocado borra los datos del negocio (reutiliza
 * `borrarDatosLocales` de `src/sync/nube.ts`: catálogo, ventas,
 * fiados, cambios y cursores; la configuración del teléfono se
 * conserva) y guarda solo un registro local de lo que vendió, para
 * auditoría.
 */
import type { Venta } from '../types';
import { vendedorDeVenta } from '../types';
import { claveLocal } from './registroTiendas';

/** Clave en localStorage de los cortes de membresía pendientes. */
export const CLAVE_CORTES_PENDIENTES = claveLocal('tp-equipo-cortes-pendientes');

/** Corte de membresía en el servidor que quedó pendiente. */
export interface CorteMembresiaPendiente {
  empleadoId: string;
  /** Id de la cuenta de Auth cuya membresía hay que cortar. */
  authUserId: string;
  /** Fecha ISO en la que se revocó al empleado. */
  fecha: string;
}

/** Clave en localStorage del registro de auditoría de una revocación. */
export const CLAVE_REGISTRO_REVOCACION = claveLocal('tp-revocacion-registro');

/** Venta propia resumida, para el registro de auditoría. */
export interface VentaAuditoria {
  id: string;
  fecha: string;
  total: number;
  anulada: boolean;
}

/** Registro local que guarda el teléfono revocado de lo que vendió. */
export interface RegistroRevocacion {
  empleadoId: string;
  nombre: string;
  fechaRevocacion: string;
  ventas: VentaAuditoria[];
}

/** Lee los cortes pendientes (lista vacía si no hay o están rotos). */
export function leerCortesPendientes(): CorteMembresiaPendiente[] {
  try {
    const crudo = localStorage.getItem(CLAVE_CORTES_PENDIENTES);
    if (!crudo) return [];
    const lista = JSON.parse(crudo) as CorteMembresiaPendiente[];
    if (!Array.isArray(lista)) return [];
    return lista.filter((c) => c && typeof c.empleadoId === 'string' && typeof c.authUserId === 'string');
  } catch {
    return [];
  }
}

function guardarCortesPendientes(lista: CorteMembresiaPendiente[]): void {
  try {
    if (lista.length) localStorage.setItem(CLAVE_CORTES_PENDIENTES, JSON.stringify(lista));
    else localStorage.removeItem(CLAVE_CORTES_PENDIENTES);
  } catch {
    // Sin almacenamiento: los pendientes solo viven en memoria.
  }
}

/** Añade un corte pendiente (sin duplicar por empleado). */
export function agregarCortePendiente(corte: CorteMembresiaPendiente): CorteMembresiaPendiente[] {
  const lista = leerCortesPendientes().filter((c) => c.empleadoId !== corte.empleadoId);
  lista.push(corte);
  guardarCortesPendientes(lista);
  return lista;
}

/** Quita el corte pendiente de un empleado (ya entró en el servidor). */
export function quitarCortePendiente(empleadoId: string): CorteMembresiaPendiente[] {
  const lista = leerCortesPendientes().filter((c) => c.empleadoId !== empleadoId);
  guardarCortesPendientes(lista);
  return lista;
}

/**
 * Ventas propias de un empleado, resumidas para el registro de
 * auditoría que guarda el teléfono revocado (id, fecha, total y si se
 * anuló). El detalle completo ya lo tiene el jefe: sus ventas
 * sincronizadas se ven en la tienda. Las anuladas TAMBIÉN entran (con
 * su marca): son parte de lo que vendió, y el jefe las puede anular
 * una por una; por eso no se usa `ventasDeEmpleado`, que las excluye.
 */
export function ventasPropiasParaAuditoria(ventas: Venta[], empleadoId: string): VentaAuditoria[] {
  return ventas
    .filter((v) => vendedorDeVenta(v) === empleadoId)
    .map((v) => ({
      id: v.id,
      fecha: v.fecha,
      total: Number(v.total) || 0,
      anulada: v.anulada === true,
    }));
}

/** Guarda el registro de auditoría de la revocación en este teléfono. */
export function guardarRegistroRevocacion(registro: RegistroRevocacion): void {
  try {
    localStorage.setItem(CLAVE_REGISTRO_REVOCACION, JSON.stringify(registro));
  } catch {
    // Sin almacenamiento: el registro no se guarda.
  }
}

/** Lee el registro de auditoría (null si no hay revocación registrada). */
export function leerRegistroRevocacion(): RegistroRevocacion | null {
  try {
    const crudo = localStorage.getItem(CLAVE_REGISTRO_REVOCACION);
    if (!crudo) return null;
    const registro = JSON.parse(crudo) as RegistroRevocacion;
    if (!registro || typeof registro.empleadoId !== 'string' || !Array.isArray(registro.ventas)) return null;
    return registro;
  } catch {
    return null;
  }
}
