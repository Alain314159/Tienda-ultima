/**
 * Regresión de la reorganización de navegación (2026-11-27):
 * - SheetMas: grupos "Tienda" y "Sincronización y ajustes" (antes
 *   "Operaciones" y "Sistema"); "Finanzas" sin cambio de nombre salvo
 *   el HITO 3 (antes "Finanzas y reportes").
 * - DashboardView: fila de accesos rápidos con sus 4 destinos.
 * - CajaView (HITO 3, antes ReportesView): tarjetas ordenadas por
 *   frecuencia de uso y ancla ref-arqueo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import AppIcon from '../src/components/AppIcon.vue';
import SheetMas from '../src/components/SheetMas.vue';
import DashboardView from '../src/views/DashboardView.vue';
import CajaView from '../src/views/CajaView.vue';
import ResumenesView from '../src/views/ResumenesView.vue';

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

// DashboardView/CajaView navegan con useRouter/ir: mock con push espiable
const mockPush = vi.fn();
const mockReplace = vi.fn();
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  mockPush.mockClear();
  mockReplace.mockClear();
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.cierres.clear(),
    db.movCaja.clear(),
    db.arqueos.clear(),
    db.asientos.clear(),
    db.config.clear(),
  ]);
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

function montar(componente, props = {}) {
  return mount(componente, {
    props,
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

describe('SheetMas: grupos renombrados', () => {
  it('muestra Tienda, Finanzas y Ajustes (sin los nombres viejos)', async () => {
    const w = montar(SheetMas, { abierto: true, sec: 'dashboard' });
    const grupos = w.findAll('.sheet-group').map((g) => g.text().trim());
    // Dormir superficie (2026-12-22): Nube/WiFi fuera de «Más».
    expect(grupos).toEqual(['Tienda', 'Finanzas', 'Ajustes']);
    expect(w.text()).not.toContain('Operaciones');
    expect(w.text()).not.toContain('Finanzas y reportes');
    w.unmount();
  });

  it('los botones y sus destinos no cambiaron con el renombre', async () => {
    const w = montar(SheetMas, { abierto: true, sec: 'inventario' });
    const porTexto = (t) => w.findAll('.sheet-btn').filter((b) => b.text().includes(t))[0];

    // HITO 1: Productos ya no es sección aparte (vive en Inventario)
    expect(w.text()).not.toContain('Productos');
    // HITO 3: Gastos y Reportes ya no tienen entrada propia (viven en
    // Caja); Socios se renombró a Caja.
    expect(w.text()).not.toContain('Gastos');
    expect(w.text()).not.toContain('Reportes');
    expect(w.text()).not.toContain('Socios');

    await porTexto('Caja').trigger('click');
    expect(w.emitted('ir')).toEqual([['caja']]);
    // ADR-0015: sin Equipo, «La tienda ahora mismo» ni Turnos y empleados.
    expect(w.text()).not.toContain('Equipo');
    expect(w.text()).not.toContain('La tienda ahora mismo');
    expect(w.text()).not.toContain('Turnos y empleados');
    await porTexto('Resúmenes').trigger('click');
    expect(w.emitted('ir')).toContainEqual(['resumenes']);
    // Dormir superficie (2026-12-22): sin Nube ni WiFi en «Más» (nube
    // desde la cabecera; WiFi dentro de «Nube y sincronización»).
    // Oleada 1 (navegación): Compras y Clientes primeras en la hoja y
    // Fiados en la barra inferior, fuera de la hoja.
    expect(w.text()).toContain('Compras');
    expect(w.text()).toContain('Clientes');
    expect(w.findAll('.sheet-btn').map((b) => b.text().trim())).not.toContain('Fiados');
    expect(w.text()).not.toContain('Compartir por WiFi');
    expect(w.text()).not.toContain('Nube y sincronización');
    await porTexto('Ajustes').trigger('click');
    expect(w.emitted('abrir-ajustes')).toHaveLength(1);
    w.unmount();
  });
});

describe('DashboardView: accesos rápidos', () => {
  it('tiene los 5 accesos, en orden, debajo de las stats y sin gráficos en Inicio', async () => {
    const w = montar(DashboardView);
    await flushPromises();

    expect(w.text()).toContain('Accesos rápidos');
    const fila = w.find('.quick-row');
    expect(fila.exists()).toBe(true);
    const textos = fila.findAll('button').map((b) => b.text().trim());
    // LOTE UX-1 (M10a): quinto acceso, cobrar fiados.
    expect(textos).toEqual(['Nueva venta', 'Nueva compra', 'Nuevo gasto', 'Registrar arqueo', 'Cobrar fiados']);

    // Altura táctil mínima 44px (2.75rem) en cada botón (oleada 4:
    // el style= vive en la clase utilitaria u-86da0a8c).
    for (const b of fila.findAll('button')) {
      expect(b.classes()).toContain('u-86da0a8c');
    }

    // Posición: después de las stats (.grid2). Sin gráficos en Inicio
    // (2026-12-22: viven en Resúmenes bajo demanda).
    const html = w.html();
    expect(html.indexOf('quick-row')).toBeGreaterThan(html.indexOf('grid2'));
    expect(html).not.toContain('Ventas vs Ganancia');
    expect(html).not.toContain('Top productos');
    w.unmount();
  });

  it('cada acceso navega a su destino (gasto y arqueo van a Caja con ?abrir=)', async () => {
    const w = montar(DashboardView);
    await flushPromises();
    const fila = w.find('.quick-row');
    const botones = fila.findAll('button');

    await botones[0].trigger('click');
    // Oleada 1: entre secciones se navega con replace (pila de atrás propia).
    expect(mockReplace).toHaveBeenCalledWith({ name: 'ventas' });
    await botones[1].trigger('click');
    expect(mockReplace).toHaveBeenCalledWith({ name: 'compras' });
    await botones[2].trigger('click');
    // HITO 3: Gastos ya no tiene vista propia; el acceso abre Caja con
    // el formulario de gasto ya abierto.
    expect(mockPush).toHaveBeenCalledWith({ name: 'caja', query: { abrir: 'gasto' } });
    await botones[3].trigger('click');
    // El helper ir() navega a Caja y luego busca #ref-arqueo (400ms):
    // aquí solo se verifica la navegación; el ancla se cubre en CajaView
    expect(mockPush).toHaveBeenCalledWith({ name: 'caja', query: { abrir: 'arqueo' } });
    await botones[4].trigger('click');
    // LOTE UX-1 (M10a): el quinto acceso va a Fiados a cobrar.
    expect(mockReplace).toHaveBeenCalledWith({ name: 'fiados' });
    w.unmount();
  });
});

describe('CajaView (HITO 3): tarjetas heredadas de Reportes + historial único', () => {
  it('las tarjetas van Socios, Movimientos, Merma/gastos/arqueo, Cerrar el día, Historial de cierres e Historial de movimientos (sin Cuadre ni Libro: viven en Resúmenes)', async () => {
    const w = montar(CajaView);
    await flushPromises();
    await new Promise((r) => setTimeout(r, 100));
    await flushPromises();

    const titulos = w.findAll('.card > h2.card-title').map((h) => h.text().trim());
    for (const esperado of [
      'Arqueo de caja',
      'Cerrar el día',
      'Historial de cierres',
      'Historial de movimientos',
      'Merma, gastos y arqueo',
    ]) {
      expect(titulos).toContain(esperado);
    }
    expect(titulos.indexOf('Arqueo de caja')).toBeGreaterThan(titulos.indexOf('Merma, gastos y arqueo'));
    expect(titulos.indexOf('Cerrar el día')).toBeGreaterThan(titulos.indexOf('Arqueo de caja'));
    expect(titulos.indexOf('Historial de cierres')).toBeGreaterThan(titulos.indexOf('Cerrar el día'));
    expect(titulos.indexOf('Historial de movimientos')).toBeGreaterThan(titulos.indexOf('Historial de cierres'));
    expect(w.text()).not.toContain('Cuadre por período');
    expect(w.text()).not.toContain('Libro diario');
    w.unmount();
  });

  it('la tarjeta de arqueo tiene id ref-arqueo para el atajo del dashboard', async () => {
    const w = montar(CajaView);
    await flushPromises();
    await new Promise((r) => setTimeout(r, 100));
    await flushPromises();

    const ancla = w.find('#ref-arqueo');
    expect(ancla.exists()).toBe(true);
    expect(ancla.text()).toContain('Arqueo de caja');
    expect(ancla.text()).toContain('Registrar arqueo');
    w.unmount();
  });
});

describe('HITO 3: rutas nuevas de Caja y Turnos y empleados', () => {
  it('el router define /caja y /turnos-empleados; /socios redirige a /caja; /gastos y /reportes ya no existen', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
    const routerSrc = readFileSync(join(raiz, 'src/router/index.ts'), 'utf8');
    expect(routerSrc).toContain("path: '/caja'");
    expect(routerSrc).toContain("name: 'caja'");
    expect(routerSrc).toContain('CajaView');
    expect(routerSrc).toContain("path: '/turnos-empleados'");
    expect(routerSrc).toContain("name: 'turnos-empleados'");
    expect(routerSrc).toContain('TurnosEmpleadosView');
    expect(routerSrc).toContain("path: '/socios', redirect: '/caja'");
    expect(routerSrc).not.toContain("path: '/gastos'");
    expect(routerSrc).not.toContain("name: 'gastos'");
    expect(routerSrc).not.toContain("path: '/reportes'");
    expect(routerSrc).not.toContain("name: 'reportes'");
    expect(routerSrc).not.toContain('GastosView');
    expect(routerSrc).not.toContain('ReportesView');
    expect(existsSync(join(raiz, 'src/views/CajaView.vue'))).toBe(true);
    expect(existsSync(join(raiz, 'src/views/TurnosEmpleadosView.vue'))).toBe(true);
    expect(existsSync(join(raiz, 'src/views/GastosView.vue'))).toBe(false);
    expect(existsSync(join(raiz, 'src/views/ReportesView.vue'))).toBe(false);
    expect(existsSync(join(raiz, 'src/views/SociosView.vue'))).toBe(false);
  });
});

describe('HITO 2: ResumenesView (Cuadre + Libro diario, movidos de Reportes)', () => {
  it('las tarjetas van Cuadre por período y Libro diario, en ese orden', async () => {
    const w = montar(ResumenesView);
    await flushPromises();
    await new Promise((r) => setTimeout(r, 150));
    await flushPromises();

    const titulos = w.findAll('.card > h2.card-title').map((h) => h.text().trim());
    // (#6, lote N1: anulaciones entre el cuadre y el libro; 2026-12-22:
    // Gráficos bajo demanda tras el cuadre, fuera de Inicio; el libro
    // diario vive tras el «Diagnóstico contable» colapsado)
    expect(titulos).toEqual([
      'Cuadre por período',
      'Gráficos',
      'Comparar dos períodos',
      'Anulaciones del período',
      'Diagnóstico contable',
    ]);
    // El cuadre se genera solo al entrar (hoy, sin datos: ceros, no vacío)
    // R8: sin botón «Actualizar cuadre» (el cuadre se regenera solo).
    expect(w.text()).not.toContain('Actualizar cuadre');
    expect(w.text()).not.toContain('Generar Cuadre');
    w.unmount();
  });

  it('el router define /resumenes (nombre resumenes) y la vista existe', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
    const routerSrc = readFileSync(join(raiz, 'src/router/index.ts'), 'utf8');
    expect(routerSrc).toContain("path: '/resumenes'");
    expect(routerSrc).toContain("name: 'resumenes'");
    expect(routerSrc).toContain('ResumenesView');
    expect(existsSync(join(raiz, 'src/views/ResumenesView.vue'))).toBe(true);
  });

  it('SheetMas tiene Resúmenes en el grupo Finanzas', async () => {
    const w = montar(SheetMas, { abierto: true, sec: 'resumenes' });
    const btn = w.findAll('.sheet-btn').filter((b) => b.text().includes('Resúmenes'))[0];
    expect(btn.exists()).toBe(true);
    expect(btn.classes()).toContain('activo');
    w.unmount();
  });
});

describe('HITO 1: la ruta /productos ya no existe', () => {
  it('el router no define /productos ni la ruta productos (el comodín manda a dashboard)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
    const routerSrc = readFileSync(join(raiz, 'src/router/index.ts'), 'utf8');
    expect(routerSrc).not.toContain("path: '/productos'");
    expect(routerSrc).not.toContain("name: 'productos'");
    expect(routerSrc).not.toContain('ProductosView');
    expect(routerSrc).toContain("path: '/inventario'");
    expect(routerSrc).toContain("redirect: '/dashboard'");
    // La vista tampoco existe en disco
    const { existsSync } = await import('node:fs');
    expect(existsSync(join(raiz, 'src/views/ProductosView.vue'))).toBe(false);
  });

  it('el atajo de agotados/bajos del Dashboard abre Inventario con el filtro', async () => {
    // DashboardView.irAStock: setFiltroStock + ir(router, 'inventario')
    const w = montar(DashboardView);
    await flushPromises();
    const { useProductosStore } = await import('../src/stores/useProductosStore');
    const { useUIStore } = await import('../src/stores/useUIStore');
    const store = useProductosStore();
    // Sembrar un agotado para que el chip exista
    const { db: dbLocal } = await import('../src/db');
    await dbLocal.productos.put({ id: 'p9', nombre: 'Agotado', precio: 10, archivado: false, stockMinimo: 5 });
    await store.cargarProductos();
    await flushPromises();
    const chip = w.findAll('.fila-alerta-stock button').filter((b) => b.text().includes('agotado'))[0];
    expect(chip.exists()).toBe(true);
    await chip.trigger('click');
    expect(useUIStore().filtroStock).toBe('agotados');
    expect(mockReplace).toHaveBeenCalledWith({ name: 'inventario' });
    w.unmount();
  });
});
