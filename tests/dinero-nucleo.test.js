/**
 * Tanda 2 robustez (zona dinero): tipos propios, Result, estados
 * imposibles y épsilon único — sin migrar datos guardados.
 * Lo guardado sigue en pesos a 4 decimales; Centavos es solo memoria.
 */
import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';
import {
  pesosGuardados,
  liquidarCentavos,
  pesosDesdeCentavos,
  centavosEnteros,
  costoUnitarioDesdeGuardado,
  cantidadDesde,
  importeGuardado,
  importeCentavos,
  repartirCentavos,
  parsearDineroTexto,
  parsearCantidadTexto,
  validarMonto,
  mapResult,
  andThenResult,
  resultO,
  EPSILON_DINERO,
  dentroDeUnCentavo,
  aLoSumoUnCentavo,
  restoSaldado,
  excedeConTolerancia,
} from '../src/utils/dinero';
import { clasificarFiado, clasificarVenta, clasificarCierre, clasificarArqueo } from '../src/types/estados';
import { calcFIFOResultado } from '../src/services/fifo';
import { ventasEfectivo, compraCabeEnCaja } from '../src/services/saldoCaja';
import { esCierreVigente } from '../src/services/cierres';
import { deudaTotalCliente, esFiadoVencido } from '../src/stores/useFiadosStore';

describe('liquidar: conversión única en el borde, redondeo único', () => {
  it('pesos guardados (4 dec) → centavos enteros, half-away-from-zero', () => {
    expect(liquidarCentavos(pesosGuardados(10.0049))).toBe(1000);
    expect(liquidarCentavos(pesosGuardados(10.005))).toBe(1001);
    expect(liquidarCentavos(pesosGuardados(-10.005))).toBe(-1001);
    expect(liquidarCentavos(pesosGuardados(0.001))).toBe(0);
    expect(liquidarCentavos(pesosGuardados('basura'))).toBe(0);
  });
  it('ida y vuelta centavos → pesos guardados no mueve el importe', () => {
    for (const c of [0, 1, 99, 100, 123456, -250]) {
      expect(liquidarCentavos(pesosGuardados(pesosDesdeCentavos(c)))).toBe(c);
    }
    expect(pesosDesdeCentavos(12345)).toBe(123.45);
  });
  it('centavosEnteros rechaza no-enteros como valor, no lanzando', () => {
    expect(centavosEnteros(150)).toEqual({ ok: true, valor: 150 });
    expect(centavosEnteros(1.5).ok).toBe(false);
    expect(centavosEnteros('150').ok).toBe(false);
    expect(centavosEnteros(NaN).ok).toBe(false);
  });
  it('importeCentavos redondea el producto directo una sola vez', () => {
    // 1,00499999 liquidaría 101¢ si antes se redondeara a 4 (1,0050);
    // el redondeo único al liquidar da 100¢.
    const costo = costoUnitarioDesdeGuardado(1.005);
    expect(importeGuardado(costo, cantidadDesde(1))).toBe(1.005);
    expect(importeCentavos(costoUnitarioDesdeGuardado(3.3333), cantidadDesde(3))).toBe(1000);
    expect(importeCentavos(costoUnitarioDesdeGuardado(0.3333), cantidadDesde(3))).toBe(100);
    // Costo derivado total÷cantidad con más de 4 decimales: no se
    // redondea al leer (0,00015 × 10000 = 1,50, no 2,00).
    expect(importeGuardado(costoUnitarioDesdeGuardado(1.5 / 10000), cantidadDesde(10000))).toBe(1.5);
  });
});

describe('reparto resto-mayor: ni se crea ni se pierde un centavo', () => {
  it('reparte exacto con resto al mayor resto fraccionario', () => {
    const r = repartirCentavos(100, [1, 1, 1]);
    expect(r).toEqual({ ok: true, valor: [34, 33, 33] });
    const r2 = repartirCentavos(101, [50, 30, 20]);
    expect(r2.ok && r2.valor.reduce((s, x) => s + x, 0)).toBe(101);
    expect(r2.valor).toEqual([51, 30, 20]);
  });
  it('total negativo simétrico y suma exacta en casos al azar', () => {
    expect(repartirCentavos(-100, [1, 1, 1]).valor).toEqual([-34, -33, -33]);
    let semilla = 42;
    const azar = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 200; i++) {
      const total = Math.floor(azar() * 200000) - 100000;
      const pesos = Array.from({ length: 1 + Math.floor(azar() * 6) }, () => Math.floor(azar() * 100));
      if (pesos.every((p) => p === 0)) continue;
      const r = repartirCentavos(total, pesos);
      expect(r.ok).toBe(true);
      expect(r.valor.reduce((s, x) => s + x, 0)).toBe(total);
    }
  });
  it('pesos inválidos → error como valor', () => {
    expect(repartirCentavos(100, []).ok).toBe(false);
    expect(repartirCentavos(0, [])).toEqual({ ok: true, valor: [] });
    expect(repartirCentavos(100, [0, 0]).ok).toBe(false);
    expect(repartirCentavos(100, [1, -1]).ok).toBe(false);
    expect(repartirCentavos(100, [1, NaN]).ok).toBe(false);
  });
});

describe('Result y parseo como valor', () => {
  it('parsearDineroTexto aplica la heurística de miles y liquida', () => {
    expect(parsearDineroTexto('10,000')).toEqual({ ok: true, valor: 1000000 });
    expect(parsearDineroTexto('1,50')).toEqual({ ok: true, valor: 150 });
    expect(parsearDineroTexto('basura').ok).toBe(false);
    expect(parsearDineroTexto('').ok).toBe(false);
  });
  it('parsearCantidadTexto no aplica miles: 1,500 es 1.5', () => {
    expect(parsearCantidadTexto('1,500')).toEqual({ ok: true, valor: 1.5 });
    expect(parsearCantidadTexto('x').ok).toBe(false);
  });
  it('validarMonto conserva las guardas históricas de abono', () => {
    expect(validarMonto(10, { mensaje: 'm' })).toEqual({ ok: true, valor: 10 });
    expect(validarMonto(0, { mensaje: 'm' }).ok).toBe(false);
    expect(validarMonto(Infinity, { mensaje: 'm' }).ok).toBe(false);
    expect(validarMonto(0, { permitirCero: true, mensaje: 'm' }).ok).toBe(true);
    // -0,00001 redondea a 0 a 4 decimales: la guarda histórica lo dejaba pasar.
    expect(validarMonto(-0.00001, { permitirCero: true, mensaje: 'm' }).ok).toBe(true);
    expect(validarMonto(-1, { permitirCero: true, mensaje: 'm' }).ok).toBe(false);
  });
  it('map/andThen/resultO componen sin tragar el error', () => {
    expect(mapResult(parsearDineroTexto('2,50'), (c) => c + 1)).toEqual({ ok: true, valor: 251 });
    expect(andThenResult(parsearDineroTexto('x'), () => parsearDineroTexto('1')).ok).toBe(false);
    expect(resultO(parsearDineroTexto('x'), 7)).toBe(7);
  });
  it('calcFIFOResultado: el error FIFO va como valor', () => {
    const sinStock = calcFIFOResultado('p1', 5, []);
    expect(sinStock.ok).toBe(false);
    expect(sinStock.error.mensaje).toContain('stock');
    const bien = calcFIFOResultado('p1', 2, [
      { id: 'l1', productoId: 'p1', fecha: '2026-01-01', cantidadInicial: 10, cantidadVendida: 0, costo: 3.3333 },
    ]);
    expect(bien.ok && bien.valor.costoTotal).toBe(6.6666);
  });
});

describe('épsilon único: cada ayudante conserva su operador histórico', () => {
  it('exactamente 0,01 distingue < de <=', () => {
    expect(EPSILON_DINERO).toBe(0.01);
    expect(dentroDeUnCentavo(0.01)).toBe(false);
    expect(aLoSumoUnCentavo(0.01)).toBe(true);
    expect(restoSaldado(0.01)).toBe(true);
    expect(restoSaldado(0.0101)).toBe(false);
    expect(excedeConTolerancia(100.01, 100)).toBe(false);
    expect(excedeConTolerancia(100.011, 100)).toBe(true);
  });
  it('compraCabeEnCaja conserva la tolerancia de un centavo', () => {
    expect(compraCabeEnCaja(100.01, 100)).toBe(true);
    expect(compraCabeEnCaja(100.02, 100)).toBe(false);
  });
});

const fiado = (extra = {}) => ({
  id: 'f1',
  ventaId: 'v1',
  cliente: 'Ana',
  total: 100,
  abonado: 40,
  saldoPendiente: 60,
  fechaVenta: '2026-01-01',
  estado: 'pendiente',
  abonos: [],
  ...extra,
});

describe('estados imposibles: clasificación al leer, sin tocar lo guardado', () => {
  it('fiado saldado lleva saldo literal 0; pendiente lleva su saldo', () => {
    const saldado = clasificarFiado(fiado({ estado: 'pagado', abonado: 99.995, saldoPendiente: 0 }));
    expect(saldado.clase).toBe('saldado');
    expect(saldado.saldo).toBe(0);
    const pendiente = clasificarFiado(fiado());
    expect(pendiente.clase).toBe('pendiente');
    expect(pendiente.saldo).toBe(60);
    expect(pendiente.saldoCentavos).toBe(6000);
  });
  it('fiado con copias contradictorias se lee reconciliado desde la fuente (SSOT z17)', () => {
    // La copia estado dice pagado pero la fuente debe 60: manda la fuente.
    expect(clasificarFiado(fiado({ estado: 'pagado' }))).toMatchObject({ clase: 'pendiente', saldo: 60 });
    // La copia estado dice pendiente pero ya se cobró todo: saldado.
    expect(clasificarFiado(fiado({ abonado: 100 }))).toMatchObject({ clase: 'saldado', saldo: 0 });
  });
  it('deudaTotalCliente y esFiadoVencido leen la fuente, no las copias', () => {
    const lista = [
      fiado({ id: 'a', clienteId: 'c1' }),
      fiado({ id: 'b', clienteId: 'c1', estado: 'pagado', abonado: 100 }),
      fiado({ id: 'c', clienteId: 'c1', estado: 'pagado' }), // copia pagado, fuente debe 60: suma
      fiado({ id: 'd', clienteId: 'c2' }),
    ];
    expect(deudaTotalCliente(lista, { clienteId: 'c1', cliente: 'Ana' })).toBe(120);
    expect(esFiadoVencido(fiado({ fechaVencimiento: '2026-01-02' }), '2026-01-03')).toBe(true);
    expect(
      esFiadoVencido(fiado({ estado: 'pagado', abonado: 100, fechaVencimiento: '2026-01-02' }), '2026-01-03')
    ).toBe(false);
  });
  it('venta anulada no suma a caja; vigente sin método es efectivo', () => {
    const ventas = [
      { id: '1', fecha: '2026-01-01', items: [], total: 50, ganancia: 10 },
      { id: '2', fecha: '2026-01-01', items: [], total: 70, ganancia: 10, anulada: true },
      { id: '3', fecha: '2026-01-01', items: [], total: 30, ganancia: 5, metodoPago: 'fiado' },
    ];
    expect(clasificarVenta(ventas[1]).clase).toBe('anulada');
    expect(clasificarVenta(ventas[0]).metodo).toBe('efectivo');
    expect(ventasEfectivo(ventas)).toBe(50);
  });
  it('cierre deshecho/descartado no es vigente', () => {
    const base = { id: 'c1', periodo: '2026-01', ganancia: 100 };
    expect(clasificarCierre(base).clase).toBe('vigente');
    expect(clasificarCierre({ ...base, deshechoEn: '2026-02-01' }).clase).toBe('deshecho');
    expect(clasificarCierre({ ...base, descartadoPorSolape: 'c2' }).clase).toBe('descartado');
    expect(esCierreVigente(base)).toBe(true);
    expect(esCierreVigente({ ...base, deshechoEn: '2026-02-01' })).toBe(false);
  });
  it('arqueo: cuadrado/sobrante/faltante/anulado/sin-datos', () => {
    const base = { id: 'a1', fecha: '2026-01-01', cajaSistema: 100, cajaFisica: 100, faltanteSobrante: 0 };
    expect(clasificarArqueo(base).clase).toBe('cuadrado');
    expect(clasificarArqueo({ ...base, cajaFisica: 100.01, faltanteSobrante: 0.01 }).clase).toBe('cuadrado');
    expect(clasificarArqueo({ ...base, cajaFisica: 120, faltanteSobrante: 20 }).clase).toBe('sobrante');
    expect(clasificarArqueo({ ...base, cajaFisica: 80, faltanteSobrante: -20 }).clase).toBe('faltante');
    expect(clasificarArqueo({ ...base, anulado: true }).clase).toBe('anulado');
    // Fila vieja sin diferencia guardada: se deriva contado − esperado.
    const vieja = { id: 'a2', fecha: '2026-01-01', cajaSistema: 100, cajaFisica: 90 };
    expect(clasificarArqueo(vieja).clase).toBe('faltante');
    expect(clasificarArqueo({ id: 'a3', fecha: '2026-01-01' }).clase).toBe('sin-datos');
  });
});
