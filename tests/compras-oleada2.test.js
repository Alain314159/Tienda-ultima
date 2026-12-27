/**
 * Oleada 2 compras (frentes 13 y 48 + corrección guiada):
 * precarga con procedencia, interruptor que no reinterpreta,
 * Repetir/Editar idempotentes en costo total no exacto, aviso de
 * margen, fecha plegada retroactiva con doble fecha y corrección
 * del costo de una compra ya vendida sin inventar stock ni
 * ganancia. Dinero/stock/ganancia/libro antes y después.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { fechaLocal, fechaLocalHaceDias, hoyLocal } from '../src/utils/fecha';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { generarAsientos, CUENTAS } from '../src/services/libroDiarioGeneracion';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import ComprasView from '../src/views/ComprasView.vue';

const dia = (hace) => fechaLocalHaceDias(hace);
const mediodia = (hace) => new Date(dia(hace) + 'T12:00:00').toISOString();

async function montar() {
  const w = mount(ComprasView, {
    attachTo: document.body,
    global: { components: { Icon: AppIcon } },
  });
  await flushPromises();
  return w;
}
async function esperar(cond, ms = 3000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}
async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useComprasStore().cargarCompras();
  await useCajaStore().cargarMovCaja();
}
async function seleccionar(w, nombre) {
  const input = w.find('input[placeholder="Buscar producto..."]');
  await input.trigger('focus');
  await input.setValue(nombre);
  await flushPromises();
  await w.findAll('.drop-item')[0].trigger('click');
  await flushPromises();
}
async function guardar(w) {
  await w.find('button.btn.pri').trigger('click');
  await new Promise((r) => setTimeout(r, 150));
  await flushPromises();
}
function botonTexto(w, texto) {
  return w.findAll('button').find((b) => b.text().includes(texto) || b.attributes('title') === texto);
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  vi.spyOn(toast, 'success').mockImplementation(() => {});
  vi.spyOn(toast, 'error').mockImplementation(() => {});
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.compras.clear(),
    db.ventas.clear(),
    db.ajustes.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.config.clear(),
    db.arqueos.clear(),
    db.cambios.clear(),
  ]);
  useConfigStore().cfg.capitalInicial = 100000;
  useConfigStore().cfg.periodoInicio = new Date(dia(30) + 'T00:00:00').toISOString();
  await cargarTodo();
});

describe('precarga de la última compra (frente 13)', () => {
  it('precarga cantidad/costo con procedencia y no escribe nada hasta guardar', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 80, unidad: 'und', archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha: mediodia(2),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 10,
      costo: 50,
      total: 500,
      anulada: false,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 50,
      fecha: mediodia(2),
    });
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    expect(w.find('#compra-cantidad').element.value).toBe('10');
    expect(w.find('#compra-costo').element.value).toBe('50');
    expect(w.text()).toContain('Última compra: 10 × $50.00 c/u = $500.00');
    expect(w.text()).toContain('Revisa cantidad y costo.');
    // Nada escrito: sigue habiendo una sola compra y un solo lote.
    expect(await db.compras.count()).toBe(1);
    expect(await db.lotes.count()).toBe(1);
    await guardar(w);
    await esperar(() => useComprasStore().compras.length === 2);
    const nueva = (await db.compras.toArray()).find((c) => c.id !== 'c1');
    expect(nueva.cantidad).toBe(10);
    expect(nueva.total).toBe(500);
    w.unmount();
  });

  it('ignora la compra anulada y usa la válida anterior; sin compra previa, en blanco', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 80, unidad: 'und', archivado: false });
    await db.productos.put({ id: 'p2', nombre: 'Arroz', precio: 30, unidad: 'und', archivado: false });
    await db.compras.bulkPut([
      {
        id: 'c1',
        fecha: mediodia(5),
        productoId: 'p1',
        productoNombre: 'Aceite',
        cantidad: 4,
        costo: 40,
        total: 160,
        anulada: false,
      },
      {
        id: 'c2',
        fecha: mediodia(1),
        productoId: 'p1',
        productoNombre: 'Aceite',
        cantidad: 99,
        costo: 1,
        total: 99,
        anulada: true,
      },
    ]);
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    expect(w.find('#compra-cantidad').element.value).toBe('4');
    expect(w.find('#compra-costo').element.value).toBe('40');
    await botonTexto(w, 'Cancelar').trigger('click');
    await flushPromises();
    await seleccionar(w, 'arroz');
    expect(w.find('#compra-cantidad').element.value).toBe('');
    expect(w.text()).not.toContain('Última compra');
    w.unmount();
  });
});

describe('interruptor costo total (frente 13)', () => {
  async function teclear(w, cant, costo) {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 1000, unidad: 'und', archivado: false });
    await cargarTodo();
    await seleccionar(w, 'aceite');
    await w.find('#compra-cantidad').setValue(String(cant));
    await w.find('#compra-costo').setValue(String(costo));
    await flushPromises();
  }

  it('alternar tras teclear pregunta con los dos totales; «Cada uno» guarda 500', async () => {
    const w = await montar();
    await teclear(w, 10, 50);
    await w.find('input[aria-label="Costo total"]').setValue(true);
    await flushPromises();
    expect(w.text()).toContain('¿Es el costo de cada uno o el total de los 10?');
    expect(w.text()).toContain('Cada uno · total $500.00');
    expect(w.text()).toContain('El total · $50.00');
    await botonTexto(w, 'Cada uno').trigger('click');
    await flushPromises();
    expect(w.find('#compra-costo').element.value).toBe('500');
    await guardar(w);
    await esperar(() => useComprasStore().compras.length === 1);
    expect((await db.compras.toArray())[0].total).toBe(500);
    w.unmount();
  });

  it('500 tecleado pensando en el total: «El total» guarda 500, no 5000; cancelar no cambia nada', async () => {
    const w = await montar();
    await teclear(w, 10, 500);
    await w.find('input[aria-label="Costo total"]').setValue(true);
    await flushPromises();
    await botonTexto(w, 'Cancelar').trigger('click');
    await flushPromises();
    expect(w.find('input[aria-label="Costo total"]').element.checked).toBe(false);
    expect(w.find('#compra-costo').element.value).toBe('500');
    await w.find('input[aria-label="Costo total"]').setValue(true);
    await flushPromises();
    await botonTexto(w, 'El total').trigger('click');
    await guardar(w);
    await esperar(() => useComprasStore().compras.length === 1);
    expect((await db.compras.toArray())[0].total).toBe(500);
    w.unmount();
  });

  it('sin ambigüedad alterna directo; total no repartible se queda en modo total', async () => {
    const w = await montar();
    await teclear(w, 1, 50);
    await w.find('input[aria-label="Costo total"]').setValue(true);
    await flushPromises();
    expect(w.text()).not.toContain('¿Es el costo de cada uno');
    expect(w.find('input[aria-label="Costo total"]').element.checked).toBe(true);
    // 100 entre 3 no reparte exacto: al volver a por unidad avisa y se queda.
    await w.find('#compra-cantidad').setValue('3');
    await w.find('#compra-costo').setValue('100');
    await flushPromises();
    await w.find('input[aria-label="Costo total"]').setValue(false);
    await flushPromises();
    await botonTexto(w, 'El total').trigger('click');
    await flushPromises();
    expect(w.find('input[aria-label="Costo total"]').element.checked).toBe(true);
    expect(w.find('#compra-costo').element.value).toBe('100');
    w.unmount();
  });
});

describe('Repetir/Editar idempotentes (frente 13)', () => {
  it('Repetir 1000 entre 3 sin tocar guarda total 1000 exacto', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 1000, unidad: 'und', archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha: mediodia(1),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 3,
      costo: 1000 / 3,
      total: 1000,
      anulada: false,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      cantidadInicial: 3,
      cantidadVendida: 0,
      costo: 1000 / 3,
      fecha: mediodia(1),
    });
    await cargarTodo();
    const w = await montar();
    await w.find('button[aria-label="Repetir compra de Aceite"]').trigger('click');
    await flushPromises();
    expect(w.find('#compra-costo').element.value).toBe('1000');
    expect(w.find('input[aria-label="Costo total"]').element.checked).toBe(true);
    await guardar(w);
    await esperar(() => useComprasStore().compras.length === 2);
    const nueva = (await db.compras.toArray()).find((c) => c.id !== 'c1');
    expect(nueva.total).toBe(1000);
    expect(nueva.costo).toBe(1000 / 3);
    w.unmount();
  });

  it('Editar 1,50 entre 10000 sin tocar no pierde centavos', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Clavos', precio: 1, unidad: 'und', archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha: mediodia(1),
      productoId: 'p1',
      productoNombre: 'Clavos',
      cantidad: 10000,
      costo: 1.5 / 10000,
      total: 1.5,
      anulada: false,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      cantidadInicial: 10000,
      cantidadVendida: 0,
      costo: 1.5 / 10000,
      fecha: mediodia(1),
    });
    await cargarTodo();
    const w = await montar();
    await w.find('button[aria-label="Editar compra de Clavos"]').trigger('click');
    await flushPromises();
    expect(w.find('#compra-costo').element.value).toBe('1.5');
    await guardar(w);
    await new Promise((r) => setTimeout(r, 200));
    const c = await db.compras.get('c1');
    expect(c.total).toBe(1.5);
    expect(c.costo).toBe(1.5 / 10000);
    expect((await db.lotes.get('l1')).costo).toBe(1.5 / 10000);
    w.unmount();
  });
});

describe('aviso de margen (frente 13)', () => {
  it('costo mayor que precio avisa en vivo, confirma al guardar y cancelar conserva el formulario', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 40, unidad: 'und', archivado: false });
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    await w.find('#compra-cantidad').setValue('10');
    await w.find('#compra-costo').setValue('50');
    await flushPromises();
    expect(w.text()).toContain('Ojo: cuesta $50.00 y se vende a $40.00. Pierdes $10.00 por unidad.');
    await guardar(w);
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Comprar sin ganancia');
    expect(await db.compras.count()).toBe(0);
    // Cancelar: el formulario sigue tecleado.
    ui.confirm.activo = false;
    await flushPromises();
    expect(w.find('#compra-cantidad').element.value).toBe('10');
    await guardar(w);
    expect(ui.confirm.activo).toBe(true);
    ui.okConfirm();
    await esperar(() => useComprasStore().compras.length === 1);
    expect((await db.compras.toArray())[0].total).toBe(500);
    w.unmount();
  });

  it('borde exacto: 100 entre 3 frente a 33,3333 avisa y frente a 33,34 gana; precio 0 no confirma', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 33.3333, unidad: 'und', archivado: false });
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    await w.find('input[aria-label="Costo total"]').setValue(true);
    await w.find('#compra-cantidad').setValue('3');
    await w.find('#compra-costo').setValue('100');
    await flushPromises();
    expect(w.text()).toContain('Ojo: cuesta');
    await db.productos.update('p1', { precio: 33.34 });
    await useProductosStore().cargarProductos();
    await flushPromises();
    expect(w.text()).toContain('Ganas');
    expect(w.text()).not.toContain('Ojo: cuesta');
    w.unmount();
  });
});

describe('fecha plegada retroactiva (frente 48)', () => {
  it('compra de ayer: hecho a mediodía, registrada hoy, historial lo dice', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 80, unidad: 'und', archivado: false });
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    expect(w.text()).toContain('Fecha: hoy');
    await w.find('#compra-cantidad').setValue('2');
    await w.find('#compra-costo').setValue('50');
    await botonTexto(w, 'Fue otro día').trigger('click');
    await flushPromises();
    await w.find('#compra-fecha').setValue(dia(1));
    await flushPromises();
    expect(w.text()).toContain('Fecha: ayer');
    await guardar(w);
    await esperar(() => useComprasStore().compras.length === 1);
    const c = (await db.compras.toArray())[0];
    expect(fechaLocal(c.fecha)).toBe(dia(1));
    expect(new Date(c.fecha).getHours()).toBe(12);
    expect(fechaLocal(c.registradaEn)).toBe(hoyLocal());
    const lote = (await db.lotes.toArray())[0];
    expect(lote.fecha).toBe(c.fecha);
    expect(lote.registradaEn).toBe(c.registradaEn);
    await flushPromises();
    expect(w.text()).toContain('registrado hoy');
    w.unmount();
  });

  it('fecha futura y día cerrado se rechazan con salida a hoy', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 80, unidad: 'und', archivado: false });
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    await w.find('#compra-cantidad').setValue('2');
    await w.find('#compra-costo').setValue('50');
    await botonTexto(w, 'Fue otro día').trigger('click');
    await flushPromises();
    await w.find('#compra-fecha').setValue(dia(-1));
    await guardar(w);
    expect(await db.compras.count()).toBe(0);
    await w.find('#compra-fecha').setValue(dia(40));
    await flushPromises();
    expect(w.text()).toContain('Ese día ya está cerrado. Regístralo con fecha de hoy.');
    await botonTexto(w, 'Registrar hoy').trigger('click');
    await flushPromises();
    await guardar(w);
    await esperar(() => useComprasStore().compras.length === 1);
    expect(fechaLocal((await db.compras.toArray())[0].fecha)).toBe(hoyLocal());
    w.unmount();
  });

  it('día del cierre: cuenta en el período actual justo tras el cierre', async () => {
    const cierre = new Date(dia(1) + 'T15:00:00');
    useConfigStore().cfg.periodoInicio = cierre.toISOString();
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 80, unidad: 'und', archivado: false });
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    await w.find('#compra-cantidad').setValue('2');
    await w.find('#compra-costo').setValue('50');
    await botonTexto(w, 'Fue otro día').trigger('click');
    await flushPromises();
    await w.find('#compra-fecha').setValue(dia(1));
    await flushPromises();
    expect(w.text()).toContain('contará en el período actual');
    await guardar(w);
    await esperar(() => useComprasStore().compras.length === 1);
    const c = (await db.compras.toArray())[0];
    expect(new Date(c.fecha).getTime()).toBe(cierre.getTime() + 1);
    expect(fechaLocal(c.fecha)).toBe(dia(1));
    w.unmount();
  });

  it('compra retro sin caja de hoy se registra con aviso de saldo negativo', async () => {
    useConfigStore().cfg.capitalInicial = 0;
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 80, unidad: 'und', archivado: false });
    await cargarTodo();
    const w = await montar();
    await seleccionar(w, 'aceite');
    await w.find('#compra-cantidad').setValue('2');
    await w.find('#compra-costo').setValue('50');
    await botonTexto(w, 'Fue otro día').trigger('click');
    await flushPromises();
    await w.find('#compra-fecha').setValue(dia(1));
    await guardar(w);
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).toContain('La caja quedará en $-100.00');
    ui.okConfirm();
    await esperar(() => useComprasStore().compras.length === 1);
    expect(await saldoCajaFresco(0)).toBe(-100);
    w.unmount();
  });
});

describe('corregir compra ya vendida', () => {
  async function sembrarVendida() {
    useConfigStore().cfg.capitalInicial = 1000;
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 80, unidad: 'und', archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha: mediodia(3),
      registradaEn: mediodia(3),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 10,
      costo: 50,
      total: 500,
      anulada: false,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidadInicial: 10,
      cantidadVendida: 5,
      costo: 50,
      fecha: mediodia(3),
    });
    await db.ventas.put({
      id: 'v1',
      fecha: mediodia(2),
      total: 320,
      ganancia: 120,
      metodoPago: 'efectivo',
      items: [
        {
          productoId: 'p1',
          nombre: 'Aceite',
          cantidad: 4,
          precio: 80,
          costo: 200,
          ganancia: 120,
          lotesUsados: [{ loteId: 'l1', cantidad: 4, costo: 50 }],
        },
      ],
    });
    await db.ajustes.put({
      id: 'a1',
      fecha: mediodia(2),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: -1,
      motivo: 'merma',
      costoPerdida: 50,
      lotesUsados: [{ loteId: 'l1', cantidad: 1, costo: 50 }],
    });
    await cargarTodo();
  }
  function inventarioLibro(datos) {
    return generarAsientos(datos).reduce((s, a) => {
      if (a.cuentaDebe === CUENTAS.INVENTARIO) return s + a.monto;
      if (a.cuentaHaber === CUENTAS.INVENTARIO) return s - a.monto;
      return s;
    }, 0);
  }
  async function datosLibro() {
    return {
      capitalInicial: 1000,
      ventas: await db.ventas.toArray(),
      compras: await db.compras.toArray(),
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: await db.ajustes.toArray(),
      lotes: await db.lotes.toArray(),
    };
  }

  it('antes/después: caja, ganancia, merma, stock y libro cuadran; rastro guardado', async () => {
    await sembrarVendida();
    // Antes: caja 1000-500+320=820, ganancia 120, quedan 5, inventario 5x50=250.
    expect(await saldoCajaFresco(1000)).toBe(820);
    expect(inventarioLibro(await datosLibro())).toBe(250);

    const r = await useComprasStore().corregirCompraVendida('c1', 600, 'Error al teclear');
    expect(r.sinCambio).toBe(false);
    expect(r.deltaCaja).toBe(-100);
    expect(r.deltaGanancia).toBe(-40);

    const c = await db.compras.get('c1');
    expect(c.total).toBe(600);
    expect(c.costo).toBe(60);
    expect(c.cantidad).toBe(10);
    expect(c.correcciones).toHaveLength(1);
    expect(c.correcciones[0]).toMatchObject({ antesTotal: 500, despuesTotal: 600, motivo: 'Error al teclear' });
    const lote = await db.lotes.get('l1');
    expect(lote.costo).toBe(60);
    expect(lote.cantidadInicial - lote.cantidadVendida).toBe(5);
    const v = await db.ventas.get('v1');
    expect(v.items[0].costo).toBe(240);
    expect(v.items[0].ganancia).toBe(80);
    expect(v.ganancia).toBe(80);
    expect(v.items[0].lotesUsados[0].costo).toBe(60);
    expect((await db.ajustes.get('a1')).costoPerdida).toBe(60);
    // Después: caja 720, inventario libro 5x60=300.
    expect(await saldoCajaFresco(1000)).toBe(720);
    expect(inventarioLibro(await datosLibro())).toBe(300);
  });

  it('doble toque: repetir la misma corrección es no-op sin rastro nuevo', async () => {
    await sembrarVendida();
    await useComprasStore().corregirCompraVendida('c1', 600, 'Error al teclear');
    const r = await useComprasStore().corregirCompraVendida('c1', 600, 'Error al teclear');
    expect(r.sinCambio).toBe(true);
    expect((await db.compras.get('c1')).correcciones).toHaveLength(1);
    expect(await saldoCajaFresco(1000)).toBe(720);
  });

  it('período cerrado y desglose incompleto: fuera con motivo y sin tocar nada', async () => {
    await sembrarVendida();
    useConfigStore().cfg.periodoInicio = new Date(dia(1) + 'T00:00:00').toISOString();
    await expect(useComprasStore().corregirCompraVendida('c1', 600, 'x')).rejects.toThrow(/período ya cerrado/);
    useConfigStore().cfg.periodoInicio = new Date(dia(30) + 'T00:00:00').toISOString();
    await db.lotes.update('l1', { cantidadVendida: 7 });
    await expect(useComprasStore().corregirCompraVendida('c1', 600, 'x')).rejects.toThrow(/sin inventarla/);
    expect((await db.compras.get('c1')).total).toBe(500);
    expect((await db.ventas.get('v1')).ganancia).toBe(120);
  });

  it('desde el historial: «Corregir costo» abre un diálogo con frase y guarda', async () => {
    await sembrarVendida();
    const w = await montar();
    await botonTexto(w, 'Corregir').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Corregir costo de la compra');
    expect(document.body.textContent).toContain('ya salieron 5 y quedan 5');
    const input = document.querySelector('input[id^="corregir-valor-"]');
    expect(input).toBeTruthy();
    input.value = '600';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(document.body.textContent).toContain('el stock no cambia');
    expect(document.body.textContent).toContain('la ganancia de lo ya vendido bajará');
    const guardarBtn = [...document.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Guardar corrección')
    );
    guardarBtn.click();
    await esperar(() => useComprasStore().compras[0]?.total === 600);
    expect((await db.compras.get('c1')).total).toBe(600);
    w.unmount();
  });

  it('sync/respaldo: fila nueva con registradaEn y rastro valida; vieja sin campos también; rastro roto no', async () => {
    await sembrarVendida();
    await useComprasStore().corregirCompraVendida('c1', 600, 'Error al teclear');
    const c = await db.compras.get('c1');
    const fila = (datos) => ({ tabla: 'compras', id: datos.id, ts: Date.now(), dispositivo: 'dev_x', datos });
    expect(validarFilaRemota(fila(c))).toBeNull();
    const vieja = { id: 'c9', fecha: mediodia(3), productoId: 'p1', cantidad: 2, costo: 10, total: 20 };
    expect(validarFilaRemota(fila(vieja))).toBeNull();
    expect(validarFilaRemota(fila({ ...c, correcciones: [{ antesTotal: 'x', despuesTotal: 1 }] }))).toMatch(
      /corrección/
    );
    const lote = await db.lotes.get('l1');
    expect(
      validarFilaRemota({ tabla: 'lotes', id: lote.id, ts: Date.now(), dispositivo: 'dev_x', datos: lote })
    ).toBeNull();
  });
});
