/**
 * Store de Ajustes de Inventario
 * Gestiona ajustes, mermas y correcciones de stock
 *
 * Salida a errores (diseño 2026-12-23 §3.2, zona ajuste): la escritura
 * vive aquí, no en MermaAjuste.vue (defecto vecino §5.5). Registrar y
 * corregir comparten la maquinaria FIFO/lotes y revalidan fresco
 * dentro de la transacción `ajustes + lotes + cambios`, como anular
 * venta. Corregir deja rastro `correcciones[]` en la fila original:
 * - Período actual: se corrige en la misma fila, restaurando o
 *   consumiendo lotes por el delta.
 * - Período cerrado: el original solo recibe el rastro y el efecto va
 *   en una fila compensatoria fechada hoy con id determinista POR
 *   PERÍODO `corr-<id>-<periodoInicio>` (cantidad = delta desde lo ya
 *   compensado en períodos anteriores), para que la ganancia del
 *   período actual absorba solo lo que falta y el cierre viejo no se
 *   reescriba. Re-corregir tras un cierre no refechada ni toca el
 *   compensatorio del período cerrado (antes se recalculaba entero
 *   contra el original y la foto del cierre lo contaba otra vez).
 *   Los compensatorios sin sufijo (OTA anterior/respaldo) cuentan
 *   como ya compensado previo. Si el cambio de costo hace que ese
 *   delta no pueda llevar el valor correcto (el valor a registrar
 *   hoy tiene signo contrario al delta de cantidad, p. ej. corregir
 *   solo el costo de un sobrante cerrado), el compensatorio del
 *   período se parte en reversión de la base (`corr-<id>-<período>`)
 *   + registro corregido (`corr-<id>-<período>-nuevo`), también
 *   deterministas y fechados hoy: es la única forma de que stock,
 *   ganancia y libro cuadren sin inventar ganancia ni dejar el error
 *   sin salida.
 * Sin migración Dexie, sin tablas nuevas y sin tocar SQL: los campos
 * del rastro son opcionales dentro de la fila y la versión anterior
 * lee los totales ya corregidos.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Ajuste, Cierre, CorreccionAjuste, Lote, LoteUsado } from '../types';
import {
  MOTIVO_CORRECCION_MAX,
  MOTIVO_CORRECCION_PRESELECCIONADO,
  compraIdLoteCompensatorio,
  idAjusteCompensatorio,
} from '../types/correcciones';
import { n, m, q } from '../utils/numero';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { fmtCant } from '../utils/formato';
import { db } from '../db';
import { crearEnPeriodo, ordenarPorFecha } from '../utils/fecha';
import { assertFechaEnPeriodoActual, fechaEnPeriodoCerrado } from '../utils/periodo';
import { compararLotesFIFO } from '../services/fifo';
import { esCierreVigente, rangoMsCierre } from '../services/cierres';
import { fechaMs } from '../utils/fecha';
import { useConfigStore } from './useConfigStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';
import { recargarStoresRefs } from './recarga';
import type { RefAfectado } from '../services/libroDiario';
import { Log } from '../services/logger';
import { claveIntencion, huellaDe, limpiarIntencion, prepararIntencion } from '../services/diarioIntencion';

/** Resultado de registrar un ajuste (para el toast del componente). */
export interface ResultadoRegistrarAjuste {
  ajuste: Ajuste;
  /** Pérdida a costo si fue merma; 0 si fue sobrante. */
  costoPerdida: number;
  /** true si el id determinista ya existía y no se reaplicó el efecto
   * (conteo reanudado tras un apagón, doble toque, sync parcial). */
  yaExistia?: boolean;
}

/** Resultado de corregir un ajuste. `sinCambio` = no-op (doble toque). */
export interface ResultadoCorregirAjuste {
  sinCambio: boolean;
  ajuste: Ajuste;
  /** Cantidad efectiva antes/después (con signo). */
  antesCantidad: number;
  despuesCantidad: number;
  /** Valor antes/después: pérdida si merma, valor del lote si sobrante. */
  antesValor: number;
  despuesValor: number;
  /** Existencia del producto tras la corrección. */
  stockDespues: number;
  /** true si el original era de un período cerrado (compensatorio hoy). */
  periodoCerrado: boolean;
}

// ============================================================
// Ayudantes puros sobre filas ya leídas (sin BD)
// ============================================================

/** Existencia que aporta un lote (inicial − vendida), a 4 decimales. */
function disponible(l: Lote): number {
  return q(n(l.cantidadInicial) - n(l.cantidadVendida));
}

/** Existencia total del producto según los lotes dados. */
function stockDe(lotes: Lote[], productoId: string): number {
  return m(lotes.filter((l) => l.productoId === productoId).reduce((s, l) => s + disponible(l), 0));
}

/** Lote origen de un sobrante (`compraId: 'aj-<ajusteId>'`), si existe. */
function loteOrigen(lotes: Lote[], ajusteId: string): Lote | undefined {
  return lotes.find((l) => l.compraId === 'aj-' + ajusteId);
}

/**
 * Valor vigente de una fila de ajuste: pérdida si quita, valor del
 * lote origen si añade, 0 si cantidad 0. Es la misma valoración que
 * usan sobrantesPeriodo y el libro diario.
 */
function valorFila(a: Ajuste, lotes: Lote[]): number {
  if (n(a.cantidad) < 0) return m(Math.max(0, n(a.costoPerdida)));
  if (n(a.cantidad) > 0) {
    const lote = loteOrigen(lotes, a.id);
    return lote ? m(n(lote.cantidadInicial) * n(lote.costo)) : 0;
  }
  return 0;
}

/** Aporte a la ganancia de una cantidad/valor: merma resta, sobrante suma. */
function contribucion(cantidad: number, valor: number): number {
  if (cantidad < 0) return m(-valor);
  if (cantidad > 0) return m(valor);
  return 0;
}

/** Correcciones aprovechables del rastro (defensa ante filas viejas). */
function correccionesDe(a: Ajuste): CorreccionAjuste[] {
  return Array.isArray(a.correcciones) ? a.correcciones.filter((c) => c !== null && typeof c === 'object') : [];
}

/**
 * Cantidad y valor EFECTIVOS de un ajuste original: lo que vale hoy
 * tras sus correcciones. Sin compensatorio es la propia fila; con
 * compensatorio(s) de período cerrado es el original más los
 * compensatorios (la fila original conserva su cantidad histórica).
 * El valor efectivo sale del último rastro cuando lo hay (es lo que
 * el usuario corrigió), y si no, de las filas y sus lotes.
 */
export function efectivoAjuste(original: Ajuste, todos: Ajuste[], lotes: Lote[]): { cantidad: number; valor: number } {
  const compensatorios = todos.filter((a) => a.corrigeA === original.id);
  const cantidad = q(n(original.cantidad) + compensatorios.reduce((s, c) => s + n(c.cantidad), 0));
  const rastro = correccionesDe(original);
  if (rastro.length > 0) {
    const ultima = rastro[rastro.length - 1];
    // El rastro manda si su después coincide con la cantidad efectiva;
    // si no (sync a medias), se valora desde las filas.
    if (ultima && q(n(ultima.despuesCantidad)) === cantidad) {
      return { cantidad, valor: m(Math.max(0, n(ultima.despuesValor))) };
    }
  }
  if (compensatorios.length === 0) return { cantidad, valor: valorFila(original, lotes) };
  const aporte =
    contribucion(n(original.cantidad), valorFila(original, lotes)) +
    compensatorios.reduce((s, c) => s + contribucion(n(c.cantidad), valorFila(c, lotes)), 0);
  return { cantidad, valor: m(Math.abs(aporte)) };
}

/**
 * Costo unitario precargado para corregir: el del lote sobrante si
 * añade; si quita, el promedio de la pérdida (para cuando se pasa a
 * Añadir). Sin base, 0.
 */
export function costoUnitarioAjuste(original: Ajuste, todos: Ajuste[], lotes: Lote[]): number {
  const ef = efectivoAjuste(original, todos, lotes);
  if (ef.cantidad > 0) {
    const lote =
      loteOrigen(lotes, original.id) || lotes.find((l) => (l.compraId || '').startsWith('aj-corr-' + original.id));
    if (lote && n(lote.costo) >= 0 && ef.valor > 0) return m(ef.valor / ef.cantidad);
    if (lote) return m(n(lote.costo));
  }
  if (ef.cantidad !== 0 && ef.valor > 0) return m(ef.valor / Math.abs(ef.cantidad));
  return 0;
}

/**
 * Mensaje simple de stock insuficiente, con la salida (diseño §3.2).
 * `tope` es la cantidad corregida máxima alcanzable ya descrita
 * («quitar 20», «añadir 6»): decir solo lo que queda en existencia
 * era falso como tope, porque la corrección parte de la cantidad
 * que el ajuste ya quitó/puso. Sin tope (registrar/consumir) el
 * máximo es lo que queda.
 */
function mensajeSinStock(nombre: string, quedan: number, quitaria: number, tope?: string): string {
  return (
    'Solo quedan ' +
    fmtCant(quedan) +
    ' en existencia de ' +
    (nombre || 'este producto') +
    ' y esta corrección quitaría ' +
    fmtCant(quitaria) +
    '. Si parte ya se vendió, corrige solo hasta ' +
    (tope || fmtCant(quedan)) +
    ' o revisa la existencia primero.'
  );
}

/** «quitar 20» / «añadir 6» / «anularlo»: tope de cantidad corregida. */
function describirTope(cantidad: number): string {
  if (cantidad < 0) return 'quitar ' + fmtCant(Math.abs(cantidad));
  if (cantidad > 0) return 'añadir ' + fmtCant(cantidad);
  return 'anularlo';
}

const MENSAJE_LOTE_CAMBIO = 'La existencia cambió mientras corregías. Revisa el ajuste e inténtalo de nuevo.';

// ============================================================
// Manipulación de lotes dentro de la transacción
// ============================================================
// Se trabaja sobre una copia en memoria de los lotes del producto
// leída fresca dentro de la transacción; al final se escriben solo
// los lotes tocados. Así restaurar/consumir/crear lote y validar la
// sobreventa ocurren contra el mismo estado, sin lecturas a medias.

interface TrabajoLotes {
  lotes: Lote[];
  tocados: Map<string, Lote>;
  borrados: Set<string>;
}

function nuevoTrabajo(lotes: Lote[]): TrabajoLotes {
  return { lotes: lotes.map((l) => ({ ...l })), tocados: new Map(), borrados: new Set() };
}

function tocar(t: TrabajoLotes, lote: Lote): Lote {
  t.tocados.set(lote.id, lote);
  t.borrados.delete(lote.id);
  const i = t.lotes.findIndex((l) => l.id === lote.id);
  if (i >= 0) t.lotes[i] = lote;
  else t.lotes.push(lote);
  return lote;
}

function borrarLote(t: TrabajoLotes, loteId: string): void {
  t.tocados.delete(loteId);
  t.borrados.add(loteId);
  t.lotes = t.lotes.filter((l) => l.id !== loteId);
}

/**
 * Consume `cantidad` por FIFO sobre el trabajo en curso, empezando
 * por `primeroId` si se da (el lote sobrante propio). Devuelve los
 * usos y su costo; lanza con mensaje simple si no hay existencia.
 * `costoForzado` fija el costo total registrado (reversión de un
 * sobrante cerrado: la pérdida es el valor original aunque el FIFO
 * consuma lotes de otro costo porque el propio ya se vendió).
 */
function consumir(
  t: TrabajoLotes,
  productoId: string,
  cantidad: number,
  nombre: string,
  primeroId?: string | string[]
): { usos: LoteUsado[]; costoTotal: number } {
  const cant = q(cantidad);
  if (cant <= 0) return { usos: [], costoTotal: 0 };
  const quedan = stockDe(t.lotes, productoId);
  if (cant > quedan + 1e-9) throw new Error(mensajeSinStock(nombre, Math.max(0, quedan), cant));

  const candidatos = t.lotes.filter((l) => l.productoId === productoId && disponible(l) > 0).sort(compararLotesFIFO);
  const prioridad = primeroId ? (Array.isArray(primeroId) ? primeroId : [primeroId]) : [];
  for (let k = prioridad.length - 1; k >= 0; k--) {
    const i = candidatos.findIndex((l) => l.id === prioridad[k]);
    if (i > 0) {
      const [prioritario] = candidatos.splice(i, 1);
      if (prioritario) candidatos.unshift(prioritario);
    }
  }
  let falta = cant;
  const usos: LoteUsado[] = [];
  let costoTotal = 0;
  for (const lote of candidatos) {
    if (falta <= 0) break;
    const toma = Math.min(disponible(lote), falta);
    if (toma <= 0) continue;
    tocar(t, { ...lote, cantidadVendida: q(n(lote.cantidadVendida) + toma) });
    usos.push({ loteId: lote.id, cantidad: toma, costo: n(lote.costo) });
    costoTotal = m(costoTotal + toma * n(lote.costo));
    falta = q(falta - toma);
  }
  if (falta > 0) throw new Error(mensajeSinStock(nombre, Math.max(0, quedan), cant));
  return { usos, costoTotal };
}

/**
 * Restaura usos previos (devuelve existencia a esos lotes). Si un
 * lote ya no existe, lanza el mensaje de lote cambiado y la
 * transacción entera se deshace: nada queda a medias.
 */
function restaurar(t: TrabajoLotes, usos: LoteUsado[]): void {
  for (const u of usos) {
    const lote = t.lotes.find((l) => l.id === u.loteId);
    if (!lote) throw new Error(MENSAJE_LOTE_CAMBIO);
    tocar(t, {
      ...lote,
      cantidadVendida: Math.max(0, q(n(lote.cantidadVendida) - n(u.cantidad))),
    });
  }
}

/**
 * Costo de las últimas `cantidad` unidades de unos usos FIFO (la
 * cola): al pasar de sobrante a merma, el consumo total incluye
 * retirar el sobrante y solo la cola es la merma corregida.
 */
function costoCola(usos: LoteUsado[], cantidad: number): number {
  let falta = q(cantidad);
  let costo = 0;
  for (let i = usos.length - 1; i >= 0 && falta > 0; i--) {
    const uso = usos[i];
    if (!uso) continue;
    const toma = Math.min(n(uso.cantidad), falta);
    costo = m(costo + toma * n(uso.costo));
    falta = q(falta - toma);
  }
  return costo;
}

/**
 * Deja el lote origen de un sobrante reflejando cantidad y valor
 * corregidos. Disponible objetivo = cantidad corregida − vendido
 * del lote (suelo 0): lo ya vendido no vuelve a la existencia.
 * Antes el disponible quedaba = cantidad entera ignorando lo
 * vendido y ajustarStockObjetivo consumía lotes ajenos sin
 * lotesUsados ni costo para compensar (sobrante +10 vendido 6,
 * corregir +7: su lote debe quedar con 1 disponible, sin tocar
 * ningún otro). El inicial es max(cantidad, vendido) — vendida ≤
 * inicial, como exige la validación de sync — y el costo se ajusta
 * para que inicial × costo (lo que leen sobrantes y libro) sea el
 * valor corregido. Si la cantidad corregida queda por debajo de lo
 * vendido, el resto que falta quitar lo consume
 * ajustarStockObjetivo y queda registrado en lotesUsados.
 */
function fijarLoteSobrante(
  t: TrabajoLotes,
  ajusteId: string,
  datos: { productoId: string; productoNombre: string; productoUnidad?: string | undefined; fecha: string },
  cantidad: number,
  valor: number,
  loteIdPreferido?: string
): Lote {
  const existente = loteOrigen(t.lotes, ajusteId);
  const vendida = existente ? n(existente.cantidadVendida) : 0;
  const inicial = q(Math.max(cantidad, vendida));
  // Sin redondear a 4 decimales: inicial × costo debe dar el valor
  // exacto que leen sobrantes y libro (1,3333 × 6 = 7,9998 ≠ 8).
  const costo = inicial > 0 ? valor / inicial : 0;
  const lote: Lote = {
    ...(existente || {}),
    id: existente?.id || loteIdPreferido || genId('l'),
    compraId: 'aj-' + ajusteId,
    productoId: datos.productoId,
    productoNombre: datos.productoNombre,
    productoUnidad: datos.productoUnidad || existente?.productoUnidad || '',
    cantidadInicial: inicial,
    cantidadVendida: vendida,
    costo,
    fecha: existente?.fecha || datos.fecha,
  };
  return tocar(t, lote);
}

/** Quita el lote origen de un sobrante que dejó de serlo. */
function quitarLoteSobrante(t: TrabajoLotes, ajusteId: string): void {
  const lote = loteOrigen(t.lotes, ajusteId);
  if (!lote) return;
  if (n(lote.cantidadVendida) > 0) {
    // Ya se vendió parte: el lote no se borra (las ventas lo
    // referencian); se neutraliza para que no aporte existencia ni
    // valor de sobrante (inicial = vendido, costo 0).
    tocar(t, { ...lote, cantidadInicial: n(lote.cantidadVendida), costo: 0 });
  } else {
    borrarLote(t, lote.id);
  }
}

export const useAjustesStore = defineStore('ajustes', () => {
  // ===== STORES DEPENDIENTES =====
  const configStore = useConfigStore();

  // ===== ESTADO =====
  const ajustes = ref<Ajuste[]>([]);

  const cargas = crearRegistroCargas({ ajustes: cargarAjustes });

  // ===== GETTERS =====

  /**
   * Ajustes ordenados por fecha (más reciente primero). Las filas
   * compensatorias de período cerrado (`corrigeA`) no se listan como
   * ajuste suelto: se muestran como rastro bajo el original.
   */
  const ajustesOrdenados = computed(() => {
    return ordenarPorFecha(
      ajustes.value.filter((a) => !a.corrigeA),
      (a) => a.fecha
    );
  });

  /**
   * Ajustes recientes (últimos 20). La lista completa queda en
   * `ajustesOrdenados` para el «Ver más» del historial.
   */
  const ajustesRecientes = computed(() => {
    return ajustesOrdenados.value.slice(0, 20);
  });

  /**
   * Mermas del período actual: ajustes de salida (cantidad < 0)
   * desde periodoInicio, valoradas a costoPerdida. Incluye el
   * compensatorio de período cerrado fechado hoy: así la ganancia
   * del período actual absorbe la corrección.
   */
  const mermasPeriodo = computed(() => {
    if (!cargas.ajustes.cargado.value && ajustes.value.length === 0) {
      const a = agregadoVigente(configStore.periodoInicio);
      if (a) return a.ajustes.mermasPeriodo;
      if (agregadosArranque.value) return 0;
    }
    const enPeriodoActual = crearEnPeriodo(configStore.periodoInicio);
    return m(
      ajustes.value
        .filter((a) => n(a.cantidad) < 0 && enPeriodoActual(a.fecha))
        .reduce((s, a) => s + n(a.costoPerdida), 0)
    );
  });

  // ===== CARGA Y RECONCILIACIÓN =====

  /**
   * Carga los ajustes desde IndexedDB y reconcilia compensatorios
   * de período cerrado (diseño §2.3): si dos teléfonos corrigieron el
   * mismo ajuste en direcciones opuestas antes de sincronizar, gana
   * un compensatorio pero el lote del perdedor puede sobrevivir.
   * - Compensatorio con cantidad ≤ 0 y lote `aj-<compId>` presente:
   *   ese lote es huérfano y se borra si no se vendió nada de él
   *   (con su lápida, para que el borrado viaje y no resucite); con
   *   ventas encima se neutraliza, sin borrarlo ni inventar stock.
   * - Compensatorio con cantidad > 0 sin lote: el lote se repone.
   *   Si el lote existe no se toca su disponible: baja al vender y
   *   reponer lo vendido inventaba existencia en cada carga.
   * El consumo de lotes del perdedor no se puede distinguir de una
   * venta vieja: ese subcaso queda como riesgo residual visible en
   * el historial y reparable corrigiendo de nuevo.
   */
  async function cargarAjustes() {
    try {
      ajustes.value = await db.ajustes.toArray();
      cargas.ajustes.marcarCargado();
      await reconciliarCompensatorios().catch((e) => Log.warn('ajustes: reconciliación de compensatorios', e));
    } catch (e) {
      console.error('Error cargando ajustes:', e);
      throw e;
    }
  }

  async function reconciliarCompensatorios(): Promise<void> {
    const compensatorios = ajustes.value.filter((a) => a.corrigeA);
    if (compensatorios.length === 0) return;
    let cambio = false;
    await db.transaction('rw', db.ajustes, db.lotes, db.cambios, async () => {
      const lotes = await db.lotes.toArray();
      const t = nuevoTrabajo(lotes);
      for (const comp of compensatorios) {
        const lote = loteOrigen(t.lotes, comp.id);
        if (n(comp.cantidad) <= 0) {
          // Huérfano: se borra solo si no se vendió nada de él. Con
          // ventas encima no se borra (las ventas lo referencian) ni
          // se inventa existencia: se neutraliza como
          // quitarLoteSobrante (inicial = vendido, costo 0).
          if (lote && n(lote.cantidadVendida) === 0) {
            borrarLote(t, lote.id);
            cambio = true;
          } else if (lote && (disponible(lote) !== 0 || n(lote.costo) !== 0)) {
            tocar(t, { ...lote, cantidadInicial: n(lote.cantidadVendida), costo: 0 });
            cambio = true;
          }
          continue;
        }
        // cantidad > 0: el lote debe existir. Si existe NO se ajusta
        // su disponible: baja al vender y «reponer» lo vendido en
        // cada carga inventaba stock y valor (14→16, 60→80).
        if (!lote) {
          const original = ajustes.value.find((a) => a.id === comp.corrigeA);
          // Valor de ESTE compensatorio: aporte efectivo total menos
          // el original y los demás compensatorios (puede haber uno
          // por período; el total ya no es de esta fila sola).
          let valorComp = 0;
          if (original) {
            const ef = efectivoAjuste(original, ajustes.value, lotes);
            const aporteOtros = compensatorios
              .filter((c) => c.corrigeA === original.id && c.id !== comp.id)
              .reduce((s, c) => s + contribucion(n(c.cantidad), valorFila(c, lotes)), 0);
            valorComp = Math.max(
              0,
              contribucion(ef.cantidad, ef.valor) -
                contribucion(n(original.cantidad), valorFila(original, lotes)) -
                aporteOtros
            );
          }
          fijarLoteSobrante(
            t,
            comp.id,
            {
              productoId: comp.productoId,
              productoNombre: comp.productoNombre,
              fecha: comp.fecha,
            },
            n(comp.cantidad),
            valorComp,
            'lote-' + comp.id
          );
          cambio = true;
        }
      }
      await escribirTrabajo(t);
    });
    if (cambio) {
      // Existencia y libro deben reflejar la reconciliación.
      await recargarStoresRefs(
        compensatorios.map((c) => ({ tabla: 'ajustes', id: c.id })),
        'ajustes',
        'lotes',
        'asientos'
      ).catch((e) => Log.warn('ajustes: recarga tras reconciliar', e));
      ajustes.value = await db.ajustes.toArray();
    }
  }

  /** Escribe los lotes tocados/borrados del trabajo (dentro de la transacción). */
  async function escribirTrabajo(t: TrabajoLotes): Promise<void> {
    for (const lote of t.tocados.values()) await P(db.lotes, lote);
    for (const id of t.borrados) await db.lotes.delete(id);
  }

  /**
   * E3 (lote C2): lanza si la fecha pertenece a un período cerrado.
   * Registrar un ajuste nuevo se fecha «ahora»: si «ahora» cae en un
   * período cerrado (período avanzado o reloj), no se registra.
   * Corregir un ajuste viejo sí tiene salida (compensatorio hoy).
   */
  function assertFechaEnPeriodo(fecha: string) {
    assertFechaEnPeriodoActual(fecha, configStore.periodoInicio);
  }

  // ===== REGISTRAR (movido desde MermaAjuste.vue, §5.5) =====

  /**
   * Registra un ajuste nuevo con la misma maquinaria que corregir.
   * `cantidad` va con signo (− quita, + añade); `costoUnitario` solo
   * aplica al añadir (sobrante). Revalida período y existencia
   * contra la BD fresca dentro de la transacción.
   *
   * Conteo guiado (frente 44): con `id` determinista
   * (`ajc-<sesionId>-<productoId>`) el registro es idempotente de
   * verdad, no solo de id: dentro de la transacción, si el ajuste ya
   * existe se salta el efecto entero (reanudar tras un apagón,
   * aplicar dos veces o que el ajuste llegue por sync antes de
   * reanudar da el mismo resultado, una sola vez). Única reparación:
   * sobrante cuyo ajuste existe pero cuyo lote no (llegó uno sin el
   * otro por sync) crea el lote determinista `loteId` y nada más.
   * `conteoId/esperado/contado` quedan en la fila y viajan con ella.
   */
  async function registrarAjuste(datos: {
    productoId: string;
    productoNombre: string;
    productoUnidad?: string | undefined;
    cantidad: number;
    motivo: string;
    costoUnitario?: number | null;
    id?: string;
    loteId?: string;
    conteoId?: string;
    esperado?: number | undefined;
    contado?: number | undefined;
  }): Promise<ResultadoRegistrarAjuste> {
    const cant = q(datos.cantidad);
    if (!datos.productoId) throw new Error('Selecciona producto');
    if (!Number.isFinite(datos.cantidad) || cant === 0) {
      throw new Error('Cantidad no puede ser 0 (ni infinita)');
    }
    const ahora = new Date().toISOString();
    assertFechaEnPeriodo(ahora);
    if (cant > 0) {
      const cs = n(datos.costoUnitario);
      if (!Number.isFinite(datos.costoUnitario) || cs < 0) throw new Error('Costo inválido');
    }
    const motivo = datos.motivo || (cant > 0 ? 'sobrante' : 'merma');
    // Diario de intención (7.12) solo para el ajuste manual: el conteo
    // ya trae id determinista. Apagón tras confirmar + reintento con
    // la misma huella reutiliza el id y la barrera de abajo devuelve
    // el ajuste guardado sin consumir FIFO otra vez.
    const intencion = datos.id
      ? null
      : prepararIntencion({
          clave: claveIntencion('ajuste'),
          tipo: 'ajuste',
          huella: huellaDe([datos.productoId, cant, motivo, datos.costoUnitario ?? null]),
          resumen:
            cant < 0
              ? 'la merma de ' + (datos.productoNombre || 'un producto')
              : 'el sobrante de ' + (datos.productoNombre || 'un producto'),
          prefijoId: 'a',
        });
    const ajuste: Ajuste = {
      id: datos.id || intencion?.id || genId('a'),
      fecha: ahora,
      productoId: datos.productoId,
      productoNombre: datos.productoNombre || '',
      cantidad: cant,
      motivo,
      costoPerdida: 0,
      ...(datos.conteoId ? { conteoId: datos.conteoId } : {}),
      ...(datos.esperado !== undefined ? { esperado: q(datos.esperado) } : {}),
      ...(datos.contado !== undefined ? { contado: q(datos.contado) } : {}),
    };
    let costoPerdida = 0;
    let yaExistia = false;
    let ajusteFinal = ajuste;
    await db.transaction('rw', db.ajustes, db.lotes, db.cambios, async () => {
      // Barrera en la escritura: el período pudo avanzar entre la
      // confirmación y la transacción.
      assertFechaEnPeriodo(new Date().toISOString());
      const lotes = await db.lotes.where('productoId').equals(datos.productoId).toArray();
      const t = nuevoTrabajo(lotes);
      if (datos.id || intencion?.reutilizada) {
        const previo = await db.ajustes.get(ajuste.id);
        if (previo) {
          if (previo.productoId !== datos.productoId) {
            throw new Error('Ese ajuste ya existe para otro producto. Revisa el conteo e inténtalo de nuevo.');
          }
          yaExistia = true;
          ajusteFinal = previo;
          costoPerdida = n(previo.costoPerdida);
          // Reparación de sync parcial: sobrante sin su lote. Se crea
          // solo el lote (determinista); el ajuste no se reescribe.
          if (n(previo.cantidad) > 0 && !loteOrigen(t.lotes, previo.id)) {
            fijarLoteSobrante(
              t,
              previo.id,
              {
                productoId: previo.productoId,
                productoNombre: previo.productoNombre,
                productoUnidad: datos.productoUnidad,
                fecha: previo.fecha,
              },
              n(previo.cantidad),
              m(n(previo.cantidad) * n(datos.costoUnitario)),
              datos.loteId
            );
            await escribirTrabajo(t);
          }
          return;
        }
      }
      if (cant < 0) {
        const { usos, costoTotal } = consumir(t, datos.productoId, Math.abs(cant), datos.productoNombre);
        ajuste.costoPerdida = costoTotal;
        ajuste.lotesUsados = usos;
        costoPerdida = costoTotal;
      } else {
        fijarLoteSobrante(
          t,
          ajuste.id,
          {
            productoId: datos.productoId,
            productoNombre: datos.productoNombre,
            productoUnidad: datos.productoUnidad,
            fecha: ahora,
          },
          cant,
          m(cant * n(datos.costoUnitario)),
          datos.loteId
        );
      }
      await P(db.ajustes, ajuste);
      await escribirTrabajo(t);
    });
    // Best-effort: el ajuste ya está guardado; si la regeneración de
    // asientos falla, el reintento no debe consumir el FIFO otra vez.
    await recargarStoresRefs([{ tabla: 'ajustes', id: ajusteFinal.id }], 'ajustes', 'lotes', 'asientos').catch((e) =>
      console.warn('ajuste: no se pudieron regenerar los asientos (el ajuste ya está guardado)', e)
    );
    if (intencion) limpiarIntencion(claveIntencion('ajuste'), intencion.id);
    return { ajuste: ajusteFinal, costoPerdida, yaExistia };
  }

  // ===== CORREGIR =====

  /**
   * Corrige un ajuste/merma a la cantidad buena (con signo; 0 =
   * anular). `costoUnitario` aplica si la cantidad buena añade
   * existencia; si viene null se usa el costo precargado del ajuste.
   * Doble toque: si ya vale eso, no-op sin rastro nuevo.
   */
  async function corregirAjuste(
    ajusteId: string,
    cantidadNueva: number,
    costoUnitario: number | null,
    motivo: string
  ): Promise<ResultadoCorregirAjuste> {
    if (!Number.isFinite(cantidadNueva)) {
      throw new Error('Escribe la cantidad correcta, 0 o más.');
    }
    if (costoUnitario !== null && (!Number.isFinite(costoUnitario) || costoUnitario < 0)) {
      throw new Error('Costo inválido: debe ser 0 o mayor');
    }
    const despuesCantidad = q(cantidadNueva);
    const motivoFinal = (motivo || '').trim().slice(0, MOTIVO_CORRECCION_MAX) || MOTIVO_CORRECCION_PRESELECCIONADO;
    const ahora = new Date().toISOString();
    // Época del original para el aporteGanancia del compensatorio:
    // se lee antes de la transacción (cierres no va en su alcance).
    const cierresPrevios = await db.cierres.toArray().catch(() => [] as Cierre[]);
    let resultado: ResultadoCorregirAjuste | null = null;
    const refs: RefAfectado[] = [{ tabla: 'ajustes', id: ajusteId }];

    await db.transaction('rw', db.ajustes, db.lotes, db.cambios, async () => {
      const original = await db.ajustes.get(ajusteId);
      if (!original) throw new Error('Ese ajuste ya no existe. Revisa el historial e inténtalo de nuevo.');
      if (original.corrigeA) {
        throw new Error('Ese registro es la corrección de otro ajuste: corrige el ajuste original.');
      }
      const todos = await db.ajustes.toArray();
      const lotes = await db.lotes.where('productoId').equals(original.productoId).toArray();
      const t = nuevoTrabajo(lotes);
      const antes = efectivoAjuste(original, todos, lotes);
      const costoUnit =
        despuesCantidad > 0
          ? costoUnitario !== null
            ? m(costoUnitario)
            : costoUnitarioAjuste(original, todos, lotes)
          : null;
      const despuesValor = despuesCantidad > 0 ? m(despuesCantidad * (costoUnit as number)) : 0; // merma: se calcula al consumir
      const periodoCerrado = fechaEnPeriodoCerrado(original.fecha, configStore.periodoInicio);
      const previos = todos.filter((a) => a.corrigeA === original.id);
      // Con compensatorios ya creados se sigue por compensatorio
      // aunque la fecha del original caiga en el período actual
      // (período movido o sync): corregir en la fila duplicaría.
      const usarCompensatorio = periodoCerrado || previos.length > 0;
      const quedan = stockDe(t.lotes, original.productoId);

      // No-op: ya vale eso (doble toque o misma corrección en el otro
      // teléfono ya sincronizada). En sobrante también manda el
      // costo. Pero antes de darlo por bueno se verifica el
      // compensatorio/lote contra lo que la fila implica: si el
      // ganador LWW fue otro, se reescribe sin rastro nuevo (como el
      // espejo del abono con espejoOk).
      const mismoValor = despuesCantidad <= 0 || Math.abs(despuesValor - antes.valor) <= 1e-9;
      if (despuesCantidad === antes.cantidad && mismoValor) {
        const reparado = await repararDesajuste(
          t,
          original,
          todos,
          antes,
          ahora,
          refs,
          usarCompensatorio,
          cierresPrevios
        );
        if (reparado) await escribirTrabajo(t);
        resultado = {
          sinCambio: true,
          ajuste: original,
          antesCantidad: antes.cantidad,
          despuesCantidad: reparado ? reparado.cantidad : despuesCantidad,
          antesValor: antes.valor,
          despuesValor: reparado ? reparado.valor : antes.valor,
          stockDespues: stockDe(t.lotes, original.productoId),
          periodoCerrado,
        };
        return;
      }

      const delta = q(despuesCantidad - antes.cantidad);
      if (delta < 0 && Math.abs(delta) > quedan + 1e-9) {
        throw new Error(
          mensajeSinStock(
            original.productoNombre,
            Math.max(0, quedan),
            Math.abs(delta),
            describirTope(q(antes.cantidad - Math.max(0, quedan)))
          )
        );
      }

      let valorFinal = despuesValor;
      if (!usarCompensatorio) {
        valorFinal = corregirEnSuFila(t, original, antes, despuesCantidad, costoUnit, ahora);
        const resto = ajustarStockObjetivo(t, original, q(quedan + delta));
        const correccion: CorreccionAjuste = {
          id: genId('corr'),
          fecha: ahora,
          motivo: motivoFinal,
          antesCantidad: antes.cantidad,
          despuesCantidad,
          antesValor: antes.valor,
          despuesValor: valorFinal,
        };
        const usosFila =
          despuesCantidad > 0
            ? resto.length > 0
              ? resto
              : undefined
            : [...((t as TrabajoConUsos).usosFinales || []), ...resto];
        const fila: Ajuste = {
          ...original,
          cantidad: despuesCantidad,
          costoPerdida: despuesCantidad < 0 ? valorFinal : 0,
          lotesUsados: usosFila && usosFila.length > 0 ? usosFila : undefined,
          correcciones: [...correccionesDe(original), correccion],
          anulado: despuesCantidad === 0 ? true : undefined,
        };
        await P(db.ajustes, fila);
        await escribirTrabajo(t);
        resultado = {
          sinCambio: false,
          ajuste: fila,
          antesCantidad: antes.cantidad,
          despuesCantidad,
          antesValor: antes.valor,
          despuesValor: valorFinal,
          stockDespues: stockDe(t.lotes, original.productoId),
          periodoCerrado,
        };
        return;
      }

      // Período cerrado (o compensatorios previos): compensatorio
      // del período actual fechado hoy, delta desde lo ya compensado.
      valorFinal = await corregirPeriodoCerrado(
        t,
        original,
        todos,
        despuesCantidad,
        costoUnit,
        ahora,
        refs,
        q(quedan + delta),
        cierresPrevios
      );
      const correccion: CorreccionAjuste = {
        id: genId('corr'),
        fecha: ahora,
        motivo: motivoFinal,
        antesCantidad: antes.cantidad,
        despuesCantidad,
        antesValor: antes.valor,
        despuesValor: valorFinal,
        compensatorioId: idAjusteCompensatorio(original.id, configStore.periodoInicio),
      };
      const fila: Ajuste = {
        ...original,
        correcciones: [...correccionesDe(original), correccion],
        anulado: despuesCantidad === 0 ? true : undefined,
      };
      await P(db.ajustes, fila);
      await escribirTrabajo(t);
      resultado = {
        sinCambio: false,
        ajuste: fila,
        antesCantidad: antes.cantidad,
        despuesCantidad,
        antesValor: antes.valor,
        despuesValor: valorFinal,
        stockDespues: stockDe(t.lotes, original.productoId),
        periodoCerrado,
      };
    });

    const r = resultado as unknown as ResultadoCorregirAjuste;
    if (!r.sinCambio || refs.length > 1) {
      await recargarStoresRefs(refs, 'ajustes', 'lotes', 'asientos').catch((e) =>
        console.warn('corregir ajuste: no se pudieron regenerar los asientos (la corrección ya está guardada)', e)
      );
    }
    return r;
  }

  /**
   * No-op que repara desajuste de sync: la fila (original + rastro)
   * implica una cantidad/valor efectivos; si el compensatorio o el
   * lote ganador LWW no coincide, se reescribe el del período actual
   * (o el lote) sin rastro nuevo. Devuelve la cantidad/valor que la
   * fila implica si reparó algo, o null si ya cuadraba.
   */
  async function repararDesajuste(
    t: TrabajoLotes,
    original: Ajuste,
    todos: Ajuste[],
    antes: { cantidad: number; valor: number },
    ahora: string,
    refs: RefAfectado[],
    usarCompensatorio: boolean,
    cierresPrevios: Cierre[] = []
  ): Promise<{ cantidad: number; valor: number } | null> {
    const rastro = correccionesDe(original);
    const ultima = rastro[rastro.length - 1];
    if (usarCompensatorio) {
      // Lo que la fila implica: el después del último rastro; sin
      // rastro, el original tal cual (compensatorio implicado 0).
      const objetivoCantidad = ultima ? q(n(ultima.despuesCantidad)) : q(n(original.cantidad));
      const objetivoValor = ultima ? m(Math.max(0, n(ultima.despuesValor))) : valorFila(original, t.lotes);
      const previos = todos.filter((a) => a.corrigeA === original.id);
      const cantidadComps = q(previos.reduce((s, c) => s + n(c.cantidad), 0));
      const aporteComps = m(previos.reduce((s, c) => s + contribucion(n(c.cantidad), valorFila(c, t.lotes)), 0));
      const aporteImplicado = m(
        contribucion(objetivoCantidad, objetivoValor) - contribucion(n(original.cantidad), valorFila(original, t.lotes))
      );
      if (
        q(n(original.cantidad) + cantidadComps) === objetivoCantidad &&
        Math.abs(aporteComps - aporteImplicado) <= 1e-9
      ) {
        return null;
      }
      const quedan = stockDe(t.lotes, original.productoId);
      const delta = q(objetivoCantidad - antes.cantidad);
      if (delta < 0 && Math.abs(delta) > quedan + 1e-9) {
        throw new Error(
          mensajeSinStock(
            original.productoNombre,
            Math.max(0, quedan),
            Math.abs(delta),
            describirTope(q(antes.cantidad - Math.max(0, quedan)))
          )
        );
      }
      const costoUnit =
        objetivoCantidad > 0 && objetivoValor > 0
          ? m(objetivoValor / objetivoCantidad)
          : objetivoCantidad > 0
            ? 0
            : null;
      const valorFinal = await corregirPeriodoCerrado(
        t,
        original,
        todos,
        objetivoCantidad,
        costoUnit,
        ahora,
        refs,
        q(quedan + delta),
        cierresPrevios
      );
      return { cantidad: objetivoCantidad, valor: valorFinal };
    }
    // En su fila: el lote del sobrante debe reflejar cantidad/valor.
    if (antes.cantidad > 0) {
      const lote = loteOrigen(t.lotes, original.id);
      const vendida = lote ? n(lote.cantidadVendida) : 0;
      const inicialObjetivo = q(Math.max(antes.cantidad, vendida));
      const cuadra =
        lote &&
        q(n(lote.cantidadInicial)) === inicialObjetivo &&
        Math.abs(m(n(lote.cantidadInicial) * n(lote.costo)) - antes.valor) <= 1e-9;
      if (cuadra) return null;
      // Restaurar el resto registrado antes de fijar, como al
      // corregir; el resto nuevo se registra en la fila sin rastro.
      const restoPrevio = Array.isArray(original.lotesUsados) ? original.lotesUsados : [];
      if (restoPrevio.length > 0) restaurar(t, restoPrevio);
      const quedan = stockDe(t.lotes, original.productoId);
      const loteActual = loteOrigen(t.lotes, original.id);
      const dispActual = loteActual ? disponible(loteActual) : 0;
      const dispObjetivo = q(Math.max(0, antes.cantidad - vendida));
      const restoCorrecto = q(Math.max(0, vendida - antes.cantidad));
      fijarLoteSobrante(
        t,
        original.id,
        { productoId: original.productoId, productoNombre: original.productoNombre, fecha: ahora },
        antes.cantidad,
        antes.valor
      );
      // La existencia correcta sale de cambiar el disponible del
      // lote ganador por el objetivo y consumir el resto si lo
      // vendido supera la cantidad; no de volver al stock de antes.
      const resto = ajustarStockObjetivo(t, original, q(quedan - dispActual + dispObjetivo - restoCorrecto));
      await P(db.ajustes, {
        ...original,
        lotesUsados: resto.length > 0 ? resto : undefined,
      });
      refs.push({ tabla: 'ajustes', id: original.id });
      return { cantidad: antes.cantidad, valor: antes.valor };
    }
    if (antes.cantidad <= 0) {
      const lote = loteOrigen(t.lotes, original.id);
      if (lote && (disponible(lote) > 0 || m(n(lote.cantidadInicial) * n(lote.costo)) > 0)) {
        quitarLoteSobrante(t, original.id);
        refs.push({ tabla: 'ajustes', id: original.id });
        return { cantidad: antes.cantidad, valor: antes.valor };
      }
    }
    return null;
  }

  /**
   * Deja la existencia exactamente en el objetivo (stock de antes +
   * delta). Si sobra (p. ej. la cantidad corregida quedó por debajo
   * de lo ya vendido del lote sobrante), el resto se consume por
   * FIFO y se devuelve como usos para registrarlo en lotesUsados
   * (nunca consumir lotes ajenos sin rastro ni costo); si falta,
   * algo cambió bajo los pies y se deshace todo.
   */
  function ajustarStockObjetivo(t: TrabajoLotes, original: Ajuste, objetivo: number): LoteUsado[] {
    const exceso = q(stockDe(t.lotes, original.productoId) - objetivo);
    if (exceso > 1e-9) return consumir(t, original.productoId, exceso, original.productoNombre).usos;
    if (exceso < -1e-9) throw new Error(MENSAJE_LOTE_CAMBIO);
    return [];
  }

  /** Trabajo con los usos finales de la fila corregida en su sitio. */
  interface TrabajoConUsos extends TrabajoLotes {
    usosFinales?: LoteUsado[] | undefined;
  }

  /**
   * Período actual: ajusta los lotes por el delta y devuelve el
   * valor final (pérdida si queda merma, valor del lote si sobrante).
   * Deja en `t.usosFinales` el `lotesUsados` que debe guardar la fila.
   */
  function corregirEnSuFila(
    t: TrabajoConUsos,
    original: Ajuste,
    antes: { cantidad: number; valor: number },
    despuesCantidad: number,
    costoUnit: number | null,
    ahora: string
  ): number {
    const delta = q(despuesCantidad - antes.cantidad);
    const datosLote = {
      productoId: original.productoId,
      productoNombre: original.productoNombre,
      fecha: ahora,
    };

    if (despuesCantidad > 0) {
      // Queda sobrante. Primero se deshace el efecto anterior que no
      // sea el propio lote sobrante: si era merma, se restauran sus
      // lotes; el sobrante nuevo entra por su lote `aj-<id>`.
      if (antes.cantidad < 0) {
        const usos = Array.isArray(original.lotesUsados) ? original.lotesUsados : [];
        const totalUsado = q(usos.reduce((s, u) => s + n(u.cantidad), 0));
        if (totalUsado > 0) {
          restaurar(t, usos);
        } else if (Math.abs(antes.cantidad) > 0) {
          // Merma vieja sin lotesUsados: la existencia que quitó se
          // devuelve como lote a costo promedio (valor antes /
          // cantidad), para que la existencia cuadre.
          const costoProm = antes.valor > 0 ? m(antes.valor / Math.abs(antes.cantidad)) : 0;
          tocar(t, {
            id: 'lote-dev-' + original.id,
            compraId: 'dev-' + original.id,
            productoId: original.productoId,
            productoNombre: original.productoNombre,
            cantidadInicial: Math.abs(antes.cantidad),
            cantidadVendida: 0,
            costo: costoProm,
            fecha: ahora,
          });
        }
      } else if (antes.cantidad > 0) {
        // Era sobrante: si la cantidad anterior quedó por debajo de
        // lo vendido, el resto consumido de otros lotes quedó en
        // lotesUsados; se restaura antes de fijar el lote y el
        // resto nuevo (si lo hay) lo registra ajustarStockObjetivo.
        const restoPrevio = Array.isArray(original.lotesUsados) ? original.lotesUsados : [];
        if (restoPrevio.length > 0) restaurar(t, restoPrevio);
      } else if (antes.cantidad === 0) {
        // Anulado que venía de un sobrante: al anular se consumió
        // existencia (su lote y el resto por FIFO) y esos usos
        // quedaron en la fila; revivir los restaura. Si venía de una
        // merma, al anular ya se restauró y no hay nada que deshacer.
        const rastro = correccionesDe(original);
        const ultima = rastro[rastro.length - 1];
        const usos = Array.isArray(original.lotesUsados) ? original.lotesUsados : [];
        if (ultima && n(ultima.antesCantidad) > 0 && usos.length > 0) restaurar(t, usos);
      }
      const valor = m(despuesCantidad * (costoUnit as number));
      fijarLoteSobrante(t, original.id, datosLote, despuesCantidad, valor);
      t.usosFinales = undefined;
      return valor;
    }

    // Queda merma o anulado.
    if (antes.cantidad > 0) {
      // Era sobrante: su lote deja de aportar. Lo disponible se
      // consume de él primero; si ya se vendió parte y hay que
      // quitar más de lo disponible, el resto sale por FIFO.
      const lote = loteOrigen(t.lotes, original.id);
      const disp = lote ? disponible(lote) : 0;
      const aQuitar = q(antes.cantidad - despuesCantidad); // > 0
      if (lote && disp > 0) {
        const deSuLote = Math.min(disp, aQuitar);
        tocar(t, { ...lote, cantidadVendida: q(n(lote.cantidadVendida) + deSuLote) });
      }
      const resto = q(aQuitar - Math.min(disp, aQuitar));
      let usosResto: LoteUsado[] = [];
      if (resto > 0) {
        usosResto = consumir(t, original.productoId, resto, original.productoNombre).usos;
      }
      // Usos totales de la corrección (su lote + resto FIFO): quedan
      // en la fila para poder revivir o volver a sobrante sin perder
      // qué existencia se consumió.
      const deSuLote = Math.min(disp, aQuitar);
      const restoPrevio = Array.isArray(original.lotesUsados) ? original.lotesUsados : [];
      const usosTotales: LoteUsado[] = [
        ...restoPrevio,
        ...(lote && deSuLote > 0 ? [{ loteId: lote.id, cantidad: deSuLote, costo: n(lote.costo) }] : []),
        ...usosResto,
      ];
      quitarLoteSobrante(t, original.id);
      t.usosFinales = usosTotales.length > 0 ? usosTotales : undefined;
      if (despuesCantidad === 0) return 0;
      // Pérdida final: la merma corregida sale de otros lotes (el
      // sobrante nunca existió); su costo es la cola del consumo
      // FIFO del resto, no todo el resto (que también repone lo que
      // el sobrante ya había vendido).
      return costoCola(usosResto, Math.abs(despuesCantidad));
    }

    // Era merma o anulado y queda merma o anulado: delta sobre los
    // lotes usados originales.
    const usosAntes: LoteUsado[] = Array.isArray(original.lotesUsados)
      ? original.lotesUsados.map((u) => ({ ...u }))
      : [];
    if (delta > 0) {
      // Devuelve existencia: restaurar desde los lotes usados, del
      // último al primero, hasta el delta.
      let falta = delta;
      const usosFinales: LoteUsado[] = [];
      const restaurados: LoteUsado[] = [];
      for (let i = usosAntes.length - 1; i >= 0; i--) {
        const u = usosAntes[i];
        if (!u) continue;
        if (falta > 0) {
          const devuelve = Math.min(n(u.cantidad), falta);
          restaurados.push({ loteId: u.loteId, cantidad: devuelve, costo: n(u.costo) });
          falta = q(falta - devuelve);
          const queda = q(n(u.cantidad) - devuelve);
          if (queda > 0) usosFinales.unshift({ loteId: u.loteId, cantidad: queda, costo: n(u.costo) });
        } else {
          usosFinales.unshift(u);
        }
      }
      if (restaurados.length > 0) restaurar(t, restaurados);
      if (falta > 0) {
        // La merma vieja no traía lotesUsados (o no alcanzan): el
        // resto entra como lote a costo promedio de la pérdida.
        const costoProm =
          antes.cantidad !== 0 && antes.valor > 0
            ? m(antes.valor / Math.abs(antes.cantidad))
            : costoUnit !== null
              ? costoUnit
              : 0;
        const loteDev = t.lotes.find((l) => l.id === 'lote-dev-' + original.id);
        if (loteDev) {
          tocar(t, { ...loteDev, cantidadInicial: q(n(loteDev.cantidadInicial) + falta), costo: costoProm });
        } else {
          tocar(t, {
            id: 'lote-dev-' + original.id,
            compraId: 'dev-' + original.id,
            productoId: original.productoId,
            productoNombre: original.productoNombre,
            cantidadInicial: falta,
            cantidadVendida: 0,
            costo: costoProm,
            fecha: ahora,
          });
        }
      }
      t.usosFinales = usosFinales.length > 0 ? usosFinales : undefined;
      if (despuesCantidad === 0) return 0;
      // Pérdida que queda: la de antes menos lo restaurado. Con usos
      // completos coincide con la suma de los usos finales; sin
      // lotesUsados (merma vieja) el resto restaurado vale a costo
      // promedio y la pérdida no cae a cero en silencio.
      const costoRestaurado = m(
        restaurados.reduce((sum, u) => sum + n(u.cantidad) * n(u.costo), 0) +
          falta * (antes.cantidad !== 0 && antes.valor > 0 ? antes.valor / Math.abs(antes.cantidad) : 0)
      );
      return m(Math.max(0, antes.valor - costoRestaurado));
    }
    if (delta < 0) {
      // Quita más: consumir FIFO el extra y sumarlo a los usados.
      const { usos, costoTotal } = consumir(t, original.productoId, Math.abs(delta), original.productoNombre);
      const usosFinales = [...usosAntes];
      for (const u of usos) {
        const previo = usosFinales.find((x) => x.loteId === u.loteId);
        if (previo) previo.cantidad = q(n(previo.cantidad) + n(u.cantidad));
        else usosFinales.push(u);
      }
      t.usosFinales = usosFinales;
      return m(antes.valor + costoTotal);
    }
    // delta 0 y queda merma: sin cambio de cantidad ya se cortó como
    // no-op antes; llegar aquí es defensivo.
    t.usosFinales = usosAntes.length > 0 ? usosAntes : undefined;
    return antes.valor;
  }

  /**
   * Período cerrado: deja el efecto en el compensatorio DEL PERÍODO
   * ACTUAL fechado hoy y devuelve el valor final efectivo.
   *
   * Base = original + compensatorios de períodos anteriores
   * (congelados, incluido el viejo sin sufijo): no se tocan ni se
   * refechan, porque la foto de su cierre ya los incluye. El
   * compensatorio actual (`corr-<id>-<periodoInicio>`) lleva solo el
   * delta desde esa base hasta la cantidad corregida, en cantidad y
   * en valor. Re-corregir en el mismo período deshace y recrea solo
   * el actual; re-corregir tras un cierre escribe el delta que falta
   * en el período nuevo (antes se recalculaba entero contra el
   * original y la ganancia disponible lo contaba dos veces).
   *
   * El valor final de una merma no se estima a promedio: sale del
   * consumo/restauración real de lotes contra el original (cola de
   * los lotes usados al devolver, FIFO al quitar más), igual que en
   * la misma fila. Se simula sobre una copia deshaciendo todos los
   * compensatorios para decidir el valor y si el delta único puede
   * llevarlo o hace falta el par reversión de la base + registro
   * corregido (cambio de costo con signo contrario).
   *
   * `objetivoStock` es la existencia final (antes + delta): el resto
   * que sobre al fijar lotes por debajo de lo vendido se consume
   * FIFO y queda en lotesUsados de la fila compensatoria positiva.
   */
  async function corregirPeriodoCerrado(
    t: TrabajoLotes,
    original: Ajuste,
    todos: Ajuste[],
    despuesCantidad: number,
    costoUnit: number | null,
    ahora: string,
    refs: RefAfectado[],
    objetivoStock: number,
    cierresPrevios: Cierre[] = []
  ): Promise<number> {
    const periodoInicio = configStore.periodoInicio;
    const idComp = idAjusteCompensatorio(original.id, periodoInicio);
    const idNuevo = idComp + '-nuevo';
    const previos = todos.filter((a) => a.corrigeA === original.id);
    const actuales = previos.filter((a) => a.id === idComp || a.id === idNuevo);
    const congelados = previos.filter((a) => a.id !== idComp && a.id !== idNuevo);
    const valorOriginal = valorFila(original, t.lotes);
    const aporteOriginal = contribucion(n(original.cantidad), valorOriginal);
    const baseCantidad = q(n(original.cantidad) + congelados.reduce((s, c) => s + n(c.cantidad), 0));
    const aporteBase = m(
      aporteOriginal + congelados.reduce((s, c) => s + contribucion(n(c.cantidad), valorFila(c, t.lotes)), 0)
    );
    const cantidadCompTotal = q(despuesCantidad - n(original.cantidad));
    const datosLote = {
      productoId: original.productoId,
      productoNombre: original.productoNombre,
      fecha: ahora,
    };
    // Lotes que aportan la base sobrante: primero el del original y
    // los de compensatorios congelados positivos, al consumir.
    const prioridadBase = [
      loteOrigen(t.lotes, original.id)?.id,
      ...congelados.filter((c) => n(c.cantidad) > 0).map((c) => loteOrigen(t.lotes, c.id)?.id),
    ].filter(Boolean) as string[];

    // Valor final según el consumo real contra el original,
    // simulado tras deshacer TODOS los compensatorios en una copia
    // (la base real no se toca; solo se valora).
    const sim = nuevoTrabajo(t.lotes);
    deshacerCompensatorios(sim, previos);
    let valorFinal: number;
    if (despuesCantidad > 0) {
      valorFinal = m(despuesCantidad * (costoUnit as number));
    } else if (despuesCantidad === 0) {
      valorFinal = 0;
    } else if (cantidadCompTotal > 0) {
      // Original era merma y se devuelve parte: la pérdida que queda
      // es la original menos el costo de la cola restaurada.
      const usos = Array.isArray(original.lotesUsados) ? original.lotesUsados : [];
      const totalUsado = q(usos.reduce((sum, u) => sum + n(u.cantidad), 0));
      let restaurado = costoCola(usos, Math.min(cantidadCompTotal, totalUsado));
      if (cantidadCompTotal > totalUsado && n(original.cantidad) !== 0) {
        // Merma vieja sin lotesUsados: promedio de la pérdida.
        restaurado = m(
          restaurado + ((cantidadCompTotal - totalUsado) * valorOriginal) / Math.abs(n(original.cantidad))
        );
      }
      valorFinal = m(Math.max(0, valorOriginal - restaurado));
    } else if (cantidadCompTotal < 0) {
      const loteOriginal = loteOrigen(sim.lotes, original.id);
      const { usos, costoTotal } = consumir(
        sim,
        original.productoId,
        Math.abs(cantidadCompTotal),
        original.productoNombre,
        loteOriginal?.id
      );
      valorFinal =
        n(original.cantidad) < 0 ? m(valorOriginal + costoTotal) : costoCola(usos, Math.abs(despuesCantidad));
    } else {
      valorFinal = valorOriginal;
    }
    const cantidadActual = q(despuesCantidad - baseCantidad);
    const aporteActual = m(contribucion(despuesCantidad, valorFinal) - aporteBase);
    // Aporte a la ganancia (frente 44): el sobrante ya no suma al
    // entrar, así que el compensatorio declara cuánto mueve la
    // ganancia de este período para que el acumulado quede en lo
    // corregido. La época manda: si el original cayó en un cierre
    // anterior al cambio, su sobrante sí sumó entonces y corregir
    // revierte contra eso; si cayó en un cierre nuevo (o aún no hay
    // cierre que lo cubra), el sobrante nunca sumó y su corrección
    // no inventa ni resta ganancia. La merma siempre restó.
    const msOriginal = fechaMs(original.fecha);
    const cierreQueLoCubre = cierresPrevios.filter(esCierreVigente).find((c) => {
      const rango = rangoMsCierre(c);
      return rango !== null && msOriginal >= rango.iniMs && msOriginal <= rango.finMs;
    });
    const sobranteSumaba = Boolean(cierreQueLoCubre && cierreQueLoCubre.sobrantesEnGanancia !== false);
    const aporteContado = (cantidad: number, valor: number): number =>
      cantidad < 0 ? m(-valor) : cantidad > 0 ? (sobranteSumaba ? m(valor) : 0) : 0;
    const aporteBaseContado = m(
      aporteContado(n(original.cantidad), valorOriginal) +
        congelados.reduce(
          (sum, c) =>
            sum +
            (typeof c.aporteGanancia === 'number'
              ? c.aporteGanancia
              : contribucion(n(c.cantidad), valorFila(c, t.lotes))),
          0
        )
    );
    const aporteGananciaTotal = m(aporteContado(despuesCantidad, valorFinal) - aporteBaseContado);
    // El delta único representa el valor si los signos coinciden (o
    // ambos son cero). Si no, reversión de la base + nuevo.
    const modoPar = !(
      (cantidadActual > 0 && aporteActual >= 0) ||
      (cantidadActual < 0 && aporteActual <= 0) ||
      (cantidadActual === 0 && aporteActual === 0)
    );

    // Deshacer solo los compensatorios del período actual.
    deshacerCompensatorios(t, actuales);

    const filaBase = (id: string, cantidad: number, aporteGanancia = 0): Ajuste => ({
      id,
      fecha: ahora,
      productoId: original.productoId,
      productoNombre: original.productoNombre,
      cantidad,
      motivo: 'error',
      costoPerdida: 0,
      corrigeA: original.id,
      aporteGanancia: m(aporteGanancia),
    });

    if (!modoPar) {
      const comp = filaBase(idComp, cantidadActual, aporteGananciaTotal);
      if (cantidadActual > 0) {
        fijarLoteSobrante(t, idComp, datosLote, cantidadActual, aporteActual, 'lote-' + idComp);
      } else if (cantidadActual < 0) {
        const { usos } = consumir(
          t,
          original.productoId,
          Math.abs(cantidadActual),
          original.productoNombre,
          prioridadBase
        );
        comp.lotesUsados = usos;
        comp.costoPerdida = m(-aporteActual);
      } else {
        quitarLoteSobrante(t, idComp);
      }
      const resto = ajustarStockObjetivo(t, original, objetivoStock);
      if (resto.length > 0 && cantidadActual > 0) comp.lotesUsados = resto;
      await P(db.ajustes, comp);
      refs.push({ tabla: 'ajustes', id: idComp });
      // Si antes hubo modo par en este período, la fila -nuevo queda
      // en cero (su lote ya se deshizo arriba).
      if (actuales.some((previo) => previo.id === idNuevo)) {
        await P(db.ajustes, filaBase(idNuevo, 0));
        quitarLoteSobrante(t, idNuevo);
        refs.push({ tabla: 'ajustes', id: idNuevo });
      }
      return valorFinal;
    }

    // Base con cantidad y valor de signos opuestos (solo por
    // desajuste LWW: una base correcta es un objetivo anterior y
    // sus signos coinciden): la reversión llevaría valor negativo,
    // que la validación rechaza. Par genérico que suma la misma
    // cantidad y el mismo aporte con filas válidas: la fila con el
    // aporte lleva el valor y la otra va a costo 0.
    if (baseCantidad * aporteBase < 0) {
      const comp = filaBase(idComp, 0, aporteGananciaTotal);
      const nuevo = filaBase(idNuevo, 0);
      if (aporteActual > 0) {
        const cantPos = cantidadActual > 0 ? cantidadActual : Math.max(1, Math.abs(cantidadActual));
        comp.cantidad = q(cantPos);
        fijarLoteSobrante(t, idComp, datosLote, comp.cantidad, aporteActual, 'lote-' + idComp);
        const cantNeg = q(cantPos - cantidadActual);
        nuevo.cantidad = q(-cantNeg);
        if (cantNeg > 0) {
          const loteComp = loteOrigen(t.lotes, idComp);
          nuevo.lotesUsados = consumir(t, original.productoId, cantNeg, original.productoNombre, loteComp?.id).usos;
        }
        nuevo.costoPerdida = 0;
      } else {
        const cantNeg = cantidadActual < 0 ? Math.abs(cantidadActual) : Math.max(1, cantidadActual);
        const cantPos = q(cantNeg + cantidadActual);
        nuevo.cantidad = cantPos;
        if (cantPos > 0) fijarLoteSobrante(t, idNuevo, datosLote, cantPos, 0, 'lote-' + idNuevo);
        comp.cantidad = q(-cantNeg);
        const loteNuevo = loteOrigen(t.lotes, idNuevo);
        comp.lotesUsados = consumir(t, original.productoId, cantNeg, original.productoNombre, loteNuevo?.id).usos;
        comp.costoPerdida = m(-aporteActual);
      }
      const resto = ajustarStockObjetivo(t, original, objetivoStock);
      if (resto.length > 0 && comp.cantidad > 0) comp.lotesUsados = resto;
      await P(db.ajustes, comp);
      refs.push({ tabla: 'ajustes', id: idComp });
      await P(db.ajustes, nuevo);
      refs.push({ tabla: 'ajustes', id: idNuevo });
      return valorFinal;
    }

    // Modo par: reversión de la base + registro corregido, cada fila
    // con su valor completo por los lectores (sobrante = lote,
    // merma = costoPerdida). Si la base añadía existencia, el
    // registro nuevo entra primero: revertir antes quitaría
    // existencia que el nuevo vuelve a poner y podría bloquear por
    // stock aunque el neto quepa.
    const reversion = filaBase(idComp, q(-baseCantidad), m(-aporteBaseContado));
    const nuevo = filaBase(idNuevo, despuesCantidad, aporteContado(despuesCantidad, valorFinal));
    const aplicarReversion = () => {
      if (reversion.cantidad > 0) {
        fijarLoteSobrante(t, idComp, datosLote, reversion.cantidad, m(-aporteBase), 'lote-' + idComp);
      } else if (reversion.cantidad < 0) {
        const loteNuevo = loteOrigen(t.lotes, idNuevo);
        const prioridad = [...prioridadBase, ...(loteNuevo ? [loteNuevo.id] : [])];
        const { usos } = consumir(
          t,
          original.productoId,
          Math.abs(reversion.cantidad),
          original.productoNombre,
          prioridad
        );
        reversion.lotesUsados = usos;
        reversion.costoPerdida = m(aporteBase);
      } else {
        quitarLoteSobrante(t, idComp);
      }
    };
    const aplicarNuevo = () => {
      if (despuesCantidad > 0) {
        fijarLoteSobrante(t, idNuevo, datosLote, despuesCantidad, valorFinal, 'lote-' + idNuevo);
      } else if (despuesCantidad < 0) {
        const { usos, costoTotal } = consumir(
          t,
          original.productoId,
          Math.abs(despuesCantidad),
          original.productoNombre
        );
        nuevo.lotesUsados = usos;
        nuevo.costoPerdida = costoTotal;
        valorFinal = costoTotal;
      } else {
        quitarLoteSobrante(t, idNuevo);
      }
    };
    if (baseCantidad > 0) {
      aplicarNuevo();
      aplicarReversion();
    } else {
      aplicarReversion();
      aplicarNuevo();
    }
    const resto = ajustarStockObjetivo(t, original, objetivoStock);
    if (resto.length > 0) {
      if (despuesCantidad > 0) nuevo.lotesUsados = resto;
      else if (reversion.cantidad > 0) reversion.lotesUsados = resto;
    }
    // aplicarNuevo pudo recalcular el valor de la merma al consumir:
    // el aporte declarado sale del valor final real.
    nuevo.aporteGanancia = aporteContado(despuesCantidad, valorFinal);
    await P(db.ajustes, reversion);
    refs.push({ tabla: 'ajustes', id: idComp });
    await P(db.ajustes, nuevo);
    refs.push({ tabla: 'ajustes', id: idNuevo });
    return valorFinal;
  }

  /** Deshace varios compensatorios: primero los que consumen. */
  function deshacerCompensatorios(t: TrabajoLotes, previos: Ajuste[]): void {
    for (const previo of previos.filter((a) => n(a.cantidad) < 0)) deshacerCompensatorio(t, previo);
    for (const previo of previos.filter((a) => n(a.cantidad) >= 0)) deshacerCompensatorio(t, previo);
  }

  /** Deshace el efecto en lotes de un compensatorio previo. */
  function deshacerCompensatorio(t: TrabajoLotes, previo: Ajuste): void {
    if (n(previo.cantidad) > 0) {
      // Resto registrado (cantidad por debajo de lo vendido): se
      // restaura lo consumido de otros lotes.
      const resto = Array.isArray(previo.lotesUsados) ? previo.lotesUsados : [];
      if (resto.length > 0) restaurar(t, resto);
      // Su lote deja de aportar lo disponible sin tocar lo vendido:
      // neutralizar (inicial = vendido) o borrar si no se vendió.
      // Consumir el disponible como «vendido» contaminaba el vendido
      // real y al recrear el lote se inventaba o faltaba existencia.
      quitarLoteSobrante(t, previo.id);
    } else if (n(previo.cantidad) < 0) {
      const usos = Array.isArray(previo.lotesUsados) ? previo.lotesUsados : [];
      if (usos.length > 0) restaurar(t, usos);
    }
  }

  // ===== EXPORTS =====
  return {
    ajustes,
    ajustesOrdenados,
    ajustesRecientes,
    mermasPeriodo,
    assertFechaEnPeriodo,
    cargarAjustes,
    registrarAjuste,
    corregirAjuste,
    reconciliarCompensatorios,
    cargado: cargas.ajustes.cargado,
    asegurarAjustes: cargas.ajustes.asegurar,
    cargas,
  };
});

export default useAjustesStore;

// Re-export para que el componente y los tests no importen rutas internas.
export { compraIdLoteCompensatorio };
