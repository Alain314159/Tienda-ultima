/**
 * Tests de comportamiento de corregir un abono de fiado (salida a
 * errores §3.1, §6 Abono y matriz §7): corregir a menos/a más con
 * tope, anular y revivir, saldar→corregir→pendiente/vencido, período
 * cerrado, caja negativa con aviso, doble toque no-op, abono viejo
 * sin movId, libro diario neto, sync entre dos bases sin doble
 * reversión, respaldo viejo/nuevo, plausibilidad al abonar con toast
 * del monto registrado, lista de abonos con «Corregir» y PIN al
 * guardar. Totales de caja/saldo se comprueban antes y después.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

// reka-ui Dialog no renderiza en happy-dom: stub passthrough (mismo
// patrón que tests/fiados-flujo.test.js).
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

import { db, seguimiento, TiendaProDB, VERSION_RESPALDO } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerCambiosDesde } from '../src/sync/motor';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { regenerarAsientos, balanceGeneral, CUENTAS } from '../src/services/libroDiario';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import {
  useFiadosStore,
  ultimoAbonoDe,
  esFiadoVencido,
  maximoCorreccionAbono,
  resumenCorreccionAbono,
  avisoPlausibilidadAbono,
} from '../src/stores/useFiadosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { datosDeStores } from '../src/stores/exportar';
import { toastMsg } from '../src/utils/toast';
import ListaAbonosFiado from '../src/components/ListaAbonosFiado.vue';
import AbonoFiadoModal from '../src/components/AbonoFiadoModal.vue';

const F_VENTA = '2026-12-20T10:30:00.000Z';
const F_ABONO = '2026-12-21T10:30:00.000Z';
const pausa = () => new Promise((r) => setTimeout(r, 5));
/** Espera real (fake-indexeddb va por macrotareas: flushPromises no basta). */
async function esperar(condicion, intentos = 100) {
  for (let i = 0; i < intentos; i++) {
    if (await condicion()) return;
    await pausa();
    await flushPromises();
  }
  throw new Error('esperar: la condición no se cumplió');
}

/**
 * Siembra venta fiada + fiado + espejos de caja. Por defecto: María
 * debe 1000 y abonó 1000 (pagado), el error clásico de un cero de más.
 */
async function semillar(opciones = {}) {
  const total = opciones.total ?? 1000;
  const abonos = opciones.abonos ?? [{ id: 'ab1', fecha: F_ABONO, monto: 1000, movId: 'mc1' }];
  const abonado = abonos.reduce((s, a) => s + a.monto, 0);
  const fiado = {
    id: 'f1',
    ventaId: 'v1',
    cliente: 'María',
    clienteId: null,
    total,
    abonado: Math.min(abonado, total),
    saldoPendiente: Math.max(total - abonado, 0),
    fechaVenta: F_VENTA,
    fechaVencimiento: opciones.fechaVencimiento ?? null,
    estado: total - abonado <= 0.01 ? 'pagado' : 'pendiente',
    abonos,
    actualizadoEn: 1,
  };
  await db.productos.put({ id: 'p1', nombre: 'Café', precio: total, archivado: false });
  await db.ventas.put({
    id: 'v1',
    fecha: F_VENTA,
    items: [{ productoId: 'p1', nombre: 'Café', cantidad: 1, precio: total, costo: 600, ganancia: total - 600 }],
    total,
    ganancia: total - 600,
    metodoPago: 'fiado',
  });
  await db.fiados.put(fiado);
  for (const a of abonos) {
    if (a.movId && opciones.conEspejo !== false) {
      await db.movCaja.put({
        id: a.movId,
        fecha: a.fecha,
        tipo: 'ingreso',
        monto: a.monto,
        concepto: 'Abono de fiado: María',
        metodoPago: 'efectivo',
      });
    }
  }
  await useFiadosStore().cargarFiados();
  await useCajaStore().cargarMovCaja();
  return fiado;
}

const fiadoBD = () => db.fiados.get('f1');
const cajaBD = () => saldoCajaFresco(0);
const sumaEspejos = async () =>
  (await db.movCaja.toArray()).filter((x) => x.tipo === 'ingreso').reduce((s, x) => s + x.monto, 0);

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  for (const t of [
    'productos',
    'lotes',
    'ventas',
    'compras',
    'gastos',
    'fiados',
    'clientes',
    'movCaja',
    'capital',
    'socios',
    'retiros',
    'ajustes',
    'arqueos',
    'cierres',
    'asientos',
    'cambios',
    'descartes',
    'config',
  ]) {
    await db.table(t).clear();
  }
  useConfigStore().cfg.pinActivo = false;
  useConfigStore().cfg.periodoInicio = '2026-12-01T00:00:00.000Z';
});

describe('corregirAbono: totales caja/saldo antes-después', () => {
  it('corregir a menos: abonado/saldo/estado, espejo y caja cuadran; rastro completo', async () => {
    await semillar();
    expect(await cajaBD()).toBe(1000);
    expect((await fiadoBD()).estado).toBe('pagado');

    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');

    expect(res).toMatchObject({ antesMonto: 1000, despuesMonto: 100, cambiado: true });
    const f = await fiadoBD();
    expect(f.abonado).toBe(100);
    expect(f.saldoPendiente).toBe(900);
    expect(f.estado).toBe('pendiente');
    expect(f.abonos[0].monto).toBe(100);
    expect(f.abonos[0].movId).toBe('mc1');
    expect(f.abonos[0].anulado).toBeUndefined();
    expect(f.abonos[0].correcciones).toHaveLength(1);
    expect(f.abonos[0].correcciones[0]).toMatchObject({
      motivo: 'Error al teclear',
      antesMonto: 1000,
      despuesMonto: 100,
    });
    expect(f.abonos[0].correcciones[0].id).toBeTruthy();
    expect(f.abonos[0].correcciones[0].fecha).toBeTruthy();
    // Espejo mismo movId con el monto nuevo; caja bajó 900.
    expect(await db.movCaja.get('mc1')).toMatchObject({ tipo: 'ingreso', monto: 100 });
    expect(await cajaBD()).toBe(100);
    expect(useCajaStore().saldoCaja).toBe(100);
    expect(await sumaEspejos()).toBe(f.abonado);
    expect(useFiadosStore().totalPorCobrar).toBe(900);
    // La fila corregida pasa la validación de sync/respaldo.
    expect(validarFilaRemota({ tabla: 'fiados', id: 'f1', ts: Date.now(), dispositivo: 'dev_x', datos: f })).toBeNull();
  });

  it('corregir a más sin pasar el total salda; pasar el total se rechaza con el tope y no escribe', async () => {
    await semillar({
      abonos: [
        { id: 'ab1', fecha: F_ABONO, monto: 100, movId: 'mc1' },
        { id: 'ab2', fecha: F_ABONO, monto: 300, movId: 'mc2' },
      ],
    });
    expect(maximoCorreccionAbono(await fiadoBD(), 'ab1')).toBe(700);

    await expect(useFiadosStore().corregirAbono('f1', 'ab1', 701, 'Error al teclear')).rejects.toThrow(
      'Lo máximo que puede quedar este abono es $700.00'
    );
    // Nada se escribió: ni monto, ni espejo, ni rastro.
    expect((await fiadoBD()).abonos[0].monto).toBe(100);
    expect((await fiadoBD()).abonos[0].correcciones).toBeUndefined();
    expect((await db.movCaja.get('mc1')).monto).toBe(100);
    expect(await cajaBD()).toBe(400);

    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 700, 'Error al teclear');
    expect(res.fiado.estado).toBe('pagado');
    expect(res.fiado.abonado).toBe(1000);
    expect(res.fiado.saldoPendiente).toBe(0);
    expect(await cajaBD()).toBe(1000);
    expect(await sumaEspejos()).toBe(1000);
  });

  it('resto ≤ 0,01 salda igual que al registrar; corregir un céntimo más vuelve a pendiente', async () => {
    await semillar({ abonos: [{ id: 'ab1', fecha: F_ABONO, monto: 500, movId: 'mc1' }] });
    let res = await useFiadosStore().corregirAbono('f1', 'ab1', 999.995, 'Error al teclear');
    expect(res.fiado.estado).toBe('pagado');
    expect(res.fiado.saldoPendiente).toBe(0);
    res = await useFiadosStore().corregirAbono('f1', 'ab1', 999.98, 'Error al teclear');
    expect(res.fiado.estado).toBe('pendiente');
    expect(res.fiado.saldoPendiente).toBeCloseTo(0.02, 4);
  });

  it('fiado pagado que vuelve a pendiente puede volver a vencido', async () => {
    await semillar({ fechaVencimiento: '2026-12-22' });
    expect(esFiadoVencido(await fiadoBD(), '2026-12-23')).toBe(false); // pagado no vence
    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    expect(res.fiado.estado).toBe('pendiente');
    expect(esFiadoVencido(res.fiado, '2026-12-23')).toBe(true);
  });

  it('monto negativo o abono inexistente: mensaje simple y sin escribir', async () => {
    await semillar();
    await expect(useFiadosStore().corregirAbono('f1', 'ab1', -5, 'x')).rejects.toThrow('0 o más');
    await expect(useFiadosStore().corregirAbono('f1', 'nope', 5, 'x')).rejects.toThrow('ya no está');
    await expect(useFiadosStore().corregirAbono('nope', 'ab1', 5, 'x')).rejects.toThrow('ya no está');
    expect((await fiadoBD()).abonos[0].monto).toBe(1000);
    expect(await cajaBD()).toBe(1000);
  });
});

describe('corregirAbono: anular y revivir', () => {
  it('anular el único abono: debe todo, caja baja, neto 0 y la venta fiada vuelve a poder anularse', async () => {
    await semillar();
    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 0, 'Cliente se arrepintió');
    expect(res.fiado.abonado).toBe(0);
    expect(res.fiado.saldoPendiente).toBe(1000);
    expect(res.fiado.estado).toBe('pendiente');
    expect(res.fiado.abonos[0]).toMatchObject({ monto: 0, anulado: true });
    expect((await db.movCaja.get('mc1')).monto).toBe(0);
    expect(await cajaBD()).toBe(0);
    // ultimoAbonoDe salta anulados: sin recibo de un abono anulado.
    expect(ultimoAbonoDe(res.fiado)).toBeUndefined();
    // Salida completa: con abonado 0 la venta fiada se puede anular.
    await useVentasStore().cargarVentas();
    await useVentasStore().anularVenta('v1', 'Error de registro');
    expect(await db.fiados.get('f1')).toBeUndefined();
    expect((await db.ventas.get('v1')).anulada).toBe(true);
  });

  it('revivir un anulado escribiendo monto: rastro acumula y la caja vuelve', async () => {
    await semillar();
    await useFiadosStore().corregirAbono('f1', 'ab1', 0, 'Cliente se arrepintió');
    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 250, 'Error al teclear');
    expect(res.fiado.abonos[0].monto).toBe(250);
    expect(res.fiado.abonos[0].anulado).toBeUndefined();
    expect(res.fiado.abonos[0].correcciones).toHaveLength(2);
    expect(res.fiado.abonos[0].correcciones[1]).toMatchObject({ antesMonto: 0, despuesMonto: 250 });
    expect(res.fiado.saldoPendiente).toBe(750);
    expect(await cajaBD()).toBe(250);
    expect(ultimoAbonoDe(res.fiado).id).toBe('ab1');
  });

  it('doble llamada idéntica: segunda es no-op, un solo rastro y un solo efecto en caja', async () => {
    await semillar();
    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    const cambiosTrasPrimera = await db.cambios.count();
    const res2 = await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    expect(res2.cambiado).toBe(false);
    expect((await fiadoBD()).abonos[0].correcciones).toHaveLength(1);
    expect(await db.cambios.count()).toBe(cambiosTrasPrimera);
    expect(await cajaBD()).toBe(100);
    // Dos llamadas a la vez con el mismo destino: una escribe, la otra no-op.
    const [r1, r2] = await Promise.all([
      useFiadosStore().corregirAbono('f1', 'ab1', 200, 'Error al teclear'),
      useFiadosStore().corregirAbono('f1', 'ab1', 200, 'Error al teclear'),
    ]);
    expect([r1.cambiado, r2.cambiado].sort()).toEqual([false, true]);
    expect((await fiadoBD()).abonos[0].correcciones).toHaveLength(2);
    expect(await cajaBD()).toBe(200);
  });

  it('abono viejo sin movId: se crea y enlaza el espejo; suma de espejos = abonado', async () => {
    await semillar({ abonos: [{ id: 'ab1', fecha: F_ABONO, monto: 400 }], conEspejo: false });
    expect(await cajaBD()).toBe(0); // el abono viejo nunca entró a caja
    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 150, 'Error al teclear');
    expect(res.abono.movId).toBeTruthy();
    expect(await db.movCaja.get(res.abono.movId)).toMatchObject({ tipo: 'ingreso', monto: 150 });
    expect(await sumaEspejos()).toBe(res.fiado.abonado);
    expect(await cajaBD()).toBe(150);
  });

  it('abono con movId pero espejo borrado: se recrea con ese id', async () => {
    await semillar({ conEspejo: false });
    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    expect(await db.movCaja.get('mc1')).toMatchObject({ monto: 100, tipo: 'ingreso' });
    expect(await cajaBD()).toBe(100);
  });
});

describe('corregirAbono: período cerrado, caja negativa y libro', () => {
  it('abono de período cerrado se corrige; ganancia del período y cierre viejo intactos', async () => {
    await semillar();
    // Período actual empieza después del abono; cierre viejo con su foto.
    useConfigStore().cfg.periodoInicio = '2026-12-22T00:00:00.000Z';
    const cierre = {
      id: 'cierre1',
      fechaApertura: '2026-12-01T00:00:00.000Z',
      fechaCierre: '2026-12-22T00:00:00.000Z',
      ganancia: 400,
      cajaFinal: 1000,
      porCobrar: 0,
    };
    await db.cierres.put(cierre);
    const gananciaAntes = useCierresStore().gananciaNetaPeriodo;

    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');

    expect(res.fiado.saldoPendiente).toBe(900);
    expect(await cajaBD()).toBe(100);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(gananciaAntes);
    expect(await db.cierres.get('cierre1')).toMatchObject(cierre);
  });

  it('caja que queda negativa: se guarda y el resumen lo avisa en la misma frase', async () => {
    await semillar();
    // El dinero ya se usó: un egreso deja la caja en 200.
    await db.movCaja.put({
      id: 'mc_gasto',
      fecha: F_ABONO,
      tipo: 'egreso',
      monto: 800,
      concepto: 'Gasto',
      metodoPago: 'efectivo',
    });
    expect(await cajaBD()).toBe(200);
    const f = await fiadoBD();
    const frase = resumenCorreccionAbono(f, f.abonos[0], 100, 200);
    expect(frase).toContain('volverá a deber $900.00');
    expect(frase).toContain('la caja bajará $900.00');
    expect(frase).toContain('ojo: la caja quedará en $-700.00 porque ese dinero ya se usó');

    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    expect(res.cambiado).toBe(true);
    expect(await cajaBD()).toBe(-700);
  });

  it('resumen simple según el caso, sin jerga', async () => {
    const f = await semillar({
      abonos: [{ id: 'ab1', fecha: F_ABONO, monto: 100, movId: 'mc1' }],
    });
    expect(resumenCorreccionAbono(f, f.abonos[0], 1000, 100)).toBe('María ya no deberá nada y la caja subirá $900.00');
    expect(resumenCorreccionAbono(f, f.abonos[0], 0, 100)).toBe(
      'El abono quedará anulado: María volverá a deber $1,000.00 y la caja bajará $100.00'
    );
    const anulado = { ...f.abonos[0], monto: 0, anulado: true };
    expect(resumenCorreccionAbono(f, anulado, 250, 0)).toContain('volverá a contar');
    for (const frase of [resumenCorreccionAbono(f, f.abonos[0], 500, 100)]) {
      for (const jerga of ['asiento', 'compensatorio', 'período contable', 'saldo pendiente', 'reversión']) {
        expect(frase.toLowerCase()).not.toContain(jerga);
      }
    }
  });

  it('libro diario: original + reversión + nuevo, neto el monto vigente; anulado neto 0', async () => {
    await semillar();
    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    let asientos = await db.asientos.toArray();
    const delAbono = asientos.filter((a) => a.refId === 'f1');
    expect(delAbono).toHaveLength(3);
    const netoCaja = delAbono.reduce(
      (s, a) => s + (a.cuentaDebe === CUENTAS.CAJA ? a.monto : 0) - (a.cuentaHaber === CUENTAS.CAJA ? a.monto : 0),
      0
    );
    expect(netoCaja).toBe(100);
    expect(delAbono.find((a) => a.id.endsWith(':rev'))).toMatchObject({
      monto: 1000,
      concepto: 'Corrección de abono: María · Error al teclear',
    });
    // Balance con la venta fiada: por cobrar 900, caja 100, cuadra.
    await regenerarAsientos();
    asientos = await db.asientos.toArray();
    const bg = balanceGeneral(asientos);
    expect(bg.porCobrar).toBe(900);
    expect(bg.caja).toBe(100);
    expect(bg.cuadra).toBe(true);

    await useFiadosStore().corregirAbono('f1', 'ab1', 0, 'Cliente se arrepintió');
    await regenerarAsientos();
    const bg2 = balanceGeneral(await db.asientos.toArray());
    expect(bg2.porCobrar).toBe(1000);
    expect(bg2.caja).toBe(0);
    expect(bg2.cuadra).toBe(true);
  });

  it('sin migración: la versión Dexie y la del respaldo no suben', () => {
    expect(db.verno).toBe(17);
    expect(VERSION_RESPALDO).toBe(17);
  });
});

describe('corregirAbono: sync entre dos bases y respaldo', () => {
  const B = new TiendaProDB('CorregirAbonoB');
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

  /** B arranca con la misma foto que A antes de corregir. */
  async function semillarBComoA() {
    await limpiarB();
    const f = await fiadoBD();
    const mov = await db.movCaja.get('mc1');
    await ctxB.seg.sinRegistrar(async () => {
      await B.fiados.put(structuredClone(f));
      if (mov) await B.movCaja.put(structuredClone(mov));
    });
  }

  it('la corrección viaja por cambios y B queda con totales coherentes', async () => {
    await semillar();
    await semillarBComoA();
    await db.cambios.clear();

    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    const { filas } = await obtenerCambiosDesde(ctxA, 0);
    expect(filas.map((x) => x.tabla).sort()).toEqual(['fiados', 'movCaja']);
    const res = await aplicarRemotas(ctxB, filas, 'wifi');
    expect(res.aplicados).toBe(2);
    const fB = await B.fiados.get('f1');
    expect(fB.abonado).toBe(100);
    expect(fB.saldoPendiente).toBe(900);
    expect(fB.abonos[0].correcciones).toHaveLength(1);
    expect((await B.movCaja.get('mc1')).monto).toBe(100);
  });

  it('los dos teléfonos corrigen lo mismo a la vez: un solo efecto, sin doble reversión', async () => {
    await semillar();
    await semillarBComoA();
    await db.cambios.clear();

    // A corrige 1000 → 100 con la acción real.
    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    await pausa();
    // B, sin haber sincronizado, hace la MISMA corrección (su rastro
    // lleva otro id, como pasaría con su propia acción).
    const fB = await B.fiados.get('f1');
    fB.abonos[0] = {
      ...fB.abonos[0],
      monto: 100,
      correcciones: [
        {
          id: 'corr_b',
          fecha: new Date().toISOString(),
          motivo: 'Error al teclear',
          antesMonto: 1000,
          despuesMonto: 100,
        },
      ],
    };
    fB.abonado = 100;
    fB.saldoPendiente = 900;
    fB.estado = 'pendiente';
    await B.fiados.put(fB);
    const movB = await B.movCaja.get('mc1');
    await B.movCaja.put({ ...movB, monto: 100 });

    // Sincronizan en ambos sentidos.
    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');
    await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');

    for (const base of [db, B]) {
      const f = await base.fiados.get('f1');
      expect(f.abonado).toBe(100);
      expect(f.saldoPendiente).toBe(900);
      expect((await base.movCaja.get('mc1')).monto).toBe(100);
    }
    expect(await cajaBD()).toBe(100);
  });

  it('correcciones distintas a la vez: gana una y fiado/espejo quedan coherentes', async () => {
    await semillar();
    await semillarBComoA();
    await db.cambios.clear();

    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    await pausa();
    // B corrige a 300, más tarde: gana B en las dos filas.
    const fB = await B.fiados.get('f1');
    fB.abonos[0] = {
      ...fB.abonos[0],
      monto: 300,
      correcciones: [
        {
          id: 'corr_b',
          fecha: new Date().toISOString(),
          motivo: 'Error al teclear',
          antesMonto: 1000,
          despuesMonto: 300,
        },
      ],
    };
    fB.abonado = 300;
    fB.saldoPendiente = 700;
    fB.estado = 'pendiente';
    await B.fiados.put(fB);
    const movB = await B.movCaja.get('mc1');
    await B.movCaja.put({ ...movB, monto: 300 });

    await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');

    for (const base of [db, B]) {
      const f = await base.fiados.get('f1');
      expect(f.abonado).toBe(300);
      expect(f.saldoPendiente).toBe(700);
      // Suma de espejos = abonado: el ganador es el mismo en ambas filas.
      expect((await base.movCaja.get('mc1')).monto).toBe(f.abonado);
    }
  });

  it('respaldo viejo (sin correcciones) importa y se corrige igual', async () => {
    const b = useBackupStore();
    await b.importarData({
      version: 16,
      productos: [{ id: 'p1', nombre: 'Café', precio: 1000 }],
      ventas: [
        {
          id: 'v1',
          fecha: F_VENTA,
          total: 1000,
          ganancia: 400,
          metodoPago: 'fiado',
          items: [{ productoId: 'p1', nombre: 'Café', cantidad: 1, precio: 1000, costo: 600, ganancia: 400 }],
        },
      ],
      fiados: [
        {
          id: 'f1',
          ventaId: 'v1',
          cliente: 'María',
          total: 1000,
          abonado: 1000,
          saldoPendiente: 0,
          fechaVenta: F_VENTA,
          estado: 'pagado',
          abonos: [{ id: 'ab1', fecha: F_ABONO, monto: 1000, movId: 'mc1' }],
        },
      ],
      movCaja: [{ id: 'mc1', fecha: F_ABONO, tipo: 'ingreso', monto: 1000, concepto: 'Abono de fiado: María' }],
    });
    const res = await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    expect(res.fiado.saldoPendiente).toBe(900);
    expect(await cajaBD()).toBe(100);
  });

  it('respaldo nuevo importa, el rastro sobrevive ida y vuelta y los totales ya van corregidos', async () => {
    await semillar();
    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    const respaldo = await datosDeStores();
    expect(respaldo.version).toBe(VERSION_RESPALDO);
    const fiadoExportado = respaldo.fiados.find((f) => f.id === 'f1');
    expect(fiadoExportado.abonado).toBe(100);
    expect(fiadoExportado.abonos[0].correcciones).toHaveLength(1);
    // La versión anterior lo validaría igual: invariantes intactos y
    // el rastro viaja como campo ignorado.
    expect(
      validarFilaRemota({
        tabla: 'fiados',
        id: 'f1',
        ts: Date.now(),
        dispositivo: 'dev_x',
        datos: structuredClone(fiadoExportado),
      })
    ).toBeNull();

    // Ida y vuelta: importar el respaldo en una base limpia.
    await db.fiados.clear();
    await db.movCaja.clear();
    await useBackupStore().importarData(structuredClone(respaldo));
    const f = await fiadoBD();
    expect(f.abonado).toBe(100);
    expect(f.saldoPendiente).toBe(900);
    expect(f.abonos[0].correcciones[0]).toMatchObject({ antesMonto: 1000, despuesMonto: 100 });
    expect(await cajaBD()).toBe(100);
  });

  it('registrar un abono encima de una corrección conserva el rastro', async () => {
    await semillar();
    await useFiadosStore().corregirAbono('f1', 'ab1', 100, 'Error al teclear');
    const actualizado = await useFiadosStore().registrarAbono('f1', 900);
    expect(actualizado.estado).toBe('pagado');
    expect(actualizado.abonos).toHaveLength(2);
    expect(actualizado.abonos[0].correcciones).toHaveLength(1);
    expect(await cajaBD()).toBe(1000);
  });
});

describe('plausibilidad al abonar y monto registrado', () => {
  it('avisa solo si teclea más que el saldo; saldar exacto no avisa', () => {
    expect(avisoPlausibilidadAbono(9000, 900, 'María')).toContain('debe $900.00');
    expect(avisoPlausibilidadAbono(9000, 900, 'María')).toContain('se registrarán $900.00');
    expect(avisoPlausibilidadAbono(9000, 900, 'María')).toContain('cero de más');
    expect(avisoPlausibilidadAbono(900, 900, 'María')).toBeNull();
    expect(avisoPlausibilidadAbono(100, 900, 'María')).toBeNull();
    expect(avisoPlausibilidadAbono(0, 900, 'María')).toBeNull();
  });

  it('el modal avisa en vivo y la barra Deshacer lleva el monto registrado, no el tecleado', async () => {
    const fiado = await semillar({
      abonos: [{ id: 'ab1', fecha: F_ABONO, monto: 100, movId: 'mc1' }],
    });
    const w = mount(AbonoFiadoModal, { props: { fiado }, attachTo: document.body });
    await flushPromises();
    const input = w.find('#abono-monto');
    await input.setValue('9000');
    await flushPromises();
    expect(w.text()).toContain('se registrarán $900.00');
    expect(w.text()).toContain('cero de más');

    const boton = w.findAll('button').find((b) => b.text() === 'Registrar abono');
    await boton.trigger('click');
    // Abono por el total = saldar (oleada 1): no hay toast, la barra
    // Deshacer durable lleva el monto REGISTRADO (900, el saldo).
    await esperar(async () => !!(await db.config.get('deshacerPendiente'))?.value);
    expect(await cajaBD()).toBe(1000);
    expect((await fiadoBD()).estado).toBe('pagado');
    const pendiente = (await db.config.get('deshacerPendiente')).value;
    expect(pendiente.monto).toBe(900);
    const toast = toastMsg.mock.calls.map((c) => c[0]).join(' | ');
    expect(toast).not.toContain('9,000');
    w.unmount();
  });

  it('saldar exacto desde el modal no muestra aviso', async () => {
    const fiado = await semillar({
      abonos: [{ id: 'ab1', fecha: F_ABONO, monto: 100, movId: 'mc1' }],
    });
    const w = mount(AbonoFiadoModal, { props: { fiado }, attachTo: document.body });
    await flushPromises();
    await w.find('#abono-monto').setValue('900');
    await flushPromises();
    expect(w.text()).not.toContain('cero de más');
    w.unmount();
  });
});

describe('ListaAbonosFiado: ver, corregir, anular, revivir y PIN', () => {
  const boton = (w, texto) => w.findAll('button').find((b) => b.text() === texto || b.attributes('title') === texto);
  const botonContiene = (w, texto) =>
    w.findAll('button').find((b) => b.text().includes(texto) || (b.attributes('title') || '').includes(texto));

  /** Toca Corregir y espera a que el diálogo abra (lee la caja fresca). */
  async function tocarCorregir(w, indice = 0) {
    const botones = w.findAll('button').filter((b) => b.attributes('title') === 'Corregir');
    await botones[indice].trigger('click');
    await esperar(() => w.find('input[inputmode="decimal"]').exists());
  }

  async function montarLista(opciones = {}, props = {}) {
    const fiado = await semillar(opciones);
    const w = mount(ListaAbonosFiado, {
      props: { fiado: useFiadosStore().fiados.find((f) => f.id === 'f1') || fiado, ...props },
      attachTo: document.body,
    });
    await flushPromises();
    return w;
  }

  it('lista todos los abonos (no solo el último) con botón Corregir visible en cada uno', async () => {
    const w = await montarLista({
      abonos: [
        { id: 'ab1', fecha: F_ABONO, monto: 100, movId: 'mc1', nota: 'primero' },
        { id: 'ab2', fecha: F_ABONO, monto: 200, movId: 'mc2' },
        { id: 'ab3', fecha: F_ABONO, monto: 300, movId: 'mc3' },
      ],
    });
    expect(botonContiene(w, 'Ver abonos').text()).toContain('3');
    await botonContiene(w, 'Ver abonos').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('$100.00');
    expect(w.text()).toContain('$200.00');
    expect(w.text()).toContain('$300.00');
    expect(w.text()).toContain('primero');
    expect(w.findAll('button').filter((b) => b.attributes('title') === 'Corregir')).toHaveLength(3);
    expect(w.findAll('button').filter((b) => b.attributes('title') === 'Recibo')).toHaveLength(3);
    w.unmount();
  });

  it('en variante empleado no se muestra Corregir', async () => {
    const w = await montarLista({}, { permitirCorregir: false });
    await botonContiene(w, 'Ver abonos').trigger('click');
    await flushPromises();
    expect(w.findAll('button').filter((b) => b.attributes('title') === 'Corregir')).toHaveLength(0);
    w.unmount();
  });

  it('flujo completo: corregir 1000 → 100, anular y revivir desde el diálogo', async () => {
    const w = await montarLista();
    await botonContiene(w, 'Ver abonos').trigger('click');
    await flushPromises();

    // Corregir: monto precargado, chip preseleccionado, resumen vivo.
    await tocarCorregir(w);
    const input = w.find('input[inputmode="decimal"]');
    expect(input.element.value).toBe('1000');
    expect(boton(w, 'Error al teclear').attributes('aria-pressed')).toBe('true');
    await input.setValue('100');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toBe('María volverá a deber $900.00 y la caja bajará $900.00');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect((await fiadoBD()).saldoPendiente).toBe(900);
    expect(await cajaBD()).toBe(100);
    expect(w.emitted('corregido')).toHaveLength(1);
    const toast1 = toastMsg.mock.calls.map((c) => c[0]).join(' | ');
    expect(toast1).toContain('queda debiendo $900.00');

    // La lista (con el fiado ya actualizado en el store) muestra el rastro.
    await w.setProps({ fiado: await fiadoBD() });
    await flushPromises();
    expect(w.text()).toContain('era $1,000.00, quedó $100.00');
    expect(w.text()).toContain('Error al teclear');

    // Anular desde el mismo diálogo, sin segundo diálogo.
    await tocarCorregir(w);
    await boton(w, 'Anular este abono').trigger('click');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toContain('El abono quedará anulado');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect((await fiadoBD()).abonos[0]).toMatchObject({ monto: 0, anulado: true });
    expect(await cajaBD()).toBe(0);

    // Revivir escribiendo un monto.
    await w.setProps({ fiado: await fiadoBD() });
    await flushPromises();
    expect(w.text()).toContain('ANULADO');
    await tocarCorregir(w);
    const input2 = w.find('input[inputmode="decimal"]');
    expect(input2.element.value).toBe('0');
    await input2.setValue('250');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toContain('volverá a contar');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect((await fiadoBD()).abonos[0].monto).toBe(250);
    expect((await fiadoBD()).saldoPendiente).toBe(750);
    expect(await cajaBD()).toBe(250);
    w.unmount();
  });

  it('pasar el tope en el diálogo desactiva Guardar y explica el máximo', async () => {
    const w = await montarLista({
      abonos: [
        { id: 'ab1', fecha: F_ABONO, monto: 100, movId: 'mc1' },
        { id: 'ab2', fecha: F_ABONO, monto: 300, movId: 'mc2' },
      ],
    });
    await botonContiene(w, 'Ver abonos').trigger('click');
    await flushPromises();
    // El más reciente primero: ab2 ($300) arriba, ab1 ($100) abajo.
    await tocarCorregir(w, 1);
    await w.find('input[inputmode="decimal"]').setValue('701');
    await flushPromises();
    expect(w.find('.corregir-resumen').text()).toContain('Lo máximo que puede quedar este abono es $700.00');
    expect(boton(w, 'Guardar corrección').attributes('disabled')).toBeDefined();
    w.unmount();
  });

  it('PIN activo: se pide al guardar, no al abrir; fallo no escribe y el diálogo sigue', async () => {
    const cfg = useConfigStore().cfg;
    cfg.pinActivo = true;
    cfg.pin = '1234';
    const w = await montarLista();
    await botonContiene(w, 'Ver abonos').trigger('click');
    await flushPromises();
    await tocarCorregir(w);
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(false);

    await w.find('input[inputmode="decimal"]').setValue('100');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    expect((await fiadoBD()).abonos[0].monto).toBe(1000);

    ui.prompt.value = '9999';
    ui.okPrompt();
    await flushPromises();
    expect((await fiadoBD()).abonos[0].monto).toBe(1000);
    expect(w.find('input[inputmode="decimal"]').element.value).toBe('100');

    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    ui.prompt.value = '1234';
    ui.okPrompt();
    await flushPromises();
    expect((await fiadoBD()).abonos[0].monto).toBe(100);
    expect(await cajaBD()).toBe(100);
    w.unmount();
  });

  it('PIN inactivo guarda directo sin pedir nada', async () => {
    useConfigStore().cfg.pinActivo = false;
    useConfigStore().cfg.periodoInicio = '2026-12-01T00:00:00.000Z';
    const w = await montarLista();
    await botonContiene(w, 'Ver abonos').trigger('click');
    await flushPromises();
    await tocarCorregir(w);
    await w.find('input[inputmode="decimal"]').setValue('100');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(useUIStore().prompt.activo).toBe(false);
    expect((await fiadoBD()).abonos[0].monto).toBe(100);
    w.unmount();
  });
});
