/**
 * Llaves de funciones desactivadas en el código (sin interruptor en
 * Ajustes: solo se reactivan tocando este archivo).
 *
 * CUENTAS_EMPLEADOS_ACTIVO — sistema de cuentas jefe/empleados
 * (ADR-0009 y ADR-0013), desactivado por orden de Alain el
 * 2026-12-14 (ver ADR-0015). Con la llave apagada:
 *
 * - No se muestra nada de empleados ni de cuentas: sin sección
 *   Equipo, sin «Turnos y empleados», sin «La tienda ahora mismo»,
 *   sin ventas en conflicto, sin avisos del jefe y sin formulario
 *   de empleado en «Nube y sincronización» (antes «Nube y cuenta»).
 * - Las rutas /equipo, /turnos-empleados, /tienda-ahora y
 *   /ventas/abonos no se registran (caen al Dashboard).
 * - Ninguna sesión de empleado puede activarse: ni el login directo
 *   ni la sesión guardada de un teléfono que ya la tenía, ni el
 *   modo empleado legado (`cfg.modoEmpleado` se ignora).
 * - La app es de un solo usuario: los datos se sincronizan con la
 *   cuenta de Google (Supabase) y por WiFi, como antes de las
 *   cuentas.
 *
 * El código de empleados y cuentas NO se borró: stores, servicios,
 * vistas y sync siguen en el repo, solo inalcanzables desde la UI,
 * y sus tests siguen corriendo con la llave encendida (mock). Para
 * retomarlo: poner esta constante en `true` y seguir la guía de
 * ADR-0015 (reactivar también el job e2e de cuentas en CI).
 */
export const CUENTAS_EMPLEADOS_ACTIVO = false;
