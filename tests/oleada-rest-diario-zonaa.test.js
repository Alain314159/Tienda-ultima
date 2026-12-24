/**
 * Oleada restantes 2026-12-24, zona A (diario sin fricción):
 * - Z01-01 errata en Ventas: «cafee» sugiere «Café» tocable que solo
 *   rellena la búsqueda, nunca añade al carrito.
 * - Z01-52 favorito agotado visible como «Agotado», no desaparece.
 * - Z01-55 fila «Más vendidos» de un toque, sin repetir favoritos.
 * - Z02-73 ventana de deshacer cobro de 30 s (antes 8 s).
 * - Z10-01 Inicio no pinta ceros falsos: «Cargando…»/error+reintento
 *   mientras la ventana de hoy no resolvió (contrato en la vista).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { prepararIndice, sugerenciasErrata, buscarEnIndice } from '../src/utils/buscarProductos';
import { VENTANA_DESHACER_COBRO_MS } from '../src/constants';
import { db } from '../src/db';
import VentasView from '../src/views/VentasView.vue';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useUIStore } from '../src/stores/useUIStore';

describe('Z01-01 sugerenciasErrata', () => {
  const catalogo = [
    { id: 'cafe', nombre: 'Café molido 500 g' },
    { id: 'arroz', nombre: 'Arroz 5 lb' },
    { id: 'leche', nombre: 'Leche en polvo' },
    { id: 'viejo', nombre: 'Cafee viejo', archivado: true },
  ];
  const indice = prepararIndice(catalogo);

  it('«cafee» sugiere Café y la búsqueda normal sigue sin encontrar (Enter no añade)', () => {
    expect(buscarEnIndice(indice, 'cafee').resultados).toEqual([]);
    expect(buscarEnIndice(indice, 'cafee').ganadorEnterId).toBeNull();
    expect(sugerenciasErrata(indice, 'cafee').map((p) => p.id)).toEqual(['cafe']);
  });

  it('palabra larga admite 2 ediciones; corta solo 1; sin parecido no sugiere', () => {
    expect(sugerenciasErrata(indice, 'lechi').map((p) => p.id)).toEqual(['leche']);
    expect(sugerenciasErrata(indice, 'xyzq')).toEqual([]);
    expect(sugerenciasErrata(indice, 'ca')).toEqual([]);
    expect(sugerenciasErrata(indice, '')).toEqual([]);
  });

  it('no sugiere archivados ni la palabra exacta', () => {
    expect(sugerenciasErrata(indice, 'cafe').map((p) => p.id)).not.toContain('viejo');
    expect(sugerenciasErrata(indice, 'arroz')).toEqual([]);
  });
});

describe('Z02-73 ventana de deshacer cobro', () => {
  it('30 s y useCobro la usa en el toast de Deshacer', () => {
    expect(VENTANA_DESHACER_COBRO_MS).toBe(30000);
    const fuente = readFileSync('src/composables/useCobro.ts', 'utf8');
    expect(fuente).toContain("'Deshacer', deshacerCobro, VENTANA_DESHACER_COBRO_MS");
  });
});

describe('Z10-01 Inicio sin ceros falsos (contrato de la vista)', () => {
  it('Hoy dice Cargando/error con reintento antes que pintar $0', () => {
    const fuente = readFileSync('src/views/DashboardView.vue', 'utf8');
    expect(fuente).toContain('cargandoHoy && !hayDatosHoy');
    expect(fuente).toContain('Cargando el resumen de hoy…');
    expect(fuente).toContain('errorHoy && !hayDatosHoy');
    expect(fuente).toContain('No se pudo cargar el resumen de hoy.');
    expect(fuente).not.toContain('cargarVentanaHoy().catch(() => undefined)');
  });
});

describe('Ventas: favorito agotado, más vendidos y errata en pantalla', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    localStorage.clear();
    await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear()]);
  });

  async function montar() {
    await db.productos.bulkPut([
      { id: 'cafe', nombre: 'Café', precio: 100, archivado: false, favorito: true },
      { id: 'arroz', nombre: 'Arroz', precio: 50, archivado: false },
    ]);
    // Café favorito SIN lote (agotado); Arroz con stock y vendido.
    await db.lotes.put({
      id: 'l-arroz',
      productoId: 'arroz',
      cantidadInicial: 10,
      cantidadVendida: 3,
      costo: 30,
      fecha: new Date().toISOString(),
    });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [{ productoId: 'arroz', nombre: 'Arroz', cantidad: 3, precio: 50, costo: 30, ganancia: 60 }],
      total: 150,
      ganancia: 60,
      anulada: false,
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
    const wrapper = mount(VentasView, { global: { stubs: { teleport: true } } });
    await flushPromises();
    return wrapper;
  }

  it('Z01-52/Z01-55: favorito agotado se nombra y Más vendidos ofrece Arroz', async () => {
    const wrapper = await montar();
    const texto = wrapper.text();
    expect(texto).toContain('★ Café');
    expect(texto).toContain('Agotado');
    expect(texto).toContain('Más vendidos');
    const botonArroz = wrapper.findAll('button').find((b) => b.text().includes('Arroz ·'));
    expect(botonArroz).toBeTruthy();
    await botonArroz.trigger('click');
    await flushPromises();
    expect(useVentasStore().carrito.some((i) => i.productoId === 'arroz')).toBe(true);
  });

  it('Z01-01: «cafee» sin coincidencias sugiere Café y tocarlo solo rellena la búsqueda', async () => {
    const wrapper = await montar();
    const input = wrapper.find('#busq-venta');
    await input.trigger('focus');
    await input.setValue('cafee');
    await flushPromises();
    expect(wrapper.text()).toContain('Sin coincidencias');
    expect(wrapper.text()).toContain('¿Quisiste decir…?');
    const chip = wrapper.findAll('button').find((b) => b.text().trim() === 'Café');
    expect(chip).toBeTruthy();
    await chip.trigger('click');
    await flushPromises();
    expect(useUIStore().busqVenta).toBe('Café');
    expect(useVentasStore().carrito).toEqual([]);
  });
});
