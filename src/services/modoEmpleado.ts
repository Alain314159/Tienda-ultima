/**
 * Reglas del modo empleado (solo vender).
 *
 * Funciones puras (sin Pinia ni router) para poder probarlas sin montar
 * la app: el guard del router y el interruptor de Ajustes usan estas
 * mismas reglas, así no hay dos versiones de la verdad.
 */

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
