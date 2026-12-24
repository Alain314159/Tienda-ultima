/**
 * Tipos de dominio de Tienda Pro.
 * Reflejan los registros persistidos en IndexedDB (Dexie).
 *
 * Oleada 4: partido por dominio (productos, ventas, compras-clientes,
 * inventario, caja, socios, config). Este índice re-exporta todo para
 * que los imports existentes (`from '../types'`) no cambien.
 */
export * from './correcciones';
export * from './productos';
export * from './ventas';
export * from './compras-clientes';
export * from './fiadoSaldo';
export * from './inventario';
export * from './caja';
export * from './pasivos';
export * from './socios';
export * from './config';
export * from './estados';
