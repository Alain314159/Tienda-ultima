/**
 * Tests de MermaAjuste (Merma / Ajuste + Últimos ajustes).
 *
 * La tarjeta salió de InventarioView en el HITO 1 (2026-12-06) pero el
 * código quedó intacto en src/components/MermaAjuste.vue, sin montar en
 * ninguna vista, hasta que se implementó su destino decidido: Caja
 * (HITO 3, 2026-12-06). Estos tests cubren esa lógica tal cual: merma
 * FIFO real, sobrante que crea lote y el historial de ajustes recientes.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';

async function montar() {
  const wrapper = mount(MermaAjuste, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function sembrarProducto(p) {
  await db.productos.put({ archivado: false, stockMinimo: 5, ...p });
}

async function sembrarLote(l) {
  await db.lotes.put({ cantidadVendida: 0, costo: 1, fecha: '2026-10-01T10:00:00.000Z', ...l });
}

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useAjustesStore().cargarAjustes();
}

/** Dos lotes FIFO: 10 und @ $1 (viejo) + 10 und @ $3 (nuevo). */
async function sembrarInventarioBase() {
  await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und' });
  await sembrarLote({ id: 'lA', productoId: 'p1', cantidadInicial: 10, costo: 1, fecha: '2026-10-01T10:00:00.000Z' });
  await sembrarLote({ id: 'lB', productoId: 'p1', cantidadInicial: 10, costo: 3, fecha: '2026-10-05T10:00:00.000Z' });
  await cargarTodo();
}

async function llenarAjuste(w, { productoId, cantidad, motivo, costoSobrante } = {}) {
  if (productoId) {
    const prod = await db.productos.get(productoId);
    const buscador = w.find('#busq-ajuste');
    if (buscador.exists()) {
      await buscador.setValue(prod?.nombre || '');
      await buscador.trigger('click');
      await flushPromises();
      const item = w.findAll('.drop-item').filter((d) => d.text().includes(prod?.nombre || ''))[0];
      if (item) await item.trigger('click');
      await flushPromises();
    }
  } else if (productoId === '') {
    const cambiar = w.findAll('button').filter((b) => b.text().trim() === 'Cambiar')[0];
    if (cambiar) await cambiar.trigger('click');
    await flushPromises();
  }
  if (cantidad !== undefined) {
    const esSobrante = String(cantidad).trim().startsWith('+') || Number(cantidad) > 0;
    const tipoBtn = w
      .findAll('button')
      .filter((b) => b.text().includes(esSobrante ? 'Añadir (sobrante)' : 'Quitar (merma)'))[0];
    if (tipoBtn) await tipoBtn.trigger('click');
    await w.find('#ajuste-cantidad').setValue(String(cantidad).replace(/^[+-]/, ''));
  }
  if (motivo) await w.find('#ajuste-motivo').setValue(motivo);
  if (costoSobrante !== undefined && w.find('#ajuste-costo').exists()) {
    await w.find('#ajuste-costo').setValue(costoSobrante);
  }
}

async function clickAjuste(w) {
  await w
    .findAll('button')
    .filter((b) => b.text().includes('Registrar ajuste'))[0]
    .trigger('click');
  await new Promise((r) => setTimeout(r, 150));
  await flushPromises();
  // Desde MEJORAS 2.4 «Registrar ajuste» no escribe directo: abre una
  // confirmación con el detalle FIFO. Aceptarla aquí (los casos de
  // validación no abren confirmación: no hay nada que aceptar).
  const ui = useUIStore();
  if (ui.confirm.activo) {
    ui.okConfirm();
    await flushPromises();
  }
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  // Limpieza TOTAL (6.1): sin ella, filas de otros tests (cambios,
  // descartes, syncMeta, pasivos, auditorias…) contaminan los conteos y
  // los fallos dependen del orden de ejecución.
  await Promise.all(
    [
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
      'asientos',
      'pasivos',
      'auditorias',
      'config',
      'cambios',
      'descartes',
      'syncMeta',
    ].map((t) => db.table(t).clear())
  );
  await cargarTodo();
});

// ============================================================
// MERMA — consume lotes FIFO reales
// ============================================================
describe('MermaAjuste: merma', () => {
  it('merma simple consume el lote más viejo y registra la pérdida a costo', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarInventarioBase();

    const w = await montar();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '-5', motivo: 'robo' });
    await clickAjuste(w);

    await esperar(() => useAjustesStore().ajustes.length === 1);
    const aj = (await db.ajustes.toArray())[0];
    expect(aj.cantidad).toBe(-5);
    expect(aj.motivo).toBe('robo');
    expect(aj.productoNombre).toBe('Aceite');
    // FIFO: 5 × $1 = $5 de pérdida
    expect(aj.costoPerdida).toBe(5);
    expect(aj.lotesUsados).toEqual([{ loteId: 'lA', cantidad: 5, costo: 1 }]);

    // Lote viejo consumido, stock 15
    expect((await db.lotes.get('lA')).cantidadVendida).toBe(5);
    expect(useLotesStore().stock('p1')).toBe(15);
    // Formulario reseteado
    expect(w.find('#busq-ajuste').exists()).toBe(true); // formulario reseteado: vuelve el buscador
    w.unmount();
  });

  it('merma que cruza lotes usa FIFO encadenado', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarInventarioBase();

    const w = await montar();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '-12', motivo: 'merma' });
    await clickAjuste(w);

    await esperar(() => useAjustesStore().ajustes.length === 1);
    const aj = (await db.ajustes.toArray())[0];
    // 10 × $1 + 2 × $3 = $16
    expect(aj.costoPerdida).toBe(16);
    expect(aj.lotesUsados).toEqual([
      { loteId: 'lA', cantidad: 10, costo: 1 },
      { loteId: 'lB', cantidad: 2, costo: 3 },
    ]);
    expect((await db.lotes.get('lA')).cantidadVendida).toBe(10);
    expect((await db.lotes.get('lB')).cantidadVendida).toBe(2);
    expect(useLotesStore().stock('p1')).toBe(8);
    w.unmount();
  });

  it('merma mayor que el stock rechazada sin escribir', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarInventarioBase();

    const w = await montar();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '-25', motivo: 'robo' });
    await clickAjuste(w);
    expect(errSpy).toHaveBeenCalledWith('Solo quedan 20 unidades en stock de este producto', expect.anything());
    expect(await db.ajustes.count()).toBe(0);
    expect((await db.lotes.get('lA')).cantidadVendida).toBe(0);
    w.unmount();
  });

  it('validaciones: producto, cantidad 0/Infinity', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarInventarioBase();

    const w = await montar();
    // (el early-return NO resetea el formulario: cada caso fija TODOS los campos)
    await llenarAjuste(w, { productoId: '', cantidad: '-5', motivo: 'robo' }); // sin producto
    await clickAjuste(w);
    await llenarAjuste(w, { productoId: 'p1', cantidad: '', motivo: 'robo' }); // sin cantidad
    await clickAjuste(w);
    await llenarAjuste(w, { productoId: 'p1', cantidad: '1e999', motivo: 'robo' }); // Infinity
    await clickAjuste(w);
    // sin motivo ya no es error: hay motivo por defecto (2026-12-22)
    expect(errSpy).toHaveBeenCalledTimes(3);
    expect(await db.ajustes.count()).toBe(0);
    w.unmount();
  });
});

// ============================================================
// SOBRANTE — crea lote nuevo
// ============================================================
describe('MermaAjuste: sobrante', () => {
  it('sobrante crea un lote nuevo al costo indicado y suma al valor', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarInventarioBase();
    const valorAntes = useLotesStore().valorInventario; // 10×1 + 10×3 = 40

    const w = await montar();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '8', motivo: 'sobrante', costoSobrante: '2' });
    await clickAjuste(w);

    await esperar(() => useLotesStore().lotes.length === 3);
    const loteNuevo = (await db.lotes.toArray()).find((l) => l.id !== 'lA' && l.id !== 'lB');
    expect(loteNuevo.cantidadInicial).toBe(8);
    expect(loteNuevo.costo).toBe(2);
    expect(loteNuevo.cantidadVendida).toBe(0);
    expect(useLotesStore().stock('p1')).toBe(28);
    expect(useLotesStore().valorInventario).toBe(valorAntes + 16);

    const aj = (await db.ajustes.toArray())[0];
    expect(aj.cantidad).toBe(8);
    expect(aj.costoPerdida).toBe(0);
    w.unmount();
  });

  it('costo del sobrante: negativo e Infinity rechazados', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarInventarioBase();

    const w = await montar();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '5', motivo: 'sobrante', costoSobrante: '-3' });
    await clickAjuste(w);
    await llenarAjuste(w, { productoId: 'p1', cantidad: '5', motivo: 'sobrante', costoSobrante: '1e999' });
    await clickAjuste(w);
    expect(errSpy).toHaveBeenCalledTimes(2);
    expect(await db.lotes.count()).toBe(2);
    expect(await db.ajustes.count()).toBe(0);
    w.unmount();
  });
});

// ============================================================
// ÚLTIMOS AJUSTES — historial junto a Merma
// ============================================================
describe('MermaAjuste: últimos ajustes', () => {
  it('ajustes recientes: lista con motivo, signo y pérdida', async () => {
    await sembrarInventarioBase();
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '-3', motivo: 'merma' });
    await clickAjuste(w);
    // Esperar al ajuste en el store (no al texto: la etiqueta del campo
    // ya contiene «merma» y un esperar por texto devolvería al instante).
    await esperar(() => useAjustesStore().ajustes.length === 1);

    // En "Últimos ajustes": nombre, motivo, -3 y pérdida $3.00
    expect(w.text()).toContain('Aceite');
    expect(w.text()).toContain('merma');
    expect(w.text()).toContain('-3');
    expect(w.text()).toContain('-$3.00');
    w.unmount();
  });

  it('sin ajustes muestra el vacío explícito', async () => {
    const w = await montar();
    expect(w.text()).toContain('Sin ajustes');
    w.unmount();
  });

  it('M4a: el sobrante con costo 0 no muestra "- $0,00" en el historial', async () => {
    await sembrarInventarioBase();
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    // Sobrante de 2 unidades con costo 0: no hay pérdida que mostrar.
    await llenarAjuste(w, { productoId: 'p1', cantidad: '2', costoSobrante: '0', motivo: 'sobrante' });
    await clickAjuste(w);
    await esperar(() => useAjustesStore().ajustes.length === 1);
    expect(w.text()).toContain('+2');
    expect(w.text()).not.toContain('-$0.00');
    expect(w.text()).not.toContain('- $0.00');
    w.unmount();
  });

  it('la merma con costo 0 sí muestra "- $0.00" (el 0 es información)', async () => {
    // Lote con costo 0: la pérdida de la merma es $0.00 y debe verse.
    await sembrarProducto({ id: 'p0', nombre: 'Gratis', precio: 0, unidad: 'und' });
    await sembrarLote({ id: 'l0', productoId: 'p0', cantidadInicial: 5, costo: 0, fecha: '2026-10-01T10:00:00.000Z' });
    await cargarTodo();
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    await llenarAjuste(w, { productoId: 'p0', cantidad: '-1', motivo: 'merma' });
    await clickAjuste(w);
    await esperar(() => useAjustesStore().ajustes.length === 1);
    expect(w.text()).toContain('-1');
    expect(w.text()).toContain('-$0.00');
    w.unmount();
  });
});
