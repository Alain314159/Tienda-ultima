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
 * Solo Ventas; el resto (Dashboard, Compras, Inventario, Caja,
 * Turnos y empleados, Resúmenes, Fiados, Clientes) queda bloqueado.
 * (C-P7, lote r15: SECCIONES_EMPLEADO borrada, 0 usos; la única
 * sección permitida es 'ventas' y ya la expresa esta función.)
 */
export function rutaPermitidaEnModoEmpleado(nombreRuta: string | undefined | null): boolean {
  return nombreRuta === 'ventas';
}

/**
 * ¿Se puede activar el modo empleado con esta configuración?
 * Solo si hay un PIN configurado y activo: sin PIN no hay forma de
 * distinguir al dueño del empleado, y cualquiera podría salir del modo.
 */
export function puedeActivarModoEmpleado(cfg: { pinActivo?: boolean; pin?: string }): boolean {
  return Boolean(cfg.pinActivo && cfg.pin);
}
