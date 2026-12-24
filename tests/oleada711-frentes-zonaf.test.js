/**
 * Zona F 7.11 — dinero que mentía en superficies de solo lectura:
 * 1. Gráfico de ventas: ganancia neta de diferencia de cobro y
 *    devoluciones, igual en memoria y en el agregado de arranque
 *    (residual documentado en MEJORAS-PENDIENTES, 2026-12-23).
 * 2. Historial: el +ganancia de la fila es la neta de la diferencia.
 * 3. Comparar períodos (Z09-61/62): filas que explican la neta
 *    (arqueo, diferencias de cobro, otros ajustes) y color según
 *    si subir es bueno o malo por concepto.
 * 4. Arqueo anulado de hoy no cuenta como arqueo hecho en avisos
 *    (Z07-01, mitad notificaciones; Caja ya filtraba).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';

import { db } from '../src/db';
import { useGraficos } from '../src/composables/useGraficos';
import { calcularAgregadosArranque } from '../src/stores/agregadosArranque';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useNotificacionesStore } from '../src/stores/useNotificacionesStore';
import { useCompararPeriodos } from '../src/views/resumenes/useCompararPeriodos';
import HistorialVentaItem from '../src/components/HistorialVentaItem.vue';

// Venta de hoy: total 100, ganancia bruta 40, recibió 70 (faltan 30 que
// nunca entraron) y devolución hoy de 20 que revierte 8 de ganancia y
// extingue 6 de la falta. Neta honesta: 40 − 30 − 8 + 6 = 8. Ventas: 80.
function ventaConFaltaYDevolucion() {
  const ahora = new Date().toISOString();
  return {
    id: 'v_falta',
    fecha: ahora,
    items: [{ productoId: 'p1', nombre: 'Café', cantidad: 1, precio: 100, ganancia: 40, costo: 60 }],
    total: 100,
    ganancia: 40,
    metodoPago: 'efectivo',
    recibido: 70,
    devoluciones: [
      {
        id: 'd1',
        fecha: ahora,
        motivo: 'dañado',
        tipo: 'devolucion',
        lineas: [],
        totalDevuelto: 20,
        costoDevuelto: 12,
        gananciaRevertida: 8,
        metodoPago: 'efectivo',
        reembolsoCaja: 14,
        reduccionFiado: 0,
        diferenciaExtinguida: 6,
      },
    ],
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-14T12:00:00'));
  setActivePinia(createPinia());
  await db.ventas.clear();
  await db.arqueos.clear();
  await db.config.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('gráfico de ventas: ganancia neta (en memoria)', () => {
  it('resta la diferencia de cobro y la devolución; ventas netas de devolución', () => {
    useConfigStore().cfg.graficoVista = 'mes';
    const ventas = useVentasStore();
    ventas.cargado = true;
    ventas.ventas = [ventaConFaltaYDevolucion()];
    const data = useGraficos().datosVentas();
    const ultimo = data[data.length - 1];
    expect(ultimo.v).toBe(80);
    expect(ultimo.g).toBe(8);
  });
});

describe('gráfico de ventas: ganancia neta (agregado de arranque)', () => {
  it('la serie en streaming da el mismo número que en memoria', async () => {
    await db.ventas.put(ventaConFaltaYDevolucion());
    const { agregados } = await calcularAgregadosArranque('2026-10-01T00:00:00.000Z');
    const serie = agregados.ventas.series.mes;
    const ultimo = serie[serie.length - 1];
    expect(ultimo.v).toBe(80);
    expect(ultimo.g).toBe(8);
  });
});

describe('historial: +ganancia neta de la diferencia', () => {
  it('venta con falta de 30 y bruta 40 muestra +$10.00, no +$40.00', () => {
    const venta = { ...ventaConFaltaYDevolucion(), devoluciones: [] };
    const w = mount(HistorialVentaItem, { props: { venta, expandida: false, editable: false } });
    expect(w.text()).toContain('+$10.00');
    expect(w.text()).not.toContain('+$40.00');
  });

  it('si la falta supera la bruta, la ganancia sale negativa y en rojo', () => {
    const venta = { ...ventaConFaltaYDevolucion(), devoluciones: [], ganancia: 20 };
    const w = mount(HistorialVentaItem, { props: { venta, expandida: false, editable: false } });
    expect(w.text()).toContain('$-10.00');
    expect(w.find('.neg').exists()).toBe(true);
  });
});

describe('comparar períodos: la neta se explica y el color tiene significado', () => {
  // A: bruta 100 − gastos 30 − mermas 10 + arqueo 5 − diferencias 15
  //    + otros ajustes 3 = neta 53. B: todo a cero salvo bruta/neta 40.
  const totales = {
    A: {
      ventas: 500,
      numVentas: 5,
      costo: 400,
      bruta: 100,
      gastos: 30,
      mermas: 10,
      sobrantes: 0,
      ajustesArqueo: 5,
      diferenciasCobro: 15,
      ganancia: 53,
    },
    B: {
      ventas: 400,
      numVentas: 4,
      costo: 360,
      bruta: 40,
      gastos: 0,
      mermas: 0,
      sobrantes: 0,
      ajustesArqueo: 0,
      diferenciasCobro: 0,
      ganancia: 40,
    },
  };
  it('incluye arqueo, diferencias y otros ajustes; las filas suman la neta', () => {
    const { cmpA, cmpB, comparacion } = useCompararPeriodos((ini) =>
      ini.startsWith('2026-01') ? totales.A : totales.B
    );
    cmpA.inicio = '2026-01-01';
    cmpB.inicio = '2025-01-01';
    const f = comparacion.value;
    const por = Object.fromEntries(f.map((x) => [x.concepto, x]));
    expect(por['Ajustes de arqueo'].a).toBe(5);
    expect(por['Diferencias de cobro (no entraron a caja)'].a).toBe(15);
    expect(por['Otros ajustes de inventario'].a).toBe(3);
    const explicada =
      por['Ganancia bruta'].a -
      por['Gastos'].a -
      por['Mermas'].a +
      por['Ajustes de arqueo'].a -
      por['Diferencias de cobro (no entraron a caja)'].a +
      por['Otros ajustes de inventario'].a;
    expect(explicada).toBe(por['Ganancia neta'].a);
  });

  it('subir gastos/costo/mermas/diferencias es malo; subir ventas/neta es bueno', () => {
    const { cmpA, cmpB, comparacion } = useCompararPeriodos((ini) =>
      ini.startsWith('2026-01') ? totales.A : totales.B
    );
    cmpA.inicio = '2026-01-01';
    cmpB.inicio = '2025-01-01';
    const por = Object.fromEntries(comparacion.value.map((x) => [x.concepto, x]));
    for (const c of ['Costo de lo vendido', 'Gastos', 'Mermas', 'Diferencias de cobro (no entraron a caja)'])
      expect(por[c].buenoSiSube, c).toBe(false);
    for (const c of ['Ventas', 'Ganancia bruta', 'Ganancia neta', 'Ajustes de arqueo'])
      expect(por[c].buenoSiSube, c).toBe(true);
  });
});

describe('arqueo anulado hoy no apaga el aviso (Z07-01)', () => {
  it('con solo un arqueo anulado hoy, el aviso de arqueo pendiente suena', async () => {
    const notifMock = vi.fn();
    const orig = window.Notification;
    window.Notification = Object.assign(notifMock, { permission: 'granted', requestPermission: vi.fn() });
    try {
      const config = useConfigStore();
      config.cfg.notifActivo = true;
      config.cfg.horaArqueo = '00:01';
      useProductosStore().productos = [{ id: 'p1', nombre: 'Café', precio: 10, stockMinimo: 0 }];
      await db.config.put({ key: 'ultimaSyncNube', value: new Date().toISOString() });
      await db.arqueos.put({
        id: 'a_anulado',
        fecha: new Date().toISOString(),
        cajaFisica: 0,
        cajaSistema: 0,
        faltanteSobrante: 0,
        anulado: true,
      });
      await useNotificacionesStore().chequearNotificaciones();
      const titulos = notifMock.mock.calls.map((c) => c[0]);
      expect(titulos).toContain('Arqueo pendiente');
    } finally {
      if (orig === undefined) delete window.Notification;
      else window.Notification = orig;
    }
  });
});
