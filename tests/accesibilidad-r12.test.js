/**
 * Tests del lote r12 (B12 — Accesibilidad problemas A-P1..A-P7).
 *
 * - A-P1: el selector de Compras y los resultados de GlobalSearch son
 *   operables por teclado (patrón de VentasView: role + teclaActiva);
 *   GlobalSearch usa listbox/option y su input tiene etiqueta.
 * - A-P2: los gráficos llevan resumen textual (aria-label del canvas
 *   vía prop ariaLabel de vue-chartjs, que si no se pasa deja role="img"
 *   sin nombre: axe role-img-alt), toggles con aria-pressed y tabla de
 *   datos en <details> en el Dashboard.
 * - A-P3: los botones "×" de BackupPanel y StatusPanel tienen nombre
 *   accesible (aria-label="Cerrar").
 * - A-P4: las 3 textareas de SyncWifi tienen aria-label.
 * - A-P5: "Cuándo avisarme" es un botón semántico (role + aria-expanded
 *   + teclaActiva), como los grupos del historial.
 * - A-P6: el banner de actualización ya son botones reales (W-M5): se
 *   verifica por código fuente y con teclado en E2E.
 * - A-P7: enlace "Saltar al contenido" + id="contenido" en <main>.
 *
 * Sin navegador real: el canvas de Chart.js y el <details> del Dashboard
 * se verifican en E2E (tests/a11y-b12.spec.ts) con Chromium y axe-core
 * de verdad; aquí van las funciones puras de resumen y los componentes
 * montables, con el mismo mock de reka-ui que tests/accesibilidad-r11.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import axe from 'axe-core';

vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    // Como el Dialog real: role=dialog + aria-modal.
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('../src/sync/nube', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    salirDeNube: vi.fn(async () => {}),
    sesionNube: vi.fn(async () => null),
    entrarConGoogle: vi.fn(async () => {}),
    googleListo: vi.fn(async () => true),
    alVolverDeGoogle: vi.fn(() => () => {}),
  };
});
vi.mock('../src/stores/recarga', () => ({ recargarTodoStores: vi.fn(async () => {}) }));

import { db } from '../src/db';
import { useUIStore } from '../src/stores/useUIStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { resumenVentas, resumenTopProductos } from '../src/composables/useGraficos';
import AppIcon from '../src/components/AppIcon.vue';
import ComprasView from '../src/views/ComprasView.vue';
import GlobalSearch from '../src/components/GlobalSearch.vue';
import AjustesModal from '../src/components/AjustesModal.vue';
import SyncWifi from '../src/components/SyncWifi.vue';

const RAIZ = resolve(__dirname, '..');
// Oleada 4: styles.css quedó en @import por sección; leerlo devuelve
// el CSS completo concatenado en el orden de la cascada.
const leer = (rel) =>
  rel === 'src/styles.css'
    ? [
        'base',
        'tarjetas',
        'listas-nav',
        'avisos-filas',
        'ventas-inventario',
        'cuadre-animaciones',
        'historial-stock',
        'onboarding-paneles',
        'utilidades',
      ]
        .map((n) => readFileSync(resolve(RAIZ, 'src/styles/' + n + '.css'), 'utf8'))
        .join('\n')
    : readFileSync(resolve(RAIZ, rel), 'utf8');

/** Sin navegador real no hay layout: color-contrast queda fuera (se
 *  verifica con cálculo WCAG) y region es de página completa; el mock
 *  de Dialog no reproduce el aria-labelledby automático de reka-ui. */
const OPCIONES_AXE = {
  rules: { 'color-contrast': { enabled: false }, region: { enabled: false }, 'aria-dialog-name': { enabled: false } },
};

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.config.clear(),
    db.cambios.clear(),
  ]);
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('A-P1: selector de Compras operable por teclado (patrón VentasView)', () => {
  async function montarCompras() {
    await db.productos.put({ id: 'p1', nombre: 'Refresco', precio: 100, archivado: false, stockMinimo: 2 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 50,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useComprasStore().cargarCompras();
    await useCajaStore().cargarMovCaja();
    const w = mount(ComprasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('refr');
    await flushPromises();
    return w;
  }

  it('cada resultado lleva role=button, tabindex y aria-label con el nombre', async () => {
    const w = await montarCompras();
    const items = w.findAll('.drop-item');
    expect(items.length).toBeGreaterThanOrEqual(1);
    for (const item of items) {
      expect(item.attributes('role')).toBe('button');
      expect(item.attributes('tabindex')).toBe('0');
      expect(item.attributes('aria-label')).toMatch(/^Seleccionar .+ para comprar$/);
    }
    w.unmount();
  });

  it('Enter sobre el resultado selecciona el producto (igual que el clic)', async () => {
    const w = await montarCompras();
    const item = w.find('.drop-item');
    await item.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    // Seleccionado: el buscador desaparece y aparece el formulario con el nombre.
    expect(w.find('input[placeholder="Buscar producto..."]').exists()).toBe(false);
    expect(w.text()).toContain('Refresco');
    expect(w.find('button.btn.pri').text()).toContain('Registrar compra');
    w.unmount();
  });

  it('Espacio también selecciona (teclaActiva)', async () => {
    const w = await montarCompras();
    await w.find('.drop-item').trigger('keydown', { key: ' ' });
    await flushPromises();
    expect(w.find('input[placeholder="Buscar producto..."]').exists()).toBe(false);
    expect(w.text()).toContain('Refresco');
    w.unmount();
  });
});

describe('A-P1: GlobalSearch con listbox/option e input etiquetado', () => {
  function montarBusqueda() {
    return mount(GlobalSearch, {
      props: {
        abierto: true,
        state: {
          productos: [{ id: 'p1', nombre: 'Refresco', archivado: false }],
          stockDe: () => 5,
          formatMoney: (v) => '$' + v,
        },
      },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
  }

  it('el input de búsqueda tiene aria-label', async () => {
    const w = montarBusqueda();
    await flushPromises();
    const input = w.find('input');
    expect(input.attributes('aria-label')).toBe('Buscar en toda la app');
    w.unmount();
  });

  it('los resultados son opciones de un listbox con aria-selected', async () => {
    const w = montarBusqueda();
    await flushPromises();
    await w.find('input').setValue('refr');
    // R4 P12: debounce (200 ms) antes de leer los resultados.
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    const lista = w.find('[role="listbox"]');
    expect(lista.exists()).toBe(true);
    expect(lista.attributes('aria-label')).toBe('Resultados de búsqueda');
    const opciones = w.findAll('[role="option"]');
    expect(opciones.length).toBe(1);
    expect(opciones[0].attributes('tabindex')).toBe('0');
    // aria-selected es obligatorio en role="option" (axe aria-required-attr).
    expect(opciones[0].attributes('aria-selected')).toBe('false');
    expect(opciones[0].attributes('aria-label')).toContain('Refresco');
    expect(opciones[0].attributes('aria-label')).toContain('Producto');
    w.unmount();
  });

  it('Enter sobre la opción emite ir (igual que el clic) y limpia la búsqueda', async () => {
    const w = montarBusqueda();
    await flushPromises();
    await w.find('input').setValue('refr');
    // R4 P12: debounce (200 ms) antes de leer los resultados.
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    await w.find('[role="option"]').trigger('keydown', { key: 'Enter' });
    // R4 P12: al limpiar la búsqueda los resultados tardan el debounce en desaparecer.
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    expect(w.emitted('ir')).toEqual([['inventario', 'p1']]);
    expect(w.find('[role="option"]').exists()).toBe(false);
    w.unmount();
  });
});

describe('A-P2: resúmenes textuales de los gráficos (funciones puras)', () => {
  const dia = (label, v, g) => ({
    ini: new Date('2026-12-01T00:00:00.000Z'),
    fin: new Date('2026-12-01T23:59:59.999Z'),
    label,
    v,
    g,
    tipo: 'dia',
  });

  it('resumenVentas: total, ganancia y mejor día', () => {
    const r = resumenVentas([dia('1/12', 100, 40), dia('2/12', 250, 90), dia('3/12', 0, 0)]);
    expect(r).toContain('últimos 14 días');
    expect(r).toContain('$350.00');
    expect(r).toContain('$130.00');
    expect(r).toContain('Mejor período: 2/12 con $250.00');
  });

  it('resumenVentas: sin ventas dice que no hay ventas (no inventa un mejor día)', () => {
    expect(resumenVentas([dia('1/12', 0, 0), dia('2/12', 0, 0)])).toContain('sin ventas en este período');
    expect(resumenVentas([])).toContain('sin datos');
  });

  it('resumenVentas: el período cambia con la vista (semana/mes)', () => {
    const semana = { ...dia('1/12', 10, 5), tipo: 'semana' };
    const mes = { ...dia('dic', 10, 5), tipo: 'mes' };
    expect(resumenVentas([semana])).toContain('últimas 8 semanas');
    expect(resumenVentas([mes])).toContain('últimos 6 meses');
  });

  it('resumenTopProductos: por cantidad y por margen, con orden', () => {
    const items = [
      { id: 'a', nombre: 'Arroz', cantidad: 12, ganancia: 300, ingresos: 1200 },
      { id: 'b', nombre: 'Aceite', cantidad: 3, ganancia: 900, ingresos: 1500 },
    ];
    expect(resumenTopProductos(items, 'vendidos')).toBe(
      'Top productos por cantidad vendida: 1. Arroz (12 u), 2. Aceite (3 u).'
    );
    expect(resumenTopProductos(items, 'margen')).toBe(
      'Top productos por margen: 1. Arroz ($300.00), 2. Aceite ($900.00).'
    );
    expect(resumenTopProductos([], 'vendidos')).toContain('sin ventas en este periodo');
  });
});

describe('A-P2: gráficos y toggles en el código fuente', () => {
  it('los dos gráficos pasan el resumen como aria-label al canvas', () => {
    expect(leer('src/components/charts/ChartVentas.vue')).toContain(':aria-label="resumen"');
    expect(leer('src/components/charts/ChartProductos.vue')).toContain(':aria-label="resumen"');
    // Sin aria-label, vue-chartjs deja role="img" sin nombre (axe role-img-alt).
    expect(leer('src/components/charts/ChartVentas.vue')).toContain('resumenVentas');
    expect(leer('src/components/charts/ChartProductos.vue')).toContain('resumenTopProductos');
  });

  it('los 7 toggles de gráficos (Resúmenes) llevan aria-pressed y los grupos role=group', () => {
    const dash = leer('src/views/resumenes/GraficosResumenes.vue');
    expect(dash.match(/:aria-pressed="/g)?.length).toBe(7);
    expect(dash.match(/role="group"/g)?.length).toBe(3);
    expect(dash).toContain('aria-label="Período del gráfico de ventas"');
    expect(dash).toContain('aria-label="Período del top de productos"');
    expect(dash).toContain('aria-label="Criterio del top de productos"');
  });

  it('cada gráfico tiene su tabla de datos en <details>', () => {
    const dash = leer('src/views/resumenes/GraficosResumenes.vue');
    expect(dash.match(/<details class="chart-datos">/g)?.length).toBe(2);
    expect(dash).toContain('<summary>Ver datos en tabla</summary>');
    expect(dash).toContain('Ventas y ganancia por período');
    expect(dash).toContain('Top de productos');
  });
});

describe('A-P3: botones × con nombre accesible', () => {
  it('BackupPanel y StatusPanel llevan aria-label="Cerrar" en el ×', () => {
    for (const rel of ['src/components/BackupPanel.vue', 'src/components/StatusPanel.vue']) {
      const texto = leer(rel);
      expect(texto, rel).toContain('aria-label="Cerrar"');
      // El × sin nombre se anunciaba "por"/"times": ya no hay botón × sin etiqueta.
      expect(texto, rel).not.toMatch(/<button(?![^>]*aria-label)[^>]*>×<\/button>/);
    }
  });

  it('los paneles se abren cerrando Ajustes y al cerrarlos se vuelve a él', () => {
    // Regresión de B11: el Dialog de Ajustes (reka-ui) desactiva los
    // clics fuera de él (body con pointer-events:none) y atrapa el foco:
    // el panel casero encima quedaba visible pero sin poder tocarse. La
    // salida es cerrar Ajustes al abrir el panel y volver al menú al
    // cerrarlo (cerrar() resetea la sección).
    const ajustes = leer('src/components/AjustesModal.vue');
    expect(ajustes).toContain('ui.ajustesAbierto = false;');
    expect(ajustes).toContain('ui.backupPanelAbierto = true;');
    expect(ajustes).toContain('ui.statusPanelAbierto = true;');
    const app = leer('src/App.vue');
    expect(app).toContain('ui.backupPanelAbierto = false;');
    expect(app).toContain('ui.statusPanelAbierto = false;');
    expect(app.match(/ui\.ajustesAbierto = true;/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe('A-P4: textareas de SyncWifi con etiqueta', () => {
  it('la de pegar y las 2 readonly llevan aria-label', () => {
    const texto = leer('src/components/SyncWifi.vue');
    expect(texto).toContain('aria-label="Pega aquí el código del otro teléfono"');
    expect(texto.match(/aria-label="Código de este teléfono para compartir por WiFi"/g)?.length).toBe(2);
    // Ninguna textarea queda sin nombre accesible.
    const textareas = texto.match(/<textarea[\s\S]*?\/>/g) || [];
    expect(textareas.length).toBe(3);
    for (const t of textareas) expect(t).toContain('aria-label="');
  });

  it('.sync-boton usa el tratamiento de .btn.pri (contraste AA en claro)', () => {
    // Hallazgo de la verificación E2E: color var(--bg) sobre var(--pri)
    // no llega a 4,5:1 en tema claro (axe color-contrast en .sync-panel).
    const texto = leer('src/components/SyncWifi.vue');
    const bloque = texto.match(/\.sync-boton \{[^}]*\}/)?.[0] || '';
    expect(bloque).toContain('background: linear-gradient(135deg, #2563eb 0%, #1e40af 100%);');
    expect(bloque).toContain('color: #fff;');
  });

  it('SyncWifi montado (fase inicio) sin violaciones de axe', async () => {
    const w = mount(SyncWifi, {
      attachTo: document.body,
      props: { abierto: true },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();
    const resultado = await axe.run(document.body, OPCIONES_AXE);
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });
});

describe('A-P5: "Avisos: cuándo avisarme" con semántica de botón', () => {
  async function montarNotificaciones() {
    useUIStore().ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await w.find('[data-menu="notificaciones"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-seccion="notificaciones"]').exists()).toBe(true);
    return w;
  }

  it('lleva role=button, tabindex y aria-expanded, y el nombre es el texto visible', async () => {
    const w = await montarNotificaciones();
    const fila = w.find('[aria-label="Avisos: cuándo avisarme"]');
    expect(fila.exists()).toBe(true);
    expect(fila.attributes('role')).toBe('button');
    expect(fila.attributes('tabindex')).toBe('0');
    expect(fila.attributes('aria-expanded')).toBe('false');
    expect(fila.text()).toContain('Avisos');
    // WCAG 2.5.3 (axe label-content-name-mismatch): el nombre accesible
    // contiene el texto visible «Avisos».
    expect(fila.attributes('aria-label')).toContain('Avisos');
    w.unmount();
  });

  it('Enter abre el desplegable y Espacio lo cierra', async () => {
    const ui = useUIStore();
    ui.umbralesAbierto = false;
    const w = await montarNotificaciones();
    const fila = w.find('[aria-label="Avisos: cuándo avisarme"]');
    await fila.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(ui.umbralesAbierto).toBe(true);
    expect(w.find('[aria-label="Avisos: cuándo avisarme"]').attributes('aria-expanded')).toBe('true');
    expect(w.find('label[for="aj-umbral-cierre"]').exists()).toBe(true);
    await w.find('[aria-label="Avisos: cuándo avisarme"]').trigger('keydown', { key: ' ' });
    await flushPromises();
    expect(ui.umbralesAbierto).toBe(false);
    w.unmount();
  });
});

describe('A-P5 (hallazgo de la verificación): los switches de Ajustes tienen nombre', () => {
  it('cada interruptor lleva aria-label con su texto visible (antes el <label> envolvente sin texto no nombraba nada: axe label)', async () => {
    // Sin Notification el renglón "Activar notificaciones" no se renderiza.
    window.Notification = Object.assign(vi.fn(), {
      permission: 'granted',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    });
    useUIStore().ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const esperados = [];
    for (const seccion of ['pantalla', 'datos', 'ventas', 'notificaciones']) {
      await w.find(`[data-menu="${seccion}"]`).trigger('click');
      await flushPromises();
      for (const input of w.findAll('label.switch input[type="checkbox"]')) {
        const nombre = input.attributes('aria-label');
        expect(nombre, input.element.outerHTML.slice(0, 100)).toBeTruthy();
        esperados.push(nombre);
      }
      // Al entrar en una sección el menú desaparece: volver para la siguiente.
      await w.find('.ajustes-volver').trigger('click');
      await flushPromises();
    }
    // Los que iban sin nombre (el escáner se retiró el 2026-12-22).
    expect(esperados).toContain('Búsqueda global');
    expect(esperados).toContain('PIN operaciones sensibles');
    expect(esperados).toContain('Calculadora de billetes al cobrar');
    expect(esperados).toContain('Recibo digital por venta');
    expect(esperados).toContain('Activar notificaciones');
    expect(esperados).not.toContain('Escanear código de barras al vender');
    w.unmount();
  });
});

describe('A-P6: el banner de actualización son botones reales (W-M5)', () => {
  it('App.vue: el banner tiene dos <button> con nombre, sin @click en el div', () => {
    const app = leer('src/App.vue');
    expect(app).toContain('role="group" aria-label="Nueva versión disponible"');
    expect(app).toContain('Actualizar ahora');
    expect(app).toContain('Actualizar más tarde');
    // La etiqueta de apertura del banner no lleva @click (el div ya no
    // es el control: lo son los dos botones de dentro).
    const apertura = app.match(/<div v-if="hayUpdate"[^>]*>/)?.[0] || '';
    expect(apertura).not.toContain('@click');
    expect(app).toContain('<button type="button" class="banner-btn" @click="aplicarUpdate">');
  });
});

describe('A-P7: skip link al contenido', () => {
  it('App.vue: enlace con href #contenido, <main> con id y tabindex', () => {
    const app = leer('src/App.vue');
    expect(app).toContain('<a class="skip-link" href="#contenido"');
    expect(app).toContain('Saltar al contenido');
    expect(app).toContain('id="contenido"');
    expect(app).toContain('tabindex="-1"');
    // El router es hash: el clic se intercepta y el foco va con JS, si no
    // el href cambiaría de ruta.
    expect(app).toContain('@click.prevent="saltarAlContenido"');
    expect(app).toContain('mainEl.value?.focus()');
  });

  it('styles.css: .skip-link oculto hasta el foco', () => {
    const css = leer('src/styles.css');
    expect(css).toContain('.skip-link {');
    expect(css).toContain('.skip-link:focus {');
    expect(css).toMatch(/\.skip-link \{[^}]*top: -4rem;/);
    expect(css).toMatch(/\.skip-link:focus \{[^}]*top: 0\.5rem;/);
  });
});

describe('axe-core: componentes r12 sin violaciones nuevas', () => {
  it('GlobalSearch con resultados sin violaciones', async () => {
    const w = mount(GlobalSearch, {
      attachTo: document.body,
      props: {
        abierto: true,
        state: {
          productos: [{ id: 'p1', nombre: 'Refresco', archivado: false }],
          stockDe: () => 5,
          formatMoney: (v) => '$' + v,
        },
      },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await w.find('input').setValue('refr');
    // R4 P12: debounce (200 ms) antes de leer los resultados.
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    expect(w.findAll('[role="option"]').length).toBe(1);
    const resultado = await axe.run(document.body, OPCIONES_AXE);
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });

  it('ComprasView con el selector abierto sin violaciones', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Refresco', precio: 100, archivado: false, stockMinimo: 2 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 50,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useComprasStore().cargarCompras();
    await useCajaStore().cargarMovCaja();
    const w = mount(ComprasView, {
      attachTo: document.body,
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('refr');
    await flushPromises();
    expect(w.findAll('.drop-item').length).toBeGreaterThanOrEqual(1);
    const resultado = await axe.run(document.body, OPCIONES_AXE);
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });

  it('AjustesModal (Notificaciones, umbrales abiertos) sin violaciones', async () => {
    useUIStore().ajustesAbierto = true;
    useUIStore().umbralesAbierto = true;
    const w = mount(AjustesModal, {
      attachTo: document.body,
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await w.find('[data-menu="notificaciones"]').trigger('click');
    await flushPromises();
    await nextTick();
    const resultado = await axe.run(document.body, OPCIONES_AXE);
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });
});
