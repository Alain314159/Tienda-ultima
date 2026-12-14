/**
 * Tiempo real (Lote A9b): suscripción Realtime + cableado en el store.
 *
 * La clase `TiempoReal` se prueba con un cliente Supabase falso (canal
 * con `on`/`subscribe`/`unsubscribe`): ninguna prueba toca la red ni el
 * proyecto real — el websocket de Realtime no conecta desde esta VM, así
 * que la verificación en vivo queda pendiente (ver
 * docs/SINCRONIZACION.md «Tiempo real»).
 *
 * El cableado del store se prueba con una fábrica falsa del servicio y
 * un cliente de nube falso: `setSesion` arranca la suscripción solo si
 * el tiempo real está habilitado (App.vue al arrancar) y `setSesion(null)`
 * la corta; cada evento dispara el tirón corto.
 *
 * Los relojes son reales con retardos cortos (los relojes falsos
 * congelan IndexedDB): `tiempoSuscripcionMs` 50, `retardoReintento`
 * 10 ms, `intervaloAceleradorMs` 50.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises } from '@vue/test-utils';
import { TiempoReal } from '../src/sync/tiempoReal';
import { useNubeStore } from '../src/stores/useNubeStore';
// Se importa para calentar el módulo: `sincronizarAhora` lo carga con
// `import()` dinámico en `comprobarVinculacionEmpleado` y la primera
// transformación en el worker tarda segundos (en la app ya está cargado).
import '../src/stores/useEmpleadoStore';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

vi.mock('../src/stores/recarga', () => ({ recargarTodoStores: vi.fn(async () => {}) }));
vi.mock('../src/sync/reloj', () => ({
  medirDesfaseReloj: vi.fn(async () => null),
  avisoDesfaseReloj: vi.fn(() => null),
}));

/** Cliente Supabase falso con canales controlables. */
function clienteFalso({ tiendaId = 'tienda-uuid-1', suscribir = true } = {}) {
  const canales = [];
  const cliente = {
    canales,
    rpc: async (fn) => {
      if (fn === 'mi_tienda') return { data: tiendaId, error: null };
      throw new Error(`rpc no esperado: ${fn}`);
    },
    channel: (nombre) => {
      const canal = {
        nombre,
        manejadores: [],
        cbEstado: null,
        on: (tipo, filtro, cb) => {
          canal.manejadores.push({ tipo, filtro, cb });
          return canal;
        },
        subscribe: (cb) => {
          canal.cbEstado = cb;
          if (suscribir) setTimeout(() => cb('SUBSCRIBED'), 0);
          return canal;
        },
        unsubscribe: async () => {},
        simularCambio: (payload = {}) => {
          for (const m of canal.manejadores) m.cb(payload);
        },
        simularCaida: () => canal.cbEstado?.('CHANNEL_ERROR'),
      };
      canales.push(canal);
      return canal;
    },
  };
  return cliente;
}

/** Espera real corta (los relojes falsos congelan IndexedDB). */
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

describe('TiempoReal (clase)', () => {
  let servicio;

  afterEach(async () => {
    if (servicio) await servicio.detener();
    servicio = null;
  });

  it('se suscribe con el filtro de la tienda y pasa a en-vivo', async () => {
    const cliente = clienteFalso();
    const cambios = [];
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => cambios.push(1),
      tiempoSuscripcionMs: 500,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    expect(servicio.estado).toBe('en-vivo');
    expect(cliente.canales).toHaveLength(1);
    expect(cliente.canales[0].nombre).toBe('tp-tiempo-real');
    const sub = cliente.canales[0].manejadores[0];
    expect(sub.tipo).toBe('postgres_changes');
    expect(sub.filtro).toEqual({
      event: '*',
      schema: 'public',
      table: 'sync_registros',
      filter: 'user_id=eq.tienda-uuid-1',
    });
    cliente.canales[0].simularCambio();
    await flushPromises();
    expect(cambios).toHaveLength(1);
    expect(servicio.ultimoEventoEn).not.toBeNull();
  });

  it('el temporizador de suscripción se limpia al suscribir (no queda colgado 15 s)', async () => {
    // R2 M5: el temporizador de 15 s de esperarSuscripcion no se limpiaba
    // al suscribir. Con relojes falsos se cuenta cuántos temporizadores
    // quedan pendientes tras SUBSCRIBED: sin limpiar queda 1 colgado.
    // (Este test no toca IndexedDB: los relojes falsos no la congelan.)
    vi.useFakeTimers();
    try {
      const cliente = clienteFalso();
      servicio = new TiempoReal({
        obtenerCliente: async () => cliente,
        alCambio: () => {},
        tiempoSuscripcionMs: 15_000,
        retardoReintento: () => 10,
      });
      const p = servicio.iniciar();
      await vi.advanceTimersByTimeAsync(0);
      await p;
      expect(servicio.estado).toBe('en-vivo');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sin tienda no suscribe y queda en sin-sesion', async () => {
    const cliente = clienteFalso({ tiendaId: null });
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {},
      tiempoSuscripcionMs: 500,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    expect(servicio.estado).toBe('sin-sesion');
    expect(cliente.canales).toHaveLength(0);
  });

  it('si mi_tienda falla, pasa a error y reintenta con backoff', async () => {
    const cliente = clienteFalso();
    cliente.rpc = async () => {
      throw new Error('sin red');
    };
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {},
      tiempoSuscripcionMs: 500,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    expect(servicio.estado).toBe('error');
    expect(servicio.ultimoError).toMatch('sin red');
    await esperar(60);
    expect(servicio.estado).toBe('error');
    // El reintento vuelve a llamar a mi_tienda (sigue fallando: sigue en error).
  });

  it('si la suscripción no llega en el tope, pasa a error y reintenta', async () => {
    const cliente = clienteFalso({ suscribir: false });
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {},
      tiempoSuscripcionMs: 50,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    expect(servicio.estado).toBe('error');
    await esperar(120);
    // El reintento abrió un segundo canal (que tampoco suscribe).
    expect(cliente.canales.length).toBeGreaterThanOrEqual(2);
  });

  it('una ráfaga de eventos dispara como mucho dos tirones por ventana', async () => {
    const cliente = clienteFalso();
    let cambios = 0;
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {
        cambios++;
      },
      tiempoSuscripcionMs: 500,
      intervaloAceleradorMs: 50,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    const canal = cliente.canales[0];
    for (let i = 0; i < 5; i++) canal.simularCambio();
    expect(cambios).toBe(1);
    await esperar(90);
    expect(cambios).toBe(2);
    canal.simularCambio();
    // El evento cae dentro de la ventana del último disparo (50 ms), así
    // que va al borde trasero: hay que esperar a que se dispare.
    await esperar(60);
    expect(cambios).toBe(3);
  });

  it('la caída de un canal vivo se marca en error y se recrea el canal', async () => {
    const cliente = clienteFalso();
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {},
      tiempoSuscripcionMs: 500,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    expect(servicio.estado).toBe('en-vivo');
    cliente.canales[0].simularCaida();
    expect(servicio.estado).toBe('error');
    await esperar(120);
    expect(cliente.canales).toHaveLength(2);
    expect(servicio.estado).toBe('en-vivo');
  });

  it('iniciar dos veces abre un solo canal', async () => {
    const cliente = clienteFalso();
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {},
      tiempoSuscripcionMs: 500,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    await servicio.iniciar();
    expect(cliente.canales).toHaveLength(1);
  });

  it('detener corta la suscripción y cancela los reintentos', async () => {
    const cliente = clienteFalso({ suscribir: false });
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {},
      tiempoSuscripcionMs: 50,
      retardoReintento: () => 10,
    });
    await servicio.iniciar();
    expect(servicio.estado).toBe('error');
    const canalesAntes = cliente.canales.length;
    await servicio.detener();
    expect(servicio.estado).toBe('apagado');
    await esperar(150);
    expect(cliente.canales.length).toBe(canalesAntes);
  });

  it('reintentar vuelve a intentar ahora mismo', async () => {
    const cliente = clienteFalso();
    let intentos = 0;
    cliente.rpc = async () => {
      intentos++;
      if (intentos === 1) throw new Error('sin red');
      return { data: 'tienda-uuid-1', error: null };
    };
    servicio = new TiempoReal({
      obtenerCliente: async () => cliente,
      alCambio: () => {},
      tiempoSuscripcionMs: 500,
      retardoReintento: () => 1000,
    });
    await servicio.iniciar();
    expect(servicio.estado).toBe('error');
    await servicio.reintentar();
    expect(servicio.estado).toBe('en-vivo');
    expect(intentos).toBe(2);
  });
});

describe('TiempoReal (cableado en useNubeStore)', () => {
  let nube;
  /** Fábrica falsa: registra las instancias y su `alCambio`. */
  function fabricaFalsa() {
    const registro = { instancias: [] };
    const crear = (deps) => {
      const instancia = {
        deps,
        iniciado: 0,
        detenido: 0,
        async iniciar() {
          instancia.iniciado++;
          await deps.alEstado?.('conectando');
          await deps.alEstado?.('en-vivo');
        },
        async detener() {
          instancia.detenido++;
          await deps.alEstado?.('apagado');
        },
        async reintentar() {
          await instancia.iniciar();
        },
      };
      registro.instancias.push(instancia);
      return instancia;
    };
    return { registro, crear };
  }

  /** Cliente de nube falso: nada que subir ni bajar (pero cuenta las llamadas). */
  function clienteNubeFalso(registro) {
    return {
      empujar: async () => {
        registro.empujados++;
        return 0;
      },
      tirar: async () => {
        registro.tirados++;
        return [];
      },
    };
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    nube = useNubeStore();
  });

  afterEach(() => {
    nube.detenerTiempoReal();
    nube.detenerSyncFondo();
  });

  it('sin habilitar, setSesion no suscribe', () => {
    const { registro, crear } = fabricaFalsa();
    void crear;
    nube.setSesion('jefe@correo.com', 'google');
    expect(registro.instancias).toHaveLength(0);
    expect(nube.estadoTiempoReal).toBe('apagado');
  });

  it('sin sesión no suscribe; al entrar arranca solo', async () => {
    const { registro, crear } = fabricaFalsa();
    nube.iniciarTiempoReal({ crear });
    expect(registro.instancias).toHaveLength(0);
    nube.setSesion('jefe@correo.com', 'google');
    await flushPromises();
    expect(registro.instancias).toHaveLength(1);
    expect(registro.instancias[0].iniciado).toBe(1);
    expect(nube.estadoTiempoReal).toBe('en-vivo');
  });

  it('con sesión ya puesta, iniciarTiempoReal arranca de inmediato', async () => {
    const { registro, crear } = fabricaFalsa();
    nube.setSesion('jefe@correo.com', 'google');
    nube.iniciarTiempoReal({ crear });
    await flushPromises();
    expect(registro.instancias).toHaveLength(1);
    expect(nube.estadoTiempoReal).toBe('en-vivo');
  });

  it('al cerrar sesión se corta la suscripción', async () => {
    const { registro, crear } = fabricaFalsa();
    nube.iniciarTiempoReal({ crear });
    nube.setSesion('jefe@correo.com', 'google');
    await flushPromises();
    expect(nube.estadoTiempoReal).toBe('en-vivo');
    nube.setSesion(null);
    await flushPromises();
    expect(registro.instancias[0].detenido).toBe(1);
    expect(nube.estadoTiempoReal).toBe('apagado');
  });

  it('cada evento dispara el tirón corto con el cliente inyectado', async () => {
    const { registro, crear } = fabricaFalsa();
    const registroNube = { empujados: 0, tirados: 0 };
    const cliente = clienteNubeFalso(registroNube);
    nube.iniciarTiempoReal({ crear, cliente });
    nube.setSesion('jefe@correo.com', 'google');
    await flushPromises();
    expect(registro.instancias).toHaveLength(1);
    registro.instancias[0].deps.alCambio();
    await esperar(100);
    await flushPromises();
    // La vuelta corrió: con la base vacía no hay nada que empujar (la
    // primera subida solo llama a empujar si hay filas), pero sí tira.
    expect(registroNube.tirados).toBe(1);
    expect(nube.ultimaSync).not.toBeNull();
    expect(nube.sincronizando).toBe(false);
  });

  it('detenerTiempoReal sin instancia no falla y deja apagado', () => {
    nube.detenerTiempoReal();
    expect(nube.estadoTiempoReal).toBe('apagado');
  });

  it('sin fábrica inyectada importa el módulo real de forma perezosa y llega a en-vivo', async () => {
    const cliente = clienteFalso();
    nube.iniciarTiempoReal({ clienteSupabase: cliente });
    nube.setSesion('jefe@correo.com', 'google');
    await esperar(100);
    await flushPromises();
    expect(cliente.canales).toHaveLength(1);
    expect(cliente.canales[0].nombre).toBe('tp-tiempo-real');
    expect(nube.estadoTiempoReal).toBe('en-vivo');
  });
});
