/**
 * Oleada 1 zona CAJA (frentes 16/17 + pruebas web #3/#28):
 * - «Cerrar el día» es arqueo + resumen de hoy + copia fuera: no cierra
 *   el período ni congela la ganancia. «Cerrar el período» es otra
 *   tarjeta, con su guarda.
 * - «Puedes sacar ahora» y el máximo al sacar nunca superan el efectivo
 *   real en caja; lo que está en mercancía o por cobrar se nombra aparte.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { puedesSacarAhora, noEstaEnEfectivo, mensajeMaximoSacar } from '../src/services/puedesSacar';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { errorCargaInicio } from '../src/stores/cargaInicio';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const PERIODO_INI = '2026-12-01T00:00:00.000Z';
const TABLAS = [
  'productos',
  'lotes',
  'ventas',
  'compras',
  'ajustes',
  'arqueos',
  'movCaja',
  'cierres',
  'capital',
  'retiros',
  'socios',
  'distribuciones',
  'gastos',
  'fiados',
  'config',
  'cambios',
  'turnos',
];

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all(TABLAS.map((t) => db.table(t).clear()));
  await db.config.put({ key: 'cfg', value: { capitalInicial: 0, periodoInicio: PERIODO_INI } });
  const config = useConfigStore();
  config.cfg.capitalInicial = 0;
  config.cfg.periodoInicio = PERIODO_INI;
});

async function cargar() {
  await Promise.all([
    useCapitalStore().cargarCapital(),
    useCapitalStore().cargarRetiros(),
    useVentasStore().cargarVentas(),
    useComprasStore().cargarCompras(),
    useGastosStore().cargarGastos(),
    useCajaStore().cargarMovCaja(),
    useCajaStore().cargarArqueos(),
    useCierresStore().cargarCierres(),
  ]);
}

describe('puedesSacarAhora (#3/#28)', () => {
  it('con caja a 0 y patrimonio en mercancía/por cobrar, puedes sacar 0', () => {
    expect(puedesSacarAhora(1500, 0)).toBe(0);
    expect(noEstaEnEfectivo(1500, 0)).toBe(1500);
    const msg = mensajeMaximoSacar(1500, 0);
    expect(msg).toContain('El retiro máximo es $0.00');
    expect(msg).toContain('podrán retirarse cuando se conviertan en efectivo');
    expect(msg).not.toContain('Máximo');
  });

  it('el máximo es el efectivo real, no el patrimonio (#28: 1170 vs 450)', () => {
    expect(puedesSacarAhora(1170, 450)).toBe(450);
    expect(noEstaEnEfectivo(1170, 450)).toBe(720);
    expect(mensajeMaximoSacar(1170, 450)).toContain('El retiro máximo es $450.00');
  });

  it('si lo tuyo es menos que la caja, el máximo es lo tuyo y no hay resto', () => {
    expect(puedesSacarAhora(400, 650)).toBe(400);
    expect(noEstaEnEfectivo(400, 650)).toBe(0);
    expect(mensajeMaximoSacar(400, 650)).toContain('El retiro máximo es $400.00');
  });

  it('caja negativa o disponible negativo: nunca un máximo negativo', () => {
    expect(puedesSacarAhora(500, -100)).toBe(0);
    expect(puedesSacarAhora(-50, 500)).toBe(0);
  });
});

describe('sacar dinero: el máximo nunca supera el efectivo real', () => {
  it('con inventario y caja 0 no se puede sacar nada, y el mensaje lo dice', async () => {
    // Metió 1500 y compró mercancía por 1500: patrimonio 1500, caja 0.
    await db.capital.put({ id: 'k1', fecha: '2026-12-02T10:00:00.000Z', monto: 1500, nota: '', socioId: null });
    await db.compras.put({ id: 'c1', fecha: '2026-12-03T10:00:00.000Z', total: 1500, anulada: false, items: [] });
    await cargar();
    const capital = useCapitalStore();
    expect(capital.disponibleDueno).toBe(1500);
    expect(await saldoCajaFresco()).toBe(0);
    await expect(capital.registrarSalidaDueno({ monto: 1, concepto: 'x', saco: 'inversion' })).rejects.toThrow(
      /El retiro máximo de la (?:inversión|ganancia disponible) es \$0\.00/
    );
    expect(await db.retiros.count()).toBe(0);
  });

  it('retiro máximo = efectivo en caja; un peso más se rechaza con ese máximo', async () => {
    await db.capital.put({ id: 'k1', fecha: '2026-12-02T10:00:00.000Z', monto: 1500, nota: '', socioId: null });
    await db.compras.put({ id: 'c1', fecha: '2026-12-03T10:00:00.000Z', total: 1050, anulada: false, items: [] });
    await cargar();
    const capital = useCapitalStore();
    expect(await saldoCajaFresco()).toBe(450);
    await expect(capital.registrarSalidaDueno({ monto: 9999, concepto: 'x', saco: 'inversion' })).rejects.toThrow(
      /El retiro máximo de la (?:inversión|ganancia disponible) es \$450\.00/
    );
    await expect(capital.registrarSalidaDueno({ monto: 451, concepto: 'x', saco: 'inversion' })).rejects.toThrow(
      /El retiro máximo de la (?:inversión|ganancia disponible) es \$450\.00/
    );
    expect(await db.retiros.count()).toBe(0);
    await capital.registrarSalidaDueno({ monto: 450, concepto: 'todo el efectivo', saco: 'inversion' });
    expect(await saldoCajaFresco()).toBe(0);
  });
});

describe('cerrar el período: guarda de carga (frente 17)', () => {
  it('con la carga de inicio fallida no congela nada', async () => {
    errorCargaInicio.value = ['ventas'];
    try {
      await expect(useCierresStore().cerrarPeriodo()).rejects.toThrow(/No se pudo cargar todo/);
      expect(await db.cierres.count()).toBe(0);
      expect(useConfigStore().cfg.periodoInicio).toBe(PERIODO_INI);
    } finally {
      errorCargaInicio.value = [];
    }
  });
});

describe('cerrar el día no toca período ni ganancia', () => {
  it('arquear (cerrar el día) deja periodoInicio, cierres y ganancia igual', async () => {
    await db.capital.put({ id: 'k1', fecha: '2026-12-02T10:00:00.000Z', monto: 500, nota: '', socioId: null });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      total: 100,
      ganancia: 40,
      metodoPago: 'efectivo',
      anulada: false,
      items: [{ productoId: 'p1', cantidad: 1, precio: 100, costo: 60 }],
    });
    await cargar();
    const caja = useCajaStore();
    const cierres = useCierresStore();
    const config = useConfigStore();
    const gananciaAntes = cierres.gananciaNetaPeriodo;
    expect(caja.saldoCaja).toBe(600);

    // Cerrar el día = contar la caja (arqueo que cuadra).
    await caja.hacerArqueo(600, 0, 'cierre del día');

    expect(config.cfg.periodoInicio).toBe(PERIODO_INI);
    expect(await db.cierres.count()).toBe(0);
    expect(cierres.gananciaNetaPeriodo).toBe(gananciaAntes);
    expect(caja.saldoCaja).toBe(600);
  });

  it('la superficie separa día y período y no promete cerrar el período al cerrar el día', async () => {
    await db.capital.put({ id: 'k1', fecha: '2026-12-02T10:00:00.000Z', monto: 1500, nota: '', socioId: null });
    await db.compras.put({ id: 'c1', fecha: '2026-12-03T10:00:00.000Z', total: 1500, anulada: false, items: [] });
    await cargar();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() => expect(w.text()).toContain('Cerrar el día'));
    const texto = w.text();
    expect(texto).toContain('no cierra el período');
    expect(texto).toContain('Cerrar el período');
    expect(texto).toContain('Registrar arqueo');
    expect(texto).toContain('Copia fuera del teléfono');
    expect(texto).toContain('Ventas de hoy');
    expect(texto).not.toContain('Arquea la caja y cierra el período directamente');
    // #3 en Caja: patrimonio 1500 en mercancía, caja 0 → puedes sacar 0.
    expect(texto).toContain('Inversión: $1,500.00 · Ganancia disponible: $0.00');
    expect(texto).toContain('aún no son efectivo');
    w.unmount();
  });
});
