/**
 * Revisión independiente de salida a errores (2026-12-23): 2 P1
 * reproducidos + P2/P3. Cada test prueba un arreglo:
 * - P1-1 re-corregir tras cierre cuenta dos veces (arqueo y ajuste):
 *   compensatorio por período con delta desde lo ya compensado,
 *   compatibilidad con compensatorios sin sufijo, sync y respaldo.
 * - P1-2 reconciliarCompensatorios inventaba stock al vender del
 *   lote compensatorio.
 * - P2 WiFi sin guarda de pausa tras restaurar + importar pausa antes.
 * - P2 miles con un separador en dinero (no en cantidad) y basura.
 * - P2 sobrante parcialmente vendido y no-op que repara desajuste.
 * - P3 centavo de arqueo, resumen sin cifra falsa, tope real.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    AlertDialogRoot: raiz('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import { db, TiendaProDB, seguimiento } from '../src/db';
import { useCajaStore, prepararCorreccionArqueo } from '../src/stores/useCajaStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useRedTiendaStore } from '../src/stores/useRedTiendaStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { gananciasAcumuladasFrescas } from '../src/services/ganancias';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import { aplicarRemotas, obtenerEstadoCompleto } from '../src/sync/motor';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { n, nDinero, parsearNumeroTexto } from '../src/utils/numero';
import AppIcon from '../src/components/AppIcon.vue';
import AbonoFiadoModal from '../src/components/AbonoFiadoModal.vue';
import CorregirRegistroModal from '../src/components/CorregirRegistroModal.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';

const DIA = 86400000;
const hace = (dias) => new Date(Date.now() - dias * DIA).toISOString();
const pausa = (ms = 5) => new Promise((r) => setTimeout(r, ms));

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useAjustesStore().cargarAjustes();
  await useCajaStore().cargarTodo();
  await useCierresStore().cargarCierres();
}

async function fijarPeriodo(inicio) {
  useConfigStore().cfg.periodoInicio = inicio;
  const cfg = (await db.config.get('cfg'))?.value || {};
  await db.config.put({ key: 'cfg', value: { ...cfg, periodoInicio: inicio } });
}

beforeEach(async () => {
  setActivePinia(createPinia());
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
      'turnos',
    ].map((t) => db.table(t).clear())
  );
  await cargarTodo();
});

const compsArqueo = async (id) => (await db.movCaja.toArray()).filter((x) => x.id.startsWith('mc-corr-arq-' + id));
const compsAjuste = async (id) => (await db.ajustes.toArray()).filter((a) => a.corrigeA === id);
const stock = () => useLotesStore().stock('p1');

/** Café 20 @ costo dado, período desde hace 30 días. */
async function sembrarCafe(costo = 1, cantidad = 20) {
  await db.productos.put({ id: 'p1', nombre: 'Café', precio: 200, unidad: 'und', archivado: false, stockMinimo: 5 });
  await db.lotes.put({
    id: 'lA',
    productoId: 'p1',
    productoNombre: 'Café',
    cantidadInicial: cantidad,
    cantidadVendida: 0,
    costo,
    fecha: hace(50),
  });
  await fijarPeriodo(hace(30));
  await cargarTodo();
}

async function registrarAjuste(cantidad, costoUnitario = null) {
  const r = await useAjustesStore().registrarAjuste({
    productoId: 'p1',
    productoNombre: 'Café',
    productoUnidad: 'und',
    cantidad,
    motivo: cantidad > 0 ? 'sobrante' : 'merma',
    costoUnitario,
  });
  await cargarTodo();
  return r.ajuste;
}

async function corregirAjuste(id, cantidad, costoUnitario = null) {
  const r = await useAjustesStore().corregirAjuste(id, cantidad, costoUnitario, 'Error al teclear');
  await cargarTodo();
  return r;
}

/** Mueve un ajuste al período cerrado con su foto de cierre. */
async function cerrarSobreAjuste(ajuste, gananciaCierre) {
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

// ============================================================
// P1-1 ARQUEO: corregir → cerrar → re-corregir
// ============================================================
describe('P1-1 arqueo: re-corregir tras cierre no cuenta dos veces', () => {
  it('repro: capital 1000, contado 1500, corregir 1200, cerrar (foto 200), re-corregir 1100 → disponible 100', async () => {
    const cfg = useConfigStore().cfg;
    cfg.capitalInicial = 1000;
    await fijarPeriodo(hace(30));
    const caja = useCajaStore();
    const arqueo = await caja.hacerArqueo(1500, 500, '');
    await caja.corregirArqueo(arqueo.id, 1200, 'Error al teclear');
    let comps = await compsArqueo(arqueo.id);
    expect(comps).toHaveLength(1);
    expect(comps[0]).toMatchObject({ tipo: 'egreso', monto: 300 });
    const compViejo = { ...comps[0] };

    await cargarTodo();
    const cierre = await useCierresStore().cerrarPeriodo();
    expect(cierre.ganancia).toBe(200);
    await cargarTodo();
    expect(await gananciasAcumuladasFrescas()).toBe(200);

    await caja.corregirArqueo(arqueo.id, 1100, 'Conteo equivocado');
    comps = await compsArqueo(arqueo.id);
    expect(comps).toHaveLength(2);
    // El viejo no se toca ni se refechada; el nuevo lleva solo el delta.
    const viejo = comps.find((c) => c.id === compViejo.id);
    expect(viejo).toEqual(compViejo);
    const nuevo = comps.find((c) => c.id !== compViejo.id);
    expect(nuevo).toMatchObject({ tipo: 'egreso', monto: 100 });
    expect(caja.saldoCaja).toBe(1100);
    expect(caja.ajustesArqueoPeriodo).toBe(-100);
    expect(await gananciasAcumuladasFrescas()).toBe(100);
  });

  it('compatibilidad: compensatorio sin sufijo (OTA anterior) cuenta como previo y no se duplica', async () => {
    const cfg = useConfigStore().cfg;
    cfg.capitalInicial = 1000;
    await fijarPeriodo(hace(30));
    await db.arqueos.put({
      id: 'arq_legado',
      fecha: hace(10),
      cajaSistema: 1000,
      cajaFisica: 1200,
      faltanteSobrante: 200,
      nota: '',
      movId: 'mc_orig',
      correcciones: [
        {
          id: 'corr_1',
          fecha: hace(2),
          motivo: 'Error al teclear',
          antesFisica: 1500,
          despuesFisica: 1200,
          antesDiferencia: 500,
          despuesDiferencia: 200,
        },
      ],
    });
    await db.movCaja.put({
      id: 'mc_orig',
      fecha: hace(10),
      tipo: 'ingreso',
      monto: 500,
      concepto: 'Ajuste por arqueo: Diferencia de caja',
      metodoPago: 'efectivo',
    });
    await db.movCaja.put({
      id: 'mc-corr-arq-arq_legado',
      fecha: hace(2),
      tipo: 'egreso',
      monto: 300,
      concepto: 'Ajuste por arqueo: corrección del arqueo anterior · Error al teclear',
      metodoPago: 'efectivo',
    });
    await db.cierres.put({
      id: 'cierre1',
      fecha: hace(1),
      fechaCierre: hace(1),
      periodoInicio: hace(30),
      periodoFin: hace(1),
      ventas: 0,
      cogs: 0,
      gananciaBruta: 0,
      gastos: 0,
      mermas: 0,
      sobrantes: 0,
      ajustesArqueo: 200,
      ganancia: 200,
      cajaFinal: 1200,
      porCobrar: 0,
      valorInventario: 0,
    });
    await fijarPeriodo(hace(1));
    await cargarTodo();
    const caja = useCajaStore();
    expect(caja.saldoCaja).toBe(1200);

    await caja.corregirArqueo('arq_legado', 1100, 'Conteo equivocado');
    const comps = await compsArqueo('arq_legado');
    expect(comps).toHaveLength(2);
    expect(comps.find((c) => c.id === 'mc-corr-arq-arq_legado')).toMatchObject({
      monto: 300,
      fecha: hace(2).slice(0, 10) + comps.find((c) => c.id === 'mc-corr-arq-arq_legado').fecha.slice(10),
    });
    expect(comps.find((c) => c.id !== 'mc-corr-arq-arq_legado')).toMatchObject({ tipo: 'egreso', monto: 100 });
    expect(caja.saldoCaja).toBe(1100);
    expect(await gananciasAcumuladasFrescas()).toBe(100);
  });

  it('sync dos bases: misma re-corrección tras cierre, un solo compensatorio del período', async () => {
    const A = new TiendaProDB('RevisionArqueoA');
    const B = new TiendaProDB('RevisionArqueoB');
    const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
    const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };
    try {
      const periodo = hace(1);
      const original = {
        id: 'arq_sync2',
        fecha: hace(10),
        cajaSistema: 1000,
        cajaFisica: 1200,
        faltanteSobrante: 200,
        nota: '',
        movId: 'mc_orig2',
        correcciones: [
          {
            id: 'corr_1',
            fecha: hace(2),
            motivo: 'Error al teclear',
            antesFisica: 1500,
            despuesFisica: 1200,
            antesDiferencia: 500,
            despuesDiferencia: 200,
          },
        ],
      };
      const movs = [
        {
          id: 'mc_orig2',
          fecha: hace(10),
          tipo: 'ingreso',
          monto: 500,
          concepto: 'Ajuste por arqueo: Diferencia de caja',
          metodoPago: 'efectivo',
        },
        {
          id: 'mc-corr-arq-arq_sync2',
          fecha: hace(2),
          tipo: 'egreso',
          monto: 300,
          concepto: 'Ajuste por arqueo: corrección',
          metodoPago: 'efectivo',
        },
      ];
      await A.arqueos.put(original);
      for (const mv of movs) await A.movCaja.put(mv);
      await aplicarRemotas(
        ctxB,
        (await obtenerEstadoCompleto(ctxA)).filter((f) => ['arqueos', 'movCaja'].includes(f.tabla)),
        'wifi'
      );

      for (const [ctx, corrId] of [
        [ctxA, 'corr_a'],
        [ctxB, 'corr_b'],
      ]) {
        const prep = prepararCorreccionArqueo(
          await ctx.db.arqueos.get('arq_sync2'),
          1100,
          'Conteo equivocado',
          new Date().toISOString(),
          corrId,
          { periodoInicio: periodo, compensatorios: await ctx.db.movCaja.toArray() }
        );
        await ctx.db.arqueos.put(prep.arqueo);
        await ctx.db.movCaja.put(prep.compensatorio);
        await pausa();
      }
      await aplicarRemotas(
        ctxB,
        (await obtenerEstadoCompleto(ctxA)).filter((f) => ['arqueos', 'movCaja'].includes(f.tabla)),
        'wifi'
      );
      await aplicarRemotas(
        ctxA,
        (await obtenerEstadoCompleto(ctxB)).filter((f) => ['arqueos', 'movCaja'].includes(f.tabla)),
        'wifi'
      );
      for (const base of [A, B]) {
        const todos = await base.movCaja.toArray();
        const neto = todos.reduce((s, x) => s + (x.tipo === 'ingreso' ? x.monto : -x.monto), 0);
        expect(neto).toBe(100);
        expect(todos.filter((x) => x.id.startsWith('mc-corr-arq-arq_sync2-'))).toHaveLength(1);
        expect((await base.arqueos.get('arq_sync2')).cajaFisica).toBe(1100);
      }
    } finally {
      await A.delete();
      await B.delete();
    }
  });
});

// ============================================================
// P1-1 AJUSTE: corregir → cerrar → re-corregir
// ============================================================
describe('P1-1 ajuste cerrado: re-corregir tras cierre no cuenta dos veces', () => {
  it('repro: merma −10@10, corregir −4 (comp +6 valor 60), cerrar (foto 60), re-corregir −7 → actual −30', async () => {
    await sembrarCafe(10, 20);
    const aj = await registrarAjuste(-10); // pérdida 100, stock 10
    await cerrarSobreAjuste(aj, -100);
    await corregirAjuste(aj.id, -4);
    let comps = await compsAjuste(aj.id);
    expect(comps).toHaveLength(1);
    expect(comps[0].cantidad).toBe(6);
    const loteComp = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + comps[0].id);
    expect(loteComp.cantidadInicial * loteComp.costo).toBe(60);
    expect(stock()).toBe(16);
    const compViejo = { ...comps[0] };

    await cargarTodo();
    const cierre2 = await useCierresStore().cerrarPeriodo();
    expect(cierre2.ganancia).toBe(60);
    await cargarTodo();
    expect(await gananciasAcumuladasFrescas()).toBe(-40);

    await corregirAjuste(aj.id, -7);
    comps = await compsAjuste(aj.id);
    expect(comps).toHaveLength(2);
    expect(comps.find((c) => c.id === compViejo.id)).toEqual(compViejo);
    const nuevo = comps.find((c) => c.id !== compViejo.id);
    expect(nuevo.cantidad).toBe(-3);
    expect(nuevo.costoPerdida).toBe(30);
    expect(stock()).toBe(13);
    expect(useAjustesStore().mermasPeriodo).toBe(30);
    expect(useCierresStore().sobrantesPeriodo).toBe(0);
    expect(await gananciasAcumuladasFrescas()).toBe(-70);
    // Respaldo con los dos compensatorios pasa el validador.
    const respaldo = {
      productos: await db.productos.toArray(),
      ajustes: await db.ajustes.toArray(),
      lotes: await db.lotes.toArray(),
      arqueos: [],
      movCaja: [],
    };
    expect(validarEsquema(respaldo).ok).toBe(true);
  });

  it('compatibilidad: compensatorio corr-<id> sin sufijo cuenta como previo', async () => {
    await sembrarCafe(10, 20);
    const aj = await registrarAjuste(-10);
    await cerrarSobreAjuste(aj, -100);
    await corregirAjuste(aj.id, -4);
    // Simular OTA anterior: renombrar el compensatorio y su lote a
    // los ids sin sufijo, y cerrar el período encima.
    const comp = (await compsAjuste(aj.id))[0];
    const loteComp = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + comp.id);
    await db.ajustes.delete(comp.id);
    await db.ajustes.put({ ...comp, id: 'corr-' + aj.id });
    await db.lotes.delete(loteComp.id);
    await db.lotes.put({ ...loteComp, id: 'lote-corr-' + aj.id, compraId: 'aj-corr-' + aj.id });
    const original = await db.ajustes.get(aj.id);
    await db.ajustes.put({
      ...original,
      correcciones: original.correcciones.map((c) => ({ ...c, compensatorioId: 'corr-' + aj.id })),
    });
    await cargarTodo();
    const cierre2 = await useCierresStore().cerrarPeriodo();
    expect(cierre2.ganancia).toBe(60);
    await cargarTodo();

    await corregirAjuste(aj.id, -7);
    const comps = await compsAjuste(aj.id);
    expect(comps).toHaveLength(2);
    expect(comps.find((c) => c.id === 'corr-' + aj.id)).toMatchObject({ cantidad: 6 });
    expect(comps.find((c) => c.id !== 'corr-' + aj.id)).toMatchObject({ cantidad: -3, costoPerdida: 30 });
    expect(stock()).toBe(13);
    expect(await gananciasAcumuladasFrescas()).toBe(-70);
  });

  it('sync dos bases tras re-corregir: mismo stock y un compensatorio por período', async () => {
    await sembrarCafe(10, 20);
    const aj = await registrarAjuste(-10);
    await cerrarSobreAjuste(aj, -100);
    await corregirAjuste(aj.id, -4);
    await cargarTodo();
    await useCierresStore().cerrarPeriodo();
    await cargarTodo();
    await corregirAjuste(aj.id, -7);
    const B = new TiendaProDB('RevisionAjusteB');
    const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_b' }) };
    try {
      const filas = (await obtenerEstadoCompleto({ db, seg: seguimiento })).filter((f) =>
        ['productos', 'ajustes', 'lotes'].includes(f.tabla)
      );
      await aplicarRemotas(ctxB, filas, 'prueba');
      await aplicarRemotas(ctxB, filas, 'prueba');
      const stockB = (await B.lotes.toArray()).reduce((s, l) => s + l.cantidadInicial - l.cantidadVendida, 0);
      expect(stockB).toBe(13);
      expect((await B.ajustes.toArray()).filter((a) => a.corrigeA === aj.id)).toHaveLength(2);
    } finally {
      await B.delete();
    }
  });
});

// ============================================================
// P1-2 reconciliación no inventa stock
// ============================================================
describe('P1-2 reconciliarCompensatorios no inventa stock', () => {
  it('vender desde el lote compensatorio y recargar no mueve stock ni valor', async () => {
    await sembrarCafe(1, 20);
    const aj = await registrarAjuste(-10); // stock 10
    await cerrarSobreAjuste(aj, -10);
    await corregirAjuste(aj.id, -4); // comp +6, stock 16
    const comp = (await compsAjuste(aj.id))[0];
    const loteComp = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + comp.id);
    await db.lotes.put({ ...loteComp, cantidadVendida: 2 }); // se vendieron 2
    await cargarTodo();
    expect(stock()).toBe(14);
    expect(useCierresStore().sobrantesPeriodo).toBe(6);
    await useAjustesStore().cargarAjustes();
    await cargarTodo();
    expect(stock()).toBe(14);
    expect(useCierresStore().sobrantesPeriodo).toBe(6);
    const loteDespues = await db.lotes.get(loteComp.id);
    expect(loteDespues.cantidadInicial).toBe(6);
    expect(loteDespues.cantidadVendida).toBe(2);
  });

  it('huérfano con ventas no se borra ni inventa: se neutraliza; sin ventas se borra', async () => {
    await sembrarCafe(1, 20);
    await db.ajustes.put({
      id: 'aj-huerfano',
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
          compensatorioId: 'corr-aj-huerfano',
        },
      ],
    });
    await db.ajustes.put({
      id: 'corr-aj-huerfano',
      fecha: hace(0),
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: -4,
      motivo: 'error',
      costoPerdida: 12,
      corrigeA: 'aj-huerfano',
    });
    await db.lotes.put({
      id: 'lote-corr-aj-huerfano',
      compraId: 'aj-corr-aj-huerfano',
      productoId: 'p1',
      productoNombre: 'Café',
      cantidadInicial: 6,
      cantidadVendida: 2,
      costo: 1,
      fecha: hace(0),
    });
    await cargarTodo(); // cargar reconcilia
    const lote = await db.lotes.get('lote-corr-aj-huerfano');
    expect(lote).toBeTruthy();
    expect(lote.cantidadInicial).toBe(2);
    expect(lote.cantidadVendida).toBe(2);
    expect(lote.costo).toBe(0);
    expect(stock()).toBe(20);
    // Sin ventas: se borra (también cubierto en corregir-ajuste).
    await db.lotes.put({ ...lote, cantidadInicial: 6, cantidadVendida: 0, costo: 1 });
    await cargarTodo();
    expect(await db.lotes.get('lote-corr-aj-huerfano')).toBeUndefined();
  });
});

// ============================================================
// P2 sobrante parcialmente vendido
// ============================================================
describe('P2 sobrante parcialmente vendido', () => {
  it('sobrante +10 vendidos 6, corregir +7: disponible 1 sin tocar otros lotes', async () => {
    await sembrarCafe(1, 20);
    const aj = await registrarAjuste(10, 2); // stock 30
    const loteAj = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + aj.id);
    await db.lotes.put({ ...loteAj, cantidadVendida: 6 });
    await cargarTodo();
    expect(stock()).toBe(24);
    await corregirAjuste(aj.id, 7, 2);
    expect(stock()).toBe(21);
    const loteDespues = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + aj.id);
    expect(loteDespues.cantidadInicial).toBe(7);
    expect(loteDespues.cantidadVendida).toBe(6);
    expect(loteDespues.cantidadInicial - loteDespues.cantidadVendida).toBe(1);
    expect(loteDespues.cantidadInicial * loteDespues.costo).toBe(14);
    expect((await db.lotes.get('lA')).cantidadVendida).toBe(0);
    expect((await db.ajustes.get(aj.id)).lotesUsados).toBeUndefined();
    expect(useCierresStore().sobrantesPeriodo).toBe(14);
  });

  it('corregir por debajo de lo vendido registra el resto y re-corregir lo restaura', async () => {
    await sembrarCafe(1, 20);
    const aj = await registrarAjuste(10, 2);
    const loteAj = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + aj.id);
    await db.lotes.put({ ...loteAj, cantidadVendida: 6 });
    await cargarTodo();
    await corregirAjuste(aj.id, 4, 2); // delta -6: 4 de su lote + resto 2
    expect(stock()).toBe(18);
    const fila = await db.ajustes.get(aj.id);
    expect(fila.lotesUsados).toEqual([{ loteId: 'lA', cantidad: 2, costo: 1 }]);
    await corregirAjuste(aj.id, 7, 2);
    expect(stock()).toBe(21);
    expect((await db.lotes.get('lA')).cantidadVendida).toBe(0);
    expect((await db.ajustes.get(aj.id)).lotesUsados).toBeUndefined();
  });
});

// ============================================================
// P2 no-op repara desajuste sync
// ============================================================
describe('P2 no-op repara desajuste sync sin rastro nuevo', () => {
  it('arqueo: compensatorio ganador LWW distinto se reescribe al corregir al valor mostrado', async () => {
    const cfg = useConfigStore().cfg;
    cfg.capitalInicial = 1000;
    const inicio = new Date(Date.now() - 30 * DIA);
    inicio.setHours(0, 0, 0, 0);
    await fijarPeriodo(inicio.toISOString());
    const caja = useCajaStore();
    const arqueo = await caja.hacerArqueo(1500, 500, '');
    await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    const comp = (await compsArqueo(arqueo.id))[0];
    await db.movCaja.put({ ...comp, monto: 999 }); // ganó otro compensatorio
    await cargarTodo();
    expect(caja.saldoCaja).toBe(501);
    const r = await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    expect(r.yaEstaba).toBe(true);
    expect((await compsArqueo(arqueo.id))[0]).toMatchObject({ tipo: 'egreso', monto: 400 });
    expect(caja.saldoCaja).toBe(1100);
    expect((await db.arqueos.get(arqueo.id)).correcciones).toHaveLength(1);
  });

  it('ajuste cerrado: compensatorio ganador distinto se reescribe contra el rastro', async () => {
    await sembrarCafe(1, 20);
    const aj = await registrarAjuste(-10);
    await cerrarSobreAjuste(aj, -10);
    await corregirAjuste(aj.id, -4); // comp +6, stock 16
    const comp = (await compsAjuste(aj.id))[0];
    const loteComp = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + comp.id);
    // Ganó un compensatorio +2 con su lote +2: efectivo mostrado -8.
    await db.ajustes.put({ ...comp, cantidad: 2 });
    await db.lotes.put({ ...loteComp, cantidadInicial: 2, cantidadVendida: 0, costo: 1 });
    await cargarTodo();
    expect(stock()).toBe(12);
    const r = await corregirAjuste(aj.id, -8); // el valor ya mostrado
    expect(r.sinCambio).toBe(true);
    expect(r.despuesCantidad).toBe(-4);
    expect((await compsAjuste(aj.id))[0].cantidad).toBe(6);
    expect(stock()).toBe(16);
    expect((await db.ajustes.get(aj.id)).correcciones).toHaveLength(1);
  });

  it('ajuste en su fila: lote sobrante ganador distinto se reescribe', async () => {
    await sembrarCafe(1, 20);
    const aj = await registrarAjuste(10, 2);
    await corregirAjuste(aj.id, 4, 2); // stock 24, valor 8
    const loteAj = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + aj.id);
    await db.lotes.put({ ...loteAj, cantidadInicial: 10, cantidadVendida: 0, costo: 2 });
    await cargarTodo();
    expect(stock()).toBe(30);
    const r = await corregirAjuste(aj.id, 4, 2);
    expect(r.sinCambio).toBe(true);
    const loteDespues = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + aj.id);
    expect(loteDespues.cantidadInicial).toBe(4);
    expect(stock()).toBe(24);
    expect((await db.ajustes.get(aj.id)).correcciones).toHaveLength(1);
  });
});

// ============================================================
// P2 WiFi / pausa / importar
// ============================================================
describe('P2 WiFi sin guarda de pausa tras restaurar', () => {
  it('con pausa activa iniciar/empujar/sincronizar no tocan el otro teléfono; reanudar vuelve', async () => {
    const nube = useNubeStore();
    const red = useRedTiendaStore();
    await nube.pausarSyncFondo();
    expect(nube.syncPausada).toBe(true);
    let fabricaLlamada = false;
    const r = await red.iniciar({
      abrirCanal: async () => {
        fabricaLlamada = true;
        throw new Error('no-debe-llamarse');
      },
    });
    expect(r).toBe('en-pausa');
    expect(fabricaLlamada).toBe(false);
    expect(await red.empujarAhora()).toBe(false);
    expect(await red.sincronizarAhora()).toBe('sin-conexion');
    await red.pedirCambiosPendientes();
    expect(red.estado).toBe('apagado');

    await nube.reanudarSyncFondo();
    expect(nube.syncPausada).toBe(false);
    // Sin equipo emparejado vuelve al camino normal (no 'en-pausa').
    expect(await red.iniciar()).toBe('sin-equipo');
    red.detener();
  });

  it('importar pausa antes de la transacción y espera a que sincronizando caiga', async () => {
    const nube = useNubeStore();
    nube.sincronizando = true;
    let termino = false;
    const promesa = useBackupStore()
      .importarData({ productos: [], version: 17 })
      .then(() => {
        termino = true;
      });
    await pausa(120);
    expect(nube.syncPausada).toBe(true);
    expect(termino).toBe(false);
    nube.sincronizando = false;
    await promesa;
    expect(termino).toBe(true);
    expect(nube.syncPausada).toBe(true);
    expect((await db.config.get('syncPausada'))?.value).toBe(true);
  });
});

// ============================================================
// P2 miles con un separador: dinero sí, cantidad no
// ============================================================
describe('P2 miles con un separador', () => {
  it('dinero: 10,000 / 12.300 / 1,000 son miles; 1,50 sigue decimal', () => {
    expect(nDinero('10,000')).toBe(10000);
    expect(nDinero('12.300')).toBe(12300);
    expect(nDinero('1,000')).toBe(1000);
    expect(nDinero('1,50')).toBe(1.5);
    expect(nDinero('0,500')).toBe(0.5);
    expect(nDinero('1.000,50')).toBe(1000.5);
    expect(nDinero('-10,000')).toBe(-10000);
  });

  it('cantidad: 1,500 sigue siendo 1.5 y 10,000 no se vuelve miles', () => {
    expect(n('1,500')).toBe(1.5);
    expect(n('10,000')).toBe(10);
    expect(n('1,50')).toBe(1.5);
  });

  it('basura 1..5 y 1.000.50 no inventa 15 ni 100050', () => {
    expect(n('1..5')).toBe(0);
    expect(n('1.000.50')).toBe(0);
    expect(nDinero('1..5')).toBe(0);
    expect(nDinero('1.000.50')).toBe(0);
    expect(parsearNumeroTexto('1..5', true)).toBeNaN();
    expect(parsearNumeroTexto('1.000.50', false)).toBeNaN();
    expect(parsearNumeroTexto('1.000,50', true)).toBe(1000.5);
    expect(parsearNumeroTexto('10,000', true)).toBe(10000);
    expect(parsearNumeroTexto('1,500', false)).toBe(1.5);
  });

  it('abonar «10,000» guarda 10000', async () => {
    const ahora = new Date().toISOString();
    const fiado = {
      id: 'f1',
      ventaId: 'v1',
      cliente: 'María',
      clienteId: null,
      total: 20000,
      abonado: 0,
      saldoPendiente: 20000,
      fechaVenta: ahora,
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [],
    };
    await db.fiados.put(fiado);
    const w = mount(AbonoFiadoModal, { props: { fiado }, attachTo: document.body });
    await flushPromises();
    await w.find('#abono-monto').setValue('10,000');
    await w
      .findAll('button')
      .find((b) => b.text() === 'Registrar abono')
      .trigger('click');
    await flushPromises();
    await pausa(60);
    const guardado = await db.fiados.get('f1');
    expect(guardado.abonos[0].monto).toBe(10000);
    expect(guardado.saldoPendiente).toBe(10000);
    w.unmount();
  });

  it('diálogo corregir: dinero «10,000» y «1.000,50»; cantidad «1,500» = 1.5; costo dinero', async () => {
    const montar = (props) =>
      mount(CorregirRegistroModal, {
        props: {
          abierto: true,
          clave: 'x1',
          titulo: 'Corregir',
          contexto: '',
          etiquetaValor: 'Valor',
          valorActual: 5,
          motivoExtra: 'Conteo equivocado',
          textoAnular: 'Anular',
          resumen: (v) => 'Quedará en ' + v,
          ...props,
        },
        attachTo: document.body,
        global: { stubs: { teleport: { template: '<div><slot /></div>' } } },
      });
    let guardar = vi.fn(async () => {});
    let w = montar({ guardar });
    await flushPromises();
    await w.find('input[inputmode="decimal"]').setValue('10,000');
    await w
      .findAll('button')
      .find((b) => b.text() === 'Guardar corrección')
      .trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0].valor).toBe(10000);
    w.unmount();

    guardar = vi.fn(async () => {});
    w = montar({ guardar });
    await flushPromises();
    await w.find('input[inputmode="decimal"]').setValue('1.000,50');
    await w
      .findAll('button')
      .find((b) => b.text() === 'Guardar corrección')
      .trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0].valor).toBe(1000.5);
    w.unmount();

    guardar = vi.fn(async () => {});
    w = montar({ guardar, conSigno: true, valorActual: -5, costoUnitarioActual: 2 });
    await flushPromises();
    await w.find('input[inputmode="decimal"]').setValue('1,500');
    await w
      .findAll('button')
      .find((b) => b.text() === 'Guardar corrección')
      .trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0].valor).toBe(-1.5);
    w.unmount();

    // Basura en el diálogo: no guarda, frase de inválido.
    guardar = vi.fn(async () => {});
    w = montar({ guardar });
    await flushPromises();
    await w.find('input[inputmode="decimal"]').setValue('1..5');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toContain('0 o más');
    expect(
      w
        .findAll('button')
        .find((b) => b.text() === 'Guardar corrección')
        .attributes('disabled')
    ).toBeDefined();
    w.unmount();
  });
});

// ============================================================
// P3 baratos
// ============================================================
describe('P3 centavo, resumen y tope', () => {
  it('centavo de arqueo sin movimiento no se descuenta al corregir', async () => {
    const cfg = useConfigStore().cfg;
    cfg.capitalInicial = 1000;
    await fijarPeriodo(hace(30));
    const caja = useCajaStore();
    const arqueo = await caja.hacerArqueo(1000.01, 0.01, '');
    expect(await db.movCaja.count()).toBe(0);
    await caja.corregirArqueo(arqueo.id, 900, 'Error al teclear');
    const comp = (await compsArqueo(arqueo.id))[0];
    expect(comp).toMatchObject({ tipo: 'egreso', monto: 100 });
    expect(caja.saldoCaja).toBe(900);
  });

  it('resumen corregir ajuste no anuncia pérdida proporcional falsa y bloqueo dice el tope real', async () => {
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
    await registrarAjuste(-12); // pérdida 16, stock 8; cola real al devolver a -5: quedan 5@1 = 5, no 6.67
    const w = mount(MermaAjuste, {
      attachTo: document.body,
      global: {
        components: { Icon: AppIcon },
        stubs: { teleport: { template: '<div><slot /></div>' } },
      },
    });
    await flushPromises();
    await w
      .findAll('button')
      .find((b) => b.attributes('title') === 'Corregir')
      .trigger('click');
    await flushPromises();
    const input = w.find('input[id^="corregir-valor-"]');
    await input.setValue('5');
    await flushPromises();
    const resumen = w.find('.corregir-resumen').text();
    expect(resumen).toContain('la pérdida registrada bajará');
    expect(resumen).not.toContain('$6.67');
    expect(resumen).not.toMatch(/de \$16\.00 a \$/);
    await input.setValue('99');
    await flushPromises();
    // Quedan 8, antes quitar 12: tope real quitar 20, no «hasta 8».
    expect(w.find('.corregir-resumen').text()).toContain('corrige solo hasta quitar 20');
    w.unmount();
  });
});

describe('bordes compensatorio por período', () => {
  it('re-corregir en el mismo período con ventas del lote compensatorio', async () => {
    await sembrarCafe(1, 20);
    const aj = await registrarAjuste(-10);
    await cerrarSobreAjuste(aj, -10);
    await corregirAjuste(aj.id, -4); // comp +6, stock 16
    const comp = (await compsAjuste(aj.id))[0];
    const loteComp = (await db.lotes.toArray()).find((l) => l.compraId === 'aj-' + comp.id);
    await db.lotes.put({ ...loteComp, cantidadVendida: 2 });
    await cargarTodo();
    expect(stock()).toBe(14);
    await corregirAjuste(aj.id, -7); // comp +3, disponible objetivo 1
    expect(stock()).toBe(11);
    expect((await compsAjuste(aj.id))[0].cantidad).toBe(3);
    expect(useCierresStore().sobrantesPeriodo).toBe(3);
    expect(await gananciasAcumuladasFrescas()).toBe(-7);
  });

  it('modo par (solo costo) tras cierre: re-corregir costo lleva solo el delta', async () => {
    await sembrarCafe(1, 20);
    const aj = await registrarAjuste(10, 100); // sobrante valor 1000, stock 30
    await cerrarSobreAjuste(aj, 1000);
    await corregirAjuste(aj.id, 10, 1); // par: reversión 1000 + nuevo 10
    expect(await gananciasAcumuladasFrescas()).toBe(10);
    await cargarTodo();
    const cierre2 = await useCierresStore().cerrarPeriodo();
    expect(cierre2.ganancia).toBe(-990);
    await cargarTodo();
    await corregirAjuste(aj.id, 10, 2); // valor 20: delta +10 hoy
    expect(stock()).toBe(30);
    expect(await gananciasAcumuladasFrescas()).toBe(20);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(10);
  });
});

afterAll(async () => {
  // Bases de dos teléfonos se borran en cada test.
});
