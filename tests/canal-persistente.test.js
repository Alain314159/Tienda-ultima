/**
 * Canal persistente local (Lote A7): latido/presencia, empuje inmediato en
 * los dos sentidos (< 1 s), reconexión automática, emparejamiento
 * recordado + redescubrimiento, selector de camino y modo solo.
 *
 * Dos "dispositivos" (Dexie A/B) unidos por canales de memoria, como en
 * sync-enlace.test.js. El tiempo se mide de verdad (del cobro en A a la
 * fila visible en B), no con relojes falsos.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import {
  CanalPersistente,
  leerEmparejamientos,
  olvidarEmparejamiento,
  recordarEmparejamiento,
  retrasoReintento,
} from '../src/sync/canalPersistente';
import { elegirCamino, haceTiempo, textoIndicadorCamino, useRedTiendaStore } from '../src/stores/useRedTiendaStore';
import { useNubeStore } from '../src/stores/useNubeStore';
import SyncIndicador from '../src/components/SyncIndicador.vue';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const A = new TiendaProDB('CanalPersistenteA');
const B = new TiendaProDB('CanalPersistenteB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

/** Dos canales conectados entre sí; la entrega es diferida, como en la red. */
function parDeCanales() {
  const receptores = [[], []];
  const lado = (yo) => ({
    abierto: Promise.resolve(),
    enviar: (texto) => {
      setTimeout(() => {
        for (const f of receptores[1 - yo]) f(texto);
      }, 0);
    },
    alRecibir: (fn) => {
      receptores[yo].push(fn);
    },
    cerrar: () => undefined,
  });
  return { a: lado(0), b: lado(1) };
}

/** Par de anuncios locales (BroadcastChannel falso, mismo origen). */
function parAnuncio() {
  // `a` referencia a `b` en su postMessage y viceversa: se declaran
  // primero las dos variables y luego se asignan, para no usar `b`
  // antes de su definición (no-use-before-define).
  let a;
  let b;
  a = {
    onmessage: null,
    postMessage: (m) => {
      if (b.onmessage) b.onmessage(m);
    },
    close: () => undefined,
  };
  b = {
    onmessage: null,
    postMessage: (m) => {
      if (a.onmessage) a.onmessage(m);
    },
    close: () => undefined,
  };
  return [a, b];
}

function almacenMemoria() {
  const mapa = new Map();
  return {
    getItem: (k) => (mapa.has(k) ? mapa.get(k) : null),
    setItem: (k, v) => {
      mapa.set(k, v);
    },
    removeItem: (k) => {
      mapa.delete(k);
    },
  };
}

const OPCIONES = {
  latidoMs: 100,
  presenciaMs: 400,
  reintentoBaseMs: 50,
  reintentoMaxMs: 200,
  esperaConexionMs: 5000,
  anuncio: null,
};

function crearControlador(ctx, rol, abrirCanal, extras = {}) {
  return new CanalPersistente({
    ctx,
    nombre: rol === 'jefe' ? 'Jefe' : 'Ana',
    rol,
    ...(rol === 'empleado' ? { empleadoId: 'emp_ana' } : {}),
    abrirCanal,
    ...OPCIONES,
    ...extras,
  });
}

async function esperar(cond, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return cond();
}

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([limpiar(ctxA), limpiar(ctxB)]);
});
afterAll(async () => {
  await A.delete();
  await B.delete();
});

describe('emparejamiento recordado', () => {
  it('se guarda, se lee y se olvida; el segundo guarda no duplica', () => {
    const almacen = almacenMemoria();
    expect(leerEmparejamientos(almacen)).toEqual([]);
    recordarEmparejamiento(almacen, { remotoDispositivo: 'dev_zzz', remotoNombre: 'Ana', rolRemoto: 'empleado' });
    recordarEmparejamiento(almacen, {
      remotoDispositivo: 'dev_zzz',
      remotoNombre: 'Ana',
      rolRemoto: 'empleado',
      codigoSala: '123456',
    });
    recordarEmparejamiento(almacen, { remotoDispositivo: 'dev_yyy', remotoNombre: 'Luis', rolRemoto: 'empleado' });
    const lista = leerEmparejamientos(almacen);
    expect(lista).toHaveLength(2);
    expect(lista.find((r) => r.remotoDispositivo === 'dev_zzz')?.codigoSala).toBe('123456');
    olvidarEmparejamiento(almacen, 'dev_zzz');
    expect(leerEmparejamientos(almacen).map((r) => r.remotoDispositivo)).toEqual(['dev_yyy']);
  });

  it('ignora registros rotos en vez de romper el arranque', () => {
    const almacen = almacenMemoria();
    almacen.setItem('tp-canal-persistente', 'no-json{');
    expect(leerEmparejamientos(almacen)).toEqual([]);
    almacen.setItem('tp-canal-persistente', JSON.stringify([{ remotoNombre: 'sin id' }, null]));
    expect(leerEmparejamientos(almacen)).toEqual([]);
  });
});

describe('reconexión y selector', () => {
  it('backoff 1 s, 2 s, 4 s… con tope de 30 s', () => {
    expect([1, 2, 3, 4, 5, 6, 10].map((i) => retrasoReintento(i))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
  });

  it('elegirCamino: local manda; si no, nube con sesión; si no, offline', () => {
    expect(elegirCamino({ local: true, online: true, sesionNube: true })).toBe('local');
    expect(elegirCamino({ local: true, online: false, sesionNube: false })).toBe('local');
    expect(elegirCamino({ local: false, online: true, sesionNube: true })).toBe('nube');
    expect(elegirCamino({ local: false, online: true, sesionNube: false })).toBe('offline');
    expect(elegirCamino({ local: false, online: false, sesionNube: true })).toBe('offline');
  });

  it('textoIndicadorCamino: los tres textos del diseño §3.4', () => {
    expect(textoIndicadorCamino('local', 2, null, 0)).toBe('En red local · 2 empleados');
    expect(textoIndicadorCamino('local', 1, null, 0)).toBe('En red local · 1 empleado');
    // Pieza 11: fecha llana con día, no «hace 2 min» sin fecha.
    const ahora = new Date(2026, 11, 23, 10, 34).getTime();
    const hace2min = new Date(2026, 11, 23, 10, 32).toISOString();
    expect(textoIndicadorCamino('nube', 0, hace2min, 0, ahora)).toBe('Por nube · al día · hoy 10:32');
    expect(textoIndicadorCamino('nube', 0, null, 0)).toBe('Por nube · sin sync aún');
    expect(textoIndicadorCamino('offline', 0, null, 3)).toBe('Sin conexión · 3 cambios en cola');
    expect(textoIndicadorCamino('offline', 0, null, 1)).toBe('Sin conexión · 1 cambio en cola');
    expect(haceTiempo(null)).toBe('nunca');
    expect(haceTiempo(new Date(ahora).toISOString(), ahora)).toBe('ahora mismo');
  });

  it('modo solo: sin empleados no se crea ningún canal', async () => {
    const red = useRedTiendaStore();
    let fabricaLlamada = false;
    const resultado = await red.iniciar({
      abrirCanal: async () => {
        fabricaLlamada = true;
        throw new Error('no-debe-llamarse');
      },
    });
    expect(resultado).toBe('sin-equipo');
    expect(red.hayEquipo).toBe(false);
    expect(red.estado).toBe('apagado');
    expect(red.textoIndicador).toBeNull();
    expect(fabricaLlamada).toBe(false);
    red.detener();
  });
});

describe('canal persistente entre dos teléfonos', () => {
  it('mutuo: la venta del empleado llega al jefe y el precio del jefe al empleado', async () => {
    const par = parDeCanales();
    const jefe = crearControlador(ctxA, 'jefe', async () => par.a);
    const empleado = crearControlador(ctxB, 'empleado', async () => par.b);
    jefe.iniciar();
    empleado.iniciar();
    try {
      expect(await esperar(() => jefe.estado === 'conectado' && empleado.estado === 'conectado')).toBe(true);
      expect(
        await esperar(() => jefe.remoto?.dispositivo === 'dev_zzz' && empleado.remoto?.dispositivo === 'dev_aaa')
      ).toBe(true);

      // Empleado vende → jefe lo ve (empuje inmediato, < 1 s). La venta
      // es coherente: el motor descarta ventas con total distinto de la
      // suma de ítems («total incoherente con los ítems»).
      const t0 = Date.now();
      await B.ventas.put({
        id: 'v1',
        fecha: '2026-12-07',
        items: [{ productoId: 'p1', nombre: 'Arroz', precio: 500, cantidad: 1, costo: 400 }],
        total: 500,
        ganancia: 100,
        vendedor: 'Ana',
      });
      expect(await esperar(() => A.ventas.get('v1').then((v) => !!v))).toBe(true);
      const idaMs = Date.now() - t0;
      expect(idaMs).toBeLessThan(1000);
      expect((await A.ventas.get('v1')).vendedor).toBe('Ana');

      // Jefe cambia un precio → empleado lo ve (el canal es de dos direcciones).
      const t1 = Date.now();
      await A.productos.put({ id: 'p1', nombre: 'Arroz', precio: 120 });
      expect(await esperar(() => B.productos.get('p1').then((p) => p?.precio === 120))).toBe(true);
      expect(Date.now() - t1).toBeLessThan(1000);
    } finally {
      jefe.detener();
      empleado.detener();
    }
  });

  it('al cobrar, el cambio se empuja solo sin tocar nada (gancho en cambios)', async () => {
    const par = parDeCanales();
    const jefe = crearControlador(ctxA, 'jefe', async () => par.a);
    const empleado = crearControlador(ctxB, 'empleado', async () => par.b);
    jefe.iniciar();
    empleado.iniciar();
    try {
      expect(await esperar(() => jefe.estado === 'conectado' && empleado.estado === 'conectado')).toBe(true);
      // Sin empuje manual: la escritura local dispara el envío sola.
      await B.productos.put({ id: 'p9', nombre: 'Frijoles', precio: 10 });
      expect(await esperar(() => A.productos.get('p9').then((p) => !!p), 2000)).toBe(true);
    } finally {
      jefe.detener();
      empleado.detener();
    }
  });

  it('la latencia del empuje confirmado queda registrada y es < 1 s', async () => {
    const par = parDeCanales();
    const jefe = crearControlador(ctxA, 'jefe', async () => par.a);
    const empleado = crearControlador(ctxB, 'empleado', async () => par.b);
    jefe.iniciar();
    empleado.iniciar();
    try {
      expect(await esperar(() => jefe.estado === 'conectado' && empleado.estado === 'conectado')).toBe(true);
      await A.productos.put({ id: 'p5', nombre: 'Azúcar', precio: 10 });
      // El producto está en A (jefe): el empuje sale del jefe.
      await jefe.empujarCambiosPendientes();
      expect(await esperar(() => B.productos.get('p5').then((p) => !!p))).toBe(true);
      expect(await esperar(() => jefe.ultimaLatenciaMs !== null)).toBe(true);
      expect(jefe.ultimaLatenciaMs).toBeLessThan(1000);
    } finally {
      jefe.detener();
      empleado.detener();
    }
  });

  it('un mensaje roto no tumba el canal: el siguiente empuje sigue llegando', async () => {
    const par = parDeCanales();
    const jefe = crearControlador(ctxA, 'jefe', async () => par.a);
    const empleado = crearControlador(ctxB, 'empleado', async () => par.b);
    jefe.iniciar();
    empleado.iniciar();
    try {
      expect(await esperar(() => jefe.estado === 'conectado' && empleado.estado === 'conectado')).toBe(true);
      par.a.enviar('esto-no-es-json');
      par.a.enviar(JSON.stringify({ t: 'mensaje-que-no-existe' }));
      await B.productos.put({ id: 'p7', nombre: 'Café', precio: 10 });
      expect(await esperar(() => A.productos.get('p7').then((p) => !!p), 2000)).toBe(true);
      expect(jefe.estado).toBe('conectado');
    } finally {
      jefe.detener();
      empleado.detener();
    }
  });

  it('presencia: si el empleado se apaga, el jefe lo pierde y reintenta solo', async () => {
    const par = parDeCanales();
    let jefePuede = true;
    const jefe = crearControlador(ctxA, 'jefe', async () => {
      if (!jefePuede) throw new Error('sin-red-local');
      return par.a;
    });
    const empleado = crearControlador(ctxB, 'empleado', async () => par.b);
    jefe.iniciar();
    empleado.iniciar();
    try {
      expect(await esperar(() => jefe.remoto?.dispositivo === 'dev_zzz')).toBe(true);
      // El empleado se apaga sin avisar: deja de latir. El jefe ya no
      // puede reabrir (red caída en la prueba) y se queda reintentando.
      empleado.detener();
      jefePuede = false;
      expect(await esperar(() => jefe.remoto === null && jefe.estado === 'reconectando', 3000)).toBe(true);
    } finally {
      jefe.detener();
      empleado.detener();
    }
  });

  it('reconexión: tras dos intentos fallidos, el canal vuelve solo', async () => {
    const par = parDeCanales();
    let fallosJefe = 0;
    let fallosEmpleado = 0;
    const jefe = crearControlador(ctxA, 'jefe', async () => {
      fallosJefe++;
      if (fallosJefe <= 2) throw new Error('sin-red-local');
      return par.a;
    });
    const empleado = crearControlador(ctxB, 'empleado', async () => {
      fallosEmpleado++;
      if (fallosEmpleado <= 2) throw new Error('sin-red-local');
      return par.b;
    });
    jefe.iniciar();
    empleado.iniciar();
    try {
      expect(await esperar(() => jefe.estado === 'conectado' && empleado.estado === 'conectado', 5000)).toBe(true);
      expect(fallosJefe).toBeGreaterThanOrEqual(3);
      expect(await esperar(() => jefe.remoto?.dispositivo === 'dev_zzz')).toBe(true);
    } finally {
      jefe.detener();
      empleado.detener();
    }
  });

  it('sin-senal: sin código de sala no hay reintento en bucle, queda en sin-red', async () => {
    let llamadas = 0;
    const jefe = crearControlador(ctxA, 'jefe', async () => {
      llamadas++;
      throw new Error('sin-senal');
    });
    jefe.iniciar();
    try {
      expect(await esperar(() => jefe.estado === 'sin-red')).toBe(true);
      await new Promise((r) => setTimeout(r, 400));
      expect(llamadas).toBe(1);
    } finally {
      jefe.detener();
    }
  });

  it('redescubrimiento: el empleado oye el anuncio del jefe y reintenta', async () => {
    const [anuncioJefe, anuncioEmpleado] = parAnuncio();
    const par = parDeCanales();
    const jefe = crearControlador(ctxA, 'jefe', async () => par.a, { anuncio: anuncioJefe });
    // El empleado no puede reabrir solo hasta que el jefe anuncie: su
    // fábrica falla con 'sin-senal' y queda en sin-red.
    let permitir = false;
    const empleado = crearControlador(
      ctxB,
      'empleado',
      async () => {
        if (!permitir) throw new Error('sin-senal');
        return par.b;
      },
      {
        anuncio: anuncioEmpleado,
        almacen: (() => {
          const m = almacenMemoria();
          recordarEmparejamiento(m, { remotoDispositivo: 'dev_aaa', remotoNombre: 'Jefe', rolRemoto: 'jefe' });
          return m;
        })(),
      }
    );
    jefe.iniciar();
    empleado.iniciar();
    try {
      expect(await esperar(() => jefe.estado === 'conectado')).toBe(true);
      expect(await esperar(() => empleado.estado === 'sin-red')).toBe(true);
      // El jefe anuncia en cada latido; al oírlo, el empleado reintenta.
      permitir = true;
      expect(await esperar(() => empleado.estado === 'conectado', 5000)).toBe(true);
      expect(await esperar(() => empleado.remoto?.dispositivo === 'dev_aaa')).toBe(true);
    } finally {
      jefe.detener();
      empleado.detener();
    }
  });
});

describe('indicador por camino', () => {
  function montarIndicador() {
    return mount(SyncIndicador, { props: { online: true } });
  }

  it('modo solo: sin equipo, el indicador sigue siendo el de siempre', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await nube.marcarExito();
    const w = montarIndicador();
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('al-dia');
    expect(w.text()).toContain('Al día');
  });

  it('con equipo y canal local: «En red local · 1 empleado» en verde', async () => {
    const red = useRedTiendaStore();
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    red.hayEquipo = true;
    red.presencia = {
      emp_ana: {
        empleadoId: 'emp_ana',
        nombre: 'Ana',
        camino: 'local',
        ultimoContacto: new Date().toISOString(),
        dispositivo: 'dev_zzz',
        conectadoLocal: true,
      },
    };
    const w = montarIndicador();
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('camino-local');
    expect(w.text()).toContain('En red local · 1 empleado');
    expect(w.classes()).toContain('sync-ok');
  });

  it('con equipo y sin local: la cola sigue mandando («N en cola») como en A5', async () => {
    const red = useRedTiendaStore();
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.ventasEnCola = 3;
    red.hayEquipo = true;
    red.presencia = {};
    const w = montarIndicador();
    await flushPromises();
    expect(w.text()).toContain('3 en cola');
  });
});
