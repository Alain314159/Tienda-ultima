// Constantes globales de Tienda Pro

export const TOAST = {
  OK: 'ok',
  WARN: 'warn',
  BAD: 'bad',
};

export const TIPO_ASIENTO = {
  VENTA: 'venta',
  COSTO: 'costo',
  COMPRA: 'compra',
  GASTO: 'gasto',
  MERMA: 'merma',
  RETIRO: 'retiro',
  APORTE: 'aporte',
  ARQUEO: 'arqueo',
  AJUSTE: 'ajuste',
  CIERRE: 'cierre',
  PAGO_PASIVO: 'pago_pasivo',
  AUDITORIA: 'auditoria',
  CAPITAL: 'capital',
};

export const CATEGORIAS_GASTO = [
  'Luz',
  'Agua',
  'Alquiler',
  'Internet',
  'Transporte',
  'Publicidad',
  'Mantenimiento',
  'Limpieza',
  'Otros',
];

export const METODOS_PAGO = [
  { value: 'efectivo', label: 'Efectivo' },
  { value: 'transferencia', label: 'Transferencia' },
  { value: 'tarjeta', label: 'Tarjeta' },
  { value: 'otro', label: 'Otro' },
];

/**
 * Métodos de pago que ofrece el modal de cobro de ventas.
 * Con 'fiado': la venta a crédito exige cliente (campo obligatorio en
 * el modal) y crea el fiado con su por cobrar; sin 'otro': en ventas el
 * destino contable debe ser inequívoco (Caja / Banco / Tarjeta / Por
 * cobrar). Los gastos sí conservan 'otro'.
 */
export const METODOS_PAGO_VENTA_UI = [
  { value: 'efectivo', label: 'Efectivo' },
  { value: 'transferencia', label: 'Transferencia' },
  { value: 'tarjeta', label: 'Tarjeta' },
  { value: 'fiado', label: 'Fiado' },
];
