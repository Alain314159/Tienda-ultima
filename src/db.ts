/**
 * Esquema de la base de datos local (Dexie / IndexedDB).
 * Fuente única de verdad de la persistencia.
 */
import Dexie, { type Table } from 'dexie';
import type {
  Producto,
  Lote,
  Venta,
  Compra,
  Ajuste,
  Arqueo,
  MovCaja,
  Asiento,
  Cierre,
  MovCapital,
  Retiro,
  Socio,
  Distribucion,
  Gasto,
  Turno,
  Fiado,
  Cliente,
  Pasivo,
} from './types';
import type { Cambio, Descarte, RegistroSync } from './sync/tipos';
import type { Empleado, DispositivoEquipo, Miembro, Aviso } from './types/empleado';
import { instalarSeguimiento } from './sync/seguimiento';
import { congelarIdentidadTiendaCargada } from './services/registroTiendas';

/** Registro clave/valor de configuración. */
export interface RegistroConfig {
  key: string;
  value: unknown;
  fecha?: string;
  nombre?: string;
  /** Hash estable del contenido (dedup del snapshot `backupAuto`). */
  hash?: string;
}

/**
 * Esquema Dexie por versión, compuesto como base + overrides (4.5).
 *
 * Dexie exige el esquema COMPLETO en cada versión, pero antes cada versión
 * re-listaba las 20 tablas a mano (las v6-10 eran copias casi idénticas) y
 * un índice añadido había que repetirlo en todas las posteriores — así se
 * coló el bug silencioso de la v8 (un índice que faltaba en una versión).
 * Ahora cada versión es la anterior + solo lo que cambia.
 *
 * CONTRATO: el esquema EFECTIVO de cada versión es idéntico al anterior
 * (mismo conjunto de tablas e índices por versión); las migraciones
 * v1→v10 deben seguir siendo las mismas, la v11 solo añade
 * `tgQueue: null` (borra el store), la v12 solo añade la tabla
 * `turnos`, la v13 solo añade la tabla `fiados`, la v14 solo añade la
 * tabla `clientes` (y el índice `clienteId` en fiados), la v15 solo
 * añade las tablas `empleados`, `dispositivos`, `miembros` y `avisos`
 * (sistema de cuentas / equipo, Lote A1a) y la v16 solo añade la tabla
 * `devoluciones`. La v17 solo borra la tabla `devoluciones`
 * (`devoluciones: null`): la sección Devoluciones se eliminó por orden
 * de Alain el 2026-12-07 — devolver es anular la venta o el producto
 * con motivo «Devolución del cliente» — y la tabla ya no tiene quién
 * la escriba. Lo verifica
 * tests/db-esquema.test.js, que compara cada versión contra el esquema
 * literal que había antes de la composición.
 */
// `null` borra el object store (Dexie): omitir una tabla del esquema NO
// la borra, el store vacío sigue existiendo.
type EsquemaDexie = Record<string, string | null>;

/** Versión 1: esquema inicial. */
const ESQUEMA_V1: EsquemaDexie = {
  productos: 'id, nombre, archivado',
  lotes: 'id, productoId, compraId, fecha',
  ventas: 'id, fecha, anulada',
  compras: 'id, productoId, fecha',
  ajustes: 'id, productoId, fecha',
  arqueos: 'id, fecha',
  movCaja: 'id, fecha, tipo',
  cierres: 'id, fechaCierre',
  capital: 'id, fecha',
  retiros: 'id, fecha',
  socios: 'id, nombre, aporte, porcentaje, fecha, activo',
  distribuciones: 'id, fecha, montoTotal, socioId, monto, concepto',
  config: 'key',
};

/** Versión 2: agrega gastos operativos. */
const ESQUEMA_V2: EsquemaDexie = { ...ESQUEMA_V1, gastos: 'id, fecha, categoria' };

/** Versión 3: agrega libro diario. */
const ESQUEMA_V3: EsquemaDexie = {
  ...ESQUEMA_V2,
  asientos: 'id, fecha, refTipo, refId, cuentaDebe, cuentaHaber',
};

/** Versión 4: agrega pasivos (deudas). */
const ESQUEMA_V4: EsquemaDexie = {
  ...ESQUEMA_V3,
  pasivos: 'id, fecha, acreedor, pagado, vencimiento',
};

/** Versión 5: auditorías físicas. */
const ESQUEMA_V5: EsquemaDexie = {
  ...ESQUEMA_V4,
  auditorias: 'id, fechaInicio, estado',
};

/** Versión 6: índices compuestos para consultas rápidas. */
const ESQUEMA_V6: EsquemaDexie = {
  ...ESQUEMA_V5,
  productos: 'id, nombre, archivado, [archivado+nombre]',
  lotes: 'id, productoId, compraId, fecha, [productoId+fecha]',
  ventas: 'id, fecha, anulada, [anulada+fecha]',
  compras: 'id, productoId, fecha, [productoId+fecha]',
  ajustes: 'id, productoId, fecha, [productoId+fecha]',
  movCaja: 'id, fecha, tipo, [tipo+fecha]',
  capital: 'id, fecha, socioId',
  gastos: 'id, fecha, categoria, [categoria+fecha]',
};

/** Versión 7: cola de backups pendientes. */
const ESQUEMA_V7: EsquemaDexie = { ...ESQUEMA_V6, tgQueue: 'id, estado, ts' };

/**
 * Versión 8: indexar 'motivo' en la cola de backups — los
 * where('motivo').equals('auto') de la cola/backupAuto reventaban con
 * SchemaError (motivo no era índice) y los try/catch lo tragaban en
 * silencio: la anti-acumulación de backups 'auto' en cola estaba muerta.
 */
const ESQUEMA_V8: EsquemaDexie = { ...ESQUEMA_V7, tgQueue: 'id, estado, ts, motivo' };

/**
 * Versión 9: sincronización entre dispositivos.
 * - cambios: registro de altas, modificaciones y borrados (lápidas) que
 *   alimenta la nube y el WiFi directo. `++id` da el orden y el cursor;
 *   `propagar` separa lo nacido aquí (1) de lo aplicado desde fuera (0).
 * - descartes: versión local que pierde un conflicto, para poder recuperarla.
 * - syncMeta: cursores y estado de los transportes.
 */
const ESQUEMA_V9: EsquemaDexie = {
  ...ESQUEMA_V8,
  cambios: '++id, tabla, registroId, [tabla+registroId], ts, propagar',
  descartes: '++id, tabla, registroId, ts',
  syncMeta: 'clave',
};

/** Quita una tabla del esquema (copia; el original no se toca). */
function sinTabla(esquema: EsquemaDexie, tabla: string): EsquemaDexie {
  const copia = { ...esquema };
  delete copia[tabla];
  return copia;
}

/**
 * Versión 10: elimina la cola de Telegram (tgQueue). Telegram se retiró
 * el 2026-11-27; la sincronización en la nube (Supabase) y por WiFi, más
 * el backup local, sustituyen el respaldo por Telegram.
 *
 * En la práctica la v10 solo la omitió del esquema y el store vacío
 * seguía existiendo en la base (en Dexie omitir una tabla no la borra);
 * la v11 lo borra de verdad.
 */
const ESQUEMA_V10: EsquemaDexie = sinTabla(ESQUEMA_V9, 'tgQueue');

/**
 * Versión 11: borra de verdad la cola de Telegram (tgQueue). La v10 la
 * omitió del esquema, pero en Dexie omitir una tabla NO borra el object
 * store: el store vacío seguía existiendo. `tgQueue: null` lo elimina.
 * Nada más cambia: el resto del esquema es idéntico al de la v10.
 */
const ESQUEMA_V11: EsquemaDexie = { ...ESQUEMA_V10, tgQueue: null };

/**
 * Versión 12: agrega la tabla de turnos de venta (cuadre por turno).
 * Nada más cambia: el resto del esquema es idéntico al de la v11.
 * Los turnos SÍ se sincronizan (están en TABLAS_SINCRONIZABLES desde que
 * el usuario pidió que todo viajara) y NO generan movimientos de caja ni
 * asientos al cerrarse, así el cierre de período no los vuelve a contar.
 */
const ESQUEMA_V12: EsquemaDexie = {
  ...ESQUEMA_V11,
  turnos: 'id, fechaApertura, estado, [estado+fechaApertura]',
};

/**
 * Versión 13: agrega la tabla de fiados (ventas a crédito / por cobrar).
 * Nada más cambia: el resto del esquema es idéntico al de la v12.
 * Los fiados SÍ se sincronizan y SÍ generan asientos sus abonos (debe
 * Caja, haber Cuentas por cobrar); la venta fiada ya debitaba Cuentas
 * por cobrar desde la oleada P0-2. El índice compuesto [estado+fechaVenta]
 * alimenta la lista de pendientes; `ventaId` localiza el fiado de una
 * venta (anulación) y `cliente` la búsqueda por nombre.
 */
const ESQUEMA_V13: EsquemaDexie = {
  ...ESQUEMA_V12,
  fiados: 'id, ventaId, cliente, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]',
};

/**
 * Versión 14: agrega la tabla de clientes (directorio de deudores,
 * falta #1 del análisis de mercado) y el índice `clienteId` en fiados.
 * Nada más cambia: el resto del esquema es idéntico al de la v13.
 * Los clientes NO se sincronizan (aún): el directorio es local a este
 * teléfono; los fiados SÍ viajan y su `clienteId` es solo un enlace
 * local (el nombre `cliente` sigue siendo la fuente de verdad al
 * mostrar el fiado en otro dispositivo).
 */
const ESQUEMA_V14: EsquemaDexie = {
  ...ESQUEMA_V13,
  clientes: 'id, nombre, creadoEn',
  fiados: 'id, ventaId, cliente, clienteId, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]',
};

/**
 * Versión 15: agrega las tablas del sistema de cuentas / equipo (Lote A1a).
 * Nada más cambia: el resto del esquema es idéntico al de la v14.
 * Las 4 tablas SÍ se sincronizan (están en TABLAS_SINCRONIZABLES):
 * - `empleados`: empleados creados por el jefe (nombre, PIN hasheado con
 *   PBKDF2 —nunca en claro—, activo/revocado, fecha de revocación,
 *   caducidad de credencial). Solo el jefe la escribe.
 * - `dispositivos`: teléfonos de la tienda (nombre que le puso el jefe,
 *   rol jefe/empleado, empleado ligado, última vez visto, versión de la
 *   app). El `id` es la marca de dispositivo de `sync/seguimiento.ts`
 *   (`seguimiento.idDispositivo`, localStorage `tp_dispositivo`): la
 *   misma que ya usan `cambios` y `FilaRemota`.
 * - `miembros`: membresía local del empleado (empleado, id de cuenta
 *   Supabase —null si sin cuenta—, rol empleado, activo, fecha de alta).
 *   Espejo local de `miembros_tienda` del servidor (Lote A3).
 * - `avisos`: avisos de una vía del jefe al empleado (texto, destinatario,
 *   leído, fecha) con acuse de lectura (D7: sincronizable).
 * Índices: `empleados` por nombre (lista de Equipo); `dispositivos`
 * por rol y empleado ligado; `miembros` por empleado y cuenta;
 * `avisos` por destinatario y fecha (la lista de avisos pendientes de
 * un empleado se filtra en JS por `leido`).
 * OJO: los booleanos (`activo`, `leido`) NO se indexan: IndexedDB no
 * acepta booleanos como clave (la consulta revienta con DataError y
 * la escritura deja el índice vacío en silencio). El `ventas.anulada`
 * que ya existe tiene ese mismo problema latente —la app nunca lo
 * consulta por índice, filtra en JS—, así que aquí no se repite.
 */
const ESQUEMA_V15: EsquemaDexie = {
  ...ESQUEMA_V14,
  empleados: 'id, nombre',
  dispositivos: 'id, rol, empleadoId, ultimaVezVisto',
  miembros: 'id, empleadoId, authUserId',
  avisos: 'id, destinatarioEmpleadoId, fecha',
};

/**
 * Versión 16: agrega la tabla de devoluciones (falta #1 del segundo
 * informe de mercado, lote N3). Nada más cambia: el resto del esquema
 * es idéntico al de la v15. El índice compuesto [ventaId+fecha] alimenta
 * el historial de devoluciones de una venta. Las devoluciones NO se
 * sincronizan (como los clientes): son locales a este teléfono; la
 * venta SÍ viaja con su `estadoDevolucion` y el movCaja de salida
 * también viaja (ver Devolucion en types/index.ts).
 */
const ESQUEMA_V16: EsquemaDexie = {
  ...ESQUEMA_V15,
  devoluciones: 'id, ventaId, fecha, [ventaId+fecha]',
};

/**
 * Versión 17: borra la tabla de devoluciones (`devoluciones: null`).
 * Nada más cambia: el resto del esquema es idéntico al de la v16.
 * La sección Devoluciones se eliminó por orden de Alain el 2026-12-07
 * (devolver = anular con motivo «Devolución del cliente») y la tabla
 * ya no tiene quién la escriba; una base v16 abre en v17 y el store
 * desaparece con sus filas (los datos de las demás tablas sobreviven).
 * La v16 se conserva tal cual: quien actualice desde una v15 pasa por
 * ella y luego a la v17, en orden.
 */
const ESQUEMA_V17: EsquemaDexie = {
  ...ESQUEMA_V16,
  devoluciones: null,
};

/** Esquema efectivo por versión (exportado para tests/db-esquema.test.js). */
export const ESQUEMAS_POR_VERSION: Record<number, EsquemaDexie> = {
  1: ESQUEMA_V1,
  2: ESQUEMA_V2,
  3: ESQUEMA_V3,
  4: ESQUEMA_V4,
  5: ESQUEMA_V5,
  6: ESQUEMA_V6,
  7: ESQUEMA_V7,
  8: ESQUEMA_V8,
  9: ESQUEMA_V9,
  10: ESQUEMA_V10,
  11: ESQUEMA_V11,
  12: ESQUEMA_V12,
  13: ESQUEMA_V13,
  14: ESQUEMA_V14,
  15: ESQUEMA_V15,
  16: ESQUEMA_V16,
  17: ESQUEMA_V17,
};

/**
 * Versión actual del esquema (W-P8): la mayor de ESQUEMAS_POR_VERSION.
 * Es la versión que llevan los respaldos que exporta la app y el tope que
 * acepta `validarEsquema`: un respaldo de una versión FUTURA se rechaza,
 * porque sus tablas o campos nuevos se perderían en silencio al importar.
 * Al subir el esquema, esta constante sube sola con la tabla.
 */
export const VERSION_RESPALDO = Math.max(...Object.keys(ESQUEMAS_POR_VERSION).map(Number));

export class TiendaProDB extends Dexie {
  productos!: Table<Producto, string>;
  lotes!: Table<Lote, string>;
  ventas!: Table<Venta, string>;
  compras!: Table<Compra, string>;
  ajustes!: Table<Ajuste, string>;
  arqueos!: Table<Arqueo, string>;
  movCaja!: Table<MovCaja, string>;
  cierres!: Table<Cierre, string>;
  capital!: Table<MovCapital, string>;
  retiros!: Table<Retiro, string>;
  socios!: Table<Socio, string>;
  distribuciones!: Table<Distribucion, string>;
  gastos!: Table<Gasto, string>;
  asientos!: Table<Asiento, string>;
  /** Cuentas por pagar a proveedores y gastos recurrentes (v4, revive 2026-12-24). */
  pasivos!: Table<Pasivo, string>;
  auditorias!: Table<Record<string, unknown>, string>;
  turnos!: Table<Turno, string>;
  fiados!: Table<Fiado, string>;
  clientes!: Table<Cliente, string>;
  empleados!: Table<Empleado, string>;
  dispositivos!: Table<DispositivoEquipo, string>;
  miembros!: Table<Miembro, string>;
  avisos!: Table<Aviso, string>;
  config!: Table<RegistroConfig, string>;
  cambios!: Table<Cambio, number>;
  descartes!: Table<Descarte, number>;
  syncMeta!: Table<RegistroSync, string>;

  // `nombre` permite abrir una segunda base en los tests (dos "dispositivos").
  constructor(nombre = 'TiendaProDB') {
    super(nombre);
    this._definirVersiones();
  }

  private _definirVersiones(): void {
    for (const [version, esquema] of Object.entries(ESQUEMAS_POR_VERSION)) {
      this.version(Number(version)).stores(esquema);
    }
  }
}

/**
 * Tienda de esta carga (multi-tienda, P1-1): la identidad se congela
 * aquí, junto a la base y de la misma lectura del registro, y todo lo
 * demás (export, importación, restauración, WiFi, nube, tiempo real,
 * claves locales) deriva de ella. Si otra pestaña cambia de tienda,
 * esta sigue en la suya hasta recargar.
 */
export const tiendaCargadaDb = congelarIdentidadTiendaCargada();

/**
 * Singleton sobre la base de la tienda cargada: el registro se lee
 * síncrono de localStorage antes de construir, así los stores nacen
 * sobre la base correcta y cambiar de tienda es recargar. Sin
 * registro o con registro corrupto, la cargada es la principal y la
 * base es `TiendaProDB`, la de siempre, sin copiar ni una fila.
 */
export const db = new TiendaProDB(tiendaCargadaDb.dbNombre);

/**
 * H-P4: IndexedDB multi-pestaña. Sin esto, una pestaña vieja (PWA sin
 * actualizar) bloqueaba la apertura con la versión nueva sin mensaje y la
 * app se quedaba colgada en el splash/carga sin explicación.
 * - `blocked` (pestaña NUEVA: su apertura está bloqueada por la vieja):
 *   avisa con el evento `db:blocked` (lo muestra App.vue: «cierra la
 *   otra pestaña»).
 * - `versionchange` (pestaña VIEJA: otra pide subir de versión): se
 *   cierra la conexión para no bloquear la actualización (Dexie reabre
 *   sola en la próxima operación) y se avisa con `db:versionchange`
 *   para que el usuario recargue y coja el código nuevo.
 * Los avisos viven en App.vue (misma región que H-E1/H-E2, en flujo
 * normal: un banner fijo abajo taparía botones, lección del fix E2E).
 */
db.on('blocked', () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('db:blocked'));
});
db.on('versionchange', () => {
  try {
    db.close();
  } catch {
    // Best-effort: si no se puede cerrar, el aviso sigue valiendo.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('db:versionchange'));
});

/** Seguimiento de cambios de la base activa (ver sync/seguimiento.ts). */
export const seguimiento = instalarSeguimiento(db);

// Exponer db en window para debugging (útil con Eruda/F12). SOLO en
// desarrollo: en producción exponer la BD entera en window es regalar el
// acceso a toda la contabilidad a cualquier script inyectado (mismo
// criterio que window.__app en main.ts).
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).db = db;
}
