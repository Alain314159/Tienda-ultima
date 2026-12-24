/**
 * Tests del lote r11 (B11 — Accesibilidad errores A-E1..A-E5).
 *
 * - A-E1: --bad-txt existe (claro/oscuro) con contraste AA y los textos
 *   de error/aviso usan los -txt, no los colores base.
 * - A-E2: cada input de AjustesModal tiene etiqueta programática.
 * - A-E3: los 5 modales caseros son Dialog de reka-ui (role=dialog,
 *   aria-modal, titulo) y el cobro tiene Escape + retorno de foco.
 * - A-E4: cada fila de Inventario tiene un boton ⋯ que abre el sheet.
 * - A-E5: BottomNav marca la seccion activa con aria-current="page".
 *
 * Sin navegador real: reka-ui se mockea como en tests/accesibilidad.test.js
 * (el Dialog real no renderiza su contenido en happy-dom). La trampa de
 * foco, el Escape y el retorno de foco reales se verifican en E2E
 * (tests/e2e-r11.spec.ts) con Chromium y reka-ui de verdad. Por eso el
 * mock de DialogContent reproduce el role/aria-modal que pone el Dialog
 * real, y axe corre sin `aria-dialog-name` (el mock no reproduce el
 * aria-labelledby automatico de reka-ui al DialogTitle).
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
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useCobro } from '../src/composables/useCobro';
import AppIcon from '../src/components/AppIcon.vue';
import AjustesModal from '../src/components/AjustesModal.vue';
import SheetMas from '../src/components/SheetMas.vue';
import GlobalSearch from '../src/components/GlobalSearch.vue';
import SyncWifi from '../src/components/SyncWifi.vue';
import CuentaNube from '../src/components/CuentaNube.vue';
import BottomNav from '../src/components/BottomNav.vue';
import InventarioView from '../src/views/InventarioView.vue';
import VentasView from '../src/views/VentasView.vue';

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

/** Contraste WCAG (mismo calculo que tests/accesibilidad.test.js). */
function luminancia(hex) {
  const c = hex
    .replace('#', '')
    .match(/../g)
    .map((x) => parseInt(x, 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contraste(a, b) {
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (oscuro + 0.05);
}

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  window.Notification = Object.assign(vi.fn(), {
    permission: 'granted',
    requestPermission: vi.fn().mockResolvedValue('granted'),
  });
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

describe('A-E1: --bad-txt con contraste AA y textos en -txt', () => {
  it('existe --bad-txt en claro (#b91c1c) y oscuro (#f87171)', () => {
    const css = leer('src/styles.css');
    expect(css).toContain('--bad-txt: #b91c1c');
    expect(css).toContain('--bad-txt: #f87171');
  });

  it('los -txt de error pasan WCAG AA (4,5:1) sobre sus superficies', () => {
    expect(contraste('#b91c1c', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contraste('#f87171', '#1e293b')).toBeGreaterThanOrEqual(4.5);
    // Los hermanos ya existentes, como referencia de que el liston es el mismo.
    expect(contraste('#15803d', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contraste('#b45309', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('ningun texto de los sitios listados usa los colores base --bad/--ok/--warn', () => {
    // `color:` sin guion delante: border-color sigue siendo color base
    // (el borde no es texto) y no debe contar.
    const TEXTO_BASE = /(?<!-)color:\s*var\(--(bad|ok|warn)\)/;
    for (const rel of [
      'src/components/StatusPanel.vue',
      'src/App.vue',
      'src/components/AjustesModal.vue',
      'src/components/CuentaNube.vue',
      'src/components/SyncWifi.vue',
      'src/components/syncWifi/SyncQrCodigo.vue',
      'src/components/syncWifi/SyncDescartes.vue',
      'src/components/BackupPanel.vue',
      'src/components/GlobalSearch.vue',
    ]) {
      expect(leer(rel), rel).not.toMatch(TEXTO_BASE);
    }
    expect(leer('src/components/StatusPanel.vue')).toContain('color: var(--ok-txt)');
    expect(leer('src/components/StatusPanel.vue')).toContain('color: var(--bad-txt)');
    expect(leer('src/components/StatusPanel.vue')).toContain('color: var(--warn-txt)');
    // Oleada 4: el color del mensaje de BackupPanel vive en las
    // clases msg-backup-error/ok de utilidades.css.
    expect(leer('src/components/BackupPanel.vue')).toContain('msg-backup-error');
    expect(leer('src/styles.css')).toContain('.msg-backup-error');
    expect(leer('src/styles.css')).toContain('color: var(--bad-txt)');
    expect(leer('src/styles.css')).toContain('color: var(--ok-txt)');
  });

  it('.link-btn.bad es rojo destructivo con texto blanco', () => {
    expect(leer('src/styles.css')).toMatch(/\.link-btn\.bad \{[^}]*linear-gradient[^}]*color: #fff;/s);
  });
});

describe('A-E2: AjustesModal con etiqueta en cada campo', () => {
  function montarAjustes() {
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    return mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
  }

  async function irA(w, seccion) {
    await w.find(`[data-menu="${seccion}"]`).trigger('click');
    await flushPromises();
    expect(w.find(`[data-seccion="${seccion}"]`).exists()).toBe(true);
  }

  /** Inputs visibles sin etiqueta asociada (label for, label envolvente o aria-label). */
  function inputsSinEtiqueta(w) {
    const malos = [];
    for (const inp of w.findAll('input')) {
      const el = inp.element;
      if (el.type === 'file' || el.type === 'hidden') continue;
      if (/display:\s*none/.test(el.getAttribute('style') || '')) continue;
      const id = el.id;
      const tieneLabelFor = Boolean(id) && w.find(`label[for="${id}"]`).exists();
      const envuelto = Boolean(el.closest('label'));
      const aria = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (!tieneLabelFor && !envuelto && !aria) malos.push(el.outerHTML.slice(0, 120));
    }
    return malos;
  }

  it('Mi tienda: nombre, direccion, telefonos y grupo tienen <label for>', async () => {
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    useUIStore().ajustesAbierto = true;
    await flushPromises();
    await irA(w, 'tienda');
    expect(inputsSinEtiqueta(w)).toEqual([]);
    expect(w.find('label[for="aj-nombre"]').text()).toContain('Nombre de tienda');
    expect(w.find('label[for="aj-direccion"]').text()).toContain('Dirección');
    expect(w.find('label[for="aj-telefonos"]').text()).toContain('Teléfonos');
    expect(w.find('label[for="aj-grupo-wa"]').text()).toContain('Grupo de WhatsApp');
    w.unmount();
  });

  it('Datos: el PIN nuevo tiene etiqueta (antes solo placeholder)', async () => {
    useConfigStore().cfg.pinActivo = true;
    const w = montarAjustes();
    await flushPromises();
    await irA(w, 'datos');
    expect(inputsSinEtiqueta(w)).toEqual([]);
    expect(w.find('label[for="aj-pin-nuevo"]').text()).toContain('PIN nuevo');
    expect(w.find('#aj-pin-nuevo').exists()).toBe(true);
    w.unmount();
  });

  it('Ventas e inventario: stock minimo con etiqueta', async () => {
    const w = montarAjustes();
    await flushPromises();
    await irA(w, 'ventas');
    expect(inputsSinEtiqueta(w)).toEqual([]);
    expect(w.find('label[for="aj-stock-min"]').text()).toContain('Stock mínimo');
    w.unmount();
  });

  it('Notificaciones: hora de arqueo y los 7 umbrales con etiqueta', async () => {
    useUIStore().umbralesAbierto = true;
    const w = montarAjustes();
    await flushPromises();
    await irA(w, 'notificaciones');
    expect(inputsSinEtiqueta(w)).toEqual([]);
    for (const [forId, texto] of [
      ['aj-hora-arqueo', 'Hora de arqueo'],
      ['aj-umbral-cierre', 'Cierre pendiente'],
      ['aj-umbral-mermas', 'Mermas por semana'],
      ['aj-umbral-faltantes', 'Faltantes por mes'],
      ['aj-umbral-sobrantes', 'Sobrantes por mes'],
      ['aj-umbral-backup', 'Días sin copia fuera'],
      ['aj-umbral-sin-mov', 'Días sin movimiento'],
      ['aj-umbral-descuento', 'Descuento que avisa'],
    ]) {
      expect(w.find(`label[for="${forId}"]`).text(), forId).toContain(texto);
    }
    w.unmount();
  });
});

describe('A-E3: los 5 modales son Dialog de reka-ui', () => {
  it('cada modal importa Dialog* de reka-ui y cierra por update:open', () => {
    for (const rel of [
      'src/components/AjustesModal.vue',
      'src/components/SheetMas.vue',
      'src/components/GlobalSearch.vue',
      'src/components/SyncWifi.vue',
      'src/components/CuentaNube.vue',
    ]) {
      const texto = leer(rel);
      expect(texto, rel).toContain("from 'reka-ui'");
      expect(texto, rel).toContain('DialogRoot');
      expect(texto, rel).toContain('DialogContent');
      expect(texto, rel).toContain('DialogTitle');
      expect(texto, rel).toContain('onOpenChange');
      // Sin role="dialog" manual en el marcado (sin contar el comentario
      // que explica el antes): lo pone el DialogContent de reka-ui.
      expect(texto.replace(/<!--[\s\S]*?-->/g, ''), rel).not.toContain('role="dialog"');
    }
  });

  it('AjustesModal: role=dialog, aria-modal y titulo', async () => {
    useUIStore().ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const dialogo = w.find('[role="dialog"]');
    expect(dialogo.exists()).toBe(true);
    expect(dialogo.attributes('aria-modal')).toBe('true');
    expect(dialogo.text()).toContain('Ajustes');
    w.unmount();
  });

  it('SheetMas: role=dialog con titulo (oculto visualmente)', async () => {
    const w = mount(SheetMas, {
      props: { abierto: true, sec: 'caja' },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const dialogo = w.find('[role="dialog"]');
    expect(dialogo.exists()).toBe(true);
    expect(dialogo.attributes('aria-modal')).toBe('true');
    expect(dialogo.text()).toContain('Más opciones');
    // Cerrado no renderiza el contenido (DialogRoot respeta :open).
    const cerrado = mount(SheetMas, {
      props: { abierto: false, sec: 'caja' },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    expect(cerrado.find('[role="dialog"]').exists()).toBe(false);
    w.unmount();
    cerrado.unmount();
  });

  it('GlobalSearch: role=dialog, aria-modal y titulo Buscar', async () => {
    const w = mount(GlobalSearch, {
      props: { abierto: true, state: {} },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const dialogo = w.find('[role="dialog"]');
    expect(dialogo.exists()).toBe(true);
    expect(dialogo.attributes('aria-modal')).toBe('true');
    expect(dialogo.text()).toContain('Buscar');
    w.unmount();
  });

  it('SyncWifi: role=dialog y titulo Compartir por WiFi', async () => {
    const w = mount(SyncWifi, {
      props: { abierto: true },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();
    const dialogo = w.find('[role="dialog"]');
    expect(dialogo.exists()).toBe(true);
    expect(dialogo.attributes('aria-modal')).toBe('true');
    expect(dialogo.text()).toContain('Compartir por WiFi');
    w.unmount();
  });

  it('CuentaNube: role=dialog y titulo Nube y sincronización', async () => {
    const w = mount(CuentaNube, {
      props: { abierto: true },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();
    const dialogo = w.find('[role="dialog"]');
    expect(dialogo.exists()).toBe(true);
    expect(dialogo.attributes('aria-modal')).toBe('true');
    expect(dialogo.text()).toContain('Nube y sincronización');
    w.unmount();
  });

  it('cerrar por update:open emite cerrar en los 5 modales', async () => {
    const casos = [
      [
        AjustesModal,
        { otraPestana: false },
        () => {
          useUIStore().ajustesAbierto = true;
        },
      ],
      [SheetMas, { abierto: true, sec: 'dashboard' }],
      [GlobalSearch, { abierto: true, state: {} }],
      [SyncWifi, { abierto: true }],
      [CuentaNube, { abierto: true }],
    ];
    for (const [componente, props, preparar] of casos) {
      if (preparar) preparar();
      const w = mount(componente, {
        props,
        global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
      });
      await flushPromises();
      await w.findComponent({ name: 'DialogRoot' }).vm.$emit('update:open', false);
      // AjustesModal emite 'cerrar' via cerrar(): ajusta el store, no
      // emite evento; el resto emite 'cerrar'.
      if (componente === AjustesModal) {
        expect(useUIStore().ajustesAbierto).toBe(false);
      } else {
        expect(w.emitted('cerrar')).toHaveLength(1);
      }
      w.unmount();
    }
  });
});

describe('A-E3: modal de cobro con Escape y retorno de foco', () => {
  it('Escape cierra el cobro (mismo camino que Cancelar)', async () => {
    const w = mount(VentasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const ui = useUIStore();
    ui.cobroAbierto = true;
    await flushPromises();
    const dialogo = w.find('[aria-label="Cobrar venta"]');
    expect(dialogo.exists()).toBe(true);
    await dialogo.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(ui.cobroAbierto).toBe(false);
    w.unmount();
  });

  it('cerrar el cobro devuelve el foco al boton que lo abrio', async () => {
    await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15 });
    await db.lotes.put({
      id: 'l_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];

    const btn = document.createElement('button');
    btn.textContent = 'Cobrar';
    document.body.appendChild(btn);
    btn.focus();
    expect(document.activeElement).toBe(btn);

    const { iniciarCobro, cerrarCobro } = useCobro();
    iniciarCobro();
    expect(useUIStore().cobroAbierto).toBe(true);

    cerrarCobro();
    await flushPromises();
    await nextTick();
    expect(useUIStore().cobroAbierto).toBe(false);
    expect(document.activeElement).toBe(btn);
    btn.remove();
  });
});

describe('A-E4: boton ⋯ por fila abre el sheet Editar/Archivar', () => {
  async function montarInventario() {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
    await db.lotes.put({
      id: 'lA',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 100,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = mount(InventarioView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  it('cada fila tiene un boton ⋯ con nombre accesible (boton nativo, operable por teclado)', async () => {
    const w = await montarInventario();
    const filas = w.findAll('.inv-group');
    expect(filas.length).toBeGreaterThanOrEqual(1);
    for (const fila of filas) {
      const btns = fila.findAll('.inv-mas-btn');
      expect(btns.length).toBe(1);
      expect(btns[0].element.tagName).toBe('BUTTON');
      expect(btns[0].attributes('aria-label')).toMatch(/^Opciones de .*: editar o archivar$/);
    }
    // El boton es hermano del inv-head, no un interactivo anidado dentro.
    expect(w.find('.inv-head button').exists()).toBe(false);
    // Hallazgo de la verificacion E2E (axe label-content-name-mismatch):
    // el inv-head llevaba aria-label="Ver lotes de X" pero su texto
    // visible (stock, precio, valor) no estaba en ese nombre (WCAG 2.5.3).
    // Sin aria-label, el nombre accesible es el contenido visible y
    // aria-expanded sigue indicando que se expande.
    expect(w.find('.inv-head').attributes('aria-label')).toBeUndefined();
    expect(w.find('.inv-head').attributes('aria-expanded')).toBeDefined();
    w.unmount();
  });

  it('pulsar ⋯ abre el sheet con Editar y Archivar (sin pulsacion larga)', async () => {
    const w = await montarInventario();
    expect(w.find('.sheet').exists()).toBe(false);
    await w.find('.inv-mas-btn').trigger('click');
    await flushPromises();
    const sheet = w.find('.sheet');
    expect(sheet.exists()).toBe(true);
    expect(sheet.text()).toContain('Editar');
    expect(sheet.text()).toContain('Archivar');
    w.unmount();
  });
});

describe('A-E5: BottomNav con aria-current y colores -txt', () => {
  it('solo la seccion activa lleva aria-current="page"', async () => {
    for (const [sec, etiqueta] of [
      ['dashboard', 'Inicio'],
      ['ventas', 'Ventas'],
      ['fiados', 'Fiados'],
      // Oleada 1: Compras vive en Más; el aria-current va en «Más».
      ['compras', 'Más'],
      ['inventario', 'Inventario'],
    ]) {
      const w = mount(BottomNav, { props: { sec, masActivo: false, anomaliasCriticas: 0 } });
      const actuales = w.findAll('[aria-current="page"]');
      expect(actuales.length).toBe(1);
      expect(actuales[0].text()).toContain(etiqueta);
      w.unmount();
    }
  });

  it('los iconos usan var(--pri-txt)/var(--mut), sin colores hardcodeados', () => {
    const texto = leer('src/components/BottomNav.vue');
    expect(texto).toContain("'var(--pri-txt)'");
    expect(texto).toContain("'var(--mut)'");
    expect(texto).not.toContain('#2196F3');
    expect(texto).not.toContain('#6b7280');
  });
});

describe('axe-core: componentes r11 sin violaciones nuevas', () => {
  // Sin navegador real no hay layout: color-contrast queda fuera (se
  // verifica con el calculo WCAG de A-E1) y region es de pagina completa.
  const OPCIONES_AXE = {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false }, 'aria-dialog-name': { enabled: false } },
  };

  it('BottomNav sin violaciones', async () => {
    const w = mount(BottomNav, {
      attachTo: document.body,
      props: { sec: 'ventas', masActivo: false, anomaliasCriticas: 1 },
    });
    const resultado = await axe.run(document.body, OPCIONES_AXE);
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });

  it('InventarioView con boton ⋯ sin violaciones', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
    await db.lotes.put({
      id: 'lA',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 100,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = mount(InventarioView, {
      attachTo: document.body,
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const resultado = await axe.run(document.body, OPCIONES_AXE);
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });

  it('AjustesModal (seccion Mi tienda) sin violaciones', async () => {
    useUIStore().ajustesAbierto = true;
    const w = mount(AjustesModal, {
      attachTo: document.body,
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await w.find('[data-menu="tienda"]').trigger('click');
    await flushPromises();
    const resultado = await axe.run(document.body, OPCIONES_AXE);
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });
});
