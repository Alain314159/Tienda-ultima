// Constantes globales de Tienda Pro

export const TOAST = {
  OK: 'ok',
  WARN: 'warn',
  BAD: 'bad',
};

// C-P7 (lote r15): TIPO_ASIENTO borrado (0 usos en todo el repo; no era
// el vocabulario de asientos del Libro Diario).
// C-P5 (lote r15): las listas de métodos de pago viven en
// src/types/index.ts (lista canónica METODOS_PAGO + derivados
// METODOS_PAGO_VENTA_UI / METODOS_PAGO_GASTO_UI); aquí no queda ninguna.

/** Ventana para deshacer un cobro desde el aviso (Z02-73): 8 s no
 * daba tiempo a guardar el vuelto y mirar; 30 s sigue siendo el
 * momento del mostrador, no una anulación encubierta. */
export const VENTANA_DESHACER_COBRO_MS = 30000;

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
