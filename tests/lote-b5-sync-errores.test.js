/**
 * Lote B5 — Sync errores (W-E1, W-E2, W-E3, W-E4).
 *
 * - W-E1: al recibir un cierre remoto, `periodoInicio` avanza a
 *   max(periodoInicio, cierre.periodoFin); `cerrarPeriodo` rechaza si ya
 *   existe un cierre cuyo rango solapa [periodoInicio, ahora].
 * - W-E2 (frente dos teléfonos): el contador del lote sube hasta cubrir
 *   el consumo total de las ventas de ambos teléfonos y avisa.
 * - W-E3: un descarte por `remoto-invalido` dispara un aviso visible.
 * - W-E4: la ruta /auditoria (atajo de manifiesto «Arqueo de Caja»)
 *   resuelve a /caja en vez de caer al Dashboard.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerCambiosDesde, obtenerEstadoCompleto } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { db } from '../src/db';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import router from '../src/router/index';

const A = new TiendaProDB('SyncB5A');
const B = new TiendaProDB('SyncB5B');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

const limpiarMotor = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
};

const pausa = () => new Promise((r) => setTimeout(r, 5));

beforeEach(async () => {
  await Promise.all([limpiarMotor(ctxA), limpiarMotor(ctxB)]);
  await Promise.all([db.cierres.clear(), db.config.clear(), db.fiados.clear()]);
  setActivePinia(createPinia());
  useCajaStore(); // ciclo desfavorable primero (igual que cierres.test.js)
});

afterAll(async () => {
  await A.delete();
  await B.delete();
});

// Venta válida que consume `cant` del lote l1 (precio 10, costo 5).
const ventaQueUsaLote = (id, cant) => ({
  id,
  fecha: '2026-11-24',
  items: [
    {
      productoId: 'p1',
      nombre: 'A',
      cantidad: cant,
      precio: 10,
      costo: 5,
      ganancia: 5 * cant,
      lotesUsados: [{ loteId: 'l1', cantidad: cant, costo: 5 }],
    },
  ],
  total: 10 * cant,
  ganancia: 5 * cant,
});

describe('W-E2: consumo de lote perdido por LWW se reconcilia subiendo el contador', () => {
  it('dos ventas offline del mismo lote suman en cantidadVendida y avisan del ajuste', async () => {
    // Los dos teléfonos parten del mismo lote sin vender.
    await A.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 5,
      fecha: '2026-11-20',
    });
    await B.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 5,
      fecha: '2026-11-20',
    });
    // A vende 3 offline; B vende 4 offline (después, para que su fila de
    // lote gane el LWW: cantidadVendida 4, no 7).
    await A.ventas.put(ventaQueUsaLote('vA', 3));
    await A.lotes.update('l1', { cantidadVendida: 3 });
    await pausa();
    await B.ventas.put(ventaQueUsaLote('vB', 4));
    await B.lotes.update('l1', { cantidadVendida: 4 });

    const res = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    expect(res.aplicados).toBe(2); // la venta vB y la fila del lote
    // El contador solo sube: 3 de A + 4 de B, aunque la fila ganadora decía 4.
    expect((await A.lotes.get('l1')).cantidadVendida).toBe(7);
    expect(res.avisos).toHaveLength(1);
    expect(res.avisos[0]).toMatch(/quedaron en 7 \(decía 4\)/);
    expect(res.avisos[0]).toMatch(/stock no resucita/);
  });

  it('no avisa cuando cantidadVendida sí cubre el consumo', async () => {
    await A.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 3,
      costo: 5,
      fecha: '2026-11-20',
    });
    await A.ventas.put(ventaQueUsaLote('vA', 3));
    const res = await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'prueba');
    expect(res.aplicados).toBe(2);
    expect(res.avisos).toHaveLength(0);
  });

  it('no avisa por una venta anulada (su consumo ya se revirtió)', async () => {
    await A.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 5,
      fecha: '2026-11-20',
    });
    await A.ventas.put({ ...ventaQueUsaLote('vA', 3), anulada: true });
    const res = await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'prueba');
    expect(res.aplicados).toBe(2);
    expect(res.avisos).toHaveLength(0);
  });
});

describe('W-E3: descarte por remoto inválido avisa', () => {
  it('las filas inválidas van a descartes y disparan un aviso', async () => {
    const res = await aplicarRemotas(
      ctxB,
      [
        {
          tabla: 'lotes',
          id: 'l_roto',
          datos: { cantidadInicial: 2, cantidadVendida: 5, costo: 10, fecha: '2026-11-24' },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_otro',
        },
        {
          tabla: 'ventas',
          id: 'v_rota',
          datos: {
            fecha: '2026-11-24',
            items: [{ nombre: 'A', precio: 10, cantidad: 1, costo: 5 }],
            total: 999,
          },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_otro',
        },
      ],
      'nube'
    );
    expect(res).toMatchObject({ aplicados: 0, descartes: 2, invalidos: 2 });
    expect(res.avisos).toHaveLength(1);
    expect(res.avisos[0]).toMatch(/Se descartaron 2 filas remotas inválidas/);
    const guardados = await B.descartes.toArray();
    expect(guardados).toHaveLength(2);
    expect(guardados.every((d) => d.motivo === 'remoto-invalido')).toBe(true);
  });

  it('una vuelta sin filas inválidas no avisa', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const res = await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'prueba');
    expect(res.aplicados).toBe(1);
    expect(res.invalidos).toBe(0);
    expect(res.avisos).toHaveLength(0);
  });
});

// Cierre con todos los campos que escribe cerrarPeriodo.
const cierreEn = (id, inicio, fin) => ({
  id,
  periodo: `Período ${inicio} al ${fin}`,
  periodoInicio: inicio,
  periodoFin: fin,
  fecha: fin,
  ventas: 100,
  numVentas: 1,
  compras: 0,
  cogs: 60,
  gananciaBruta: 40,
  gastos: 0,
  mermas: 0,
  sobrantes: 0,
  ajustesArqueo: 0,
  ganancia: 40,
  porCobrar: 0,
  fiadosPendientes: 0,
  valorInventario: 0,
  cajaFinal: 0,
});

describe('W-E1: periodoInicio sigue a los cierres remotos', () => {
  it('cargarCierres avanza periodoInicio al periodoFin del cierre recibido', async () => {
    const configStore = useConfigStore();
    const cierresStore = useCierresStore();
    configStore.cfg.periodoInicio = '2026-11-01T00:00:00.000Z';
    await db.cierres.put(cierreEn('c_remoto', '2026-11-01T00:00:00.000Z', '2026-11-20T10:00:00.000Z'));
    await cierresStore.cargarCierres();
    expect(configStore.cfg.periodoInicio).toBe('2026-11-20T10:00:00.000Z');
    await configStore.guardarCfg();
    expect((await db.config.get('cfg')).value.periodoInicio).toBe('2026-11-20T10:00:00.000Z');
  });

  it('cargarCierres no retrocede periodoInicio si el cierre es más viejo', async () => {
    const configStore = useConfigStore();
    const cierresStore = useCierresStore();
    configStore.cfg.periodoInicio = '2026-11-25T00:00:00.000Z';
    await db.cierres.put(cierreEn('c_viejo', '2026-11-01T00:00:00.000Z', '2026-11-20T10:00:00.000Z'));
    await cierresStore.cargarCierres();
    expect(configStore.cfg.periodoInicio).toBe('2026-11-25T00:00:00.000Z');
  });

  it('cerrarPeriodo rechaza si ya existe un cierre que solapa el período actual', async () => {
    const configStore = useConfigStore();
    const cierresStore = useCierresStore();
    const ini = new Date(Date.now() - 30 * 86400000).toISOString();
    const fin = new Date(Date.now() - 86400000).toISOString();
    configStore.cfg.periodoInicio = ini;
    await db.cierres.put(cierreEn('c_existente', ini, fin));
    await expect(cierresStore.cerrarPeriodo()).rejects.toThrow(/cubre parte de este período/);
    expect(await db.cierres.count()).toBe(1);
  });

  it('cerrarPeriodo permite cerrar cuando el cierre existente termina justo en periodoInicio', async () => {
    const configStore = useConfigStore();
    const cierresStore = useCierresStore();
    const ini = new Date(Date.now() - 30 * 86400000).toISOString();
    const fin = new Date(Date.now() - 86400000).toISOString();
    configStore.cfg.periodoInicio = fin;
    await db.cierres.put(cierreEn('c_anterior', ini, fin));
    const cierre = await cierresStore.cerrarPeriodo();
    expect(cierre).toBeTruthy();
    expect(cierre.periodoInicio).toBe(fin);
    expect(await db.cierres.count()).toBe(2);
  });
});

describe('W-E4: atajo «Arqueo de Caja»', () => {
  it('la ruta /auditoria resuelve a /caja en vez de caer al Dashboard', async () => {
    await router.push('/auditoria');
    expect(router.currentRoute.value.name).toBe('caja');
    expect(router.currentRoute.value.path).toBe('/caja');
  });
});
