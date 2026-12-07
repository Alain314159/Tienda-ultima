/**
 * Reglas del modo empleado (solo vender).
 *
 * Funciones puras (sin Pinia ni router) para poder probarlas sin montar
 * la app: el guard del router y el interruptor de Ajustes usan estas
 * mismas reglas, así no hay dos versiones de la verdad.
 *
 * Lote A5: el modo empleado ya no es solo un booleano: tiene IDENTIDAD
 * (qué empleado está vendiendo). La sesión local del empleado vive en
 * `src/services/sesionEmpleado.ts` y el empleado activo en
 * `src/stores/useEmpleadoStore.ts`; aquí solo están las reglas puras
 * sobre esa identidad (quién es, si su sesión vale, si puede vender).
 */
import { esEmpleadoActivo } from '../types/empleado';
import type { Empleado } from '../types/empleado';
import type { SesionEmpleadoLocal } from './sesionEmpleado';
import { sesionVigente } from './sesionEmpleado';
import { vendedorDeVenta } from '../types';
import type { Venta } from '../types';
import { fechaLocal, hoyLocal } from '../utils/fecha';

/** Identidad mínima del empleado activo (lo que muestran las vistas). */
export interface IdentidadEmpleadoActivo {
  id: string;
  nombre: string;
  /** Usuario de acceso (`@usuario`); null en empleados viejos sin acceso. */
  usuario: string | null;
}

/**
 * Identidad del empleado activo, o null si no hay empleado (modo jefe o
 * sin sesión). No es un booleano: las vistas usan el nombre y el
 * usuario para filtrar «mis ventas» y firmar cada venta (Lote A6).
 */
export function identidadEmpleado(empleado: Empleado | null | undefined): IdentidadEmpleadoActivo | null {
  if (!empleado) return null;
  return { id: empleado.id, nombre: empleado.nombre, usuario: empleado.usuario ?? null };
}

/** ¿La sesión local del empleado sigue vigente (dentro del día)? */
export function sesionEmpleadoVigente(
  sesion: SesionEmpleadoLocal | null | undefined,
  ahoraMs: number = Date.now()
): boolean {
  return sesionVigente(sesion ?? null, ahoraMs);
}

/**
 * ¿Puede este empleado vender ahora? Activo y con credencial vigente
 * (mismo criterio que `esEmpleadoActivo`): un revocado no vende aunque
 * su sesión local no haya caducado, y uno con la credencial caducada
 * tampoco (el seguro del teléfono que no vuelve a sincronizar).
 */
export function empleadoPuedeVender(empleado: Empleado | null | undefined, ahoraMs: number = Date.now()): boolean {
  if (!empleado) return false;
  return esEmpleadoActivo(empleado, ahoraMs);
}

/**
 * ¿Puede la app ir a esta ruta estando en modo empleado?
 * Solo Ventas; la sub-ruta de abonos (`ventas/abonos`, D6) solo la abre
 * el empleado IDENTIFICADO (con sesión: `hayEmpleado`); el resto
 * (Dashboard, Compras, Inventario, Caja, Turnos y empleados,
 * Resúmenes, Fiados, Clientes, Equipo) queda bloqueado.
 * (C-P7, lote r15: SECCIONES_EMPLEADO borrada, 0 usos; la única
 * sección permitida es 'ventas' y ya la expresa esta función.)
 *
 * CONVENCIÓN (Lote A6): `vendedor` y `cobradoPor` guardan el ID del
 * empleado (`Empleado.id`), no su nombre: dos empleados pueden
 * llamarse igual y el id no cambia si el jefe le cambia el nombre. El
 * nombre se resuelve contra la tabla `empleados` cuando se muestra.
 * La ausencia sigue siendo el jefe (D10).
 */
export function rutaPermitidaEnModoEmpleado(
  nombreRuta: string | undefined | null,
  opciones: { hayEmpleado?: boolean } = {}
): boolean {
  if (nombreRuta === 'ventas') return true;
  if (nombreRuta === 'ventas-abonos') return Boolean(opciones.hayEmpleado);
  return false;
}

/**
 * ¿Está la app en modo empleado? El interruptor legado (sin identidad:
 * lo enciende el jefe con su PIN) O una sesión de empleado identificado.
 * El jefe solo (sin empleados, sin sesión) nunca lo ve activo.
 */
export function esModoEmpleadoActivo(modoLegado: boolean, haySesionEmpleado: boolean): boolean {
  return Boolean(modoLegado || haySesionEmpleado);
}

/** Firma que lleva una venta: vendedor (id del empleado) + dispositivo. */
export interface FirmaVenta {
  vendedor?: string;
  dispositivo: string;
}

/** Firma que lleva un abono: cobradoPor (id del empleado) + dispositivo. */
export interface FirmaAbono {
  cobradoPor?: string;
  dispositivo: string;
}

/**
 * Firma de una venta (Lote A6): el empleado identificado estampa su id
 * y el dispositivo; el jefe (o el modo legado sin identidad) no estampa
 * vendedor (ausencia = jefe, D10) pero SÍ el dispositivo — sin él la
 * cola de sync (`contarVentasEnCola`) no sabría qué ventas son de este
 * teléfono en la primera subida.
 */
export function firmaVenta(empleado: { id: string } | null | undefined, dispositivo: string): FirmaVenta {
  return empleado ? { vendedor: empleado.id, dispositivo } : { dispositivo };
}

/**
 * Firma de un abono (Lote A6): igual que la venta, con `cobradoPor` en
 * vez de `vendedor`. El jefe no estampa cobradoPor (ausencia = jefe).
 */
export function firmaAbono(empleado: { id: string } | null | undefined, dispositivo: string): FirmaAbono {
  return empleado ? { cobradoPor: empleado.id, dispositivo } : { dispositivo };
}

/**
 * Ventas de un empleado (sin anuladas: no cuentan como ventas). Las
 * ventas viejas sin `vendedor` cuentan como del jefe (D10, vía
 * `vendedorDeVenta`). Una pasada lineal O(V): es el filtro de «mis
 * ventas» y de los informes por empleado (A9).
 */
export function ventasDeEmpleado(ventas: Venta[], empleadoId: string): Venta[] {
  return ventas.filter((v) => !v.anulada && vendedorDeVenta(v) === empleadoId);
}

/**
 * «Mis ventas del día» de un empleado: las suyas con fecha local = hoy
 * (por defecto, hoy). Sin anuladas y sin ventas de otros ni totales de
 * la tienda: es lo único que el empleado ve de su día (Corrección 3).
 */
export function ventasDelDiaDe(ventas: Venta[], empleadoId: string, hoy: string = hoyLocal()): Venta[] {
  return ventasDeEmpleado(ventas, empleadoId).filter((v) => fechaLocal(v.fecha) === hoy);
}

/**
 * ¿Se puede activar el modo empleado con esta configuración?
 * Solo si hay un PIN configurado y activo: sin PIN no hay forma de
 * distinguir al dueño del empleado, y cualquiera podría salir del modo.
 */
export function puedeActivarModoEmpleado(cfg: { pinActivo?: boolean; pin?: string }): boolean {
  return Boolean(cfg.pinActivo && cfg.pin);
}
