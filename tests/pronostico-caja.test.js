/**
 * Pronóstico simple de caja a 7 días (oleada 7.11, zona D).
 *
 * Lo que se fija: el rango prudente–típico sale de las fuentes
 * únicas (efectivo diario vía ventasEfectivo, saldo de fiado y de
 * pasivo derivados de su fuente, nunca de las copias guardadas),
 * los vencidos cuentan, lo que vence tras el horizonte y lo que no
 * tiene fecha quedan fuera, un fijo atrasado cuenta sus ciclos, y
 * sin historial de ventas no se inventa una estimación.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';

import { pronosticoCaja } from '../src/services/pronosticoCaja';
import { sumarDias } from '../src/types/pasivos';
import { hoyLocal } from '../src/utils/fecha';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { usePasivosStore } from '../src/stores/usePasivosStore';
import AppIcon from '../src/components/AppIcon.vue';
import TarjetaPronosticoCaja from '../src/components/TarjetaPronosticoCaja.vue';

const HOY = '2026-12-24'; // horizonte: 24–30 dic

function venta(dia, total, extra = {}) {
  return {
    id: 'v-' + dia + '-' + total + '-' + (extra.metodoPago || 'efectivo'),
    fecha: dia + 'T12:00:00',
    total,
    metodoPago: 'efectivo',
    items: [],
    ...extra,
  };
}

function fiado(total, fechaVencimiento, abonos = [], extra = {}) {
  return {
    id: 'f-' + total + '-' + fechaVencimiento,
    ventaId: 'v-f',
    cliente: 'Cliente',
    total,
    abonado: abonos.reduce((s, a) => s + a.monto, 0),
    saldoPendiente: 999, // copia vieja a propósito: no debe mandar
    fechaVenta: '2026-12-01T12:00:00',
    fechaVencimiento,
    estado: 'pendiente',
    abonos,
    ...extra,
  };
}

function deuda(monto, vencimiento, pagos = [], extra = {}) {
  return {
    id: 'p-' + monto + '-' + vencimiento,
    tipo: 'proveedor',
    fecha: '2026-12-01T12:00:00',
    acreedor: 'Proveedor',
    monto,
    vencimiento,
    pagos,
    saldoPendiente: 999, // copia vieja a propósito: no debe mandar
    ...extra,
  };
}

function fijo(monto, vencimiento, periodicidad = 'mensual', extra = {}) {
  return {
    id: 'r-' + monto + '-' + vencimiento,
    tipo: 'recurrente',
    fecha: '2026-12-01T12:00:00',
    acreedor: 'Alquiler',
    monto,
    vencimiento,
    periodicidad,
    activo: true,
    ...extra,
  };
}

describe('pronosticoCaja: rango prudente–típico', () => {
  it('ventas típicas, fiados que vencen, por pagar y fijos cuadran al centavo', () => {
    // 14 días cerrados (10–23 dic): mediana $250, cuartil inferior $200.
    const diarios = [100, 100, 100, 200, 200, 200, 200, 300, 300, 300, 300, 400, 400, 1000];
    const ventas = diarios.map((total, i) => venta(sumarDias('2026-12-10', i), total));
    ventas.push(
      venta('2026-12-15', 9999, { metodoPago: 'transferencia' }), // no es efectivo
      venta('2026-12-16', 9999, { anulada: true }), // anulada fuera
      venta('2026-12-24', 9999), // hoy va a medias: no cuenta
      venta('2026-12-04', 9999) // fuera de la ventana de 14 días
    );
    const p = pronosticoCaja({
      cajaHoy: 1000,
      ventas,
      fiados: [
        fiado(500, '2026-12-20', [{ id: 'a1', fecha: '2026-12-21T12:00:00', monto: 200 }]), // vencido, saldo 300
        fiado(100, '2026-12-30'), // vence el último día del horizonte
        fiado(700, '2026-12-31'), // tras el horizonte: fuera
        fiado(50, null), // sin fecha: fuera, contado aparte
        fiado(80, '2026-12-25', [{ id: 'a2', fecha: '2026-12-22T12:00:00', monto: 80 }]), // pagado: fuera
      ],
      pasivos: [
        deuda(600, '2026-12-26', [{ id: 'pp1', fecha: '2026-12-20T12:00:00', monto: 250 }]), // saldo 350
        deuda(100, '2026-12-01'), // vencida
        deuda(900, '2026-12-31'), // tras el horizonte: fuera
        deuda(70, null), // sin fecha: fuera, contada aparte
        deuda(40, '2026-12-25', [], { pagado: true }), // saldada vieja: fuera
        fijo(200, '2026-12-28'), // mensual en el horizonte
        fijo(30, '2026-12-17', 'semanal'), // atrasado: ciclos 17 y 24 dic
        fijo(500, '2026-12-25', 'mensual', { activo: false }), // pausado: fuera
        fijo(300, '2027-01-05'), // tras el horizonte: fuera
      ],
      hoy: HOY,
    });
    expect(p.hasta).toBe('2026-12-30');
    expect(p.diasHistorial).toBe(14);
    expect(p.ventasDiaPrudente).toBe(200);
    expect(p.ventasDiaTipico).toBe(250);
    expect(p.ventasPrudente).toBe(1400);
    expect(p.ventasTipicas).toBe(1750);
    expect(p.fiadosVencen).toBe(400);
    expect(p.fiadosVencenNum).toBe(2);
    expect(p.fiadosSinFecha).toBe(50);
    expect(p.porPagar).toBe(450);
    expect(p.porPagarNum).toBe(2);
    expect(p.porPagarSinFecha).toBe(70);
    expect(p.gastosFijos).toBe(260);
    expect(p.gastosFijosNum).toBe(3);
    // Prudente: sin cobrar fiados. Típico: cobrándolos.
    expect(p.saldoPrudente).toBe(1000 + 1400 - 710);
    expect(p.saldoTipico).toBe(1000 + 1750 + 400 - 710);
    expect(p.saldoPrudente).toBeLessThan(p.saldoTipico);
  });

  it('sin historial cerrado no se estiman ventas; fiados y salidas sí cuentan', () => {
    const p = pronosticoCaja({
      cajaHoy: 500,
      ventas: [venta('2026-12-22', 100), venta('2026-12-23', 100), venta(HOY, 100)],
      fiados: [fiado(120, '2026-12-27')],
      pasivos: [deuda(200, '2026-12-27'), fijo(50, '2026-12-27')],
      hoy: HOY,
    });
    expect(p.diasHistorial).toBe(0);
    expect(p.ventasPrudente).toBe(0);
    expect(p.ventasTipicas).toBe(0);
    expect(p.saldoPrudente).toBe(250);
    expect(p.saldoTipico).toBe(370);
  });

  it('historial corto: la ventana arranca en la primera venta, sin ceros inventados', () => {
    const p = pronosticoCaja({
      cajaHoy: 0,
      ventas: [venta('2026-12-20', 100), venta('2026-12-21', 200), venta('2026-12-22', 300), venta('2026-12-23', 400)],
      fiados: [],
      pasivos: [],
      hoy: HOY,
    });
    expect(p.diasHistorial).toBe(4);
    expect(p.ventasDiaTipico).toBe(250);
    expect(p.ventasDiaPrudente).toBe(100);
  });

  it('un día sin ventas dentro del historial cuenta como $0', () => {
    const p = pronosticoCaja({
      cajaHoy: 0,
      ventas: [venta('2026-12-20', 300), venta('2026-12-22', 300), venta('2026-12-23', 300)],
      fiados: [],
      pasivos: [],
      hoy: HOY,
    });
    // Días 20–23: [300, 0, 300, 300] → mediana 300, cuartil inferior 0.
    expect(p.diasHistorial).toBe(4);
    expect(p.ventasDiaTipico).toBe(300);
    expect(p.ventasDiaPrudente).toBe(0);
  });

  it('venta en efectivo recibiendo menos: cuenta lo recibido, no el total', () => {
    const ventas = ['2026-12-21', '2026-12-22', '2026-12-23'].map((dia) => venta(dia, 100, { recibido: 60 }));
    const p = pronosticoCaja({ cajaHoy: 0, ventas, fiados: [], pasivos: [], hoy: HOY });
    expect(p.ventasDiaTipico).toBe(60);
    expect(p.ventasTipicas).toBe(420);
  });

  it('fijo mensual atrasado varios meses cuenta cada ciclo debido', () => {
    const p = pronosticoCaja({
      cajaHoy: 1000,
      ventas: [],
      fiados: [],
      pasivos: [fijo(100, '2026-10-28')],
      hoy: HOY,
    });
    // Ciclos 28 oct, 28 nov y 28 dic dentro del horizonte.
    expect(p.gastosFijos).toBe(300);
    expect(p.gastosFijosNum).toBe(3);
    expect(p.saldoTipico).toBe(700);
  });

  it('si las salidas superan la caja, el rango queda negativo: no se recorta', () => {
    const p = pronosticoCaja({
      cajaHoy: 100,
      ventas: [],
      fiados: [],
      pasivos: [deuda(500, HOY)],
      hoy: HOY,
    });
    expect(p.saldoPrudente).toBe(-400);
    expect(p.saldoTipico).toBe(-400);
  });

  it('fechas corruptas no rompen ni entran al pronóstico', () => {
    const p = pronosticoCaja({
      cajaHoy: 100,
      ventas: [venta('2026-02-30', 9999)],
      fiados: [fiado(200, '2026-02-30')],
      pasivos: [deuda(200, 'no-es-fecha'), fijo(200, '2026-13-40')],
      hoy: HOY,
    });
    expect(p.diasHistorial).toBe(0);
    expect(p.fiadosVencen).toBe(0);
    expect(p.fiadosSinFecha).toBe(200);
    expect(p.porPagar).toBe(0);
    expect(p.porPagarSinFecha).toBe(200);
    expect(p.gastosFijos).toBe(0);
    expect(p.saldoTipico).toBe(100);
  });
});

describe('TarjetaPronosticoCaja en Caja', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('muestra rango, filas cortas y que es estimación, no promesa', () => {
    const hoy = hoyLocal();
    // 14 días cerrados a $100 en efectivo: caja hoy $1,400 (SSOT) y
    // ventas típicas $700 en el horizonte.
    useVentasStore().ventas = Array.from({ length: 14 }, (_, i) => venta(sumarDias(hoy, i - 14), 100));
    useFiadosStore().fiados = [fiado(100, sumarDias(hoy, 1))];
    usePasivosStore().pasivos = [deuda(200, sumarDias(hoy, 2)), fijo(50, sumarDias(hoy, 3))];
    const w = mount(TarjetaPronosticoCaja, {
      global: { components: { Icon: AppIcon } },
    });
    const texto = w.text();
    expect(texto).toContain('Pronóstico · 7 días');
    expect(texto).toContain('Caja estimada');
    expect(texto).toContain('$1,850.00 – $1,950.00');
    expect(texto).toContain('Ventas');
    expect(texto).toContain('+$700.00');
    expect(texto).toContain('Fiados');
    expect(texto).toContain('+$100.00');
    expect(texto).toContain('Por pagar');
    expect(texto).toContain('−$200.00');
    expect(texto).toContain('Fijos');
    expect(texto).toContain('−$50.00');
    expect(texto).toContain('Estimación, no promesa');
  });
});
