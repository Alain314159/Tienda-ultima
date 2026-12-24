/**
 * Servicio FIFO - Cálculo de costo por lote
 * Fuente única de verdad para todos los cálculos FIFO
 */
import { n, m, q } from '../utils/numero';
import {
  cantidadDesde,
  costoUnitarioDesdeGuardado,
  importeGuardado,
  ok,
  err,
  type Cantidad,
  type PesosGuardados,
  type Result,
} from '../utils/dinero';
import { ordenarPorFecha, fechaMs } from '../utils/fecha';
import { clean } from '../utils/persistencia';
import { db } from '../db';
import type { Lote, LoteUsado, ItemCarrito, Venta, ItemVenta, Ajuste } from '../types';
import { precioConDescuento } from '../types';

export interface ResultadoFIFO {
  costoTotal: number;
  costoUnitario: number;
  lotesUsados: LoteUsado[];
  error: string | null;
}

/**
 * Orden FIFO entre dos lotes (FIX-A, R1 P9): fecha, desempate por
 * SECUENCIA DE CREACIÓN, no por id.
 *
 * Antes el desempate era el id y `genId` lleva un sufijo aleatorio: dos
 * lotes con la misma fecha (dos compras del mismo día) se consumían en
 * un orden arbitrario — no en el orden en que se compraron — y dos
 * teléfonos podían calcular COGS distintos para la misma venta.
 *
 * La secuencia de creación es la compra que creó el lote: `compraId`
 * es un genId (timestamp de creación en base36 + sufijo) y cada compra
 * crea un solo lote por producto, así que ordena las compras por
 * creación. Los sobrantes traen compraId 'aj-<idAjuste>' (también
 * genId) y los lotes sin compraId (importados viejos) caen al id como
 * último desempate: determinista en todos los casos.
 */
export function compararLotesFIFO(a: Lote, b: Lote): number {
  const fa = fechaMs(a.fecha);
  const fb = fechaMs(b.fecha);
  if (fa !== fb) return fa - fb;
  const ca = a.compraId ?? '';
  const cb = b.compraId ?? '';
  if (ca !== cb) return ca < cb ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Calcula el costo FIFO para una cantidad de producto.
 */
export function calcFIFO(productoId: string, cantidad: number, lotes: Lote[]): ResultadoFIFO {
  // H-M1: cantidad <= 0 o no finita es un error, no un éxito silencioso.
  // Antes, con cantidad 0, `costoTotal / n(cantidad)` era 0/0 = NaN y `m()`
  // lo saturaba a 0, devolviendo `{ costoTotal: 0, lotesUsados: [], error: null }`
  // como si el cálculo hubiera ido bien. Los llamadores ya validan antes
  // (useCobro, MermaAjuste), así que esto es defensa en profundidad: que
  // ningún camino futuro trate «cero unidades» como una venta válida.
  const cant: Cantidad = cantidadDesde(cantidad);
  if (!Number.isFinite(n(cantidad)) || cant <= 0) {
    return { costoTotal: 0, costoUnitario: 0, lotesUsados: [], error: 'Cantidad inválida: debe ser mayor que 0' };
  }

  // Filtrar lotes del producto con stock disponible
  const lotesDisponibles = ordenarPorFecha(
    lotes.filter((l) => l.productoId === productoId && n(l.cantidadInicial) - n(l.cantidadVendida) > 0),
    (l) => l.fecha,
    false,
    compararLotesFIFO
  );

  if (lotesDisponibles.length === 0) {
    return { costoTotal: 0, costoUnitario: 0, lotesUsados: [], error: 'No hay stock suficiente de este producto' };
  }

  let cantidadRestante: Cantidad = cant;
  let costoTotal: PesosGuardados = 0 as PesosGuardados;
  const lotesUsados: LoteUsado[] = [];

  for (const lote of lotesDisponibles) {
    if (cantidadRestante <= 0) break;

    const stockDisponible: Cantidad = cantidadDesde(n(lote.cantidadInicial) - n(lote.cantidadVendida));
    const cantidadATomar = cantidadDesde(Math.min(stockDisponible, cantidadRestante));

    if (cantidadATomar > 0) {
      // Importe a 4 decimales como siempre (precisión histórica del
      // COGS); el redondeo a centavos solo ocurre al liquidar.
      const costoLote = importeGuardado(costoUnitarioDesdeGuardado(lote.costo), cantidadATomar);
      costoTotal = m(costoTotal + costoLote) as PesosGuardados;

      lotesUsados.push({
        loteId: lote.id,
        cantidad: cantidadATomar,
        costo: n(lote.costo),
      });

      cantidadRestante = cantidadDesde(cantidadRestante - cantidadATomar);
    }
  }

  if (cantidadRestante > 0) {
    return {
      costoTotal: 0,
      costoUnitario: 0,
      lotesUsados: [],
      error: 'No hay stock suficiente para esa cantidad: revisa la existencia e inténtalo con menos unidades',
    };
  }

  const costoUnitario = costoTotal / cant;

  return {
    costoTotal: m(costoTotal),
    costoUnitario: m(costoUnitario),
    lotesUsados,
    error: null,
  };
}

/**
 * El mismo FIFO con el error como valor (Result del núcleo de
 * dinero): quien calcula ganancia ya no «ignora» un `error` string,
 * lo trata en el switch. `calcFIFO` conserva su forma histórica
 * para el resto de consumidores.
 */
export function calcFIFOResultado(productoId: string, cantidad: number, lotes: Lote[]): Result<ResultadoFIFO> {
  const r = calcFIFO(productoId, cantidad, lotes);
  return r.error ? err({ codigo: 'monto-invalido', mensaje: r.error }) : ok(r);
}

/**
 * Calcula la ganancia para un item del carrito.
 * Venta rápida (#9): sin lotes ni FIFO — la ganancia es precio menos
 * el costo escrito a mano (0 por defecto).
 */
export function gananciaItem(item: ItemCarrito, lotes: Lote[]): number {
  // P12: la ganancia se calcula sobre lo que paga el cliente (precio
  // con descuento), no sobre el catálogo.
  const precioCobrado = precioConDescuento(item.precio, item.descuento);
  if (item.ventaRapida) return m(precioCobrado * n(item.cant) - n(item.costo || 0) * n(item.cant));
  const f = calcFIFOResultado(item.productoId, n(item.cant), lotes);
  // Sin stock suficiente la ganancia de la línea es 0 (como siempre):
  // el error va como valor y aquí se decide, no se traga un string.
  if (!f.ok) return 0;
  return m(precioCobrado * n(item.cant) - f.valor.costoTotal);
}

/**
 * Copia simulada de lotes para consumir en secuencia (oleada 1,
 * ventas 5): el mismo producto puede ir en dos líneas a distinto
 * precio y cada línea debe consumir los lotes que la anterior dejó,
 * no los mismos otra vez. La primera línea se lleva los más viejos.
 * Invariante: costo total de las líneas = calcFIFO(producto, suma).
 */
export function simularLotes(lotes: Lote[]): Lote[] {
  return lotes.map((l) => ({ ...l }));
}

/** Marca como vendidos en la copia simulada los lotes que usó una línea. */
export function consumirSimulado(simulados: Lote[], usados: LoteUsado[]): void {
  for (const u of usados) {
    const lote = simulados.find((l) => l.id === u.loteId);
    if (lote) lote.cantidadVendida = q(n(lote.cantidadVendida) + n(u.cantidad));
  }
}

/**
 * Ganancia de cada línea del carrito en orden, con FIFO secuencial
 * entre líneas del mismo producto (ver simularLotes). Línea sin
 * stock suficiente en la simulación: ganancia 0, como gananciaItem.
 */
export function gananciasCarrito(items: ItemCarrito[], lotes: Lote[]): number[] {
  const simulados = simularLotes(lotes);
  return items.map((item) => {
    const precioCobrado = precioConDescuento(item.precio, item.descuento);
    if (item.ventaRapida) return m(precioCobrado * n(item.cant) - n(item.costo || 0) * n(item.cant));
    const f = calcFIFOResultado(item.productoId, n(item.cant), simulados);
    if (!f.ok) return 0;
    consumirSimulado(simulados, f.valor.lotesUsados);
    return m(precioCobrado * n(item.cant) - f.valor.costoTotal);
  });
}

/**
 * Aplica consumo/restauración de lotes contra la BD leyendo el estado FRESCO
 * dentro de la transacción Dexie en curso.
 *
 * ¿Por qué no leer del store reactivo? El store es una caché por pestaña:
 * con la app abierta en dos pestañas (o entre el cálculo FIFO y la
 * transacción), el estado quedaba obsoleto y el bulkPut del objeto entero
 * PISABA la escritura de la otra pestaña (last-writer-wins): stock corrupto
 * en silencio. Leyendo de la BD dentro de la transacción:
 *  - las transacciones concurrentes de conexiones distintas se serializan;
 *  - la validación de sobreventa aborta la transacción completa (rollback).
 *
 * No muta objetos reactivos: la UI se refresca con el cargarLotes/recargarStores
 * que ya corre tras cada transacción (y en el catch si falla).
 *
 * @param usos   lotes a tocar (los deltas se acumulan por loteId)
 * @param signo  +1 consume (venta / merma) | -1 restaura (anulación)
 */
export async function aplicarLotesEnBD(usos: LoteUsado[], signo: 1 | -1): Promise<void> {
  const delta: Record<string, number> = {};
  for (const u of usos) delta[u.loteId] = (delta[u.loteId] || 0) + signo * n(u.cantidad);

  const ids = Object.keys(delta);
  if (ids.length === 0) return;
  const actuales: (Lote | undefined)[] = await db.lotes.bulkGet(ids);

  const cambios: Lote[] = [];
  for (let i = 0; i < ids.length; i++) {
    const l = actuales[i];
    // FIX-A (R1 P7): un lote borrado ya no se ignora en silencio: si la
    // venta consumía un lote que otra pestaña borró entre el cálculo
    // FIFO y la transacción, lanzar hace REVERTIR la operación entera
    // (la transacción que llama aborta) en vez de vender stock que ya
    // no existe y dejar el COGS sin su lote.
    if (!l) {
      throw new Error(
        'La mercancía cambió mientras se procesaba la operación. Revisa la existencia e inténtalo de nuevo.'
      );
    }
    const id = ids[i];
    const d = id === undefined ? undefined : delta[id];
    if (d === undefined) {
      throw new Error(
        'La mercancía cambió mientras se procesaba la operación. Revisa la existencia e inténtalo de nuevo.'
      );
    }
    let nueva = q(n(l.cantidadVendida) + d);
    if (signo > 0 && nueva > n(l.cantidadInicial) + 1e-9) {
      throw new Error(
        'El stock de "' +
          (l.productoNombre || 'un producto') +
          '" cambió mientras se procesaba la operación. Revisa la existencia e inténtalo de nuevo.'
      );
    }
    if (nueva < 0) nueva = 0; // una restauración jamás deja el lote negativo
    cambios.push({ ...l, cantidadVendida: nueva });
  }
  if (cambios.length > 0) await db.lotes.bulkPut(cambios.map((l) => clean(l)));
}

export default {
  calcFIFO,
  gananciaItem,
  gananciasCarrito,
  simularLotes,
  consumirSimulado,
  aplicarLotesEnBD,
  rejugarStock,
};

/**
 * Re-juego de stock (lote A8, diseño §4.1): re-asigna TODAS las ventas a
 * los lotes en orden (fecha, dispositivo, id) y detecta qué ventas no
 * caben. Puro (sin BD): el servicio `conflictos` lo corre y marca las
 * ventas en conflicto. NO toca el FIFO de cobro (`calcFIFO`).
 *
 * Regla de oro del diseño: una venta que ya cobró dinero NUNCA se borra
 * en silencio; la segunda venta sin stock queda marcada 'sin-stock' para
 * que el jefe la confirme como fiado/encargo o la anule con devolución.
 *
 * Cómo se calcula el stock disponible de cada lote: el contador guardado
 * (`cantidadVendida`) pierde decrementos concurrentes (LWW: dos teléfonos
 * venden la última unidad y solo un decremento sobrevive), así que NO es
 * la fuente del consumo no-venta. El consumo no-venta se calcula desde
 * los registros que lo documentan — las mermas (ajustes negativos con
 * `lotesUsados`) y las ventas ya resueltas por el jefe (su uso registrado
 * sigue explicando parte del contador) — y el contador solo cubre lo que
 * NADIE registró: `max(0, cantidadVendida − uso registrado de ventas del
 * re-juego − uso registrado de resueltas − mermas)`.
 *
 * Las ventas ya resueltas por el jefe NO se re-juegan ni consumen: el
 * encargo se sirve con la próxima compra y las unidades que reclamaba
 * quedan para las ventas posteriores.
 *
 * Una venta se salta (no se puede juzgar) cuando: está anulada, todos sus
 * ítems son de venta rápida (sin lotes), ya tiene resolución del jefe, o
 * alguno de sus ítems no-rápidos no trae `lotesUsados` o referencia lotes
 * que no están en la BD local (datos incompletos: la sincronización aún no
 * trajo los lotes, o es una venta vieja sin registro de lotes).
 *
 * Una venta en conflicto NO consume nada en el re-juego: sus unidades no
 * estaban ahí; las ventas posteriores pueden usar lo que quede.
 *
 * @returns mapa ventaId → 'sin-stock' con las ventas que no caben.
 */
export function rejugarStock(ventas: Venta[], lotes: Lote[], ajustes: Ajuste[] = []): Map<string, 'sin-stock'> {
  const enConflicto = new Map<string, 'sin-stock'>();
  const lotesPorId = new Map<string, Lote>();
  for (const l of lotes) lotesPorId.set(l.id, l);

  // Ventas que se pueden re-jugar, en orden (fecha, dispositivo, id).
  const ordenadas = [...ventas]
    .filter((v) => v && !v.anulada && !v.resolucionConflicto)
    .filter((v) => {
      // Datos completos: cada ítem no-rápido y no-anulado trae lotesUsados
      // con lotes que existen localmente. Sin eso no se puede juzgar.
      const items = Array.isArray(v.items) ? v.items : [];
      return items.some((it) => esItemRejugable(it)) && items.every((it) => itemJuzgable(it, lotesPorId));
    })
    .sort((a, b) => {
      const fa = fechaMs(a.fecha);
      const fb = fechaMs(b.fecha);
      if (fa !== fb) return fa - fb;
      const da = a.dispositivo ?? '';
      const db2 = b.dispositivo ?? '';
      if (da !== db2) return da < db2 ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  // Consumo registrado de las ventas del re-juego, por lote.
  const consumoRejugado = new Map<string, number>();
  for (const v of ordenadas) {
    for (const it of v.items ?? []) {
      if (!esItemRejugable(it)) continue;
      for (const u of it.lotesUsados ?? []) {
        consumoRejugado.set(u.loteId, (consumoRejugado.get(u.loteId) ?? 0) + n(u.cantidad));
      }
    }
  }
  // Consumo registrado de las ventas ya resueltas por el jefe (no se
  // re-juegan, pero su uso explica parte del contador) y de las mermas
  // (ajustes negativos: son las únicas que consumen lotes con registro).
  const consumoResuelto = new Map<string, number>();
  for (const v of ventas) {
    if (!v || v.anulada || !v.resolucionConflicto) continue;
    for (const it of v.items ?? []) {
      if (!esItemRejugable(it)) continue;
      for (const u of it.lotesUsados ?? []) {
        consumoResuelto.set(u.loteId, (consumoResuelto.get(u.loteId) ?? 0) + n(u.cantidad));
      }
    }
  }
  const consumoMermas = new Map<string, number>();
  for (const a of ajustes) {
    if (!a || n(a.cantidad) >= 0) continue;
    for (const u of a.lotesUsados ?? []) {
      consumoMermas.set(u.loteId, (consumoMermas.get(u.loteId) ?? 0) + n(u.cantidad));
    }
  }

  // Stock disponible por lote: inicial menos mermas menos lo que el
  // contador trae y nadie registró (ver la cabecera de la función).
  const restante = new Map<string, number>();
  const lotesPorProducto = new Map<string, Lote[]>();
  for (const l of lotes) {
    const mermas = consumoMermas.get(l.id) ?? 0;
    const noRegistrado = Math.max(
      0,
      n(l.cantidadVendida) - (consumoRejugado.get(l.id) ?? 0) - (consumoResuelto.get(l.id) ?? 0) - mermas
    );
    restante.set(l.id, Math.max(0, q(n(l.cantidadInicial) - mermas - noRegistrado)));
    const lista = lotesPorProducto.get(l.productoId) ?? [];
    lista.push(l);
    lotesPorProducto.set(l.productoId, lista);
  }
  // Mismo orden que calcFIFO: por fecha, desempate por secuencia de
  // creación (compararLotesFIFO, FIX-A R1 P9).
  for (const lista of lotesPorProducto.values()) {
    lista.sort(compararLotesFIFO);
  }

  for (const v of ordenadas) {
    const items = (v.items ?? []).filter((it) => esItemRejugable(it));
    // Simulación: si algún ítem no cabe, la venta entera queda en
    // conflicto y NO consume nada (ver doc de la función).
    const toma = new Map<string, number>();
    let cabe = true;
    for (const it of items) {
      let falta = n(it.cantidad);
      const lista = lotesPorProducto.get(it.productoId) ?? [];
      if (lista.length === 0) {
        // Sin lotes del producto: no se puede juzgar este ítem; no es
        // conflicto (la compra puede no estar registrada).
        continue;
      }
      for (const lote of lista) {
        if (falta <= 0) break;
        const disp = (restante.get(lote.id) ?? 0) - (toma.get(lote.id) ?? 0);
        const c = Math.min(disp, falta);
        if (c > 0) {
          toma.set(lote.id, (toma.get(lote.id) ?? 0) + c);
          falta = q(falta - c);
        }
      }
      if (falta > 0) {
        cabe = false;
        break;
      }
    }
    if (!cabe) {
      enConflicto.set(v.id, 'sin-stock');
      continue;
    }
    for (const [loteId, cant] of toma) {
      restante.set(loteId, q((restante.get(loteId) ?? 0) - cant));
    }
  }

  return enConflicto;
}

/** Ítem que consume stock en el re-juego: no-rápido, no-anulado, con cantidad. */
function esItemRejugable(it: ItemVenta): boolean {
  return !!it && !it.ventaRapida && !it.anulado && n(it.cantidad) > 0;
}

/**
 * El ítem se puede juzgar: trae `lotesUsados` no vacío y todos los lotes
 * referenciados existen localmente. Los ítems no-rejugables no estorban.
 */
function itemJuzgable(it: ItemVenta, lotesPorId: Map<string, Lote>): boolean {
  if (!esItemRejugable(it)) return true;
  const usos = it.lotesUsados;
  if (!Array.isArray(usos) || usos.length === 0) return false;
  return usos.every((u) => u && typeof u.loteId === 'string' && lotesPorId.has(u.loteId));
}
