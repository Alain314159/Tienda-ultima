/**
 * Tests de autenticación de emparejamiento WiFi (1.7).
 *
 * El creador del enlace muestra un código de 6 dígitos; quien se une debe
 * escribirlo. Sin el código (o con uno incorrecto) no se intercambia ningún
 * dato: la sesión se rechaza antes del primer `hola`.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarPorCanal } from '../src/sync/enlace';
import { generarCodigoEmparejamiento } from '../src/sync/webrtc';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const A = new TiendaProDB('WifiAuthA');
const B = new TiendaProDB('WifiAuthB');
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
    cerrar: () => {},
  });
  return { a: lado(0), b: lado(1) };
}

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(() => Promise.all([limpiar(ctxA), limpiar(ctxB)]));
afterAll(async () => {
  await A.delete();
  await B.delete();
});

describe('generarCodigoEmparejamiento', () => {
  it('genera 6 dígitos (100000–999999) y varía entre llamadas', () => {
    const codigos = new Set(Array.from({ length: 20 }, () => generarCodigoEmparejamiento()));
    for (const c of codigos) expect(c).toMatch(/^[1-9]\d{5}$/);
    expect(codigos.size).toBeGreaterThan(10);
  });
});

describe('límite de intentos de emparejamiento (P1-B)', () => {
  async function huella(texto) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Cola de mensajes recibidos en un lado del par, con espera por tipo. */
  function buzon(lado) {
    const mensajes = [];
    const esperas = [];
    lado.alRecibir((texto) => {
      const m = JSON.parse(texto);
      mensajes.push(m);
      for (let i = esperas.length - 1; i >= 0; i--) {
        if (esperas[i].tipo === m.t) {
          esperas.splice(i, 1)[0].resolver(m);
        }
      }
    });
    return {
      esperar(tipo, ms = 5000) {
        const ya = mensajes.find((m) => m.t === tipo);
        if (ya) return Promise.resolve(ya);
        return new Promise((resolver, rechazar) => {
          const tope = setTimeout(() => rechazar(new Error('sin mensaje ' + tipo)), ms);
          esperas.push({
            tipo,
            resolver: (m) => {
              clearTimeout(tope);
              resolver(m);
            },
          });
        });
      },
    };
  }

  it('tras 3 códigos incorrectos el creador corta con codigo-emparejamiento-bloqueado', async () => {
    const { a, b } = parDeCanales();
    const demoras = [];
    const sesion = sincronizarPorCanal(ctxA, a, {
      auth: { esperado: '123456' },
      esperarAuth: async (ms) => {
        demoras.push(ms);
      },
      sinActividadMs: 10000,
    });
    const buz = buzon(b);
    for (const codigo of ['111111', '222222', '333333']) {
      b.enviar(JSON.stringify({ t: 'auth', prueba: await huella(codigo) }));
      await buz.esperar('auth-no');
    }
    await expect(sesion).rejects.toThrow('codigo-emparejamiento-bloqueado');
    // Espera creciente antes de cada respuesta: 1 s, 2 s, 4 s.
    expect(demoras).toEqual([1000, 2000, 4000]);
  });

  it('el código correcto al segundo intento funciona (flujo feliz intacto)', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const { a, b } = parDeCanales();
    const demoras = [];
    const sesionCreador = sincronizarPorCanal(ctxA, a, {
      auth: { esperado: '123456' },
      esperarAuth: async (ms) => {
        demoras.push(ms);
      },
      sinActividadMs: 10000,
    });
    const buz = buzon(b);
    b.enviar(JSON.stringify({ t: 'auth', prueba: await huella('999999') }));
    await buz.esperar('auth-no');
    const sesionUnion = sincronizarPorCanal(ctxB, b, {
      auth: { enviar: '123456' },
      sinActividadMs: 10000,
    });
    const [ra, rb] = await Promise.all([sesionCreador, sesionUnion]);
    expect(rb.aplicados).toBe(1);
    expect(ra.enviado).toBe(1);
    expect(await B.productos.count()).toBe(1);
    expect(demoras).toEqual([1000]);
  });
});

describe('sincronizarPorCanal con autenticación', () => {
  it('con el código correcto la sync funciona igual que antes', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const { a, b } = parDeCanales();
    const codigo = '123456';
    const [ra, rb] = await Promise.all([
      sincronizarPorCanal(ctxA, a, { auth: { esperado: codigo } }),
      sincronizarPorCanal(ctxB, b, { auth: { enviar: codigo } }),
    ]);
    expect(rb.aplicados).toBe(1);
    expect(ra.enviado).toBe(1);
    expect(await B.productos.count()).toBe(1);
  });

  it('con el código incorrecto no viaja ningún dato y la sesión falla', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const { a, b } = parDeCanales();
    await expect(
      Promise.all([
        // El tiempo de inactividad debe superar la espera mínima entre
        // intentos (1 s, P1-B): si no, el que se une da el tiempo por
        // agotado antes de que llegue el `auth-no`.
        sincronizarPorCanal(ctxA, a, { auth: { esperado: '123456' }, sinActividadMs: 5000 }),
        sincronizarPorCanal(ctxB, b, { auth: { enviar: '999999' }, sinActividadMs: 5000 }),
      ])
    ).rejects.toThrow('codigo-emparejamiento-incorrecto');
    expect(await B.productos.count()).toBe(0);
    expect(await A.productos.count()).toBe(1);
  });

  it('si un lado no se autentica, el otro no le envía nada', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const { a, b } = parDeCanales();
    // B (sin auth) saluda directamente; A (creador) lo ignora hasta autenticar
    // y la sesión muere por tiempo agotado sin intercambiar datos.
    await expect(
      Promise.all([
        sincronizarPorCanal(ctxA, a, { auth: { esperado: '123456' }, sinActividadMs: 300, esperaConexionMs: 300 }),
        sincronizarPorCanal(ctxB, b, { sinActividadMs: 300, esperaConexionMs: 300 }),
      ])
    ).rejects.toThrow();
    expect(await B.productos.count()).toBe(0);
  });
});

describe('autenticación mutua: el creador también demuestra el código', () => {
  /** Buzón que graba todo lo recibido en un lado del par. */
  function grabadora(lado) {
    const mensajes = [];
    const esperas = [];
    lado.alRecibir((texto) => {
      const m = JSON.parse(texto);
      mensajes.push(m);
      for (let i = esperas.length - 1; i >= 0; i--) {
        if (esperas[i].tipo === m.t) esperas.splice(i, 1)[0].resolver(m);
      }
    });
    return {
      mensajes,
      esperar(tipo, ms = 5000) {
        const ya = mensajes.find((m) => m.t === tipo);
        if (ya) return Promise.resolve(ya);
        return new Promise((resolver, rechazar) => {
          const tope = setTimeout(() => rechazar(new Error('sin mensaje ' + tipo)), ms);
          esperas.push({
            tipo,
            resolver: (m) => {
              clearTimeout(tope);
              resolver(m);
            },
          });
        });
      },
      esperarPrimero(ms = 5000) {
        if (mensajes.length) return Promise.resolve(mensajes[0]);
        return new Promise((resolver, rechazar) => {
          const tope = setTimeout(() => rechazar(new Error('sin mensajes')), ms);
          esperas.push({
            tipo: '__primero__',
            resolver: (m) => {
              clearTimeout(tope);
              resolver(m);
            },
          });
          // El primer mensaje que llegue resuelve también esta espera.
          const revisar = setInterval(() => {
            if (mensajes.length) {
              clearInterval(revisar);
              clearTimeout(tope);
              resolver(mensajes[0]);
            }
          }, 5);
        });
      },
    };
  }

  it('un falso creador que dice auth-ok sin demostrar el código no se lleva el estado', async () => {
    await B.productos.put({ id: 'p-secreto', nombre: 'Secreto', precio: 99 });
    const { a, b } = parDeCanales();
    const atacante = grabadora(a);
    const sesionUnion = sincronizarPorCanal(ctxB, b, {
      auth: { enviar: '123456' },
      sinActividadMs: 600,
      esperaConexionMs: 600,
    });
    // El atacante (falso creador) no conoce el código: aprueba a ciegas,
    // saluda y pide el estado completo, como hacía el protocolo de un sentido.
    await atacante.esperarPrimero();
    a.enviar(JSON.stringify({ t: 'auth-ok' }));
    a.enviar(JSON.stringify({ t: 'hola', dispositivo: 'dev_atacante' }));
    a.enviar(JSON.stringify({ t: 'pide', desde: -1 }));
    await expect(sesionUnion).rejects.toThrow('tiempo-agotado');
    const tipos = atacante.mensajes.map((m) => m.t);
    expect(tipos).not.toContain('hola');
    expect(tipos).not.toContain('cab');
    expect(tipos).not.toContain('lote');
    // Quien se une tampoco filtra material del código antes de que el
    // creador demuestre conocerlo: ni el código ni su huella SHA-256
    // (900.000 códigos se prueban offline en menos de un segundo).
    const huellaCodigo = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('123456')))]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('');
    const crudo = JSON.stringify(atacante.mensajes);
    expect(crudo).not.toContain('123456');
    expect(crudo).not.toContain(huellaCodigo);
    expect(atacante.mensajes.every((m) => !('prueba' in m))).toBe(true);
  });

  it('una prueba de creador inventada corta la sesión sin enviar datos', async () => {
    await B.productos.put({ id: 'p-secreto', nombre: 'Secreto', precio: 99 });
    const { a, b } = parDeCanales();
    const atacante = grabadora(a);
    const sesionUnion = sincronizarPorCanal(ctxB, b, {
      auth: { enviar: '123456' },
      sinActividadMs: 5000,
    });
    await atacante.esperarPrimero();
    a.enviar(JSON.stringify({ t: 'auth', v: 2, reto: 'ab'.repeat(16), prueba: '00'.repeat(32) }));
    a.enviar(JSON.stringify({ t: 'hola', dispositivo: 'dev_atacante' }));
    a.enviar(JSON.stringify({ t: 'pide', desde: -1 }));
    await expect(sesionUnion).rejects.toThrow('codigo-emparejamiento-incorrecto');
    const tipos = atacante.mensajes.map((m) => m.t);
    expect(tipos).not.toContain('hola');
    expect(tipos).not.toContain('lote');
  });

  it('la prueba del creador de una sesión no vale en otra (reto nuevo)', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const codigo = '123456';
    // Sesión real: se graba la prueba que el creador envió a quien se unió.
    const primero = parDeCanales();
    const grabada = grabadora(primero.b);
    await Promise.all([
      sincronizarPorCanal(ctxA, primero.a, { auth: { esperado: codigo } }),
      sincronizarPorCanal(ctxB, primero.b, { auth: { enviar: codigo } }),
    ]);
    const pruebaCreador = grabada.mensajes.find((m) => m.t === 'auth' && m.prueba);
    expect(pruebaCreador).toBeTruthy();
    // Segunda sesión: un falso creador repite esa prueba tal cual. El reto
    // de quien se une es nuevo, así que la prueba repetida no verifica.
    const segundo = parDeCanales();
    const atacante = grabadora(segundo.a);
    const sesionUnion = sincronizarPorCanal(ctxB, segundo.b, {
      auth: { enviar: codigo },
      sinActividadMs: 5000,
    });
    await atacante.esperarPrimero();
    segundo.a.enviar(JSON.stringify(pruebaCreador));
    segundo.a.enviar(JSON.stringify({ t: 'hola', dispositivo: 'dev_atacante' }));
    segundo.a.enviar(JSON.stringify({ t: 'pide', desde: -1 }));
    await expect(sesionUnion).rejects.toThrow('codigo-emparejamiento-incorrecto');
    expect(atacante.mensajes.map((m) => m.t)).not.toContain('lote');
  }, 60000);

  it('código incorrecto: quien se une corta, el creador cuenta el fallo y acepta el reintento', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const { a, b } = parDeCanales();
    const fallos = [];
    const sesionCreador = sincronizarPorCanal(ctxA, a, {
      auth: { esperado: '123456', alFalloAuth: (n) => fallos.push(n) },
      esperarAuth: async () => {},
      sinActividadMs: 10000,
    });
    await expect(sincronizarPorCanal(ctxB, b, { auth: { enviar: '999999' }, sinActividadMs: 10000 })).rejects.toThrow(
      'codigo-emparejamiento-incorrecto'
    );
    expect(await B.productos.count()).toBe(0);
    // El fallo llega al creador (para el límite de intentos) y el mismo
    // canal acepta el reintento con el código correcto.
    const fin = Date.now() + 5000;
    while (!fallos.length && Date.now() < fin) await new Promise((r) => setTimeout(r, 10));
    expect(fallos).toEqual([1]);
    const [ra, rb] = await Promise.all([
      sesionCreador,
      sincronizarPorCanal(ctxB, b, { auth: { enviar: '123456' }, sinActividadMs: 10000 }),
    ]);
    expect(rb.aplicados).toBe(1);
    expect(ra.enviado).toBe(1);
    expect(await B.productos.count()).toBe(1);
  }, 60000);

  it('reflejar la prueba del creador como prueba de unión no autentica', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const { a, b } = parDeCanales();
    const atacante = grabadora(b);
    const sesionCreador = sincronizarPorCanal(ctxA, a, {
      auth: { esperado: '123456' },
      esperarAuth: async () => {},
      sinActividadMs: 400,
      esperaConexionMs: 400,
    });
    // El atacante abre el reto sin conocer el código y devuelve la
    // prueba del creador tal cual, como si fuera la suya.
    b.enviar(JSON.stringify({ t: 'auth-reto', v: 2, sal: 'cd'.repeat(16), reto: 'ef'.repeat(16) }));
    const pruebaCreador = await atacante.esperar('auth');
    expect(pruebaCreador.prueba).toBeTruthy();
    b.enviar(JSON.stringify({ t: 'auth', v: 2, prueba: pruebaCreador.prueba }));
    await atacante.esperar('auth-no');
    expect(atacante.mensajes.map((m) => m.t)).not.toContain('auth-ok');
    expect(atacante.mensajes.map((m) => m.t)).not.toContain('lote');
    await expect(sesionCreador).rejects.toThrow('codigo-emparejamiento-incorrecto');
  });

  it('compatibilidad: un teléfono viejo que se une con la huella de siempre sigue entrando', async () => {
    const { a, b } = parDeCanales();
    const viejo = grabadora(b);
    const sesionCreador = sincronizarPorCanal(ctxA, a, {
      auth: { esperado: '123456' },
      sinActividadMs: 400,
      esperaConexionMs: 400,
    });
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('123456'));
    const huella = [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, '0')).join('');
    b.enviar(JSON.stringify({ t: 'auth', prueba: huella }));
    await viejo.esperar('auth-ok');
    await viejo.esperar('hola');
    await expect(sesionCreador).rejects.toThrow('tiempo-agotado');
  });
});
