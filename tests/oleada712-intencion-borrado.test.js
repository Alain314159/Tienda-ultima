/**
 * Oleada restantes 2 (7.12.0): diario de intención en los pagos que
 * faltaban y notificaciones que no sobreviven al borrado total.
 *
 * Pagar deuda a proveedor, pagar gasto recurrente y ajuste/merma manual
 * generaban el id dentro de la transacción sin intención persistida:
 * apagón tras confirmar + reintento duplicaba el pago (el recurrente
 * pagaba además el ciclo siguiente) o la merma. Ahora, mismo patrón
 * que el abono: intención antes, id reutilizado si la huella coincide,
 * y si ya quedó guardado se devuelve sin duplicar.
 *
 * «Borrar todo» no cancelaba las notificaciones programadas: los
 * avisos de la tienda borrada seguían sonando días después.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

const cancelarMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../src/services/notificacionesProgramadas', async (importOriginal) => {
  const orig = await importOriginal();
  return { ...orig, cancelarRecordatorios: cancelarMock };
});

import { db } from '../src/db';
import { usePasivosStore } from '../src/stores/usePasivosStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { saldoDePasivo } from '../src/types/pasivos';
import { claveIntencion, guardarIntencion, huellaDe, leerIntencion } from '../src/services/diarioIntencion';
import { borrarTodoDelTelefono } from '../src/services/borradoTotal';

const CAPITAL = 1000;

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  cancelarMock.mockClear();
  for (const t of [
    'pasivos',
    'gastos',
    'movCaja',
    'cambios',
    'config',
    'capital',
    'retiros',
    'ajustes',
    'lotes',
    'productos',
  ]) {
    await db.table(t).clear();
  }
  useConfigStore().cfg.capitalInicial = CAPITAL;
  await db.config.put({ key: 'cfg', value: { capitalInicial: CAPITAL } });
});

describe('intención en pago a proveedor', () => {
  it('reintento con intención viva no duplica el pago ni el egreso', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', monto: 300 });
    // Apagón simulado: la intención quedó persistida y el pago guardado,
    // pero la limpieza nunca corrió. El reintento trae la misma huella.
    const clave = claveIntencion('pagoProveedor', deuda.id);
    const huella = huellaDe([deuda.id, 100, '']);
    guardarIntencion(clave, {
      tipo: 'pagoProveedor',
      id: 'pago-apagon',
      huella,
      ts: Date.now(),
      resumen: 'el pago',
      extra: { pasivoId: deuda.id },
    });
    const fila = await db.pasivos.get(deuda.id);
    await db.pasivos.put({
      ...fila,
      pagos: [{ id: 'pago-apagon', fecha: new Date().toISOString(), monto: 100, movId: 'mc-pago-apagon' }],
    });
    await db.movCaja.put({
      id: 'mc-pago-apagon',
      fecha: new Date().toISOString(),
      tipo: 'egreso',
      monto: 100,
      concepto: 'Pago a proveedor: Distribuidora Sur',
      metodoPago: 'efectivo',
    });

    const r = await s.pagarDeuda(deuda.id, 100);
    expect(saldoDePasivo(r)).toBe(200);
    expect((await db.pasivos.get(deuda.id)).pagos).toHaveLength(1);
    expect(await db.movCaja.count()).toBe(1);
    expect(await saldoCajaFresco(CAPITAL)).toBe(CAPITAL - 100);
    expect(leerIntencion(clave)).toBeNull();
  });

  it('pago normal deja la intención limpia y otro pago igual después sí entra', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', monto: 300 });
    await s.pagarDeuda(deuda.id, 100);
    expect(leerIntencion(claveIntencion('pagoProveedor', deuda.id))).toBeNull();
    const r = await s.pagarDeuda(deuda.id, 100);
    expect(saldoDePasivo(r)).toBe(100);
    expect(await db.movCaja.count()).toBe(2);
  });
});

describe('intención en gasto recurrente', () => {
  it('reintento con intención viva no paga el ciclo siguiente', async () => {
    const s = usePasivosStore();
    const rec = await s.crearRecurrente({
      acreedor: 'Alquiler',
      concepto: 'Alquiler',
      monto: 200,
      vencimiento: '2027-01-01',
      periodicidad: 'mensual',
    });
    const clave = claveIntencion('pagoRecurrente', rec.id);
    const huella = huellaDe([rec.id, 200]);
    guardarIntencion(clave, {
      tipo: 'pagoRecurrente',
      id: 'g-apagon',
      huella,
      ts: Date.now(),
      resumen: 'el pago',
      extra: { pasivoId: rec.id },
    });
    await db.gastos.put({
      id: 'g-apagon',
      fecha: new Date().toISOString(),
      categoria: 'Otros',
      concepto: 'Alquiler',
      monto: 200,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-gasto-g-apagon',
      pasivoId: rec.id,
      origenPasivo: 'recurrente',
      cicloPasivo: '2027-01-01',
    });
    await db.movCaja.put({
      id: 'mc-gasto-g-apagon',
      fecha: new Date().toISOString(),
      tipo: 'egreso',
      monto: 200,
      concepto: 'Gasto: Otros - Alquiler',
      metodoPago: 'efectivo',
    });
    const fila = await db.pasivos.get(rec.id);
    await db.pasivos.put({ ...fila, ultimoCiclo: '2027-01-01', ultimoGastoId: 'g-apagon', vencimiento: '2027-02-01' });

    const r = await s.pagarRecurrente(rec.id, 200);
    expect(r.vencimiento).toBe('2027-02-01');
    expect(await db.gastos.count()).toBe(1);
    expect(await db.movCaja.count()).toBe(1);
    expect(leerIntencion(clave)).toBeNull();
  });
});

describe('intención en ajuste manual', () => {
  it('reintento con intención viva no duplica la merma', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      productoNombre: 'Aceite',
      fecha: new Date().toISOString(),
      cantidadInicial: 10,
      cantidadVendida: 0,
      costoUnitario: 50,
    });
    const clave = claveIntencion('ajuste');
    const huella = huellaDe(['p1', -3, 'merma', null]);
    guardarIntencion(clave, { tipo: 'ajuste', id: 'a-apagon', huella, ts: Date.now(), resumen: 'la merma' });
    await db.ajustes.put({
      id: 'a-apagon',
      fecha: new Date().toISOString(),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: -3,
      motivo: 'merma',
      costoPerdida: 150,
    });

    const r = await useAjustesStore().registrarAjuste({
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: -3,
      motivo: 'merma',
      costoUnitario: null,
    });
    expect(r.ajuste.id).toBe('a-apagon');
    expect(await db.ajustes.count()).toBe(1);
    expect(leerIntencion(clave)).toBeNull();
  });
});

describe('borrar todo cancela notificaciones', () => {
  it('borrarTodoDelTelefono cancela los recordatorios programados', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
    await borrarTodoDelTelefono({ sinSignOutRemoto: true });
    expect(cancelarMock).toHaveBeenCalledTimes(1);
    expect(await db.productos.count()).toBe(0);
  });
});
