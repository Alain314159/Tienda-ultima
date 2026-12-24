/**
 * Leyes de conservación (fast-check, tanda 3 de robustez 2026-12-23).
 *
 * Complementa tests/property.test.js (dinero/FIFO/libro en foto fija):
 * aquí las leyes miran el ORDEN de las operaciones y el cruce entre
 * subsistemas que deben contar el mismo dinero — caja de pantalla
 * (`saldoCajaDe`), caja del libro (`generarAsientos` + balanza), stock
 * por lotes, fiados y patrimonio — tras CADA paso de una secuencia.
 *
 * Semilla: fija por defecto (20261223) para que un PR no se ponga rojo
 * por azar nuevo; el contraejemplo impreso por fast-check (seed + path)
 * reproduce tal cual. La corrida semanal de exploración rota la semilla
 * por entorno sin tocar código:
 *
 *   PR:      npx vitest run tests/leyes-conservacion.test.js \
 *              tests/leyes-migraciones.test.js tests/property.test.js
 *   Semanal: FC_SEED=$(date +%Y%m%d) npx vitest run \
 *              tests/leyes-conservacion.test.js tests/property.test.js
 *
 * (La integración en package.json/workflows es de la zona config; aquí
 * solo quedan los comandos documentados.)
 *
 * Dominio: datos con el contrato real de producción (montos > 0 a 2
 * decimales, espejos movCaja enlazados por movId con el mismo monto,
 * venta fiada con su fiado, lote por compra). El modelo del test SOLO
 * suma (caja y stock por operación ejecutada); no reimplementa FIFO ni
 * ganancia, para no compartir errores con producción.
 *
 * Espejo roto o ausente (hallazgo #7, arreglado en la integración):
 * con el espejo ausente, sin enlazar o con otro monto — datos viejos o
 * merge LWW por filas — `saldoCajaDe` y la caja del libro diferían. La
 * reparación de arranque (`repararEspejosCaja`) converge los espejos
 * desde la fuente; la ley permanente de abajo afirma que tras reparar
 * las dos cajas coinciden y que reparar otra vez no cambia nada.
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';

import { n, m, q } from '../src/utils/numero';
import { saldoCajaDe, compraCabeEnCaja } from '../src/services/saldoCaja';
import { generarAsientos, balanzaDeComprobacion, balanceGeneral, sumaDebe, CUENTAS } from '../src/services/libroDiario';
import { patrimonioDesdeDatos } from '../src/services/patrimonioHoy';
import { calcFIFO, gananciaItem, gananciasCarrito, compararLotesFIFO, rejugarStock } from '../src/services/fifo';
import { stockLote } from '../src/stores/useLotesStore';
import { saldoPendienteDe, nuevoFiado, deudaTotalCliente, maximoCorreccionAbono } from '../src/stores/useFiadosStore';
import { calcularMontosReparto } from '../src/stores/useSociosStore';
import { dividirSalidaDueno, sacosDueno } from '../src/stores/useCapitalStore';
import { puedesSacarAhora, noEstaEnEfectivo } from '../src/services/puedesSacar';
import { estadoFiadoDe, precioConDescuento } from '../src/types';
import { planReparacionEspejos, repararEspejosEnDatos } from '../src/services/repararEspejosCaja';
import { DENOMINACIONES, totalBilletes, limpiarConteo, conteoVacio, sugerenciasRecibido } from '../src/utils/billetes';

const SEMILLA = Number(process.env.FC_SEED) || 20261223;
const OPCIONES = (numRuns) => ({ seed: SEMILLA, numRuns });

/** Dinero de tienda: centavos enteros (2 decimales), como se teclea. */
const centavos = (min, max) => fc.integer({ min, max }).map((c) => c / 100);
const dineroPos = centavos(1, 100000);
const fechaBase = Date.UTC(2026, 0, 1);

const saldoCuenta = (filas, cuenta) => filas.find((f) => f.cuenta === cuenta)?.saldo ?? 0;

/**
 * Las leyes que deben valer en cualquier foto con contrato de
 * producción, venga de una secuencia o de un generador: la caja no
 * crea dinero (pantalla = libro = modelo), el libro cuadra exacto
 * (debe = haber, sin la tolerancia <0.01 de `cuadra`), por cobrar es
 * la deuda de los fiados y el patrimonio se descompone sin residuo.
 */
function afirmarLeyesContables(datos, cajaEsperada) {
  expect(saldoCajaDe(datos)).toBe(cajaEsperada);

  const asientos = generarAsientos(datos);
  for (const a of asientos) {
    expect(Number.isFinite(a.monto)).toBe(true);
    expect(a.monto).toBeGreaterThan(0);
    expect(m(a.monto)).toBe(a.monto);
    expect(a.cuentaDebe).not.toBe(a.cuentaHaber);
  }
  const filas = balanzaDeComprobacion(asientos);
  const totalDebe = m(filas.reduce((s, f) => s + f.debe, 0));
  const totalHaber = m(filas.reduce((s, f) => s + f.haber, 0));
  expect(totalDebe).toBe(totalHaber);
  expect(sumaDebe(asientos)).toBe(totalDebe);
  expect(saldoCuenta(filas, CUENTAS.CAJA)).toBe(cajaEsperada);

  const bg = balanceGeneral(asientos);
  expect(bg.caja).toBe(cajaEsperada);
  expect(bg.totalActivo).toBe(m(bg.totalPasivo + bg.totalPatrimonio));
  expect(bg.cuadra).toBe(true);

  const deudaFiados = m((datos.fiados || []).reduce((s, f) => s + saldoPendienteDe(f), 0));
  expect(bg.porCobrar).toBe(deudaFiados);

  const patrimonio = patrimonioDesdeDatos(datos);
  // Frente 44: los sobrantes van aparte en el patrimonio (mercancía
  // que apareció, no ganancia hasta venderla).
  expect(m(patrimonio.pusiste + patrimonio.ganado + patrimonio.sobrantes - patrimonio.sacaste)).toBe(
    bg.totalPatrimonio
  );
  return { asientos, filas, bg };
}

function afirmarFiados(datos) {
  for (const f of datos.fiados || []) {
    // El fiado cuadra: total = abonado + saldo, y el saldo guardado es
    // el derivado (saldoPendienteDe), nunca negativo.
    expect(m(n(f.abonado) + saldoPendienteDe(f))).toBe(m(n(f.total)));
    expect(f.saldoPendiente).toBe(saldoPendienteDe(f));
    expect(saldoPendienteDe(f)).toBeGreaterThanOrEqual(0);
    expect(f.estado).toBe(saldoPendienteDe(f) === 0 ? 'pagado' : 'pendiente');
    // Lo abonado es la suma de abonos vivos, y cada abono vivo tiene
    // su espejo de ingreso en caja por el mismo monto.
    const vivos = (f.abonos || []).filter((a) => !a.anulado && n(a.monto) > 0);
    expect(m(vivos.reduce((s, a) => s + n(a.monto), 0))).toBe(m(n(f.abonado)));
    for (const a of vivos) {
      const espejo = datos.movCaja.find((mv) => mv.id === a.movId);
      expect(espejo, `abono ${a.id} sin espejo en caja`).toBeDefined();
      expect(espejo.tipo).toBe('ingreso');
      expect(m(n(espejo.monto))).toBe(m(n(a.monto)));
    }
  }
}

// =====================================================================
// 1. Secuencias: comprar, vender, fiar, abonar, gastar, anular…
// =====================================================================

const PRODUCTOS = ['p1', 'p2'];

const operacionArb = fc.record({
  tipo: fc.constantFrom(
    'compra',
    'compra',
    'compra',
    'venta',
    'venta',
    'venta',
    'ventaFiado',
    'ventaFiado',
    'abono',
    'abono',
    'aporte',
    'gasto',
    'retiro',
    'ajusteCaja',
    'merma',
    'sobrante',
    'anularVenta',
    'anularCompra'
  ),
  producto: fc.constantFrom(0, 1),
  cant: fc.integer({ min: 1, max: 20 }),
  montoCent: fc.integer({ min: 1, max: 50000 }),
  precioCent: fc.integer({ min: 100, max: 20000 }),
  costoCent: fc.integer({ min: 1, max: 10000 }),
  indice: fc.nat(1000),
  variante: fc.nat(1000),
});

describe('leyes: secuencias de operaciones conservan caja, stock y deuda', () => {
  it('tras cada paso: caja pantalla = caja libro = modelo, stock por lotes = modelo, fiado cuadra', () => {
    fc.assert(
      fc.property(
        centavos(50000, 300000),
        centavos(0, 50000),
        fc.array(operacionArb, { minLength: 1, maxLength: 30 }),
        (capitalInicial, aporteSocio, operaciones) => {
          let contador = 0;
          const id = (pref) => `${pref}${++contador}`;
          const fecha = () => new Date(fechaBase + ++contador * 3600000).toISOString();

          const datos = {
            capitalInicial,
            capital: [],
            // Un socio activo (su aporte está en caja) y uno inactivo
            // (el suyo no cuenta ni en caja ni en el libro).
            socios: [
              { id: 's-activo', nombre: 'Activo', porcentaje: 50, aporte: aporteSocio, fecha: fecha(), activo: true },
              { id: 's-inactivo', nombre: 'Inactivo', porcentaje: 50, aporte: 777, fecha: fecha(), activo: false },
            ],
            ventas: [],
            compras: [],
            gastos: [],
            retiros: [],
            movCaja: [],
            ajustes: [],
            lotes: [],
            fiados: [],
          };
          const modelo = {
            caja: m(capitalInicial + aporteSocio),
            stock: { p1: 0, p2: 0 },
          };

          const afirmarTodo = () => {
            afirmarLeyesContables(datos, modelo.caja);
            afirmarFiados(datos);
            for (const p of PRODUCTOS) {
              const enLotes = q(datos.lotes.filter((l) => l.productoId === p).reduce((s, l) => s + stockLote(l), 0));
              expect(enLotes, `stock de ${p}`).toBe(modelo.stock[p]);
            }
            for (const l of datos.lotes) {
              expect(n(l.cantidadVendida)).toBeGreaterThanOrEqual(0);
              expect(n(l.cantidadVendida)).toBeLessThanOrEqual(n(l.cantidadInicial));
            }
            for (const v of datos.ventas) {
              if (v.anulada) continue;
              const costo = m(v.items.reduce((s, item) => s + n(item.costo), 0));
              expect(v.ganancia, `ganancia de ${v.id}`).toBe(m(n(v.total) - costo));
            }
          };

          const consumirLotes = (usados) => {
            for (const u of usados) {
              const lote = datos.lotes.find((l) => l.id === u.loteId);
              lote.cantidadVendida = q(n(lote.cantidadVendida) + n(u.cantidad));
            }
          };

          const comprar = (productoId, cant, costoUnit) => {
            const total = m(cant * costoUnit);
            if (!compraCabeEnCaja(total, modelo.caja)) return false;
            const compraId = id('c');
            datos.compras.push({
              id: compraId,
              fecha: fecha(),
              productoId,
              productoNombre: productoId,
              total,
              cantidad: cant,
              costo: costoUnit,
              anulada: false,
            });
            datos.lotes.push({
              id: id('l'),
              productoId,
              cantidadInicial: cant,
              cantidadVendida: 0,
              costo: costoUnit,
              fecha: fecha(),
              compraId,
            });
            modelo.caja = m(modelo.caja - total);
            modelo.stock[productoId] += cant;
            return true;
          };

          // Stock inicial para que vender no dependa de que la primera
          // operación generada sea una compra.
          comprar('p1', 20, 5);
          comprar('p2', 20, 8);
          afirmarTodo();

          for (const op of operaciones) {
            const productoId = PRODUCTOS[op.producto];
            switch (op.tipo) {
              case 'compra': {
                comprar(productoId, op.cant, op.costoCent / 100);
                break;
              }
              case 'venta':
              case 'ventaFiado': {
                const stock = modelo.stock[productoId];
                if (stock <= 0) break;
                const cant = Math.min(op.cant, stock);
                const precio = op.precioCent / 100;
                // Descuento hasta la mitad: el total nunca es 0.
                const descuento = op.variante % 4 === 0 ? m(precio / 2) : 0;
                const cobrado = precioConDescuento(precio, descuento);
                const total = m(cobrado * cant);
                if (total <= 0) break;
                const lotesAntes = datos.lotes.map((l) => ({ ...l }));
                const fifo = calcFIFO(productoId, cant, datos.lotes);
                expect(fifo.error).toBeNull();
                // La ganancia de la línea que muestra el carrito es la
                // que queda guardada en la venta: total − costo FIFO.
                const ganancia = m(total - fifo.costoTotal);
                expect(gananciasCarrito([{ productoId, cant, precio, descuento }], lotesAntes)[0]).toBe(ganancia);
                consumirLotes(fifo.lotesUsados);
                const venta = {
                  id: id('v'),
                  fecha: fecha(),
                  total,
                  ganancia,
                  anulada: false,
                  metodoPago: op.tipo === 'venta' ? 'efectivo' : 'fiado',
                  items: [
                    {
                      productoId,
                      cantidad: cant,
                      precio: cobrado,
                      precioOriginal: precio,
                      descuento: m(precio - cobrado),
                      costo: fifo.costoTotal,
                      lotesUsados: fifo.lotesUsados,
                    },
                  ],
                };
                datos.ventas.push(venta);
                modelo.stock[productoId] -= cant;
                if (op.tipo === 'venta') {
                  modelo.caja = m(modelo.caja + total);
                } else {
                  // Fiado parcial a veces: pagó un tercio al comprar,
                  // con su espejo de caja enlazado (contrato real).
                  let pagoInicial = null;
                  if (op.variante % 3 === 0) {
                    const inicial = m(total / 3);
                    const movId = id('mc');
                    datos.movCaja.push({
                      id: movId,
                      fecha: venta.fecha,
                      tipo: 'ingreso',
                      monto: inicial,
                      concepto: 'Abono de fiado: Cliente',
                      metodoPago: 'efectivo',
                    });
                    pagoInicial = { monto: inicial, movId };
                    modelo.caja = m(modelo.caja + inicial);
                  }
                  datos.fiados.push(nuevoFiado(venta, 'Cliente', null, null, pagoInicial));
                }
                break;
              }
              case 'abono': {
                const pendientes = datos.fiados.filter((f) => f.estado === 'pendiente' && saldoPendienteDe(f) > 0);
                if (!pendientes.length) break;
                const f = pendientes[op.indice % pendientes.length];
                const saldo = saldoPendienteDe(f);
                let monto = Math.min(op.montoCent / 100, saldo);
                // Resto de exactamente un centavo: producción lo salda
                // por tolerancia (ver ley de fiado abajo); aquí se
                // abona entero para no mezclar esa tolerancia con la
                // conservación exacta.
                if (m(saldo - monto) === 0.01) monto = saldo;
                if (monto <= 0) break;
                const movId = id('mc');
                const fechaAbono = fecha();
                datos.movCaja.push({
                  id: movId,
                  fecha: fechaAbono,
                  tipo: 'ingreso',
                  monto,
                  concepto: 'Abono de fiado: ' + f.cliente,
                  metodoPago: 'efectivo',
                });
                f.abonos.push({ id: id('ab'), fecha: fechaAbono, monto, movId });
                f.abonado = m(n(f.abonado) + monto);
                f.saldoPendiente = m(n(f.total) - n(f.abonado));
                f.estado = f.saldoPendiente === 0 ? 'pagado' : 'pendiente';
                modelo.caja = m(modelo.caja + monto);
                break;
              }
              case 'aporte': {
                const monto = op.montoCent / 100;
                datos.capital.push({ id: id('ap'), fecha: fecha(), monto, nota: '' });
                modelo.caja = m(modelo.caja + monto);
                break;
              }
              case 'gasto': {
                const monto = op.montoCent / 100;
                const gasto = {
                  id: id('g'),
                  fecha: fecha(),
                  monto,
                  concepto: 'luz',
                  categoria: 'servicios',
                  metodoPago: 'efectivo',
                  saleDeCaja: true,
                };
                if (op.variante % 5 < 3) {
                  const movId = id('mc');
                  datos.movCaja.push({
                    id: movId,
                    fecha: gasto.fecha,
                    tipo: 'egreso',
                    monto,
                    concepto: 'Gasto: luz',
                    metodoPago: 'efectivo',
                  });
                  gasto.movId = movId;
                  modelo.caja = m(modelo.caja - monto);
                } else {
                  gasto.saleDeCaja = false;
                  gasto.metodoPago = ['transferencia', 'tarjeta', 'efectivo'][op.variante % 3];
                }
                datos.gastos.push(gasto);
                break;
              }
              case 'retiro': {
                const monto = op.montoCent / 100;
                datos.retiros.push({
                  id: id('r'),
                  fecha: fecha(),
                  monto,
                  concepto: 'retiro',
                  tipoRetiro: op.variante % 2 === 0 ? 'capital' : 'ganancia',
                });
                modelo.caja = m(modelo.caja - monto);
                break;
              }
              case 'ajusteCaja': {
                const monto = op.montoCent / 100;
                const ingreso = op.variante % 2 === 0;
                datos.movCaja.push({
                  id: id('mc'),
                  fecha: fecha(),
                  tipo: ingreso ? 'ingreso' : 'egreso',
                  monto,
                  concepto: 'Ajuste de arqueo',
                });
                modelo.caja = m(modelo.caja + (ingreso ? monto : -monto));
                break;
              }
              case 'merma': {
                const stock = modelo.stock[productoId];
                if (stock <= 0) break;
                const cant = Math.min(op.cant, stock);
                const fifo = calcFIFO(productoId, cant, datos.lotes);
                expect(fifo.error).toBeNull();
                consumirLotes(fifo.lotesUsados);
                datos.ajustes.push({
                  id: id('aj'),
                  fecha: fecha(),
                  productoId,
                  productoNombre: productoId,
                  cantidad: -cant,
                  costoPerdida: fifo.costoTotal,
                  motivo: 'rotura',
                  lotesUsados: fifo.lotesUsados,
                });
                modelo.stock[productoId] -= cant;
                break;
              }
              case 'sobrante': {
                const ajusteId = id('aj');
                datos.ajustes.push({
                  id: ajusteId,
                  fecha: fecha(),
                  productoId,
                  productoNombre: productoId,
                  cantidad: op.cant,
                  costoPerdida: 0,
                  motivo: 'conteo',
                });
                datos.lotes.push({
                  id: id('l'),
                  productoId,
                  cantidadInicial: op.cant,
                  cantidadVendida: 0,
                  costo: op.costoCent / 100,
                  fecha: fecha(),
                  compraId: 'aj-' + ajusteId,
                });
                modelo.stock[productoId] += op.cant;
                break;
              }
              case 'anularVenta': {
                const vivas = datos.ventas.filter((v) => !v.anulada);
                if (!vivas.length) break;
                const v = vivas[op.indice % vivas.length];
                const fiado = datos.fiados.find((f) => f.ventaId === v.id);
                // Producción: fiada con abonos no se anula; sin abonos,
                // el fiado muere con la venta.
                if (fiado && n(fiado.abonado) > 0) break;
                if (fiado) datos.fiados = datos.fiados.filter((f) => f.id !== fiado.id);
                v.anulada = true;
                for (const item of v.items) {
                  for (const u of item.lotesUsados || []) {
                    const lote = datos.lotes.find((l) => l.id === u.loteId);
                    if (lote) lote.cantidadVendida = q(n(lote.cantidadVendida) - n(u.cantidad));
                  }
                  modelo.stock[item.productoId] += n(item.cantidad);
                }
                if (v.metodoPago === 'efectivo') modelo.caja = m(modelo.caja - n(v.total));
                break;
              }
              case 'anularCompra': {
                const anulables = datos.compras.filter((c) => {
                  if (c.anulada) return false;
                  const lote = datos.lotes.find((l) => l.compraId === c.id);
                  return lote && n(lote.cantidadVendida) === 0;
                });
                if (!anulables.length) break;
                const c = anulables[op.indice % anulables.length];
                const lote = datos.lotes.find((l) => l.compraId === c.id);
                c.anulada = true;
                datos.lotes = datos.lotes.filter((l) => l.id !== lote.id);
                modelo.stock[c.productoId] -= n(lote.cantidadInicial);
                modelo.caja = m(modelo.caja + n(c.total));
                break;
              }
              default:
                break;
            }
            afirmarTodo();
          }
          return true;
        }
      ),
      OPCIONES(120)
    );
  });
});

// =====================================================================
// 2. Foto rica: métodos de pago, traspaso, correcciones, socios
// =====================================================================

const fotoRicaArb = fc
  .record({
    capitalInicial: centavos(0, 200000),
    aporteSocioActivo: centavos(0, 50000),
    aportes: fc.array(dineroPos, { maxLength: 4 }),
    traspasoCapital: centavos(0, 50000),
    traspasoRetiro: centavos(0, 50000),
    ventas: fc.array(
      fc.record({
        metodo: fc.constantFrom('efectivo', 'transferencia', 'tarjeta', 'fiado', undefined),
        total: dineroPos,
        costo: centavos(0, 50000),
        anulada: fc.boolean(),
        abono1: centavos(0, 50000),
        abono2: centavos(0, 50000),
      }),
      { maxLength: 8 }
    ),
    compras: fc.array(fc.record({ total: dineroPos, anulada: fc.boolean() }), { maxLength: 5 }),
    gastos: fc.array(
      fc.record({
        monto: dineroPos,
        saleDeCaja: fc.boolean(),
        metodo: fc.constantFrom('efectivo', 'transferencia', 'tarjeta'),
      }),
      { maxLength: 5 }
    ),
    retiros: fc.array(fc.record({ monto: dineroPos, tipo: fc.constantFrom('capital', 'ganancia') }), { maxLength: 4 }),
    ajustesCaja: fc.array(fc.record({ monto: dineroPos, ingreso: fc.boolean() }), { maxLength: 4 }),
    mermas: fc.array(dineroPos, { maxLength: 3 }),
    sobrantes: fc.array(fc.record({ cant: fc.integer({ min: 1, max: 20 }), costo: centavos(1, 10000) }), {
      maxLength: 3,
    }),
    // Correcciones con rastro: el monto vigente es el «después»; el
    // libro asienta original + reversión + nuevo y el neto debe ser el
    // vigente, igual que suma la caja.
    aporteCorregido: fc.record({ antes: centavos(0, 50000), despues: centavos(0, 50000) }),
    retiroCorregido: fc.record({ antes: centavos(0, 50000), despues: centavos(0, 50000) }),
  })
  .map((g) => {
    let contador = 0;
    const id = (pref) => `${pref}${++contador}`;
    const fecha = () => new Date(fechaBase + ++contador * 3600000).toISOString();
    const datos = {
      capitalInicial: g.capitalInicial,
      capital: [
        // Fila portadora del capital inicial (P14): no es un aporte.
        { id: 'capital-inicial', fecha: fecha(), monto: g.capitalInicial, tipo: 'inicial' },
        ...g.aportes.map((monto) => ({ id: id('ap'), fecha: fecha(), monto, nota: '' })),
      ],
      socios: [
        { id: 's-activo', nombre: 'Activo', porcentaje: 60, aporte: g.aporteSocioActivo, fecha: fecha(), activo: true },
        { id: 's-inactivo', nombre: 'Inactivo', porcentaje: 40, aporte: 999, fecha: fecha(), activo: false },
      ],
      ventas: [],
      compras: [],
      gastos: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
      fiados: [],
    };
    let caja = m(g.capitalInicial + g.aporteSocioActivo);
    for (const monto of g.aportes) caja = m(caja + monto);

    // Par de «dejar ganancia» (puede quedar a medias: montos distintos).
    if (g.traspasoCapital > 0) {
      datos.capital.push({ id: id('cap'), fecha: fecha(), monto: g.traspasoCapital, traspasoId: 't1' });
      caja = m(caja + g.traspasoCapital);
    }
    if (g.traspasoRetiro > 0) {
      datos.retiros.push({
        id: id('r'),
        fecha: fecha(),
        monto: g.traspasoRetiro,
        concepto: 'Ganancias capitalizadas',
        tipoRetiro: 'ganancia',
        traspasoId: 't1',
      });
      caja = m(caja - g.traspasoRetiro);
    }
    // Aporte y retiro corregidos (vigente = después).
    datos.capital.push({
      id: id('ap'),
      fecha: fecha(),
      monto: g.aporteCorregido.despues,
      nota: '',
      correcciones: [
        {
          id: id('corr'),
          fecha: fecha(),
          antesMonto: g.aporteCorregido.antes,
          despuesMonto: g.aporteCorregido.despues,
          motivo: 'Error al teclear',
        },
      ],
    });
    caja = m(caja + g.aporteCorregido.despues);
    datos.retiros.push({
      id: id('r'),
      fecha: fecha(),
      monto: g.retiroCorregido.despues,
      concepto: 'retiro',
      tipoRetiro: 'ganancia',
      correcciones: [
        {
          id: id('corr'),
          fecha: fecha(),
          antesMonto: g.retiroCorregido.antes,
          despuesMonto: g.retiroCorregido.despues,
          motivo: 'Error al teclear',
        },
      ],
    });
    caja = m(caja - g.retiroCorregido.despues);

    for (const gv of g.ventas) {
      const venta = {
        id: id('v'),
        fecha: fecha(),
        total: gv.total,
        ganancia: m(gv.total - gv.costo),
        anulada: gv.anulada,
        items: [{ productoId: 'p1', cantidad: 1, precio: gv.total, costo: gv.costo }],
      };
      if (gv.metodo !== undefined) venta.metodoPago = gv.metodo;
      datos.ventas.push(venta);
      if (gv.anulada) continue;
      const metodo = gv.metodo || 'efectivo';
      if (metodo === 'efectivo') caja = m(caja + gv.total);
      if (metodo === 'fiado') {
        const abonos = [];
        let abonado = 0;
        for (const bruto of [gv.abono1, gv.abono2]) {
          const monto = m(Math.min(bruto, gv.total - abonado));
          if (monto <= 0) continue;
          const movId = id('mc');
          const fechaAbono = fecha();
          datos.movCaja.push({
            id: movId,
            fecha: fechaAbono,
            tipo: 'ingreso',
            monto,
            concepto: 'Abono de fiado: Cliente',
            metodoPago: 'efectivo',
          });
          abonos.push({ id: id('ab'), fecha: fechaAbono, monto, movId });
          abonado = m(abonado + monto);
          caja = m(caja + monto);
        }
        datos.fiados.push({
          id: id('f'),
          ventaId: venta.id,
          cliente: 'Cliente',
          total: gv.total,
          abonado,
          saldoPendiente: m(gv.total - abonado),
          fechaVenta: venta.fecha,
          estado: abonado >= gv.total ? 'pagado' : 'pendiente',
          abonos,
        });
      }
    }
    for (const gc of g.compras) {
      datos.compras.push({
        id: id('c'),
        fecha: fecha(),
        productoId: 'p1',
        productoNombre: 'p1',
        total: gc.total,
        anulada: gc.anulada,
      });
      if (!gc.anulada) caja = m(caja - gc.total);
    }
    for (const gg of g.gastos) {
      const gasto = {
        id: id('g'),
        fecha: fecha(),
        monto: gg.monto,
        concepto: 'luz',
        categoria: 'servicios',
        metodoPago: gg.metodo,
        saleDeCaja: gg.saleDeCaja,
      };
      if (gg.saleDeCaja) {
        const movId = id('mc');
        datos.movCaja.push({
          id: movId,
          fecha: gasto.fecha,
          tipo: 'egreso',
          monto: gg.monto,
          concepto: 'Gasto: luz',
          metodoPago: 'efectivo',
        });
        gasto.movId = movId;
        caja = m(caja - gg.monto);
      }
      datos.gastos.push(gasto);
    }
    for (const gr of g.retiros) {
      datos.retiros.push({
        id: id('r'),
        fecha: fecha(),
        monto: gr.monto,
        concepto: 'retiro',
        tipoRetiro: gr.tipo,
      });
      caja = m(caja - gr.monto);
    }
    for (const ga of g.ajustesCaja) {
      datos.movCaja.push({
        id: id('mc'),
        fecha: fecha(),
        tipo: ga.ingreso ? 'ingreso' : 'egreso',
        monto: ga.monto,
        concepto: 'Ajuste de arqueo',
      });
      caja = m(caja + (ga.ingreso ? ga.monto : -ga.monto));
    }
    for (const costoPerdida of g.mermas) {
      datos.ajustes.push({
        id: id('aj'),
        fecha: fecha(),
        productoId: 'p1',
        productoNombre: 'p1',
        cantidad: -1,
        costoPerdida,
        motivo: 'rotura',
      });
    }
    for (const gs of g.sobrantes) {
      const ajusteId = id('aj');
      datos.ajustes.push({
        id: ajusteId,
        fecha: fecha(),
        productoId: 'p1',
        productoNombre: 'p1',
        cantidad: gs.cant,
        costoPerdida: 0,
        motivo: 'conteo',
      });
      datos.lotes.push({
        id: id('l'),
        productoId: 'p1',
        cantidadInicial: gs.cant,
        cantidadVendida: 0,
        costo: gs.costo,
        fecha: fecha(),
        compraId: 'aj-' + ajusteId,
      });
    }
    return { datos, cajaEsperada: caja };
  });

describe('leyes: foto rica (métodos de pago, traspaso, correcciones)', () => {
  it('caja pantalla = caja libro = caja del modelo; debe = haber exacto; por cobrar = deuda', () => {
    fc.assert(
      fc.property(fotoRicaArb, ({ datos, cajaEsperada }) => {
        afirmarLeyesContables(datos, cajaEsperada);
        afirmarFiados(datos);
        return true;
      }),
      OPCIONES(200)
    );
  });

  it('permutar los registros fuente no cambia ni la caja ni el conjunto de asientos', () => {
    fc.assert(
      fc.property(fotoRicaArb, fc.array(fc.nat(100000), { minLength: 64, maxLength: 64 }), ({ datos }, claves) => {
        const permutar = (xs, desplazamiento) =>
          xs
            .map((x, i) => ({ x, clave: claves[(desplazamiento + i) % claves.length], i }))
            .sort((a, b) => a.clave - b.clave || a.i - b.i)
            .map((e) => e.x);
        const permutados = {
          ...datos,
          ventas: permutar(datos.ventas, 0),
          compras: permutar(datos.compras, 7),
          gastos: permutar(datos.gastos, 13),
          capital: permutar(datos.capital, 19),
          retiros: permutar(datos.retiros, 23),
          movCaja: permutar(datos.movCaja, 29),
          ajustes: permutar(datos.ajustes, 31),
          lotes: permutar(datos.lotes, 37),
          fiados: permutar(datos.fiados, 41),
          socios: permutar(datos.socios, 43),
        };
        expect(saldoCajaDe(permutados)).toBe(saldoCajaDe(datos));
        const ids = (d) =>
          generarAsientos(d)
            .map((a) => `${a.id}|${a.cuentaDebe}|${a.cuentaHaber}|${a.monto}`)
            .sort();
        expect(ids(permutados)).toEqual(ids(datos));
        return true;
      }),
      OPCIONES(100)
    );
  });
});

// =====================================================================
// 3. Fiado: cuadre, deuda por cliente, tope de corrección
// =====================================================================

describe('leyes: fiado cuadra (total = abonado + saldo)', () => {
  it('nuevoFiado: total = abonado + saldo siempre; la tolerancia de saldado es ≤ 0.01 y queda acotada', () => {
    fc.assert(
      fc.property(dineroPos, centavos(0, 200000), (total, pagoBruto) => {
        const venta = {
          id: 'v1',
          fecha: '2026-01-01T00:00:00.000Z',
          total,
          metodoPago: 'fiado',
          items: [],
        };
        const f = nuevoFiado(venta, 'Cliente', null, null, { monto: pagoBruto, movId: 'mc1' });
        expect(m(n(f.abonado) + saldoPendienteDe(f))).toBe(m(total));
        expect(f.saldoPendiente).toBe(saldoPendienteDe(f));
        expect(saldoPendienteDe(f)).toBeGreaterThanOrEqual(0);
        // Tolerancia conocida de producción: resto ≤ 0.01 salda el
        // fiado y `abonado` sube al total aunque la suma de abonos
        // (y el espejo de caja) quede hasta un centavo por debajo.
        // La ley lo acota; el por-cobrar del libro conserva ese
        // centavo (ver informe de la zona leyes).
        const sumaAbonos = m(f.abonos.reduce((s, a) => s + n(a.monto), 0));
        const diferencia = m(n(f.abonado) - sumaAbonos);
        expect(diferencia).toBeGreaterThanOrEqual(0);
        expect(diferencia).toBeLessThanOrEqual(0.01);
        if (f.estado === 'pagado') expect(saldoPendienteDe(f)).toBe(0);
        return true;
      }),
      OPCIONES(200)
    );
  });

  it('deudaTotalCliente suma solo pendientes del mismo cliente (id manda sobre nombre)', () => {
    const fiadoArb = fc.record({
      clienteId: fc.constantFrom('c1', 'c2', null),
      cliente: fc.constantFrom('María', 'maria ', 'Juan'),
      estado: fc.constantFrom('pendiente', 'pagado'),
      total: dineroPos,
      abonadoCent: fc.integer({ min: 0, max: 100000 }),
    });
    fc.assert(
      fc.property(fc.array(fiadoArb, { maxLength: 10 }), fc.constantFrom('c1', 'c2', null), (crudos, refId) => {
        const fiados = crudos.map((c, i) => {
          const abonado = m(Math.min(c.abonadoCent / 100, c.total));
          return {
            id: 'f' + i,
            ventaId: 'v' + i,
            cliente: c.cliente,
            clienteId: c.clienteId,
            total: c.total,
            abonado,
            saldoPendiente: m(c.total - abonado),
            fechaVenta: '2026-01-01T00:00:00.000Z',
            estado: c.estado,
            abonos: [],
          };
        });
        const referencia = { clienteId: refId, cliente: 'María' };
        const deuda = deudaTotalCliente(fiados, referencia);
        expect(deuda).toBeGreaterThanOrEqual(0);
        // SSOT z17: pendiente es el estado derivado de la fuente, no la copia.
        expect(deuda).toBeLessThanOrEqual(
          m(
            fiados
              .filter((f) => estadoFiadoDe(f) === 'pendiente')
              .reduce((s, f) => s + Math.max(0, saldoPendienteDe(f)), 0)
          )
        );
        // Excluir un fiado nunca sube la deuda; excluir uno ajeno no la mueve.
        for (const f of fiados) {
          expect(deudaTotalCliente(fiados, referencia, f.id)).toBeLessThanOrEqual(deuda);
        }
        return true;
      }),
      OPCIONES(200)
    );
  });

  it('maximoCorreccionAbono: nunca por debajo del actual y nunca deja pagar de más', () => {
    fc.assert(
      fc.property(
        dineroPos,
        fc.array(centavos(0, 50000), { minLength: 1, maxLength: 5 }),
        fc.nat(1000),
        (total, montos, indiceBruto) => {
          const abonos = montos.map((monto, i) => ({
            id: 'ab' + i,
            fecha: '2026-01-01T00:00:00.000Z',
            monto,
            movId: 'mc' + i,
          }));
          const f = {
            id: 'f1',
            ventaId: 'v1',
            cliente: 'Cliente',
            total,
            abonado: m(montos.reduce((s, x) => s + x, 0)),
            saldoPendiente: 0,
            fechaVenta: '2026-01-01T00:00:00.000Z',
            estado: 'pendiente',
            abonos,
          };
          const abono = abonos[indiceBruto % abonos.length];
          const maximo = maximoCorreccionAbono(f, abono.id);
          const otros = m(montos.reduce((s, x) => s + x, 0) - abono.monto);
          expect(maximo).toBeGreaterThanOrEqual(m(abono.monto));
          expect(maximo).toBeGreaterThanOrEqual(0);
          // O el tope es el actual (dato viejo ya pasado) o con el tope
          // el cliente paga como mucho el total.
          expect(maximo === m(abono.monto) || m(otros + maximo) <= m(total)).toBe(true);
          return true;
        }
      ),
      OPCIONES(200)
    );
  });
});

// =====================================================================
// 4. Stock / FIFO / ganancia
// =====================================================================

const loteArb = fc.record({
  inicialCuartos: fc.integer({ min: 1, max: 200 }),
  vendidaCuartos: fc.integer({ min: 0, max: 200 }),
  costo: centavos(1, 10000),
  dia: fc.integer({ min: 0, max: 30 }),
});

describe('leyes: stock no aparece ni desaparece sin movimiento; FIFO coherente', () => {
  it('vender consume exactamente lo pedido, el stock baja eso y el costo cuadra con los lotes usados', () => {
    fc.assert(
      fc.property(
        fc.array(loteArb, { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 1, max: 400 }),
        (crudos, pedidoCuartos) => {
          const lotes = crudos.map((c, i) => {
            const cantidadInicial = c.inicialCuartos / 4;
            return {
              id: 'l' + i,
              productoId: 'p1',
              cantidadInicial,
              cantidadVendida: Math.min(c.vendidaCuartos / 4, cantidadInicial),
              costo: c.costo,
              fecha: new Date(fechaBase + c.dia * 86400000).toISOString(),
              compraId: 'c' + i,
            };
          });
          const stockAntes = q(lotes.reduce((s, l) => s + stockLote(l), 0));
          const pedido = pedidoCuartos / 4;
          const r = calcFIFO('p1', pedido, lotes);
          if (pedido > stockAntes) {
            expect(r.error).not.toBeNull();
            expect(r.lotesUsados).toEqual([]);
            expect(r.costoTotal).toBe(0);
            return true;
          }
          expect(r.error).toBeNull();
          const tomado = q(r.lotesUsados.reduce((s, u) => s + n(u.cantidad), 0));
          expect(tomado).toBe(q(pedido));
          // Costo: suma de cantidad × costo por lote, salvo el redondeo
          // a 4 decimales que calcFIFO aplica lote a lote.
          const costoSumado = r.lotesUsados.reduce((s, u) => s + n(u.cantidad) * n(u.costo), 0);
          expect(Math.abs(r.costoTotal - costoSumado)).toBeLessThanOrEqual(0.001);
          // Aplicar el consumo: el stock total baja exactamente el
          // pedido y ningún lote queda negativo ni sobrevendido.
          const despues = lotes.map((l) => ({ ...l }));
          for (const u of r.lotesUsados) {
            const lote = despues.find((l) => l.id === u.loteId);
            expect(n(u.cantidad)).toBeLessThanOrEqual(stockLote(lote) + 1e-9);
            lote.cantidadVendida = q(n(lote.cantidadVendida) + n(u.cantidad));
          }
          expect(q(despues.reduce((s, l) => s + stockLote(l), 0))).toBe(q(stockAntes - pedido));
          for (const l of despues) expect(stockLote(l)).toBeGreaterThanOrEqual(0);
          // Orden FIFO: fechas de consumo no decrecientes.
          const porId = new Map(lotes.map((l) => [l.id, l]));
          let fechaPrev = -Infinity;
          for (const u of r.lotesUsados) {
            const t = new Date(porId.get(u.loteId).fecha).getTime();
            expect(t).toBeGreaterThanOrEqual(fechaPrev);
            fechaPrev = t;
          }
          return true;
        }
      ),
      OPCIONES(200)
    );
  });

  it('ganancia del carrito por líneas = ingreso − costo FIFO total (salvo redondeo por línea)', () => {
    fc.assert(
      fc.property(
        fc.array(loteArb, { minLength: 1, maxLength: 5 }),
        fc.array(
          fc.record({
            cant: fc.integer({ min: 1, max: 10 }),
            precio: centavos(100, 20000),
            descuentoCent: fc.integer({ min: 0, max: 5000 }),
          }),
          { minLength: 1, maxLength: 4 }
        ),
        (crudos, itemsCrudos) => {
          const lotes = crudos.map((c, i) => ({
            id: 'l' + i,
            productoId: 'p1',
            cantidadInicial: 100,
            cantidadVendida: 0,
            costo: c.costo,
            fecha: new Date(fechaBase + c.dia * 86400000).toISOString(),
            compraId: 'c' + i,
          }));
          const items = itemsCrudos.map((crudo) => ({
            productoId: 'p1',
            cant: crudo.cant,
            precio: crudo.precio,
            descuento: crudo.descuentoCent / 100,
          }));
          const ganancias = gananciasCarrito(items, lotes);
          const cantTotal = items.reduce((s, item) => s + item.cant, 0);
          const ingreso = items.reduce((s, item) => s + precioConDescuento(item.precio, item.descuento) * item.cant, 0);
          const fifoTotal = calcFIFO('p1', cantTotal, lotes);
          expect(fifoTotal.error).toBeNull();
          const sumaLineas = m(ganancias.reduce((s, x) => s + x, 0));
          // Cada línea redondea su costo a 4 decimales: la suma puede
          // desviarse del cálculo en una sola línea como mucho un paso
          // de redondeo por línea, nunca dinero de verdad.
          expect(Math.abs(sumaLineas - m(ingreso - fifoTotal.costoTotal))).toBeLessThanOrEqual(
            items.length * 0.0001 + 1e-9
          );
          // Una sola línea: carrito y gananciaItem dicen lo mismo.
          expect(gananciasCarrito([items[0]], lotes)[0]).toBe(gananciaItem(items[0], lotes));
          return true;
        }
      ),
      OPCIONES(200)
    );
  });

  it('compararLotesFIFO es un orden total (antisimétrico y transitivo, también con empates)', () => {
    const loteOrdenArb = fc
      .record({
        dia: fc.integer({ min: 0, max: 2 }),
        compraId: fc.constantFrom('c1', 'c2', undefined),
        id: fc.constantFrom('l1', 'l2', 'l3'),
      })
      .map((c) => ({
        id: c.id,
        productoId: 'p1',
        cantidadInicial: 1,
        cantidadVendida: 0,
        costo: 1,
        fecha: new Date(fechaBase + c.dia * 86400000).toISOString(),
        ...(c.compraId ? { compraId: c.compraId } : {}),
      }));
    fc.assert(
      fc.property(loteOrdenArb, loteOrdenArb, loteOrdenArb, (a, b, c) => {
        const signo = (x) => Math.sign(x);
        expect(signo(compararLotesFIFO(a, b))).toBe(-signo(compararLotesFIFO(b, a)) || 0);
        if (compararLotesFIFO(a, b) <= 0 && compararLotesFIFO(b, c) <= 0) {
          expect(compararLotesFIFO(a, c)).toBeLessThanOrEqual(0);
        }
        return true;
      }),
      OPCIONES(200)
    );
  });

  it('rejugarStock: las ventas que caben consumen, las que no quedan en conflicto sin consumir', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        fc.array(fc.integer({ min: 1, max: 30 }), { minLength: 1, maxLength: 8 }),
        (stock, cantidades) => {
          const lote = {
            id: 'l1',
            productoId: 'p1',
            cantidadInicial: stock,
            cantidadVendida: Math.min(
              stock,
              cantidades.reduce((s, x) => s + x, 0)
            ),
            costo: 5,
            fecha: new Date(fechaBase).toISOString(),
            compraId: 'c1',
          };
          const ventas = cantidades.map((cant, i) => ({
            id: 'v' + i,
            fecha: new Date(fechaBase + (i + 1) * 3600000).toISOString(),
            total: cant * 10,
            ganancia: 0,
            anulada: false,
            metodoPago: 'efectivo',
            items: [
              {
                productoId: 'p1',
                cantidad: cant,
                precio: 10,
                costo: cant * 5,
                lotesUsados: [{ loteId: 'l1', cantidad: cant, costo: 5 }],
              },
            ],
          }));
          const conflictos = rejugarStock(ventas, [lote], []);
          // Oráculo voraz independiente: en orden de fecha, cabe si
          // queda stock; la que no cabe no consume y la siguiente
          // puede caber.
          let restante = stock;
          const esperado = new Set();
          ventas.forEach((v, i) => {
            if (cantidades[i] <= restante) restante -= cantidades[i];
            else esperado.add(v.id);
          });
          expect(new Set(conflictos.keys())).toEqual(esperado);
          const consumido = cantidades.reduce((s, cant, i) => s + (esperado.has('v' + i) ? 0 : cant), 0);
          expect(consumido).toBeLessThanOrEqual(stock);
          // El orden de entrada no manda: manda la fecha.
          const alReves = rejugarStock([...ventas].reverse(), [lote], []);
          expect(new Set(alReves.keys())).toEqual(esperado);
          return true;
        }
      ),
      OPCIONES(200)
    );
  });
});

// =====================================================================
// 5. Reparto y redondeo
// =====================================================================

describe('leyes: reparto y redondeo no crean ni pierden centavos', () => {
  it('calcularMontosReparto: la suma repartida es exactamente el monto', () => {
    // Porcentajes que suman 100 exacto (contrato de registrarReparto):
    // cortes ordenados de 0..10000 centésimas.
    const porcentajesArb = fc.array(fc.integer({ min: 1, max: 9999 }), { maxLength: 5 }).map((cortes) => {
      const unicos = [...new Set(cortes)].sort((a, b) => a - b);
      const puntos = [0, ...unicos, 10000];
      return puntos.slice(1).map((p, i) => (p - puntos[i]) / 100);
    });
    fc.assert(
      fc.property(dineroPos, porcentajesArb, (monto, porcentajes) => {
        const socios = porcentajes.map((porcentaje, i) => ({ id: 's' + i, porcentaje }));
        const montos = calcularMontosReparto(monto, socios);
        expect(montos).toHaveLength(socios.length);
        expect(m(montos.reduce((s, x) => s + x.monto, 0))).toBe(m(monto));
        montos.forEach((x, i) => {
          expect(x.monto).toBeGreaterThanOrEqual(0);
          // Cada socio recibe su porcentaje salvo el residuo de
          // redondeo (≤ medio paso por socio) que va al mayor.
          const ideal = (monto * porcentajes[i]) / 100;
          expect(Math.abs(x.monto - ideal)).toBeLessThanOrEqual(0.001);
        });
        return true;
      }),
      OPCIONES(200)
    );
  });

  it('dividirSalidaDueno + sacosDueno + puedesSacar: las partes suman el todo y nada supera lo disponible', () => {
    fc.assert(
      fc.property(
        centavos(0, 200000),
        centavos(-100000, 200000),
        centavos(-100000, 200000),
        (monto, ganancia, capital) => {
          const division = dividirSalidaDueno(monto, ganancia, capital);
          const disponible = m(Math.max(0, ganancia + capital));
          if (monto > disponible + 0.01) {
            expect(division).toBeNull();
          } else {
            expect(division).not.toBeNull();
            expect(division.disponible).toBe(disponible);
            expect(m(division.deGanancia + division.deCapital)).toBe(m(monto));
            expect(division.deGanancia).toBeGreaterThanOrEqual(0);
            expect(division.deGanancia).toBeLessThanOrEqual(m(Math.max(0, ganancia)) + 1e-9);
          }
          const sacos = sacosDueno(ganancia, capital);
          expect(sacos.ganancia).toBeGreaterThanOrEqual(0);
          expect(sacos.inversion).toBeGreaterThanOrEqual(0);
          expect(m(sacos.ganancia + sacos.inversion)).toBe(disponible);

          const puedes = puedesSacarAhora(disponible, capital);
          expect(puedes).toBeGreaterThanOrEqual(0);
          expect(puedes).toBeLessThanOrEqual(disponible);
          expect(m(puedes + noEstaEnEfectivo(disponible, capital))).toBe(disponible);
          return true;
        }
      ),
      OPCIONES(200)
    );
  });

  it('precioConDescuento nunca baja de 0 ni supera el catálogo, y es monótono en el descuento', () => {
    fc.assert(
      fc.property(centavos(0, 100000), centavos(-50000, 200000), centavos(-50000, 200000), (precio, desc1, desc2) => {
        const p1 = precioConDescuento(precio, desc1);
        expect(p1).toBeGreaterThanOrEqual(0);
        expect(p1).toBeLessThanOrEqual(m(precio));
        const [menor, mayor] = desc1 <= desc2 ? [desc1, desc2] : [desc2, desc1];
        expect(precioConDescuento(precio, mayor)).toBeLessThanOrEqual(precioConDescuento(precio, menor));
        return true;
      }),
      OPCIONES(200)
    );
  });

  it('billetes: el total contado cuadra, limpiar no cambia el total y las sugerencias superan el total', () => {
    const conteoArb = fc.record(Object.fromEntries(DENOMINACIONES.map((d) => [d, fc.integer({ min: 0, max: 20 })])));
    fc.assert(
      fc.property(conteoArb, dineroPos, (conteo, total) => {
        const esperado = m(DENOMINACIONES.reduce((s, d) => s + d * conteo[d], 0));
        expect(totalBilletes(conteo)).toBe(esperado);
        const limpio = limpiarConteo(conteo);
        expect(totalBilletes(limpio)).toBe(esperado);
        expect(limpiarConteo(limpio)).toEqual(limpio);
        expect(conteoVacio(conteo)).toBe(esperado === 0);

        const sugerencias = sugerenciasRecibido(total);
        expect(sugerencias.length).toBeLessThanOrEqual(3);
        expect(new Set(sugerencias).size).toBe(sugerencias.length);
        sugerencias.forEach((s, i) => {
          expect(s).toBeGreaterThan(total);
          expect(Number.isInteger(s)).toBe(true);
          if (i > 0) expect(s).toBeGreaterThan(sugerencias[i - 1]);
        });
        return true;
      }),
      OPCIONES(200)
    );
  });
});

// =====================================================================
// 6. Espejo roto o ausente: tras reparar, pantalla === libro (ley #7)
// =====================================================================

describe('ley: con el espejo movCaja roto o ausente, tras reparar la caja de pantalla y la del libro coinciden', () => {
  // Formas que el código anticipa en datos viejos o que un merge LWW
  // por filas puede dejar: abono sin movId («abono viejo» en
  // corregirAbono), gasto de caja sin espejo, espejo con otro monto,
  // espejo legado sin enlace y gasto fuera de caja con espejo vivo.
  // La reparación de arranque (repararEspejosCaja, mismo plan puro)
  // converge los espejos desde la fuente con ids deterministas; esta
  // ley afirma la igualdad tras reparar y la idempotencia del plan.
  const base = {
    capitalInicial: 1000,
    capital: [],
    socios: [],
    ventas: [],
    compras: [],
    gastos: [],
    retiros: [],
    movCaja: [],
    ajustes: [],
    lotes: [],
    fiados: [],
  };
  const cajaLibro = (d) => saldoCuenta(balanzaDeComprobacion(generarAsientos(d)), CUENTAS.CAJA);
  const afirmarTrasReparar = (datos) => {
    const reparados = { ...datos, ...repararEspejosEnDatos(datos) };
    expect(saldoCajaDe(reparados)).toBe(cajaLibro(reparados));
    // Idempotente: reparar lo reparado no propone ningún cambio.
    const segundo = planReparacionEspejos(reparados);
    expect(segundo.reparados).toBe(0);
    expect(segundo.movCajaPoner).toEqual([]);
    expect(segundo.movCajaBorrar).toEqual([]);
    return reparados;
  };

  it('abono sin movId ni espejo y gasto de caja sin espejo', () => {
    const sinEspejoAbono = {
      ...base,
      ventas: [{ id: 'v1', fecha: '2026-01-01T00:00:00.000Z', total: 100, metodoPago: 'fiado', items: [] }],
      fiados: [
        {
          id: 'f1',
          ventaId: 'v1',
          cliente: 'Ana',
          total: 100,
          abonado: 40,
          saldoPendiente: 60,
          fechaVenta: '2026-01-01T00:00:00.000Z',
          estado: 'pendiente',
          abonos: [{ id: 'a1', fecha: '2026-01-02T00:00:00.000Z', monto: 40 }],
        },
      ],
    };
    // Antes de reparar diferían (el libro mete el abono en caja, la
    // pantalla no): la divergencia era real, no un artefacto del test.
    expect(saldoCajaDe(sinEspejoAbono)).not.toBe(cajaLibro(sinEspejoAbono));
    const reparado = afirmarTrasReparar(sinEspejoAbono);
    expect(saldoCajaDe(reparado)).toBe(1040);
    expect(reparado.fiados[0].abonos[0].movId).toBe('mc-a1');

    const sinEspejoGasto = {
      ...base,
      gastos: [
        {
          id: 'g1',
          fecha: '2026-01-01T00:00:00.000Z',
          monto: 30,
          concepto: 'luz',
          categoria: 'servicios',
          saleDeCaja: true,
          metodoPago: 'efectivo',
        },
      ],
    };
    expect(saldoCajaDe(sinEspejoGasto)).not.toBe(cajaLibro(sinEspejoGasto));
    expect(saldoCajaDe(afirmarTrasReparar(sinEspejoGasto))).toBe(970);
  });

  it('espejo con otro monto, legado sin enlace y gasto fuera de caja con espejo', () => {
    const espejoDistinto = {
      ...base,
      fiados: [
        {
          id: 'f1',
          ventaId: 'v1',
          cliente: 'Ana',
          total: 100,
          abonado: 40,
          saldoPendiente: 60,
          fechaVenta: '2026-01-01T00:00:00.000Z',
          estado: 'pendiente',
          abonos: [{ id: 'a1', fecha: '2026-01-02T00:00:00.000Z', monto: 40, movId: 'mc-a1' }],
        },
      ],
      movCaja: [
        { id: 'mc-a1', fecha: '2026-01-02T00:00:00.000Z', tipo: 'ingreso', monto: 25, concepto: 'Abono de fiado: Ana' },
      ],
    };
    expect(saldoCajaDe(espejoDistinto)).not.toBe(cajaLibro(espejoDistinto));
    expect(saldoCajaDe(afirmarTrasReparar(espejoDistinto))).toBe(1040);

    // Legado sin enlace: se adopta el espejo existente, no nace gemelo.
    const legado = {
      ...base,
      gastos: [
        {
          id: 'g1',
          fecha: '2026-01-01T00:00:00.000Z',
          monto: 30,
          concepto: 'luz',
          categoria: 'servicios',
          saleDeCaja: true,
          metodoPago: 'efectivo',
        },
      ],
      movCaja: [
        {
          id: 'mc-viejo',
          fecha: '2026-01-01T00:00:00.000Z',
          tipo: 'egreso',
          monto: 30,
          concepto: 'Gasto: servicios - luz',
        },
      ],
    };
    const legadoReparado = afirmarTrasReparar(legado);
    expect(legadoReparado.movCaja).toHaveLength(1);
    expect(legadoReparado.gastos[0].movId).toBe('mc-viejo');
    expect(saldoCajaDe(legadoReparado)).toBe(970);

    // Gasto que ya no sale de caja pero conserva espejo: se retira.
    const fueraDeCaja = {
      ...base,
      gastos: [
        {
          id: 'g1',
          fecha: '2026-01-01T00:00:00.000Z',
          monto: 30,
          concepto: 'luz',
          categoria: 'servicios',
          saleDeCaja: false,
          metodoPago: 'transferencia',
          movId: 'mc-gasto-g1',
        },
      ],
      movCaja: [
        {
          id: 'mc-gasto-g1',
          fecha: '2026-01-01T00:00:00.000Z',
          tipo: 'egreso',
          monto: 30,
          concepto: 'Gasto: servicios - luz',
        },
      ],
    };
    expect(saldoCajaDe(fueraDeCaja)).not.toBe(cajaLibro(fueraDeCaja));
    const fueraReparado = afirmarTrasReparar(fueraDeCaja);
    expect(fueraReparado.movCaja).toHaveLength(0);
    expect(saldoCajaDe(fueraReparado)).toBe(1000);
  });

  it('espejo duplicado: se retira todo candidato no elegido (enlazado/derivado/legado)', () => {
    const F = '2026-01-01T00:00:00.000Z';
    const gasto = (extra = {}) => ({
      id: 'g1',
      fecha: F,
      monto: 30,
      concepto: 'luz',
      categoria: 'servicios',
      saleDeCaja: true,
      metodoPago: 'efectivo',
      ...extra,
    });
    const espejoGasto = (id) => ({ id, fecha: F, tipo: 'egreso', monto: 30, concepto: 'Gasto: servicios - luz' });

    // Enlazado + derivado: antes se elegía el enlazado y el derivado
    // seguía restando en pantalla para siempre (940 en vez de 970).
    const enlazadoYDerivado = {
      ...base,
      gastos: [gasto({ movId: 'mc-viejo' })],
      movCaja: [espejoGasto('mc-viejo'), espejoGasto('mc-gasto-g1')],
    };
    expect(saldoCajaDe(enlazadoYDerivado)).toBe(940);
    const r1 = afirmarTrasReparar(enlazadoYDerivado);
    expect(r1.movCaja.map((mv) => mv.id)).toEqual(['mc-viejo']);
    expect(saldoCajaDe(r1)).toBe(970);

    // Derivado + legado sin enlace: el legado es el duplicado.
    const derivadoYLegado = {
      ...base,
      gastos: [gasto()],
      movCaja: [espejoGasto('mc-gasto-g1'), espejoGasto('mc-legado')],
    };
    const r2 = afirmarTrasReparar(derivadoYLegado);
    expect(r2.movCaja.map((mv) => mv.id)).toEqual(['mc-gasto-g1']);
    expect(r2.gastos[0].movId).toBe('mc-gasto-g1');
    expect(saldoCajaDe(r2)).toBe(970);

    // Enlazado + legado sin enlace, y abono con enlazado + legado.
    const enlazadoYLegado = {
      ...base,
      gastos: [gasto({ movId: 'mc-gasto-g1' })],
      fiados: [
        {
          id: 'f1',
          ventaId: 'v1',
          cliente: 'Ana',
          total: 100,
          abonado: 40,
          saldoPendiente: 60,
          fechaVenta: F,
          estado: 'pendiente',
          abonos: [{ id: 'a1', fecha: F, monto: 40, movId: 'mc-a1' }],
        },
      ],
      movCaja: [
        espejoGasto('mc-gasto-g1'),
        espejoGasto('mc-legado'),
        { id: 'mc-a1', fecha: F, tipo: 'ingreso', monto: 40, concepto: 'Abono de fiado: Ana' },
        { id: 'mc-legado-abono', fecha: F, tipo: 'ingreso', monto: 40, concepto: 'Abono de fiado: Ana' },
      ],
    };
    const r3 = afirmarTrasReparar(enlazadoYLegado);
    expect(r3.movCaja.map((mv) => mv.id).sort()).toEqual(['mc-a1', 'mc-gasto-g1']);
    expect(saldoCajaDe(r3)).toBe(1010);

    // Gasto fuera de caja con dos espejos (enlazado + derivado) y un
    // legado: caen los tres, la caja no se mueve.
    const fueraConDos = {
      ...base,
      gastos: [gasto({ saleDeCaja: false, metodoPago: 'transferencia', movId: 'mc-viejo' })],
      movCaja: [espejoGasto('mc-viejo'), espejoGasto('mc-gasto-g1'), espejoGasto('mc-legado')],
    };
    const r4 = afirmarTrasReparar(fueraConDos);
    expect(r4.movCaja).toHaveLength(0);
    expect(r4.gastos[0].movId).toBeNull();
    expect(saldoCajaDe(r4)).toBe(1000);
  });

  it('duplicado sin borrar el espejo ajeno legítimo ni el único espejo de otra fuente idéntica', () => {
    const F = '2026-01-01T00:00:00.000Z';
    const gasto = (id, extra = {}) => ({
      id,
      fecha: F,
      monto: 30,
      concepto: 'luz',
      categoria: 'servicios',
      saleDeCaja: true,
      metodoPago: 'efectivo',
      ...extra,
    });
    const espejo = (id) => ({ id, fecha: F, tipo: 'egreso', monto: 30, concepto: 'Gasto: servicios - luz' });

    // Dos gastos idénticos, cada uno con su espejo enlazado, más un
    // legado sobrante: cae solo el legado, los dos legítimos quedan.
    const ajenoLegitimo = {
      ...base,
      gastos: [gasto('g1', { movId: 'mc-gasto-g1' }), gasto('g2', { movId: 'mc-gasto-g2' })],
      movCaja: [espejo('mc-gasto-g1'), espejo('mc-gasto-g2'), espejo('mc-legado')],
    };
    const r1 = afirmarTrasReparar(ajenoLegitimo);
    expect(r1.movCaja.map((mv) => mv.id).sort()).toEqual(['mc-gasto-g1', 'mc-gasto-g2']);
    expect(saldoCajaDe(r1)).toBe(940);

    // g1 ya tiene espejo y g2 (idéntico) solo tiene el legado sin
    // enlace: el legado se reserva para g2, no se borra como
    // duplicado de g1.
    const legadoDeOtro = {
      ...base,
      gastos: [gasto('g1', { movId: 'mc-gasto-g1' }), gasto('g2')],
      movCaja: [espejo('mc-gasto-g1'), espejo('mc-legado')],
    };
    const r2 = afirmarTrasReparar(legadoDeOtro);
    expect(r2.movCaja.map((mv) => mv.id).sort()).toEqual(['mc-gasto-g1', 'mc-legado']);
    expect(r2.gastos[1].movId).toBe('mc-legado');
    expect(saldoCajaDe(r2)).toBe(940);
  });
});
