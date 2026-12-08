/**
 * Título del documento por ruta (R3 P12, lote FIX-C): el título nunca
 * cambiaba («Tienda Pro» fijo). Cada sección pone su nombre + «Tienda Pro».
 *
 * Función pura para poder probarla sin montar la app; App.vue la usa
 * con `useTitle` de VueUse y el nombre de la ruta actual.
 */

/** Nombre de sección por nombre de ruta (las rutas sin nombre no existen). */
const TITULOS: Record<string, string> = {
  dashboard: 'Inicio',
  ventas: 'Ventas',
  'ventas-abonos': 'Cobrar abonos',
  compras: 'Compras',
  inventario: 'Inventario',
  caja: 'Caja',
  'turnos-empleados': 'Turnos y empleados',
  fiados: 'Fiados',
  clientes: 'Clientes',
  'clientes-detalle': 'Cliente',
  resumenes: 'Resúmenes',
  equipo: 'Equipo',
  'tienda-ahora': 'La tienda ahora mismo',
  'ventas-conflicto': 'Ventas en conflicto',
};

/** Título del documento para una ruta: «Sección · Tienda Pro». */
export function tituloSeccion(nombreRuta: string | null | undefined): string {
  const seccion = (nombreRuta && TITULOS[nombreRuta]) || 'Inicio';
  return seccion + ' · Tienda Pro';
}
