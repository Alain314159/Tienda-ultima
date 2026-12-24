/**
 * Utilidades de importación: construye el resumen previsualizable
 * de un archivo de respaldo antes de reemplazar los datos.
 */
import { useProductosStore } from './useProductosStore';
import { useLotesStore } from './useLotesStore';
import { useVentasStore } from './useVentasStore';
import { useComprasStore } from './useComprasStore';
import { useGastosStore } from './useGastosStore';
import { useSociosStore } from './useSociosStore';
import type { Respaldo } from '../types';
import { TABLAS_RESPALDABLES } from '../tablasDatos';

/**
 * Tablas de DATOS cuyo borrado duele: si la CLAVE no viene en el respaldo
 * (recorte a mano, export viejo parcial), importar BORRA lo que haya en la
 * app para esas tablas. Devuelve las ausentes para avisar ANTES de pisar.
 *
 * Ojo: un `[]` explícito es una decisión ("no traigo ventas"), una clave
 * ausente suele ser un archivo recortado sin darse cuenta — por eso solo
 * cuentan las ausentes.
 *
 * La lista deriva de la única (`src/tablasDatos.ts`, respaldables):
 * clientes y equipo incluidos, porque también se borran al importar si
 * la clave falta y deben nombrarse en el aviso previo.
 */
const TABLAS_DATOS: readonly string[] = TABLAS_RESPALDABLES;

export function tablasAusentes(d: Record<string, unknown> | undefined | null): string[] {
  if (!d || typeof d !== 'object') return [];
  // `pasivos` no cuenta como ausente-que-se-borra: una copia de una
  // versión anterior a «Proveedores y gastos fijos» no trae la clave
  // porque esa versión no la conocía, no porque el dueño decidiera
  // vaciarla. Importarla conserva los proveedores de este teléfono
  // (ver importarData) y el aviso previo lo dice con su conteo.
  return TABLAS_DATOS.filter((t) => t !== 'pasivos' && d[t] === undefined);
}

/** ¿La copia no trae proveedores (versión anterior a esa sección)? */
export function copiaSinPasivos(d: unknown): boolean {
  return !!d && typeof d === 'object' && !('pasivos' in d && d.pasivos !== undefined);
}

/** Conteos actuales por tabla (según stores). */
export function usarStores() {
  return {
    productos: useProductosStore().productos.length,
    lotes: useLotesStore().lotes.length,
    ventas: useVentasStore().ventas.length,
    compras: useComprasStore().compras.length,
    gastos: useGastosStore().gastos.length,
    socios: useSociosStore().socios.length,
  };
}

/** Construye la estructura de previsualización de importación. */
export function crearPreview(d: Respaldo, actuales: ReturnType<typeof usarStores>) {
  type ClavePreview =
    | 'productos'
    | 'lotes'
    | 'ventas'
    | 'compras'
    | 'gastos'
    | 'socios'
    | 'asientos'
    | 'pasivos'
    | 'auditorias'
    | 'fiados';
  const todos: { key: ClavePreview; label: string }[] = [
    { key: 'productos', label: 'Productos' },
    { key: 'lotes', label: 'Lotes' },
    { key: 'ventas', label: 'Ventas' },
    { key: 'compras', label: 'Compras' },
    { key: 'gastos', label: 'Gastos' },
    { key: 'socios', label: 'Socios' },
    { key: 'asientos', label: 'Asientos' },
    { key: 'pasivos', label: 'Proveedores y gastos fijos' },
    { key: 'auditorias', label: 'Auditorías' },
    { key: 'fiados', label: 'Fiados' },
  ];
  // Solo tablas respaldables (lista única): si una se retira del
  // respaldo marcándola en `src/tablasDatos.ts`, deja de contarse en la
  // vista previa aunque un respaldo viejo la traiga. `asientos` se
  // queda: siempre viaja como [] y su conteo es informativo.
  // `pasivos` vuelve a contarse desde la oleada calma 2026-12-24.
  const campos = todos.filter(
    (c) => c.key === 'asientos' || (TABLAS_RESPALDABLES as readonly string[]).includes(c.key)
  );
  const nuevos: Record<string, number> = {};
  campos.forEach((c) => {
    nuevos[c.key] = (d[c.key] || []).length;
  });
  return {
    archivo: d,
    campos,
    actuales,
    nuevos,
    fechaArchivo: d.fecha || null,
    // Multi-tienda: el nombre e id de la tienda dueña de la copia; un
    // respaldo viejo sin identificar es de la principal.
    tiendaArchivo: d.tiendaNombre || (d.cfg && d.cfg.nombre) || '(sin nombre)',
    tiendaId: d.tiendaId || 'principal',
  };
}
