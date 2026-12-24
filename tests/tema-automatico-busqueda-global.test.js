/**
 * Oleada calma: tema automático según el sistema + búsqueda global
 * completa (producto, cliente, venta y gasto, además de compra y
 * fiado que ya existían).
 *
 * Tema: la preferencia guardada es claro/oscuro/automático; lo que se
 * pinta es el tema efectivo. Con automático manda
 * `prefers-color-scheme` y cambia solo cuando cambia el sistema; con
 * claro/oscuro fijo el sistema no lo mueve. Instalación nueva nace en
 * automático; quien ya eligió claro u oscuro lo conserva.
 *
 * Búsqueda: el cliente del directorio aparece aunque ya no deba y se
 * encuentra por teléfono; venta y gasto se encuentran también por
 * fecha y muestran importe y fecha; los resultados van agrupados.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import {
  resolverTema,
  esPreferenciaTema,
  etiquetaPreferenciaTema,
  sistemaOscuroActual,
  escucharTemaSistema,
} from '../src/utils/tema';
import { crearCfgPorDefecto } from '../src/configCampos';
import { sanearCfgImportada } from '../src/stores/backup/sanearCfg';
import { useConfigStore } from '../src/stores/useConfigStore';
import GlobalSearch from '../src/components/GlobalSearch.vue';

/** matchMedia falso y controlable: `cambiar` dispara el evento change. */
function instalarMatchMedia(oscuroInicial) {
  const oyentes = new Set();
  const consulta = {
    matches: oscuroInicial,
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_tipo, fn) => oyentes.add(fn),
    removeEventListener: (_tipo, fn) => oyentes.delete(fn),
    addListener: (fn) => oyentes.add(fn),
    removeListener: (fn) => oyentes.delete(fn),
  };
  const original = window.matchMedia;
  window.matchMedia = vi.fn(() => consulta);
  return {
    cambiar(oscuro) {
      consulta.matches = oscuro;
      for (const fn of [...oyentes]) fn({ matches: oscuro });
    },
    oyentes,
    restaurar() {
      window.matchMedia = original;
    },
  };
}

describe('utils/tema: regla única del tema efectivo', () => {
  it('automático sigue al sistema; claro y oscuro fijos no se mueven', () => {
    expect(resolverTema('auto', true)).toBe('dark');
    expect(resolverTema('auto', false)).toBe('light');
    expect(resolverTema('dark', false)).toBe('dark');
    expect(resolverTema('light', true)).toBe('light');
    // Un valor corrupto se comporta como automático, no rompe.
    expect(resolverTema('rosa', true)).toBe('dark');
    expect(resolverTema(undefined, false)).toBe('light');
  });

  it('valida preferencias y las nombra en español serio', () => {
    expect(esPreferenciaTema('auto')).toBe(true);
    expect(esPreferenciaTema('dark')).toBe(true);
    expect(esPreferenciaTema('rosa')).toBe(false);
    expect(etiquetaPreferenciaTema('auto')).toBe('Automático');
    expect(etiquetaPreferenciaTema('dark')).toBe('Oscuro');
    expect(etiquetaPreferenciaTema('light')).toBe('Claro');
  });

  it('sin matchMedia el sistema se lee claro y escuchar no rompe', () => {
    expect(sistemaOscuroActual(null)).toBe(false);
    expect(
      sistemaOscuroActual(() => {
        throw new Error('sin media');
      })
    ).toBe(false);
    const baja = escucharTemaSistema(() => undefined, null);
    expect(() => baja()).not.toThrow();
  });

  it('escucharTemaSistema avisa del cambio y la baja deja de avisar', () => {
    const oyentes = new Set();
    const consulta = {
      matches: false,
      addEventListener: (_t, fn) => oyentes.add(fn),
      removeEventListener: (_t, fn) => oyentes.delete(fn),
    };
    const vistos = [];
    const baja = escucharTemaSistema(
      (o) => vistos.push(o),
      () => consulta
    );
    for (const fn of [...oyentes]) fn({ matches: true });
    baja();
    for (const fn of [...oyentes]) fn({ matches: false });
    expect(vistos).toEqual([true]);
  });
});

describe('config: automático por defecto, elección guardada se respeta', () => {
  it('instalación nueva nace en automático', () => {
    expect(crearCfgPorDefecto().tema).toBe('auto');
  });

  it('un respaldo con auto/claro/oscuro importa; uno inválido se ignora con aviso', () => {
    expect(sanearCfgImportada({ tema: 'auto' }).cfg.tema).toBe('auto');
    expect(sanearCfgImportada({ tema: 'dark' }).cfg.tema).toBe('dark');
    expect(sanearCfgImportada({ tema: 'light' }).cfg.tema).toBe('light');
    const malo = sanearCfgImportada({ tema: 'rosa' });
    expect(malo.cfg.tema).toBeUndefined();
    expect(malo.avisos.length).toBeGreaterThan(0);
  });
});

describe('useConfigStore: tema efectivo vivo según el sistema', () => {
  let media;
  beforeEach(() => {
    setActivePinia(createPinia());
  });
  afterEach(() => media?.restaurar());

  it('con automático cambia solo cuando el sistema cambia, sin tocar la preferencia', async () => {
    media = instalarMatchMedia(false);
    const config = useConfigStore();
    expect(config.cfg.tema).toBe('auto');
    expect(config.temaEfectivo).toBe('light');

    media.cambiar(true);
    expect(config.temaEfectivo).toBe('dark');
    expect(config.cfg.tema).toBe('auto');

    media.cambiar(false);
    expect(config.temaEfectivo).toBe('light');
  });

  it('con oscuro fijo el sistema en claro no lo mueve (y al revés)', () => {
    media = instalarMatchMedia(false);
    const config = useConfigStore();
    config.cambiarTema('dark');
    expect(config.temaEfectivo).toBe('dark');
    media.cambiar(true);
    media.cambiar(false);
    expect(config.temaEfectivo).toBe('dark');

    config.cambiarTema('light');
    media.cambiar(true);
    expect(config.temaEfectivo).toBe('light');
  });

  it('el botón del encabezado fija el contrario al visible desde automático', () => {
    media = instalarMatchMedia(true);
    const config = useConfigStore();
    expect(config.temaEfectivo).toBe('dark');
    config.toggleTema();
    expect(config.cfg.tema).toBe('light');
    expect(config.temaEfectivo).toBe('light');
    config.toggleTema();
    expect(config.cfg.tema).toBe('dark');
  });
});

describe('Búsqueda global completa: producto, cliente, venta y gasto', () => {
  const state = {
    productos: [{ id: 'p1', nombre: 'Café molido 250 g', codigo: '750123', precio: 450, unidad: 'paquete' }],
    clientes: [
      { id: 'c1', nombre: 'María Pérez', telefono: '5815 4333', notas: 'Vecina del parque' },
      { id: 'c2', nombre: 'Juan Sin Deuda', telefono: '5550000' },
    ],
    ventas: [
      {
        id: 'v1',
        fecha: '2026-12-24T10:30:00.000Z',
        metodoPago: 'fiado',
        items: [{ nombre: 'Café molido 250 g' }],
        total: 450,
      },
      {
        id: 'v-anulada',
        fecha: '2026-12-24T11:00:00.000Z',
        anulada: true,
        items: [{ nombre: 'Café anulado' }],
        total: 1,
      },
    ],
    gastos: [
      { id: 'g1', fecha: '2026-12-23T09:00:00.000Z', categoria: 'Transporte', concepto: 'Viaje a Holguín', monto: 300 },
    ],
    compras: [{ id: 'co1', fecha: '2026-12-22T09:00:00.000Z', productoNombre: 'Café en grano', total: 2000 }],
    fiados: [
      {
        id: 'f1',
        cliente: 'María Pérez',
        clienteId: 'c1',
        fechaVenta: '2026-12-24T10:30:00.000Z',
        total: 450,
        abonado: 50,
        estado: 'pendiente',
        abonos: [{ monto: 50 }],
      },
    ],
    stockDe: () => 4,
    saldoClienteDe: (id) => (id === 'c1' ? 400 : 0),
    formatMoney: (v) => '$' + v,
  };

  async function buscar(texto) {
    const wrapper = mount(GlobalSearch, { props: { abierto: true, state } });
    await wrapper.find('input').setValue(texto);
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    return wrapper;
  }

  it('sin escribir explica qué se puede buscar', async () => {
    const wrapper = mount(GlobalSearch, { props: { abierto: true, state } });
    expect(wrapper.text()).toContain('Escribe un producto, un cliente, una venta o un gasto');
    wrapper.unmount();
  });

  it('«maria» encuentra a la cliente con su deuda y su fiado, agrupados', async () => {
    const wrapper = await buscar('maria');
    const texto = wrapper.text();
    expect(texto).toContain('Clientes · 1');
    expect(texto).toContain('María Pérez');
    expect(texto).toContain('Debe $400');
    expect(texto).toContain('5815 4333');
    expect(texto).toContain('Fiados pendientes · 1');
    expect(texto).toContain('Debe $400 · Venta del 24/12/2026');

    // Tocar la cliente emite su ficha (App.vue la abre en /clientes/:id).
    const opcionCliente = wrapper
      .findAll('[role="option"]')
      .find((o) => o.attributes('aria-label')?.includes('Cliente'));
    await opcionCliente.trigger('click');
    expect(wrapper.emitted('ir')).toEqual([['clientes', 'cliente:c1']]);
    wrapper.unmount();
  });

  it('un cliente sin deuda se encuentra por teléfono sin espacios', async () => {
    const wrapper = await buscar('5550000');
    expect(wrapper.text()).toContain('Juan Sin Deuda');
    expect(wrapper.text()).toContain('Sin deuda');
    wrapper.unmount();
  });

  it('«cafe» agrupa producto, venta y compra con precio, importe y fecha; la anulada no sale', async () => {
    const wrapper = await buscar('cafe');
    const texto = wrapper.text();
    expect(texto).toContain('Productos · 1');
    expect(texto).toContain('$450 / paquete · Stock 4 · Código 750123');
    expect(texto).toContain('Ventas · 1');
    expect(texto).toContain('$450 · 24/12/2026 · Fiado');
    expect(texto).toContain('Compras · 1');
    expect(texto).toContain('$2000 · 22/12/2026');
    expect(texto).not.toContain('Café anulado');
    wrapper.unmount();
  });

  it('el gasto se encuentra por concepto y por fecha, con importe y fecha', async () => {
    const porConcepto = await buscar('holguin');
    expect(porConcepto.text()).toContain('Gastos · 1');
    expect(porConcepto.text()).toContain('Transporte: Viaje a Holguín');
    expect(porConcepto.text()).toContain('$300 · 23/12/2026');
    porConcepto.unmount();

    const porFecha = await buscar('23/12/2026');
    expect(porFecha.text()).toContain('Transporte: Viaje a Holguín');
    porFecha.unmount();
  });

  it('sin resultados lo dice con la palabra buscada, sin inventar nada', async () => {
    const wrapper = await buscar('xilofono');
    expect(wrapper.text()).toContain('Sin resultados para «xilofono»');
    expect(wrapper.findAll('[role="option"]')).toHaveLength(0);
    wrapper.unmount();
  });
});
