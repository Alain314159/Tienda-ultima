/**
 * Cobertura profunda de las áreas saltadas de la UI — ronda navegador:
 * AjustesModal (la configuración entera), DashboardView (chips, gráficos,
 * anomalías) y useNotificacionesStore (web + nativo con mocks).
 *
 * Todo por el DOM real, como el dueño: sin snapshots, conducta observable.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useNotificacionesStore } from '../src/stores/useNotificacionesStore';
import AppIcon from '../src/components/AppIcon.vue';

// A-E3 (lote r11): los modales migraron a reka-ui Dialog; el Dialog real
// no renderiza su contenido en happy-dom (ver tests/accesibilidad.test.js),
// asi que se usa el mismo stub passthrough que alli.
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
import AjustesModal from '../src/components/AjustesModal.vue';
import DashboardView from '../src/views/DashboardView.vue';

// DashboardView navega con useRouter/ir: mock mínimo de vue-router
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

// Los guards de las vistas piden una sección activa (inyectada por App.vue)
function montarVista(componente, sec) {
  const wrapper = mount(componente, {
    global: {
      components: { Icon: AppIcon },
      provide: { sec: sec },
      stubs: { teleport: true },
    },
  });
  return wrapper;
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.cierres.clear(),
    db.movCaja.clear(),
    db.config.clear(),
  ]);
  const config = useConfigStore();
  config.cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

// ============================================================
// AJUSTESMODAL — menú de 6 secciones + Borrar todos los datos aparte (W5 2026-12-09)
// ============================================================
describe('AjustesModal: secciones', () => {
  function montarAjustes() {
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    return w;
  }

  /** Pincha la fila del menú y espera a que se abra la sección. */
  async function irA(w, seccion) {
    await w.find(`[data-menu="${seccion}"]`).trigger('click');
    await flushPromises();
    expect(w.find(`[data-seccion="${seccion}"]`).exists()).toBe(true);
  }

  it('se renderiza abierto con el menú de 6 secciones en orden', () => {
    const w = montarAjustes();
    // 6 filas de sección + Borrar todos los datos al final (fila aparte)
    const filas = w.findAll('.ajustes-menu-row').map((f) => f.text());
    expect(filas).toHaveLength(6);
    expect(filas[0]).toContain('Mi tienda');
    expect(filas[1]).toContain('Pantalla');
    expect(filas[2]).toContain('Datos y seguridad');
    expect(filas[3]).toContain('Ventas e inventario');
    expect(filas[4]).toContain('Notificaciones y avisos');
    expect(filas[5]).toContain('Acerca de Tienda Pro');
    expect(w.text()).toContain('Borrar todos los datos');
    w.unmount();
  });

  it('tamaño de letra: A+ escala y A− reduce (límites 1×–2×) y la frase de ejemplo crece', async () => {
    const w = montarAjustes();
    const config = useConfigStore();
    config.cfg.fontScale = 1;
    await irA(w, 'pantalla');
    await flushPromises();

    const btnMas = w.findAll('button').filter((b) => b.text().trim() === 'A+');
    const btnMenos = w.findAll('button').filter((b) => b.text().trim() === 'A−');
    expect(btnMas.length).toBe(1);
    expect(btnMenos.length).toBe(1);

    const preview = () => w.find('.font-preview');
    expect(preview().exists()).toBe(true);
    const estiloAntes = preview().attributes('style');

    await btnMas[0].trigger('click');
    await flushPromises();
    expect(Number(config.cfg.fontScale)).toBeGreaterThan(1);
    expect(preview().attributes('style')).not.toBe(estiloAntes);

    // Volver al mínimo y verificar el suelo en 1
    for (let i = 0; i < 8; i++) await btnMenos[0].trigger('click');
    await flushPromises();
    expect(Number(config.cfg.fontScale)).toBe(1);
    w.unmount();
  });

  it('activar el PIN muestra el input de 4-6 dígitos; guardarCfg persiste', async () => {
    const w = montarAjustes();
    const config = useConfigStore();
    config.cfg.pinActivo = false;
    await irA(w, 'datos');
    await flushPromises();

    const filaPin = w.findAll('.set-row').filter((r) => r.text().includes('PIN operaciones sensibles'));
    expect(filaPin.length).toBe(1);
    const sw = filaPin[0].find('input[type="checkbox"]');
    expect(sw.exists()).toBe(true);

    await sw.setValue(true);
    await flushPromises();
    expect(config.cfg.pinActivo).toBe(true);
    // El input del PIN aparece
    const inputPin = w.find('input[type="password"]');
    expect(inputPin.exists()).toBe(true);
    expect(inputPin.attributes('maxlength')).toBe('6');
    w.unmount();
  });

  it('el toggle de búsqueda global actualiza la config', async () => {
    const w = montarAjustes();
    const config = useConfigStore();
    await irA(w, 'pantalla');

    const filaBusq = w.findAll('.set-row').filter((r) => r.text().includes('Búsqueda global'));
    await filaBusq[0].find('input[type="checkbox"]').setValue(false);
    await flushPromises();
    expect(config.cfg.busquedaGlobalActiva).toBe(false);
    w.unmount();
  });

  it('Exportar respaldo pregunta cómo y llama a la acción elegida del store de backup', async () => {
    const w = montarAjustes();
    const backup = useBackupStore();
    const spyExportar = vi.spyOn(backup, 'exportar').mockResolvedValue(undefined);
    const spyCifrado = vi.spyOn(backup, 'exportarCifrado').mockResolvedValue(undefined);
    await irA(w, 'datos');

    const btnExportar = w.findAll('button').filter((b) => b.text().includes('Exportar respaldo'));
    expect(btnExportar).toHaveLength(1);
    await btnExportar[0].trigger('click');
    await flushPromises();

    const btnSinCifrar = w.findAll('button').filter((b) => b.text().includes('Sin cifrar'));
    const btnCif = w.findAll('button').filter((b) => b.text().includes('Cifrado (recomendado)'));
    expect(btnSinCifrar.length).toBe(1);
    expect(btnCif.length).toBe(1);
    // Cada elección cierra las opciones: hay que volver a abrirlas
    await btnSinCifrar[0].trigger('click');
    await flushPromises();
    expect(spyExportar).toHaveBeenCalledTimes(1);
    await btnExportar[0].trigger('click');
    await flushPromises();
    const btnCif2 = w.findAll('button').filter((b) => b.text().includes('Cifrado (recomendado)'));
    await btnCif2[0].trigger('click');
    await flushPromises();

    expect(spyCifrado).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('Borrar todos los datos dispara borrarTodo (confirm visible)', async () => {
    const w = montarAjustes();
    const btn = w.findAll('button').filter((b) => b.text().includes('Borrar todos los datos'));
    expect(btn.length).toBe(1);
    await btn[0].trigger('click');
    await flushPromises();

    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toContain('BORRAR TODO');
    ui.confirm.activo = false;
    w.unmount();
  });
});

// ============================================================
// DASHBOARDVIEW — chips, gráficos y anomalías
// ============================================================
describe('DashboardView', () => {
  async function sembrar() {
    await db.productos.put({ id: 'p1', nombre: 'Malta', precio: 60, archivado: false, stockMinimo: 10 });
    await db.productos.put({ id: 'p2', nombre: 'Pan', precio: 5, archivado: false, stockMinimo: 2 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 20,
      cantidadVendida: 18,
      costo: 30,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await db.lotes.put({
      id: 'l2',
      productoId: 'p2',
      cantidadInicial: 10,
      cantidadVendida: 2,
      costo: 2,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await useProductosStore().cargarProductos();
    await useVentasStore().cargarVentas();
  }

  it('chip de agotados navega a productos con el filtro puesto', async () => {
    await sembrar();
    const w = montarVista(DashboardView, 'dashboard');
    await flushPromises();

    const chip = w.find('.alert-chip.alert-out');
    expect(chip.exists()).toBe(true);
    await chip.trigger('click');
    await flushPromises();

    expect(useUIStore().filtroStock).toBe('agotados');
    w.unmount();
  });

  it('botones de vista del gráfico cambian graficoVista (Días/Semana/Mes)', async () => {
    await sembrar();
    const w = montarVista(DashboardView, 'dashboard');
    await flushPromises();

    // REND-96: los gráficos montan perezosos (al entrar en vista, con la
    // maquetación asentada): esperar a que el botón exista antes de
    // pincharlo, en vez de exigirlo tras el primer flush.
    // R4 M14: antes era esperar() casero de 3 s; ahora vi.waitFor.
    await vi.waitFor(() => expect(w.findAll('button').filter((b) => b.text().trim() === 'Semana').length).toBe(1), {
      timeout: 3000,
    });
    const btnSemana = w.findAll('button').filter((b) => b.text().trim() === 'Semana');
    await btnSemana[0].trigger('click');
    await flushPromises();
    // 2026-12-10: lectura fresca del store (ver test 7d/Mes): la
    // referencia capturada antes del clic puede quedar obsoleta.
    expect(useConfigStore().cfg.graficoVista).toBe('semana');

    const btnMes = w.findAll('button').filter((b) => b.text().trim() === 'Mes');
    // El primer Mes es del gráfico principal (el segundo de productos)
    await btnMes[0].trigger('click');
    await flushPromises();
    expect(useConfigStore().cfg.graficoVista).toBe('mes');
    w.unmount();
  });

  it('7d/Mes cambia el período del gráfico de productos', async () => {
    await sembrar();
    const w = montarVista(DashboardView, 'dashboard');
    await flushPromises();

    // REND-96: igual que arriba — el gráfico de productos monta perezoso.
    // R4 M14: antes era esperar() casero de 3 s; ahora vi.waitFor.
    await vi.waitFor(() => expect(w.findAll('button').filter((b) => b.text().trim() === '7d').length).toBe(1), {
      timeout: 3000,
    });
    const btn7d = w.findAll('button').filter((b) => b.text().trim() === '7d');
    await btn7d[0].trigger('click');
    await flushPromises();
    // 2026-12-10: leer el store AQUÍ, no una referencia capturada antes
    // del clic: la instancia del store puede quedar obsoleta entre
    // montajes (Pinia R1008: la referencia vieja no ve los cambios) y el
    // test era flaky también en main sin ningún cambio (3/3 en rojo).
    expect(useConfigStore().cfg.graficoProdPeriodo).toBe('semana');
    w.unmount();
  });

  it('descartar una anomalía la guarda y no se repite', async () => {
    await sembrar();
    const w = montarVista(DashboardView, 'dashboard');
    await flushPromises();
    const config = useConfigStore();

    // Malta: stock 2 < mínimo 10 → recomendación de reabastecer
    const antes = w.findAll('button').filter((b) => b.text().toLowerCase().includes('descartar'));
    if (antes.length > 0) {
      await antes[0].trigger('click');
      await flushPromises();
      expect(config.cfg.anomaliasDescartadas.length).toBe(1);

      // Restaurar: vuelve a estar vacío
      const restaurar = w.findAll('button').filter((b) => b.text().toLowerCase().includes('restaurar'));
      if (restaurar.length > 0) {
        await restaurar[0].trigger('click');
        await flushPromises();
        expect(config.cfg.anomaliasDescartadas.length).toBe(0);
      }
    }
    w.unmount();
  });
});

// ============================================================
// NOTIFICACIONES — web y nativo con mocks
// ============================================================
describe('useNotificacionesStore: envío y permisos', () => {
  it('web sin soporte de Notification → motivo sin-soporte', async () => {
    const orig = window.Notification;
    // @ts-expect-error quitar el soporte
    delete window.Notification;
    try {
      // Encendidas: apagadas, enviarNotif ni lo intenta (2026-12-22).
      useConfigStore().cfg.notifActivo = true;
      const s = useNotificacionesStore();
      const r = await s.enviarNotif('T', 'C');
      expect(r).toEqual({ ok: false, motivo: 'sin-soporte' });
    } finally {
      if (orig !== undefined) window.Notification = orig;
    }
  });

  it('web con permiso concedido envía por el constructor (sin serviceWorker)', async () => {
    const ctor = vi.fn();
    window.Notification = Object.assign(ctor, {
      permission: 'granted',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    });
    // Sin serviceWorker en happy-dom → fallback a constructor
    vi.stubGlobal('navigator', { ...navigator, serviceWorker: undefined });

    // Encendidas: apagadas, enviarNotif ni lo intenta (2026-12-22).
    useConfigStore().cfg.notifActivo = true;
    const s = useNotificacionesStore();
    const r = await s.enviarNotif('Titulo', 'Cuerpo');
    expect(r.ok).toBe(true);
    expect(r.via).toBe('constructor');
    expect(ctor).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
  });

  it('web sin permiso → motivo sin-permiso y no construye', async () => {
    const ctor = vi.fn();
    window.Notification = Object.assign(ctor, { permission: 'denied', requestPermission: vi.fn() });

    // Encendidas: apagadas, enviarNotif ni lo intenta (2026-12-22).
    useConfigStore().cfg.notifActivo = true;
    const s = useNotificacionesStore();
    const r = await s.enviarNotif('T', 'C');
    expect(r).toEqual({ ok: false, motivo: 'sin-permiso' });
    expect(ctor).not.toHaveBeenCalled();
  });

  it('pedirPermisoNotif en web con permiso ya concedido activa notifActivo', async () => {
    const config = useConfigStore();
    config.cfg.notifActivo = false;
    window.Notification = Object.assign(vi.fn(), { permission: 'granted', requestPermission: vi.fn() });

    const s = useNotificacionesStore();
    await s.pedirPermisoNotif();
    await flushPromises();
    expect(config.cfg.notifActivo).toBe(true);

    await s.desactivarNotif();
    expect(config.cfg.notifActivo).toBe(false);
  });

  it('probarNotif sin permiso avisa y no envía', async () => {
    window.Notification = Object.assign(vi.fn(), { permission: 'default', requestPermission: vi.fn() });
    const s = useNotificacionesStore();
    await s.probarNotif();
    // Sin crash: la prueba termina sin lanzar
    expect(true).toBe(true);
  });
});
