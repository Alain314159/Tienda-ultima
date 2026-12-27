/**
 * Tipos de dominio: Configuración, respaldo, recomendación y cuadre.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */
import type { Producto } from './productos';
import type { Venta } from './ventas';
import type { Compra, Cliente, Fiado } from './compras-clientes';
import type { Lote, Ajuste } from './inventario';
import type { Gasto, MovCaja, Arqueo, Turno } from './caja';
import type { Socio, MovCapital, Retiro, Distribucion, Cierre } from './socios';
import type { Empleado, DispositivoEquipo, Miembro, Aviso } from './empleado';
import type { Pasivo } from './pasivos';
import type { PreferenciaTema } from '../utils/tema';

export interface Config {
  nombre: string;
  /** Preferencia de tema: fijo claro/oscuro o «auto» (sigue al sistema). Lo que se pinta es el tema efectivo (utils/tema). */
  tema: PreferenciaTema;
  fontScale: number;
  pin: string;
  pinActivo: boolean;
  capitalInicial: number;
  periodoInicio: string;
  busquedaGlobalActiva: boolean;
  calcBilletesActiva: boolean;
  /**
   * Recibo digital por venta (falta 4 del análisis de mercado).
   * Apagado por defecto: con el interruptor apagado la venta termina
   * como antes y no se ofrece ningún recibo. Al activarlo (Ajustes →
   * Ventas e inventario) al terminar una venta se ofrece el recibo
   * para compartir por WhatsApp o copiar como texto.
   */
  reciboActivo: boolean;
  // Sin escáner de código de barras (decisión de Alain, 2026-12-22:
  // no lo usa). Un cfg viejo con `escanerCodigoActivo` se tolera al
  // importar respaldos/sync: el campo se ignora, no rompe nada (ver
  // sanearCfg). El campo `codigo` del producto se queda como dato.
  /** Cuadre por turno (apertura/cierre de turnos de venta). Apagado por defecto. */
  turnosActivos: boolean;
  /** Modo empleado: solo permite vender; se sale con el PIN del dueño. Apagado por defecto. */
  modoEmpleado: boolean;
  notifActivo: boolean;
  horaArqueo: string;
  /**
   * Aviso de deuda sin vencimiento: avisar por los fiados pendientes
   * SIN fecha de vencimiento que llevan al menos estos días desde la
   * venta. 0 = no avisar por esto.
   */
  diasAvisoFiadoSinVencimiento: number;
  umbralDiasCierre: number;
  umbralMermasSemana: number;
  umbralFaltantesMes: number;
  umbralSobrantesMes: number;
  umbralBackupDias: number;
  umbralSinMovimientoDias: number;
  umbralDescuentoPct: number;
  stockMinDefault: number;
  anomaliasDescartadas: string[];
  productosAvisados: string[];
  nombreTienda: string;
  /** Datos de contacto para la lista de precios compartida (editables en Ajustes) */
  contactoDireccion?: string;
  contactoTelefonos?: string;
  contactoGrupoWa?: string;
  tutorialVisto: boolean;
  mostrarSplash: boolean;
  graficoVista: string;
  graficoProdPeriodo: string;
  graficoProdTipo: string;
  safeMode: boolean;
  ultimoExport?: string;
  /** Último export cuyo compartir se completó: copia FUERA del teléfono
   * (Z4-02). Un export solo guardado en el teléfono no lo escribe. */
  ultimoExportCompartido?: string;
  /** Última vez que «Comprobar un respaldo» validó un archivo (Z4-03). */
  ultimaComprobacionRespaldo?: string;
  ultimoBackupAuto?: number;
  ultimaNotifStock?: string;
  ultimaNotifArqueo?: string;
  ultimaNotifCriticas?: string;
  ultimaNotifCierre?: string;
  ultimaNotifRespaldo?: string;
  ultimaNotifBackupFail?: string;
  [key: string]: unknown;
}

export interface Respaldo {
  version: number;
  fecha: string;
  /**
   * Tienda a la que pertenece el respaldo (multi-tienda 2026-12-24).
   * Ausente en respaldos de versiones anteriores: se interpreta como la
   * tienda principal. Importarlo en otra tienda exige confirmación
   * explícita; nunca se mezcla en silencio.
   */
  tiendaId?: string;
  /** Nombre de la tienda al exportar, para los avisos de importación. */
  tiendaNombre?: string;
  /** Rol de la tienda al exportar (para recrearla al restaurar todas). */
  tiendaRol?: 'independiente' | 'matriz' | 'sucursal';
  /** Matriz de la que depende, si es sucursal. */
  tiendaMatrizId?: string;
  cfg: Config;
  productos: Producto[];
  lotes: Lote[];
  ventas: Venta[];
  compras: Compra[];
  ajustes: Ajuste[];
  arqueos: Arqueo[];
  movCaja: MovCaja[];
  cierres: Cierre[];
  capital: MovCapital[];
  retiros: Retiro[];
  socios: Socio[];
  distribuciones: Distribucion[];
  gastos: Gasto[];
  asientos: unknown[];
  /** Deudas a proveedores y gastos recurrentes (oleada calma 2026-12-24: revive, sincroniza y se respalda). */
  pasivos?: Pasivo[];
  auditorias?: unknown[];
  turnos?: Turno[];
  fiados?: Fiado[];
  clientes?: Cliente[];
  /** Equipo (v15), empleados SIN hashes de PIN/clave (auditoría #6). */
  empleados?: Empleado[];
  dispositivos?: DispositivoEquipo[];
  miembros?: Miembro[];
  avisos?: Aviso[];
  cifrado?: boolean;
  salt?: string;
  iv?: string;
  data?: string;
}

export interface Recomendacion {
  clave: string;
  peso?: number;
  nivel: 'urgente' | 'atencion' | 'oportunidad' | 'info';
  titulo: string;
  detalle: string;
  icono: string;
  sec?: string | null;
  refId?: string;
}

export interface SubfilaCuadre {
  costo: number;
  precio: number | null;
  comprasCant: number;
  cantVend: number;
  ingresos: number;
  costoVend: number;
  ganancia: number;
  stockActual: number;
  valorActual: number;
  /**
   * Sin desglose FIFO (E5, lote C2): el ítem no traía lotesUsados (o sus
   * cantidades no sumaban it.cantidad) y la subfila se armó con el ítem
   * mismo; no es el desglose por lotes de una venta.
   */
  sinDesglose?: boolean;
}

export interface FilaCuadre {
  id: string;
  nombre: string;
  /** Producto archivado con movimiento en el rango (frente 22): se
   * muestra marcado para que el desglose sume la cabecera. */
  archivado?: boolean;
  compras: number;
  /** Total pagado por las compras del rango (cantidad × costo). */
  comprasTotal: number;
  costoCompra: number;
  ventas: number;
  precioVenta: number;
  ingresos: number;
  costo: number;
  ganancia: number;
  stockFinal: number;
  valorInv: number;
  subfilas: SubfilaCuadre[];
}

export interface ResultadoCuadre {
  ingresos: number;
  cogs: number;
  bruta: number;
  mermas: number;
  gastos: number;
  /** Sobrantes de inventario valorados del rango: informativos, NO
   * entran en la neta (frente 44: no son ganancia hasta venderlos),
   * como en gananciaNetaPeriodo. */
  sobrantes: number;
  /** Ajustes de arqueo del período (FIX-A, R1 E-NUEVO-2): sobrante de
   * caja (+) o faltante (−); entran en la neta, como en
   * gananciaNetaPeriodo. */
  ajustesArqueo: number;
  /** Diferencias de cobro del rango (falta confirmada): restan en la
   * neta, como en gananciaNetaPeriodo y en la foto del cierre. */
  diferenciasCobro: number;
  neta: number;
  numVentas: number;
  margenB: string;
  margenN: string;
  cuadre: FilaCuadre[];
  totales: {
    compras: number;
    ventas: number;
    ingresos: number;
    costo: number;
    ganancia: number;
    stockFinal: number;
    valorInv: number;
  };
  /**
   * E6 (lote C2): el cuadre es de un rango que ya terminó (fechaFin
   * anterior a hoy). El stock por producto es el ACTUAL, no el del
   * período: en los totales se excluye (stockFinal y valorInv en 0),
   * salvo que el rango sea un período cerrado, en cuyo caso valorInv es
   * el valorInventario guardado en el cierre.
   */
  esHistorico: boolean;
  /** Valor del inventario guardado en el cierre (null si no es un cierre). */
  valorInventarioCierre: number | null;
  _fechaI: string;
  _fechaF: string;
}
