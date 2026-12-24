/**
 * Lista ÚNICA de campos de configuración (`cfg`): tipo, valor por
 * defecto y si el campo puede entrar desde un respaldo importado.
 *
 * Antes la lista vivía en tres sitios (interfaz `Config`, valores por
 * defecto de `useConfigStore` y saneado de `sanearCfg.ts`) y ya había
 * divergido: `reciboActivo` y `escanerCodigoActivo` existían en tipo y
 * defectos pero no en el saneado, así que importar un respaldo los
 * descartaba en silencio como «desconocidos». Ahora los defectos y el
 * saneado derivan de esta tabla: añadir un ajuste es añadir una fila
 * aquí (y su campo en la interfaz `Config`).
 */
import type { Config } from './types/config';
import { inicioDiaLocal } from './utils/fecha';

export type TipoCampoCfg = 'texto' | 'numero' | 'booleano' | 'fecha' | 'hora' | 'arregloTexto' | 'enum';

export interface DefinicionCampoCfg {
  clave: keyof Config & string;
  tipo: TipoCampoCfg;
  /**
   * Valor por defecto al crear la configuración. Función si depende del
   * momento de creación. Sin `defecto`, el campo nace ausente (opcional).
   */
  defecto?: unknown | (() => unknown);
  /** Texto: longitud máxima aceptada al importar. */
  maxTexto?: number;
  /** Número: rango aceptado al importar (sin tope = sin límite). */
  minNumero?: number;
  maxNumero?: number;
  /** Enum: valores aceptados. */
  valores?: readonly string[];
  /**
   * ¿Puede entrar desde un respaldo importado? Por defecto sí. El PIN y
   * su interruptor nunca: un archivo manipulado no puede fijar un PIN
   * conocido ni desactivar el PIN de este teléfono. `modoEmpleado`
   * tampoco: es estado del dispositivo, no un ajuste que viaje (si un
   * respaldo lo trajera en true y el teléfono que importa no tiene PIN,
   * cualquiera podría salir del modo sin ser el dueño).
   */
  importable?: boolean;
  /** ¿Se excluye al exportar un respaldo? Solo el PIN y su interruptor. */
  nuncaEnRespaldo?: boolean;
  /** Aviso exacto si el valor importado no vale (por defecto, según tipo). */
  mensajeInvalido?: string;
}

export const CAMPOS_CFG: readonly DefinicionCampoCfg[] = [
  // Personalización
  { clave: 'nombre', tipo: 'texto', defecto: 'Tienda Pro', maxTexto: 120 },
  // Automático por defecto en instalaciones nuevas: sigue el tema
  // claro/oscuro del teléfono. Quien ya eligió claro u oscuro lo
  // conserva (su valor guardado manda); en Ajustes → Pantalla se
  // puede fijar o volver a Automático cuando quiera.
  { clave: 'tema', tipo: 'enum', defecto: 'auto', valores: ['light', 'dark', 'auto'] },
  {
    clave: 'fontScale',
    tipo: 'numero',
    defecto: 1,
    minNumero: 1,
    maxNumero: 2,
    mensajeInvalido: 'Ajuste "fontScale" ignorado (debe ser entre 1 y 2)',
  },
  // Seguridad
  { clave: 'pin', tipo: 'texto', defecto: '', importable: false, nuncaEnRespaldo: true },
  { clave: 'pinActivo', tipo: 'booleano', defecto: false, importable: false, nuncaEnRespaldo: true },
  // Finanzas
  { clave: 'capitalInicial', tipo: 'numero', defecto: 0, minNumero: 0 },
  {
    // El primer período arranca a MEDIANOCHE local del día de alta: los
    // registros guardan fecha local-mediodía y un arranque con hora
    // exacta los dejaba fuera de los totales del período.
    clave: 'periodoInicio',
    tipo: 'fecha',
    defecto: () => inicioDiaLocal(new Date()).toISOString(),
  },
  // Comportamiento (interruptores apagados por defecto salvo búsqueda)
  { clave: 'busquedaGlobalActiva', tipo: 'booleano', defecto: true },
  { clave: 'calcBilletesActiva', tipo: 'booleano', defecto: false },
  // Recibo digital por venta: apagado por defecto (decisión de Alain).
  { clave: 'reciboActivo', tipo: 'booleano', defecto: false },
  // Sin escáner de código de barras (ADR-0017): `escanerCodigoActivo`
  // ya no es un campo; un cfg viejo que lo traiga se ignora en silencio
  // al importar (ver sanearCfg).
  { clave: 'turnosActivos', tipo: 'booleano', defecto: false },
  { clave: 'modoEmpleado', tipo: 'booleano', defecto: false, importable: false },
  // Notificaciones
  { clave: 'notifActivo', tipo: 'booleano', defecto: false },
  { clave: 'horaArqueo', tipo: 'hora', defecto: '' },
  // Deuda sin vencimiento: avisar a los 30 días de la venta; 0 lo apaga.
  { clave: 'diasAvisoFiadoSinVencimiento', tipo: 'numero', defecto: 30, minNumero: 0, maxNumero: 3650 },
  // Umbrales
  { clave: 'umbralDiasCierre', tipo: 'numero', defecto: 30, minNumero: 0, maxNumero: 3650 },
  { clave: 'umbralMermasSemana', tipo: 'numero', defecto: 3, minNumero: 0, maxNumero: 365 },
  { clave: 'umbralFaltantesMes', tipo: 'numero', defecto: 2, minNumero: 0, maxNumero: 365 },
  { clave: 'umbralSobrantesMes', tipo: 'numero', defecto: 2, minNumero: 0, maxNumero: 365 },
  { clave: 'umbralBackupDias', tipo: 'numero', defecto: 7, minNumero: 0, maxNumero: 3650 },
  { clave: 'umbralSinMovimientoDias', tipo: 'numero', defecto: 60, minNumero: 0, maxNumero: 3650 },
  {
    clave: 'umbralDescuentoPct',
    tipo: 'numero',
    defecto: 20,
    minNumero: 0,
    maxNumero: 100,
    mensajeInvalido: 'Ajuste "umbralDescuentoPct" ignorado (debe ser entre 0 y 100)',
  },
  { clave: 'stockMinDefault', tipo: 'numero', defecto: 5, minNumero: 0, maxNumero: 100000 },
  // Estado
  { clave: 'anomaliasDescartadas', tipo: 'arregloTexto', defecto: [] },
  { clave: 'productosAvisados', tipo: 'arregloTexto', defecto: [] },
  // Tienda. Contacto VACÍO por defecto, a propósito: la demo pública no
  // puede traer precargados los datos reales de contacto de nadie.
  { clave: 'nombreTienda', tipo: 'texto', defecto: '', maxTexto: 120 },
  { clave: 'contactoDireccion', tipo: 'texto', defecto: '', maxTexto: 500 },
  { clave: 'contactoTelefonos', tipo: 'texto', defecto: '', maxTexto: 200 },
  { clave: 'contactoGrupoWa', tipo: 'texto', defecto: '', maxTexto: 500 },
  // UI
  { clave: 'tutorialVisto', tipo: 'booleano', defecto: false },
  { clave: 'mostrarSplash', tipo: 'booleano', defecto: true },
  // Gráficos
  { clave: 'graficoVista', tipo: 'enum', defecto: 'mes', valores: ['dia', 'semana', 'mes'] },
  { clave: 'graficoProdPeriodo', tipo: 'enum', defecto: 'mes', valores: ['dia', 'semana', 'mes'] },
  { clave: 'graficoProdTipo', tipo: 'enum', defecto: 'vendidos', valores: ['vendidos', 'margen'] },
  // Modo seguro
  { clave: 'safeMode', tipo: 'booleano', defecto: false },
  // Marcas de última vez (opcionales: nacen ausentes)
  { clave: 'ultimoExport', tipo: 'fecha' },
  // Marca de ESTE teléfono: la copia fuera vive en db.config (motor,
  // services/copiaFuera). En cfg solo queda el campo histórico; no se
  // importa ni viaja en el respaldo: importar un archivo no puede
  // fingir que este teléfono ya tiene copia fuera.
  { clave: 'ultimoExportCompartido', tipo: 'fecha', importable: false, nuncaEnRespaldo: true },
  { clave: 'ultimaComprobacionRespaldo', tipo: 'fecha' },
  { clave: 'ultimoBackupAuto', tipo: 'numero', minNumero: 0 },
  { clave: 'ultimaNotifStock', tipo: 'fecha' },
  { clave: 'ultimaNotifArqueo', tipo: 'fecha' },
  { clave: 'ultimaNotifCriticas', tipo: 'fecha' },
  { clave: 'ultimaNotifCierre', tipo: 'fecha' },
  { clave: 'ultimaNotifRespaldo', tipo: 'fecha' },
  { clave: 'ultimaNotifBackupFail', tipo: 'fecha' },
];

/** Definición por clave, para el saneado al importar. */
export const CAMPO_CFG_POR_CLAVE: ReadonlyMap<string, DefinicionCampoCfg> = new Map(
  CAMPOS_CFG.map((c) => [c.clave, c])
);

/** Claves que nunca salen en un respaldo exportado (PIN y su interruptor). */
export const CLAVES_CFG_NUNCA_EN_RESPALDO: readonly string[] = CAMPOS_CFG.filter((c) => c.nuncaEnRespaldo).map(
  (c) => c.clave
);

/** Configuración inicial completa, desde los defectos de la tabla. */
export function crearCfgPorDefecto(): Config {
  const cfg: Record<string, unknown> = {};
  for (const campo of CAMPOS_CFG) {
    if (!('defecto' in campo)) continue;
    const valor = typeof campo.defecto === 'function' ? (campo.defecto as () => unknown)() : campo.defecto;
    // Copia de arreglos: dos configuraciones no comparten el mismo array.
    cfg[campo.clave] = Array.isArray(valor) ? [...valor] : valor;
  }
  return cfg as Config;
}
