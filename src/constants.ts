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
