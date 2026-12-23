/**
 * Tests del lote r3 (B3 — Robustez errores B): H-E2 y H-E1.
 *
 * H-E2: un fallo de carga en el arranque ya no se traga en silencio.
 * - Cada `cargarX` propaga el fallo (sin llamar a `marcarCargado()`).
 * - `cargarInicioStores()` recoge las tablas fallidas en
 *   `errorCargaInicio` y las devuelve; el reintento solo re-lee las
 *   fallidas (las que cargaron quedan marcadas).
 * - Con la carga fallida, arqueo y cobro se bloquean (el store lo
 *   rechaza y la vista deshabilita el botón).
 * - App.vue muestra el banner persistente no descartable con
 *   «Reintentar»; al reintentar con la BD sana, el banner desaparece
 *   y corren la detección de pérdida de datos y el carrito (que el
 *   primer arranque saltó para no borrar el carrito guardado).
 *
 * H-E1/#6: el detector de pérdida de datos solo avisa con EVIDENCIA
 * de que antes hubo datos (marcador localStorage), no por el nombre
 * (el defecto «Tienda Pro» hacía saltar el aviso en un perfil nuevo).
 * Con evidencia y las tres tablas vacías se dispara; sin evidencia
 * (perfil nuevo), con datos o con la carga fallida no se dispara;
 * «Descartar» persiste entre recargas.
 *
 * Montaje de App.vue: mismo patrón que tests/mount.test.js (stubs de
 * reka-ui, logger/autosave mockeados, router real). Los estados
 * asíncronos se esperan con `vi.waitFor` (lección del lote r11: nunca
 * afirmar tras un paso intermedio).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h } from 'vue';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn(), anunciarErrorCritico: vi.fn() }));
vi.mock('../src/services/logger.js', () => ({
  Log: { init: async () => {}, evento: () => {}, warn: () => {}, error: () => {}, info: () => {} },
}));
vi.mock('../src/services/autosave.js', () => ({
  Autosave: { init: async () => {}, verificarAlArrancar: async () => {}, notificarOperacion: () => {} },
}));
vi.mock('virtual:pwa-register', () => ({ registerSW: () => {} }), { virtual: true });

// A-E3 (lote r11): mismo stub passthrough de reka-ui que en
// tests/mount.test.js — el Dialog real no renderiza en happy-dom.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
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
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import { db } from '../src/db';
import App from '../src/App.vue';
import router from '../src/router/index';
import AppIcon from '../src/components/AppIcon.vue';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCobro } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { cargarInicioStores } from '../src/stores/recarga';
import { errorCargaInicio } from '../src/stores/cargaInicio';
import { toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';

const AHORA = new Date().toISOString();

async function semillarTienda() {
  await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
  await db.productos.put({ id: 'p_1', nombre: 'Arroz', precio: 100, stockMinimo: 1, archivado: false });
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 50,
    fecha: AHORA,
  });
  await db.ventas.put({ id: 'v_1', fecha: AHORA, items: [], total: 200, ganancia: 100, anulada: false });
}

/** Monta App.vue (shell completa) y devuelve su contenedor. */
function montarApp() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const errores = [];
  const app = createApp({ render: () => h(App) });
  app.use(pinia);
  app.use(router);
  app.component('Icon', AppIcon);
  app.config.errorHandler = (e) => errores.push('ERROR_HANDLER: ' + (e && e.message));
  const contenedor = document.createElement('div');
  contenedor.id = 'app';
  document.body.appendChild(contenedor);
  app.mount(contenedor);
  return { app, contenedor, errores };
}

function botonReintentar(contenedor) {
  return [...contenedor.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Reintentar');
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  errorCargaInicio.value = [];
  setActivePinia(createPinia());
});

afterEach(() => {
  vi.restoreAllMocks();
  errorCargaInicio.value = [];
});

describe('H-E2: cargarX propaga el fallo', () => {
  it('cargarVentas con toArray que rechaza: rechaza, no marca cargado y no presenta ceros como cargados', async () => {
    const ventas = useVentasStore();
    const espia = vi.spyOn(db.ventas, 'toArray').mockRejectedValueOnce(new Error('IDB corrupta'));

    await expect(ventas.cargarVentas()).rejects.toThrow('IDB corrupta');
    expect(ventas.cargado).toBe(false);
    expect(ventas.ventas).toHaveLength(0);
    expect(espia).toHaveBeenCalledTimes(1);
  });

  it('asegurarVentas reintenta tras el fallo: la segunda vez carga', async () => {
    const ventas = useVentasStore();
    await db.ventas.put({ id: 'v_1', fecha: AHORA, items: [], total: 200, ganancia: 100, anulada: false });
    const espia = vi.spyOn(db.ventas, 'toArray').mockRejectedValueOnce(new Error('IDB corrupta'));

    await expect(ventas.asegurarVentas()).rejects.toThrow('IDB corrupta');
    expect(ventas.cargado).toBe(false);

    await ventas.asegurarVentas();
    expect(ventas.cargado).toBe(true);
    expect(ventas.ventas).toHaveLength(1);
    expect(espia).toHaveBeenCalledTimes(2);
  });

  it('cargarInicioStores recoge las tablas fallidas y las demás sí cargan', async () => {
    await semillarTienda();
    // Oleada 4: el historial se agrega en streaming (each), no toArray.
    const espia = vi.spyOn(db.ventas, 'each').mockRejectedValue(new Error('IDB corrupta'));

    const fallidas = await cargarInicioStores();

    expect(fallidas).toEqual(['ventas']);
    expect(errorCargaInicio.value).toEqual(['ventas']);
    expect(useProductosStore().productos).toHaveLength(1);
    expect(useProductosStore().cargado).toBe(true);
    expect(useVentasStore().cargado).toBe(false);
    expect(useVentasStore().ventas).toHaveLength(0);
    expect(espia).toHaveBeenCalled();
  });

  it('el reintento de cargarInicioStores solo re-lee las fallidas y limpia el error', async () => {
    await semillarTienda();
    const espia = vi.spyOn(db.ventas, 'each').mockRejectedValue(new Error('IDB corrupta'));
    await cargarInicioStores();
    expect(errorCargaInicio.value).toEqual(['ventas']);
    const lecturasProductos = vi.spyOn(db.productos, 'toArray');

    espia.mockRestore();
    const fallidas = await cargarInicioStores();

    expect(fallidas).toEqual([]);
    expect(errorCargaInicio.value).toEqual([]);
    // Oleada 4: el reintento recalcula el agregado; ventas no se
    // materializa (cargado sigue false) pero el total ya es el real.
    expect(useVentasStore().cargado).toBe(false);
    expect(useVentasStore().ventas).toHaveLength(0);
    expect(useVentasStore().ventasTotal).toBe(200);
    // Productos ya estaba cargado: el reintento no lo re-lee.
    expect(lecturasProductos).not.toHaveBeenCalled();
  });
});

describe('H-E2: arqueo y cobro bloqueados con la carga fallida', () => {
  it('hacerArqueo rechaza sin escribir nada mientras la carga falle', async () => {
    await semillarTienda();
    vi.spyOn(db.ventas, 'each').mockRejectedValue(new Error('IDB corrupta'));
    await cargarInicioStores();
    expect(errorCargaInicio.value).toEqual(['ventas']);

    const caja = useCajaStore();
    await expect(caja.hacerArqueo(500, 0, 'prueba')).rejects.toThrow('No se pudo cargar la caja');
    expect(await db.arqueos.count()).toBe(0);
    expect(caja.arqueos).toHaveLength(0);
  });

  it('iniciarCobro no abre el modal y avisa mientras la carga falle', async () => {
    await semillarTienda();
    vi.spyOn(db.ventas, 'each').mockRejectedValue(new Error('IDB corrupta'));
    await cargarInicioStores();

    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Arroz', cant: 1, precio: 100, unidad: 'u' }];
    const { iniciarCobro } = useCobro();

    iniciarCobro();

    expect(toastMsg).toHaveBeenCalledWith(
      'No se pudieron cargar los datos: reintenta la carga desde el aviso de arriba antes de cobrar.',
      TOAST.BAD
    );
    expect(useUIStore().cobroAbierto).toBe(false);
  });

  it('procesarVenta no guarda nada mientras la carga falle', async () => {
    await semillarTienda();
    vi.spyOn(db.ventas, 'each').mockRejectedValue(new Error('IDB corrupta'));
    await cargarInicioStores();

    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Arroz', cant: 1, precio: 100, unidad: 'u' }];
    const { procesarVenta } = useCobro();

    await procesarVenta();

    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('No se pudieron cargar los datos'), TOAST.BAD);
    expect(await db.ventas.count()).toBe(1); // solo la sembrada: no se guardó otra
    expect(ventas.ventas).toHaveLength(0); // en memoria sigue sin cargar
  });
});

describe('H-E1: detector de pérdida de datos (App.vue)', () => {
  it('hubo datos (marcador) y 3 tablas vacías → alerta de pérdida de datos', async () => {
    localStorage.setItem('tiendaProHuboDatos', JSON.stringify({ huboDatos: true }));
    await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
    const { app, contenedor, errores } = montarApp();
    try {
      await vi.waitFor(() => expect(contenedor.textContent).toContain('Tus datos parecen haberse perdido'), {
        timeout: 8000,
      });
      expect(errorCargaInicio.value).toEqual([]);
      expect(errores).toEqual([]);
    } finally {
      app.unmount();
      contenedor.remove();
    }
  });

  it('perfil nuevo sin evidencia no avisa, ni con nombre puesto (#6)', async () => {
    await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
    const { app, contenedor, errores } = montarApp();
    try {
      await vi.waitFor(() => expect(contenedor.textContent).toContain('Mi Tienda'), { timeout: 8000 });
      await new Promise((r) => setTimeout(r, 2500));
      expect(contenedor.textContent).not.toContain('Tus datos parecen haberse perdido');
      expect(errores).toEqual([]);
    } finally {
      app.unmount();
      contenedor.remove();
    }
  });

  it('Descartar persiste: con el descarte guardado no vuelve a avisar (#6)', async () => {
    localStorage.setItem('tiendaProHuboDatos', JSON.stringify({ huboDatos: true, descartado: true }));
    await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
    const { app, contenedor, errores } = montarApp();
    try {
      await vi.waitFor(() => expect(contenedor.textContent).toContain('Mi Tienda'), { timeout: 8000 });
      await new Promise((r) => setTimeout(r, 2500));
      expect(contenedor.textContent).not.toContain('Tus datos parecen haberse perdido');
      expect(errores).toEqual([]);
    } finally {
      app.unmount();
      contenedor.remove();
    }
  });

  it('con datos no se dispara la alerta y queda la evidencia para el futuro', async () => {
    await semillarTienda();
    const { app, contenedor, errores } = montarApp();
    try {
      // Esperar al estado final: el nombre ya está en el header y la
      // detección (1,2 s) ya habría corrido.
      await vi.waitFor(() => expect(contenedor.textContent).toContain('Mi Tienda'), { timeout: 8000 });
      await new Promise((r) => setTimeout(r, 2500));
      expect(contenedor.textContent).not.toContain('Tus datos parecen haberse perdido');
      expect(errores).toEqual([]);
    } finally {
      app.unmount();
      contenedor.remove();
    }
  });

  it('con la carga fallida sale el banner de error (no el de pérdida de datos) y Reintentar lo quita', async () => {
    localStorage.setItem('tiendaProHuboDatos', JSON.stringify({ huboDatos: true }));
    await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
    const espia = vi.spyOn(db.ventas, 'each').mockRejectedValue(new Error('IDB corrupta'));
    const { app, contenedor, errores } = montarApp();
    try {
      await vi.waitFor(() => expect(contenedor.textContent).toContain('No se pudieron cargar los datos'), {
        timeout: 8000,
      });
      expect(contenedor.textContent).toContain('ventas');
      // La detección (1,2 s) no corre con la carga fallida.
      await new Promise((r) => setTimeout(r, 1800));
      expect(contenedor.textContent).not.toContain('Tus datos parecen haberse perdido');

      // Reintentar con la BD sana: el banner de error desaparece y, como
      // la BD está vacía y hubo datos, aparece el de pérdida de datos.
      espia.mockRestore();
      botonReintentar(contenedor).click();
      await vi.waitFor(() => expect(contenedor.textContent).not.toContain('No se pudieron cargar los datos'), {
        timeout: 8000,
      });
      await vi.waitFor(() => expect(contenedor.textContent).toContain('Tus datos parecen haberse perdido'), {
        timeout: 8000,
      });
      expect(errorCargaInicio.value).toEqual([]);
      expect(errores).toEqual([]);
    } finally {
      app.unmount();
      contenedor.remove();
    }
  });

  it('con la carga fallida el carrito guardado NO se borra; tras Reintentar se restaura', async () => {
    await semillarTienda();
    localStorage.setItem(
      'carritoPro',
      JSON.stringify([{ productoId: 'p_1', nombre: 'Arroz', cant: 1, precio: 100, unidad: 'u' }])
    );
    const espia = vi.spyOn(db.ventas, 'each').mockRejectedValue(new Error('IDB corrupta'));
    const { app, contenedor, errores } = montarApp();
    try {
      await vi.waitFor(() => expect(contenedor.textContent).toContain('No se pudieron cargar los datos'), {
        timeout: 8000,
      });
      // La restauración se saltó: el carrito sigue en localStorage.
      expect(localStorage.getItem('carritoPro')).not.toBeNull();
      expect(useVentasStore().carrito).toHaveLength(0);

      espia.mockRestore();
      botonReintentar(contenedor).click();
      await vi.waitFor(() => expect(useVentasStore().carrito).toHaveLength(1), { timeout: 8000 });
      expect(errores).toEqual([]);
    } finally {
      app.unmount();
      contenedor.remove();
    }
  });
});
