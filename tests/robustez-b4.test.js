/**
 * Lote r4 (B4 — Robustez resto): H-E5, H-P1, H-P2, H-P3/H-P4 (vía E2E),
 * H-P5 (grep: ya no quedan `.catch(() => {})` en useCobro/MermaAjuste),
 * H-M1..H-M5 + el guard de backupAuto de la nota de B3.
 *
 * H-P3/H-P4 (avisos de SW y de BD bloqueada) y H-M2 (toast del carrito)
 * se verifican en el navegador (tests/e2e/lote-r4.spec.ts): son banners
 * y toasts del shell, no lógica pura.
 */
import { describe, it, expect, beforeEach, beforeAll, afterEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db, TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { fechaValida, hoyLocal, fechaLocalHaceDias } from '../src/utils/fecha';
import { calcFIFO } from '../src/services/fifo';
import { useHistorial } from '../src/composables/useHistorial';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useStorageInfo } from '../src/composables/useStorageInfo';
import { useCobro } from '../src/composables/useCobro';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { datosDeStores } from '../src/stores/exportar';
import {
  sincronizarNube,
  conTimeout,
  esErrorTransitorio,
  restaurarSesionNube,
  TIMEOUT_NUBE_MS,
} from '../src/sync/nube';
import { toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.fiados.clear(),
    db.clientes.clear(),
    db.gastos.clear(),
    db.movCaja.clear(),
    db.config.clear(),
    db.cambios.clear(),
    db.syncMeta.clear(),
  ]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ============================================================
// H-M4 — fechaValida
// ============================================================
describe('H-M4: fechaValida', () => {
  it('acepta fechas reales (día local, ISO completo, Date, número)', () => {
    expect(fechaValida('2026-12-07')).toBe(true);
    expect(fechaValida('2026-02-28')).toBe(true);
    expect(fechaValida('2024-02-29')).toBe(true); // bisiesto
    expect(fechaValida('2026-12-07T12:00:00.000Z')).toBe(true);
    expect(fechaValida(new Date('2026-12-07T12:00:00.000Z'))).toBe(true);
    expect(fechaValida(Date.now())).toBe(true);
  });

  it('rechaza días imposibles, textos y valores vacíos', () => {
    expect(fechaValida('2026-02-30')).toBe(false);
    expect(fechaValida('2025-02-29')).toBe(false); // 2025 no es bisiesto
    expect(fechaValida('2026-13-01')).toBe(false);
    expect(fechaValida('no-fecha')).toBe(false);
    expect(fechaValida('')).toBe(false);
    expect(fechaValida('   ')).toBe(false);
    expect(fechaValida(null)).toBe(false);
    expect(fechaValida(undefined)).toBe(false);
    expect(fechaValida(new Date(NaN))).toBe(false);
    expect(fechaValida(NaN)).toBe(false);
    expect(fechaValida(Infinity)).toBe(false);
  });
});

// ============================================================
// H-M1 — calcFIFO rechaza cantidad <= 0 o no finita
// ============================================================
describe('H-M1: calcFIFO rechaza cantidad inválida', () => {
  const lote = () => ({
    id: 'l1',
    productoId: 'p1',
    compraId: 'c1',
    fecha: '2026-01-01',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 100,
  });

  it('cantidad 0, negativa, NaN o Infinito devuelven error (no éxito silencioso)', () => {
    for (const cant of [0, -1, -0.5, NaN, Infinity, -Infinity]) {
      const r = calcFIFO('p1', cant, [lote()]);
      expect(r.error).toBe('Cantidad inválida: debe ser mayor que 0');
      expect(r.lotesUsados).toEqual([]);
      expect(r.costoTotal).toBe(0);
      expect(r.costoUnitario).toBe(0);
    }
  });

  it('cantidad válida sigue calculando igual que antes', () => {
    const r = calcFIFO('p1', 2, [lote()]);
    expect(r.error).toBeNull();
    expect(r.costoTotal).toBe(200);
    expect(r.lotesUsados).toEqual([{ loteId: 'l1', cantidad: 2, costo: 100 }]);
  });
});

// ============================================================
// H-M4 — historiales: fechas inválidas van a su propio grupo visible
// ============================================================
describe('H-M4: useHistorial agrupa las fechas inválidas aparte', () => {
  it('un registro con fecha inválida no cae en «Anteriores al primer cierre»', () => {
    useConfigStore().cfg.periodoInicio = '2026-10-01T00:00:00.000Z';
    const items = [
      { id: 'v1', fecha: '2026-10-14T12:00:00.000Z' },
      { id: 'v2', fecha: '2026-02-30' }, // día imposible
      { id: 'v3', fecha: 'no-fecha' },
      { id: 'v4', fecha: '2026-09-20T12:00:00.000Z' }, // viejo válido
    ];
    const hist = useHistorial(() => items);
    const g = hist.agruparActual();
    expect(g.actual.map((x) => x.id)).toEqual(['v1']);
    const invalidos = g.cerrados.find((c) => c.cierre.id === '__fecha-invalida__');
    expect(invalidos).toBeDefined();
    expect(invalidos.items.map((x) => x.id).sort()).toEqual(['v2', 'v3']);
    expect(invalidos.cierre.periodo).toContain('Fechas inválidas');
    const antiguos = g.cerrados.find((c) => c.cierre.id === '__antiguos__');
    expect(antiguos.items.map((x) => x.id)).toEqual(['v4']);
  });

  it('sin fechas inválidas no aparece el grupo', () => {
    useConfigStore().cfg.periodoInicio = '2026-10-01T00:00:00.000Z';
    const hist = useHistorial(() => [{ id: 'v1', fecha: '2026-10-14T12:00:00.000Z' }]);
    const g = hist.agruparActual();
    expect(g.cerrados.find((c) => c.cierre.id === '__fecha-invalida__')).toBeUndefined();
  });
});

// ============================================================
// H-M3 — el throttle del aviso de poco espacio usa hoyLocal()
// ============================================================
describe('H-M3: avisarSiPocoEspacio usa la fecha local', () => {
  // Como tests/fechas.test.js: la TZ del dueño se fija por describe.
  const TZ_ORIGINAL = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/Havana';
  });
  afterAll(() => {
    process.env.TZ = TZ_ORIGINAL;
  });
  function mockStorage({ usage, quota }) {
    Object.defineProperty(navigator, 'storage', {
      value: {
        persisted: vi.fn(async () => true),
        estimate: vi.fn(async () => ({ usage, quota })),
      },
      configurable: true,
    });
  }

  it('por la noche habanera guarda la fecha LOCAL, no la UTC', async () => {
    vi.useFakeTimers();
    // 14/10 22:30 en La Habana = 15/10 02:30Z: la fecha UTC ya es «mañana».
    vi.setSystemTime(new Date('2026-10-15T02:30:00.000Z'));
    expect(hoyLocal()).toBe('2026-10-14');
    mockStorage({ usage: 85, quota: 100 });
    const { avisarSiPocoEspacio } = useStorageInfo();
    expect(await avisarSiPocoEspacio()).toBe(true);
    expect(localStorage.getItem('avisoEspacioFecha')).toBe('2026-10-14');
    // Y con la fecha local ya guardada, no vuelve a avisar hoy.
    vi.mocked(toastMsg).mockClear();
    expect(await avisarSiPocoEspacio()).toBe(true);
    expect(toastMsg).not.toHaveBeenCalled();
  });
});

// ============================================================
// H-M5 — fiado con vencimiento pasado se rechaza en confirmarPago
// ============================================================
describe('H-M5: confirmarPago rechaza vencimiento ya pasado', () => {
  it('fecha de vencimiento de ayer: toast y no se procesa la venta', async () => {
    const { cobroModal, confirmarPago } = useCobro();
    const cliente = await useClientesStore().obtenerOCrear('Juan Pérez');
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteId = cliente.id;
    cobroModal.clienteNombre = cliente.nombre;
    cobroModal.fechaVencimiento = fechaLocalHaceDias(1); // ayer (local)
    confirmarPago();
    await flushPromises();
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('ya pasó'), TOAST.BAD);
    expect(await db.ventas.count()).toBe(0);
  });

  it('fecha de vencimiento de mañana: pasa el check (no avisa de vencido)', async () => {
    const { cobroModal, confirmarPago } = useCobro();
    const cliente = await useClientesStore().obtenerOCrear('Juan Pérez');
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteId = cliente.id;
    cobroModal.clienteNombre = cliente.nombre;
    cobroModal.fechaVencimiento = fechaLocalHaceDias(-1); // mañana (local)
    confirmarPago();
    await flushPromises();
    expect(toastMsg).not.toHaveBeenCalledWith(expect.stringContaining('ya pasó'), expect.anything());
  });
});

// ============================================================
// H-P2 — importar: snapshot todo-o-nada
// ============================================================
describe('H-P2: importarData aborta si el snapshot falla', () => {
  async function sembrar() {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 100, archivado: false });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [{ productoId: 'p1', nombre: 'Aceite', cantidad: 1, precio: 10, costo: 5, ganancia: 5 }],
      total: 10,
      ganancia: 5,
      anulada: false,
    });
    await useProductosStore().cargarProductos();
    await useVentasStore().cargarVentas();
  }

  it('si una tabla no se puede fotografiar, no se toca nada', async () => {
    await sembrar();
    const respaldo = await datosDeStores();
    // Ensuciar para probar que el aborto no borra ni restaura nada.
    await db.productos.put({ id: 'p-basura', nombre: 'Basura', precio: 1 });
    const espia = vi.spyOn(db.table('ventas'), 'toArray').mockRejectedValue(new Error('IDB rota'));
    await expect(useBackupStore().importarData(respaldo)).rejects.toThrow(/No se pudo preparar la importación/);
    espia.mockRestore();
    // Nada cambió: la basura sigue y los datos originales también.
    expect(await db.productos.get('p-basura')).toBeDefined();
    expect(await db.productos.get('p1')).toBeDefined();
    expect(await db.ventas.get('v1')).toBeDefined();
    expect(await db.productos.count()).toBe(2);
  });
});

// ============================================================
// H-E5 — timeout de 30 s en la sync de nube
// ============================================================
describe('H-E5: timeout en la sync de nube', () => {
  it('conTimeout rechaza con TimeoutError y esErrorTransitorio lo reconoce', async () => {
    const colgada = new Promise(() => {});
    await expect(conTimeout(colgada, 20, 'prueba')).rejects.toMatchObject({ name: 'TimeoutError' });
    await expect(conTimeout(colgada, 20, 'prueba')).rejects.toThrow(/timeout/i);
    expect(esErrorTransitorio(Object.assign(new Error('x: timeout a los 20 ms'), { name: 'TimeoutError' }))).toBe(true);
    expect(esErrorTransitorio(Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' }))).toBe(
      true
    );
    // Una promesa rápida no sufre el tope.
    await expect(conTimeout(Promise.resolve(7), 20, 'prueba')).resolves.toBe(7);
  });

  it('una vuelta colgada agota los reintentos y libera enCurso (la siguiente vuelta corre)', async () => {
    const DB = new TiendaProDB('B4NubeTimeout');
    const ctx = { db: DB, seg: instalarSeguimiento(DB, { dispositivo: 'dev_b4' }) };
    try {
      const colgado = { empujar: () => new Promise(() => {}), tirar: () => new Promise(() => {}) };
      // DB vacía: el push se salta y el tirar cuelga → timeout 50 ms × 3
      // intentos (backoff 1 s + 2 s reales) y rechazo, no cuelgue infinito.
      await expect(sincronizarNube(ctx, colgado, { timeoutMs: 50 })).rejects.toThrow(/timeout/i);
      // enCurso liberado: la siguiente vuelta con un cliente sano corre.
      const sano = { empujar: async () => 0, tirar: async () => [] };
      const r = await sincronizarNube(ctx, sano, { timeoutMs: 50 });
      expect(r.enviado).toBe(0);
      expect(r.aplicados).toBe(0);
    } finally {
      await DB.delete();
    }
  }, 15000);

  it('restaurarSesionNube con getSession colgado devuelve transitorio (no cuelga)', async () => {
    const falso = { auth: { getSession: () => new Promise(() => {}) } };
    const r = await restaurarSesionNube(falso, { intentos: 1, timeoutMs: 20 });
    expect(r).toEqual({ error: 'transitorio' });
  });

  it('el tope por defecto es 30 s', () => {
    expect(TIMEOUT_NUBE_MS).toBe(30_000);
  });
});

// ============================================================
// H-P1 — gasto con fecha futura se rechaza (camino real por el DOM)
// ============================================================
describe('H-P1: GastoForm rechaza fecha futura', () => {
  async function montarCaja() {
    useConfigStore().cfg.periodoInicio = '2026-01-01T00:00:00.000Z';
    // Auditoría 26: un gasto que sale de caja no puede dejarla negativa
    // (mismo criterio que compra/retiro). El gasto del test es de 100 y
    // sale de caja por defecto: sin saldo se rechaza aunque la fecha sea
    // hoy, así que la caja se siembra con 1000.
    useConfigStore().cfg.capitalInicial = 1000;
    const wrapper = mount(CajaView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper
      .findAll('button')
      .filter((b) => b.text().includes('Registrar gasto'))[0]
      .trigger('click');
    await flushPromises();
    return wrapper;
  }

  async function llenarGuardar(w, fecha) {
    const f = w.find('#ref-gasto');
    await f.find('input[type="date"]').setValue(fecha);
    await f.findAll('select')[0].setValue('Luz');
    await f.find('input[placeholder^="Concepto"]').setValue('Luz de mañana');
    await f.find('input[placeholder="Monto"]').setValue('100');
    await f.find('button.btn.warn').trigger('click');
    const fin = Date.now() + 3000;
    while ((await db.gastos.count()) === 0 && Date.now() < fin) {
      await new Promise((r) => setTimeout(r, 25));
      await flushPromises();
    }
    await new Promise((r) => setTimeout(r, 200));
    await flushPromises();
  }

  it('fecha de mañana: toast «no puede ser futura» y no se guarda nada', async () => {
    const w = montarCaja();
    await llenarGuardar(await w, fechaLocalHaceDias(-1));
    expect(toastMsg).toHaveBeenCalledWith('La fecha no puede ser futura', TOAST.BAD);
    expect(await db.gastos.count()).toBe(0);
    expect(await db.movCaja.count()).toBe(0);
    (await w).unmount();
  });

  it('fecha de hoy: se guarda como antes', async () => {
    const w = montarCaja();
    await llenarGuardar(await w, hoyLocal());
    expect(await db.gastos.count()).toBe(1);
    expect(toastMsg).not.toHaveBeenCalledWith('La fecha no puede ser futura', expect.anything());
    (await w).unmount();
  });
});
