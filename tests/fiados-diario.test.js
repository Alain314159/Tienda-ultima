/**
 * Diario de fiados: abonar a la deuda total del cliente repartiendo
 * entre sus fiados (más viejo primero, rastro por fiado, caja y libro
 * cuadran, corregir una parte sigue funcionando) y prorrogar el
 * vencimiento + aviso de deuda sin vencimiento configurable.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { regenerarAsientos, CUENTAS } from '../src/services/libroDiario';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { claveIntencion, guardarIntencion, huellaDe } from '../src/services/diarioIntencion';
import {
  useFiadosStore,
  repartirAbonoDeudaTotal,
  diasSinVencimientoDe,
  fiadosSinVencimientoQueAvisan,
  validarProrrogaVencimiento,
  esFiadoVencido,
  deudaTotalCliente,
} from '../src/stores/useFiadosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { crearCfgPorDefecto } from '../src/configCampos';
import { sanearCfgGuardada } from '../src/stores/backup/sanearCfg';
import { parsearDatosFila } from '../src/schemas/frontera';
import { hoyLocal } from '../src/utils/fecha';

const DIA = 86400000;
const hace = (dias) => new Date(Date.now() - dias * DIA).toISOString();
const enDias = (dias) => new Date(Date.now() + dias * DIA).toISOString().slice(0, 10);

function fiado(id, opciones = {}) {
  const total = opciones.total ?? 100;
  const abonado = opciones.abonado ?? 0;
  return {
    id,
    ventaId: 'v-' + id,
    cliente: opciones.cliente ?? 'María',
    clienteId: opciones.clienteId === undefined ? 'c1' : opciones.clienteId,
    total,
    abonado,
    saldoPendiente: Math.max(total - abonado, 0),
    fechaVenta: opciones.fechaVenta ?? hace(10),
    fechaVencimiento: opciones.fechaVencimiento ?? null,
    estado: total - abonado <= 0.01 ? 'pagado' : 'pendiente',
    abonos: opciones.abonos ?? [],
    actualizadoEn: 1,
  };
}

async function semillar(lista) {
  for (const f of lista) await db.fiados.put(f);
  await useFiadosStore().cargarFiados();
}

/** Tres fiados de María: 100 (viejo), 50 y 200 (nuevo). Debe 350. */
async function semillarTres() {
  await semillar([
    fiado('f-nuevo', { total: 200, fechaVenta: hace(1) }),
    fiado('f-viejo', { total: 100, fechaVenta: hace(30) }),
    fiado('f-medio', { total: 50, fechaVenta: hace(10) }),
  ]);
}

const REF = { clienteId: 'c1', cliente: 'María' };
const cajaBD = () => saldoCajaFresco(0);

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  for (const t of ['fiados', 'clientes', 'movCaja', 'asientos', 'cambios', 'config', 'ventas']) {
    await db.table(t).clear();
  }
  useConfigStore().cfg.periodoInicio = hace(90);
});

describe('repartirAbonoDeudaTotal (pura)', () => {
  it('reparte del más viejo al más nuevo y limita a la deuda total', () => {
    const lista = [
      fiado('f-nuevo', { total: 200, fechaVenta: hace(1) }),
      fiado('f-viejo', { total: 100, fechaVenta: hace(30) }),
      fiado('f-medio', { total: 50, fechaVenta: hace(10) }),
    ];
    expect(repartirAbonoDeudaTotal(lista, REF, 180).map((p) => [p.fiado.id, p.monto])).toEqual([
      ['f-viejo', 100],
      ['f-medio', 50],
      ['f-nuevo', 30],
    ]);
    const todo = repartirAbonoDeudaTotal(lista, REF, 9999);
    expect(todo.reduce((s, p) => s + p.monto, 0)).toBe(350);
    expect(repartirAbonoDeudaTotal(lista, REF, 0)).toEqual([]);
  });

  it('con clienteId no toca fiados de otro cliente ni viejos sin ligar con el mismo nombre', () => {
    const lista = [
      fiado('f-mio', { total: 100 }),
      fiado('f-otro', { total: 100, clienteId: 'c2' }),
      fiado('f-sin-ligar', { total: 100, clienteId: null }),
    ];
    expect(repartirAbonoDeudaTotal(lista, REF, 500).map((p) => p.fiado.id)).toEqual(['f-mio']);
    // Sin clienteId en la referencia se casa por nombre, como la deuda total.
    const porNombre = repartirAbonoDeudaTotal(lista, { cliente: 'maria' }, 500);
    expect(porNombre.reduce((s, p) => s + p.monto, 0)).toBe(300);
  });
});

describe('registrarAbonoDeudaTotal: dinero', () => {
  it('pago parcial: salda los viejos, deja el nuevo debiendo, caja y libro cuadran', async () => {
    await semillarTres();
    expect(await cajaBD()).toBe(0);

    const res = await useFiadosStore().registrarAbonoDeudaTotal(REF, 180, 'Pagó en efectivo');

    expect(res.montoRegistrado).toBe(180);
    expect(res.deudaRestante).toBe(170);
    expect(res.partes.map((p) => [p.fiado.id, p.monto])).toEqual([
      ['f-viejo', 100],
      ['f-medio', 50],
      ['f-nuevo', 30],
    ]);
    const viejo = await db.fiados.get('f-viejo');
    const medio = await db.fiados.get('f-medio');
    const nuevo = await db.fiados.get('f-nuevo');
    expect([viejo.estado, viejo.saldoPendiente]).toEqual(['pagado', 0]);
    expect([medio.estado, medio.saldoPendiente]).toEqual(['pagado', 0]);
    expect([nuevo.estado, nuevo.abonado, nuevo.saldoPendiente]).toEqual(['pendiente', 30, 170]);

    // Rastro por fiado: un abono en cada uno, mismo grupo, nota clara.
    const abonos = [viejo, medio, nuevo].map((f) => f.abonos[f.abonos.length - 1]);
    expect(new Set(abonos.map((a) => a.grupoAbonoId)).size).toBe(1);
    expect(abonos[0].grupoAbonoId).toBeTruthy();
    for (const a of abonos) expect(a.nota).toContain('Parte de un abono a la deuda total');
    expect(abonos[0].nota).toContain('Pagó en efectivo');

    // Caja: un espejo por parte, la suma es el pago entero.
    const espejos = await db.movCaja.toArray();
    expect(espejos).toHaveLength(3);
    expect(espejos.reduce((s, x) => s + x.monto, 0)).toBe(180);
    for (const a of abonos) {
      const espejo = espejos.find((x) => x.id === a.movId);
      expect(espejo?.monto).toBe(a.monto);
      expect(espejo?.tipo).toBe('ingreso');
    }
    expect(await cajaBD()).toBe(180);

    // Libro: un asiento por parte, debe Caja / haber Por cobrar, suma 180.
    await regenerarAsientos();
    const asientos = (await db.asientos.toArray()).filter((a) => a.refTipo === 'abonoFiado');
    expect(asientos).toHaveLength(3);
    expect(asientos.reduce((s, a) => s + a.monto, 0)).toBe(180);
    for (const a of asientos) {
      expect(a.cuentaDebe).toBe(CUENTAS.CAJA);
      expect(a.cuentaHaber).toBe(CUENTAS.POR_COBRAR);
    }
    expect(deudaTotalCliente(await db.fiados.toArray(), REF)).toBe(170);
  });

  it('pago mayor que la deuda: entra solo la deuda, todo pagado', async () => {
    await semillarTres();
    const res = await useFiadosStore().registrarAbonoDeudaTotal(REF, 500);
    expect(res.montoRegistrado).toBe(350);
    expect(res.deudaRestante).toBe(0);
    expect(await cajaBD()).toBe(350);
    for (const f of await db.fiados.toArray()) expect(f.estado).toBe('pagado');
  });

  it('corregir una parte después: caja y saldo se mueven solo en ese fiado', async () => {
    await semillarTres();
    const res = await useFiadosStore().registrarAbonoDeudaTotal(REF, 180);
    const parteNueva = res.partes[2];

    // Corregir la parte parcial de 30 a 10: caja 180 -> 160, debe 190.
    await useFiadosStore().corregirAbono('f-nuevo', parteNueva.abono.id, 10, 'Error al teclear');
    expect(await cajaBD()).toBe(160);
    expect((await db.fiados.get('f-nuevo')).saldoPendiente).toBe(190);
    expect((await db.fiados.get('f-viejo')).estado).toBe('pagado');

    // Anular la parte que saldó el fiado viejo: vuelve a deber 100.
    await useFiadosStore().corregirAbono('f-viejo', res.partes[0].abono.id, 0, 'Se arrepintió');
    expect(await cajaBD()).toBe(60);
    const viejo = await db.fiados.get('f-viejo');
    expect([viejo.estado, viejo.saldoPendiente]).toEqual(['pendiente', 100]);
    expect(viejo.abonos[0].anulado).toBe(true);
    expect(viejo.abonos[0].correcciones).toHaveLength(1);

    // Libro neto tras correcciones = caja.
    await regenerarAsientos();
    const neto = (await db.asientos.toArray())
      .filter((a) => a.refTipo === 'abonoFiado')
      .reduce((s, a) => s + (a.cuentaDebe === CUENTAS.CAJA ? a.monto : -a.monto), 0);
    expect(neto).toBe(60);
  });

  it('doble toque simultáneo y reintento tras apagón no duplican el pago', async () => {
    await semillarTres();
    const store = useFiadosStore();
    const [a, b] = await Promise.all([
      store.registrarAbonoDeudaTotal(REF, 180),
      store.registrarAbonoDeudaTotal(REF, 180),
    ]);
    expect(a.montoRegistrado).toBe(180);
    expect(b.montoRegistrado).toBe(180);
    expect(await cajaBD()).toBe(180);
    expect(await db.movCaja.count()).toBe(3);

    // Apagón tras guardar: la intención sigue viva y el reintento con
    // la misma huella devuelve lo guardado sin abonar de nuevo.
    const grupoId = a.partes[0].abono.grupoAbonoId;
    guardarIntencion(claveIntencion('abonoTotal', 'c1'), {
      tipo: 'abonoTotal',
      id: grupoId,
      huella: huellaDe(['c1', 180, '', '']),
      ts: Date.now(),
      resumen: 'el abono a la deuda total de María',
      extra: { fiadoIds: JSON.stringify(['f-viejo', 'f-medio', 'f-nuevo']) },
    });
    const reintento = await store.registrarAbonoDeudaTotal(REF, 180);
    expect(reintento.montoRegistrado).toBe(180);
    expect(reintento.deudaRestante).toBe(170);
    expect(await cajaBD()).toBe(180);
    expect(await db.movCaja.count()).toBe(3);
  });

  it('sin deuda o monto inválido: error claro y nada escrito', async () => {
    await semillar([fiado('f1', { total: 100, abonado: 100 })]);
    await expect(useFiadosStore().registrarAbonoDeudaTotal(REF, 50)).rejects.toThrow('no debe nada');
    await expect(useFiadosStore().registrarAbonoDeudaTotal(REF, 0)).rejects.toThrow('mayor que 0');
    expect(await cajaBD()).toBe(0);
    expect(await db.movCaja.count()).toBe(0);
  });

  it('fecha retroactiva anterior a la venta más nueva: se rechaza entero', async () => {
    await semillarTres();
    const antesDeLaNueva = hace(5).slice(0, 10);
    await expect(useFiadosStore().registrarAbonoDeudaTotal(REF, 180, '', { fecha: antesDeLaNueva })).rejects.toThrow(
      'antes de la venta'
    );
    expect(await cajaBD()).toBe(0);
    for (const f of await db.fiados.toArray()) expect(f.abonos).toHaveLength(0);
  });
});

describe('prorrogarVencimiento', () => {
  it('vencido prorrogado deja de estar vencido, con rastro y sin tocar dinero', async () => {
    await semillar([fiado('f1', { total: 100, fechaVenta: hace(40), fechaVencimiento: enDias(-5) })]);
    expect(esFiadoVencido(await db.fiados.get('f1'))).toBe(true);

    const actualizado = await useFiadosStore().prorrogarVencimiento('f1', enDias(15));
    expect(actualizado.fechaVencimiento).toBe(enDias(15));
    expect(esFiadoVencido(actualizado)).toBe(false);
    expect(actualizado.prorrogas).toHaveLength(1);
    expect(actualizado.prorrogas[0].antes).toBe(enDias(-5));
    expect(actualizado.prorrogas[0].despues).toBe(enDias(15));
    expect(actualizado.saldoPendiente).toBe(100);
    expect(await cajaBD()).toBe(0);
    expect(await db.movCaja.count()).toBe(0);
  });

  it('poner fecha a uno sin vencimiento también deja rastro (antes = null)', async () => {
    await semillar([fiado('f1', { total: 100 })]);
    const actualizado = await useFiadosStore().prorrogarVencimiento('f1', enDias(7));
    expect(actualizado.fechaVencimiento).toBe(enDias(7));
    expect(actualizado.prorrogas[0].antes).toBeNull();
  });

  it('guardas: pasada, no posterior, inválida y fiado pagado se rechazan', async () => {
    await semillar([
      fiado('f1', { total: 100, fechaVencimiento: enDias(10) }),
      fiado('f2', { total: 100, abonado: 100 }),
    ]);
    const store = useFiadosStore();
    await expect(store.prorrogarVencimiento('f1', enDias(-1))).rejects.toThrow('ya pasó');
    await expect(store.prorrogarVencimiento('f1', enDias(10))).rejects.toThrow('posterior');
    await expect(store.prorrogarVencimiento('f1', enDias(3))).rejects.toThrow('posterior');
    await expect(store.prorrogarVencimiento('f1', 'basura')).rejects.toThrow('no es válida');
    await expect(store.prorrogarVencimiento('f2', enDias(30))).rejects.toThrow('ya está pagado');
    expect((await db.fiados.get('f1')).fechaVencimiento).toBe(enDias(10));
    expect(validarProrrogaVencimiento(fiado('fx'), hoyLocal())).toBe(hoyLocal());
  });
});

describe('deuda sin vencimiento que avisa', () => {
  it('umbral configurable: borde exacto avisa, 0 apaga, con fecha o pagado no', () => {
    const lista = [
      fiado('f-viejo', { fechaVenta: hace(30) }),
      fiado('f-borde', { fechaVenta: hace(29) }),
      fiado('f-con-fecha', { fechaVenta: hace(90), fechaVencimiento: enDias(5) }),
      fiado('f-pagado', { fechaVenta: hace(90), total: 100, abonado: 100 }),
    ];
    expect(diasSinVencimientoDe(lista[0])).toBe(30);
    expect(diasSinVencimientoDe(lista[2])).toBe(-1);
    expect(fiadosSinVencimientoQueAvisan(lista, 30).map((f) => f.id)).toEqual(['f-viejo']);
    expect(fiadosSinVencimientoQueAvisan(lista, 29).map((f) => f.id)).toEqual(['f-viejo', 'f-borde']);
    expect(fiadosSinVencimientoQueAvisan(lista, 0)).toEqual([]);
  });

  it('el ajuste nace en 30 días y el saneado lo acepta y lo limita', () => {
    expect(crearCfgPorDefecto().diasAvisoFiadoSinVencimiento).toBe(30);
    expect(sanearCfgGuardada({ diasAvisoFiadoSinVencimiento: 15 }).cfg.diasAvisoFiadoSinVencimiento).toBe(15);
    expect(sanearCfgGuardada({ diasAvisoFiadoSinVencimiento: 0 }).cfg.diasAvisoFiadoSinVencimiento).toBe(0);
    expect(
      sanearCfgGuardada({ diasAvisoFiadoSinVencimiento: 'basura' }).cfg.diasAvisoFiadoSinVencimiento
    ).toBeUndefined();
  });

  it('la frontera acepta prorrogas y grupoAbonoId, y rechaza una prórroga con fecha basura', () => {
    const fila = fiado('f1', {
      fechaVencimiento: enDias(15),
      abonos: [{ id: 'ab1', fecha: hace(1), monto: 10, movId: 'mc-ab1', grupoAbonoId: 'abtot-1' }],
    });
    fila.prorrogas = [{ id: 'prorroga-1', fecha: hace(0), antes: null, despues: enDias(15) }];
    expect(parsearDatosFila('fiados', fila).ok).toBe(true);
    const mala = { ...fila, prorrogas: [{ id: 'p', fecha: hace(0), antes: null, despues: 'basura' }] };
    expect(parsearDatosFila('fiados', mala).ok).toBe(false);
  });
});
