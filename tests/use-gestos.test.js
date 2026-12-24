/**
 * Gestos táctiles (src/composables/useGestos.ts) — C-P9, lote r16.
 *
 * Se testea la lógica propia del composable: navegación entre secciones,
 * pull-to-refresh (umbral, bloqueo, guarda concurrente, fallo de
 * recarga) y el swipe horizontal de VueUse disparado con eventos
 * táctiles reales sobre el elemento. El wiring interno de `useSwipe`
 * (listeners, umbral de 30 px) es de la librería y no se re-testea.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { useGestos } from '../src/composables/useGestos';
import { useUIStore } from '../src/stores/useUIStore';

vi.mock('../src/stores/recarga', () => ({
  recargarTodoStores: vi.fn(async () => {}),
  recargarLocalSelectivo: vi.fn(async () => {}),
}));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
const nubeMock = vi.hoisted(() => ({
  syncPausada: false,
  sesionCorreo: 'dueno@example.com',
  sesionGuardadaCorreo: 'dueno@example.com',
  ultimaSync: null,
  ahoraMs: Date.now(),
  restaurarSesion: vi.fn(async () => 'ok'),
  sincronizarPorCamino: vi.fn(async () => 'nube'),
}));
vi.mock('../src/stores/useNubeStore', () => ({ useNubeStore: () => nubeMock }));
vi.mock('../src/stores/useRedTiendaStore', () => ({ useRedTiendaStore: () => ({ hayEquipo: false }) }));
const conectividadMock = vi.hoisted(() => ({ online: { value: true } }));
vi.mock('../src/services/conectividad', () => conectividadMock);

import { recargarTodoStores, recargarLocalSelectivo } from '../src/stores/recarga';
import { toastMsg } from '../src/utils/toast';

const recargarMock = vi.mocked(recargarTodoStores);
const recargarLocalMock = vi.mocked(recargarLocalSelectivo);
const toastMock = vi.mocked(toastMsg);

let seccion = 'dashboard';
// Oleada 1: el swipe navega con replace entre secciones de la barra.
const router = { push: vi.fn(), replace: vi.fn(async () => {}) };

function crearGestos() {
  const main = document.createElement('main');
  return { g: useGestos(router, () => seccion, ref(main)), main };
}

/** Evento táctil mínimo con el que trabajan los handlers del pull. */
function toque(y, target = document.createElement('div')) {
  return { touches: [{ clientX: 0, clientY: y }], target };
}

/** Dispara un swipe horizontal real (VueUse escucha estos eventos). */
function swipe(el, x0, x1) {
  const ev = (tipo, x) => {
    const e = new Event(tipo);
    e.touches = [{ clientX: x, clientY: 100, identifier: 1 }];
    e.changedTouches = [{ clientX: x, clientY: 100, identifier: 1 }];
    return e;
  };
  el.dispatchEvent(ev('touchstart', x0));
  el.dispatchEvent(ev('touchmove', x1));
  el.dispatchEvent(ev('touchend', x1));
}

beforeEach(() => {
  setActivePinia(createPinia());
  seccion = 'dashboard';
  vi.clearAllMocks();
  recargarMock.mockImplementation(async () => {});
  nubeMock.syncPausada = false;
  nubeMock.sesionCorreo = 'dueno@example.com';
  nubeMock.sesionGuardadaCorreo = 'dueno@example.com';
  nubeMock.ultimaSync = new Date().toISOString();
  nubeMock.ahoraMs = Date.now();
  nubeMock.restaurarSesion.mockResolvedValue('ok');
  nubeMock.sincronizarPorCamino.mockResolvedValue('nube');
  conectividadMock.online.value = true;
});

describe('navegación entre secciones', () => {
  it('siguiente avanza en orden dashboard → ventas → fiados → inventario', () => {
    const { g } = crearGestos();
    g.irSeccionSiguiente();
    expect(router.replace).toHaveBeenCalledWith({ name: 'ventas' });
    seccion = 'fiados';
    g.irSeccionSiguiente();
    expect(router.replace).toHaveBeenCalledWith({ name: 'inventario' });
    // Compras vive en Más: desde ahí el swipe no navega.
    seccion = 'compras';
    g.irSeccionSiguiente();
    expect(router.replace).toHaveBeenCalledTimes(2);
  });

  it('siguiente no hace nada en la última sección ni fuera del orden', () => {
    const { g } = crearGestos();
    seccion = 'inventario';
    g.irSeccionSiguiente();
    seccion = 'resumenes';
    g.irSeccionSiguiente();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('anterior retrocede y no hace nada en la primera ni fuera del orden', () => {
    const { g } = crearGestos();
    seccion = 'ventas';
    g.irSeccionAnterior();
    expect(router.replace).toHaveBeenCalledWith({ name: 'dashboard' });
    seccion = 'dashboard';
    g.irSeccionAnterior();
    seccion = 'resumenes';
    g.irSeccionAnterior();
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it('swipe a la izquierda avanza y a la derecha retrocede', () => {
    const { main } = crearGestos();
    swipe(main, 200, 110); // 90 px a la izquierda
    expect(router.replace).toHaveBeenCalledWith({ name: 'ventas' });
    seccion = 'ventas';
    swipe(main, 100, 190); // 90 px a la derecha
    expect(router.replace).toHaveBeenCalledWith({ name: 'dashboard' });
  });

  it('swipe corto (< 80 px) no navega', () => {
    const { main } = crearGestos();
    swipe(main, 200, 150);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('R3 P11: el swipe que empieza dentro de [data-sin-swipe] (Favoritos) no cambia de sección', () => {
    const { main } = crearGestos();
    const fila = document.createElement('div');
    fila.setAttribute('data-sin-swipe', '');
    const boton = document.createElement('button');
    fila.appendChild(boton);
    main.appendChild(fila);
    // El gesto arranca en el botón dentro de la fila con scroll horizontal.
    swipe(boton, 200, 110);
    expect(router.replace).not.toHaveBeenCalled();
    // El mismo gesto fuera de la fila sí navega.
    swipe(main, 200, 110);
    expect(router.replace).toHaveBeenCalledWith({ name: 'ventas' });
  });
});

describe('pull-to-refresh', () => {
  it('tira de 80 px sincroniza de verdad, recarga y avisa con la hora, y el estado vuelve solo', async () => {
    const { g } = crearGestos();
    g.onTouchStart(toque(100));
    g.onTouchMove(toque(180));
    expect(g.pullDist.value).toBe(80);
    g.onTouchEnd();
    await vi.waitFor(() => expect(nubeMock.sincronizarPorCamino).toHaveBeenCalledTimes(1));
    expect(recargarMock).not.toHaveBeenCalled(); // z16-34: sin recarga total, la vuelta recarga selectivo
    // onPullRefresh es fire-and-forget desde onTouchEnd: el toast llega
    // tras resolver la sincronización (W-M3: esperar al estado final).
    await vi.waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(expect.stringMatching(/^Actualizado · hoy \d{2}:\d{2}$/), 'ok')
    );
    expect(g.refrescando.value).toBe(true);
    await vi.waitFor(() => expect(g.refrescando.value).toBe(false));
    await vi.waitFor(() => expect(g.pullDist.value).toBe(0));
  });

  it('tira de menos de 70 px no recarga', async () => {
    const { g } = crearGestos();
    g.onTouchStart(toque(100));
    g.onTouchMove(toque(140));
    expect(g.pullDist.value).toBe(40);
    g.onTouchEnd();
    expect(recargarMock).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(g.pullDist.value).toBe(0));
  });

  it('la distancia se topa en 90 px', () => {
    const { g } = crearGestos();
    g.onTouchStart(toque(100));
    g.onTouchMove(toque(300));
    expect(g.pullDist.value).toBe(90);
  });

  it('no empieza si hay un modal abierto', () => {
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    const { g } = crearGestos();
    g.onTouchStart(toque(100));
    g.onTouchMove(toque(180));
    expect(g.pullDist.value).toBe(0);
    expect(recargarMock).not.toHaveBeenCalled();
  });

  it('no empieza si el gesto nace en un input', () => {
    const { g } = crearGestos();
    g.onTouchStart(toque(100, document.createElement('input')));
    g.onTouchMove(toque(180));
    expect(g.pullDist.value).toBe(0);
  });

  it('dos refresh seguidos solo sincronizan una vez', async () => {
    const { g } = crearGestos();
    const p1 = g.onPullRefresh();
    const p2 = g.onPullRefresh();
    await Promise.all([p1, p2]);
    expect(nubeMock.sincronizarPorCamino).toHaveBeenCalledTimes(1);
    expect(recargarMock).not.toHaveBeenCalled(); // z16-34: sin recarga total, la vuelta recarga selectivo
  });

  it('si la sincronización falla no lanza y lo dice, sin fingir actualizado', async () => {
    nubeMock.sincronizarPorCamino.mockResolvedValue('error');
    const { g } = crearGestos();
    await expect(g.onPullRefresh()).resolves.toBeUndefined();
    expect(toastMock).toHaveBeenCalledWith('No se pudo sincronizar. Revisa la conexión e inténtalo de nuevo.', 'warn');
    await vi.waitFor(() => expect(g.refrescando.value).toBe(false));
  });

  it('sin conexión no intenta la vuelta y dice la última sincronización', async () => {
    conectividadMock.online.value = false;
    const { g } = crearGestos();
    await g.onPullRefresh();
    expect(nubeMock.sincronizarPorCamino).not.toHaveBeenCalled();
    expect(recargarMock).not.toHaveBeenCalled(); // z16-34: sin recarga total, la vuelta recarga selectivo
    expect(toastMock).toHaveBeenCalledWith(
      expect.stringMatching(/^Sin conexión\. Última sincronización: hoy \d{2}:\d{2}\.$/),
      'warn'
    );
  });

  it('sin sesión de nube recarga lo local y lo dice tal cual', async () => {
    nubeMock.sesionCorreo = null;
    nubeMock.sesionGuardadaCorreo = null;
    nubeMock.sincronizarPorCamino.mockResolvedValue('sin-conexion');
    const { g } = crearGestos();
    await g.onPullRefresh();
    // Revisión P2: «actualizados» solo tras recargar lo local de verdad.
    expect(recargarLocalMock).toHaveBeenCalledTimes(1);
    expect(recargarLocalMock.mock.invocationCallOrder[0]).toBeLessThan(toastMock.mock.invocationCallOrder[0]);
    expect(toastMock).toHaveBeenCalledWith('Datos de este teléfono actualizados. Sin sesión de nube conectada.', 'ok');
  });

  it('sin red y sin sesión también recarga lo local antes de decir actualizados', async () => {
    conectividadMock.online.value = false;
    nubeMock.sesionCorreo = null;
    nubeMock.sesionGuardadaCorreo = null;
    const { g } = crearGestos();
    await g.onPullRefresh();
    expect(nubeMock.sincronizarPorCamino).not.toHaveBeenCalled();
    expect(recargarLocalMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith('Datos de este teléfono actualizados. Sin sesión de nube conectada.', 'ok');
  });

  it('con la sesión sin restaurar la restaura antes de sincronizar', async () => {
    nubeMock.sesionCorreo = null;
    nubeMock.restaurarSesion.mockImplementation(async () => {
      nubeMock.sesionCorreo = 'dueno@example.com';
      return 'ok';
    });
    const { g } = crearGestos();
    await g.onPullRefresh();
    expect(nubeMock.restaurarSesion).toHaveBeenCalledTimes(1);
    expect(nubeMock.sincronizarPorCamino).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith(expect.stringMatching(/^Actualizado · hoy/), 'ok');
  });

  it('en pausa tras restaurar no sincroniza y lo explica', async () => {
    nubeMock.syncPausada = true;
    const { g } = crearGestos();
    await g.onPullRefresh();
    expect(nubeMock.sincronizarPorCamino).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(expect.stringContaining('Sincronización en pausa'), 'warn');
  });
});
