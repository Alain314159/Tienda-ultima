/**
 * Guarda anti-vacío compartida por las dos copias locales automáticas
 * (snapshot `backupAuto` en IndexedDB y autosave a carpeta).
 *
 * Un snapshot con TODAS las tablas de datos vacías es legítimo en una
 * tienda recién creada, pero si la tienda ya está configurada huele a
 * pérdida de datos (detector H-E1): guardarlo encima de la última copia
 * buena borraría la única copia que queda. Por eso ninguna de las dos
 * vías automáticas sobrescribe con un vacío si hay tienda configurada.
 *
 * Módulo puro (sin Dexie ni Pinia) para que `services/autosave.ts` pueda
 * usarlo sin importar el store de backup (ciclo de imports).
 */
import type { Respaldo } from '../types';

/** Tablas de datos de un respaldo (sin cfg ni asientos: los asientos no se exportan). */
export const TABLAS_DATOS_RESPALDO: (keyof Respaldo)[] = [
  'productos',
  'lotes',
  'ventas',
  'compras',
  'ajustes',
  'arqueos',
  'movCaja',
  'cierres',
  'capital',
  'retiros',
  'socios',
  'distribuciones',
  'gastos',
  'pasivos',
  'auditorias',
  'turnos',
  'fiados',
  'clientes',
  'empleados',
  'dispositivos',
  'miembros',
  'avisos',
];

/** ¿El respaldo trae TODAS las tablas de datos vacías (o ausentes)? */
export function respaldoSinDatos(data: Partial<Respaldo> | Record<string, unknown>): boolean {
  return TABLAS_DATOS_RESPALDO.every((t) => {
    const v = (data as Record<string, unknown>)[t];
    return !Array.isArray(v) || v.length === 0;
  });
}

/**
 * ¿La cfg dice que hay una tienda configurada? El nombre REAL es
 * `cfg.nombre` (lo escribe Ajustes; el computed `nombreTienda` del store
 * de config lo expone). El campo legacy `cfg.nombreTienda` vale `''` por
 * defecto y nadie lo escribe: mirar solo ese campo dejaba la guarda
 * muerta (mismo bug que H-E1 corrigió en el detector de pérdida). El
 * legacy solo cuenta como respaldo si el campo real viene vacío (cfg
 * vieja importada de antes de que existiera `nombre`).
 */
export function tiendaConfigurada(cfg: unknown): boolean {
  if (!cfg || typeof cfg !== 'object') return false;
  const c = cfg as Record<string, unknown>;
  if (typeof c.nombre === 'string' && c.nombre.trim() !== '') return true;
  return typeof c.nombreTienda === 'string' && c.nombreTienda.trim() !== '';
}

/**
 * Veredicto de la guarda: true si este snapshot NO debe pisar la copia
 * anterior (vacío con tienda configurada).
 */
export function snapshotVacioPeligroso(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return respaldoSinDatos(d) && tiendaConfigurada(d.cfg);
}
