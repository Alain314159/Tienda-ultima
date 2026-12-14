/**
 * Tests del Lote A10 (cierre de día): resumen puro por empleado y la
 * acción `pedirPendientesCierre` del store de cierres.
 *
 * - El resumen lista a los empleados activos con sus ventas y su
 *   efectivo de hoy, su último contacto y cuántas ventas siguen sin
 *   sincronizar (el dato que anuncia el latido). El empleado con algo
 *   pendiente o sin contacto se nombra («Falta Luis: 3 ventas sin
 *   sincronizar») y el jefe decide si esperar o cerrar con lo que hay.
 * - `pedirPendientesCierre` pide por la red local y por la nube, espera
 *   y devuelve el resumen con lo que hay.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { hoyLocal } from '../src/utils/fecha';
import { useEquipoStore } from '../src/stores/useEquipoStore';
import { useRedTiendaStore } from '../src/stores/useRedTiendaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { resumenCierreDia, textoFaltaEmpleado, esVentaContable, ventasContables } from '../src/services/cierreDia';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const HOY = '2026-12-07';
/** 16:00 UTC = mediodía en La Habana: cae en HOY en cualquier zona horaria razonable. */
const FECHA_HOY = '2026-12-07T16:00:00.000Z';
const FECHA_AYER = '2026-12-06T16:00:00.000Z';

function empleados() {
  return [
    { id: 'emp_ana', nombre: 'Ana', activo: true },
    { id: 'emp_luis', nombre: 'Luis', activo: true },
    { id: 'emp_roberto', nombre: 'Roberto', activo: false, fechaRevocacion: '2026-12-01T00:00:00.000Z' },
  ];
}

function ventas() {
  return [
    { id: 'v1', fecha: FECHA_HOY, total: 100, vendedor: 'emp_ana', metodoPago: 'efectivo', anulada: false },
    { id: 'v2', fecha: FECHA_HOY, total: 50, vendedor: 'emp_ana', metodoPago: 'fiado', anulada: false },
    { id: 'v3', fecha: FECHA_HOY, total: 200, vendedor: 'emp_luis', metodoPago: 'efectivo', anulada: false },
    { id: 'v4', fecha: FECHA_HOY, total: 999, vendedor: 'emp_ana', metodoPago: 'efectivo', anulada: true },
    { id: 'v5', fecha: FECHA_AYER, total: 500, vendedor: 'emp_ana', metodoPago: 'efectivo', anulada: false },
  ];
}

describe('resumenCierreDia', () => {
  it('resume ventas y efectivo de hoy por empleado activo (sin anular ni de ayer)', () => {
    const r = resumenCierreDia(empleados(), ventas(), [], HOY);
    expect(r.fecha).toBe(HOY);
    expect(r.filas).toHaveLength(2);
    const ana = r.filas.find((f) => f.empleadoId === 'emp_ana');
    expect(ana?.ventasHoy).toBe(2);
    expect(ana?.efectivoHoy).toBe(100);
    const luis = r.filas.find((f) => f.empleadoId === 'emp_luis');
    expect(luis?.ventasHoy).toBe(1);
    expect(luis?.efectivoHoy).toBe(200);
    expect(r.totalVentasHoy).toBe(3);
    expect(r.totalEfectivoHoy).toBe(300);
  });

  it('sin presencia nadie está al día: todos sin contacto', () => {
    const r = resumenCierreDia(empleados(), ventas(), [], HOY);
    expect(r.faltan).toHaveLength(2);
    expect(r.listoParaCerrar).toBe(false);
    expect(r.filas.every((f) => f.estado === 'sin-contacto')).toBe(true);
    expect(textoFaltaEmpleado(r.filas[0])).toMatch(/^Falta Ana: sin contacto/);
  });

  it('conectado local y sin pendientes: al día', () => {
    const presencia = [
      { empleadoId: 'emp_ana', conectadoLocal: true, ultimoContacto: FECHA_HOY, pendientes: 0 },
      { empleadoId: 'emp_luis', conectadoLocal: true, ultimoContacto: FECHA_HOY, pendientes: 0 },
    ];
    const r = resumenCierreDia(empleados(), ventas(), presencia, HOY);
    expect(r.listoParaCerrar).toBe(true);
    expect(r.faltan).toHaveLength(0);
    expect(r.filas.every((f) => f.estado === 'al-dia')).toBe(true);
  });

  it('con pendientes: «Falta Luis: 3 ventas sin sincronizar»', () => {
    const presencia = [
      { empleadoId: 'emp_ana', conectadoLocal: true, ultimoContacto: FECHA_HOY, pendientes: 0 },
      { empleadoId: 'emp_luis', conectadoLocal: true, ultimoContacto: FECHA_HOY, pendientes: 3 },
    ];
    const r = resumenCierreDia(empleados(), ventas(), presencia, HOY);
    expect(r.listoParaCerrar).toBe(false);
    expect(r.faltan).toHaveLength(1);
    expect(r.faltan[0].empleadoId).toBe('emp_luis');
    expect(r.faltan[0].estado).toBe('pendiente');
    expect(textoFaltaEmpleado(r.faltan[0])).toBe('Falta Luis: 3 ventas sin sincronizar');
  });

  it('una venta pendiente dice «venta» en singular', () => {
    const presencia = [{ empleadoId: 'emp_ana', conectadoLocal: true, ultimoContacto: FECHA_HOY, pendientes: 1 }];
    const r = resumenCierreDia(empleados(), ventas(), presencia, HOY);
    expect(textoFaltaEmpleado(r.filas[0])).toBe('Falta Ana: 1 venta sin sincronizar');
  });

  it('sin empleados activos el resumen está listo para cerrar', () => {
    const r = resumenCierreDia(
      empleados().filter((e) => !e.activo),
      ventas(),
      [],
      HOY
    );
    expect(r.filas).toHaveLength(0);
    expect(r.listoParaCerrar).toBe(true);
  });
});

describe('criterio único de recuento (2026-12-09, hallazgo 7)', () => {
  it('las anuladas NO cuentan como ventas en ningún recuento', () => {
    // El informe: el cierre decía «2 ventas» y el historial «3 ventas»
    // porque un recuento incluía la anulada (v4, $999). Aquí Ana tiene 2
    // válidas + 1 anulada: el recuento es 2, no 3.
    expect(esVentaContable({ anulada: false })).toBe(true);
    expect(esVentaContable({ anulada: true })).toBe(false);
    expect(
      ventasContables(ventas())
        .map((v) => v.id)
        .sort()
    ).toEqual(['v1', 'v2', 'v3', 'v5']);
    const r = resumenCierreDia(empleados(), ventas(), [], HOY);
    expect(r.totalVentasHoy).toBe(3); // 2 de Ana + 1 de Luis; la anulada y la de ayer, fuera
    expect(r.totalEfectivoHoy).toBe(300); // sin los $999 de la anulada
  });
});

describe('useCierresStore.pedirPendientesCierre', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    await Promise.all([db.empleados.clear(), db.ventas.clear()]);
    localStorage.clear();
  });

  it('pide y devuelve el resumen con lo que hay (sin red local ni nube)', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const ana = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const luis = await equipo.crearEmpleado({ nombre: 'Luis', pin: '4321', usuario: 'luis', clave: 'secreta2' });
    // Las ventas son de HOY (el día local real): `pedirPendientesCierre`
    // no recibe día y usa hoy. 16:00 UTC cae en hoy en cualquier zona.
    const fechaHoy = `${hoyLocal()}T16:00:00.000Z`;
    await db.ventas.bulkPut([
      { id: 'v1', fecha: fechaHoy, total: 100, vendedor: ana.id, metodoPago: 'efectivo', anulada: false },
      { id: 'v2', fecha: fechaHoy, total: 200, vendedor: luis.id, metodoPago: 'efectivo', anulada: false },
    ]);
    // Presencia en vivo: Ana conectada y al día; Luis con 2 pendientes.
    const red = useRedTiendaStore();
    red.presencia = {
      [ana.id]: {
        empleadoId: ana.id,
        nombre: 'Ana',
        camino: 'local',
        ultimoContacto: fechaHoy,
        dispositivo: 'dev_ana',
        conectadoLocal: true,
        pendientes: 0,
      },
      [luis.id]: {
        empleadoId: luis.id,
        nombre: 'Luis',
        camino: 'local',
        ultimoContacto: fechaHoy,
        dispositivo: 'dev_luis',
        conectadoLocal: true,
        pendientes: 2,
      },
    };
    const cierres = useCierresStore();
    const r = await cierres.pedirPendientesCierre(0);
    expect(r.filas).toHaveLength(2);
    expect(r.totalVentasHoy).toBe(2);
    expect(r.totalEfectivoHoy).toBe(300);
    expect(r.listoParaCerrar).toBe(false);
    expect(r.faltan.map((f) => f.nombre)).toEqual(['Luis']);
    expect(textoFaltaEmpleado(r.faltan[0])).toBe('Falta Luis: 2 ventas sin sincronizar');
  });
});
