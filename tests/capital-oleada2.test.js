/**
 * Oleada 2 zona CAPITAL (frentes 05/06/19/22): dejar ganancia en la
 * tienda (par enlazado, sin guarda de efectivo, Deshacer, huérfanos
 * de sync), tarjeta de patrimonio desde balanceGeneral, corregir
 * movimiento del dueño con rastro (salida en 2 filas atómica) y
 * Resúmenes honestos. Antes/después de caja, capital, ganancia y
 * libro en cada caso; período cerrado, doble toque, sync simulado
 * entre dos bases y respaldo viejo/nuevo.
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

import { db, seguimiento, TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerCambiosDesde } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { saldoCajaFresco, saldoCajaDe } from '../src/services/saldoCaja';
import { puedesSacarAhora } from '../src/services/puedesSacar';
import {
  generarAsientos,
  balanceGeneral,
  regenerarAsientos,
  regenerarAsientosPorRefs,
  CUENTAS,
} from '../src/services/libroDiario';
import { leerDatosLibro } from '../src/services/libroDiarioRegeneracion';
import { patrimonioDesdeDatos, calcularPatrimonioHoy } from '../src/services/patrimonioHoy';
import { detectarHuerfanosTraspaso } from '../src/services/traspasoGanancia';
import { useHistorialCaja } from '../src/views/caja/useHistorialCaja';
import { avisoCeroDeMasMeter, fraseDejarGanancia } from '../src/views/caja/useMovimientoDuenoCaja';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';
const TABLAS = [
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
  'pasivos',
  'auditorias',
  'config',
  'cambios',
  'descartes',
  'syncMeta',
  'fiados',
  'clientes',
  'turnos',
];

async function cargarCapital() {
  const c = useCapitalStore();
  await Promise.all([
    c.cargarCapital(),
    c.cargarRetiros(),
    useVentasStore().cargarVentas(),
    useCierresStore().asegurarCierres(),
  ]);
  return c;
}

async function sembrarVenta({
  id = 'v1',
  total,
  ganancia,
  costo = 0,
  metodoPago = 'efectivo',
  fecha = '2026-10-05T12:00:00.000Z',
}) {
  await db.ventas.put({
    id,
    fecha,
    metodoPago,
    total,
    ganancia,
    anulada: false,
    items: [
      { productoId: 'px', nombre: 'X', cantidad: 1, unidad: '', precio: total, costo, ganancia, lotesUsados: [] },
    ],
  });
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await Promise.all(TABLAS.map((t) => db.table(t).clear()));
  const config = useConfigStore();
  config.cfg.periodoInicio = PERIODO_INI;
  config.cfg.capitalInicial = 0;
  await db.config.put({ key: 'cfg', value: { capitalInicial: 0, periodoInicio: PERIODO_INI } });
});

describe('dejar ganancia en la tienda (frente 05)', () => {
  it('ganancia en fiado: deja todo sin guarda de efectivo; caja y puedes-sacar intactos', async () => {
    const config = useConfigStore();
    config.cfg.capitalInicial = 300;
    await db.config.put({ key: 'cfg', value: { capitalInicial: 300, periodoInicio: PERIODO_INI } });
    await sembrarVenta({ total: 5000, ganancia: 5000, metodoPago: 'fiado' });
    const capital = await cargarCapital();
    expect(capital.gananciaDisponible).toBe(5000);
    expect(await saldoCajaFresco()).toBe(300);
    expect(puedesSacarAhora(capital.disponibleDueno, 300)).toBe(300);

    const r = await capital.dejarGananciaEnTienda({ monto: 5000 });
    expect(r.gananciaDespues).toBe(0);
    expect(capital.gananciaDisponible).toBe(0);
    expect(capital.capitalDisponible).toBe(5300);
    expect(capital.disponibleDueno).toBe(5300);
    expect(capital.sacadoTotal).toBe(0);
    expect(await saldoCajaFresco()).toBe(300);
    expect(puedesSacarAhora(capital.disponibleDueno, await saldoCajaFresco())).toBe(300);

    const caps = await db.capital.toArray();
    const rets = await db.retiros.toArray();
    expect(caps).toHaveLength(1);
    expect(rets).toHaveLength(1);
    expect(caps[0].traspasoId).toBe(r.traspasoId);
    expect(rets[0].traspasoId).toBe(r.traspasoId);
    expect(rets[0].tipoRetiro).toBe('ganancia');
    expect(caps[0].tipo).toBeUndefined();
    // Compat teléfono viejo: las fórmulas de siempre con el par dan
    // los mismos totales (caja neta cero).
    expect(
      saldoCajaDe({
        capitalInicial: 300,
        capital: caps,
        socios: [],
        ventas: [],
        compras: [],
        retiros: rets,
        movCaja: [],
      })
    ).toBe(300);

    // Libro: UN asiento sin Caja y BG cuadra; patrimonio identidad.
    const datos = await leerDatosLibro();
    const asientos = generarAsientos(datos);
    const traspaso = asientos.filter((a) => a.refTipo === 'traspasoGanancia');
    expect(traspaso).toHaveLength(1);
    expect(traspaso[0].cuentaDebe).toBe(CUENTAS.RETIROS_GANANCIA);
    expect(traspaso[0].cuentaHaber).toBe(CUENTAS.CAPITAL);
    expect(asientos.some((a) => a.id.startsWith('aporte:') || a.id.startsWith('retiro:'))).toBe(false);
    const bg = balanceGeneral(asientos);
    expect(bg.cuadra).toBe(true);
    expect(bg.caja).toBe(300);
    const pat = patrimonioDesdeDatos(datos);
    expect(pat.pusiste + pat.ganado - pat.sacaste).toBe(pat.bg.totalPatrimonio);
    expect(pat.dejadoEnTienda).toBe(5000);
    expect(pat.sacaste).toBe(0);
  });

  it('más que la ganancia disponible rechaza sin escribir ninguna fila', async () => {
    await sembrarVenta({ total: 100, ganancia: 100 });
    const capital = await cargarCapital();
    await expect(capital.dejarGananciaEnTienda({ monto: 101 })).rejects.toThrow(/El monto máximo a capitalizar es/);
    expect(await db.capital.count()).toBe(0);
    expect(await db.retiros.count()).toBe(0);
  });

  it('doble llamada concurrente por todo: un solo par, ambas confirman el mismo', async () => {
    // Con diario de intención la doble llamada idéntica es la misma
    // operación (como el abono/retiro): confirma el mismo par sin
    // duplicar, en vez de rebotar la segunda.
    await sembrarVenta({ total: 100, ganancia: 100 });
    const capital = await cargarCapital();
    const [r1, r2] = await Promise.all([
      capital.dejarGananciaEnTienda({ monto: 100 }),
      capital.dejarGananciaEnTienda({ monto: 100 }),
    ]);
    expect(r2.traspasoId).toBe(r1.traspasoId);
    expect(await db.capital.count()).toBe(1);
    expect(await db.retiros.count()).toBe(1);
  });

  it('corregir y deshacer el par como unidad, con rastro y sin borrar en duro', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    const capital = await cargarCapital();
    const r = await capital.dejarGananciaEnTienda({ monto: 800 });
    const corr = await capital.corregirDejarGanancia(r.traspasoId, 300, 'Error al teclear');
    expect(corr).toEqual({ cambiado: true, antesMonto: 800, despuesMonto: 300 });
    expect(capital.gananciaDisponible).toBe(700);
    expect(capital.capitalDisponible).toBe(300);
    // Doble toque: mismo monto no-op, sin rastro nuevo.
    const otra = await capital.corregirDejarGanancia(r.traspasoId, 300, 'Error al teclear');
    expect(otra.cambiado).toBe(false);
    expect((await db.capital.toArray())[0].correcciones).toHaveLength(1);

    await capital.deshacerDejarGanancia(r.traspasoId);
    expect(capital.gananciaDisponible).toBe(1000);
    expect(capital.capitalDisponible).toBe(0);
    const caps = await db.capital.toArray();
    const rets = await db.retiros.toArray();
    expect(caps[0].monto).toBe(0);
    expect(caps[0].anulado).toBe(true);
    expect(rets[0].anulado).toBe(true);
    expect(caps[0].correcciones.at(-1)).toMatchObject({ antesMonto: 300, despuesMonto: 0 });
    // Libro neto cero con rastro.
    const asientos = generarAsientos(await leerDatosLibro());
    const bg = balanceGeneral(asientos);
    expect(bg.cuadra).toBe(true);
    expect(bg.retirosGanancia).toBe(0);
    expect(bg.capital).toBe(0);
  });

  it('período cerrado: se fecha hoy y el cierre no se reescribe', async () => {
    await db.cierres.put({
      id: 'c1',
      periodo: 'septiembre',
      periodoInicio: '2026-08-01T00:00:00.000Z',
      periodoFin: PERIODO_INI,
      fechaCierre: PERIODO_INI,
      ganancia: 900,
      porCobrar: 50,
    });
    const capital = await cargarCapital();
    expect(capital.gananciaDisponible).toBe(900);
    const r = await capital.dejarGananciaEnTienda({ monto: 900 });
    const fila = (await db.retiros.toArray())[0];
    expect(fila.fecha >= PERIODO_INI).toBe(true);
    expect(fila.traspasoId).toBe(r.traspasoId);
    expect((await db.cierres.get('c1')).ganancia).toBe(900);
  });

  it('frase de efecto y aviso de cero de más', () => {
    const frase = fraseDejarGanancia({ monto: 5000, gananciaDisponible: 5000, inversion: 300, saldoCaja: 300 });
    expect(frase).toContain('El efectivo en caja no cambia');
    expect(frase).toContain('la inversión aumentará a $5,300.00');
    expect(frase).toContain('mercancía o cuentas por cobrar');
    expect(avisoCeroDeMasMeter(100000, 100, 100, true)).toContain('cero de más');
    expect(avisoCeroDeMasMeter(100000, 0, 0, false)).toBeNull();
    expect(avisoCeroDeMasMeter(500, 100, 100, true)).toBeNull();
  });
});

describe('medios pares por sync (frente 05, condición que manda)', () => {
  const B = new TiendaProDB('CapitalOleada2B');
  const ctxA = { db, seg: seguimiento };
  const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };
  afterAll(async () => {
    await B.delete();
  });

  async function limpiarB() {
    for (const t of TABLAS_SINCRONIZABLES) await B.table(t).clear();
    await B.cambios.clear();
    await B.descartes.clear();
  }

  it('sync completo no duplica; medio par se detecta y al llegar la otra mitad se completa', async () => {
    await limpiarB();
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    const capital = await cargarCapital();
    await db.cambios.clear();
    await capital.dejarGananciaEnTienda({ monto: 600 });
    const { filas } = await obtenerCambiosDesde(ctxA, 0);
    const delPar = filas.filter((f) => f.tabla === 'capital' || f.tabla === 'retiros');
    expect(delPar).toHaveLength(2);
    expect(delPar.every((f) => f.datos.traspasoId)).toBe(true);

    // Llega solo el aporte: huérfano solo-aporte en B.
    const soloAporte = delPar.filter((f) => f.tabla === 'capital');
    await aplicarRemotas(ctxB, soloAporte, 'wifi');
    let huerfanos = detectarHuerfanosTraspaso(await B.capital.toArray(), await B.retiros.toArray());
    expect(huerfanos).toHaveLength(1);
    expect(huerfanos[0]).toMatchObject({ falta: 'retiro', monto: 600 });

    // Llega la otra mitad y se reaplica todo: sin duplicar.
    await aplicarRemotas(ctxB, delPar, 'wifi');
    await aplicarRemotas(ctxB, delPar, 'wifi');
    expect(await B.capital.count()).toBe(1);
    expect(await B.retiros.count()).toBe(1);
    huerfanos = detectarHuerfanosTraspaso(await B.capital.toArray(), await B.retiros.toArray());
    expect(huerfanos).toHaveLength(0);
  });

  it('huérfano solo-aporte capa lo sacable y la reparación guiada completa o deshace', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    await db.capital.put({
      id: 'k-huerfano',
      fecha: '2026-10-06T10:00:00.000Z',
      monto: 600,
      nota: 'Ganancia dejada en la tienda',
      socioId: null,
      traspasoId: 'trasp-huerfano',
    });
    const capital = await cargarCapital();
    expect(capital.huerfanosTraspaso).toHaveLength(1);
    expect(capital.fantasmaDejado).toBe(600);
    // Sin capa serían 1000 ganancia + 600 capital fantasma.
    expect(capital.disponibleDueno).toBe(1000);
    await expect(capital.registrarSalidaDueno({ monto: 1600, concepto: 'todo', saco: 'ganancia' })).rejects.toThrow();

    await capital.repararTraspasoHuerfano('trasp-huerfano', 'completar');
    expect(capital.huerfanosTraspaso).toHaveLength(0);
    expect(capital.gananciaDisponible).toBe(400);
    expect(capital.capitalDisponible).toBe(600);
    expect(await saldoCajaFresco()).toBe(1000);
  });

  it('huérfano solo-retiro: avisa y deshacer lo deja como estaba', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    await db.retiros.put({
      id: 'r-huerfano',
      fecha: '2026-10-06T10:00:00.000Z',
      monto: 600,
      concepto: 'Ganancia dejada en la tienda',
      tipoRetiro: 'ganancia',
      socioId: null,
      traspasoId: 'trasp-h2',
    });
    const capital = await cargarCapital();
    expect(capital.huerfanosTraspaso[0]).toMatchObject({ falta: 'aporte', monto: 600 });
    expect(capital.fantasmaDejado).toBe(0);
    await capital.repararTraspasoHuerfano('trasp-h2', 'deshacer');
    expect(capital.huerfanosTraspaso).toHaveLength(0);
    expect(capital.gananciaDisponible).toBe(1000);
    expect((await db.retiros.get('r-huerfano')).anulado).toBe(true);
  });
});

describe('corregir movimiento del dueño (frente 19)', () => {
  it('salida que cruza ganancia→capital: una fila en historial y corrección atómica en 2 filas', async () => {
    const config = useConfigStore();
    config.cfg.capitalInicial = 1000;
    await db.config.put({ key: 'cfg', value: { capitalInicial: 1000, periodoInicio: PERIODO_INI } });
    await sembrarVenta({ total: 200, ganancia: 200 });
    const capital = await cargarCapital();
    // Salida vieja con grupo (antes de los sacos): 200 ganancia + 100 capital.
    await db.retiros.bulkPut([
      {
        id: 'r-vieja-g',
        fecha: '2026-10-05T10:00:00.000Z',
        monto: 200,
        concepto: 'para la casa',
        tipoRetiro: 'ganancia',
        socioId: null,
        grupoId: 'grp-viejo',
      },
      {
        id: 'r-vieja-c',
        fecha: '2026-10-05T10:00:00.000Z',
        monto: 100,
        concepto: 'para la casa',
        tipoRetiro: 'capital',
        socioId: null,
        grupoId: 'grp-viejo',
      },
    ]);
    await capital.cargarRetiros();
    expect(await saldoCajaFresco()).toBe(900);

    const { historialUnico } = useHistorialCaja();
    const item = historialUnico.value.find((x) => x.titulo.includes('ganancias e inversión'));
    expect(item.monto).toBe(300);
    expect(item.corregible.ids).toHaveLength(2);

    // Corregir a la baja: la mitad capital se anula con rastro.
    const r = await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: item.corregible.ids,
      montoNuevo: 150,
      motivo: 'Error al teclear',
    });
    expect(r).toEqual({ cambiado: true, antesMonto: 300, despuesMonto: 150 });
    expect(await saldoCajaFresco()).toBe(1050);
    let filas = await db.retiros.toArray();
    expect(filas.find((x) => x.tipoRetiro === 'ganancia').monto).toBe(150);
    const cap = filas.find((x) => x.tipoRetiro === 'capital');
    expect(cap.monto).toBe(0);
    expect(cap.anulado).toBe(true);
    expect(cap.correcciones.at(-1)).toMatchObject({
      antesMonto: 100,
      despuesMonto: 0,
      antesTotal: 300,
      despuesTotal: 150,
    });

    // Corregir al alza cruzando otra vez: revive la mitad capital.
    await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: item.corregible.ids,
      montoNuevo: 400,
      motivo: 'Error al teclear',
    });
    filas = await db.retiros.toArray();
    expect(filas.find((x) => x.tipoRetiro === 'ganancia').monto).toBe(200);
    expect(filas.find((x) => x.tipoRetiro === 'capital').monto).toBe(200);
    expect(await saldoCajaFresco()).toBe(800);
    // Doble toque mismo monto: no-op.
    const otra = await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: item.corregible.ids,
      montoNuevo: 400,
      motivo: 'x',
    });
    expect(otra.cambiado).toBe(false);

    // Anular: todo a 0 con rastro, nada borrado; libro neto cero.
    await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: item.corregible.ids,
      montoNuevo: 0,
      motivo: 'No era ese dinero',
    });
    expect(await db.retiros.count()).toBe(2);
    expect(await saldoCajaFresco()).toBe(1200);
    const bg = balanceGeneral(generarAsientos(await leerDatosLibro()));
    expect(bg.cuadra).toBe(true);
    expect(bg.caja).toBe(1200);
    expect(bg.retirosGanancia).toBe(0);
  });

  it('corregir al alza valida excluyendo el grupo y rechaza el sobregiro real', async () => {
    const config = useConfigStore();
    config.cfg.capitalInicial = 500;
    await db.config.put({ key: 'cfg', value: { capitalInicial: 500, periodoInicio: PERIODO_INI } });
    const capital = await cargarCapital();
    const salida = await capital.registrarSalidaDueno({ monto: 400, concepto: 'para mí', saco: 'inversion' });
    // Sin excluir el grupo, 500 > disponible 100 y rechazaría; excluyendo cabe justo.
    const r = await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: salida.ids,
      montoNuevo: 500,
      motivo: 'Error al teclear',
    });
    expect(r.cambiado).toBe(true);
    await expect(
      capital.corregirMovimientoDueno({ tipo: 'sacar', ids: salida.ids, montoNuevo: 501, motivo: 'x' })
    ).rejects.toThrow(/El monto supera la inversión.*máximo de \$500\.00/);
  });

  it('salida vieja sin grupo: pareja exacta se agrupa; ambigua no se fusiona', async () => {
    await db.retiros.bulkPut([
      {
        id: 'rg',
        fecha: '2026-10-03T10:00:00.000Z',
        monto: 120,
        concepto: 'para la casa',
        tipoRetiro: 'ganancia',
        socioId: null,
      },
      {
        id: 'rc',
        fecha: '2026-10-03T10:00:00.000Z',
        monto: 80,
        concepto: 'para la casa',
        tipoRetiro: 'capital',
        socioId: null,
      },
      {
        id: 'ra1',
        fecha: '2026-10-04T10:00:00.000Z',
        monto: 10,
        concepto: 'otro',
        tipoRetiro: 'ganancia',
        socioId: null,
      },
      {
        id: 'ra2',
        fecha: '2026-10-04T10:00:00.000Z',
        monto: 20,
        concepto: 'otro',
        tipoRetiro: 'ganancia',
        socioId: null,
      },
      {
        id: 'ra3',
        fecha: '2026-10-04T10:00:00.000Z',
        monto: 30,
        concepto: 'otro',
        tipoRetiro: 'capital',
        socioId: null,
      },
    ]);
    await cargarCapital();
    const { historialUnico } = useHistorialCaja();
    const salidas = historialUnico.value.filter((x) => x.titulo.startsWith('Retiró'));
    expect(salidas.map((x) => x.monto).sort((a, b) => a - b)).toEqual([10, 20, 30, 200]);
    expect(salidas.filter((x) => x.avisoViejo)).toHaveLength(3);
  });

  it('corregir aporte: bajar lo ya gastado se bloquea; bajar lo que cabe, con rastro', async () => {
    const capital = await cargarCapital();
    await capital.registrarAporte({ monto: 500, nota: 'de mi bolsillo' });
    await db.compras.put({
      id: 'compra1',
      fecha: '2026-10-06T10:00:00.000Z',
      productoId: 'px',
      productoNombre: 'X',
      cantidad: 1,
      costo: 400,
      total: 400,
      anulada: false,
    });
    expect(await saldoCajaFresco()).toBe(100);
    const aporte = (await db.capital.toArray())[0];
    await expect(
      capital.corregirMovimientoDueno({ tipo: 'meter', ids: [aporte.id], montoNuevo: 0, motivo: 'Error al teclear' })
    ).rejects.toThrow(/No es posible/);
    expect((await db.capital.get(aporte.id)).monto).toBe(500);

    const r = await capital.corregirMovimientoDueno({
      tipo: 'meter',
      ids: [aporte.id],
      montoNuevo: 450,
      motivo: 'Error al teclear',
    });
    expect(r.cambiado).toBe(true);
    expect(await saldoCajaFresco()).toBe(50);
    expect((await db.capital.get(aporte.id)).correcciones.at(-1)).toMatchObject({ antesMonto: 500, despuesMonto: 450 });
    const bg = balanceGeneral(generarAsientos(await leerDatosLibro()));
    expect(bg.cuadra).toBe(true);
    expect(bg.caja).toBe(50);
  });
});

describe('patrimonio hoy (frente 06)', () => {
  it('dos bloques suman lo mismo con fiado, fuera de caja, banco viejo y sin costo', async () => {
    const datos = {
      capitalInicial: 1000,
      ventas: [
        {
          id: 'v1',
          fecha: '2026-10-01T10:00:00.000Z',
          metodoPago: 'fiado',
          total: 800,
          ganancia: 300,
          anulada: false,
          items: [{ productoId: 'p1', nombre: 'A', cantidad: 1, unidad: '', precio: 800, costo: 500, ganancia: 300 }],
        },
        {
          id: 'v2',
          fecha: '2026-10-02T10:00:00.000Z',
          metodoPago: 'transferencia',
          total: 200,
          ganancia: 200,
          anulada: false,
          items: [{ productoId: 'p1', nombre: 'A', cantidad: 1, unidad: '', precio: 200, costo: 0, ganancia: 200 }],
        },
      ],
      compras: [
        {
          id: 'c1',
          fecha: '2026-09-15T10:00:00.000Z',
          productoId: 'p1',
          cantidad: 2,
          costo: 500,
          total: 1000,
          anulada: false,
        },
      ],
      gastos: [
        {
          id: 'g1',
          fecha: '2026-10-03T10:00:00.000Z',
          concepto: 'Luz',
          categoria: 'Luz',
          monto: 100,
          saleDeCaja: false,
          metodoPago: 'efectivo',
        },
      ],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [
        { id: 'l1', productoId: 'p1', compraId: 'c1', cantidadInicial: 1, cantidadVendida: 0, costo: 500 },
        { id: 'l2', productoId: 'p2', compraId: 'aj-x', cantidadInicial: 3, cantidadVendida: 0, costo: 0 },
      ],
      socios: [],
      fiados: [],
    };
    const pat = patrimonioDesdeDatos(datos);
    expect(pat.bg.cuadra).toBe(true);
    expect(pat.pusiste + pat.ganado - pat.sacaste).toBe(pat.bg.totalPatrimonio);
    expect(pat.bg.caja + pat.bg.banco + pat.bg.tarjeta + pat.bg.inventario + pat.bg.porCobrar - pat.bg.fueraCaja).toBe(
      pat.bg.totalPatrimonio
    );
    expect(pat.bg.fueraCaja).toBe(100);
    expect(pat.bg.banco).toBe(200);
    expect(pat.sinCosto).toEqual({ lotes: 1, unidades: 3 });
    expect(pat.vacio).toBe(false);
  });

  it('vacío y negativo con signo, sin suelo en cero', async () => {
    const vacio = await calcularPatrimonioHoy();
    expect(vacio.vacio).toBe(true);
    await db.gastos.put({
      id: 'g1',
      fecha: '2026-10-03T10:00:00.000Z',
      concepto: 'Luz',
      categoria: 'Luz',
      monto: 100,
      saleDeCaja: true,
      metodoPago: 'efectivo',
    });
    const pat = await calcularPatrimonioHoy();
    expect(pat.bg.totalPatrimonio).toBe(-100);
    expect(pat.ganado).toBe(-100);
  });

  it('libro incremental con un solo ref del par regenera el asiento único', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    const capital = await cargarCapital();
    const r = await capital.dejarGananciaEnTienda({ monto: 600 });
    await regenerarAsientos();
    expect((await db.asientos.toArray()).filter((a) => a.refTipo === 'traspasoGanancia')).toHaveLength(1);
    await capital.corregirDejarGanancia(r.traspasoId, 250, 'Error al teclear');
    await regenerarAsientosPorRefs([{ tabla: 'retiros', id: r.retiroId }]);
    const asientos = await db.asientos.toArray();
    const bg = balanceGeneral(asientos);
    expect(bg.cuadra).toBe(true);
    expect(bg.retirosGanancia).toBe(250);
    expect(bg.capital).toBe(250);
    expect(bg.caja).toBe(1000);
  });
});

describe('respaldo viejo/nuevo', () => {
  it('respaldo nuevo con par y rastro importa; viejo sin campos también y se corrige', async () => {
    const b = useBackupStore();
    await b.importarData({
      version: 17,
      config: { capitalInicial: 1000, periodoInicio: PERIODO_INI },
      productos: [],
      ventas: [],
      compras: [],
      gastos: [],
      fiados: [],
      lotes: [],
      socios: [],
      distribuciones: [],
      capital: [
        {
          id: 'k1',
          fecha: '2026-10-01T10:00:00.000Z',
          monto: 600,
          nota: 'Ganancia dejada en la tienda',
          socioId: null,
          traspasoId: 'trasp-1',
        },
        { id: 'k2', fecha: '2026-10-02T10:00:00.000Z', monto: 100, nota: 'viejo', socioId: null },
      ],
      retiros: [
        {
          id: 'r1',
          fecha: '2026-10-01T10:00:00.000Z',
          monto: 600,
          concepto: 'Ganancia dejada en la tienda',
          tipoRetiro: 'ganancia',
          socioId: null,
          traspasoId: 'trasp-1',
        },
      ],
      cierres: [
        {
          id: 'c1',
          periodo: 'x',
          ganancia: 1000,
          periodoInicio: '2026-08-01T00:00:00.000Z',
          periodoFin: PERIODO_INI,
          fechaCierre: PERIODO_INI,
        },
      ],
    });
    const capital = await cargarCapital();
    expect(capital.huerfanosTraspaso).toHaveLength(0);
    expect(capital.gananciaDisponible).toBe(400);
    // Aporte viejo sin grupo/rastro se corrige igual.
    const r = await capital.corregirMovimientoDueno({
      tipo: 'meter',
      ids: ['k2'],
      montoNuevo: 50,
      motivo: 'Error al teclear',
    });
    expect(r.cambiado).toBe(true);
    expect((await db.capital.get('k2')).correcciones).toHaveLength(1);
  });
});

describe('superficie Caja', () => {
  it('tarjeta, tercer botón con frase de efecto y Corregir en historial', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    await cargarCapital();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() => expect(w.text()).toContain('Valor estimado de la tienda'));
    expect(w.text()).toContain('Capitalizar ganancias');
    const boton = w.findAll('button').filter((x) => x.text().includes('Capitalizar ganancias'))[0];
    await boton.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Ganancia disponible para capitalizar');
    await w.find('#dejar-monto').setValue('400');
    await flushPromises();
    expect(w.text()).toContain('El efectivo en caja no cambia');
    const confirmar = w.findAll('.modal button').filter((x) => x.text().trim() === 'Capitalizar ganancias')[0];
    await confirmar.trigger('click');
    await vi.waitFor(async () => expect(await db.retiros.count()).toBe(1));
    await flushPromises();
    expect(w.text()).toContain('Capitalizó ganancias');
    expect(w.findAll('button').some((x) => x.text().trim() === 'Corregir')).toBe(true);
    w.unmount();
  });
});
