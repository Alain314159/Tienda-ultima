/**
 * Tests del estado completo paginado (P2-B):
 * obtenerPaginaEstadoCompleto / iterarEstadoCompleto / contarEstadoCompleto
 * (src/sync/motor.ts) y de su uso en los transportes (nube reanudable,
 * WiFi por páginas).
 *
 * Contrato: las páginas, en orden, son EXACTAMENTE el estado completo
 * (mismo contenido, mismo orden, sin pérdidas ni duplicados), un cursor
 * guardado a mitad retoma sin reenviar lo ya enviado, y el receptor
 * acaba con los mismos datos tanto si llegan de una vez como por páginas.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import {
  aplicarRemotas,
  contarEstadoCompleto,
  iterarEstadoCompleto,
  obtenerEstadoCompleto,
  obtenerPaginaEstadoCompleto,
} from '../src/sync/motor';
import { sincronizarNube, CLAVE_ENVIADO, CLAVE_ESTADO_COMPLETO, LOTE_NUBE } from '../src/sync/nube';
import { sincronizarPorCanal, cursorDe } from '../src/sync/enlace';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const A = new TiendaProDB('SyncPaginadoA');
const B = new TiendaProDB('SyncPaginadoB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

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

const claveFila = (f) => f.tabla + '\u0000' + f.id;

/** Siembra variada: varias tablas, filas con y sin seguimiento, y lápidas. */
async function sembrarVariado() {
  for (let i = 0; i < 25; i++) {
    await A.productos.put({ id: 'p' + String(i).padStart(2, '0'), nombre: 'Prod ' + i, precio: 10 });
  }
  for (let i = 0; i < 12; i++) {
    await A.ventas.put({
      id: 'v' + String(i).padStart(2, '0'),
      fecha: '2026-11-24',
      // Venta válida para validarFilaRemota (P1-B): total = suma de
      // precio*cantidad y ganancia = suma de ganancia de los ítems.
      items: [{ productoId: 'p00', nombre: 'Prod 0', cantidad: 1, precio: i, costo: i, ganancia: 0 }],
      total: i,
      ganancia: 0,
    });
  }
  for (let i = 0; i < 8; i++) {
    await A.gastos.put({
      id: 'g' + String(i).padStart(2, '0'),
      fecha: '2026-11-24',
      monto: i + 1,
      categoria: 'otros',
      concepto: 'Gasto',
    });
  }
  // Fila anterior al seguimiento (marca 0).
  await ctxA.seg.sinRegistrar(() => A.productos.put({ id: 'p_vieja', nombre: 'Vieja', precio: 10 }));
  // Lápidas: 5 borrados (2 de ellos se recrean después: no son lápidas).
  for (let i = 0; i < 5; i++) {
    await A.productos.put({ id: 'p_bor' + i, nombre: 'Borrado ' + i, precio: 10 });
  }
  for (let i = 0; i < 5; i++) await A.productos.delete('p_bor' + i);
  await A.productos.put({ id: 'p_bor0', nombre: 'Recreado 0', precio: 10 });
  await A.productos.put({ id: 'p_bor1', nombre: 'Recreado 1', precio: 10 });
}

async function paginarTodo(ctx, tamLote) {
  const paginas = [];
  for await (const pagina of iterarEstadoCompleto(ctx, tamLote)) paginas.push(pagina);
  return paginas;
}

describe('estado completo paginado (motor)', () => {
  it('las páginas en orden son exactamente el estado completo, sin duplicados', async () => {
    await sembrarVariado();
    const completo = await obtenerEstadoCompleto(ctxA);
    expect(completo.length).toBeGreaterThan(40);

    const paginas = await paginarTodo(ctxA, 7);
    expect(paginas.every((p) => p.length > 0 && p.length <= 7)).toBe(true);
    const paginado = paginas.flat();
    expect(paginado).toEqual(completo);
    // Sin duplicados: una fila (tabla+id) aparece una sola vez.
    expect(new Set(paginado.map(claveFila)).size).toBe(paginado.length);
  });

  it('con lote 1 también: cada fila es una página, mismo orden', async () => {
    await sembrarVariado();
    const completo = await obtenerEstadoCompleto(ctxA);
    const paginado = (await paginarTodo(ctxA, 1)).flat();
    expect(paginado).toEqual(completo);
  });

  it('un total múltiplo exacto del lote termina sin páginas vacías ni pérdidas', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    await A.productos.put({ id: 'p2', nombre: 'Dos', precio: 10 });
    const paginas = await paginarTodo(ctxA, 2);
    expect(paginas).toHaveLength(1);
    expect(paginas[0]).toHaveLength(2);
    expect((await paginarTodo(ctxA, 1)).flat()).toHaveLength(2);
  });

  it('un cursor guardado a mitad retoma sin reenviar ni saltarse nada', async () => {
    await sembrarVariado();
    const completo = await obtenerEstadoCompleto(ctxA);

    // Tres páginas y guardo el cursor.
    let cursor = null;
    const primeras = [];
    for (let i = 0; i < 3; i++) {
      const pagina = await obtenerPaginaEstadoCompleto(ctxA, cursor, 7);
      primeras.push(...pagina.filas);
      cursor = pagina.siguiente;
      expect(cursor).not.toBeNull();
    }
    // Retomo con un cursor nuevo (como haría otro proceso): el resto.
    const resto = [];
    let cur = cursor;
    while (cur) {
      const pagina = await obtenerPaginaEstadoCompleto(ctxA, cur, 7);
      resto.push(...pagina.filas);
      cur = pagina.siguiente;
    }
    expect([...primeras, ...resto]).toEqual(completo);
    expect(new Set([...primeras, ...resto].map(claveFila)).size).toBe(completo.length);
  });

  it('un cursor inválido o corrupto empieza de cero (no se salta filas)', async () => {
    await sembrarVariado();
    const completo = await obtenerEstadoCompleto(ctxA);
    const paginas = [];
    let cur = { tabla: 99, ultimoId: 'zzz', lapidas: true, ultimoCambioId: -5 };
    for (;;) {
      const pagina = await obtenerPaginaEstadoCompleto(ctxA, cur, 7);
      paginas.push(...pagina.filas);
      cur = pagina.siguiente;
      if (!cur) break;
    }
    expect(paginas).toEqual(completo);
  });

  it('las lápidas viajan al final, solo las vigentes, en orden de cambios', async () => {
    await sembrarVariado();
    const paginado = (await paginarTodo(ctxA, 7)).flat();
    const lapidas = paginado.filter((f) => f.borrado);
    // 5 borrados menos 2 recreados = 3 lápidas.
    expect(lapidas.map((f) => f.id).sort()).toEqual(['p_bor2', 'p_bor3', 'p_bor4']);
    // Van después de todas las vivas.
    const primeraLapida = paginado.findIndex((f) => f.borrado);
    expect(paginado.slice(0, primeraLapida).every((f) => !f.borrado)).toBe(true);
    // Y el estado completo dice lo mismo.
    const completo = await obtenerEstadoCompleto(ctxA);
    expect(
      completo
        .filter((f) => f.borrado)
        .map((f) => f.id)
        .sort()
    ).toEqual(['p_bor2', 'p_bor3', 'p_bor4']);
  });

  it('con la base vacía no hay páginas y el conteo es 0', async () => {
    expect((await paginarTodo(ctxA, 7)).flat()).toEqual([]);
    expect(await obtenerEstadoCompleto(ctxA)).toEqual([]);
    expect(await contarEstadoCompleto(ctxA)).toBe(0);
  });

  it('contarEstadoCompleto coincide con el total (vivas + lápidas)', async () => {
    await sembrarVariado();
    const completo = await obtenerEstadoCompleto(ctxA);
    expect(await contarEstadoCompleto(ctxA)).toBe(completo.length);
  });

  it('aplicar por páginas converge al mismo estado que aplicar de una vez', async () => {
    await sembrarVariado();
    const paginas = await paginarTodo(ctxA, 7);
    let aplicados = 0;
    for (const pagina of paginas) {
      const r = await aplicarRemotas(ctxB, pagina, 'prueba');
      aplicados += r.aplicados;
    }
    const estadoA = await obtenerEstadoCompleto(ctxA);
    const estadoB = await obtenerEstadoCompleto(ctxB);
    expect(estadoB).toEqual(estadoA);
    expect(aplicados).toBe(estadoA.filter((f) => !f.borrado).length);
    expect(await B.productos.count()).toBe(25 + 1 + 2); // 25 + vieja + 2 recreados
    expect(await B.ventas.count()).toBe(12);
    expect(await B.productos.get('p_bor2')).toBeUndefined();
  });
});

// ============================================================
// Nube reanudable
// ============================================================

/** Nube en memoria con la misma regla que el SQL: gana (ts, dispositivo) mayor. */
function nubeFalsa() {
  const porCuenta = new Map();
  let version = 0;
  const filasDe = (cuenta) => {
    if (!porCuenta.has(cuenta)) porCuenta.set(cuenta, new Map());
    return porCuenta.get(cuenta);
  };
  return {
    reset: () => porCuenta.clear(),
    para(cuenta) {
      return {
        async empujar(lote) {
          let aceptadas = 0;
          for (const f of lote) {
            const m = filasDe(cuenta);
            const actual = m.get(f.tabla + '|' + f.id);
            const gana = !actual || f.ts > actual.ts || (f.ts === actual.ts && f.dispositivo > actual.dispositivo);
            if (gana) {
              m.set(f.tabla + '|' + f.id, { ...f, version: ++version });
              aceptadas++;
            }
          }
          return aceptadas;
        },
        async tirar(desde) {
          return [...filasDe(cuenta).values()].filter((f) => f.version > desde).sort((a, b) => a.version - b.version);
        },
      };
    },
  };
}

describe('primera subida a la nube: paginada y reanudable', () => {
  it('una subida interrumpida a mitad retoma sin reenviar lo ya subido', async () => {
    const nube = nubeFalsa();
    const clienteBase = nube.para('cuenta-1');
    // 550 productos: 2 páginas de LOTE_NUBE (500 + 50).
    expect(LOTE_NUBE).toBe(500);
    for (let i = 0; i < 550; i++) {
      await A.productos.put({ id: 'p' + String(i).padStart(4, '0'), nombre: 'Prod ' + i, precio: 10 });
    }

    let llamadasEmpujar = 0;
    let filasEmpujadas = 0;
    let cortar = true;
    const cliente = {
      async empujar(lote) {
        llamadasEmpujar++;
        filasEmpujadas += lote.length;
        // La segunda página se corta (error NO transitorio: sin reintento
        // con backoff, la vuelta rechaza y el punto queda guardado).
        if (cortar && llamadasEmpujar === 2) throw new Error('corte simulado');
        return clienteBase.empujar(lote);
      },
      tirar: (desde, limite) => clienteBase.tirar(desde, limite),
    };

    await expect(sincronizarNube(ctxA, cliente)).rejects.toThrow('corte simulado');
    // La primera página quedó subida y el punto guardado.
    expect(filasEmpujadas).toBe(550);
    expect(llamadasEmpujar).toBe(2);
    const reanudacion = await A.syncMeta.get(CLAVE_ESTADO_COMPLETO);
    expect(reanudacion).toBeTruthy();
    expect(reanudacion.value.cursor).toBeTruthy();

    // Se restablece la red: la vuelta retoma en la página 2, sin reenviar la 1.
    cortar = false;
    const res = await sincronizarNube(ctxA, cliente);
    expect(llamadasEmpujar).toBe(3); // solo una llamada más (la página 2)
    expect(filasEmpujadas).toBe(600); // 500 + 50 + 50 (la 2, otra vez)
    expect(res.enviado).toBe(50); // esta vuelta solo subió la página 2
    expect(await A.syncMeta.get(CLAVE_ESTADO_COMPLETO)).toBeUndefined();
    expect(typeof (await A.syncMeta.get(CLAVE_ENVIADO)).value).toBe('number');

    // El otro teléfono baja todo: 550 filas, sin duplicados.
    const rb = await sincronizarNube(ctxB, nube.para('cuenta-1'));
    expect(rb.aplicados).toBe(550);
    expect(await B.productos.count()).toBe(550);
    expect((await B.productos.get('p0000')).nombre).toBe('Prod 0');
    expect((await B.productos.get('p0549')).nombre).toBe('Prod 549');
    // Y una tercera vuelta ya no envía nada.
    expect((await sincronizarNube(ctxA, cliente)).enviado).toBe(0);
  });

  it('un punto de reanudación corrupto se descarta y la subida empieza de cero', async () => {
    const nube = nubeFalsa();
    for (let i = 0; i < 3; i++) {
      await A.productos.put({ id: 'p' + i, nombre: 'Prod ' + i, precio: 10 });
    }
    await A.syncMeta.put({
      clave: CLAVE_ESTADO_COMPLETO,
      value: { hasta: 99999, cursor: { tabla: 99, ultimoId: 'zzz', lapidas: true, ultimoCambioId: -1 } },
    });
    const res = await sincronizarNube(ctxA, nube.para('cuenta-1'));
    expect(res.enviado).toBe(3);
    expect(await A.syncMeta.get(CLAVE_ESTADO_COMPLETO)).toBeUndefined();
  });
});

// ============================================================
// WiFi por páginas
// ============================================================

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

describe('primer enlace WiFi: estado completo por páginas', () => {
  it('el vacío recibe todo por lotes pequeños, con la cabecera exacta', async () => {
    await sembrarVariado();
    const total = await contarEstadoCompleto(ctxA);
    expect(total).toBe((await obtenerEstadoCompleto(ctxA)).length);

    let porEnviarMax = 0;
    let porRecibirMax = 0;
    const opciones = {
      filasPorLote: 7,
      enProgreso: (p) => {
        porEnviarMax = Math.max(porEnviarMax, p.porEnviar);
        porRecibirMax = Math.max(porRecibirMax, p.porRecibir);
      },
    };
    const { a, b } = parDeCanales();
    const [ra, rb] = await Promise.all([
      sincronizarPorCanal(ctxA, a, opciones),
      sincronizarPorCanal(ctxB, b, opciones),
    ]);
    expect(rb.aplicados).toBe(25 + 12 + 8 + 1 + 2); // vivas: productos + ventas + gastos + vieja + recreados
    expect(ra.enviado).toBe(total); // incluye las 3 lápidas
    expect(porEnviarMax).toBe(total);
    expect(porRecibirMax).toBe(total);
    expect(await B.productos.count()).toBe(28);
    expect(await B.ventas.count()).toBe(12);
    expect(await B.gastos.count()).toBe(8);
    expect(await B.productos.get('p_bor2')).toBeUndefined();
    const cursor = await B.syncMeta.get(cursorDe('dev_aaa'));
    expect(typeof cursor.value).toBe('number');
  });
});
