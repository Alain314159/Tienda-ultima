/**
 * Tipos y constantes compartidos por el seguimiento de cambios y el motor de
 * sincronización (nube y WiFi directo).
 */

import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';

/**
 * Tablas de datos que viajan entre dispositivos. `asientos` no viaja: el libro
 * diario se reconstruye en cada teléfono a partir de sus tablas fuente.
 * Tampoco viaja `config` (ajustes y PIN del teléfono).
 *
 * v15 (Lote A1a, sistema de cuentas / equipo): viajan también `empleados`,
 * `dispositivos`, `miembros` y `avisos` (D7). Los PIN de empleado viajan
 * como hash PBKDF2 (nunca en claro); el PIN del jefe no viaja nunca.
 *
 * Oleada 1 (2026-12-15), punto 2: `clientes` VIAJA (antes era directorio
 * local y el fiado llegaba al segundo teléfono sin teléfono, límite ni
 * notas). El motor fusiona por nombre normalizado al aplicar.
 *
 * Oleada 1, punto 6: con las cuentas desactivadas (ADR-0015) las 4
 * tablas de equipo NO viajan (ver TABLAS_EQUIPO y `viajaAhora`): sus
 * `claveHash` no tienen por qué salir del teléfono mientras el sistema
 * duerme. El seguimiento local las sigue registrando en `cambios`.
 *
 * Recorte sin decisión (2026-12-22, QUITAR 1): `pasivos` y `auditorias`
 * salen de sync/validación/respaldo. Ningún flujo las escribe; las
 * tablas Dexie se conservan (filas locales viejas intactas, reversible
 * si se decide conteo físico) y una fila remota de esas tablas que
 * llegue de una versión vieja se ignora como no sincronizable.
 */
export const TABLAS_SINCRONIZABLES = [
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
  'turnos',
  'fiados',
  'clientes',
  'empleados',
  'dispositivos',
  'miembros',
  'avisos',
] as const;

export type TablaSincronizable = (typeof TABLAS_SINCRONIZABLES)[number];

/** Conjunto para comprobar rápido si una tabla viaja. */
export const ES_SYNC: ReadonlySet<string> = new Set<string>(TABLAS_SINCRONIZABLES);

/**
 * Tablas del sistema de cuentas jefe/empleados (ADR-0009/0013). Con la
 * llave apagada (ADR-0015) no salen del teléfono ni se aplican si
 * llegan de otro: exposición innecesaria de hashes de terceros.
 */
export const TABLAS_EQUIPO: ReadonlySet<string> = new Set(['empleados', 'dispositivos', 'miembros', 'avisos']);

/**
 * ¿Viaja esta tabla AHORA, con la llave de cuentas como está? Es la
 * pregunta que hacen los transportes (motor): `ES_SYNC` sigue diciendo
 * qué tablas tienen seguimiento local y esquema de validación.
 * `cuentasActivas` es inyectable solo para tests.
 */
export function viajaAhora(tabla: string, cuentasActivas: boolean = CUENTAS_EMPLEADOS_ACTIVO): boolean {
  if (!ES_SYNC.has(tabla)) return false;
  if (!cuentasActivas && TABLAS_EQUIPO.has(tabla)) return false;
  return true;
}

/** Tablas que viajan ahora, en el orden de TABLAS_SINCRONIZABLES. */
export function tablasQueViajanAhora(cuentasActivas: boolean = CUENTAS_EMPLEADOS_ACTIVO): TablaSincronizable[] {
  return TABLAS_SINCRONIZABLES.filter((t) => viajaAhora(t, cuentasActivas));
}

export type TipoCambio = 'put' | 'delete';

export interface Cambio {
  /** Secuencia autoincremental: da el orden y sirve de cursor a los transportes. */
  id?: number;
  tabla: string;
  registroId: string;
  tipo: TipoCambio;
  /** Marca lógica del dispositivo que hizo el cambio (ms); 0 = edad desconocida. */
  ts: number;
  dispositivo: string;
  /** 1 si nació en este dispositivo (hay que propagarlo); 0 si llegó de otro. */
  propagar: number;
  /** De dónde llegó si no nació aquí (`wifi`, `nube`): así no vuelve al mismo sitio. */
  origen?: string;
}

/** Versión local que pierde contra una remota más nueva: se guarda para poder recuperarla. */
export interface Descarte {
  id?: number;
  tabla: string;
  registroId: string;
  ts: number;
  origen: string;
  motivo: string;
  datos: unknown;
}

/** Registro clave/valor del estado de sincronización (cursores). */
export interface RegistroSync {
  clave: string;
  value: unknown;
}

/** Fila tal como viaja entre dos dispositivos o con la nube. */
export interface FilaRemota {
  tabla: string;
  id: string;
  datos: Record<string, unknown> | null;
  borrado: boolean;
  ts: number;
  dispositivo: string;
}
