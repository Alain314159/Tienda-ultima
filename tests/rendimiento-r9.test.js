/**
 * Tests del lote r9 (B9 — Rendimiento errores + problemas).
 * - REN-P3: stockMap / lotesPorProducto / valorMap equivalen a las
 *   funciones viejas por producto (mismo resultado, sin N+1).
 * - REN-P5: ordenarPorFecha (pre-parseo) ordena igual que el comparador
 *   viejo con fechas ISO y manda las inválidas al final (desc).
 * - REN-P6: usePaginacion (20/pág + "Mostrar más").
 * - REN-P2: restaurarSesionNube no importa el cliente sin sesión
 *   guardada; iniciarSyncFondo retrasa la primera vuelta ~30 s.
 * REN-E1/REN-E2/REN-P1 se verifican a nivel de build con
 * scripts/verificar-rendimiento-r9.mjs (grafo estático + precache), no
 * con Vitest: son propiedades del bundle, no del código fuente.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useLotesStore, loteConStock } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useNubeStore } from '../src/stores/useNubeStore';
import { restaurarSesionNube, CLAVE_SESION_NUBE } from '../src/sync/nube';
import { ordenarPorFecha, fechaMs } from '../src/utils/fecha';
import { usePaginacion, POR_PAGINA } from '../src/composables/usePaginacion';
import { m } from '../src/utils/numero';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

const LOTES = [
  {
    id: 'l1',
    productoId: 'p1',
    fecha: '2026-12-01T10:00:00.000Z',
    cantidadInicial: 10,
    cantidadVendida: 2,
    costo: 100,
  },
  { id: 'l2', productoId: 'p1', fecha: '2026-12-03T10:00:00.000Z', cantidadInicial: 5, cantidadVendida: 5, costo: 120 },
  { id: 'l3', productoId: 'p1', fecha: '2026-12-03T10:00:00.000Z', cantidadInicial: 4, cantidadVendida: 1, costo: 110 },
  { id: 'l4', productoId: 'p2', fecha: '2026-11-20', cantidadInicial: 2.5, cantidadVendida: 0.5, costo: 200 },
  {
    id: 'l5',
    productoId: 'p2',
    fecha: '2026-11-21T10:00:00.000Z',
    cantidadInicial: 1,
    cantidadVendida: 0.5,
    costo: 200,
  },
  { id: 'l6', productoId: 'p3', fecha: '2026-12-02T10:00:00.000Z', cantidadInicial: 7, cantidadVendida: 0, costo: 50 },
];

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.useRealTimers();
  await Promise.all([db.config.clear(), db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.cambios.clear()]);
  localStorage.removeItem(CLAVE_SESION_NUBE);
});

afterEach(() => {
  try {
    useNubeStore().detenerSyncFondo();
  } catch {
    /* sin pinia activa: nada que detener */
  }
  localStorage.removeItem(CLAVE_SESION_NUBE);
});

describe('REN-P3: los mapas equivalen a las funciones por producto', () => {
  it('valorMap == valorLotesProducto y m(stockMap) == stock() por producto', () => {
    const lotesStore = useLotesStore();
    lotesStore.lotes = LOTES;
    for (const pid of ['p1', 'p2', 'p3', 'p-sin-lotes']) {
      expect(lotesStore.valorMap[pid] ?? 0).toBe(lotesStore.valorLotesProducto(pid));
      expect(m(lotesStore.stockMap[pid] ?? 0)).toBe(lotesStore.stock(pid));
    }
  });

  it('lotesPorProducto filtrado por loteConStock == lotesDeProducto (mismo orden FIFO)', () => {
    const lotesStore = useLotesStore();
    lotesStore.lotes = LOTES;
    for (const pid of ['p1', 'p2', 'p3']) {
      const porMapa = (lotesStore.lotesPorProducto[pid] ?? []).filter(loteConStock);
      expect(porMapa.map((l) => l.id)).toEqual(lotesStore.lotesDeProducto(pid).map((l) => l.id));
    }
    // Empate de fecha (l2/l3, mismo día): desempate por id, igual en ambos.
    expect((lotesStore.lotesPorProducto.p1 ?? []).filter(loteConStock).map((l) => l.id)).toEqual(['l1', 'l3']);
  });

  it('badgeStock/txtBadge usan stockMap: mismo badge que con stock()', () => {
    const lotesStore = useLotesStore();
    lotesStore.lotes = LOTES;
    const productosStore = useProductosStore();
    expect(productosStore.badgeStock({ id: 'p1', archivado: false, stockMinimo: 5 })).toBe('ok');
    expect(productosStore.txtBadge({ id: 'p1', archivado: false, stockMinimo: 5 })).toBe('OK');
    expect(productosStore.badgeStock({ id: 'p2', archivado: false, stockMinimo: 5 })).toBe('low');
    expect(productosStore.badgeStock({ id: 'p3', archivado: false, stockMinimo: 5 })).toBe('ok');
    expect(productosStore.badgeStock({ id: 'p-sin-lotes', archivado: false, stockMinimo: 5 })).toBe('out');
    expect(productosStore.txtBadge({ id: 'p-sin-lotes', archivado: false, stockMinimo: 5 })).toBe('AGOTADO');
  });
});

describe('REN-P5: ordenarPorFecha', () => {
  it('ordena desc por fecha (ISO) igual que el comparador viejo', () => {
    const items = [
      { id: 'a', fecha: '2026-12-01T10:00:00.000Z' },
      { id: 'b', fecha: '2026-12-05T10:00:00.000Z' },
      { id: 'c', fecha: '2026-12-03T10:00:00.000Z' },
    ];
    const viejo = items.slice().sort((x, y) => new Date(y.fecha).getTime() - new Date(x.fecha).getTime());
    expect(ordenarPorFecha(items, (x) => x.fecha).map((x) => x.id)).toEqual(viejo.map((x) => x.id));
    expect(ordenarPorFecha(items, (x) => x.fecha).map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(ordenarPorFecha(items, (x) => x.fecha, false).map((x) => x.id)).toEqual(['a', 'c', 'b']);
  });

  it('fecha inválida (fechaMs -> 0) va al final en desc y no rompe el orden (NaN no)', () => {
    const items = [
      { id: 'a', fecha: '2026-12-01T10:00:00.000Z' },
      { id: 'mala', fecha: 'no-es-una-fecha' },
      { id: 'b', fecha: '2026-12-05T10:00:00.000Z' },
    ];
    expect(ordenarPorFecha(items, (x) => x.fecha).map((x) => x.id)).toEqual(['b', 'a', 'mala']);
    expect(fechaMs('no-es-una-fecha')).toBe(0);
  });

  it('no muta el array original y respeta el desempate', () => {
    const items = [
      { id: 'b', fecha: '2026-12-01T10:00:00.000Z' },
      { id: 'a', fecha: '2026-12-01T10:00:00.000Z' },
    ];
    const ordenado = ordenarPorFecha(
      items,
      (x) => x.fecha,
      false,
      (x, y) => (x.id < y.id ? -1 : 1)
    );
    expect(ordenado.map((x) => x.id)).toEqual(['a', 'b']);
    expect(items.map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('ventasOrdenadas del store: una sola ordenación, reutilizable', () => {
    const ventasStore = useVentasStore();
    ventasStore.ventas = [
      { id: 'v1', fecha: '2026-12-01T10:00:00.000Z', total: 100, anulada: false, items: [] },
      { id: 'v2', fecha: '2026-12-05T10:00:00.000Z', total: 200, anulada: false, items: [] },
      { id: 'v3', fecha: '2026-12-03T10:00:00.000Z', total: 300, anulada: false, items: [] },
    ];
    expect(ventasStore.ventasOrdenadas.map((v) => v.id)).toEqual(['v2', 'v3', 'v1']);
    // Sin búsqueda, ventasFiltradas es la misma lista ordenada (sin re-orden).
    expect(ventasStore.ventasFiltradas.map((v) => v.id)).toEqual(['v2', 'v3', 'v1']);
  });
});

describe('REN-P6: usePaginacion (20/pág + "Mostrar más")', () => {
  it('pagina 20 por vez, con restantes y etiqueta única', () => {
    expect(POR_PAGINA).toBe(20);
    const pag = usePaginacion();
    const items = Array.from({ length: 45 }, (_, i) => i);
    expect(pag.itemsMostrados(items)).toHaveLength(20);
    expect(pag.hayMas(items)).toBe(true);
    expect(pag.restantes(items)).toBe(25);
    expect(pag.etiquetaMostrarMas(pag.restantes(items))).toBe('Mostrar más (25 restantes)');
    pag.mostrarMas();
    expect(pag.itemsMostrados(items)).toHaveLength(40);
    expect(pag.restantes(items)).toBe(5);
    pag.mostrarMas();
    expect(pag.itemsMostrados(items)).toHaveLength(45);
    expect(pag.hayMas(items)).toBe(false);
    expect(pag.restantes(items)).toBe(0);
    pag.reset();
    expect(pag.itemsMostrados(items)).toHaveLength(20);
  });

  it('20 o menos no muestran "Mostrar más"; lista vacía no rompe', () => {
    const pag = usePaginacion();
    expect(pag.hayMas(Array.from({ length: 20 }, (_, i) => i))).toBe(false);
    expect(pag.itemsMostrados([])).toEqual([]);
    expect(pag.hayMas([])).toBe(false);
    expect(pag.restantes([])).toBe(0);
  });
});

describe('REN-P2: sin sesión guardada no se importa el cliente; primera vuelta diferida', () => {
  function clienteFalsoNube() {
    return {
      empujar: vi.fn(async () => 1),
      tirar: vi.fn(async () => []),
    };
  }

  it('restaurarSesionNube sin cliente y sin sesión guardada devuelve sin-sesion sin importar nada', async () => {
    expect(localStorage.getItem(CLAVE_SESION_NUBE)).toBeNull();
    const r = await restaurarSesionNube();
    expect(r).toEqual({ error: 'sin-sesion' });
  });

  it('con sesión guardada y cliente inyectado, restaura con ese cliente (no se toca el import)', async () => {
    localStorage.setItem(CLAVE_SESION_NUBE, JSON.stringify({ access_token: 'x', refresh_token: 'y' }));
    const clienteFalso = {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: { user: { email: 'dueño@example.com' } } }, error: null })),
        signOut: vi.fn(async () => ({ error: null })),
      },
    };
    const nube = useNubeStore();
    expect(await nube.restaurarSesion(clienteFalso)).toBe('ok');
    expect(nube.sesionCorreo).toBe('dueño@example.com');
  });

  it('iniciarSyncFondo retrasa la primera vuelta (esperaPrimeraVueltaMs)', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Uno' });
    const cliente = clienteFalsoNube();
    nube.iniciarSyncFondo({
      cliente,
      intervaloMs: 50,
      esperaPrimeraVueltaMs: 400,
      verificarConectividad: async () => true,
    });
    // A los 150 ms la primera vuelta aún no corrió (espera 400 ms).
    await new Promise((r) => setTimeout(r, 150));
    expect(cliente.empujar).not.toHaveBeenCalled();
    // Tras la espera, la vuelta corre y sincroniza (vi.waitFor, nunca
    // afirmar tras un paso intermedio: esperar al estado final).
    await vi.waitFor(() => expect(cliente.empujar).toHaveBeenCalled(), { timeout: 5000 });
    await vi.waitFor(() => expect(nube.ultimaSync).toBeTruthy(), { timeout: 5000 });
    nube.detenerSyncFondo();
  });
});
