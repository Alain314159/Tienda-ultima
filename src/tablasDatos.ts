/**
 * Lista ÚNICA de tablas de datos: qué viaja por sincronización y qué
 * entra en un respaldo.
 *
 * Antes esta lista estaba escrita a mano en 5–8 sitios (sync, respaldo
 * automático, importar, validar, exportar, avisos de tablas ausentes,
 * nombres de descartes) y ya había divergido en silencio. Ahora todos
 * esos sitios derivan de `TABLAS_DATOS` y nadie más enumera las tablas.
 *
 * INTEGRACIÓN (tablas muertas): para retirar una tabla de la
 * sincronización y/o del respaldo basta cambiar AQUÍ, en su entrada,
 * `sincronizable: false` y/o `respaldable: false`. Con eso deja de
 * viajar (seguimiento, motor, validación de fila remota), deja de
 * exportarse, de importarse, de validarse como parte del respaldo y de
 * contar para el aviso de tablas ausentes y el detector de respaldo
 * vacío. La tabla Dexie se conserva (compatibilidad con datos viejos):
 * su esquema vive en `src/db.ts` y no se toca desde aquí. Un respaldo
 * viejo que traiga la tabla se importa ignorándola (no se restaura ni
 * se borra lo local), igual que hoy pasa con `devoluciones`.
 *
 * No están aquí las tablas que no son datos del negocio: `config`
 * (ajustes y PIN del teléfono), `asientos` (libro diario, se
 * reconstruye desde sus tablas fuente), `cambios`, `descartes` y
 * `syncMeta` (registro de transporte de la sincronización).
 */

export interface DefinicionTablaDatos {
  nombre: string;
  /** Nombre legible para listados (descartes, avisos). */
  etiqueta: string;
  /** Viaja entre dispositivos (nube y WiFi) y tiene seguimiento local. */
  sincronizable: boolean;
  /** Entra en el respaldo: se exporta, se importa y se valida. */
  respaldable: boolean;
  /**
   * Tabla del sistema de cuentas jefe/empleados (ADR-0009/0013). Con la
   * llave apagada (ADR-0015) no sale del teléfono ni se aplica si llega
   * de otro: exposición innecesaria de hashes de terceros. El
   * seguimiento local la sigue registrando en `cambios`.
   */
  equipo?: boolean;
}

/**
 * Las 22 tablas de datos, en el orden histórico de
 * `TABLAS_SINCRONIZABLES` (el orden importa: es el orden en que el
 * motor recorre las tablas y el de los cursores guardados).
 *
 * v15 (sistema de cuentas / equipo): viajan también `empleados`,
 * `dispositivos`, `miembros` y `avisos`. Los PIN de empleado viajan
 * como hash PBKDF2 (nunca en claro); el PIN del jefe no viaja nunca.
 * En el respaldo, `empleados` va sin hashes (ver exportar.ts).
 *
 * Oleada 1 (2026-12-15), punto 2: `clientes` viaja (antes era
 * directorio local y el fiado llegaba al segundo teléfono sin teléfono,
 * límite ni notas). El motor fusiona por nombre normalizado al aplicar.
 */
export const TABLAS_DATOS = [
  { nombre: 'productos', etiqueta: 'Productos', sincronizable: true, respaldable: true },
  { nombre: 'lotes', etiqueta: 'Lotes', sincronizable: true, respaldable: true },
  { nombre: 'ventas', etiqueta: 'Ventas', sincronizable: true, respaldable: true },
  { nombre: 'compras', etiqueta: 'Compras', sincronizable: true, respaldable: true },
  { nombre: 'ajustes', etiqueta: 'Ajustes de stock', sincronizable: true, respaldable: true },
  { nombre: 'arqueos', etiqueta: 'Arqueos', sincronizable: true, respaldable: true },
  { nombre: 'movCaja', etiqueta: 'Movimientos de caja', sincronizable: true, respaldable: true },
  { nombre: 'cierres', etiqueta: 'Cierres de caja', sincronizable: true, respaldable: true },
  { nombre: 'capital', etiqueta: 'Aportes de capital', sincronizable: true, respaldable: true },
  { nombre: 'retiros', etiqueta: 'Retiros', sincronizable: true, respaldable: true },
  { nombre: 'socios', etiqueta: 'Socios', sincronizable: true, respaldable: true },
  { nombre: 'distribuciones', etiqueta: 'Distribuciones', sincronizable: true, respaldable: true },
  { nombre: 'gastos', etiqueta: 'Gastos', sincronizable: true, respaldable: true },
  // Oleada calma 2026-12-24: `pasivos` revive como cuentas por pagar a
  // proveedores + gastos recurrentes (existía desde la v4, dormida desde
  // el recorte del 2026-12-22 por falta de escritor). Sincroniza y se
  // respalda como el resto; su frontera vive en schemas/frontera.ts.
  { nombre: 'pasivos', etiqueta: 'Deudas y gastos fijos', sincronizable: true, respaldable: true },
  { nombre: 'auditorias', etiqueta: 'Auditorías', sincronizable: false, respaldable: false },
  { nombre: 'turnos', etiqueta: 'Turnos', sincronizable: true, respaldable: true },
  { nombre: 'fiados', etiqueta: 'Fiados', sincronizable: true, respaldable: true },
  { nombre: 'clientes', etiqueta: 'Clientes', sincronizable: true, respaldable: true },
  { nombre: 'empleados', etiqueta: 'Empleados', sincronizable: true, respaldable: true, equipo: true },
  { nombre: 'dispositivos', etiqueta: 'Dispositivos', sincronizable: true, respaldable: true, equipo: true },
  { nombre: 'miembros', etiqueta: 'Miembros', sincronizable: true, respaldable: true, equipo: true },
  { nombre: 'avisos', etiqueta: 'Avisos', sincronizable: true, respaldable: true, equipo: true },
] as const satisfies readonly DefinicionTablaDatos[];

type Definicion = (typeof TABLAS_DATOS)[number];

/** Nombre de cualquier tabla de datos. */
export type NombreTablaDatos = Definicion['nombre'];

/** Tablas que viajan entre dispositivos, en orden de recorrido. */
export type TablaSincronizable = Extract<Definicion, { sincronizable: true }>['nombre'];
export const TABLAS_SINCRONIZABLES: readonly TablaSincronizable[] = TABLAS_DATOS.filter(
  (t): t is Extract<Definicion, { sincronizable: true }> => t.sincronizable
).map((t) => t.nombre);

/** Tablas que entran en un respaldo (exportar/importar/validar). */
export type TablaRespaldable = Extract<Definicion, { respaldable: true }>['nombre'];
export const TABLAS_RESPALDABLES: readonly TablaRespaldable[] = TABLAS_DATOS.filter(
  (t): t is Extract<Definicion, { respaldable: true }> => t.respaldable
).map((t) => t.nombre);

/** Tablas retiradas del respaldo: sus filas locales no viajan (ver exportar.ts). */
export const TABLAS_NO_RESPALDABLES = TABLAS_DATOS.filter((t) => !t.respaldable);

/** Tablas del sistema de cuentas jefe/empleados. */
export const TABLAS_EQUIPO: ReadonlySet<string> = new Set(
  TABLAS_DATOS.filter((t) => 'equipo' in t && t.equipo).map((t) => t.nombre)
);

/** Nombre legible por tabla, para listados (descartes). */
export const ETIQUETAS_TABLAS: Record<string, string> = Object.fromEntries(
  TABLAS_DATOS.map((t) => [t.nombre, t.etiqueta])
);
