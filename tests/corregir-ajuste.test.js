/**
 * Tests de corregir ajuste/merma (salida a errores, diseño
 * 2026-12-23 §3.2, §6 ajuste y §7): período actual en la misma fila
 * restaurando/consumiendo lotes FIFO por el delta, período cerrado
 * con compensatorio determinista fechado hoy, guardas de stock,
 * anular/revivir, cambio de signo, doble toque, sync/respaldo/OTA,
 * reconciliación de lote huérfano y la superficie (botón «Corregir»,
 * «Ver más», diálogo con resumen y PIN al guardar).
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db, TiendaProDB, seguimiento, VERSION_RESPALDO } from '../src/db';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { generarAsientos, CUENTAS } from '../src/services/libroDiarioGeneracion';
import { gananciasAcumuladasFrescas } from '../src/services/ganancias';
import { validarFilaRemota, aplicarRemotas, obtenerEstadoCompleto } from '../src/sync/motor';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import AppIcon from '../src/components/AppIcon.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';

const DIA = 86400000;
const hace = (dias) => new Date(Date.now() - dias * DIA).toISOString();

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useAjustesStore().cargarAjustes();
}

async function fijarPeriodo(inicio) {
  useConfigStore().cfg.periodoInicio = inicio;
  await db.config.put({ key: 'cfg', value: { periodoInicio: inicio } });
}

/** Café con 20 en existencia: 10 @ $1 (viejo) + 10 @ $3 (nuevo). */
async function sembrarBase() {
  await db.productos.put({ id: 'p1', nombre: 'Café', precio: 200, unidad: 'und', archivado: false, stockMinimo: 5 });
  await db.lotes.put({
    id: 'lA',
    productoId: 'p1',
    productoNombre: 'Café',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 1,
    fecha: hace(50),
  });
  await db.lotes.put({
    id: 'lB',
    productoId: 'p1',
    productoNombre: 'Café',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 3,
    fecha: hace(40),
  });
  await fijarPeriodo(hace(30));
  await cargarTodo();
}

const ajustes = () => useAjustesStore();
const stock = () => useLotesStore().stock('p1');
const fila = async (id) => db.ajustes.get(id);
const lote = async (id) => db.lotes.get(id);
const loteDe = async (ajusteId) => (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + ajusteId);
// Compensatorio del período actual (id corr-<id>-<periodoInicio>).
const compDe = async (ajusteId) =>
  (await db.ajustes.toArray())
    .filter((a) => a.corrigeA === ajusteId && !a.id.endsWith('-nuevo'))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0];

async function registrar(cantidad, costoUnitario = null, motivo) {
  const r = await ajustes().registrarAjuste({
    productoId: 'p1',
    productoNombre: 'Café',
    productoUnidad: 'und',
    cantidad,
    motivo: motivo || (cantidad > 0 ? 'sobrante' : 'merma'),
    costoUnitario,
  });
  await cargarTodo();
  return r.ajuste;
}

async function corregir(id, cantidad, costoUnitario = null, motivo = 'Error al teclear') {
  const r = await ajustes().corregirAjuste(id, cantidad, costoUnitario, motivo);
  await cargarTodo();
  return r;
}

/** Neto de una cuenta en el libro generado desde las filas actuales. */
async function netoLibro(cuenta) {
  const asientos = generarAsientos({
    capitalInicial: 0,
    ventas: [],
    compras: [],
    gastos: [],
    capital: [],
    retiros: [],
    movCaja: [],
    ajustes: await db.ajustes.toArray(),
    lotes: await db.lotes.toArray(),
    fiados: [],
  });
  return asientos.reduce(
    (s, a) => s + (a.cuentaDebe === cuenta ? a.monto : 0) - (a.cuentaHaber === cuenta ? a.monto : 0),
    0
  );
}

/** Mueve un ajuste al período cerrado con su cierre foto. */
async function cerrarSobre(ajuste, gananciaCierre) {
  await db.ajustes.put({ ...ajuste, fecha: hace(60) });
  await db.cierres.put({
    id: 'cierre1',
    fecha: hace(30),
    fechaCierre: hace(30),
    periodoInicio: hace(90),
    periodoFin: hace(30),
    ventas: 0,
    cogs: 0,
    gananciaBruta: 0,
    gastos: 0,
    mermas: 0,
    sobrantes: 0,
    ajustesArqueo: 0,
    ganancia: gananciaCierre,
    cajaFinal: 0,
    porCobrar: 0,
    valorInventario: 0,
  });
  await fijarPeriodo(hace(30));
  await cargarTodo();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.removeItem('tp_pin_bloqueo');
  document.body.innerHTML = '';
  await Promise.all(
    [
      'productos',
      'lotes',
      'ventas',
      'compras',
      'ajustes',
      'arqueos',
      'movCaja',
      'cierres',
      'capital',
      'retiros',
      'socios',
      'distribuciones',
      'gastos',
      'asientos',
      'config',
      'cambios',
      'descartes',
      'syncMeta',
      'fiados',
      'clientes',
    ].map((t) => db.table(t).clear())
  );
  await cargarTodo();
});

// ============================================================
// PERÍODO ACTUAL — misma fila, lotes por el delta
// ============================================================
describe('corregir ajuste: período actual', () => {
  it('merma a menos restaura los mismos lotes y la pérdida/ganancia/libro cuadran', async () => {
    await sembrarBase();
    const aj = await registrar(-12); // 10×$1 + 2×$3 = $16, stock 8
    expect(stock()).toBe(8);

    const r = await corregir(aj.id, -5);
    expect(r.sinCambio).toBe(false);
    expect(r.antesCantidad).toBe(-12);
    expect(r.despuesCantidad).toBe(-5);
    expect(stock()).toBe(15);
    expect((await lote('lA')).cantidadVendida).toBe(5);
    expect((await lote('lB')).cantidadVendida).toBe(0);
    const f = await fila(aj.id);
    expect(f.cantidad).toBe(-5);
    expect(f.costoPerdida).toBe(5);
    expect(f.lotesUsados).toEqual([{ loteId: 'lA', cantidad: 5, costo: 1 }]);
    expect(f.correcciones).toHaveLength(1);
    expect(f.correcciones[0]).toMatchObject({
      antesCantidad: -12,
      despuesCantidad: -5,
      antesValor: 16,
      despuesValor: 5,
      motivo: 'Error al teclear',
    });
    expect(ajustes().mermasPeriodo).toBe(5);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(-5);
    expect(await netoLibro(CUENTAS.MERMAS)).toBe(5);
    // Asientos regenerados en BD: original + reversión + nuevo.
    const asientos = await db.asientos.toArray();
    expect(asientos.some((a) => a.id.startsWith('mermaCorr:' + aj.id))).toBe(true);
  });

  it('merma a más consume FIFO; quitar más existencia de la que hay se bloquea sin escribir', async () => {
    await sembrarBase();
    const aj = await registrar(-5);
    await corregir(aj.id, -8);
    expect(stock()).toBe(12);
    expect((await fila(aj.id)).costoPerdida).toBe(8);

    await expect(ajustes().corregirAjuste(aj.id, -25, null, 'Error al teclear')).rejects.toThrow(
      /Solo quedan 12 en existencia de Café y esta corrección quitaría 17/
    );
    const f = await fila(aj.id);
    expect(f.cantidad).toBe(-8);
    expect(f.correcciones).toHaveLength(1);
    expect(stock()).toBe(12);
  });

  it('sobrante a menos y a más con costo: lote aj- ajustado, valor y ganancia cuadran', async () => {
    await sembrarBase();
    const aj = await registrar(8, 2); // stock 28, valor $16
    expect(useCierresStore().sobrantesPeriodo).toBe(16);

    await corregir(aj.id, 4, 2);
    expect(stock()).toBe(24);
    let loteAj = await loteDe(aj.id);
    expect(loteAj.cantidadInicial).toBe(4);
    expect(loteAj.costo).toBe(2);
    expect(useCierresStore().sobrantesPeriodo).toBe(8);
    // Frente 44: el sobrante no suma ganancia hasta venderse.
    expect(useCierresStore().gananciaNetaPeriodo).toBe(0);

    await corregir(aj.id, 10, 3);
    expect(stock()).toBe(30);
    loteAj = await loteDe(aj.id);
    expect(loteAj.cantidadInicial).toBe(10);
    expect(loteAj.costo).toBe(3);
    expect(useCierresStore().sobrantesPeriodo).toBe(30);
    expect(await netoLibro(CUENTAS.SOBRANTES)).toBe(-30); // haber Sobrantes
    expect((await fila(aj.id)).correcciones).toHaveLength(2);
  });

  it('sobrante ya vendido parcialmente a menos: consume su lote y luego FIFO, sin stock negativo', async () => {
    await sembrarBase();
    const aj = await registrar(10, 2); // stock 30
    const loteAj = await loteDe(aj.id);
    await db.lotes.put({ ...loteAj, cantidadVendida: 6, fecha: '2026-12-01' }); // se vendieron 6 del sobrante
    await cargarTodo();
    expect(stock()).toBe(24);

    await corregir(aj.id, 4, 2); // delta -6
    expect(stock()).toBe(18);
    const loteDespues = await loteDe(aj.id);
    expect(loteDespues.cantidadVendida).toBe(6);
    expect(loteDespues.cantidadInicial).toBeGreaterThanOrEqual(6); // vendida ≤ inicial (sync)
    expect(loteDespues.cantidadInicial * loteDespues.costo).toBeCloseTo(8, 4);
    expect(useCierresStore().sobrantesPeriodo).toBe(8);
    for (const l of await db.lotes.toArray()) {
      expect(l.cantidadVendida).toBeLessThanOrEqual(l.cantidadInicial + 1e-9);
    }
  });

  it('invertir signo merma→sobrante y sobrante→merma', async () => {
    await sembrarBase();
    const aj = await registrar(-10); // pérdida $10, stock 10
    await corregir(aj.id, 2, 5);
    expect(stock()).toBe(22);
    expect((await lote('lA')).cantidadVendida).toBe(0);
    let f = await fila(aj.id);
    expect(f.cantidad).toBe(2);
    expect(f.costoPerdida).toBe(0);
    expect(ajustes().mermasPeriodo).toBe(0);
    expect(useCierresStore().sobrantesPeriodo).toBe(10);
    expect(await netoLibro(CUENTAS.MERMAS)).toBe(0);
    expect(await netoLibro(CUENTAS.SOBRANTES)).toBe(-10);

    await corregir(aj.id, -3);
    expect(stock()).toBe(17);
    f = await fila(aj.id);
    expect(f.cantidad).toBe(-3);
    expect(f.costoPerdida).toBe(3); // 3 und del lote viejo @ $1
    expect(ajustes().mermasPeriodo).toBe(3);
    expect(useCierresStore().sobrantesPeriodo).toBe(0);
    expect(await netoLibro(CUENTAS.MERMAS)).toBe(3);
    expect(await netoLibro(CUENTAS.SOBRANTES)).toBe(0);
  });

  it('anular y revivir escribiendo un valor (merma y sobrante)', async () => {
    await sembrarBase();
    const merma = await registrar(-5);
    await corregir(merma.id, 0);
    expect(stock()).toBe(20);
    let f = await fila(merma.id);
    expect(f.cantidad).toBe(0);
    expect(f.anulado).toBe(true);
    expect(ajustes().mermasPeriodo).toBe(0);
    await corregir(merma.id, -2);
    expect(stock()).toBe(18);
    f = await fila(merma.id);
    expect(f.anulado).toBeUndefined();
    expect(f.costoPerdida).toBe(2);

    const sobrante = await registrar(6, 2); // stock 24
    await corregir(sobrante.id, 0);
    expect(stock()).toBe(18);
    expect(useCierresStore().sobrantesPeriodo).toBe(0);
    await corregir(sobrante.id, 3, 2);
    expect(stock()).toBe(21);
    expect(useCierresStore().sobrantesPeriodo).toBe(6);
  });

  it('anulado de sobrante ya vendido revive con la existencia exacta', async () => {
    await sembrarBase();
    const aj = await registrar(10, 2); // stock 30
    const loteAj = await loteDe(aj.id);
    await db.lotes.put({ ...loteAj, cantidadVendida: 8, fecha: '2026-12-01' });
    await cargarTodo();
    expect(stock()).toBe(22);
    await corregir(aj.id, 0); // quita 10: 2 de su lote + 8 FIFO
    expect(stock()).toBe(12);
    await corregir(aj.id, 10, 2);
    expect(stock()).toBe(22);
    expect(useCierresStore().sobrantesPeriodo).toBe(20);
  });

  it('doble toque no-op y re-corregir acumula rastro sin apilar efecto', async () => {
    await sembrarBase();
    const aj = await registrar(-10);
    await corregir(aj.id, -4);
    const r = await corregir(aj.id, -4);
    expect(r.sinCambio).toBe(true);
    expect((await fila(aj.id)).correcciones).toHaveLength(1);
    expect(stock()).toBe(16);
    await corregir(aj.id, -7);
    expect(stock()).toBe(13);
    expect((await fila(aj.id)).costoPerdida).toBe(7);
    expect((await fila(aj.id)).correcciones).toHaveLength(2);
  });

  it('merma vieja sin lotesUsados: devolver crea lote a costo promedio y la pérdida no cae a cero', async () => {
    await sembrarBase();
    await db.lotes.put({ ...(await lote('lA')), cantidadVendida: 6, fecha: '2026-12-01' });
    await db.ajustes.put({
      id: 'aj-viejo',
      fecha: hace(1),
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: -6,
      motivo: 'merma',
      costoPerdida: 12,
    });
    await cargarTodo();
    expect(stock()).toBe(14);
    const r = await corregir('aj-viejo', -2);
    expect(stock()).toBe(18);
    expect(r.despuesValor).toBe(4); // quedan 2 @ $2 promedio
    expect((await fila('aj-viejo')).costoPerdida).toBe(4);
    const loteDev = await lote('lote-dev-aj-viejo');
    expect(loteDev.cantidadInicial).toBe(4);
    expect(loteDev.costo).toBe(2);
  });

  it('lote cambiado/borrado entre abrir y guardar: mensaje simple y nada escrito', async () => {
    await sembrarBase();
    const aj = await registrar(-5); // usa lA
    await db.lotes.delete('lA');
    await cargarTodo();
    await expect(ajustes().corregirAjuste(aj.id, -2, null, 'Error al teclear')).rejects.toThrow(
      /La existencia cambió mientras corregías/
    );
    const f = await fila(aj.id);
    expect(f.cantidad).toBe(-5);
    expect(f.correcciones).toBeUndefined();
  });

  it('registrar sigue igual tras mover la escritura al store (FIFO y sobrante)', async () => {
    await sembrarBase();
    const r = await ajustes().registrarAjuste({
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: -12,
      motivo: 'robo',
      costoUnitario: null,
    });
    expect(r.costoPerdida).toBe(16);
    expect(r.ajuste.lotesUsados).toEqual([
      { loteId: 'lA', cantidad: 10, costo: 1 },
      { loteId: 'lB', cantidad: 2, costo: 3 },
    ]);
    await expect(
      ajustes().registrarAjuste({
        productoId: 'p1',
        productoNombre: 'Café',
        cantidad: -99,
        motivo: 'merma',
        costoUnitario: null,
      })
    ).rejects.toThrow(/Solo quedan 8 en existencia/);
  });
});

// ============================================================
// PERÍODO CERRADO — compensatorio fechado hoy
// ============================================================
describe('corregir ajuste: período cerrado', () => {
  it('merma cerrada a menos: compensatorio corr-<id> hoy, cierre intacto, ganancia actual absorbe', async () => {
    await sembrarBase();
    const aj = await registrar(-10); // pérdida $10, stock 10
    await cerrarSobre(aj, -10);

    const r = await corregir(aj.id, -4);
    expect(r.periodoCerrado).toBe(true);
    expect(stock()).toBe(16);
    const original = await fila(aj.id);
    expect(original.cantidad).toBe(-10); // el original no se reescribe
    expect(original.costoPerdida).toBe(10);
    const comp = await compDe(aj.id);
    expect(original.correcciones[0].compensatorioId).toBe(comp.id);
    expect(comp.cantidad).toBe(6);
    expect(comp.corrigeA).toBe(aj.id);
    expect(new Date(comp.fecha).getTime()).toBeGreaterThan(Date.now() - DIA);
    const loteComp = await loteDe(comp.id);
    expect(loteComp.id).toBe('lote-' + comp.id);
    expect(loteComp.compraId).toBe('aj-' + comp.id);
    expect(loteComp.cantidadInicial).toBe(6);
    expect(loteComp.cantidadInicial * loteComp.costo).toBe(6);
    // Ganancia: cierre -10 intacto + sobrante compensatorio +6 hoy.
    expect(ajustes().mermasPeriodo).toBe(0);
    expect(useCierresStore().sobrantesPeriodo).toBe(6);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(6);
    expect(await gananciasAcumuladasFrescas()).toBe(-4);
    expect((await db.cierres.get('cierre1')).ganancia).toBe(-10);
    // Frente 44: el compensatorio revierte la merma en el libro
    // (Mermas neta 4), no crea un sobrante.
    expect(await netoLibro(CUENTAS.MERMAS)).toBe(4);
    expect(await netoLibro(CUENTAS.SOBRANTES)).toBe(0);
    // El compensatorio no se lista como ajuste suelto.
    expect(ajustes().ajustesOrdenados.map((a) => a.id)).toEqual([aj.id]);

    // Re-corregir recalcula el mismo compensatorio.
    await corregir(aj.id, -7);
    expect(stock()).toBe(13);
    expect((await compDe(aj.id)).cantidad).toBe(3);
    expect(useCierresStore().sobrantesPeriodo).toBe(3);
    expect(await gananciasAcumuladasFrescas()).toBe(-7);

    // Volver al valor original deja el compensatorio en 0 sin lote.
    await corregir(aj.id, -10);
    expect(stock()).toBe(10);
    expect((await compDe(aj.id)).cantidad).toBe(0);
    expect(await loteDe(comp.id)).toBeUndefined();
    expect(useCierresStore().gananciaNetaPeriodo).toBe(0);
    expect((await fila(aj.id)).correcciones).toHaveLength(3);
  });

  it('sobrante cerrado a menos y merma cerrada a sobrante: valor exacto', async () => {
    await sembrarBase();
    const sobrante = await registrar(10, 2); // stock 30, valor $20
    await cerrarSobre(sobrante, 20);
    await corregir(sobrante.id, 4, 2);
    expect(stock()).toBe(24);
    const comp = await compDe(sobrante.id);
    expect(comp.cantidad).toBe(-6);
    expect(comp.costoPerdida).toBe(12);
    expect(ajustes().mermasPeriodo).toBe(12);
    expect(await gananciasAcumuladasFrescas()).toBe(8); // 20 - 12
  });

  it('merma cerrada que en realidad era sobrante: compensatorio con valor exacto', async () => {
    await sembrarBase();
    const merma = await registrar(-10); // pérdida $10, stock 10
    await cerrarSobre(merma, -10);
    await corregir(merma.id, 2, 5); // sobrante 2 @ $5 = $10
    expect(stock()).toBe(22);
    const comp2 = await compDe(merma.id);
    expect(comp2.cantidad).toBe(12);
    const loteComp = await loteDe(comp2.id);
    expect(loteComp.cantidadInicial * loteComp.costo).toBeCloseTo(20, 4); // devuelve $10 de pérdida + $10 de sobrante
    expect(useCierresStore().sobrantesPeriodo).toBe(20);
    expect(await gananciasAcumuladasFrescas()).toBe(10); // -10 + 20
  });

  it('corregir solo el costo de un sobrante cerrado cuadra sin inventar ganancia', async () => {
    await sembrarBase();
    const aj = await registrar(10, 100); // costo tecleado de más: valor $1000
    await cerrarSobre(aj, 1000);
    await corregir(aj.id, 10, 1); // misma cantidad, costo bueno $1
    expect(stock()).toBe(30);
    expect(ajustes().mermasPeriodo).toBe(1000); // reversión hoy
    expect(useCierresStore().sobrantesPeriodo).toBe(10); // registro corregido hoy
    expect(await gananciasAcumuladasFrescas()).toBe(10);
    expect((await fila(aj.id)).cantidad).toBe(10);

    // Y volver al costo original deja la ganancia como estaba.
    await corregir(aj.id, 10, 100);
    expect(stock()).toBe(30);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(0);
    expect(await gananciasAcumuladasFrescas()).toBe(1000);
  });

  it('anular un ajuste cerrado y revivirlo', async () => {
    await sembrarBase();
    const aj = await registrar(-10);
    await cerrarSobre(aj, -10);
    await corregir(aj.id, 0);
    expect(stock()).toBe(20);
    expect((await fila(aj.id)).anulado).toBe(true);
    expect(await gananciasAcumuladasFrescas()).toBe(0);
    await corregir(aj.id, -10);
    expect(stock()).toBe(10);
    expect((await fila(aj.id)).anulado).toBeUndefined();
    expect(await gananciasAcumuladasFrescas()).toBe(-10);
  });
});

// ============================================================
// SYNC / RESPALDO / OTA / RECONCILIACIÓN
// ============================================================
describe('corregir ajuste: sync, respaldo y reconciliación', () => {
  it('las filas corregidas pasan validación remota y de respaldo; respaldo viejo importa y se corrige', async () => {
    await sembrarBase();
    const aj = await registrar(-10);
    await cerrarSobre(aj, -10);
    await corregir(aj.id, -4);
    for (const tabla of ['ajustes', 'lotes']) {
      for (const datos of await db.table(tabla).toArray()) {
        expect(validarFilaRemota({ tabla, id: datos.id, datos, ts: Date.now(), dispositivo: 'dev_x' })).toBeNull();
      }
    }
    const respaldoNuevo = {
      version: VERSION_RESPALDO,
      productos: await db.productos.toArray(),
      ventas: [],
      ajustes: await db.ajustes.toArray(),
      lotes: await db.lotes.toArray(),
    };
    expect(validarEsquema(respaldoNuevo).ok).toBe(true);
    // Respaldo viejo: sin correcciones ni compensatorio.
    const respaldoViejo = {
      productos: respaldoNuevo.productos,
      ventas: [],
      ajustes: [
        {
          id: 'a-viejo',
          fecha: hace(1),
          productoId: 'p1',
          productoNombre: 'Café',
          cantidad: -2,
          motivo: 'merma',
          costoPerdida: 2,
        },
      ],
      lotes: respaldoNuevo.lotes,
    };
    expect(validarEsquema(respaldoViejo).ok).toBe(true);
  });

  it('dos bases: la misma corrección aplicada dos veces no duplica el efecto', async () => {
    await sembrarBase();
    const aj = await registrar(-10);
    await cerrarSobre(aj, -10);
    await corregir(aj.id, -4); // comp +6, stock 16

    const B = new TiendaProDB('CorregirAjusteB');
    const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_b' }) };
    try {
      const filas = (await obtenerEstadoCompleto({ db, seg: seguimiento })).filter((f) =>
        ['productos', 'ajustes', 'lotes'].includes(f.tabla)
      );
      await aplicarRemotas(ctxB, filas, 'prueba');
      const stockB = async () =>
        (await B.lotes.toArray()).reduce((s, l) => s + l.cantidadInicial - l.cantidadVendida, 0);
      expect(await stockB()).toBe(16);
      expect((await B.ajustes.toArray()).filter((a) => a.corrigeA === aj.id)).toHaveLength(1);
      // Segunda aplicación (eco / otro teléfono con la misma
      // corrección determinista): un solo compensatorio, mismo stock.
      await aplicarRemotas(ctxB, filas, 'prueba');
      expect(await stockB()).toBe(16);
      expect((await B.ajustes.toArray()).filter((a) => a.corrigeA === aj.id)).toHaveLength(1);
    } finally {
      await B.delete();
    }
  });

  it('reconciliación: lote huérfano de compensatorio ≤ 0 se borra con lápida; compensatorio > 0 sin lote se repone', async () => {
    await sembrarBase();
    // Ganó el compensatorio que quita (-4); sobrevivió el lote del
    // perdedor que devolvía (+6).
    await db.ajustes.put({
      id: 'aj-cerrado',
      fecha: hace(60),
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: -10,
      motivo: 'merma',
      costoPerdida: 10,
      correcciones: [
        {
          id: 'corr-x',
          fecha: hace(0),
          motivo: 'Error al teclear',
          antesCantidad: -10,
          despuesCantidad: -14,
          antesValor: 10,
          despuesValor: 22,
          compensatorioId: 'corr-aj-cerrado',
        },
      ],
    });
    await db.ajustes.put({
      id: 'corr-aj-cerrado',
      fecha: hace(0),
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: -4,
      motivo: 'error',
      costoPerdida: 12,
      corrigeA: 'aj-cerrado',
    });
    await db.lotes.put({
      id: 'lote-corr-aj-cerrado',
      compraId: 'aj-corr-aj-cerrado',
      productoId: 'p1',
      productoNombre: 'Café',
      cantidadInicial: 6,
      cantidadVendida: 0,
      costo: 1,
      fecha: hace(0),
    });
    await cargarTodo(); // cargar reconcilia
    expect(await lote('lote-corr-aj-cerrado')).toBeUndefined();
    const lapidas = (await db.cambios.toArray()).filter(
      (c) => c.tabla === 'lotes' && c.registroId === 'lote-corr-aj-cerrado' && c.tipo === 'delete'
    );
    expect(lapidas.length).toBeGreaterThan(0);

    // Ganó el que devuelve (+6) pero su lote no llegó: se repone.
    await db.ajustes.put({
      id: 'corr-aj-cerrado',
      fecha: hace(0),
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: 6,
      motivo: 'error',
      costoPerdida: 0,
      corrigeA: 'aj-cerrado',
    });
    await db.ajustes.put({
      ...(await fila('aj-cerrado')),
      correcciones: [
        {
          id: 'corr-y',
          fecha: hace(0),
          motivo: 'Error al teclear',
          antesCantidad: -10,
          despuesCantidad: -4,
          antesValor: 10,
          despuesValor: 4,
          compensatorioId: 'corr-aj-cerrado',
        },
      ],
    });
    await cargarTodo();
    const repuesto = await lote('lote-corr-aj-cerrado');
    expect(repuesto).toBeTruthy();
    expect(repuesto.cantidadInicial - repuesto.cantidadVendida).toBe(6);
  });
});

// ============================================================
// SUPERFICIE — botón Corregir, Ver más, diálogo, PIN
// ============================================================
describe('corregir ajuste: superficie', () => {
  async function montar() {
    const w = mount(MermaAjuste, {
      attachTo: document.body,
      global: {
        components: { Icon: AppIcon },
        stubs: { teleport: { template: '<div><slot /></div>' } },
      },
    });
    await flushPromises();
    return w;
  }
  const boton = (w, texto) =>
    w.findAll('button').find((b) => b.text().trim() === texto || b.attributes('title') === texto);
  const botones = (w, texto) =>
    w.findAll('button').filter((b) => b.text().trim() === texto || b.attributes('title') === texto);

  it('botón «Corregir» visible, diálogo precargado con chip y resumen en una frase; guarda y deja rastro', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarBase();
    const aj = await registrar(-10); // stock 10
    const w = await montar();
    expect(botones(w, 'Corregir')).toHaveLength(1);
    await boton(w, 'Corregir').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Corregir ajuste');
    expect(w.text()).toContain('Café');
    expect(w.text()).toContain('registrado quitar 10');
    const input = w.find('input[id^="corregir-valor-"]');
    expect(input.element.value).toBe('10');
    expect(boton(w, 'Error al teclear').attributes('aria-pressed')).toBe('true');
    expect(boton(w, 'Anular este ajuste')).toBeTruthy();

    await input.setValue('4');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toContain('La existencia de Café quedará en 16 (ahora 10)');
    expect(w.find('.corregir-resumen').text()).toContain('la pérdida registrada bajará de $10.00 a $4.00');

    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    await new Promise((r) => setTimeout(r, 50));
    await flushPromises();
    expect((await fila(aj.id)).cantidad).toBe(-4);
    expect(w.text()).toContain('Corregido el');
    expect(w.text()).toContain('era quitar 10, quedó quitar 4');
    w.unmount();
  });

  it('bloqueo en el diálogo si quitaría más existencia de la que hay, con salida', async () => {
    await sembrarBase();
    await registrar(-5); // stock 15
    const w = await montar();
    await boton(w, 'Corregir').trigger('click');
    await flushPromises();
    const input = w.find('input[id^="corregir-valor-"]');
    await input.setValue('99');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toContain('Solo quedan 15 en existencia de Café');
    expect(w.find('.corregir-resumen').text()).toContain('revisa la existencia primero');
    expect(boton(w, 'Guardar corrección').attributes('disabled')).toBeDefined();
    w.unmount();
  });

  it('«Ver más» deja llegar a un ajuste viejo y el compensatorio no se lista suelto', async () => {
    await sembrarBase();
    for (let i = 0; i < 25; i++) {
      await db.ajustes.put({
        id: 'aj-' + i,
        fecha: hace(25 - i),
        productoId: 'p1',
        productoNombre: 'Café',
        cantidad: -1,
        motivo: 'merma',
        costoPerdida: 1,
      });
    }
    await db.ajustes.put({
      id: 'corr-aj-0',
      fecha: hace(0),
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: 1,
      motivo: 'error',
      costoPerdida: 0,
      corrigeA: 'aj-0',
    });
    await cargarTodo();
    const w = await montar();
    expect(botones(w, 'Corregir')).toHaveLength(20);
    await boton(w, 'Ver más').trigger('click');
    await flushPromises();
    expect(botones(w, 'Corregir')).toHaveLength(25);
    w.unmount();
  });

  it('PIN activo: se pide al guardar, no al abrir; fallo no escribe y el diálogo sigue abierto', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarBase();
    const aj = await registrar(-10);
    const cfg = useConfigStore().cfg;
    cfg.pinActivo = true;
    cfg.pin = '1234';
    const w = await montar();
    await boton(w, 'Corregir').trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(false);
    const input = w.find('input[id^="corregir-valor-"]');
    await input.setValue('4');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    expect((await fila(aj.id)).cantidad).toBe(-10);

    ui.prompt.value = '9999';
    ui.okPrompt();
    await flushPromises();
    expect((await fila(aj.id)).cantidad).toBe(-10);
    expect(w.find('input[id^="corregir-valor-"]').element.value).toBe('4');

    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    ui.prompt.value = '1234';
    ui.okPrompt();
    await flushPromises();
    await new Promise((r) => setTimeout(r, 50));
    await flushPromises();
    expect((await fila(aj.id)).cantidad).toBe(-4);
    w.unmount();
  });

  it('anular desde el mismo diálogo sin segundo diálogo', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarBase();
    const aj = await registrar(-10);
    const w = await montar();
    await boton(w, 'Corregir').trigger('click');
    await flushPromises();
    await boton(w, 'Anular este ajuste').trigger('click');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toContain('El ajuste quedará anulado');
    expect(w.find('.corregir-resumen').text()).toContain('quedará en 20');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    await new Promise((r) => setTimeout(r, 50));
    await flushPromises();
    expect((await fila(aj.id)).cantidad).toBe(0);
    expect(w.text()).toContain('Anulado');
    w.unmount();
  });
});

describe('corregir ajuste: casos borde', () => {
  it('producto archivado se puede corregir igual y cantidades fraccionarias cuadran', async () => {
    await sembrarBase();
    const aj = await registrar(-2.5);
    expect(stock()).toBe(17.5);
    await db.productos.put({ ...(await db.productos.get('p1')), archivado: true });
    await cargarTodo();
    await corregir(aj.id, -1.25);
    expect(stock()).toBe(18.75);
    expect((await fila(aj.id)).costoPerdida).toBe(1.25);
  });

  it('sobrante con costo 0 corregido sigue sin valor y sin inventar ganancia', async () => {
    await sembrarBase();
    const aj = await registrar(5, 0);
    expect(useCierresStore().sobrantesPeriodo).toBe(0);
    await corregir(aj.id, 3, 0);
    expect(stock()).toBe(23);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(0);
    expect((await fila(aj.id)).correcciones[0].despuesValor).toBe(0);
  });

  it('sobrante cerrado ya vendido a menos: compensatorio consume su lote y FIFO', async () => {
    await sembrarBase();
    const aj = await registrar(10, 2); // stock 30
    const loteAj = await loteDe(aj.id);
    await db.lotes.put({ ...loteAj, cantidadVendida: 8, fecha: '2026-12-01' });
    await cargarTodo();
    await cerrarSobre(aj, 20);
    expect(stock()).toBe(22);
    await corregir(aj.id, 4, 2); // delta -6
    expect(stock()).toBe(16);
    const comp = await compDe(aj.id);
    expect(comp.cantidad).toBe(-6);
    expect(comp.costoPerdida).toBe(12);
    expect(await gananciasAcumuladasFrescas()).toBe(8);
  });

  it('registrar en período cerrado se rechaza; corregir el compensatorio directamente también', async () => {
    await sembrarBase();
    const aj = await registrar(-10);
    await cerrarSobre(aj, -10);
    await corregir(aj.id, -4);
    await expect(ajustes().corregirAjuste((await compDe(aj.id)).id, 0, null, 'Error al teclear')).rejects.toThrow(
      /corrige el ajuste original/
    );
    await fijarPeriodo(new Date(Date.now() + DIA).toISOString());
    await expect(
      ajustes().registrarAjuste({
        productoId: 'p1',
        productoNombre: 'Café',
        cantidad: -1,
        motivo: 'merma',
        costoUnitario: null,
      })
    ).rejects.toThrow(/período ya cerrado/);
  });

  it('motivo libre se recorta a 200 y motivo vacío cae en «Error al teclear»', async () => {
    await sembrarBase();
    const aj = await registrar(-10);
    await corregir(aj.id, -4, null, 'x'.repeat(300));
    expect((await fila(aj.id)).correcciones[0].motivo).toHaveLength(200);
    await corregir(aj.id, -6, null, '   ');
    expect((await fila(aj.id)).correcciones[1].motivo).toBe('Error al teclear');
  });
});

afterAll(async () => {
  // Nada que borrar: la base principal es la de tests compartida.
});
