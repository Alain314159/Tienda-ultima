/**
 * Cuentas por pagar a proveedores y gastos recurrentes con aviso
 * (oleada calma 2026-12-24, tabla `pasivos` revivida).
 *
 * Lo que se fija: el dinero cuadra en caja y libro en cada gesto
 * (alta de deuda = gasto devengado fuera de caja; pago = egreso de
 * caja sin gasto nuevo; recurrente = plantilla hasta pagarse), los
 * avisos por vencimiento, la fusión de pagos entre dos teléfonos, la
 * frontera de sync y que la tabla viaja en respaldo.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { usePasivosStore } from '../src/stores/usePasivosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { regenerarAsientos } from '../src/services/libroDiario';
import { balanceGeneral } from '../src/services/libroDiarioConsultas';
import { estadoAvisoPasivo, saldoDePasivo, siguienteVencimiento } from '../src/types/pasivos';
import { validarFilaRemota, fusionarPasivo } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES, TABLAS_RESPALDABLES } from '../src/tablasDatos';
import { datosDeStores } from '../src/stores/exportar';

const CAPITAL = 1000;

beforeEach(async () => {
  setActivePinia(createPinia());
  for (const t of [
    'pasivos',
    'gastos',
    'movCaja',
    'cambios',
    'asientos',
    'config',
    'ventas',
    'compras',
    'capital',
    'socios',
    'retiros',
    'fiados',
    'ajustes',
    'lotes',
  ]) {
    await db.table(t).clear();
  }
  useConfigStore().cfg.capitalInicial = CAPITAL;
  await db.config.put({ key: 'cfg', value: { capitalInicial: CAPITAL } });
});

async function libro() {
  await regenerarAsientos();
  return balanceGeneral(await db.asientos.toArray());
}

describe('cuenta por pagar a proveedor', () => {
  it('el alta crea gasto devengado fuera de caja: ganancia y pasivo bajan/suben, caja intacta', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({
      acreedor: 'Distribuidora Sur',
      concepto: 'Factura 12 de mercancía',
      monto: 300,
      vencimiento: '2027-01-15',
    });
    expect(saldoDePasivo(deuda)).toBe(300);
    const gasto = await db.gastos.get(deuda.gastoId);
    expect(gasto).toMatchObject({ monto: 300, saleDeCaja: false, metodoPago: 'otro' });
    expect(await db.movCaja.count()).toBe(0);
    expect(await saldoCajaFresco(CAPITAL)).toBe(CAPITAL);
    const bg = await libro();
    expect(bg.cuadra).toBe(true);
    expect(bg.totalPasivo).toBe(300);
    expect(bg.resultado).toBe(-300);
    expect(bg.caja).toBe(CAPITAL);
  });

  it('pagar por partes baja caja y pasivo sin crear otro gasto; al saldar cuadra todo', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', monto: 300 });
    const parcial = await s.pagarDeuda(deuda.id, 120);
    expect(saldoDePasivo(parcial)).toBe(180);
    expect(await saldoCajaFresco(CAPITAL)).toBe(CAPITAL - 120);
    let bg = await libro();
    expect(bg.cuadra).toBe(true);
    expect(bg.totalPasivo).toBe(180);
    expect(bg.caja).toBe(CAPITAL - 120);
    expect(bg.resultado).toBe(-300); // el gasto se contó una sola vez, al deber

    const saldada = await s.pagarDeuda(deuda.id, 180);
    expect(saldoDePasivo(saldada)).toBe(0);
    expect(saldada.pagado).toBe(true);
    expect(await db.gastos.count()).toBe(1);
    expect(await db.movCaja.count()).toBe(2);
    bg = await libro();
    expect(bg.cuadra).toBe(true);
    expect(bg.totalPasivo).toBe(0);
    expect(bg.caja).toBe(CAPITAL - 300);
    // El espejo del pago no cae como ajuste de caja (doble conteo).
    const asientos = await db.asientos.toArray();
    expect(asientos.filter((a) => a.refTipo === 'ajusteCaja')).toHaveLength(0);
    expect(asientos.filter((a) => a.refTipo === 'pagoProveedor')).toHaveLength(2);
  });

  it('rechaza pagar más que el saldo y más que la caja, sin escribir nada', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({ acreedor: 'Proveedor caro', monto: 5000 });
    await expect(s.pagarDeuda(deuda.id, 5001)).rejects.toThrow(/supera lo que se debe/);
    await expect(s.pagarDeuda(deuda.id, CAPITAL + 1)).rejects.toThrow(/caja insuficiente/i);
    expect(await db.movCaja.count()).toBe(0);
    expect(saldoDePasivo(await db.pasivos.get(deuda.id))).toBe(5000);
  });

  it('eliminar sin pagos borra deuda y gasto; con pagos se rechaza', async () => {
    const s = usePasivosStore();
    const a = await s.crearDeudaProveedor({ acreedor: 'Uno', monto: 100 });
    await s.eliminarDeuda(a.id);
    expect(await db.pasivos.count()).toBe(0);
    expect(await db.gastos.count()).toBe(0);

    const b = await s.crearDeudaProveedor({ acreedor: 'Dos', monto: 100 });
    await s.pagarDeuda(b.id, 10);
    await expect(s.eliminarDeuda(b.id)).rejects.toThrow(/ya tiene pagos/);
    expect(await db.pasivos.count()).toBe(1);
  });

  it('fila vieja sin tipo ni gasto: se lee como deuda y su pago asienta contra ajustes', async () => {
    await db.pasivos.put({
      id: 'pas_viejo',
      fecha: '2026-09-01T12:00:00.000Z',
      acreedor: 'Suplidor X',
      monto: 80,
      pagado: false,
      vencimiento: '2026-09-10',
    });
    const s = usePasivosStore();
    await s.cargarPasivos();
    expect(s.deudas).toHaveLength(1);
    expect(s.totalPorPagar).toBe(80);
    await s.pagarDeuda('pas_viejo', 80);
    const bg = await libro();
    expect(bg.cuadra).toBe(true);
    expect(bg.caja).toBe(CAPITAL - 80);
    expect(bg.totalPasivo).toBe(0);
    expect(bg.resultado).toBe(-80);
  });
});

describe('gasto recurrente con aviso', () => {
  it('la plantilla no mueve dinero; pagar crea el gasto de caja y avanza el ciclo', async () => {
    const s = usePasivosStore();
    const fijo = await s.crearRecurrente({
      acreedor: 'Alquiler del local',
      monto: 200,
      categoria: 'Alquiler',
      periodicidad: 'mensual',
      vencimiento: '2027-01-31',
      avisoDias: 5,
    });
    expect(await db.gastos.count()).toBe(0);
    expect(await saldoCajaFresco(CAPITAL)).toBe(CAPITAL);

    const pagado = await s.pagarRecurrente(fijo.id, 210);
    expect(pagado.vencimiento).toBe('2027-02-28'); // 31 ene → 28 feb
    expect(pagado.ultimoCiclo).toBe('2027-01-31');
    expect(pagado.monto).toBe(210); // el monto habitual aprende el real
    const gasto = await db.gastos.get(pagado.ultimoGastoId);
    expect(gasto).toMatchObject({ monto: 210, saleDeCaja: true, categoria: 'Alquiler' });
    expect(await saldoCajaFresco(CAPITAL)).toBe(CAPITAL - 210);
    const bg = await libro();
    expect(bg.cuadra).toBe(true);
    expect(bg.resultado).toBe(-210);
    expect(bg.totalPasivo).toBe(0);
  });

  it('saltar avanza sin gasto y pausar apaga el aviso', async () => {
    const s = usePasivosStore();
    const fijo = await s.crearRecurrente({
      acreedor: 'Internet',
      monto: 50,
      periodicidad: 'semanal',
      vencimiento: '2026-12-20',
    });
    expect(estadoAvisoPasivo(fijo, '2026-12-24')).toBe('vencido');
    const saltado = await s.saltarRecurrente(fijo.id);
    expect(saltado.vencimiento).toBe('2026-12-27');
    expect(await db.gastos.count()).toBe(0);
    const pausado = await s.alternarActivoRecurrente(fijo.id);
    expect(estadoAvisoPasivo(pausado, '2027-01-01')).toBe('al-dia');
  });

  it('aviso: vencida, por vencer dentro de la ventana y al día fuera de ella', () => {
    const base = { id: 'x', fecha: '2026-12-01T12:00:00.000Z', acreedor: 'Luz', monto: 40, tipo: 'recurrente' };
    expect(estadoAvisoPasivo({ ...base, vencimiento: '2026-12-23' }, '2026-12-24')).toBe('vencido');
    expect(estadoAvisoPasivo({ ...base, vencimiento: '2026-12-27', avisoDias: 3 }, '2026-12-24')).toBe('proximo');
    expect(estadoAvisoPasivo({ ...base, vencimiento: '2026-12-28', avisoDias: 3 }, '2026-12-24')).toBe('al-dia');
    // Deuda saldada no avisa aunque el vencimiento pasó.
    const saldada = {
      id: 'y',
      fecha: base.fecha,
      acreedor: 'Proveedor',
      monto: 10,
      tipo: 'proveedor',
      vencimiento: '2026-12-01',
      pagos: [{ id: 'p1', fecha: base.fecha, monto: 10 }],
    };
    expect(estadoAvisoPasivo(saldada, '2026-12-24')).toBe('al-dia');
    expect(siguienteVencimiento('2026-12-31', 'mensual')).toBe('2027-01-31');
    expect(siguienteVencimiento('2026-12-24', 'semanal')).toBe('2026-12-31');
  });
});

describe('sync, fusión y respaldo de pasivos', () => {
  it('pasivos sincroniza y se respalda; el respaldo la trae', async () => {
    expect(TABLAS_SINCRONIZABLES).toContain('pasivos');
    expect(TABLAS_RESPALDABLES).toContain('pasivos');
    const s = usePasivosStore();
    await s.crearRecurrente({ acreedor: 'Luz', monto: 40, periodicidad: 'mensual', vencimiento: '2027-01-10' });
    const datos = await datosDeStores();
    expect(datos.pasivos).toHaveLength(1);
    expect(datos.pasivos[0].acreedor).toBe('Luz');
  });

  it('la frontera acepta la fila nueva y la vieja, y rechaza derivados incoherentes', () => {
    const fila = (datos) => ({ tabla: 'pasivos', id: datos.id, datos, borrado: false, ts: 1, dispositivo: 'tel-1' });
    expect(
      validarFilaRemota(
        fila({
          id: 'pas1',
          tipo: 'proveedor',
          fecha: '2026-12-24T12:00:00.000Z',
          acreedor: 'Proveedor',
          monto: 100,
          vencimiento: '2027-01-10',
          gastoId: 'g1',
          pagos: [{ id: 'p1', fecha: '2026-12-24T13:00:00.000Z', monto: 40, movId: 'mc-p1' }],
          pagadoTotal: 40,
          saldoPendiente: 60,
        })
      )
    ).toBeNull();
    expect(
      validarFilaRemota(
        fila({ id: 'pas_viejo', fecha: '2026-09-01T12:00:00.000Z', acreedor: 'Suplidor X', monto: 80, pagado: false })
      )
    ).toBeNull();
    expect(
      validarFilaRemota(
        fila({
          id: 'pas2',
          tipo: 'proveedor',
          fecha: '2026-12-24T12:00:00.000Z',
          acreedor: 'Proveedor',
          monto: 100,
          pagos: [{ id: 'p1', fecha: '2026-12-24T13:00:00.000Z', monto: 40 }],
          pagadoTotal: 90,
          saldoPendiente: 10,
        })
      )
    ).toMatch(/incoherente/);
  });

  it('fusionarPasivo une pagos de dos teléfonos y recalcula el saldo', () => {
    const base = {
      id: 'pas1',
      tipo: 'proveedor',
      fecha: '2026-12-24T12:00:00.000Z',
      acreedor: 'Proveedor',
      monto: 100,
      gastoId: 'g1',
    };
    const local = { ...base, pagos: [{ id: 'p1', fecha: '2026-12-24T13:00:00.000Z', monto: 30, movId: 'mc-p1' }] };
    const remoto = { ...base, pagos: [{ id: 'p2', fecha: '2026-12-24T14:00:00.000Z', monto: 50, movId: 'mc-p2' }] };
    const fusion = fusionarPasivo(local, remoto, true);
    expect(fusion.pagosRescatados).toBe(1);
    expect(fusion.fila.pagadoTotal).toBe(80);
    expect(fusion.fila.saldoPendiente).toBe(20);
    expect(fusion.fila.pagos.map((p) => p.id)).toEqual(['p1', 'p2']);
  });
});
