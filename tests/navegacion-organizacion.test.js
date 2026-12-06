/**
 * Regresión de la reorganización de navegación (2026-11-27):
 * - SheetMas: grupos "Tienda" y "Sincronización y ajustes" (antes
 *   "Operaciones" y "Sistema"); "Finanzas y reportes" sin cambio.
 * - DashboardView: fila de accesos rápidos con sus 4 destinos.
 * - ReportesView: tarjetas ordenadas por frecuencia de uso
 *   (Cuadre, Arqueo, Cerrar, Historial, Libro) y ancla ref-arqueo.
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
import ReportesView from '../src/views/ReportesView.vue';
import ResumenesView from '../src/views/ResumenesView.vue';

// DashboardView/ReportesView navegan con useRouter/ir: mock con push espiable
const mockPush = vi.fn();
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  mockPush.mockClear();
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
  it('muestra Tienda, Finanzas y reportes y Sincronización y ajustes (sin los nombres viejos)', async () => {
    const w = montar(SheetMas, { abierto: true, sec: 'dashboard' });
    const grupos = w.findAll('.sheet-group').map((g) => g.text().trim());
    expect(grupos).toEqual(['Tienda', 'Finanzas y reportes', 'Sincronización y ajustes']);
    expect(w.text()).not.toContain('Operaciones');
    w.unmount();
  });

  it('los botones y sus destinos no cambiaron con el renombre', async () => {
    const w = montar(SheetMas, { abierto: true, sec: 'inventario' });
    const porTexto = (t) => w.findAll('.sheet-btn').filter((b) => b.text().includes(t))[0];

    // HITO 1: Productos ya no es sección aparte (vive en Inventario)
    expect(w.text()).not.toContain('Productos');

    await porTexto('Gastos').trigger('click');
    expect(w.emitted('ir')).toEqual([['gastos']]);
    await porTexto('Resúmenes').trigger('click');
    expect(w.emitted('ir')).toContainEqual(['resumenes']);
    await porTexto('Compartir por WiFi').trigger('click');
    expect(w.emitted('abrir-sync')).toHaveLength(1);
    await porTexto('Nube y cuenta').trigger('click');
    expect(w.emitted('abrir-cuenta')).toHaveLength(1);
    await porTexto('Ajustes').trigger('click');
    expect(w.emitted('abrir-ajustes')).toHaveLength(1);
    w.unmount();
  });
});

describe('DashboardView: accesos rápidos', () => {
  it('tiene los 4 accesos, en orden, debajo de las stats y encima del gráfico', async () => {
    const w = montar(DashboardView);
    await flushPromises();

    expect(w.text()).toContain('Accesos rápidos');
    const fila = w.find('.quick-row');
    expect(fila.exists()).toBe(true);
    const textos = fila.findAll('button').map((b) => b.text().trim());
    expect(textos).toEqual(['Nueva venta', 'Nueva compra', 'Nuevo gasto', 'Registrar arqueo']);

    // Altura táctil mínima 44px (2.75rem) en cada botón
    for (const b of fila.findAll('button')) {
      expect(b.attributes('style')).toContain('min-height: 2.75rem');
    }

    // Posición: después de las stats (.grid2) y antes del gráfico
    const html = w.html();
    expect(html.indexOf('quick-row')).toBeGreaterThan(html.indexOf('grid2'));
    expect(html.indexOf('quick-row')).toBeLessThan(html.indexOf('Ventas vs Ganancia'));
    w.unmount();
  });

  it('cada acceso navega a su destino (arqueo a reportes con refId arqueo)', async () => {
    const w = montar(DashboardView);
    await flushPromises();
    const fila = w.find('.quick-row');
    const botones = fila.findAll('button');

    await botones[0].trigger('click');
    expect(mockPush).toHaveBeenCalledWith({ name: 'ventas' });
    await botones[1].trigger('click');
    expect(mockPush).toHaveBeenCalledWith({ name: 'compras' });
    await botones[2].trigger('click');
    expect(mockPush).toHaveBeenCalledWith({ name: 'gastos' });
    await botones[3].trigger('click');
    // El helper ir() navega a reportes y luego busca #ref-arqueo (400ms):
    // aquí solo se verifica la navegación; el ancla se cubre en ReportesView
    expect(mockPush).toHaveBeenCalledWith({ name: 'reportes' });
    w.unmount();
  });
});

describe('ReportesView: orden por frecuencia de uso + ancla de arqueo', () => {
  it('las tarjetas van Arqueo, Cerrar, Historial (HITO 2: Cuadre y Libro Diario viven en Resúmenes)', async () => {
    const w = montar(ReportesView);
    await flushPromises();
    await new Promise((r) => setTimeout(r, 100));
    await flushPromises();

    const titulos = w.findAll('.card > h2.card-title').map((h) => h.text().trim());
    expect(titulos).toEqual(['Arqueo de Caja', 'Cerrar Período', 'Historial de Cierres']);
    expect(w.text()).not.toContain('Cuadre por Período');
    expect(w.text()).not.toContain('Libro Diario');
    w.unmount();
  });

  it('la tarjeta de arqueo tiene id ref-arqueo para el atajo del dashboard', async () => {
    const w = montar(ReportesView);
    await flushPromises();
    await new Promise((r) => setTimeout(r, 100));
    await flushPromises();

    const ancla = w.find('#ref-arqueo');
    expect(ancla.exists()).toBe(true);
    expect(ancla.text()).toContain('Arqueo de Caja');
    expect(ancla.text()).toContain('Registrar arqueo');
    w.unmount();
  });
});

describe('HITO 2: ResumenesView (Cuadre + Libro Diario, movidos de Reportes)', () => {
  it('las tarjetas van Cuadre por Período y Libro Diario, en ese orden', async () => {
    const w = montar(ResumenesView);
    await flushPromises();
    await new Promise((r) => setTimeout(r, 150));
    await flushPromises();

    const titulos = w.findAll('.card > h2.card-title').map((h) => h.text().trim());
    expect(titulos).toEqual(['Cuadre por Período', 'Libro Diario']);
    // El cuadre se genera solo al entrar (hoy, sin datos: ceros, no vacío)
    expect(w.text()).toContain('Actualizar cuadre');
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

  it('SheetMas tiene Resúmenes en el grupo Finanzas y reportes', async () => {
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
    const store = useProductosStore();
    // Sembrar un agotado para que el chip exista
    const { db: dbLocal } = await import('../src/db');
    await dbLocal.productos.put({ id: 'p9', nombre: 'Agotado', precio: 10, archivado: false, stockMinimo: 5 });
    await store.cargarProductos();
    await flushPromises();
    const chip = w.find('.alert-chip.alert-out');
    expect(chip.exists()).toBe(true);
    await chip.trigger('click');
    expect(store.filtroStock).toBe('agotados');
    expect(mockPush).toHaveBeenCalledWith({ name: 'inventario' });
    w.unmount();
  });
});
