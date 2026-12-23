/**
 * Tests del libro diario con correcciones (salida a errores §2.4 y
 * §6 Libro, zona compartida): asiento original + reversión + asiento
 * nuevo fechado en la corrección para abono y ajuste corregidos en su
 * fila; arqueo y ajuste de período cerrado compensan por
 * movimiento/fila fechada hoy y asientan por las vías normales.
 * Regeneración incremental por refId sin compensatorios huérfanos e
 * idempotente (incremental = completa, dos veces = lo mismo).
 */
import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';

import { db } from '../src/db';
import {
  generarAsientos,
  regenerarAsientos,
  regenerarAsientosPorRefs,
  statsRegeneracion,
  CUENTAS,
} from '../src/services/libroDiario';
import {
  idMovCorreccionArqueo,
  idAjusteCompensatorio,
  idLoteCompensatorio,
  compraIdLoteCompensatorio,
} from '../src/types/correcciones';

const F1 = '2026-12-20T10:30:00.000Z';
const F2 = '2026-12-23T09:00:00.000Z';
const F3 = '2026-12-24T09:00:00.000Z';

function datos(extra = {}) {
  return {
    capitalInicial: 0,
    ventas: [],
    compras: [],
    gastos: [],
    capital: [],
    retiros: [],
    movCaja: [],
    ajustes: [],
    lotes: [],
    socios: [],
    fiados: [],
    ...extra,
  };
}

const porId = (asientos) => Object.fromEntries(asientos.map((a) => [a.id, a]));
/** Neto debe − haber de una cuenta. */
const neto = (asientos, cuenta) =>
  asientos.reduce((s, a) => s + (a.cuentaDebe === cuenta ? a.monto : 0) - (a.cuentaHaber === cuenta ? a.monto : 0), 0);

function fiadoConAbono(abono) {
  return {
    id: 'f1',
    ventaId: 'v1',
    cliente: 'María',
    total: 1000,
    abonado: abono.monto,
    saldoPendiente: 1000 - abono.monto,
    fechaVenta: F1,
    estado: abono.monto >= 1000 ? 'pagado' : 'pendiente',
    abonos: [abono],
  };
}

describe('libro: abono corregido', () => {
  it('sin correcciones asienta como siempre (un asiento, monto vigente)', () => {
    const asientos = generarAsientos(
      datos({ fiados: [fiadoConAbono({ id: 'ab1', fecha: F1, monto: 1000, movId: 'mc1' })] })
    );
    expect(asientos).toHaveLength(1);
    expect(asientos[0]).toMatchObject({
      id: 'abonoFiado:f1:ab1',
      fecha: F1,
      refTipo: 'abonoFiado',
      refId: 'f1',
      cuentaDebe: CUENTAS.CAJA,
      cuentaHaber: CUENTAS.POR_COBRAR,
      monto: 1000,
    });
  });

  it('corregido 1000 → 100: original + reversión + nuevo, neto el monto vigente', () => {
    const abono = {
      id: 'ab1',
      fecha: F1,
      monto: 100,
      movId: 'mc1',
      correcciones: [{ id: 'corr_1', fecha: F2, motivo: 'Error al teclear', antesMonto: 1000, despuesMonto: 100 }],
    };
    const asientos = generarAsientos(datos({ fiados: [fiadoConAbono(abono)] }));
    const ids = porId(asientos);
    expect(asientos).toHaveLength(3);
    expect(ids['abonoFiado:f1:ab1']).toMatchObject({ fecha: F1, monto: 1000, cuentaDebe: CUENTAS.CAJA });
    expect(ids['abonoFiadoCorr:f1:ab1:corr_1:rev']).toMatchObject({
      fecha: F2,
      monto: 1000,
      cuentaDebe: CUENTAS.POR_COBRAR,
      cuentaHaber: CUENTAS.CAJA,
      refTipo: 'abonoFiado',
      refId: 'f1',
      concepto: 'Corrección de abono: María · Error al teclear',
    });
    expect(ids['abonoFiadoCorr:f1:ab1:corr_1:nuevo']).toMatchObject({
      fecha: F2,
      monto: 100,
      cuentaDebe: CUENTAS.CAJA,
      cuentaHaber: CUENTAS.POR_COBRAR,
    });
    expect(neto(asientos, CUENTAS.CAJA)).toBe(100);
    expect(neto(asientos, CUENTAS.POR_COBRAR)).toBe(-100);
  });

  it('anulado neto 0 con rastro completo; revivir acumula correcciones', () => {
    const anulado = {
      id: 'ab1',
      fecha: F1,
      monto: 0,
      anulado: true,
      correcciones: [{ id: 'corr_1', fecha: F2, motivo: 'Cliente se arrepintió', antesMonto: 1000, despuesMonto: 0 }],
    };
    let asientos = generarAsientos(datos({ fiados: [fiadoConAbono(anulado)] }));
    expect(asientos.map((a) => a.id).sort()).toEqual(['abonoFiado:f1:ab1', 'abonoFiadoCorr:f1:ab1:corr_1:rev']);
    expect(neto(asientos, CUENTAS.CAJA)).toBe(0);

    const revivido = {
      ...anulado,
      monto: 500,
      anulado: false,
      correcciones: [
        ...anulado.correcciones,
        { id: 'corr_2', fecha: F3, motivo: 'Error al teclear', antesMonto: 0, despuesMonto: 500 },
      ],
    };
    asientos = generarAsientos(datos({ fiados: [fiadoConAbono(revivido)] }));
    expect(neto(asientos, CUENTAS.CAJA)).toBe(500);
    expect(porId(asientos)['abonoFiadoCorr:f1:ab1:corr_2:nuevo']).toMatchObject({ fecha: F3, monto: 500 });
  });

  it('el espejo movCaja del abono corregido sigue sin asiento propio', () => {
    const abono = {
      id: 'ab1',
      fecha: F1,
      monto: 100,
      movId: 'mc1',
      correcciones: [{ id: 'corr_1', fecha: F2, motivo: 'Error al teclear', antesMonto: 1000, despuesMonto: 100 }],
    };
    const asientos = generarAsientos(
      datos({
        fiados: [fiadoConAbono(abono)],
        movCaja: [{ id: 'mc1', fecha: F1, tipo: 'ingreso', monto: 100, concepto: 'Abono de fiado: María' }],
      })
    );
    expect(asientos.some((a) => a.id === 'ajusteCaja:mc1')).toBe(false);
    expect(neto(asientos, CUENTAS.CAJA)).toBe(100);
  });
});

describe('libro: ajuste corregido en su fila', () => {
  const mermaCorregida = {
    id: 'a1',
    fecha: F1,
    productoId: 'p1',
    productoNombre: 'Café',
    cantidad: -4,
    motivo: 'merma',
    costoPerdida: 40,
    correcciones: [
      {
        id: 'corr_1',
        fecha: F2,
        motivo: 'Error al teclear',
        antesCantidad: -10,
        despuesCantidad: -4,
        antesValor: 100,
        despuesValor: 40,
      },
    ],
  };

  it('merma corregida: original + reversión + nuevo, neto la pérdida vigente', () => {
    const asientos = generarAsientos(datos({ ajustes: [mermaCorregida] }));
    const ids = porId(asientos);
    expect(asientos).toHaveLength(3);
    expect(ids['merma:a1']).toMatchObject({ fecha: F1, monto: 100, cuentaDebe: CUENTAS.MERMAS, refId: 'a1' });
    expect(ids['mermaCorr:a1:corr_1:rev']).toMatchObject({
      fecha: F2,
      monto: 100,
      cuentaDebe: CUENTAS.INVENTARIO,
      cuentaHaber: CUENTAS.MERMAS,
      concepto: 'Corrección de ajuste: Café · Error al teclear',
    });
    expect(ids['mermaCorr:a1:corr_1:nuevo']).toMatchObject({ fecha: F2, monto: 40, cuentaDebe: CUENTAS.MERMAS });
    expect(neto(asientos, CUENTAS.MERMAS)).toBe(40);
    expect(neto(asientos, CUENTAS.INVENTARIO)).toBe(-40);
  });

  it('invertir el signo: reversión de merma y nuevo de sobrante', () => {
    const invertido = {
      ...mermaCorregida,
      cantidad: 2,
      costoPerdida: 0,
      correcciones: [
        {
          id: 'corr_1',
          fecha: F2,
          motivo: 'Conteo equivocado',
          antesCantidad: -10,
          despuesCantidad: 2,
          antesValor: 100,
          despuesValor: 20,
        },
      ],
    };
    const asientos = generarAsientos(datos({ ajustes: [invertido] }));
    const ids = porId(asientos);
    expect(ids['mermaCorr:a1:corr_1:rev']).toMatchObject({ monto: 100, cuentaDebe: CUENTAS.INVENTARIO });
    expect(ids['sobranteCorr:a1:corr_1:nuevo']).toMatchObject({
      monto: 20,
      cuentaDebe: CUENTAS.INVENTARIO,
      cuentaHaber: CUENTAS.SOBRANTES,
      refTipo: 'sobrante',
    });
    expect(neto(asientos, CUENTAS.MERMAS)).toBe(0);
    expect(neto(asientos, CUENTAS.INVENTARIO)).toBe(20);
    expect(neto(asientos, CUENTAS.SOBRANTES)).toBe(-20);
  });

  it('anulado: solo original y reversión, neto 0', () => {
    const anulado = {
      ...mermaCorregida,
      cantidad: 0,
      costoPerdida: 0,
      anulado: true,
      correcciones: [
        {
          id: 'corr_1',
          fecha: F2,
          motivo: 'Error al teclear',
          antesCantidad: -10,
          despuesCantidad: 0,
          antesValor: 100,
          despuesValor: 0,
        },
      ],
    };
    const asientos = generarAsientos(datos({ ajustes: [anulado] }));
    expect(asientos.map((a) => a.id).sort()).toEqual(['merma:a1', 'mermaCorr:a1:corr_1:rev']);
    expect(neto(asientos, CUENTAS.MERMAS)).toBe(0);
  });

  it('sobrante corregido se valora desde el rastro, no desde el lote ya corregido', () => {
    const sobrante = {
      id: 'a2',
      fecha: F1,
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: 2,
      motivo: 'sobrante',
      costoPerdida: 0,
      correcciones: [
        {
          id: 'corr_1',
          fecha: F2,
          motivo: 'Conteo equivocado',
          antesCantidad: 5,
          despuesCantidad: 2,
          antesValor: 50,
          despuesValor: 20,
        },
      ],
    };
    // El lote ya refleja el después (2) y hasta cambió de costo: el
    // libro no debe valorar el original con él.
    const lote = {
      id: 'lote-aj-a2',
      compraId: 'aj-a2',
      productoId: 'p1',
      cantidadInicial: 2,
      cantidadVendida: 0,
      costo: 999,
      fecha: F1,
    };
    const asientos = generarAsientos(datos({ ajustes: [sobrante], lotes: [lote] }));
    const ids = porId(asientos);
    expect(ids['sobrante:a2']).toMatchObject({ monto: 50 });
    expect(ids['sobranteCorr:a2:corr_1:rev']).toMatchObject({ monto: 50, cuentaDebe: CUENTAS.SOBRANTES });
    expect(ids['sobranteCorr:a2:corr_1:nuevo']).toMatchObject({ monto: 20 });
    expect(neto(asientos, CUENTAS.INVENTARIO)).toBe(20);
  });

  it('sin correcciones sigue valorando merma por costoPerdida y sobrante por su lote', () => {
    const asientos = generarAsientos(
      datos({
        ajustes: [
          {
            id: 'a1',
            fecha: F1,
            productoId: 'p1',
            productoNombre: 'Café',
            cantidad: -2,
            motivo: 'merma',
            costoPerdida: 20,
          },
          {
            id: 'a2',
            fecha: F1,
            productoId: 'p1',
            productoNombre: 'Café',
            cantidad: 3,
            motivo: 'sobrante',
            costoPerdida: 0,
          },
          {
            id: 'a3',
            fecha: F1,
            productoId: 'p1',
            productoNombre: 'Café',
            cantidad: 0,
            motivo: 'error',
            costoPerdida: 0,
          },
        ],
        lotes: [
          {
            id: 'l1',
            compraId: 'aj-a2',
            productoId: 'p1',
            cantidadInicial: 3,
            cantidadVendida: 0,
            costo: 4,
            fecha: F1,
          },
        ],
      })
    );
    const ids = porId(asientos);
    expect(ids['merma:a1']).toMatchObject({ monto: 20 });
    expect(ids['sobrante:a2']).toMatchObject({ monto: 12 });
    expect(asientos).toHaveLength(2);
  });
});

describe('libro: compensatorios fechados hoy (arqueo y ajuste cerrado)', () => {
  it('ids deterministas compartidos por las tres zonas', () => {
    expect(idMovCorreccionArqueo('q1')).toBe('mc-corr-arq-q1');
    expect(idAjusteCompensatorio('a1')).toBe('corr-a1');
    expect(idLoteCompensatorio('a1')).toBe('lote-corr-a1');
    expect(compraIdLoteCompensatorio('a1')).toBe('aj-corr-a1');
  });

  it('el compensatorio de arqueo asienta como ajuste de caja normal', () => {
    const asientos = generarAsientos(
      datos({
        movCaja: [
          {
            id: idMovCorreccionArqueo('q1'),
            fecha: F2,
            tipo: 'egreso',
            monto: 500,
            concepto: 'Ajuste por arqueo: corrección del arqueo del 20/12/26 · Conteo equivocado',
          },
        ],
      })
    );
    expect(asientos).toHaveLength(1);
    expect(asientos[0]).toMatchObject({
      id: 'ajusteCaja:mc-corr-arq-q1',
      fecha: F2,
      cuentaDebe: CUENTAS.AJUSTES_CAJA,
      cuentaHaber: CUENTAS.CAJA,
      monto: 500,
    });
  });

  it('ajuste de período cerrado: original intacto y compensatorio hoy, sin doble reversión', () => {
    const original = {
      id: 'a1',
      fecha: F1,
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: -10,
      motivo: 'merma',
      costoPerdida: 100,
      correcciones: [
        {
          id: 'corr_1',
          fecha: F2,
          motivo: 'Error al teclear',
          antesCantidad: -10,
          despuesCantidad: -4,
          antesValor: 100,
          despuesValor: 40,
          compensatorioId: idAjusteCompensatorio('a1'),
        },
      ],
    };
    const compensatorio = {
      id: idAjusteCompensatorio('a1'),
      fecha: F2,
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: 6,
      motivo: 'error',
      costoPerdida: 0,
      corrigeA: 'a1',
    };
    const lote = {
      id: idLoteCompensatorio('a1'),
      compraId: compraIdLoteCompensatorio('a1'),
      productoId: 'p1',
      cantidadInicial: 6,
      cantidadVendida: 0,
      costo: 10,
      fecha: F2,
    };
    const asientos = generarAsientos(datos({ ajustes: [original, compensatorio], lotes: [lote] }));
    const ids = porId(asientos);
    // Original en su fecha, compensatorio hoy; nada de rev/nuevo del original.
    expect(Object.keys(ids).sort()).toEqual(['merma:a1', 'sobrante:corr-a1']);
    expect(ids['merma:a1']).toMatchObject({ fecha: F1, monto: 100 });
    expect(ids['sobrante:corr-a1']).toMatchObject({ fecha: F2, monto: 60 });
    expect(neto(asientos, CUENTAS.MERMAS)).toBe(100);
    expect(neto(asientos, CUENTAS.SOBRANTES)).toBe(-60);
    expect(neto(asientos, CUENTAS.INVENTARIO)).toBe(-40);
  });
});

describe('libro: regeneración incremental con correcciones', () => {
  async function sembrarCorregidos() {
    await db.fiados.put(
      fiadoConAbono({
        id: 'ab1',
        fecha: F1,
        monto: 100,
        movId: 'mc1',
        correcciones: [{ id: 'corr_1', fecha: F2, motivo: 'Error al teclear', antesMonto: 1000, despuesMonto: 100 }],
      })
    );
    await db.movCaja.put({ id: 'mc1', fecha: F1, tipo: 'ingreso', monto: 100, concepto: 'Abono de fiado: María' });
    await db.ajustes.put({
      id: 'a1',
      fecha: F1,
      productoId: 'p1',
      productoNombre: 'Café',
      cantidad: -4,
      motivo: 'merma',
      costoPerdida: 40,
      correcciones: [
        {
          id: 'corr_1',
          fecha: F2,
          motivo: 'Error al teclear',
          antesCantidad: -10,
          despuesCantidad: -4,
          antesValor: 100,
          despuesValor: 40,
        },
      ],
    });
  }

  const libroActual = async () => (await db.asientos.toArray()).sort((a, b) => (a.id < b.id ? -1 : 1));

  it('incremental tras corregir deja el mismo libro que la completa y es idempotente', async () => {
    await sembrarCorregidos();
    await regenerarAsientos();
    const completo = await libroActual();
    expect(completo.map((a) => a.id)).toContain('abonoFiadoCorr:f1:ab1:corr_1:rev');
    expect(completo.map((a) => a.id)).toContain('mermaCorr:a1:corr_1:nuevo');

    const antes = { ...statsRegeneracion };
    await regenerarAsientosPorRefs([
      { tabla: 'fiados', id: 'f1' },
      { tabla: 'movCaja', id: 'mc1' },
      { tabla: 'ajustes', id: 'a1' },
    ]);
    expect(statsRegeneracion.incremental).toBe(antes.incremental + 1);
    expect(statsRegeneracion.fallback).toBe(antes.fallback);
    expect(await libroActual()).toEqual(completo);

    // Segunda vez: mismo libro, sin duplicar compensatorios.
    await regenerarAsientosPorRefs([
      { tabla: 'fiados', id: 'f1' },
      { tabla: 'ajustes', id: 'a1' },
    ]);
    expect(await libroActual()).toEqual(completo);
    await regenerarAsientos();
    expect(await libroActual()).toEqual(completo);
  });

  it('si la fila llega por sync con menos correcciones, no queda compensatorio huérfano', async () => {
    await sembrarCorregidos();
    await regenerarAsientos();
    expect((await libroActual()).some((a) => a.id.includes('Corr:'))).toBe(true);

    // Versión sin rastro (p. ej. el otro teléfono ganó por LWW con la
    // fila de antes de corregir): la incremental borra por refId.
    const fiado = await db.fiados.get('f1');
    delete fiado.abonos[0].correcciones;
    fiado.abonos[0].monto = 1000;
    fiado.abonado = 1000;
    fiado.saldoPendiente = 0;
    await db.fiados.put(fiado);
    const ajuste = await db.ajustes.get('a1');
    delete ajuste.correcciones;
    ajuste.cantidad = -10;
    ajuste.costoPerdida = 100;
    await db.ajustes.put(ajuste);

    await regenerarAsientosPorRefs([
      { tabla: 'fiados', id: 'f1' },
      { tabla: 'ajustes', id: 'a1' },
    ]);
    const incremental = await libroActual();
    expect(incremental.some((a) => a.id.includes('Corr:'))).toBe(false);
    await regenerarAsientos();
    expect(await libroActual()).toEqual(incremental);
  });

  it('ajuste borrado: sus compensatorios también salen del libro', async () => {
    await sembrarCorregidos();
    await regenerarAsientos();
    await db.ajustes.delete('a1');
    await regenerarAsientosPorRefs([{ tabla: 'ajustes', id: 'a1' }]);
    const incremental = await libroActual();
    expect(incremental.some((a) => a.refId === 'a1')).toBe(false);
    await regenerarAsientos();
    expect(await libroActual()).toEqual(incremental);
  });
});
