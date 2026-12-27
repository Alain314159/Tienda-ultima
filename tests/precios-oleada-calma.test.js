/**
 * Oleada calma — precios:
 * - ajuste de precios en bloque (% o importe, vista previa, deshacer)
 * - historial del precio de venta por producto
 * - aviso de margen al registrar un costo nuevo en Compras
 * - comparador de costo por proveedor desde compras registradas
 * Ajustar un precio no mueve dinero: ni caja, ni ventas, ni asientos.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({
    name: nombre,
    props: ['open'],
    template: '<div v-if="open"><slot /></div>',
  });
  return {
    AlertDialogRoot: raiz('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import {
  precioAjustado,
  vistaPreviaAjustePrecios,
  conPrecioNuevo,
  historialPrecioDe,
  ultimoAjusteEnBloque,
  avisoMargenCompra,
  comparadorCostoProveedor,
  normalizarProveedor,
  proveedoresConocidos,
  MAX_HISTORIAL_PRECIOS,
} from '../src/services/precios';
import { parsearDatosFila } from '../src/schemas/frontera';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import InventarioView from '../src/views/InventarioView.vue';
import ComprasView from '../src/views/ComprasView.vue';

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperar(cond, ms = 8000) {
  const fin = Date.now() + ms;
  while (!(await cond()) && Date.now() < fin) {
    await pausa(25);
    await flushPromises();
  }
  return cond();
}
function botonConTexto(w, texto) {
  return w.findAll('button').filter((b) => b.text().includes(texto))[0];
}
async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useComprasStore().cargarCompras();
  await useCajaStore().cargarMovCaja();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.compras.clear(),
    db.ventas.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.asientos.clear(),
    db.config.clear(),
    db.cambios.clear(),
  ]);
  useConfigStore().cfg.capitalInicial = 100000;
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
  await cargarTodo();
});

describe('cálculo del ajuste en bloque', () => {
  it('porcentaje e importe, subida y bajada, redondeo a centavos', () => {
    expect(precioAjustado(100, 'porcentaje', 10)).toBe(110);
    expect(precioAjustado(100, 'porcentaje', -10)).toBe(90);
    expect(precioAjustado(33.33, 'porcentaje', 10)).toBe(36.66);
    expect(precioAjustado(100, 'importe', 5)).toBe(105);
    expect(precioAjustado(100, 'importe', -5.5)).toBe(94.5);
  });

  it('lo que dejaría el precio en cero o negativo no se aplica', () => {
    expect(precioAjustado(100, 'porcentaje', -100)).toBeNull();
    expect(precioAjustado(100, 'porcentaje', -150)).toBeNull();
    expect(precioAjustado(5, 'importe', -5)).toBeNull();
    expect(precioAjustado(5, 'importe', -6)).toBeNull();
    expect(precioAjustado(0, 'porcentaje', 10)).toBeNull();
    expect(precioAjustado(100, 'porcentaje', 0)).toBeNull();
  });

  it('vista previa: archivados fuera, omitidos con motivo, sin escribir nada', () => {
    const productos = [
      { id: 'p1', nombre: 'Aceite', precio: 100, archivado: false },
      { id: 'p2', nombre: 'Arroz', precio: 50, archivado: false },
      { id: 'p3', nombre: 'Viejo', precio: 10, archivado: true },
      { id: 'p4', nombre: 'Sin precio', precio: 0, archivado: false },
      { id: 'p5', nombre: 'Barato', precio: 0.01, archivado: false },
    ];
    const filas = vistaPreviaAjustePrecios(productos, 'porcentaje', 10);
    expect(filas.map((f) => f.id)).toEqual(['p1', 'p2', 'p4', 'p5']);
    expect(filas[0]).toMatchObject({ antes: 100, despues: 110, diferencia: 10, aplicable: true });
    expect(filas[2]).toMatchObject({ aplicable: false, motivo: 'Sin precio de venta' });
    // 0.01 + 10 % redondea a 0.01: no cambia, se omite diciendo por qué.
    expect(filas[3]).toMatchObject({ aplicable: false, motivo: 'El precio no cambia con este ajuste' });
    expect(productos[0].precio).toBe(100);
  });
});

describe('historial de precio', () => {
  it('alta y cambio manual se anotan; guardar sin cambiar el precio no anota', () => {
    const alta = conPrecioNuevo({ id: 'p1', nombre: 'Aceite', precio: 100 }, 100, 'alta');
    expect(alta.historialPrecios).toHaveLength(1);
    expect(alta.historialPrecios[0]).toMatchObject({ antes: null, despues: 100, origen: 'alta' });
    const igual = conPrecioNuevo(alta, 100, 'manual');
    expect(igual.historialPrecios).toHaveLength(1);
    const cambiado = conPrecioNuevo(alta, 120, 'manual');
    expect(cambiado.precio).toBe(120);
    expect(historialPrecioDe(cambiado).map((c) => c.despues)).toEqual([120, 100]);
  });

  it('el historial tiene tope y conserva lo más reciente', () => {
    let p = { id: 'p1', nombre: 'Aceite', precio: 1 };
    for (let i = 2; i <= MAX_HISTORIAL_PRECIOS + 50; i++) p = conPrecioNuevo(p, i, 'manual');
    expect(p.historialPrecios).toHaveLength(MAX_HISTORIAL_PRECIOS);
    expect(p.historialPrecios[p.historialPrecios.length - 1].despues).toBe(MAX_HISTORIAL_PRECIOS + 50);
  });

  it('último ajuste en bloque: se deduce del historial y el deshecho no se reofrece', () => {
    const base = { id: 'p1', nombre: 'Aceite', precio: 100 };
    const ajustado = conPrecioNuevo(base, 110, 'bloque', {
      fecha: '2026-12-24T10:00:00.000Z',
      loteId: 'ajuste_1',
      modo: 'porcentaje',
      valor: 10,
    });
    expect(ultimoAjusteEnBloque([ajustado])).toMatchObject({
      loteId: 'ajuste_1',
      cantidad: 1,
      modo: 'porcentaje',
      valor: 10,
    });
    const deshecho = conPrecioNuevo(ajustado, 100, 'deshacer', { loteId: 'ajuste_1' });
    expect(ultimoAjusteEnBloque([deshecho])).toBeNull();
  });
});

describe('aviso de margen al comprar', () => {
  it('pérdida y sin ganancia confirman; ganancia no', () => {
    const perdida = avisoMargenCompra({ precioVenta: 40, costoUnitario: 50 });
    expect(perdida).toMatchObject({ nivel: 'perdida', ojo: true, confirmar: true });
    expect(perdida.texto).toContain('Pierdes $10.00 por unidad');
    const igual = avisoMargenCompra({ precioVenta: 40, costoUnitario: 40 });
    expect(igual).toMatchObject({ nivel: 'sin-ganancia', confirmar: true });
    const gana = avisoMargenCompra({ precioVenta: 100, costoUnitario: 60 });
    expect(gana).toMatchObject({ nivel: 'ganancia', ojo: false, confirmar: false });
    expect(gana.texto).toBe('Ganas $40.00 por unidad');
  });

  it('costo nuevo que sube: dice cuánto baja la ganancia aunque aún se gane', () => {
    const aviso = avisoMargenCompra({
      precioVenta: 100,
      costoUnitario: 85,
      costoAnterior: 60,
      fechaAnterior: '2026-12-20T10:00:00.000Z',
    });
    expect(aviso.confirmar).toBe(false);
    expect(aviso.texto).toContain('Ganas $15.00 por unidad');
    expect(aviso.texto).toContain('El costo subió desde $60.00');
    expect(aviso.texto).toContain('antes ganabas $40.00 por unidad');
  });

  it('chupa chupa (Alain 2026-12-27): venta 4100, costo 3900, antes 3400 c/u', () => {
    const aviso = avisoMargenCompra({ precioVenta: 4100, costoUnitario: 3900, costoAnterior: 3400 });
    expect(aviso.texto).toContain('Ganas $200.00 por unidad');
    expect(aviso.texto).toContain('antes ganabas $700.00 por unidad');
  });

  it('sin precio de venta avisa y confirma; sin costo no hay aviso', () => {
    const aviso = avisoMargenCompra({ precioVenta: 0, costoUnitario: 50 });
    expect(aviso).toMatchObject({ nivel: 'sin-precio', confirmar: true });
    expect(avisoMargenCompra({ precioVenta: 100, costoUnitario: 0 })).toBeNull();
  });
});

describe('comparador de costo por proveedor', () => {
  const compras = [
    {
      id: 'c1',
      productoId: 'p1',
      fecha: '2026-12-01T10:00:00.000Z',
      cantidad: 10,
      costo: 60,
      total: 600,
      proveedor: 'Distribuidora López',
    },
    {
      id: 'c2',
      productoId: 'p1',
      fecha: '2026-12-10T10:00:00.000Z',
      cantidad: 10,
      costo: 55,
      total: 550,
      proveedor: 'distribuidora lopez',
    },
    {
      id: 'c3',
      productoId: 'p1',
      fecha: '2026-12-05T10:00:00.000Z',
      cantidad: 20,
      costo: 50,
      total: 1000,
      proveedor: 'Mayorista Sur',
    },
    { id: 'c4', productoId: 'p1', fecha: '2026-12-12T10:00:00.000Z', cantidad: 5, costo: 70, total: 350 },
    {
      id: 'c5',
      productoId: 'p1',
      fecha: '2026-12-13T10:00:00.000Z',
      cantidad: 5,
      costo: 10,
      total: 50,
      proveedor: 'Mayorista Sur',
      anulada: true,
    },
    {
      id: 'c6',
      productoId: 'p2',
      fecha: '2026-12-13T10:00:00.000Z',
      cantidad: 5,
      costo: 10,
      total: 50,
      proveedor: 'Otro',
    },
  ];

  it('agrupa grafías del mismo proveedor, excluye anuladas y ordena por costo reciente', () => {
    const filas = comparadorCostoProveedor(compras, 'p1');
    expect(filas.map((f) => f.proveedor)).toEqual(['Mayorista Sur', 'distribuidora lopez', 'Sin proveedor']);
    expect(filas[0]).toMatchObject({ ultimoCosto: 50, compras: 1, diferenciaUltimo: 0 });
    expect(filas[1]).toMatchObject({ ultimoCosto: 55, compras: 2, cantidadTotal: 20, diferenciaUltimo: 5 });
    expect(filas[1].costoPromedio).toBeCloseTo(57.5);
    expect(filas[2]).toMatchObject({ sinProveedor: true, ultimoCosto: 70 });
  });

  it('normalización y sugerencias de proveedor', () => {
    expect(normalizarProveedor('  Mayorista   Sur ')).toBe('Mayorista Sur');
    expect(proveedoresConocidos(compras)).toEqual(['distribuidora lopez', 'Mayorista Sur', 'Otro']);
  });
});

describe('store: ajuste en bloque, deshacer e historial', () => {
  it('guardar producto anota alta y cambio de precio; sin cambio no anota', async () => {
    const store = useProductosStore();
    const id = await store.guardarProducto({ nombre: 'Aceite', precio: 100 });
    let p = await db.productos.get(id);
    expect(p.historialPrecios).toHaveLength(1);
    expect(p.historialPrecios[0]).toMatchObject({ antes: null, despues: 100, origen: 'alta' });
    await store.guardarProducto({ editId: id, nombre: 'Aceite', precio: 100 });
    p = await db.productos.get(id);
    expect(p.historialPrecios).toHaveLength(1);
    await store.guardarProducto({ editId: id, nombre: 'Aceite', precio: 120 });
    p = await db.productos.get(id);
    expect(p.historialPrecios).toHaveLength(2);
    expect(p.historialPrecios[1]).toMatchObject({ antes: 100, despues: 120, origen: 'manual' });
  });

  it('ajuste en bloque aplica, anota el lote y no mueve dinero', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Aceite', precio: 100, archivado: false },
      { id: 'p2', nombre: 'Arroz', precio: 50, archivado: false },
      { id: 'p3', nombre: 'Viejo', precio: 10, archivado: true },
    ]);
    await db.movCaja.put({
      id: 'm1',
      fecha: '2026-12-01T10:00:00.000Z',
      tipo: 'ingreso',
      monto: 500,
      concepto: 'Venta',
    });
    await db.ventas.put({
      id: 'v1',
      fecha: '2026-12-01T10:00:00.000Z',
      items: [{ nombre: 'Aceite', cantidad: 1, precio: 100, costo: 60, ganancia: 40 }],
      total: 100,
      ganancia: 40,
    });
    await cargarTodo();
    const dineroAntes = {
      movCaja: await db.movCaja.toArray(),
      ventas: await db.ventas.toArray(),
      asientos: await db.asientos.count(),
      capital: await db.capital.count(),
      compras: await db.compras.count(),
      lotes: await db.lotes.count(),
    };
    const store = useProductosStore();
    const r = await store.ajustarPreciosEnBloque(['p1', 'p2', 'p3'], 'porcentaje', 10);
    expect(r.aplicados.map((a) => a.id)).toEqual(['p1', 'p2']);
    expect(r.omitidos).toEqual([{ id: 'p3', nombre: 'Viejo', motivo: 'Producto archivado' }]);
    expect((await db.productos.get('p1')).precio).toBe(110);
    expect((await db.productos.get('p2')).precio).toBe(55);
    const historial = (await db.productos.get('p1')).historialPrecios;
    expect(historial[historial.length - 1]).toMatchObject({
      antes: 100,
      despues: 110,
      origen: 'bloque',
      loteId: r.loteId,
      modo: 'porcentaje',
      valor: 10,
    });
    // El dinero no se movió: mismas filas en caja, ventas y libro.
    expect(await db.movCaja.toArray()).toEqual(dineroAntes.movCaja);
    expect(await db.ventas.toArray()).toEqual(dineroAntes.ventas);
    expect(await db.asientos.count()).toBe(dineroAntes.asientos);
    expect(await db.capital.count()).toBe(dineroAntes.capital);
    expect(await db.compras.count()).toBe(dineroAntes.compras);
    expect(await db.lotes.count()).toBe(dineroAntes.lotes);
  });

  it('deshacer revierte el lote y no pisa un precio cambiado después', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Aceite', precio: 100, archivado: false },
      { id: 'p2', nombre: 'Arroz', precio: 50, archivado: false },
    ]);
    await cargarTodo();
    const store = useProductosStore();
    const r = await store.ajustarPreciosEnBloque(['p1', 'p2'], 'importe', 5);
    expect((await db.productos.get('p1')).precio).toBe(105);
    // Cambio manual posterior en p2: deshacer no lo pisa.
    await store.guardarProducto({ editId: 'p2', nombre: 'Arroz', precio: 80 });
    const d = await store.deshacerAjustePrecios(r.loteId);
    expect(d.revertidos.map((x) => x.id)).toEqual(['p1']);
    expect(d.omitidos).toEqual([
      { id: 'p2', nombre: 'Arroz', motivo: 'El precio cambió después del ajuste y no se tocó' },
    ]);
    expect((await db.productos.get('p1')).precio).toBe(100);
    expect((await db.productos.get('p2')).precio).toBe(80);
    const historial = (await db.productos.get('p1')).historialPrecios;
    expect(historial[historial.length - 1]).toMatchObject({ origen: 'deshacer', antes: 105, despues: 100 });
    // Segundo deshacer del mismo lote: no vuelve a tocar nada.
    const d2 = await store.deshacerAjustePrecios(r.loteId);
    expect(d2.revertidos).toEqual([]);
    expect((await db.productos.get('p1')).precio).toBe(100);
  });

  it('frontera: historial de precios y proveedor viajan; lo inválido se rechaza', () => {
    const okProd = parsearDatosFila('productos', {
      id: 'p1',
      nombre: 'Aceite',
      precio: 110,
      historialPrecios: [
        { id: 'precio_1', fecha: '2026-12-24T10:00:00.000Z', antes: null, despues: 100, origen: 'alta' },
        {
          id: 'precio_2',
          fecha: '2026-12-24T11:00:00.000Z',
          antes: 100,
          despues: 110,
          origen: 'bloque',
          loteId: 'ajuste_1',
          modo: 'porcentaje',
          valor: 10,
        },
      ],
    });
    expect(okProd.ok).toBe(true);
    const okCompra = parsearDatosFila('compras', {
      id: 'c1',
      fecha: '2026-12-24T10:00:00.000Z',
      productoId: 'p1',
      cantidad: 10,
      costo: 60,
      total: 600,
      proveedor: 'Mayorista Sur',
    });
    expect(okCompra.ok).toBe(true);
    const mal = parsearDatosFila('productos', {
      id: 'p1',
      nombre: 'Aceite',
      precio: 110,
      historialPrecios: [{ fecha: '2026-12-24T10:00:00.000Z', antes: -5, despues: 110, origen: 'manual' }],
    });
    expect(mal.ok).toBe(false);
  });
});

describe('Inventario: panel de ajuste en bloque e historial visible', () => {
  it('vista previa, aplicar con confirmación y deshacer desde el panel', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Aceite', precio: 100, archivado: false, stockMinimo: 5 },
      { id: 'p2', nombre: 'Arroz', precio: 50, archivado: false, stockMinimo: 5 },
    ]);
    await db.lotes.bulkPut([
      {
        id: 'l1',
        productoId: 'p1',
        cantidadInicial: 10,
        cantidadVendida: 0,
        costo: 60,
        fecha: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'l2',
        productoId: 'p2',
        cantidadInicial: 10,
        cantidadVendida: 0,
        costo: 30,
        fecha: '2026-12-01T10:00:00.000Z',
      },
    ]);
    await cargarTodo();
    const w = mount(InventarioView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await botonConTexto(w, 'Ajustar precios').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('no mueve caja');
    await w.find('#ajuste-precios-valor').setValue('10');
    await flushPromises();
    expect(w.text()).toContain('Vista previa: 2 de 2');
    expect(w.text()).toContain('$100.00 → $110.00');
    expect(w.text()).toContain('$50.00 → $55.00');
    // Desmarcar Arroz: solo se ajusta Aceite.
    await w.find('input[aria-label="Incluir Arroz en el ajuste"]').setValue(false);
    await flushPromises();
    await botonConTexto(w, 'Aplicar (1)').trigger('click');
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Aplicar ajuste de precios');
    ui.okConfirm();
    await esperar(async () => (await db.productos.get('p1')).precio === 110);
    expect((await db.productos.get('p2')).precio).toBe(50);
    await flushPromises();
    expect(w.text()).toContain('Último:');
    await botonConTexto(w, 'Deshacer ajuste').trigger('click');
    expect(ui.confirm.activo).toBe(true);
    ui.okConfirm();
    await esperar(async () => (await db.productos.get('p1')).precio === 100);
    w.unmount();
  });

  it('historial de precio en la fila expandida', async () => {
    const store = useProductosStore();
    const id = await store.guardarProducto({ nombre: 'Aceite', precio: 100 });
    await store.guardarProducto({ editId: id, nombre: 'Aceite', precio: 120 });
    await db.lotes.put({
      id: 'l1',
      productoId: id,
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 60,
      fecha: '2026-12-01T10:00:00.000Z',
    });
    await cargarTodo();
    const w = mount(InventarioView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const fila = w.findAll('.inv-head').filter((f) => f.text().includes('Aceite'))[0];
    await fila.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Precios');
    expect(w.text()).toContain('Cambio manual');
    expect(w.text()).toContain('$100.00 → $120.00');
    expect(w.text()).toContain('Precio inicial');
    w.unmount();
  });
});

describe('Compras: proveedor, comparador y aviso de margen', () => {
  async function montarCompras() {
    const w = mount(ComprasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }
  async function seleccionar(w, texto) {
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue(texto);
    await flushPromises();
    const item = w.findAll('.drop-item').filter((d) => d.text().toLowerCase().includes(texto))[0];
    await item.trigger('click');
    await flushPromises();
  }

  it('comparador visible, margen con costo que subió y compra guardada con proveedor', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 100, unidad: 'und', archivado: false });
    await db.compras.bulkPut([
      {
        id: 'c1',
        fecha: '2026-12-01T10:00:00.000Z',
        productoId: 'p1',
        productoNombre: 'Aceite',
        cantidad: 10,
        costo: 60,
        total: 600,
        proveedor: 'Mayorista Sur',
      },
      {
        id: 'c2',
        fecha: '2026-12-10T10:00:00.000Z',
        productoId: 'p1',
        productoNombre: 'Aceite',
        cantidad: 10,
        costo: 55,
        total: 550,
        proveedor: 'Distribuidora López',
      },
    ]);
    await cargarTodo();
    const w = await montarCompras();
    await seleccionar(w, 'aceite');
    // Comparador desde las compras registradas, menor costo reciente primero.
    expect(w.text()).toContain('Costo por proveedor');
    expect(w.text()).toContain('Distribuidora López');
    expect(w.text()).toContain('$55.00/unidad');
    expect(w.text()).toContain('el menor');
    expect(w.text()).toContain('Mayorista Sur');
    // La precarga trae el proveedor de la última compra.
    expect(w.find('#compra-proveedor').element.value).toBe('Distribuidora López');
    // Costo nuevo que sube de 55 a 85: avisa cuánto baja la ganancia.
    await w.find('#compra-cantidad').setValue('10');
    await w.find('#compra-costo').setValue('85');
    await w.find('#compra-proveedor').setValue('  Mayorista   Sur ');
    await flushPromises();
    expect(w.text()).toContain('Ganas $15.00 por unidad');
    expect(w.text()).toContain('El costo subió desde $55.00');
    await botonConTexto(w, 'Registrar compra').trigger('click');
    await esperar(() => useComprasStore().compras.length === 3);
    const nueva = useComprasStore().compras.find((c) => c.id !== 'c1' && c.id !== 'c2');
    expect(nueva.proveedor).toBe('Mayorista Sur');
    expect(nueva.total).toBe(850);
    // El historial muestra el proveedor.
    await flushPromises();
    expect(w.text()).toContain('Proveedor: Mayorista Sur');
    w.unmount();
  });

  it('costo nuevo sin ganancia confirma con la comparación y cancelar no registra', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 100, unidad: 'und', archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha: '2026-12-01T10:00:00.000Z',
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 10,
      costo: 60,
      total: 600,
      proveedor: 'Mayorista Sur',
    });
    await cargarTodo();
    const w = await montarCompras();
    await seleccionar(w, 'aceite');
    await w.find('#compra-cantidad').setValue('10');
    await w.find('#compra-costo').setValue('110');
    await flushPromises();
    expect(w.text()).toContain('Pierdes $10.00 por unidad');
    expect(w.text()).toContain('El costo anterior');
    await botonConTexto(w, 'Registrar compra').trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Comprar sin ganancia');
    expect(ui.confirm.msg).toContain('El costo anterior');
    expect(await db.compras.count()).toBe(1);
    ui.confirm.activo = false;
    await flushPromises();
    expect(w.find('#compra-costo').element.value).toBe('110');
    w.unmount();
  });
});
