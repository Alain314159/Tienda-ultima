/**
 * Zona B rendimiento/batería restante (oleada-restantes 2026-12-24).
 * Contadores antes/después de los frentes vivos de z16 deduplicados
 * contra 7.7 (Inicio sin historiales, recarga selectiva y sync
 * adaptativa ya hechos):
 *  - 32: getUser + rpc mi_tienda en cada vuelta de sync.
 *  - 34: pull-to-refresh recargaba las 19 tablas + libro entero.
 *  - 26: stock(p.id) escaneaba todos los lotes por fila pintada.
 *  - 42: regenerar el libro completo reescribía todos los asientos.
 *  - 35/38: reloj reactivo y flush del logger despertando en fondo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';

vi.mock('../src/stores/recarga', () => ({
  recargarTodoStores: vi.fn(async () => {}),
  recargarLocalSelectivo: vi.fn(async () => {}),
}));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('../src/services/conectividad', () => ({ online: { value: true } }));

import { db } from '../src/db';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { regenerarAsientos } from '../src/services/libroDiario';
import { useGestos } from '../src/composables/useGestos';
import { recargarTodoStores } from '../src/stores/recarga';
import { Log } from '../src/services/logger';

function fijarVisibilidad(estado) {
  Object.defineProperty(document, 'visibilityState', { value: estado, configurable: true });
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  fijarVisibilidad('visible');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  fijarVisibilidad('visible');
});

describe('32: membresía mi_tienda cacheada por sesión', () => {
  beforeEach(async () => {
    // Sin cola de subida: cursor al día y ningún cambio pendiente,
    // que es cuando la caché puede usarse (revisión P1).
    await db.cambios.clear();
    await db.syncMeta.put({ clave: 'nube_enviado_hasta', value: 999999999 });
  });
  function clienteContador(tiendaId) {
    const conteo = { getUser: 0, rpc: 0 };
    return {
      conteo,
      auth: {
        async getUser() {
          conteo.getUser++;
          return { data: { user: { id: 'uid-jefe' } } };
        },
      },
      async rpc() {
        conteo.rpc++;
        return { data: tiendaId, error: null };
      },
    };
  }

  it('20 vueltas con la misma sesión = 1 getUser + 1 rpc (antes 20+20)', async () => {
    const nube = useNubeStore();
    nube.sesionCorreo = 'dueno@example.com';
    const cliente = clienteContador('uid-jefe');
    for (let i = 0; i < 20; i++) {
      expect(await nube.comprobarMiembroOtraTienda(cliente)).toBe(false);
    }
    process.stdout.write('[zonaB] mi_tienda 20 vueltas: ' + JSON.stringify(cliente.conteo) + '\n');
    expect(cliente.conteo).toEqual({ getUser: 1, rpc: 1 });
  });

  it('miembro de otra tienda NO se cachea: salir de esa tienda desbloquea en la siguiente vuelta', async () => {
    const nube = useNubeStore();
    nube.sesionCorreo = 'dueno@example.com';
    const cliente = clienteContador('uid-otro');
    expect(await nube.comprobarMiembroOtraTienda(cliente)).toBe(true);
    expect(await nube.comprobarMiembroOtraTienda(cliente)).toBe(true);
    expect(cliente.conteo.rpc).toBe(2);
  });

  it('la caché caduca (15 min) y se invalida al cambiar de cuenta', async () => {
    const nube = useNubeStore();
    nube.sesionCorreo = 'dueno@example.com';
    const cliente = clienteContador('uid-jefe');
    await nube.comprobarMiembroOtraTienda(cliente);
    const ahoraReal = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => ahoraReal() + 16 * 60 * 1000);
    await nube.comprobarMiembroOtraTienda(cliente);
    expect(cliente.conteo.rpc).toBe(2);
    vi.restoreAllMocks();
    nube.sesionCorreo = 'otra@example.com';
    await nube.comprobarMiembroOtraTienda(cliente);
    expect(cliente.conteo.rpc).toBe(3);
  });

  it('P1: con cambios en cola la caché no se usa y el fail-closed ve la otra tienda', async () => {
    const nube = useNubeStore();
    nube.sesionCorreo = 'dueno@example.com';
    let tiendaId = 'uid-jefe';
    const cliente = {
      conteo: { rpc: 0 },
      auth: {
        async getUser() {
          return { data: { user: { id: 'uid-jefe' } } };
        },
      },
      async rpc() {
        this.conteo.rpc++;
        return { data: tiendaId, error: null };
      },
    };
    expect(await nube.comprobarMiembroOtraTienda(cliente)).toBe(false);
    expect(cliente.conteo.rpc).toBe(1);
    // La membresía cambia fuera y hay una venta sin subir: la caché
    // de 15 min no puede dejar subirla a la otra tienda.
    tiendaId = 'uid-otro';
    await db.syncMeta.put({ clave: 'nube_enviado_hasta', value: 0 });
    await db.cambios.add({ tabla: 'ventas', registroId: 'v1', tipo: 'put', ts: Date.now(), propagar: 1 });
    expect(await nube.comprobarMiembroOtraTienda(cliente)).toBe(true);
    expect(cliente.conteo.rpc).toBe(2);
    expect(nube.miembroOtraTienda).toBe(true);
  });

  it('P1: sin cursor de subida (primera subida) tampoco se usa la caché', async () => {
    const nube = useNubeStore();
    nube.sesionCorreo = 'dueno@example.com';
    const cliente = clienteContador('uid-jefe');
    await nube.comprobarMiembroOtraTienda(cliente);
    await db.syncMeta.delete('nube_enviado_hasta');
    await nube.comprobarMiembroOtraTienda(cliente);
    expect(cliente.conteo.rpc).toBe(2);
  });

  it('P1: la cuenta cambia con una comprobación en vuelo y su resultado no pisa a la nueva', async () => {
    const nube = useNubeStore();
    nube.sesionCorreo = 'a@example.com';
    let resolverRpcA;
    const clienteA = {
      auth: {
        async getUser() {
          return { data: { user: { id: 'uid-a' } } };
        },
      },
      rpc: () =>
        new Promise((r) => {
          resolverRpcA = () => r({ data: 'uid-a', error: null });
        }),
    };
    const clienteB = {
      auth: {
        async getUser() {
          return { data: { user: { id: 'uid-b' } } };
        },
      },
      async rpc() {
        return { data: 'uid-otro', error: null };
      },
    };
    const pA = nube.comprobarMiembroOtraTienda(clienteA);
    await vi.waitFor(() => expect(resolverRpcA).toBeTypeOf('function'));
    nube.sesionCorreo = 'b@example.com';
    const pB = nube.comprobarMiembroOtraTienda(clienteB);
    resolverRpcA();
    // A era de su tienda (false) pero ya no manda: B es de otra y el
    // estado final es el de B, sin caché de A que lo tape.
    expect(await pA).toBe(false);
    expect(await pB).toBe(true);
    expect(nube.miembroOtraTienda).toBe(true);
  });
});

describe('34: pull-to-refresh sin recarga total', () => {
  it('sincroniza por camino y no recarga las 19 tablas ni el libro (antes 1 recarga total)', async () => {
    // useGestos lee el store real de nube: se le deja la sesión puesta y
    // se sustituye solo el selector de camino por un contador.
    const nube = useNubeStore();
    nube.sesionCorreo = 'dueno@example.com';
    nube.sesionGuardadaCorreo = 'dueno@example.com';
    nube.ultimaSync = new Date().toISOString();
    const camino = vi.spyOn(nube, 'sincronizarPorCamino').mockResolvedValue('nube');
    const { onTouchStart, onTouchMove, onTouchEnd } = useGestos(
      { replace: vi.fn(async () => {}) },
      () => 'dashboard',
      ref(document.createElement('main'))
    );
    const toque = (y) => ({ touches: [{ clientX: 0, clientY: y }], target: document.createElement('div') });
    onTouchStart(toque(100));
    onTouchMove(toque(180));
    onTouchEnd();
    await vi.waitFor(() => expect(camino).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 50));
    process.stdout.write(
      '[zonaB] pull recargas totales: ' + JSON.stringify(vi.mocked(recargarTodoStores).mock.calls.length) + '\n'
    );
    expect(recargarTodoStores).not.toHaveBeenCalled();
  });
});

describe('26: stock() O(1) por fila', () => {
  it('200 filas con 20.000 lotes: mismo stock, sin escanear lotes por fila', () => {
    const lotes = useLotesStore();
    const filas = [];
    for (let i = 0; i < 20000; i++) {
      filas.push({
        id: 'l' + i,
        productoId: 'p' + (i % 200),
        cantidadInicial: 10,
        cantidadVendida: 3,
        costo: 1,
        fecha: '2026-01-01',
      });
    }
    lotes.lotes = filas;
    expect(lotes.stock('p7')).toBe(700);
    const t0 = performance.now();
    let suma = 0;
    for (let i = 0; i < 200; i++) suma += lotes.stock('p' + i);
    const ms = performance.now() - t0;
    process.stdout.write('[zonaB] stock() 200 filas / 20k lotes ms: ' + JSON.stringify(ms.toFixed(2)) + '\n');
    expect(suma).toBe(200 * 700);
    // Antes: 200 escaneos de 20.000 lotes (filter+reduce). Después: un
    // mapa calculado una vez y 200 lecturas. Umbral holgado anti-flake.
    expect(ms).toBeLessThan(50);
  });
});

describe('42: regenerar libro completo escribe solo el diff', () => {
  it('segunda regeneración idéntica: 0 clear, 0 bulkPut, 0 bulkDelete (antes clear + bulkPut de todo)', async () => {
    const gastos = [];
    for (let i = 0; i < 200; i++) {
      gastos.push({ id: 'g' + i, fecha: '2026-01-02T00:00:00.000Z', categoria: 'Luz', concepto: 'Recibo', monto: 8 });
    }
    await db.gastos.bulkPut(gastos);
    const total = await regenerarAsientos();
    expect(total).toBeGreaterThan(0);
    const antes = await db.asientos.toArray();

    const spyClear = vi.spyOn(db.asientos, 'clear');
    const spyPut = vi.spyOn(db.asientos, 'bulkPut');
    const spyDel = vi.spyOn(db.asientos, 'bulkDelete');
    await regenerarAsientos();
    process.stdout.write(
      '[zonaB] libro identico escrituras: ' +
        JSON.stringify({
          clear: spyClear.mock.calls.length,
          bulkPut: spyPut.mock.calls.length,
          bulkDelete: spyDel.mock.calls.length,
          asientos: total,
        }) +
        '\n'
    );
    expect(spyClear).not.toHaveBeenCalled();
    expect(spyPut).not.toHaveBeenCalled();
    expect(spyDel).not.toHaveBeenCalled();
    expect(await db.asientos.toArray()).toEqual(antes);

    // Un gasto cambiado: solo su asiento se reescribe.
    spyPut.mockClear();
    await db.gastos.put({ ...gastos[0], monto: 12 });
    await regenerarAsientos();
    const escritos = spyPut.mock.calls.flatMap((c) => c[0]).length;
    process.stdout.write('[zonaB] libro 1 gasto cambiado escritos/de: ' + escritos + '/' + total + '\n');
    expect(escritos).toBeGreaterThan(0);
    expect(escritos).toBeLessThan(total / 10);
  });
});

describe('35: reloj reactivo no despierta en fondo', () => {
  it('oculta no actualiza ahoraMs; al volver se actualiza al momento', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    const nube = useNubeStore();
    await nube.cargarUltimaSync();
    const inicial = nube.ahoraMs;
    fijarVisibilidad('hidden');
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(nube.ahoraMs).toBe(inicial);
    fijarVisibilidad('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(nube.ahoraMs).toBeGreaterThan(inicial);
  });
});

describe('38: logger coalesce el flush a 30 s (y vacía al ocultar)', () => {
  it('a los 5 s aún no escribe; al ocultar escribe', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    localStorage.clear();
    await Log.init();
    Log.info('zonaB marca');
    await vi.advanceTimersByTimeAsync(5000);
    const tras5 = Object.keys(localStorage).filter((k) => k.startsWith('log_'));
    const contenido5 = tras5.map((k) => localStorage.getItem(k)).join('');
    expect(contenido5).not.toContain('zonaB marca');
    fijarVisibilidad('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    const contenidoOculta = Object.keys(localStorage)
      .filter((k) => k.startsWith('log_'))
      .map((k) => localStorage.getItem(k))
      .join('');
    expect(contenidoOculta).toContain('zonaB marca');
  });
});
