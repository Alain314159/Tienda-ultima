/**
 * Regresión revisión oleada 2, ronda 2 (segundo revisor NO APRUEBA):
 * P1 corregir retiro no mezcla sacos · P2 aviso Actualizado en el
 * primer upgrade · P2 menor sesión sin red/latido · P3 inventario
 * todo agotado y recién creado · P3 saco inversión con pérdida.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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
    DialogContent: { name: 'DialogContent', template: '<div role="dialog"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

// La sesión guardada nunca termina de comprobarse en el panel: así se
// prueba la salida por timeout sin tocar la red.
vi.mock('../src/sync/nube', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    sesionNube: vi.fn(() => new Promise(() => {})),
    alVolverDeGoogle: vi.fn(() => () => {}),
    entrarConGoogle: vi.fn(async () => {}),
    googleListo: vi.fn(async () => true),
  };
});

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useUIStore } from '../src/stores/useUIStore';
import {
  CLAVE_ESTADO_OTA,
  decisionAvisoActualizado,
  estadoOta,
  marcarAvisoActualizadoVisto,
  registrarVersionAlArrancar,
  restablecerEstadoOta,
} from '../src/sync/ota';
import AppIcon from '../src/components/AppIcon.vue';
import CuentaNube from '../src/components/CuentaNube.vue';
import InventarioView from '../src/views/InventarioView.vue';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  restablecerEstadoOta();
  await db.delete();
  await db.open();
  useConfigStore().cfg.periodoInicio = PERIODO_INI;
  await db.config.put({ key: 'cfg', value: { periodoInicio: PERIODO_INI, capitalInicial: 0 } });
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.removeItem('tp-nube-sesion');
});

/** Inversión 1000 + venta con ganancia 300. Caja = 1500. */
async function sembrarInv1000Gan300() {
  await db.capital.put({ id: 'k1', fecha: '2026-10-01T10:00:00.000Z', monto: 1000, nota: '', socioId: null });
  await db.ventas.put({
    id: 'v1',
    fecha: '2026-10-02T10:00:00.000Z',
    total: 500,
    ganancia: 300,
    anulada: false,
    items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 500, costo: 200, ganancia: 300 }],
  });
  const capital = useCapitalStore();
  await Promise.all([capital.cargarTodo(), useVentasStore().cargarVentas(), useCierresStore().asegurarCierres()]);
  return capital;
}

describe('P1 corregir retiro dentro de su saco', () => {
  it('retirar inversión 400 y guardar 400 sin cambiar: no-op sin rastro, inv 600 / gan 300', async () => {
    const capital = await sembrarInv1000Gan300();
    const salida = await capital.registrarSalidaDueno({ monto: 400, concepto: 'recupero', saco: 'inversion' });
    expect(capital.inversionDisponible).toBe(600);
    expect(capital.gananciaSinRetirar).toBe(300);

    const r = await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: salida.ids,
      montoNuevo: 400,
      motivo: 'Error al teclear',
    });
    expect(r.cambiado).toBe(false);
    const filas = await db.retiros.toArray();
    expect(filas).toHaveLength(1);
    expect(filas[0].tipoRetiro).toBe('capital');
    expect(filas[0].monto).toBe(400);
    expect(filas[0].correcciones ?? []).toHaveLength(0);
    expect(capital.inversionDisponible).toBe(600);
    expect(capital.gananciaSinRetirar).toBe(300);
  });

  it('corregir inversión 400 -> 500: solo inversión, inv 500 / gan 300', async () => {
    const capital = await sembrarInv1000Gan300();
    const salida = await capital.registrarSalidaDueno({ monto: 400, concepto: 'recupero', saco: 'inversion' });
    const r = await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: salida.ids,
      montoNuevo: 500,
      motivo: 'Error al teclear',
    });
    expect(r.cambiado).toBe(true);
    expect(capital.inversionDisponible).toBe(500);
    expect(capital.gananciaSinRetirar).toBe(300);
    const filas = await db.retiros.toArray();
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ tipoRetiro: 'capital', monto: 500 });
  });

  it('retirar ganancia 200 y corregir a 500: rechaza en llano y no crea capital', async () => {
    const capital = await sembrarInv1000Gan300();
    const salida = await capital.registrarSalidaDueno({ monto: 200, concepto: 'para la casa', saco: 'ganancia' });
    await expect(
      capital.corregirMovimientoDueno({ tipo: 'sacar', ids: salida.ids, montoNuevo: 500, motivo: 'x' })
    ).rejects.toThrow(/El monto supera la ganancia disponible.*máximo de \$300\.00/);
    const filas = await db.retiros.toArray();
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ tipoRetiro: 'ganancia', monto: 200 });
    expect(filas.some((f) => f.tipoRetiro === 'capital')).toBe(false);
    expect(capital.inversionDisponible).toBe(1000);
    expect(capital.gananciaSinRetirar).toBe(100);
  });

  it('corregir inversión por encima del efectivo rechaza aunque el saco alcance', async () => {
    const capital = await sembrarInv1000Gan300();
    await db.compras.put({ id: 'c1', fecha: '2026-10-03T10:00:00.000Z', total: 1200, anulada: false, items: [] });
    // Caja = 300; retiro de inversión 300 y corregir a 400 no cabe en efectivo.
    const salida = await capital.registrarSalidaDueno({ monto: 300, concepto: 'lo que hay', saco: 'inversion' });
    await expect(
      capital.corregirMovimientoDueno({ tipo: 'sacar', ids: salida.ids, montoNuevo: 400, motivo: 'x' })
    ).rejects.toThrow(/El monto supera la inversión.*máximo de \$300\.00/);
    expect((await db.retiros.toArray())[0].monto).toBe(300);
  });
});

describe('P3 saco inversión con pérdida', () => {
  it('inversión 1000 y gasto 200: queda 800, el error dice la pérdida y el tope es 800', async () => {
    await db.capital.put({ id: 'k1', fecha: '2026-10-01T10:00:00.000Z', monto: 1000, nota: '', socioId: null });
    await db.gastos.put({
      id: 'g1',
      fecha: '2026-10-02T10:00:00.000Z',
      categoria: 'Otros',
      concepto: 'Luz',
      monto: 200,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    await db.movCaja.put({
      id: 'mc-g1',
      fecha: '2026-10-02T10:00:00.000Z',
      tipo: 'egreso',
      monto: 200,
      concepto: 'Gasto: Luz',
    });
    const capital = useCapitalStore();
    await Promise.all([capital.cargarTodo(), useCierresStore().asegurarCierres(), useGastosStore().cargarGastos()]);

    expect(capital.inversionPuesta).toBe(1000);
    expect(capital.perdidaInversion).toBe(200);
    expect(capital.inversionDisponible).toBe(800);
    expect(capital.gananciaSinRetirar).toBe(0);

    await expect(capital.registrarSalidaDueno({ monto: 801, concepto: 'x', saco: 'inversion' })).rejects.toThrow(
      /El retiro máximo de la inversión es \$800\.00.*\$200\.00 de pérdida registrada/
    );
    expect(await db.retiros.count()).toBe(0);

    await capital.registrarSalidaDueno({ monto: 800, concepto: 'lo que queda', saco: 'inversion' });
    expect(capital.inversionDisponible).toBe(0);
  });
});

describe('P2 aviso Actualizado en el primer upgrade', () => {
  it('estado previo 7.3.0 sin campos nuevos + arrancar 7.4.0 avisa una vez; entendido no repite', async () => {
    localStorage.setItem(CLAVE_ESTADO_OTA, JSON.stringify({ ultimoBueno: '7.3.0' }));
    expect(await registrarVersionAlArrancar('7.4.0')).toBe('7.4.0');
    expect(estadoOta.value.avisoActualizadoPendiente).toBe('7.4.0');
    expect(estadoOta.value.versionVista).toBe('7.3.0');

    await marcarAvisoActualizadoVisto();
    expect(estadoOta.value.avisoActualizadoPendiente).toBeNull();
    expect(await registrarVersionAlArrancar('7.4.0')).toBeNull();
    expect(estadoOta.value.avisoActualizadoPendiente).toBeNull();
  });

  it('instalación nueva sin estado previo no avisa', async () => {
    expect(await registrarVersionAlArrancar('7.4.0')).toBeNull();
    expect(estadoOta.value.versionVista).toBe('7.4.0');
    expect(estadoOta.value.avisoActualizadoPendiente).toBeNull();
  });

  it('decisión pura: ultimoBueno previo manda como vista; sin previo es instalación nueva', () => {
    expect(decisionAvisoActualizado(null, null, '7.4.0', '7.3.0')).toEqual({
      versionVista: '7.3.0',
      avisoActualizadoPendiente: '7.4.0',
    });
    expect(decisionAvisoActualizado(null, null, '7.4.0', null)).toEqual({
      versionVista: '7.4.0',
      avisoActualizadoPendiente: null,
    });
    expect(decisionAvisoActualizado(null, null, '7.4.0', '7.4.0')).toEqual({
      versionVista: '7.4.0',
      avisoActualizadoPendiente: null,
    });
  });
});

describe('P2 menor sesión sin red/latido', () => {
  it('vueltaFondo con latido fallido resuelve a sesión pendiente, no comprobando infinito', async () => {
    localStorage.setItem('tp-nube-sesion', '{"access_token":"x"}');
    setActivePinia(createPinia());
    const nube = useNubeStore();
    expect(nube.estado).toBe('comprobando-sesion');
    const r = await nube.vueltaFondo({ forzar: true, verificarConectividad: async () => false });
    expect(r).toBe('sin-nada');
    expect(nube.sesionPendiente).toBe(true);
    expect(nube.estado).toBe('sesion-pendiente');
  });

  it('vueltaFondo sin red (offline) también resuelve a sesión pendiente', async () => {
    localStorage.setItem('tp-nube-sesion', '{"access_token":"x"}');
    setActivePinia(createPinia());
    const nube = useNubeStore();
    const descriptor = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    try {
      expect(await nube.vueltaFondo({ forzar: true })).toBe('sin-nada');
    } finally {
      if (descriptor) Object.defineProperty(window.navigator, 'onLine', descriptor);
      else Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    }
    expect(nube.estado).toBe('sesion-pendiente');
  });

  it('panel CuentaNube: si la comprobación tarda, Entrar aparece como salida', async () => {
    localStorage.setItem('tp-nube-sesion', '{"access_token":"x"}');
    setActivePinia(createPinia());
    const nube = useNubeStore();
    expect(nube.estado).toBe('comprobando-sesion');
    const w = mount(CuentaNube, {
      props: { abierto: true, esperaComprobacionMs: 300 },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();
    expect(w.text()).toContain('Comprobando sesión');

    await vi.waitFor(() => expect(w.text()).toContain('está tardando'), { timeout: 5000, interval: 50 });
    await flushPromises();
    expect(w.text()).toContain('está tardando');
    expect(w.findAll('button').some((b) => b.text().includes('Entrar con Google'))).toBe(true);
    w.unmount();
  });
});

describe('P3 inventario todo agotado y recién creado', () => {
  function montarInventario() {
    return mount(InventarioView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
  }

  it('todo agotado con Con existencia dice la verdad y ofrece ver los agotados', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Frijol agotado', precio: 80, archivado: false },
      { id: 'p2', nombre: 'Arroz agotado', precio: 100, archivado: false },
    ]);
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = montarInventario();
    await flushPromises();
    expect(useUIStore().filtroStock).toBe('con-existencia');
    expect(w.text()).not.toContain('Aún no hay productos');
    expect(w.text()).toContain('No hay productos con existencia');
    expect(w.text()).toContain('2 productos agotados');

    const ver = w.findAll('button').filter((b) => b.text().trim() === 'Ver los agotados')[0];
    expect(ver).toBeTruthy();
    await ver.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Frijol agotado');
    expect(w.text()).toContain('Arroz agotado');
    w.unmount();
  });

  it('producto recién creado sin stock queda visible al seguir en Inventario', async () => {
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = montarInventario();
    await flushPromises();
    const crear = w.findAll('button').filter((b) => b.text().includes('Crear producto'))[0];
    await crear.trigger('click');
    await flushPromises();
    await w.find('#prod-nombre').setValue('Café nuevo');
    await w.find('#prod-precio').setValue('150');
    const guardar = w.findAll('button').filter((b) => b.text().trim() === 'Guardar')[0];
    await guardar.trigger('click');
    await vi.waitFor(() => expect(w.text()).toContain('Producto guardado'));
    const seguir = w.findAll('button').filter((b) => b.text().trim() === 'Seguir en Inventario')[0];
    await seguir.trigger('click');
    await flushPromises();
    expect(useUIStore().filtroStock).toBe('todos');
    expect(w.text()).toContain('Café nuevo');
    expect(w.text()).not.toContain('Aún no hay productos');
    w.unmount();
  });
});
