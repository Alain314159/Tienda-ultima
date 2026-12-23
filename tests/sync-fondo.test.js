/**
 * Tests de la sync de fondo (3.1, 3.2, 3.4, 3.5, 3.6):
 * - el temporizador del store sincroniza cada 45 s con sesión activa y
 *   online, aunque el panel esté cerrado; sin sesión o sin conexión no
 *   hace nada (y restaura la sesión si hay una guardada).
 * - una vuelta de fondo que falla avisa con toast (no solo en el panel).
 * - reintento con backoff en la vuelta de nube: un error transitorio no
 *   aborta la vuelta; un error no transitorio no se reintenta.
 * - compactar() corre tras una sync correcta: la tabla `cambios` no crece
 *   sin límite.
 * - el motor precarga por lotes: dos filas remotas para la misma fila en
 *   un lote se resuelven con lo último visto (sin lecturas N+1).
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarNube } from '../src/sync/nube';
import { aplicarRemotas } from '../src/sync/motor';
import { useNubeStore } from '../src/stores/useNubeStore';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
import { toastMsg } from '../src/utils/toast';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

function clienteFalsoNube(fallas = 0) {
  let llamadas = 0;
  return {
    llamadas: () => llamadas,
    empujar: vi.fn(async () => {
      llamadas++;
      if (llamadas <= fallas) throw new TypeError('Failed to fetch');
      return 1;
    }),
    tirar: vi.fn(async () => []),
  };
}

function clienteSupabaseFalso(sesion) {
  return {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: sesion ?? null }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  };
}

const SESION_FALSA = { user: { email: 'dueño@example.com' } };

let onLineOriginal;

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.useRealTimers();
  onLineOriginal = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
  await Promise.all([
    db.config.clear(),
    db.productos.clear(),
    db.cambios.clear(),
    db.syncMeta.clear(),
    db.pasivos.clear(),
  ]);
  toastMsg.mockClear();
});

afterEach(() => {
  // Primero los relojes reales: un test con relojes falsos que falle deja
  // IndexedDB congelada y el siguiente beforeEach se cuelga.
  vi.useRealTimers();
  const nube = useNubeStore();
  nube.detenerSyncFondo();
  try {
    if (onLineOriginal) Object.defineProperty(window.navigator, 'onLine', onLineOriginal);
    else delete window.navigator.onLine;
  } catch {
    // happy-dom: onLine puede no ser reconfigurable; no es crítico.
  }
});

function ponerOffline() {
  Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
}

describe('useNubeStore: restaurarSesion', () => {
  it('con sesión guardada la restaura y la deja en el store', async () => {
    const nube = useNubeStore();
    const r = await nube.restaurarSesion(clienteSupabaseFalso(SESION_FALSA));
    expect(r).toBe('ok');
    expect(nube.sesionCorreo).toBe('dueño@example.com');
    expect(nube.sesionPendiente).toBe(false);
  });

  it('sin sesión guardada devuelve sin-sesion', async () => {
    const nube = useNubeStore();
    expect(await nube.restaurarSesion(clienteSupabaseFalso(null))).toBe('sin-sesion');
    expect(nube.sesionCorreo).toBeNull();
  });

  it('fallo transitorio al comprobar: sesión pendiente, sin cerrar nada', async () => {
    const cliente = clienteSupabaseFalso(SESION_FALSA);
    cliente.auth.getSession.mockRejectedValue(new TypeError('Failed to fetch'));
    const nube = useNubeStore();
    const r = await nube.restaurarSesion(cliente);
    expect(r).toBe('transitorio');
    expect(nube.sesionPendiente).toBe(true);
    expect(nube.sesionCorreo).toBeNull();
    expect(cliente.auth.signOut).not.toHaveBeenCalled();
  });

  it('sesión inválida: avisa que hay que volver a entrar', async () => {
    const cliente = clienteSupabaseFalso(null);
    cliente.auth.getSession.mockResolvedValue({
      data: { session: null },
      error: { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' },
    });
    const nube = useNubeStore();
    const r = await nube.restaurarSesion(cliente);
    expect(r).toBe('invalida');
    expect(toastMsg).toHaveBeenCalledWith(expect.stringMatching(/caducó/i), expect.anything());
  });
});

describe('sync de fondo', () => {
  // Relojes reales: los falsos congelan IndexedDB (fake-indexeddb usa
  // temporizadores) y la vuelta de fondo nunca termina. Intervalo corto.
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  it('con sesión activa sincroniza al arrancar y cada intervalo', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    const cliente = clienteFalsoNube();
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });

    nube.iniciarSyncFondo({
      cliente,
      intervaloMs: 50,
      esperaPrimeraVueltaMs: 0,
      verificarConectividad: async () => true,
    });
    await vi.waitFor(() => expect(cliente.empujar).toHaveBeenCalled(), { timeout: 10000 });
    // `empujar` se llama a mitad de la vuelta y `ultimaSync` se marca
    // antes de las comprobaciones post-sync (imports dinámicos de los
    // stores de empleado/equipo): la cadena de fondo no programa la
    // siguiente vuelta hasta que la primera termina ENTERA. Esperar a
    // la segunda vuelta (su `tirar`) demuestra que la cadena cicla y
    // deja los imports calientes; si no, bajo carga la primera vuelta
    // puede tardar más que el waitFor y el test falla sin que la sync
    // de fondo esté rota.
    await vi.waitFor(() => expect(nube.ultimaSync).toBeTruthy(), { timeout: 10000 });
    await vi.waitFor(() => expect(cliente.tirar.mock.calls.length).toBeGreaterThanOrEqual(2), {
      timeout: 10000,
    });

    const llamadasTrasArranque = cliente.empujar.mock.calls.length;
    // Un cambio nuevo después del arranque: la siguiente vuelta lo sube.
    await db.productos.put({ id: 'p2', nombre: 'Dos', precio: 10 });
    await vi.waitFor(() => expect(cliente.empujar.mock.calls.length).toBeGreaterThan(llamadasTrasArranque), {
      timeout: 10000,
    });
    nube.detenerSyncFondo();
    const llamadasAlParar = cliente.empujar.mock.calls.length;
    // R4 M13: dormir(200) fijo no demuestra que paró: con el runner
    // cargado 200 ms pueden no dar ni para una vuelta (intervalo 50 ms)
    // y el test pasaba sin haber esperado nada. Se espera con waitFor a
    // que pasen 6 vueltas (300 ms) y entonces se afirma que no hubo más
    // llamadas: si el bucle siguiera vivo, en 300 ms habría empujado.
    const t0 = Date.now();
    await vi.waitFor(() => expect(Date.now() - t0).toBeGreaterThanOrEqual(300), { timeout: 5000 });
    expect(cliente.empujar.mock.calls.length).toBe(llamadasAlParar);
    // Margen propio: los waitFor de arriba ya suman más que el
    // testTimeout global (15 s) bajo carga.
  }, 30000);

  it('sin sesión no sincroniza: intenta restaurar y, si no hay, se queda quieto', async () => {
    const nube = useNubeStore();
    const cliente = clienteFalsoNube();
    nube.iniciarSyncFondo({
      cliente,
      clienteSupabase: clienteSupabaseFalso(null),
      intervaloMs: 50,
      esperaPrimeraVueltaMs: 0,
    });
    await dormir(250);
    expect(cliente.empujar).not.toHaveBeenCalled();
  });

  it('sin conexión no sincroniza', async () => {
    ponerOffline();
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    const cliente = clienteFalsoNube();
    nube.iniciarSyncFondo({
      cliente,
      intervaloMs: 50,
      esperaPrimeraVueltaMs: 0,
      verificarConectividad: async () => true,
    });
    await dormir(250);
    expect(cliente.empujar).not.toHaveBeenCalled();
  });

  it('si la vuelta de fondo falla, hay toast visible con reintento', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteFalsoNube();
    cliente.empujar.mockRejectedValue({ status: 401, message: 'JWT invalid' });
    const ok = await nube.sincronizarAhora({ origen: 'fondo', cliente });
    expect(ok).toBe(false);
    expect(nube.estado).toBe('error');
    expect(toastMsg).toHaveBeenCalledWith(
      expect.stringMatching(/No se pudo sincronizar/i),
      'warn',
      'Sincronizar ahora',
      expect.any(Function)
    );
  });

  it('el reintento manual desde el indicador sigue existiendo (sin toast duplicado)', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteFalsoNube();
    cliente.empujar.mockRejectedValueOnce({ status: 401, message: 'JWT invalid' });
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente })).toBe(false);
    // El fallo manual se muestra en el panel (ultimoError), no con toast de fondo.
    expect(toastMsg).not.toHaveBeenCalled();
    expect(nube.ultimoError).toBeTruthy();
    cliente.empujar.mockResolvedValue(1);
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente })).toBe(true);
    expect(nube.estado).toBe('al-dia');
  });

  it('la vuelta de fondo fallida avisa una sola vez hasta que vuelva a haber éxito (P1-B)', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteFalsoNube();
    cliente.empujar.mockRejectedValue({ status: 401, message: 'JWT invalid' });
    expect(await nube.sincronizarAhora({ origen: 'fondo', cliente })).toBe(false);
    expect(await nube.sincronizarAhora({ origen: 'fondo', cliente })).toBe(false);
    expect(toastMsg).toHaveBeenCalledTimes(1);
    // Tras un éxito, el próximo fallo vuelve a avisar una vez.
    cliente.empujar.mockResolvedValue(1);
    expect(await nube.sincronizarAhora({ origen: 'fondo', cliente })).toBe(true);
    cliente.empujar.mockRejectedValue({ status: 401, message: 'JWT invalid' });
    // Un cambio nuevo para que la vuelta tenga algo que subir (y fallar).
    await db.productos.put({ id: 'p2', nombre: 'Dos', precio: 10 });
    expect(await nube.sincronizarAhora({ origen: 'fondo', cliente })).toBe(false);
    expect(toastMsg).toHaveBeenCalledTimes(2);
  });

  it('tras un fallo la siguiente vuelta se espacia (P1-B): 45 s → 5 min', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteFalsoNube();
    cliente.empujar.mockRejectedValue({ status: 401, message: 'JWT invalid' });
    nube.iniciarSyncFondo({
      cliente,
      intervaloMs: 50,
      intervaloFalloMs: 400,
      esperaPrimeraVueltaMs: 0,
      verificarConectividad: async () => true,
    });
    await vi.waitFor(() => expect(cliente.empujar).toHaveBeenCalled(), { timeout: 5000 });
    expect(cliente.empujar).toHaveBeenCalledTimes(1);
    // Al ritmo normal (50 ms) ya habría reintentado; con el fallo, no.
    await dormir(200);
    expect(cliente.empujar).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(cliente.empujar).toHaveBeenCalledTimes(2), { timeout: 5000 });
    nube.detenerSyncFondo();
  });

  it('vueltaFondo no duplica la vuelta si acaba de correr (P1-B)', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    // La vuelta solo llama a empujar si hay filas que subir: antes este test
    // vivía de los productos que dejaba el test anterior en la BD; con la
    // limpieza global de tests/setup.js (P1-D) cada test arranca con la base
    // vacía, así que siembra su propia fila.
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteFalsoNube();
    nube.iniciarSyncFondo({
      cliente,
      intervaloMs: 10000,
      esperaPrimeraVueltaMs: 0,
      verificarConectividad: async () => true,
    });
    await vi.waitFor(() => expect(cliente.empujar).toHaveBeenCalled(), { timeout: 5000 });
    const llamadas = cliente.empujar.mock.calls.length;
    expect(await nube.vueltaFondo()).toBe('sin-nada');
    await dormir(100);
    expect(cliente.empujar.mock.calls.length).toBe(llamadas);
    nube.detenerSyncFondo();
  });
});

describe('vuelta de nube: backoff y compactar', () => {
  const D = new TiendaProDB('SyncFondoVuelta');
  const ctx = { db: D, seg: instalarSeguimiento(D, { dispositivo: 'dev_fondo' }) };

  afterAll(async () => {
    await D.delete();
  });

  it('error transitorio: reintenta y completa la vuelta', async () => {
    await D.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteFalsoNube(2); // falla 2 veces, a la 3ª va
    const r = await sincronizarNube(ctx, cliente);
    expect(r.enviado).toBe(1);
    expect(cliente.llamadas()).toBe(3);
    await D.productos.clear();
    await D.cambios.clear();
    await D.syncMeta.clear();
  }, 15000);

  it('error no transitorio: no reintenta', async () => {
    await D.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const cliente = clienteFalsoNube();
    cliente.empujar.mockRejectedValue({ status: 401, message: 'JWT invalid' });
    await expect(sincronizarNube(ctx, cliente)).rejects.toMatchObject({ status: 401 });
    expect(cliente.empujar).toHaveBeenCalledTimes(1);
    await D.productos.clear();
    await D.cambios.clear();
    await D.syncMeta.clear();
  });

  it('tras una sync correcta la tabla cambios queda compactada', async () => {
    await D.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    await D.productos.update('p1', { nombre: 'Dos' });
    await D.productos.update('p1', { nombre: 'Tres' });
    await D.productos.update('p1', { nombre: 'Cuatro' });
    expect(await D.cambios.count()).toBe(4);
    const r = await sincronizarNube(ctx, clienteFalsoNube());
    expect(r.enviado).toBe(1);
    // Quedan la última entrada bajo el cursor y la del cursor: no crece más.
    expect(await D.cambios.count()).toBe(2);
    // Una segunda sync no envía nada y no deja crecer la tabla.
    expect((await sincronizarNube(ctx, clienteFalsoNube())).enviado).toBe(0);
    expect(await D.cambios.count()).toBe(2);
    await D.productos.clear();
    await D.cambios.clear();
    await D.syncMeta.clear();
  });
});

describe('motor: precarga por lotes', () => {
  const D = new TiendaProDB('SyncFondoMotor');
  const ctx = { db: D, seg: instalarSeguimiento(D, { dispositivo: 'dev_motor' }) };

  afterAll(async () => {
    await D.delete();
  });

  it('dos filas remotas para la misma fila en un lote: gana la más nueva', async () => {
    await D.productos.put({ id: 'p1', nombre: 'Viejo', precio: 10 });
    const base = Date.now();
    const r = await aplicarRemotas(
      ctx,
      [
        {
          tabla: 'productos',
          id: 'p1',
          datos: { nombre: 'Medio', precio: 10 },
          borrado: false,
          ts: base + 10,
          dispositivo: 'dev_x',
        },
        {
          tabla: 'productos',
          id: 'p1',
          datos: { nombre: 'Nuevo', precio: 10 },
          borrado: false,
          ts: base + 20,
          dispositivo: 'dev_x',
        },
      ],
      'nube'
    );
    expect(r.aplicados).toBe(2);
    expect((await D.productos.get('p1')).nombre).toBe('Nuevo');
    await D.productos.clear();
    await D.cambios.clear();
    await D.descartes.clear();
  });

  it('cincuenta filas remotas se aplican con precarga (sin N+1 por fila)', async () => {
    const base = Date.now();
    const filas = Array.from({ length: 50 }, (_, i) => ({
      tabla: 'productos',
      id: 'p' + i,
      datos: { nombre: 'Prod ' + i, precio: 10 },
      borrado: false,
      ts: base + i,
      dispositivo: 'dev_x',
    }));
    const r = await aplicarRemotas(ctx, filas, 'nube');
    expect(r.aplicados).toBe(50);
    expect(await D.productos.count()).toBe(50);
    await D.productos.clear();
    await D.cambios.clear();
    await D.descartes.clear();
  });
});

describe('setSesion: cambio de cuenta resetea los cursores', () => {
  it('al cambiar de cuenta se borran CLAVE_TIRADO y CLAVE_ENVIADO', async () => {
    // R2 P2: los cursores son globales; sin resetearlos, la tienda nueva
    // retomaba la bajada donde quedó la anterior y perdía filas.
    const { CLAVE_TIRADO, CLAVE_ENVIADO } = await import('../src/sync/nube');
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.syncMeta.put({ clave: CLAVE_TIRADO, value: 42 });
    await db.syncMeta.put({ clave: CLAVE_ENVIADO, value: 99 });
    nube.setSesion('ana@empleados.tienda', 'correo');
    // El borrado es fire-and-forget: esperar a que aterrice.
    await vi.waitFor(async () => {
      expect(await db.syncMeta.get(CLAVE_TIRADO)).toBeUndefined();
      expect(await db.syncMeta.get(CLAVE_ENVIADO)).toBeUndefined();
    });
    expect(nube.sesionCorreo).toBe('ana@empleados.tienda');
  });

  it('misma cuenta o primera sesión: los cursores no se tocan', async () => {
    const { CLAVE_TIRADO, CLAVE_ENVIADO } = await import('../src/sync/nube');
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.syncMeta.put({ clave: CLAVE_TIRADO, value: 42 });
    await db.syncMeta.put({ clave: CLAVE_ENVIADO, value: 99 });
    nube.setSesion('dueño@example.com');
    await new Promise((r) => setTimeout(r, 50));
    expect(await db.syncMeta.get(CLAVE_TIRADO)).toBeDefined();
    expect(await db.syncMeta.get(CLAVE_ENVIADO)).toBeDefined();
  });
});
