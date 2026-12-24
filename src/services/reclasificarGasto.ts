/**
 * «No era gasto» guiado (oleada 2, frente 18 paquete C).
 *
 * Un gasto mal clasificado se corrige donde se ve, sin borrar y
 * reteclear: o era dinero que sacó el dueño (queda como salida del
 * dueño) o era mercancía que todavía está en la tienda (entra como
 * compra + lote). Si la mercancía ya se vendió no se convierte aquí:
 * crear el lote retroactivo inventaría stock y movería el FIFO; esa
 * es la corrección guiada de compra ya vendida, otra pieza.
 *
 * Invariantes en las dos conversiones:
 * - Caja no cambia: sale el espejo del gasto y entra el total de la
 *   compra (o el retiro) por el mismo monto. Si el gasto era de
 *   bolsillo (aporte vinculado) o viejo fuera de caja, el dinero
 *   nunca tocó la tienda: a retiro no se crea retiro (se quita gasto
 *   + espejo + aporte) y a compra el aporte se queda (puso el dinero
 *   para comprar; sigue siendo capital suyo).
 * - Ganancia sube el monto del gasto (deja de restar); en compra ese
 *   costo se restará cuando se venda, vía COGS del lote.
 * - Una sola transacción Dexie: o entra todo o no entra nada
 *   (apagón-safe). El gasto se relee fresco dentro y si cambió desde
 *   que se abrió la hoja (otra pestaña/teléfono) se aborta sin tocar
 *   nada. Doble toque: la segunda vez el gasto ya no existe y avisa,
 *   sin duplicar destino.
 * - Ids de destino deterministas desde el gasto (`c-gasto-<id>`,
 *   `r-gasto-<id>-g`…) y sello de conversión compartido
 *   (`origenGastoConversion`): si los dos teléfonos convierten el
 *   mismo gasto sin verse a destinos o divisiones distintas, el
 *   motor de sync deja UNA sola conversión viva y descarta la otra
 *   con rastro (P1-2); los ids solos no bastaban (compra + retiro
 *   coexistían y la caja salía dos veces).
 * - Período cerrado: no se convierte (guardas de siempre). Sin
 *   asiento compensatorio: distorsionaría el período actual y se
 *   duplicaría al deshacer el cierre. La salida es deshacer el último
 *   cierre y corregir en el período reabierto.
 * - Rastro: el destino guarda `origenGastoId/Concepto` y su
 *   concepto/nota dice que antes era un gasto. El libro diario se
 *   regenera desde las filas (gasto fuera, compra/retiro dentro).
 */
import { db } from '../db';
import { P } from '../utils/persistencia';
import { n, m } from '../utils/numero';
import { fmt } from '../utils/formato';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { gananciasAcumuladasFrescas, capitalTotalFresco } from './ganancias';
import { dividirSalidaDueno } from '../stores/useCapitalStore';
import { fantasmaTraspaso } from './traspasoGanancia';
import { genId } from '../utils/id';
import type { Gasto } from '../types';
import { assertGastoNoVinculadoPasivo } from './gastoPasivo';

/** Foto del gasto al abrir la hoja: si cambia, la conversión aborta. */
export interface GastoEsperado {
  monto: number;
  concepto: string;
  fecha: string;
}

function assertGastoIntacto(g: Gasto | undefined, esperado?: GastoEsperado): asserts g is Gasto {
  if (!g) throw new Error('Ese gasto ya no existe: pudo corregirse en otro teléfono. Revisa el historial.');
  if (
    esperado &&
    (n(g.monto) !== n(esperado.monto) || (g.concepto || '') !== esperado.concepto || g.fecha !== esperado.fecha)
  ) {
    throw new Error('Ese gasto ya cambió desde que abriste la corrección. No se tocó nada: revísalo en el historial.');
  }
}

async function periodoInicioFresco(): Promise<string> {
  const cfg = (await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined;
  return cfg?.periodoInicio || '';
}

/**
 * Era dinero que sacó el dueño. Devuelve los ids creados/borrados
 * para regenerar el libro y el tipo de salida para el aviso.
 */
export async function reclasificarGastoARetiro(
  gastoId: string,
  esperado?: GastoEsperado
): Promise<{ retiroIds: string[]; movId: string | null; aporteId: string | null; sinRetiro: boolean }> {
  let retiroIds: string[] = [];
  let movId: string | null = null;
  let aporteId: string | null = null;
  let sinRetiro = false;
  await db.transaction(
    'rw',
    [
      db.gastos,
      db.movCaja,
      db.capital,
      db.retiros,
      db.cambios,
      db.ventas,
      db.compras,
      db.socios,
      db.config,
      db.cierres,
      db.ajustes,
      db.lotes,
      db.pasivos,
    ],
    async () => {
      const g = await db.gastos.get(gastoId);
      assertGastoIntacto(g, esperado);
      // Devengado de una deuda a proveedor: reclasificarlo dejaría
      // el pasivo debiendo sin gasto. Se gestiona en Proveedores.
      await assertGastoNoVinculadoPasivo(gastoId);
      assertFechaEnPeriodoActual(g.fecha, await periodoInicioFresco());
      movId = g.movId || null;
      aporteId = g.aporteId || null;
      const monto = m(n(g.monto));

      // Bolsillo o fuera de caja: el dinero nunca tocó la tienda, no
      // hay retiro que crear. Se quita el gasto (y su aporte) y la
      // ganancia sube el monto; el capital baja lo mismo si había
      // aporte. Neto cero, correcto.
      if (aporteId || g.saleDeCaja === false) {
        sinRetiro = true;
        await db.gastos.delete(g.id);
        if (movId) await db.movCaja.delete(movId);
        if (aporteId) await db.capital.delete(aporteId);
        return;
      }

      // Orden obligatorio: primero fuera gasto + espejo, después se
      // calcula lo disponible ya sin el gasto erróneo (que era lo que
      // bajaba la ganancia y hacía rebotar el retiro legítimo). Si
      // aun así no alcanza, la transacción aborta entera y el gasto
      // queda intacto.
      await db.gastos.delete(g.id);
      if (movId) await db.movCaja.delete(movId);

      const frescos = await db.retiros.toArray();
      const retiradoGanancia = m(
        frescos.filter((r) => (r.tipoRetiro || 'ganancia') === 'ganancia').reduce((s, r) => s + n(r.monto), 0)
      );
      const retiradoCapital = m(frescos.filter((r) => r.tipoRetiro === 'capital').reduce((s, r) => s + n(r.monto), 0));
      const cfg = (await db.config.get('cfg'))?.value as
        { periodoInicio?: string; capitalInicial?: number } | undefined;
      const gananciaDisp = m((await gananciasAcumuladasFrescas(cfg?.periodoInicio)) - retiradoGanancia);
      // Igual que la salida del dueño: el fantasma de un par de
      // traspaso a medias no es capital disponible (P1-2). Sin
      // restarlo, un aporte huérfano de 500 dejaba convertir un
      // gasto de 300 en retiro de capital que nadie puso.
      const fantasma = fantasmaTraspaso(await db.capital.toArray(), frescos);
      const capitalDisp = m((await capitalTotalFresco(cfg?.capitalInicial)) - retiradoCapital - fantasma);
      const division = dividirSalidaDueno(monto, gananciaDisp, capitalDisp);
      if (!division) {
        throw new Error(
          'No se puede cambiar: solo tienes ' +
            fmt(Math.max(0, gananciaDisp + capitalDisp)) +
            ' disponibles para sacar y el gasto es de ' +
            fmt(monto) +
            '. El gasto sigue como estaba.'
        );
      }
      const concepto = 'Dinero que sacó (antes anotado como gasto: ' + (g.concepto || 'gasto') + ')';
      // Sello de esta conversión (P1-2): si el otro teléfono convierte
      // el mismo gasto a otra cosa, al sincronizar sobrevive una sola.
      const conversion = genId('conv');
      retiroIds = [];
      if (division.deGanancia > 0) {
        const id = 'r-gasto-' + g.id + '-g';
        retiroIds.push(id);
        await P(db.retiros, {
          id,
          fecha: g.fecha,
          monto: division.deGanancia,
          concepto,
          tipoRetiro: 'ganancia',
          socioId: null,
          origenGastoId: g.id,
          origenGastoConcepto: g.concepto || '',
          origenGastoConversion: conversion,
        });
      }
      if (division.deCapital > 0) {
        const id = 'r-gasto-' + g.id + '-c';
        retiroIds.push(id);
        await P(db.retiros, {
          id,
          fecha: g.fecha,
          monto: division.deCapital,
          concepto,
          tipoRetiro: 'capital',
          socioId: null,
          origenGastoId: g.id,
          origenGastoConcepto: g.concepto || '',
          origenGastoConversion: conversion,
        });
      }
    }
  );
  return { retiroIds, movId, aporteId, sinRetiro };
}

/**
 * Era mercancía que todavía está en la tienda: entra como compra +
 * lote con el total fijo en el monto del gasto (si el total estaba
 * mal, primero se edita el gasto). Costo unitario = total ÷ cantidad
 * con precisión completa, como el modo costo total de Compras.
 */
export async function reclasificarGastoACompra(
  gastoId: string,
  datos: { productoId: string; cantidad: number },
  esperado?: GastoEsperado
): Promise<{
  compraId: string;
  loteId: string;
  movId: string | null;
  aporteId: string | null;
  productoNombre: string;
}> {
  const cantidad = n(datos.cantidad);
  if (!isFinite(cantidad) || cantidad <= 0) throw new Error('Escribe cuánta mercancía entró (cantidad mayor que 0).');
  let movId: string | null = null;
  let aporteId: string | null = null;
  let productoNombre = '';
  const compraId = 'c-gasto-' + gastoId;
  const loteId = 'l-gasto-' + gastoId;
  await db.transaction(
    'rw',
    [
      db.gastos,
      db.movCaja,
      db.compras,
      db.lotes,
      db.capital,
      db.cambios,
      db.productos,
      db.config,
      db.ventas,
      db.socios,
      db.retiros,
      db.pasivos,
    ],
    async () => {
      const g = await db.gastos.get(gastoId);
      assertGastoIntacto(g, esperado);
      await assertGastoNoVinculadoPasivo(gastoId);
      assertFechaEnPeriodoActual(g.fecha, await periodoInicioFresco());
      const producto = await db.productos.get(datos.productoId);
      if (!producto) throw new Error('Ese producto ya no existe. Créalo primero en Productos y vuelve a intentarlo.');
      productoNombre = producto.nombre || '';
      movId = g.movId || null;
      aporteId = g.aporteId || null;
      const total = m(n(g.monto));
      const costo = total / cantidad;

      await db.gastos.delete(g.id);
      if (movId) await db.movCaja.delete(movId);
      // Gasto viejo fuera de caja sin aporte: la mercancía se pagó de
      // bolsillo, así que entra el aporte vinculado para que la caja
      // no baje por una compra que no salió del cajón.
      if (g.saleDeCaja === false && !aporteId) {
        aporteId = 'k-gasto-' + g.id;
        await P(db.capital, {
          id: aporteId,
          fecha: g.fecha,
          monto: total,
          nota: 'Puso de su bolsillo para comprar: ' + productoNombre,
          socioId: null,
          gastoId: g.id,
        });
      } else if (aporteId) {
        const aporte = await db.capital.get(aporteId);
        if (aporte) {
          await P(db.capital, {
            ...aporte,
            monto: total,
            gastoId: g.id,
            nota: 'Puso de su bolsillo para comprar: ' + productoNombre,
          });
        }
      }
      await P(db.compras, {
        id: compraId,
        fecha: g.fecha,
        productoId: producto.id,
        productoNombre,
        productoUnidad: producto.unidad || '',
        cantidad: m(cantidad),
        costo,
        total,
        unidad: producto.unidad || '',
        anulada: false,
        origenGastoId: g.id,
        origenGastoConcepto: g.concepto || '',
        origenGastoConversion: genId('conv'),
      });
      await P(db.lotes, {
        id: loteId,
        compraId,
        productoId: producto.id,
        productoNombre,
        productoUnidad: producto.unidad || '',
        cantidadInicial: m(cantidad),
        cantidadVendida: 0,
        costo,
        fecha: g.fecha,
        nota: 'Corregido: antes era gasto «' + (g.concepto || 'gasto') + '»',
      });
    }
  );
  return { compraId, loteId, movId, aporteId, productoNombre };
}
