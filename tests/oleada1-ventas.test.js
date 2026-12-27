/**
 * Oleada 1, zona Ventas (puntos 3, 5, 6, 7 y #5 cantidad>stock):
 * - Cobrar fijo, chips de billetes, teclado solo cuando hace falta,
 *   vuelto visible/guardado y Deshacer el cobro recién hecho.
 * - Precio cambiado visible (chip Normal·cobras·Volver), rebaja
 *   registrada solo al guardar, aviso rebaja grande/bajo costo,
 *   re-añadir rebajado crea línea a precio normal, FIFO secuencial.
 * - Sin stock con nombre → Registrar compra sin duplicado.
 * - Anular en 1 diálogo (motivo preseleccionado, PIN al guardar).
 * - Cantidad > stock topa con aviso y total vivo en la hoja de cobro.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { h, nextTick } from 'vue';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useCobro } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';
import { sugerenciasRecibido } from '../src/utils/billetes';
import { estadoPrecioLinea, descuentoDeItemVenta } from '../src/types';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import { useCarritoVentas } from '../src/views/ventas/useCarritoVentas';
import { useAnulacionesVentas } from '../src/views/ventas/useAnulacionesVentas';
import AppIcon from '../src/components/AppIcon.vue';
import VentasView from '../src/views/VentasView.vue';

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function semillar({ precio = 500, costo = 300, stock = 10 } = {}) {
  await db.productos.put({ id: 'p1', nombre: 'Café', precio, archivado: false });
  await db.lotes.put({
    id: 'l1',
    productoId: 'p1',
    cantidadInicial: stock,
    cantidadVendida: 0,
    costo,
    fecha: new Date().toISOString(),
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useVentasStore().cargarVentas();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all(
    ['productos', 'lotes', 'ventas', 'fiados', 'clientes', 'config', 'cambios', 'asientos'].map((t) =>
      db.table(t).clear()
    )
  );
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
  useConfigStore().cfg.pinActivo = false;
  useConfigStore().cfg.reciboActivo = false;
});

describe('chips de billetes: sugerenciasRecibido', () => {
  it('tabla de ejemplos del frente 11', () => {
    expect(sugerenciasRecibido(730)).toEqual([800, 1000, 2000]);
    expect(sugerenciasRecibido(95)).toEqual([100, 200, 500]);
    expect(sugerenciasRecibido(120)).toEqual([150, 200, 500]);
    expect(sugerenciasRecibido(430)).toEqual([450, 500, 1000]);
    expect(sugerenciasRecibido(1000)).toEqual([1500, 2000, 5000]);
    expect(sugerenciasRecibido(2600)).toEqual([3000, 4000, 5000]);
    expect(sugerenciasRecibido(4300)).toEqual([4500, 5000, 6000]);
    expect(sugerenciasRecibido(5100)).toEqual([5500, 6000, 10000]);
    expect(sugerenciasRecibido(4990)).toEqual([5000, 6000, 10000]);
    expect(sugerenciasRecibido(730.5)).toEqual([800, 1000, 2000]);
    expect(sugerenciasRecibido(7)).toEqual([10, 20, 50]);
    expect(sugerenciasRecibido(0)).toEqual([]);
    expect(sugerenciasRecibido(-5)).toEqual([]);
    expect(sugerenciasRecibido(NaN)).toEqual([]);
  });
});

describe('estadoPrecioLinea', () => {
  const linea = (precio, precioNormal) => ({ productoId: 'p1', nombre: 'Café', cant: 1, precio, precioNormal });
  it('rebaja, recargo, normal y sin foto', () => {
    expect(estadoPrecioLinea(linea('450', '500'), 20, 100)).toMatchObject({ tipo: 'rebaja', pct: 10 });
    expect(estadoPrecioLinea(linea('550', '500'), 20, 100).tipo).toBe('recargo');
    expect(estadoPrecioLinea(linea('500', '500'), 20, 100).tipo).toBe('normal');
    expect(estadoPrecioLinea(linea('450', undefined), 20, 100).tipo).toBe('normal');
    expect(
      estadoPrecioLinea({ productoId: 'r', nombre: 'X', cant: 1, precio: '10', ventaRapida: true }, 20, 5).tipo
    ).toBe('normal');
  });
  it('umbral estricto, umbral 0 y bajo costo manda', () => {
    expect(estadoPrecioLinea(linea('400', '500'), 20, 100).rebajaGrande).toBe(false); // 20 % justo
    expect(estadoPrecioLinea(linea('399', '500'), 20, 100).rebajaGrande).toBe(true);
    expect(estadoPrecioLinea(linea('499', '500'), 0, 100).rebajaGrande).toBe(true);
    const bajo = estadoPrecioLinea(linea('300', '500'), 20, -50);
    expect(bajo.bajoCosto).toBe(true);
    expect(bajo.rebajaGrande).toBe(true); // la vista pinta bajo costo primero
  });
});

describe('carrito: identidad producto+precio y clamps con aviso', () => {
  it('re-añadir un rebajado crea línea a precio normal; la rebaja no se hereda', async () => {
    await semillar();
    const ventas = useVentasStore();
    const p = useProductosStore().productos[0];
    ventas.agregarCarrito(p);
    ventas.carrito[0].precio = '450';
    ventas.agregarCarrito(p);
    expect(ventas.carrito).toHaveLength(2);
    // Reciente primero: la línea normal nueva va arriba, la rebajada debajo.
    expect(ventas.carrito[0]).toMatchObject({ precio: '500', precioNormal: '500', cant: '1' });
    expect(ventas.carrito[1]).toMatchObject({ precio: '450', precioNormal: '500', cant: '1' });
    expect(ventas.totalCarrito).toBe(950);
    // Re-añadir suma a la línea normal, no a la rebajada
    ventas.agregarCarrito(p);
    expect(ventas.carrito[0].cant).toBe('2');
    expect(ventas.carrito[1].cant).toBe('1');
  });

  it('clamp por suma: dos líneas no prometen el mismo stock', async () => {
    await semillar({ stock: 3 });
    const ventas = useVentasStore();
    const p = useProductosStore().productos[0];
    ventas.agregarCarrito(p);
    ventas.carrito[0].precio = '450';
    ventas.carrito[0].cant = '2';
    ventas.agregarCarrito(p); // línea normal con 1 (queda 1 de stock), arriba por reciente
    expect(ventas.carrito[0].cant).toBe('1');
    expect(() => ventas.agregarCarrito(p)).toThrow(/Stock máximo/);
    // Teclear por encima topa con aviso, no en silencio
    ventas.carrito[0].cant = '9';
    ventas.validarCant(ventas.carrito[0]);
    expect(ventas.carrito[0].cant).toBe('1');
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('Solo hay 3 de Café: dejé 1'), TOAST.WARN);
    // El botón + también topa con aviso
    vi.clearAllMocks();
    ventas.cambiarCant(ventas.carrito[1], 1);
    expect(ventas.carrito[1].cant).toBe('2');
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('Solo hay 3'), TOAST.WARN);
  });

  it('validarPrecio restaura el previo y Volver junta líneas iguales', async () => {
    await semillar();
    const ventas = useVentasStore();
    const p = useProductosStore().productos[0];
    ventas.agregarCarrito(p);
    ventas.carrito[0].precio = '450';
    ventas.agregarCarrito(p); // línea normal, arriba por reciente
    // Vaciar el campo de la rebajada no borra el mayorista
    const rebajada = ventas.carrito.find((linea) => linea.precio === '450');
    rebajada.precio = '';
    ventas.validarPrecio(rebajada, '450');
    expect(rebajada.precio).toBe('450');
    expect(ventas.carrito).toHaveLength(2);
    // Volver a normal junta con la línea normal (suma cantidades)
    ventas.volverAPrecioNormal(rebajada);
    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.carrito[0]).toMatchObject({ precio: '500', cant: '2' });
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('Se juntaron las dos líneas de Café'));
  });
});

describe('cobro: descuento derivado solo al guardar', () => {
  it('anti doble descuento: 500→450 ×2 cobra 900 y registra la rebaja', async () => {
    await semillar();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 2, precio: '450', precioNormal: '500' }];
    await useCobro().procesarVenta();
    const v = (await db.ventas.toArray())[0];
    expect(v.total).toBe(900);
    expect(v.items[0]).toMatchObject({ precio: 450, precioOriginal: 500, descuento: 50 });
    expect(v.precioAnterior).toBeUndefined();
    expect(v.ganancia).toBe(300); // FIFO sobre lo cobrado: 900 − 2×300
    expect(descuentoDeItemVenta(v.items[0])).toBe(50);
  });

  it('recargo registra el normal sin descuento; sin cambio, forma de siempre', async () => {
    await semillar();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '550', precioNormal: '500' }];
    await useCobro().procesarVenta();
    let v = (await db.ventas.toArray())[0];
    expect(v.items[0].precio).toBe(550);
    expect(v.items[0].precioOriginal).toBe(500);
    expect(v.items[0].descuento).toBeUndefined();
    expect(descuentoDeItemVenta(v.items[0])).toBe(0);

    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '500', precioNormal: '500' }];
    await useCobro().procesarVenta();
    v = (await db.ventas.toArray())[1];
    expect(v.items[0].precioOriginal).toBeUndefined();
    expect(v.items[0].descuento).toBeUndefined();
  });

  it('catálogo cambiado con carrito abierto: precioAnterior contra la foto, descuento contra la foto', async () => {
    await semillar();
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 550, archivado: false });
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '450', precioNormal: '500' }];
    await useCobro().procesarVenta();
    const v = (await db.ventas.toArray())[0];
    expect(v.precioAnterior).toBe(true);
    expect(v.items[0]).toMatchObject({ precio: 450, precioOriginal: 500, descuento: 50 });
  });

  it('carrito viejo sin foto no inventa descuento', async () => {
    await semillar();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '450' }];
    await useCobro().procesarVenta();
    const v = (await db.ventas.toArray())[0];
    expect(v.total).toBe(450);
    expect(v.items[0].precioOriginal).toBeUndefined();
    expect(v.items[0].descuento).toBeUndefined();
  });

  it('FIFO secuencial: dos líneas del mismo producto consumen lotes en orden', async () => {
    await semillar({ costo: 100, stock: 1 });
    await db.lotes.put({
      id: 'l2',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 200,
      fecha: new Date(Date.now() + 1000).toISOString(),
    });
    await useLotesStore().cargarLotes();
    const ventas = useVentasStore();
    ventas.carrito = [
      { productoId: 'p1', nombre: 'Café', cant: 1, precio: '450', precioNormal: '500' },
      { productoId: 'p1', nombre: 'Café', cant: 1, precio: '500', precioNormal: '500' },
    ];
    // Ganancia previa secuencial: (450−100) + (500−200)
    expect(ventas.gananciaItem(ventas.carrito[0], 0)).toBe(350);
    expect(ventas.gananciaItem(ventas.carrito[1], 1)).toBe(300);
    expect(ventas.gananciaCarrito).toBe(650);
    await useCobro().procesarVenta();
    const v = (await db.ventas.toArray())[0];
    expect(v.items[0].costo).toBe(100);
    expect(v.items[1].costo).toBe(200);
    expect(v.ganancia).toBe(650);
    expect(v.items[0].lotesUsados[0].loteId).toBe('l1');
    expect(v.items[1].lotesUsados[0].loteId).toBe('l2');
  });

  it('fiado mayorista: la deuda es el total rebajado', async () => {
    await semillar();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 2, precio: '450', precioNormal: '500' }];
    const cobro = useCobro();
    cobro.cobroModal.metodoPago = 'fiado';
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'José';
    await cobro.procesarVenta();
    const fiado = (await db.fiados.toArray())[0];
    expect(fiado.total).toBe(900);
    expect(fiado.saldoPendiente).toBe(900);
  });
});

describe('cobro: chips, recibido/vuelto y total vivo', () => {
  it('chip rellena y muestra vuelto; re-tocar desmarca; teclear desmarca', async () => {
    await semillar({ precio: 730 });
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '730', precioNormal: '730' }];
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.elegirChipRecibido(1000);
    expect(cobro.cobroModal.recibido).toBe('1000');
    expect(cobro.cobroModal.sobra).toBe(270);
    cobro.elegirChipRecibido(1000);
    expect(cobro.cobroModal.recibido).toBe('');
    expect(cobro.cobroModal.chipRecibido).toBeNull();
    cobro.elegirChipRecibido(800);
    cobro.cobroModal.recibido = '750';
    cobro.teclearRecibido();
    expect(cobro.cobroModal.chipRecibido).toBeNull();
    expect(cobro.cobroModal.sobra).toBe(20);
  });

  it('confirmar con chip guarda recibido/vuelto y el toast dice el vuelto', async () => {
    await semillar({ precio: 730 });
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '730', precioNormal: '730' }];
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.elegirChipRecibido(1000);
    cobro.confirmarPago();
    await esperar(() => useVentasStore().carrito.length === 0);
    const v = (await db.ventas.toArray())[0];
    expect(v.recibido).toBe(1000);
    expect(v.vuelto).toBe(270);
    expect(toastMsg).toHaveBeenCalledWith(
      expect.stringContaining('Vuelto $270.00'),
      TOAST.OK,
      'Deshacer',
      expect.any(Function),
      30000,
      'deshacer-cobro'
    );
  });

  it('exacto (vacío, chip o tecleado) no guarda recibido/vuelto', async () => {
    await semillar({ precio: 100, costo: 50 });
    const ventas = useVentasStore();
    for (const modo of ['vacio', 'chip', 'tecleado']) {
      ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '100', precioNormal: '100' }];
      const cobro = useCobro();
      cobro.iniciarCobro();
      if (modo === 'chip') cobro.elegirChipRecibido('exacto');
      if (modo === 'tecleado') {
        cobro.cobroModal.recibido = '100';
        cobro.teclearRecibido();
      }
      await cobro.procesarVenta();
    }
    const vs = await db.ventas.toArray();
    expect(vs).toHaveLength(3);
    for (const v of vs) {
      expect(v.recibido).toBeUndefined();
      expect(v.vuelto).toBeUndefined();
    }
  });

  it('falta confirmado guarda el recibido sin vuelto negativo', async () => {
    await semillar({ precio: 100, costo: 50 });
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '100', precioNormal: '100' }];
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '80';
    cobro.teclearRecibido();
    cobro.confirmarPago();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    ui.okConfirm();
    await esperar(() => useVentasStore().carrito.length === 0);
    const v = (await db.ventas.toArray())[0];
    expect(v.recibido).toBe(80);
    expect(v.vuelto).toBeUndefined();
  });

  it('total vivo: si el carrito cambia con la hoja abierta, el total se recalcula', async () => {
    await semillar({ precio: 100, costo: 50 });
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '100', precioNormal: '100' }];
    const cobro = useCobro();
    cobro.iniciarCobro();
    expect(cobro.cobroModal.total).toBe(100);
    ventas.carrito[0].cant = '3';
    await nextTick();
    expect(cobro.cobroModal.total).toBe(300);
  });

  it('sync rechaza un recibido negativo remoto', () => {
    const motivo = validarFilaRemota({
      tabla: 'ventas',
      id: 'v1',
      ts: 0,
      dispositivo: 'test',
      borrado: false,
      datos: { id: 'v1', fecha: new Date().toISOString(), total: 100, recibido: -5 },
    });
    expect(motivo).not.toBeNull();
  });
});

describe('deshacer el cobro recién hecho', () => {
  async function cobrarYObtenerDeshacer() {
    await semillar({ precio: 100, costo: 50 });
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 2, precio: '100', precioNormal: '100' }];
    const cobro = useCobro();
    cobro.iniciarCobro();
    await cobro.procesarVenta();
    const llamada = toastMsg.mock.calls.find((c) => c[2] === 'Deshacer');
    expect(llamada).toBeTruthy();
    return llamada[3];
  }

  it('anula y restaura el carrito si sigue vacío; doble toque anula una vez', async () => {
    const deshacer = await cobrarYObtenerDeshacer();
    deshacer();
    deshacer();
    await esperar(() => useVentasStore().carrito.length === 1);
    const v = (await db.ventas.toArray())[0];
    expect(v.anulada).toBe(true);
    expect(v.motivoAnulacion).toBe('Error al cobrar (deshacer)');
    expect(useVentasStore().carrito[0]).toMatchObject({ productoId: 'p1', cant: 2 });
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0);
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('El carrito volvió'));
  });

  it('con carrito nuevo no lo pisa y avisa', async () => {
    const deshacer = await cobrarYObtenerDeshacer();
    useVentasStore().carrito = [{ productoId: 'otro', nombre: 'Pan', cant: 1, precio: '50', ventaRapida: true }];
    deshacer();
    await esperar(async () => false, 50).catch(() => {});
    await esperar(() => toastMsg.mock.calls.some((c) => String(c[0]).includes('no se tocó')));
    expect((await db.ventas.toArray())[0].anulada).toBe(true);
    expect(useVentasStore().carrito[0].nombre).toBe('Pan');
  });

  it('con PIN activo lo pide antes de anular', async () => {
    const deshacer = await cobrarYObtenerDeshacer();
    useConfigStore().cfg.pinActivo = true;
    useConfigStore().cfg.pin = '1234';
    deshacer();
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(true);
    expect(ui.prompt.type).toBe('password');
    expect((await db.ventas.toArray())[0].anulada).toBe(false);
    ui.prompt.value = '1234';
    ui.okPrompt();
    await esperar(() => useVentasStore().carrito.length === 1);
    expect((await db.ventas.toArray())[0].anulada).toBe(true);
  });

  it('si no se puede deshacer, error real y salida por el historial', async () => {
    const deshacer = await cobrarYObtenerDeshacer();
    // Período cerrado tras la venta: anularVenta rechaza
    useConfigStore().cfg.periodoInicio = new Date(Date.now() + 86400000).toISOString();
    deshacer();
    await esperar(() => toastMsg.mock.calls.some((c) => String(c[0]).startsWith('No se pudo deshacer')));
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('Anúlala desde el historial'), TOAST.BAD);
    expect((await db.ventas.toArray())[0].anulada).toBe(false);
  });
});

describe('sin stock: registrar compra sin duplicado', () => {
  it('lista con nombre, orden y tope; tocar va a Compras y vuelve a Ventas', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Café', precio: 250, archivado: false },
      { id: 'p2', nombre: 'Café molido', precio: 300, archivado: false, favorito: true },
      { id: 'p3', nombre: 'Té de café', precio: 100, archivado: false },
      { id: 'p4', nombre: 'Café con stock', precio: 100, archivado: false },
    ]);
    await db.lotes.put({
      id: 'l4',
      productoId: 'p4',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 50,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/ventas', name: 'ventas', component: { render: () => h('div') } },
        { path: '/compras', name: 'compras', component: { render: () => h('div') } },
      ],
    });
    await router.push({ name: 'ventas' });
    let api;
    const Comp = {
      setup() {
        api = useCarritoVentas();
        return () => h('div');
      },
    };
    const w = mount(Comp, { global: { plugins: [router] } });
    // Sin texto no se lista nada
    expect(api.sinStockMostrados.value).toHaveLength(0);
    useUIStore().busqVenta = 'cafe';
    await nextTick();
    expect(api.sinStockMostrados.value.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    api.registrarCompraSinStock(api.sinStockMostrados.value[0]);
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('compras');
    expect(router.currentRoute.value.query).toEqual({ producto: 'p1', volver: 'ventas' });
    w.unmount();
  });
});

describe('anular en 1 diálogo', () => {
  async function sembrarVenta() {
    await semillar({ precio: 100, costo: 50 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 2,
      costo: 300,
      fecha: new Date().toISOString(),
    });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [
        {
          productoId: 'p1',
          nombre: 'Café',
          cantidad: 2,
          precio: 100,
          costo: 600,
          ganancia: -400,
          lotesUsados: [{ loteId: 'l1', cantidad: 2, costo: 300 }],
        },
      ],
      total: 200,
      ganancia: -400,
      anulada: false,
    });
    await useVentasStore().cargarVentas();
    await useLotesStore().cargarLotes();
  }

  it('motivo preseleccionado, sin confirmación aparte; guardar anula', async () => {
    await sembrarVenta();
    const { anularVenta } = useAnulacionesVentas();
    anularVenta('v1');
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(true);
    expect(ui.prompt.titulo).toBe('Anular venta');
    expect(ui.prompt.value).toBe('Error de registro');
    expect(ui.prompt.msg).toContain('vuelve el stock');
    expect(ui.confirm.activo).toBe(false);
    ui.okPrompt();
    await esperar(async () => false, 10).catch(() => {});
    await esperar(() => toastMsg.mock.calls.some((c) => c[0] === 'Venta anulada'));
    expect((await db.ventas.get('v1')).anulada).toBe(true);
    expect((await db.ventas.get('v1')).motivoAnulacion).toBe('Error de registro');
    expect(ui.confirm.activo).toBe(false);
  });

  it('motivo vacío no anula nada', async () => {
    await sembrarVenta();
    const { anularVenta } = useAnulacionesVentas();
    anularVenta('v1');
    const ui = useUIStore();
    ui.prompt.value = '   ';
    ui.okPrompt();
    await flushPromises();
    expect((await db.ventas.get('v1')).anulada).toBe(false);
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('motivo es obligatorio'), TOAST.BAD);
  });
});

describe('VentasView: superficie oleada 1', () => {
  async function montar() {
    const w = mount(VentasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    return w;
  }

  it('chip Normal·cobras·Volver, aviso rebaja grande, Cobrar fijo y chips sin teclado', async () => {
    await semillar({ precio: 500, costo: 100 });
    useConfigStore().cfg.umbralDescuentoPct = 20;
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '300', precioNormal: '500' }];
    const w = await montar();
    expect(w.text()).toContain('Normal $500.00 · cobras $300.00 (−40 %)');
    expect(w.text()).toContain('Volver a $500.00');
    expect(w.text()).toContain('Rebaja −40 %: revisa precio');
    expect(w.find('.cobrar-fijo').exists()).toBe(true);
    expect(w.find('.cobrar-fijo').text()).toContain('Cobrar venta');
    // Volver en 1 toque
    const volver = w.findAll('button').find((b) => b.text().includes('Volver a'));
    await volver.trigger('click');
    await flushPromises();
    expect(ventas.carrito[0].precio).toBe('500');
    expect(w.text()).not.toContain('Rebaja grande');
    // Cobro simple (Alain 2026-12-27): contar billetes, sin chips.
    const cobrar = w.findAll('button').find((b) => b.text().includes('Cobrar venta'));
    await cobrar.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Contar billetes');
    expect(w.text()).toContain('Exacto ✓');
    expect(w.findAll('.chip-recibido').length).toBe(0);
    expect(w.find('#cobro-recibido').exists()).toBe(false);
    w.unmount();
  });

  it('bajo costo en rojo manda sobre rebaja grande y sin «+»', async () => {
    await semillar({ precio: 500, costo: 400 });
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: '300', precioNormal: '500' }];
    const w = await montar();
    expect(w.text()).toContain('Bajo costo: −$100.00');
    expect(w.text()).not.toContain('Rebaja grande');
    expect(w.text()).not.toContain('+$');
    w.unmount();
  });

  it('sin stock en el buscador: nombre + Registrar compra, sin crear duplicado', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 250, archivado: false });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
    const w = await montar();
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('cafe');
    await flushPromises();
    expect(w.text()).toContain('Agotados');
    expect(w.text()).toContain('Café');
    expect(w.text()).toContain('· Sin stock');
    expect(w.text()).toContain('Comprar «Café»');
    expect(w.text()).not.toContain('Crear «cafe» como producto nuevo');
    w.unmount();
  });
});

describe('precio del carrito con miles tecleados (robustez: nDinero)', () => {
  it('validarPrecio «10,000» deja 10000 y el total lo cobra así', async () => {
    await semillar();
    const ventas = useVentasStore();
    const p = useProductosStore().productos[0];
    ventas.agregarCarrito(p);
    ventas.carrito[0].precio = '10,000';
    ventas.validarPrecio(ventas.carrito[0], '500');
    expect(ventas.carrito[0].precio).toBe('10000');
    expect(ventas.totalCarrito).toBe(10000);
  });

  it('venta rápida «10,000» con costo «1,000» guarda 10000/1000', async () => {
    await semillar();
    const ventas = useVentasStore();
    ventas.agregarVentaRapida('Servicio', '10,000', '1,000');
    expect(ventas.carrito[0]).toMatchObject({ precio: '10000', costo: '1000' });
    expect(ventas.totalCarrito).toBe(10000);
  });
});
