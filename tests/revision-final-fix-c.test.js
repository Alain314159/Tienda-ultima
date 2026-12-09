/**
 * Tests del lote FIX-C de la revisión final (UI/Accesibilidad/Textos):
 * - R3 E1/E2: filas de Clientes y tarjeta/chips de Dashboard por teclado.
 * - R3 E3: interruptores de Turnos con aria-label (fuente).
 * - R3 E4: banner de actualización dentro de .cabecera-fija (fuente).
 * - R3 P1: escáner migrado a reka-ui (ver escaner-codigo.test.js).
 * - R3 P2/P3: contraste de --pri y --mut-2 (>= 4,5:1).
 * - R3 P4: botón «Más» con aria-expanded/aria-haspopup y activo en Clientes/Equipo.
 * - R3 P5: GlobalSearch con ↑/↓ y aria-selected real.
 * - R3 P6/P7/P9: tildes, sentence case y textos en español (fuente).
 * - R3 P8: plurales de verdad (sin «(s)»).
 * - R3 P10: base de 16 px.
 * - R3 P11: swipe sin robar el scroll de Favoritos (ver use-gestos.test.js).
 * - R3 P12: título por ruta. R3 P13: /clientes/:id con props:true.
 *   R3 P14: scrollBehavior conserva la posición (fuente).
 * - R3 M1: DialogDescription en los 5 diálogos reka (fuente).
 * - R3 M4: iconos diferenciados en el sheet Más.
 * - R3 M5: App.vue usa el servicio de conectividad (fuente).
 * - R8: PIN fuera del alta; E19 en Compras; arqueo directo; asistente
 *   «Cerrar el día»; sin «Actualizar cuadre»; entradas en el sheet Más;
 *   «Historial de movimientos»; SyncWifi con «¿problemas?» (fuente).
 * - R4 P1: búsqueda con plegado de acentos. R4 P12: debounce + prefix
 *   desde 3. R4 M1: combineWith AND.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { plegarAcentos, contienePlegado, plural } from '../src/utils/texto';
import { sugerirNombres } from '../src/utils/nombre';
import { tituloSeccion } from '../src/utils/titulo';
import { prepararEmpleadoNuevo } from '../src/services/empleados';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import AppIcon from '../src/components/AppIcon.vue';
import GlobalSearch from '../src/components/GlobalSearch.vue';
import BottomNav from '../src/components/BottomNav.vue';
import SheetMas from '../src/components/SheetMas.vue';
import ClientesView from '../src/views/ClientesView.vue';
import DashboardView from '../src/views/DashboardView.vue';
import CajaView from '../src/views/CajaView.vue';
import ComprasView from '../src/views/ComprasView.vue';

const leer = (p) => readFileSync(resolve(__dirname, '..', p), 'utf8');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ===== Contraste (mismo cálculo que accesibilidad-r11.test.js) =====
function luminancia(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contraste(a, b) {
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (oscuro + 0.05);
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.cierres.clear(),
    db.movCaja.clear(),
    db.arqueos.clear(),
    db.config.clear(),
    db.fiados.clear(),
    db.clientes.clear(),
    db.empleados.clear(),
  ]);
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

// ================= R4 P1 + texto.ts =================
describe('R4 P1: plegado de acentos y plurales', () => {
  it('plegarAcentos quita tildes y baja a minúsculas (la ñ se pliega a n, como en MiniSearch)', () => {
    expect(plegarAcentos('Café')).toBe('cafe');
    expect(plegarAcentos('Árbol Ñandú')).toBe('arbol nandu');
    expect(plegarAcentos('')).toBe('');
  });

  it('contienePlegado: «cafe» encuentra «Café»', () => {
    expect(contienePlegado('Café molido', 'cafe')).toBe(true);
    expect(contienePlegado('Café molido', 'CAFE')).toBe(true);
    expect(contienePlegado('Arroz', 'cafe')).toBe(false);
  });

  it('plural: 1 venta / 2 ventas, con forma irregular', () => {
    expect(plural(1, 'venta')).toBe('venta');
    expect(plural(2, 'venta')).toBe('ventas');
    expect(plural(0, 'venta')).toBe('ventas');
    expect(plural(1, 'deudor', 'deudores')).toBe('deudor');
    expect(plural(3, 'deudor', 'deudores')).toBe('deudores');
    expect(plural(1, 'artículo')).toBe('artículo');
    expect(plural(2, 'artículo')).toBe('artículos');
  });

  it('sugerirNombres: «cafe» sugiere «Café molido» (el duplicado exacto «Café» se excluye por diseño)', () => {
    const out = sugerirNombres('cafe', ['Café', 'Café molido', 'Arroz', 'Cafetera']);
    expect(out).toContain('Café molido');
    expect(out).toContain('Cafetera');
    expect(out).not.toContain('Arroz');
    expect(out).not.toContain('Café');
  });
});

// ================= R3 P12 + R3 P13 =================
describe('R3 P12/P13: título por ruta y props en /clientes/:id', () => {
  it('tituloSeccion nombra la sección + Tienda Pro', () => {
    expect(tituloSeccion('dashboard')).toBe('Inicio · Tienda Pro');
    expect(tituloSeccion('ventas')).toBe('Ventas · Tienda Pro');
    expect(tituloSeccion('clientes-detalle')).toBe('Cliente · Tienda Pro');
    expect(tituloSeccion('ventas-abonos')).toBe('Cobrar abonos · Tienda Pro');
    expect(tituloSeccion(null)).toBe('Inicio · Tienda Pro');
  });

  it('el router pasa props:true en /clientes/:id y App usa useTitle', () => {
    const routerSrc = leer('src/router/index.ts');
    expect(routerSrc).toMatch(/path: '\/clientes\/:id'[\s\S]{0,200}props: true/);
    expect(leer('src/App.vue')).toContain('useTitle');
    expect(leer('src/App.vue')).toContain('tituloSeccion');
  });
});

// ================= R3 P2/P3/P10 + textos =================
describe('R3 P2/P3/P10/P6/P7/P9: contraste, base y textos (fuente)', () => {
  it('--pri y --mut-2 llegan a 4,5:1', () => {
    expect(contraste('#2f6fed', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contraste('#5b6b7f', '#f1f5f9')).toBeGreaterThanOrEqual(4.5);
    expect(contraste('#5b6b7f', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    const css = leer('src/styles.css');
    expect(css).toContain('--pri: #2f6fed');
    expect(css).toContain('--mut-2: #5b6b7f');
  });

  it('la base es 16 px (0,75rem = 12 px, no 11,25 px)', () => {
    expect(leer('src/styles.css')).toContain('calc(16px * var(--font-scale))');
    expect(leer('src/styles.css')).not.toContain('calc(15px * var(--font-scale))');
  });

  it('sin inglés visible ni Title Case en los textos tocados', () => {
    const app = leer('src/App.vue');
    expect(app).toContain('Entendido');
    expect(app).not.toMatch(/>\s*OK\s*</);
    expect(app).toContain('Restaura desde un respaldo');
    expect(app).not.toContain('desde un backup');
    expect(app).toContain('falló');
    expect(app).toContain('están deshabilitadas');
    expect(leer('src/components/AjustesModal.vue')).toContain('está abierta. Ciérrala');
    expect(leer('src/views/VentasView.vue')).toContain('Total a pagar');
    expect(leer('src/views/VentasView.vue')).toContain('Confirmar pago');
    expect(leer('src/views/VentasView.vue')).not.toContain('Total a Pagar');
    expect(leer('src/components/MermaAjuste.vue')).toContain('Registrar ajuste');
    expect(leer('src/components/MermaAjuste.vue')).not.toContain('Registrar Ajuste');
    expect(leer('src/views/CajaView.vue')).toContain('Correcto');
  });

  it('sin «(s)» en los textos visibles de las vistas tocadas', () => {
    // Literales de texto (no el regex /\(s\)/, que casa con el código
    // `(s) =>` de las arrow functions).
    const prohibidos = [
      'resultado(s)',
      'venta(s)',
      'producto(s)',
      'abono(s)',
      'fiado(s)',
      'aporte(s)',
      'fila(s)',
      'deudor(es)',
      'cliente(s)',
      'pendiente(s)',
      'vencido(s)',
      'pagado(s)',
      'urgente(s)',
      'descartada(s)',
      'artículo(s)',
    ];
    for (const f of [
      'src/views/ClientesView.vue',
      'src/views/VentasView.vue',
      'src/views/CajaView.vue',
      'src/views/TiendaAhoraView.vue',
      'src/views/InventarioView.vue',
      'src/views/FiadosView.vue',
      'src/views/DashboardView.vue',
      'src/views/ResumenesView.vue',
      'src/views/ComprasView.vue',
      'src/components/GlobalSearch.vue',
    ]) {
      const src = leer(f);
      for (const p of prohibidos) expect(src, `${f} contiene ${p}`).not.toContain(p);
    }
  });
});

// ================= R3 E4 / R3 M1 / R3 M5 / R3 P14 =================
describe('R3 E4/M1/M5/P14: banner, descripciones, conectividad, scroll (fuente)', () => {
  it('el banner de actualización vive dentro de .cabecera-fija y es static ahí', () => {
    const app = leer('src/App.vue');
    const idxCab = app.indexOf('<div class="cabecera-fija no-print">');
    const idxBanner = app.indexOf('class="banner upd no-print"');
    expect(idxCab).toBeGreaterThan(-1);
    expect(idxBanner).toBeGreaterThan(idxCab);
    expect(leer('src/styles.css')).toContain('.cabecera-fija .banner');
  });

  it('los 5 diálogos reka llevan DialogDescription', () => {
    for (const f of [
      'src/components/AjustesModal.vue',
      'src/components/CuentaNube.vue',
      'src/components/GlobalSearch.vue',
      'src/components/SheetMas.vue',
      'src/components/SyncWifi.vue',
    ]) {
      expect(leer(f)).toContain('DialogDescription');
    }
  });

  it('App.vue usa el servicio de conectividad (un solo useOnline)', () => {
    const app = leer('src/App.vue');
    expect(app).toContain("from './services/conectividad'");
    expect(app).not.toContain('useOnline()');
  });

  it('scrollBehavior conserva savedPosition', () => {
    expect(leer('src/router/index.ts')).toContain('savedPosition');
  });

  it('TurnosEmpleadosView: el switch de Modo empleado tiene aria-label; el de Cuadre por turno ya no existe (W5: control muerto eliminado)', () => {
    const src = leer('src/views/TurnosEmpleadosView.vue');
    expect(src).not.toContain('aria-label="Cuadre por turno"');
    expect(src).toContain('aria-label="Modo empleado"');
  });
});

// ================= R8: PIN fuera del alta =================
describe('R8: alta de empleado sin PIN', () => {
  it('prepararEmpleadoNuevo sin PIN deja pinHash vacío', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: 'Ana', usuario: 'ana', clave: 'secreta12' });
    expect(e.pinHash).toBe('');
    expect(e.nombre).toBe('Ana');
    // Con PIN sigue funcionando igual que antes.
    const conPin = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta12' });
    expect(conPin.pinHash).not.toBe('');
    expect(conPin.pinHash).not.toContain('1234');
  });

  it('EquipoView ya no tiene el campo PIN en el alta', () => {
    const src = leer('src/views/EquipoView.vue');
    expect(src).not.toContain('eq-pin');
    expect(src).not.toContain('PIN de 4 dígitos');
    // El PIN sigue existiendo como dato (Cambiar PIN).
    expect(src).toContain('Cambiar PIN');
  });
});

// ================= R3 P4 + R3 M4: BottomNav y SheetMas =================
describe('R3 P4/M4: BottomNav «Más» y sheet Más', () => {
  function montarBottomNav(sec) {
    return mount(BottomNav, {
      props: { sec },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
  }

  it('«Más» tiene aria-expanded/aria-haspopup y se marca activo en Clientes y Equipo', async () => {
    for (const sec of ['clientes', 'equipo']) {
      const w = montarBottomNav(sec);
      const mas = w.findAll('button').find((b) => b.text().includes('Más'));
      expect(mas.exists()).toBe(true);
      expect(mas.attributes('aria-expanded')).toBe('false');
      expect(mas.attributes('aria-haspopup')).toBe('true');
      expect(mas.classes()).toContain('activo');
      w.unmount();
    }
    const w = montarBottomNav('ventas');
    const mas = w.findAll('button').find((b) => b.text().includes('Más'));
    expect(mas.classes()).not.toContain('activo');
    w.unmount();
  });

  it('SheetMas: iconos diferenciados y entradas nuevas con indicador', async () => {
    const w = mount(SheetMas, {
      props: { abierto: true, sec: 'ventas-conflicto', conflictos: 2 },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const iconos = w.findAllComponents(AppIcon).map((c) => c.props('name'));
    expect(iconos).toContain('contact');
    expect(iconos).toContain('user-cog');
    expect(iconos).toContain('calendar-clock');
    expect(iconos).toContain('cloud');
    expect(iconos).toContain('activity');
    expect(iconos).not.toContain('refresh');
    expect(w.text()).toContain('La tienda ahora mismo');
    expect(w.text()).toContain('Ventas en conflicto');
    expect(w.find('.badge.out').text()).toBe('2');
    w.unmount();
  });
});

// ================= R3 P5 + R4 P1/P12/M1: GlobalSearch =================
describe('R3 P5 + R4: búsqueda global', () => {
  const estadoBase = (productos) => ({
    productos,
    ventas: [],
    socios: [],
    gastos: [],
    compras: [],
    fiados: [],
    stockDe: () => 0,
    formatMoney: (v) => '$' + v,
  });

  async function montarBusqueda(productos) {
    const w = mount(GlobalSearch, {
      props: { abierto: true, state: estadoBase(productos) },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  it('«cafe» encuentra «Café» (plegado de acentos)', async () => {
    const w = await montarBusqueda([{ id: 'p1', nombre: 'Café', archivado: false }]);
    await w.find('input').setValue('cafe');
    await esperar(300);
    await flushPromises();
    expect(w.text()).toContain('Café');
    expect(w.text()).toContain('1 resultado');
    w.unmount();
  });

  it('multipalabra usa AND: «arroz integral» no trae «Arroz blanco»', async () => {
    const w = await montarBusqueda([
      { id: 'p1', nombre: 'Arroz blanco', archivado: false },
      { id: 'p2', nombre: 'Arroz integral', archivado: false },
    ]);
    await w.find('input').setValue('arroz integral');
    await esperar(300);
    await flushPromises();
    expect(w.text()).toContain('Arroz integral');
    expect(w.text()).not.toContain('Arroz blanco');
    expect(w.text()).toContain('1 resultado');
    w.unmount();
  });

  it('↑/↓ mueven la selección con aria-selected real y Enter abre', async () => {
    const w = await montarBusqueda([
      { id: 'p1', nombre: 'Café', archivado: false },
      { id: 'p2', nombre: 'Cafetera', archivado: false },
    ]);
    const input = w.find('input');
    await input.setValue('cafe');
    await esperar(300);
    await flushPromises();
    const opciones = () => w.findAll('[role="option"]');
    expect(opciones().length).toBe(2);
    expect(opciones()[0].attributes('aria-selected')).toBe('false');
    await input.trigger('keydown', { key: 'ArrowDown' });
    expect(opciones()[0].attributes('aria-selected')).toBe('true');
    expect(opciones()[1].attributes('aria-selected')).toBe('false');
    await input.trigger('keydown', { key: 'ArrowDown' });
    expect(opciones()[1].attributes('aria-selected')).toBe('true');
    await input.trigger('keydown', { key: 'ArrowUp' });
    expect(opciones()[0].attributes('aria-selected')).toBe('true');
    await input.trigger('keydown', { key: 'Enter' });
    expect(w.emitted('ir')).toEqual([['inventario', 'p1']]);
    w.unmount();
  });

  it('la búsqueda usa debounce y prefix desde 3 (fuente)', () => {
    const src = leer('src/components/GlobalSearch.vue');
    expect(src).toContain('refDebounced(q, 200)');
    expect(src).toContain('combineWith');
    expect(src).toContain("'AND'");
    expect(src).toContain('prefix: (term: string) => term.length >= 3');
    expect(src).toContain('processTerm');
  });
});

// ================= R3 E1: ClientesView por teclado =================
describe('R3 E1/E13: ClientesView por teclado y prop id', () => {
  async function montarClientes(rutaInicial = '/clientes', props = {}) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/clientes', name: 'clientes', component: ClientesView },
        { path: '/clientes/:id', name: 'clientes-detalle', component: ClientesView },
        { path: '/fiados', name: 'fiados', component: { template: '<div>fiados</div>' } },
      ],
    });
    await router.push(rutaInicial);
    await router.isReady();
    const w = mount(ClientesView, {
      props,
      global: { components: { Icon: AppIcon }, plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();
    return { w, router };
  }

  it('la fila del deudor es botón por teclado (role, tabindex, aria-label, Enter navega)', async () => {
    await db.fiados.bulkPut([
      {
        id: 'f1',
        cliente: 'María',
        total: 100,
        abonado: 0,
        saldoPendiente: 100,
        fechaVenta: '2026-12-01T10:00:00.000Z',
        estado: 'pendiente',
        abonos: [],
      },
    ]);
    await db.clientes.put({ id: 'c1', nombre: 'María', telefono: '555', notas: '' });
    await useFiadosStore().cargarFiados();
    await useClientesStore().asegurarClientes();
    await useClientesStore().actualizarSaldos();
    const { w, router } = await montarClientes();
    await vi.waitFor(() => {
      expect(w.text()).toContain('María');
    });
    const fila = w.find('[role="button"][aria-label="Ver ficha de María"]');
    expect(fila.exists()).toBe(true);
    expect(fila.attributes('tabindex')).toBe('0');
    await fila.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('clientes-detalle');
    expect(router.currentRoute.value.params.id).toBe('c1');
    w.unmount();
  });

  it('la prop id abre la ficha sin depender de la ruta', async () => {
    await db.clientes.put({ id: 'c1', nombre: 'María', telefono: '555', notas: 'Vecina', limiteCredito: 500 });
    const { w } = await montarClientes('/clientes', { id: 'c1' });
    await vi.waitFor(() => {
      expect(w.text()).toContain('Volver a clientes');
    });
    expect(w.text()).toContain('Límite de crédito (opcional)');
    w.unmount();
  });
});

// ================= R3 E2: DashboardView por teclado =================
describe('R3 E2: DashboardView por teclado', () => {
  it('la tarjeta «La tienda ahora mismo» es botón por teclado y navega con Enter', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'dashboard', component: DashboardView },
        { path: '/tienda-ahora', name: 'tienda-ahora', component: { template: '<div>ahora</div>' } },
        { path: '/ventas', name: 'ventas', component: { template: '<div>ventas</div>' } },
        { path: '/compras', name: 'compras', component: { template: '<div>compras</div>' } },
        { path: '/inventario', name: 'inventario', component: { template: '<div>inv</div>' } },
        { path: '/caja', name: 'caja', component: { template: '<div>caja</div>' } },
        { path: '/fiados', name: 'fiados', component: { template: '<div>fiados</div>' } },
      ],
    });
    await router.push('/');
    await router.isReady();
    const w = mount(DashboardView, {
      global: { components: { Icon: AppIcon }, plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();
    await esperar(100);
    await flushPromises();
    const tarjeta = w.find('[aria-label="La tienda ahora mismo: ventas del día por empleado, en vivo"]');
    expect(tarjeta.exists()).toBe(true);
    expect(tarjeta.attributes('role')).toBe('button');
    expect(tarjeta.attributes('tabindex')).toBe('0');
    await tarjeta.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('tienda-ahora');
    w.unmount();
  });
});

// ================= R8: CajaView (arqueo directo + asistente) =================
describe('R8: CajaView — arqueo directo y asistente «Cerrar el día»', () => {
  function montarCaja() {
    return mount(CajaView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
  }

  it('un solo asistente «Cerrar el día» con 4 pasos y «Historial de movimientos»', async () => {
    // Con empleados activos: el flujo completo (pedir → revisar →
    // arquear → cerrar). Sin empleados (W5) los dos primeros pasos se
    // saltan: ver el test siguiente.
    await db.empleados.put({ id: 'e1', nombre: 'Ana', activo: true });
    const w = montarCaja();
    await flushPromises();
    await esperar(100);
    await flushPromises();
    const txt = w.text();
    expect(txt).toContain('Cerrar el día');
    expect(txt).toContain('1 · Pedir cambios pendientes');
    expect(txt).toContain('2 · Revisar lo de hoy');
    expect(txt).toContain('3 · Arquear la caja');
    expect(txt).toContain('4 · Cerrar el período');
    expect(txt).toContain('Cerrar período y empezar nuevo');
    expect(txt).toContain('Historial de movimientos');
    expect(txt).not.toContain('Cerrar día');
    w.unmount();
  });

  it('sin empleados activos el asistente salta pedir/revisar: solo arquear y cerrar (W5, 2026-12-09)', async () => {
    const w = montarCaja();
    await flushPromises();
    await esperar(100);
    await flushPromises();
    const txt = w.text();
    expect(txt).toContain('Cerrar el día');
    expect(txt).not.toContain('Pedir cambios pendientes');
    expect(txt).toContain('1 · Arquear la caja');
    expect(txt).toContain('2 · Cerrar el período');
    expect(txt).toContain('Cerrar período y empezar nuevo');
    w.unmount();
  });

  it('«Registrar arqueo» abre el formulario directo (sin desplegable intermedio)', async () => {
    const w = montarCaja();
    await flushPromises();
    await esperar(100);
    await flushPromises();
    const ancla = w.find('#ref-arqueo');
    expect(ancla.exists()).toBe(true);
    // v-show oculta con display:none (isVisible no es fiable en happy-dom).
    expect(ancla.attributes('style')).toContain('display: none');
    const btn = w.findAll('button').find((b) => b.text().includes('Registrar arqueo'));
    expect(btn.exists()).toBe(true);
    await btn.trigger('click');
    await flushPromises();
    expect(ancla.attributes('style') || '').not.toContain('display: none');
    w.unmount();
  });
});

// ================= R8: Compras E19 + Resúmenes =================
describe('R8: E19 en Compras y cuadre sin botón', () => {
  it('búsqueda sin resultados ofrece crear el producto en Inventario y navega con el nombre', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/compras', name: 'compras', component: ComprasView },
        { path: '/inventario', name: 'inventario', component: { template: '<div>inv</div>' } },
      ],
    });
    await router.push('/compras');
    await router.isReady();
    await db.productos.put({ id: 'p1', nombre: 'Arroz', archivado: false, stockMinimo: 1 });
    await useProductosStore().cargarProductos();
    const w = mount(ComprasView, {
      global: { components: { Icon: AppIcon }, plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('Zanahoria inexistente');
    await flushPromises();
    const btn = w.findAll('button').find((b) => b.text().includes('Crear producto en Inventario'));
    expect(btn.exists()).toBe(true);
    await btn.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('inventario');
    expect(router.currentRoute.value.query).toEqual({ crear: '1', nombre: 'Zanahoria inexistente' });
    w.unmount();
  });

  it('ResumenesView no tiene botón «Actualizar cuadre» (fuente) y SyncWifi esconde pegar/ver tras «¿problemas?» (fuente)', () => {
    expect(leer('src/views/ResumenesView.vue')).not.toContain('Actualizar cuadre');
    expect(leer('src/composables/useCuadre.ts')).not.toContain('el botón sigue como regeneración manual');
    const sync = leer('src/components/SyncWifi.vue');
    expect(sync).toContain('¿Problemas para conectar?');
    expect(sync).toContain('problemasAbierto');
  });
});
