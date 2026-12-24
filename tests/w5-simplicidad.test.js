/**
 * Regresiones W5 (2026-12-09): fallos de la prueba personal en dos
 * pestañas — Compras que dejaban la caja en negativo (§8), «Anular»
 * duplicado en Ventas (§9), inconsistencias pequeñas (§11) y las
 * simplificaciones pedidas (crear desde búsqueda en Inventario, fiar a
 * un nombre nuevo, aportes sin socio, cierre local sin empleados,
 * pantallas de adorno en web/local).
 *
 * Cada describe cubre un arreglo; los cambios de comportamiento
 * (bloqueo de compra, interruptor de turnos eliminado) actualizan sus
 * tests viejos en su propio archivo (compras-view.test.js,
 * turnos-empleados.test.js, revision-final-fix-c.test.js).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (rel) => readFileSync(join(raiz, rel), 'utf8');

// Los Dialog de reka-ui no renderizan en happy-dom: mismo stub
// passthrough que en tests/accesibilidad-r11.test.js.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raizDlg = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    AlertDialogRoot: raizDlg('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raizDlg('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { name: 'x' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

import { db } from '../src/db';
import { compraCabeEnCaja } from '../src/services/saldoCaja';
import { dismissToasts } from '../src/utils/toast';
import { textoDuracionSesionEmpleado, finDelDiaMs } from '../src/services/sesionEmpleado';
import { hoyLocal, inicioDiaLocal } from '../src/utils/fecha';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

import { useClientesStore } from '../src/stores/useClientesStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import AppIcon from '../src/components/AppIcon.vue';
import InventarioView from '../src/views/InventarioView.vue';
import VentasView from '../src/views/VentasView.vue';
import CajaView from '../src/views/CajaView.vue';
import TiendaAhoraView from '../src/views/TiendaAhoraView.vue';

const PERIODO_INI = inicioDiaLocal('2026-09-01').toISOString();

async function esperar(cond, ms = 5000) {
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

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.socios.clear(),
    db.clientes.clear(),
    db.fiados.clear(),
    db.gastos.clear(),
    db.cierres.clear(),
    db.empleados.clear(),
    db.config.clear(),
  ]);
  useConfigStore().cfg.capitalInicial = 1000;
  useConfigStore().cfg.periodoInicio = PERIODO_INI;
});

describe('W5 §8: compraCabeEnCaja — mismo criterio que el retiro', () => {
  it('cabe si el total no supera el saldo; no cabe si lo supera', () => {
    expect(compraCabeEnCaja(1000, 1000)).toBe(true);
    expect(compraCabeEnCaja(999.99, 1000)).toBe(true);
    expect(compraCabeEnCaja(1000.01, 1000)).toBe(true); // justo en la tolerancia de 1 céntimo
    expect(compraCabeEnCaja(1000.02, 1000)).toBe(false);
    expect(compraCabeEnCaja(1000, 0)).toBe(false);
    expect(compraCabeEnCaja(0, 0)).toBe(true);
  });

  it('tolera 1 céntimo de redondeo, como el retiro', () => {
    expect(compraCabeEnCaja(1000.005, 1000)).toBe(true);
    expect(compraCabeEnCaja(1000.02, 1000)).toBe(false);
  });
});

describe('W5 §11: el toast se despide al cambiar de pantalla', () => {
  it('dismissToasts llama a toast.dismiss de vue-sonner', () => {
    const spy = vi.spyOn(toast, 'dismiss').mockImplementation(() => {});
    dismissToasts();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('el router despide los toasts en cada cambio de ruta', () => {
    const src = leer('src/router/index.ts');
    expect(src).toContain('dismissToasts');
    const afterEach = src.slice(src.indexOf('router.afterEach'));
    expect(afterEach).toContain('dismissToasts()');
  });
});

describe('W5 §11: sesión del empleado — un solo texto en los dos sitios', () => {
  it('el texto único distingue sesión (el día) de credencial (7 días)', () => {
    const t = textoDuracionSesionEmpleado();
    expect(t).toContain('el día');
    expect(t).toContain('7 días');
    expect(t).toContain('medianoche');
  });

  it('la sesión sigue caducando a medianoche (el código no cambió, solo el texto)', () => {
    const ahora = new Date(2026, 11, 9, 13, 30).getTime();
    expect(new Date(finDelDiaMs(ahora)).getHours()).toBe(0);
    expect(new Date(finDelDiaMs(ahora)).getDate()).toBe(10);
  });

  it('Nube y cuenta y Equipo usan el mismo texto', () => {
    expect(leer('src/components/CuentaNube.vue')).toContain('textoDuracionSesionEmpleado()');
    expect(leer('src/views/EquipoView.vue')).toContain('textoDuracionSesionEmpleado()');
    expect(leer('src/components/CuentaNube.vue')).not.toContain('La sesión dura el día.');
  });
});

describe('W5: crear desde la búsqueda sin resultados en Inventario', () => {
  async function montarInventario() {
    const w = mount(InventarioView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  it('sin resultados ofrece crear el producto con el nombre buscado prellenado', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();

    const w = await montarInventario();
    const input = w.find('#busq-prod');
    await input.setValue('Zanahoria');
    await flushPromises();

    const boton = w.findAll('button').find((b) => b.text().includes('Crear «Zanahoria»'));
    expect(boton, 'no aparece el botón de crear desde la búsqueda').toBeDefined();
    await boton.trigger('click');
    await flushPromises();

    // El formulario se abre con el nombre ya escrito (y sin pedir stock).
    expect(w.find('#prod-nombre').element.value).toBe('Zanahoria');
    expect(w.text()).not.toContain('Stock inicial');
    w.unmount();
  });

  it('con resultados no aparece el botón de crear', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();

    const w = await montarInventario();
    await w.find('#busq-prod').setValue('aceite');
    await flushPromises();
    expect(w.findAll('button').filter((b) => b.text().includes('Crear «'))).toHaveLength(0);
    w.unmount();
  });
});

describe('W5 §9: un solo botón «Anular» por venta', () => {
  async function montarVentas() {
    const w = mount(VentasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  async function sembrarVentaHistorial() {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10, costo: 100 });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [
        {
          productoId: 'p1',
          nombre: 'Aceite',
          cantidad: 1,
          unidad: '',
          precio: 200,
          costo: 100,
          ganancia: 100,
          lotesUsados: [{ loteId: 'l1', cantidad: 1 }],
        },
      ],
      total: 200,
      ganancia: 100,
      anulada: false,
      metodoPago: 'efectivo',
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
  }

  it('la venta expandida muestra UN «Anular» (la venta completa) y «Quitar» por ítem', async () => {
    await sembrarVentaHistorial();
    const w = await montarVentas();

    // Expandir la venta del historial.
    const fila = w.findAll('[aria-label^="Ver detalle de la venta"]').at(0);
    expect(fila.exists()).toBe(true);
    await fila.trigger('click');
    await flushPromises();

    const anular = w.findAll('button').filter((b) => b.text().trim() === 'Anular');
    expect(anular).toHaveLength(1);
    const quitar = w.findAll('button').filter((b) => b.text().trim() === 'Quitar');
    expect(quitar).toHaveLength(1);
    expect(quitar[0].attributes('aria-label')).toContain('Aceite');
    w.unmount();
  });
});

describe('W5: fiar a un nombre nuevo se crea al confirmar la venta', () => {
  async function montarVentas() {
    const w = mount(VentasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  async function agregarAlCarrito(w, nombre) {
    const input = w.find('input[placeholder="Buscar producto por nombre o código..."]');
    await input.trigger('focus');
    await input.setValue(nombre);
    await flushPromises();
    const items = w.findAll('.drop-item');
    expect(items.length).toBeGreaterThan(0);
    await items[0].trigger('click');
    await flushPromises();
  }

  async function clickBoton(w, texto) {
    const btn = w.findAll('button').filter((b) => b.text().includes(texto));
    expect(btn.length, `no hay botón «${texto}»`).toBeGreaterThan(0);
    await btn[0].trigger('click');
    await flushPromises();
  }

  it('escribir un nombre nuevo y confirmar crea el deudor y el fiado', async () => {
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 5, costo: 100 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
    await useClientesStore().asegurarClientes();

    const w = await montarVentas();
    await agregarAlCarrito(w, 'aceite');
    await clickBoton(w, 'Cobrar venta');
    expect(w.text()).toContain('Total a pagar');

    // Fiado + nombre nuevo escrito en el propio diálogo: sin botón
    // «+ Crear deudor» (QUITAR 2, 2026-12-22), solo el aviso de que se
    // creará al confirmar.
    await w.find('[data-metodo="fiado"]').trigger('click');
    await flushPromises();
    await w.find('#cobro-cliente').setValue('Pedro Nuevo');
    await flushPromises();
    expect(w.text()).not.toContain('+ Crear deudor');
    expect(w.text()).toContain('se creará al confirmar el pago');
    await clickBoton(w, 'Confirmar pago');

    await esperar(() => useVentasStore().ventas.length === 1);
    const clientes = await db.clientes.toArray();
    expect(clientes.map((c) => c.nombre)).toContain('Pedro Nuevo');
    const fiados = await db.fiados.toArray();
    expect(fiados).toHaveLength(1);
    expect(fiados[0].cliente).toBe('Pedro Nuevo');
    const venta = (await db.ventas.toArray())[0];
    expect(venta.metodoPago).toBe('fiado');
    expect(venta.total).toBe(200);
    w.unmount();
  });

  it('escribir el nombre de un deudor que ya existe lo elige sin duplicarlo', async () => {
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 5, costo: 100 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
    const existente = await useClientesStore().crearCliente('María Prueba');
    await useClientesStore().asegurarClientes();

    const w = await montarVentas();
    await agregarAlCarrito(w, 'aceite');
    await clickBoton(w, 'Cobrar venta');
    await w.find('[data-metodo="fiado"]').trigger('click');
    await flushPromises();
    await w.find('#cobro-cliente').setValue('maría prueba');
    await flushPromises();
    await clickBoton(w, 'Confirmar pago');

    await esperar(() => useVentasStore().ventas.length === 1);
    const clientes = await db.clientes.toArray();
    expect(clientes.filter((c) => c.nombre === 'María Prueba')).toHaveLength(1);
    const fiados = await db.fiados.toArray();
    expect(fiados[0].clienteId).toBe(existente.id);
    w.unmount();
  });
});

describe('W5 §11: el gasto de hoy se guarda con la hora real (no a las 12:00)', () => {
  async function montarCaja() {
    const w = mount(CajaView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  it('un gasto de hoy guarda la hora actual, como la merma y las ventas', async () => {
    await useGastosStore()
      .cargarGastos?.()
      .catch(() => undefined);
    const w = await montarCaja();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar gasto'))[0]
      .trigger('click');
    await flushPromises();

    const form = w.find('#ref-gasto');
    await form.find('input[type="date"]').setValue(hoyLocal());
    await form.find('#gasto-categoria').setValue('Luz');
    await form.find('input[placeholder^="Concepto"]').setValue('Recibo de luz');
    await form.find('input[placeholder="Monto"]').setValue('120');
    await form.find('button.btn.warn').trigger('click');
    await esperar(() => useGastosStore().gastos.length === 1);

    const g = (await db.gastos.toArray())[0];
    const hora = new Date(g.fecha).getHours();
    const ahora = new Date().getHours();
    // La hora guardada es la real de ahora (no el mediodía fijo).
    expect(Math.abs(hora - ahora)).toBeLessThanOrEqual(1);
    expect(new Date(g.fecha).getMinutes()).toBe(new Date().getMinutes());
    w.unmount();
  });
});

describe('W5: aportes sin socio — sin desplegable muerto', () => {
  async function montarCaja() {
    const w = mount(CajaView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  it('sin socios: el dinero metido viejo se ve en el historial, sin tarjeta de asignación', async () => {
    // ADR-0016: fuera la tarjeta «Aportes sin asignar» y su selector de
    // socio; la fila vieja sigue en el historial como movimiento del dueño.
    await db.capital.put({
      id: 'cap1',
      monto: 2000,
      fecha: new Date().toISOString(),
      nota: 'Aporte inicial',
      tipo: 'aporte',
    });
    await useCajaStore()
      .cargarMovCaja?.()
      .catch(() => undefined);

    const w = await montarCaja();
    await esperar(() => w.text().includes('Movimiento del dueño'));
    expect(w.text()).not.toContain('Aportes sin asignar');
    expect(w.find('#migrar-socio').exists()).toBe(false);
    expect(w.text()).toContain('$2,000.00');
    w.unmount();
  });
});

describe('W5: cierre de día sin empleados — sin teatro de 4 pasos', () => {
  async function montarCaja() {
    const w = mount(CajaView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  it('sin empleados activos no hay paso de pedir cambios: solo arquear y cerrar', async () => {
    const w = await montarCaja();
    await esperar(() => w.text().includes('Cerrar el día'));
    expect(w.text()).not.toContain('Pedir cambios pendientes');
    // Oleada 1 caja: cerrar el día y cerrar el período son tarjetas
    // separadas, sin asistente numerado.
    expect(w.text()).toContain('Cerrar el día');
    expect(w.text()).toContain('no cierra el período');
    expect(w.text()).toContain('Cerrar el período');
    expect(w.text()).not.toContain('1 · Arquear la caja');
    expect(w.text()).not.toContain('4 · Cerrar el período');
    w.unmount();
  });
});

describe('W5: «La tienda ahora mismo» en local no miente sobre la presencia', () => {
  it('sin sesión en la nube avisa que es modo local y esconde «Quién está vendiendo»', async () => {
    const w = mount(TiendaAhoraView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(w.text()).toContain('Modo local: sin cuenta en la nube no hay tiempo real.');
    expect(w.text()).not.toContain('Quién está vendiendo');
    w.unmount();
  });
});

describe('W5 §11: Ajustes son 6 secciones (+ Borrar aparte)', () => {
  it('el menú tiene 6 filas de sección y Borrar es una acción aparte', () => {
    // Multi-tienda (2026-12-24): la entrada «Tiendas» aparece una sola
    // vez en pantalla (destacada con >1 tienda, discreta con 1), pero
    // en el fuente son dos renderizados excluyentes: 6 + 2.
    const filas = leer('src/components/AjustesModal.vue').match(/data-menu="/g) ?? [];
    expect(filas).toHaveLength(8);
    expect(leer('src/components/AjustesModal.vue')).not.toContain('MENÚ (7 secciones)');
    expect(leer('docs/MANUAL-USUARIO.md')).toContain('menú corto de 6 filas');
  });
});
