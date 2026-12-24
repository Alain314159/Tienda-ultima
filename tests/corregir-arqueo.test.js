/**
 * Corregir un arqueo (salida a errores §3.3, §6 arqueo y matriz §7):
 * botón «Corregir» en el historial con «Ver más», un solo diálogo con
 * el contado precargado y resumen en una frase, fila corregida con
 * rastro (billetes retirados al rastro) + movimiento compensatorio
 * fechado hoy con id determinista `mc-corr-arq-<id>`, un solo camino
 * en período actual y cerrado, anular a lo que el sistema esperaba y
 * revivir, doble toque no-op, caja negativa permitida con aviso,
 * sync de dos teléfonos sin doble reversión, respaldo viejo/nuevo,
 * versión anterior leyendo totales correctos y PIN solo al guardar.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

// Mock compartido vía vi.hoisted: el grafo de CajaView carga el
// módulo toast por otra ruta y un vi.fn() de fábrica crearía dos
// instancias (la vista llamaría a una y el test miraría la otra).
const mocks = vi.hoisted(() => ({ toastMsg: vi.fn() }));
vi.mock('../src/utils/toast', () => ({
  toastMsg: mocks.toastMsg,
  anunciarErrorCritico: vi.fn(),
  dismissToasts: vi.fn(),
  DURACION_TOAST: { ok: 3000, warn: 5000, bad: 6000 },
}));

import { db, TiendaProDB, VERSION_RESPALDO } from '../src/db';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerCambiosDesde, validarFilaRemota } from '../src/sync/motor';
import { useCajaStore, prepararCorreccionArqueo } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useUIStore } from '../src/stores/useUIStore';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import { idMovCorreccionArqueo } from '../src/types/correcciones';
import {
  fisicaArqueo,
  contextoCorregirArqueo,
  avisoBilletesArqueo,
  resumenCorregirArqueo,
  textoRastroArqueo,
} from '../src/views/caja/corregirArqueo';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const pausa = () => new Promise((r) => setTimeout(r, 5));

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await pausa();
    await flushPromises();
  }
  return cond();
}

const limpiar = async () => {
  await db.transaction('rw', [...TABLAS_SINCRONIZABLES.map((t) => db.table(t)), db.cambios], async () => {
    for (const t of TABLAS_SINCRONIZABLES) await db.table(t).clear();
  });
  await db.cambios.clear();
  await db.descartes.clear();
  await db.syncMeta.clear();
  await db.config.clear();
  await db.asientos.clear();
};

beforeEach(async () => {
  await limpiar();
  setActivePinia(createPinia());
  localStorage.removeItem('tp_pin_bloqueo');
  document.body.innerHTML = '';
  mocks.toastMsg.mockClear();
});

/** Capital 1.000 y un arqueo contado 1.500 (sobrante +500, caja 1.500). */
async function sembrarArqueo({ capital = 1000, contado = 1500, nota = '', billetes } = {}) {
  const cfg = useConfigStore().cfg;
  cfg.capitalInicial = capital;
  cfg.periodoInicio = HACE(30);
  const caja = useCajaStore();
  const arqueo = await caja.hacerArqueo(contado, contado - capital, nota, billetes);
  return { caja, arqueo, cfg };
}

// Compensatorio del período actual: id con sufijo de período
// (mc-corr-arq-<id>-<periodoInicio>); se busca por prefijo.
const compensatorioDe = async (id) =>
  (await db.movCaja.toArray()).find((x) => x.id.startsWith(idMovCorreccionArqueo(id)));

describe('corregirArqueo: caja, diferencia y libro cuadran', () => {
  it('arqueo nuevo guarda el id de su movimiento; si cuadró, no hay movimiento ni movId', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    expect(arqueo.movId).toBe(caja.movCaja[0].id);
    expect((await db.arqueos.get(arqueo.id)).movId).toBe(caja.movCaja[0].id);

    await limpiar();
    setActivePinia(createPinia());
    const cuadrado = await sembrarArqueo({ contado: 1000 });
    expect(cuadrado.arqueo.faltanteSobrante).toBe(0);
    expect(cuadrado.arqueo.movId).toBeUndefined();
    expect(await db.movCaja.count()).toBe(0);
  });

  it('corregir contado a menos: compensatorio determinista, caja y ajustes del período cuadran', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    expect(caja.saldoCaja).toBe(1500);
    expect(caja.ajustesArqueoPeriodo).toBe(500);

    const r = await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    expect(r.yaEstaba).toBe(false);
    expect(r.deltaCaja).toBe(-400);

    const fila = await db.arqueos.get(arqueo.id);
    expect(fila).toMatchObject({ cajaSistema: 1000, cajaFisica: 1100, faltanteSobrante: 100, anulado: false });
    expect(fila.correcciones).toHaveLength(1);
    expect(fila.correcciones[0]).toMatchObject({
      motivo: 'Error al teclear',
      antesFisica: 1500,
      despuesFisica: 1100,
      antesDiferencia: 500,
      despuesDiferencia: 100,
    });

    const comp = await compensatorioDe(arqueo.id);
    expect(comp).toMatchObject({ tipo: 'egreso', monto: 400, metodoPago: 'efectivo' });
    expect(comp.concepto.startsWith('Ajuste por arqueo: corrección del arqueo del ')).toBe(true);
    expect(comp.concepto).toContain('Error al teclear');

    expect(caja.saldoCaja).toBe(1100);
    expect(caja.ajustesArqueoPeriodo).toBe(100);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(100);

    // Libro Diario: asiento original (+500) y del compensatorio
    // (−400), neto la diferencia corregida. Sin asiento propio del
    // arqueo: todo sale de los movimientos.
    let asientos = [];
    for (let i = 0; i < 200 && asientos.length < 2; i++) {
      asientos = (await db.asientos.toArray()).filter((a) => a.refTipo === 'ajusteCaja');
      if (asientos.length < 2) await pausa();
    }
    const porRef = Object.fromEntries(asientos.map((a) => [a.refId, a]));
    expect(porRef[arqueo.movId]).toMatchObject({ monto: 500 });
    expect(porRef[comp.id]).toMatchObject({ monto: 400 });
    const netoCaja = asientos.reduce(
      (s, a) => s + (a.cuentaDebe === 'Caja' ? a.monto : 0) - (a.cuentaHaber === 'Caja' ? a.monto : 0),
      0
    );
    expect(netoCaja).toBe(100);
  });

  it('corregir contado a más: la caja sube y la ganancia del período también', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    await caja.corregirArqueo(arqueo.id, 1800, 'Conteo equivocado');
    expect(await compensatorioDe(arqueo.id)).toMatchObject({ tipo: 'ingreso', monto: 300 });
    expect(caja.saldoCaja).toBe(1800);
    expect(caja.ajustesArqueoPeriodo).toBe(800);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(800);
    expect((await db.arqueos.get(arqueo.id)).faltanteSobrante).toBe(800);
  });

  it('billetes: el conteo se retira al rastro y la fila sigue válida para sync y respaldo', async () => {
    const { caja, arqueo } = await sembrarArqueo({ billetes: { 1000: 1, 500: 1 } });
    expect(arqueo.billetes).toEqual({ 1000: 1, 500: 1 });

    await caja.corregirArqueo(arqueo.id, 1200, 'Conteo equivocado');
    const fila = await db.arqueos.get(arqueo.id);
    expect(fila.cajaFisica).toBe(1200);
    expect(fila.billetes).toBeUndefined();
    expect(fila.correcciones[0].billetesAntes).toEqual({ 1000: 1, 500: 1 });
    expect(caja.saldoCaja).toBe(1200);

    const filaRemota = (tabla, datos) => ({
      tabla,
      id: datos.id,
      datos,
      borrado: false,
      ts: Date.now(),
      dispositivo: 'dev_prueba',
    });
    expect(validarFilaRemota(filaRemota('arqueos', fila))).toBeNull();
    expect(validarFilaRemota(filaRemota('movCaja', await compensatorioDe(arqueo.id)))).toBeNull();
  });

  it('re-corregir recalcula el mismo compensatorio contra el original, nunca apila otro', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    expect(await compensatorioDe(arqueo.id)).toMatchObject({ tipo: 'egreso', monto: 400 });

    await caja.corregirArqueo(arqueo.id, 1300, 'Conteo equivocado');
    expect(await compensatorioDe(arqueo.id)).toMatchObject({ tipo: 'egreso', monto: 200 });
    expect(caja.saldoCaja).toBe(1300);

    // Volver al contado original: compensatorio en 0, sin borrarse.
    await caja.corregirArqueo(arqueo.id, 1500, 'Error al teclear');
    expect(await compensatorioDe(arqueo.id)).toMatchObject({ monto: 0 });
    expect(caja.saldoCaja).toBe(1500);
    expect(caja.ajustesArqueoPeriodo).toBe(500);
    expect(await db.movCaja.count()).toBe(2); // original + compensatorio único
    expect((await db.arqueos.get(arqueo.id)).correcciones).toHaveLength(3);
    // El asiento del compensatorio en 0 desaparece del libro.
    const compFinal = await compensatorioDe(arqueo.id);
    const asientos = (await db.asientos.toArray()).filter((a) => a.refId === compFinal.id);
    expect(asientos).toHaveLength(0);
  });

  it('doble toque: la segunda llamada idéntica es no-op y deja un solo rastro', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    const segunda = await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    expect(segunda.yaEstaba).toBe(true);
    expect(segunda.deltaCaja).toBe(0);
    expect((await db.arqueos.get(arqueo.id)).correcciones).toHaveLength(1);
    expect(caja.saldoCaja).toBe(1100);
  });

  it('valor inválido o arqueo que ya no está: rechaza simple y no escribe', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    await expect(caja.corregirArqueo(arqueo.id, -5, 'Error al teclear')).rejects.toThrow(
      'Escribe cuánto efectivo hay, 0 o más'
    );
    await expect(caja.corregirArqueo(arqueo.id, NaN, 'Error al teclear')).rejects.toThrow(
      'Escribe cuánto efectivo hay, 0 o más'
    );
    await expect(caja.corregirArqueo('arq_que_no_esta', 100, 'Error al teclear')).rejects.toThrow(
      'ya no está en el historial'
    );
    expect((await db.arqueos.get(arqueo.id)).cajaFisica).toBe(1500);
    expect(await compensatorioDe(arqueo.id)).toBeUndefined();
    expect(caja.saldoCaja).toBe(1500);
  });

  it('arqueo viejo sin movId ni billetes se corrige igual; sin cajaSistema avisa la salida', async () => {
    const cfg = useConfigStore().cfg;
    cfg.capitalInicial = 1000;
    cfg.periodoInicio = HACE(30);
    await db.arqueos.put({
      id: 'arq_viejo',
      fecha: HACE(10),
      cajaSistema: 1000,
      cajaFisica: 1500,
      faltanteSobrante: 500,
      nota: '',
    });
    await db.movCaja.put({
      id: 'mc_viejo',
      fecha: HACE(10),
      tipo: 'ingreso',
      monto: 500,
      concepto: 'Ajuste por arqueo: Diferencia de caja',
      metodoPago: 'efectivo',
    });
    const caja = useCajaStore();
    await caja.cargarTodo();
    expect(caja.saldoCaja).toBe(1500);
    await caja.corregirArqueo('arq_viejo', 1000, 'Error al teclear');
    expect(caja.saldoCaja).toBe(1000);
    expect((await db.arqueos.get('arq_viejo')).anulado).toBe(true);

    await db.arqueos.put({ id: 'arq_roto', fecha: HACE(9), cajaFisica: 100, faltanteSobrante: 0 });
    await expect(caja.corregirArqueo('arq_roto', 90, 'Error al teclear')).rejects.toThrow(
      'no guarda lo que el sistema esperaba'
    );
  });
});

describe('corregirArqueo: anular y revivir', () => {
  it('anular tecleando a mano lo que el sistema esperaba también anula (manda el valor)', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    // El diálogo entrega anulando:false cuando se teclea el valor;
    // el store recibe solo el valor 1.000 = cajaSistema.
    const r = await caja.corregirArqueo(arqueo.id, 1000, 'Error al teclear');
    expect(r.arqueo.anulado).toBe(true);
    expect(r.arqueo.faltanteSobrante).toBe(0);
    expect(await compensatorioDe(arqueo.id)).toMatchObject({ tipo: 'egreso', monto: 500 });
    expect(caja.saldoCaja).toBe(1000);
    expect(caja.ajustesArqueoPeriodo).toBe(0);
  });

  it('anulado se revive escribiendo otro contado', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    await caja.corregirArqueo(arqueo.id, 1000, 'Error al teclear');
    expect((await db.arqueos.get(arqueo.id)).anulado).toBe(true);

    await caja.corregirArqueo(arqueo.id, 1200, 'Conteo equivocado');
    const fila = await db.arqueos.get(arqueo.id);
    expect(fila.anulado).toBe(false);
    expect(fila.cajaFisica).toBe(1200);
    expect(await compensatorioDe(arqueo.id)).toMatchObject({ tipo: 'egreso', monto: 300 });
    expect(caja.saldoCaja).toBe(1200);
    expect(fila.correcciones).toHaveLength(2);
  });

  it('anular un arqueo que cuadró es no-op de dinero', async () => {
    const { caja, arqueo } = await sembrarArqueo({ contado: 1000 });
    const r = await caja.corregirArqueo(arqueo.id, 1000, 'Error al teclear');
    expect(r.yaEstaba).toBe(true);
    expect(await db.movCaja.count()).toBe(0);
    expect(caja.saldoCaja).toBe(1000);
  });
});

describe('corregirArqueo: período cerrado y caja negativa', () => {
  it('con un cierre apoyado encima: compensatorio hoy, cierre intacto, ganancia actual absorbe', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    const cierre = await useCierresStore().cerrarPeriodo();
    expect(cierre.ajustesArqueo).toBe(500);
    expect(cierre.ganancia).toBe(500);
    expect(cierre.cajaFinal).toBe(1500);
    expect(caja.ajustesArqueoPeriodo).toBe(0);

    // El error no queda sin salida aunque el período esté cerrado.
    await caja.corregirArqueo(arqueo.id, 1000, 'Error al teclear');
    const comp = await compensatorioDe(arqueo.id);
    expect(comp).toMatchObject({ tipo: 'egreso', monto: 500 });
    expect(new Date(comp.fecha).getTime()).toBeGreaterThanOrEqual(
      new Date(useConfigStore().cfg.periodoInicio).getTime()
    );
    expect(caja.saldoCaja).toBe(1000);
    expect(caja.ajustesArqueoPeriodo).toBe(-500);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(-500);

    const cierreGuardado = await db.cierres.get(cierre.id);
    expect(cierreGuardado.ganancia).toBe(500);
    expect(cierreGuardado.cajaFinal).toBe(1500);
    expect(cierreGuardado.ajustesArqueo).toBe(500);
  });

  it('caja negativa al revertir se permite (el aviso va en el resumen, nunca en silencio)', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    // Ese dinero ya se usó: salieron 1.400 y quedan 100.
    await caja.registrarMovimiento('egreso', 1400, 'Gasto ya hecho');
    expect(caja.saldoCaja).toBe(100);

    await caja.corregirArqueo(arqueo.id, 1000, 'Error al teclear');
    expect(caja.saldoCaja).toBe(-400);
    expect(caja.cajaNegativa).toBe(true);

    const frase = resumenCorregirArqueo(
      { ...arqueo, cajaFisica: 1500 },
      1000,
      false,
      100,
      useConfigStore().cfg.periodoInicio
    );
    expect(frase).toContain('quedará anulado');
    expect(frase).toContain('Ojo: la caja quedará en $-400.00 porque ese dinero ya se usó');
  });

  it('fallo a mitad de escritura: ni arqueo a medias ni compensatorio huérfano', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'movCaja') throw new DOMException('Cuota llena (simulado)', 'QuotaExceededError');
      return originalPut.apply(this, args);
    };
    try {
      await expect(caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear')).rejects.toThrow();
    } finally {
      IDBObjectStore.prototype.put = originalPut;
    }
    const fila = await db.arqueos.get(arqueo.id);
    expect(fila.cajaFisica).toBe(1500);
    expect(fila.correcciones).toBeUndefined();
    expect(await compensatorioDe(arqueo.id)).toBeUndefined();
    expect(await db.movCaja.count()).toBe(1);

    // Reintentar tal cual funciona.
    await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    expect(caja.saldoCaja).toBe(1100);
  });
});

describe('corregirArqueo: textos simples', () => {
  const arqueo = {
    id: 'arq_1',
    fecha: HACE(2),
    cajaSistema: 1000,
    cajaFisica: 1500,
    faltanteSobrante: 500,
    nota: '',
    billetes: { 1000: 1, 500: 1 },
  };

  it('resumen en una frase: subirá/bajará y en cuánto queda', () => {
    expect(resumenCorregirArqueo(arqueo, 1100, false, 1500, HACE(30))).toBe(
      'La caja bajará $400.00 y quedará en $1,100.00.'
    );
    expect(resumenCorregirArqueo(arqueo, 1800, false, 1500, HACE(30))).toBe(
      'La caja subirá $300.00 y quedará en $1,800.00.'
    );
    expect(resumenCorregirArqueo(arqueo, 1000, true, 1500, HACE(30))).toContain(
      'El arqueo quedará anulado: la caja bajará $500.00, como si la diferencia no hubiera existido'
    );
    // Teclear el sistema a mano (anulando false) dice lo mismo.
    expect(resumenCorregirArqueo(arqueo, 1000, false, 1500, HACE(30))).toContain('quedará anulado');
  });

  it('período cerrado se explica con la salida al lado, sin bloquear', () => {
    const frase = resumenCorregirArqueo(arqueo, 1100, false, 1500, HACE(1));
    expect(frase).toContain('Ese arqueo es de un período ya cerrado: la corrección se registra hoy.');
  });

  it('contexto, aviso de billetes y rastro sin jerga', () => {
    const textos = [
      contextoCorregirArqueo(arqueo),
      avisoBilletesArqueo(arqueo),
      resumenCorregirArqueo(arqueo, 1100, false, 1500, HACE(30)),
      textoRastroArqueo({
        id: 'corr_1',
        fecha: new Date().toISOString(),
        motivo: 'Error al teclear',
        antesFisica: 1500,
        despuesFisica: 1100,
        antesDiferencia: 500,
        despuesDiferencia: 100,
        billetesAntes: { 1000: 1, 500: 1 },
      }),
    ].join(' ');
    expect(textos).toContain('el sistema esperaba $1,000.00');
    expect(textos).toContain('se contó por billetes');
    expect(textos).toContain('era $1,500.00, quedó $1,100.00 · Error al teclear');
    for (const jerga of ['asiento', 'compensatorio', 'período contable', 'saldo pendiente', 'reversión']) {
      expect(textos.toLowerCase()).not.toContain(jerga);
    }
  });

  it('arqueo viejo sin cajaFisica: el contado se deriva, no se precarga 0', () => {
    const viejo = { id: 'arq_sin_fisica', fecha: HACE(3), cajaSistema: 1000, faltanteSobrante: 500, nota: '' };
    expect(fisicaArqueo(viejo)).toBe(1500);
    expect(contextoCorregirArqueo(viejo)).toContain('contaste $1,500.00');
    expect(resumenCorregirArqueo(viejo, 1100, false, 1500, HACE(30))).toBe(
      'La caja bajará $400.00 y quedará en $1,100.00.'
    );
    // Y el store lo corrige desde ese contado derivado.
    const prep = prepararCorreccionArqueo(viejo, 1100, 'Error al teclear', new Date().toISOString(), 'corr_viejo');
    expect(prep.arqueo).toMatchObject({ cajaFisica: 1100, faltanteSobrante: 100 });
    expect(prep.compensatorio).toMatchObject({ tipo: 'egreso', monto: 400 });
    expect(prep.deltaCaja).toBe(-400);
  });

  it('rastro malformado no inventa un original en 0 que mueva la caja de más', () => {
    const roto = {
      id: 'arq_rastro_roto',
      fecha: HACE(3),
      cajaSistema: 1000,
      cajaFisica: 1100,
      faltanteSobrante: 100,
      nota: '',
      correcciones: [{ id: 'corr_x', fecha: HACE(1), motivo: 'Error al teclear' }],
    };
    const prep = prepararCorreccionArqueo(roto, 1000, 'Error al teclear', new Date().toISOString(), 'corr_y');
    // Sin original reconstruible, el compensatorio es solo el delta
    // de esta corrección (100), no 100 contra un 0 inventado.
    expect(prep.compensatorio).toMatchObject({ tipo: 'egreso', monto: 100 });
    expect(prep.deltaCaja).toBe(-100);
  });
});

describe('corregirArqueo: sync dos teléfonos y respaldo', () => {
  const A = new TiendaProDB('CorregirArqueoA');
  const B = new TiendaProDB('CorregirArqueoB');
  const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
  const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

  afterAll(async () => {
    await A.delete();
    await B.delete();
  });

  it('misma corrección en dos teléfonos antes de sincronizar: un solo efecto, sin doble reversión', async () => {
    for (const ctx of [ctxA, ctxB]) {
      for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
      await ctx.db.cambios.clear();
      await ctx.db.descartes.clear();
    }
    const original = {
      id: 'arq_sync',
      fecha: HACE(2),
      cajaSistema: 1000,
      cajaFisica: 1500,
      faltanteSobrante: 500,
      nota: '',
      movId: 'mc_orig',
    };
    const movOriginal = {
      id: 'mc_orig',
      fecha: HACE(2),
      tipo: 'ingreso',
      monto: 500,
      concepto: 'Ajuste por arqueo: Diferencia de caja',
      metodoPago: 'efectivo',
    };
    await A.arqueos.put(original);
    await A.movCaja.put(movOriginal);
    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');
    expect((await B.arqueos.get('arq_sync')).cajaFisica).toBe(1500);

    // Los dos corrigen a 1.100 sin haber sincronizado entre ellos.
    const enA = prepararCorreccionArqueo(original, 1100, 'Error al teclear', new Date().toISOString(), 'corr_a');
    await A.arqueos.put(enA.arqueo);
    await A.movCaja.put(enA.compensatorio);
    await pausa();
    const enB = prepararCorreccionArqueo(
      await B.arqueos.get('arq_sync'),
      1100,
      'Error al teclear',
      new Date().toISOString(),
      'corr_b'
    );
    await B.arqueos.put(enB.arqueo);
    await B.movCaja.put(enB.compensatorio);

    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');
    await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');

    for (const base of [A, B]) {
      const fila = await base.arqueos.get('arq_sync');
      expect(fila.cajaFisica).toBe(1100);
      expect(fila.faltanteSobrante).toBe(100);
      const movs = await base.movCaja.toArray();
      expect(movs.filter((x) => x.id === idMovCorreccionArqueo('arq_sync'))).toHaveLength(1);
      const neto = movs.reduce((s, x) => s + (x.tipo === 'ingreso' ? x.monto : -x.monto), 0);
      expect(neto).toBe(100); // +500 original −400 una sola vez
    }
  });

  it('respaldo viejo importa y respaldo nuevo pasa el validador sin subir versión', async () => {
    expect(VERSION_RESPALDO).toBe(17);
    const viejo = validarEsquema({
      productos: [],
      version: 16,
      arqueos: [
        { id: 'arq_viejo', fecha: HACE(10), cajaSistema: 1000, cajaFisica: 1500, faltanteSobrante: 500, nota: '' },
      ],
      movCaja: [
        {
          id: 'mc_viejo',
          fecha: HACE(10),
          tipo: 'ingreso',
          monto: 500,
          concepto: 'Ajuste por arqueo: Diferencia de caja',
          metodoPago: 'efectivo',
        },
      ],
    });
    expect(viejo.ok).toBe(true);

    const { caja, arqueo } = await sembrarArqueo({ billetes: { 1000: 1, 500: 1 } });
    await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    const nuevo = validarEsquema({
      productos: [],
      version: VERSION_RESPALDO,
      arqueos: [await db.arqueos.get(arqueo.id)],
      movCaja: await db.movCaja.toArray(),
    });
    expect(nuevo.ok).toBe(true);
    expect(nuevo.errores).toHaveLength(0);
  });

  it('versión anterior (lectores sin rastro) lee totales correctos del compensatorio', async () => {
    const { caja, arqueo } = await sembrarArqueo();
    await caja.corregirArqueo(arqueo.id, 1100, 'Error al teclear');
    // Lo que hace la versión vieja: suma movCaja y filtra por el
    // prefijo del concepto; no conoce correcciones ni anulado.
    const movs = await db.movCaja.toArray();
    const netoViejo = movs.reduce((s, x) => s + (x.tipo === 'ingreso' ? x.monto : -x.monto), 0);
    const ajustesViejo = movs
      .filter((x) => (x.concepto || '').startsWith('Ajuste por arqueo'))
      .reduce((s, x) => s + (x.tipo === 'ingreso' ? x.monto : -x.monto), 0);
    expect(1000 + netoViejo).toBe(1100);
    expect(ajustesViejo).toBe(100);
  });
});

describe('CajaView: corregir desde el historial de arqueos', () => {
  async function montarCaja() {
    const w = mount(CajaView, {
      attachTo: document.body,
      global: {
        components: { Icon: AppIcon },
        stubs: { teleport: { template: '<div><slot /></div>' } },
      },
    });
    await flushPromises();
    await esperar(() => w.text().includes('Últimos arqueos'));
    return w;
  }

  const botones = (w, texto) =>
    w.findAll('button').filter((b) => b.text().trim() === texto || b.attributes('title') === texto);
  // El formulario de arqueo también tiene un input decimal: el del
  // diálogo se busca por su id propio.
  const inputCorregir = (w) => w.find('[id^="corregir-valor-"]');
  // El toast llega tras corregir + recargar + regenerar el libro:
  // hay que esperarlo (el botón pasa a «Guardando…» y el texto
  // «Guardar corrección» desaparece antes de que termine).
  const esperarToast = (texto) => esperar(() => mocks.toastMsg.mock.calls.some((c) => String(c[0]).includes(texto)));

  async function sembrarHistorial() {
    useConfigStore().cfg.capitalInicial = 1000;
    useConfigStore().cfg.periodoInicio = HACE(30);
    for (let i = 1; i <= 7; i++) {
      await db.arqueos.put({
        id: 'arq_hist_' + i,
        fecha: HACE(i),
        cajaSistema: 1000,
        cajaFisica: 1000 + i * 10,
        faltanteSobrante: i * 10,
        nota: '',
      });
    }
    await useCajaStore().cargarTodo();
  }

  it('botón Corregir en cada arqueo, Ver más tras los 5 primeros y flujo completo sin PIN', async () => {
    await sembrarHistorial();
    const w = await montarCaja();
    // Abrir el formulario de arqueo, donde vive el historial.
    await botones(w, 'Registrar arqueo')[0].trigger('click');
    await flushPromises();

    expect(botones(w, 'Corregir')).toHaveLength(5);
    const verMas = w.findAll('button').find((b) => b.text().includes('Ver más (2)'));
    expect(verMas).toBeTruthy();
    await verMas.trigger('click');
    await flushPromises();
    expect(botones(w, 'Corregir')).toHaveLength(7);

    // Corregir el más reciente (contado 1.010) a 900.
    await botones(w, 'Corregir')[0].trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Corregir arqueo');
    expect(w.text()).toContain('el sistema esperaba $1,000.00');
    const input = inputCorregir(w);
    expect(input.element.value).toBe('1010');
    const chip = w.findAll('button').find((b) => b.text().trim() === 'Error al teclear');
    expect(chip.attributes('aria-pressed')).toBe('true');
    expect(w.find('.corregir-resumen').text()).toBe('Es el mismo valor: no hay nada que corregir');

    await input.setValue('900');
    expect(w.find('.corregir-resumen').text()).toBe('La caja bajará $110.00 y quedará en $890.00.');
    // PIN inactivo: guardar directo, sin pedir nada.
    expect(useUIStore().prompt.activo).toBe(false);
    await botones(w, 'Guardar corrección')[0].trigger('click');
    await flushPromises();
    expect(await esperarToast('Arqueo corregido')).toBe(true);
    await esperar(() => !w.text().includes('Guardar corrección'));

    const fila = await db.arqueos.get('arq_hist_1');
    expect(fila.cajaFisica).toBe(900);
    expect(fila.faltanteSobrante).toBe(-100);
    expect(await compensatorioDe('arq_hist_1')).toMatchObject({ tipo: 'egreso', monto: 110 });
    expect(mocks.toastMsg).toHaveBeenCalledWith(expect.stringContaining('Arqueo corregido'));
    // El rastro se ve bajo el arqueo en el historial.
    await esperar(() => w.text().includes('era $1,010.00, quedó $900.00'));
    w.unmount();
  });

  it('Anular en el mismo diálogo vuelve a lo que el sistema esperaba', async () => {
    await sembrarHistorial();
    const w = await montarCaja();
    await botones(w, 'Registrar arqueo')[0].trigger('click');
    await flushPromises();
    await botones(w, 'Corregir')[0].trigger('click');
    await flushPromises();

    await botones(w, 'Anular este arqueo')[0].trigger('click');
    await flushPromises();
    expect(inputCorregir(w).element.value).toBe('1000');
    expect(w.find('.corregir-resumen').text()).toContain('quedará anulado');
    expect(useUIStore().confirm.activo).toBe(false);

    await botones(w, 'Guardar corrección')[0].trigger('click');
    await flushPromises();
    expect(await esperarToast('Arqueo anulado')).toBe(true);
    const fila = await db.arqueos.get('arq_hist_1');
    expect(fila.anulado).toBe(true);
    expect(fila.cajaFisica).toBe(1000);
    expect(mocks.toastMsg).toHaveBeenCalledWith(expect.stringContaining('Arqueo anulado'));
    await esperar(() => w.text().includes('Anulado'));
    w.unmount();
  });

  it('PIN activo: se pide al guardar, no al abrir; cancelar el PIN no escribe', async () => {
    await sembrarHistorial();
    const cfg = useConfigStore().cfg;
    cfg.pinActivo = true;
    cfg.pin = '1234';
    const w = await montarCaja();
    await botones(w, 'Registrar arqueo')[0].trigger('click');
    await flushPromises();
    await botones(w, 'Corregir')[0].trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(false);

    await inputCorregir(w).setValue('900');
    await botones(w, 'Guardar corrección')[0].trigger('click');
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    expect((await db.arqueos.get('arq_hist_1')).cajaFisica).toBe(1010);

    ui.cancelPrompt();
    await flushPromises();
    expect((await db.arqueos.get('arq_hist_1')).cajaFisica).toBe(1010);
    expect(inputCorregir(w).element.value).toBe('900');

    await botones(w, 'Guardar corrección')[0].trigger('click');
    await flushPromises();
    ui.prompt.value = '1234';
    ui.okPrompt();
    await flushPromises();
    expect(await esperarToast('Arqueo corregido')).toBe(true);
    await esperar(() => !w.text().includes('Guardar corrección'));
    expect((await db.arqueos.get('arq_hist_1')).cajaFisica).toBe(900);
    w.unmount();
  });
});
