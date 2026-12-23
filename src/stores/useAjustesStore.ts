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
 *   en una fila compensatoria fechada hoy con id determinista
 *   `corr-<id>` (cantidad = delta contra el original), para que la
 *   ganancia del período actual absorba la corrección y el cierre
 *   viejo no se reescriba. Si el cambio de costo hace que ese delta
 *   no pueda llevar el valor correcto (el valor a registrar hoy tiene
 *   signo contrario al delta de cantidad, p. ej. corregir solo el
 *   costo de un sobrante cerrado), el compensatorio se parte en
 *   reversión del original (`corr-<id>`) + registro corregido
 *   (`corr-<id>-nuevo`), también deterministas y fechados hoy: es la
 *   única forma de que stock, ganancia y libro cuadren sin inventar
 *   ganancia ni dejar el error sin salida.
 * Sin migración Dexie, sin tablas nuevas y sin tocar SQL: los campos
 * del rastro son opcionales dentro de la fila y la versión anterior
 * lee los totales ya corregidos.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Ajuste, CorreccionAjuste, Lote, LoteUsado } from '../types';
import {
  MOTIVO_CORRECCION_MAX,
  MOTIVO_CORRECCION_PRESELECCIONADO,
  compraIdLoteCompensatorio,
  idAjusteCompensatorio,
  idLoteCompensatorio,
} from '../types/correcciones';
import { n, m, q } from '../utils/numero';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { fmtCant } from '../utils/formato';
import { db } from '../db';
import { crearEnPeriodo, ordenarPorFecha } from '../utils/fecha';
import { assertFechaEnPeriodoActual, fechaEnPeriodoCerrado } from '../utils/periodo';
import { compararLotesFIFO } from '../services/fifo';
import { useConfigStore } from './useConfigStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';
import { recargarStoresRefs } from './recarga';
import type { RefAfectado } from '../services/libroDiario';
import { Log } from '../services/logger';

/** Resultado de registrar un ajuste (para el toast del componente). */
export interface ResultadoRegistrarAjuste {
  ajuste: Ajuste;
  /** Pérdida a costo si fue merma; 0 si fue sobrante. */
  costoPerdida: number;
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
    if (q(n(ultima.despuesCantidad)) === cantidad) {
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
    const lote = loteOrigen(lotes, original.id) || loteOrigen(lotes, idAjusteCompensatorio(original.id));
    if (lote && n(lote.costo) >= 0 && ef.valor > 0) return m(ef.valor / ef.cantidad);
    if (lote) return m(n(lote.costo));
  }
  if (ef.cantidad !== 0 && ef.valor > 0) return m(ef.valor / Math.abs(ef.cantidad));
  return 0;
}

/** Mensaje simple de stock insuficiente, con la salida (diseño §3.2). */
function mensajeSinStock(nombre: string, quedan: number, quitaria: number): string {
  return (
    'Solo quedan ' +
    fmtCant(quedan) +
    ' en existencia de ' +
    (nombre || 'este producto') +
    ' y esta corrección quitaría ' +
    fmtCant(quitaria) +
    '. Si parte ya se vendió, corrige solo hasta ' +
    fmtCant(quedan) +
    ' o revisa la existencia primero.'
  );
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
    if (i > 0) candidatos.unshift(candidatos.splice(i, 1)[0]);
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
    const toma = Math.min(n(usos[i].cantidad), falta);
    costo = m(costo + toma * n(usos[i].costo));
    falta = q(falta - toma);
  }
  return costo;
}

/**
 * Deja el lote origen de un sobrante reflejando cantidad y valor
 * corregidos: disponible = cantidad y valor del lote
 * (inicial × costo, lo que leen sobrantes y libro) = valor. Si parte
 * ya se vendió, el inicial es cantidad + vendido (vendida ≤ inicial,
 * como exige la validación de sync) y el costo se ajusta para que el
 * valor siga siendo el corregido; el stock total lo deja exacto
 * ajustarStockObjetivo consumiendo el exceso por FIFO.
 */
function fijarLoteSobrante(
  t: TrabajoLotes,
  ajusteId: string,
  datos: { productoId: string; productoNombre: string; productoUnidad?: string; fecha: string },
  cantidad: number,
  valor: number,
  loteIdPreferido?: string
): Lote {
  const existente = loteOrigen(t.lotes, ajusteId);
  const vendida = existente ? n(existente.cantidadVendida) : 0;
  const inicial = q(cantidad + vendida);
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
   * - Compensatorio con cantidad ≤ 0 y lote `aj-corr-<id>` presente:
   *   ese lote es huérfano y se borra (con su lápida, para que el
   *   borrado viaje y no resucite).
   * - Compensatorio con cantidad > 0 sin lote, o con disponible
   *   distinto de su cantidad: el lote se repone/ajusta para que la
   *   existencia sea la del compensatorio ganador.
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
          if (lote) {
            borrarLote(t, lote.id);
            cambio = true;
          }
          continue;
        }
        // cantidad > 0: el lote debe existir y aportar esa existencia.
        if (!lote) {
          const original = ajustes.value.find((a) => a.id === comp.corrigeA);
          const ef = original ? efectivoAjuste(original, ajustes.value, lotes) : null;
          const valorComp = ef
            ? Math.max(
                0,
                contribucion(ef.cantidad, ef.valor) -
                  contribucion(n(original?.cantidad), original ? valorFila(original, lotes) : 0)
              )
            : 0;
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
            idLoteCompensatorio(comp.corrigeA as string)
          );
          cambio = true;
        } else if (Math.abs(disponible(lote) - n(comp.cantidad)) > 1e-9) {
          // Disponible distinto: inicial = cantidad + vendido, mismo
          // costo (el valor sigue saliendo del lote).
          tocar(t, {
            ...lote,
            cantidadInicial: q(n(comp.cantidad) + n(lote.cantidadVendida)),
          });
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
   */
  async function registrarAjuste(datos: {
    productoId: string;
    productoNombre: string;
    productoUnidad?: string;
    cantidad: number;
    motivo: string;
    costoUnitario?: number | null;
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
    const ajuste: Ajuste = {
      id: genId('a'),
      fecha: ahora,
      productoId: datos.productoId,
      productoNombre: datos.productoNombre || '',
      cantidad: cant,
      motivo,
      costoPerdida: 0,
    };
    let costoPerdida = 0;
    await db.transaction('rw', db.ajustes, db.lotes, db.cambios, async () => {
      // Barrera en la escritura: el período pudo avanzar entre la
      // confirmación y la transacción.
      assertFechaEnPeriodo(new Date().toISOString());
      const lotes = await db.lotes.where('productoId').equals(datos.productoId).toArray();
      const t = nuevoTrabajo(lotes);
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
          m(cant * n(datos.costoUnitario))
        );
      }
      await P(db.ajustes, ajuste);
      await escribirTrabajo(t);
    });
    // Best-effort: el ajuste ya está guardado; si la regeneración de
    // asientos falla, el reintento no debe consumir el FIFO otra vez.
    await recargarStoresRefs([{ tabla: 'ajustes', id: ajuste.id }], 'ajustes', 'lotes', 'asientos').catch((e) =>
      console.warn('ajuste: no se pudieron regenerar los asientos (el ajuste ya está guardado)', e)
    );
    return { ajuste, costoPerdida };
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

      // No-op: ya vale eso (doble toque o misma corrección en el otro
      // teléfono ya sincronizada). En sobrante también manda el costo.
      const mismoValor = despuesCantidad <= 0 || Math.abs(despuesValor - antes.valor) <= 1e-9;
      if (despuesCantidad === antes.cantidad && mismoValor) {
        resultado = {
          sinCambio: true,
          ajuste: original,
          antesCantidad: antes.cantidad,
          despuesCantidad,
          antesValor: antes.valor,
          despuesValor: antes.valor,
          stockDespues: stockDe(lotes, original.productoId),
          periodoCerrado,
        };
        return;
      }

      const delta = q(despuesCantidad - antes.cantidad);
      const quedan = stockDe(t.lotes, original.productoId);
      if (delta < 0 && Math.abs(delta) > quedan + 1e-9) {
        throw new Error(mensajeSinStock(original.productoNombre, Math.max(0, quedan), Math.abs(delta)));
      }

      let valorFinal = despuesValor;
      if (!periodoCerrado) {
        valorFinal = corregirEnSuFila(t, original, antes, despuesCantidad, costoUnit, ahora);
        ajustarStockObjetivo(t, original, q(quedan + delta));
        const correccion: CorreccionAjuste = {
          id: genId('corr'),
          fecha: ahora,
          motivo: motivoFinal,
          antesCantidad: antes.cantidad,
          despuesCantidad,
          antesValor: antes.valor,
          despuesValor: valorFinal,
        };
        const fila: Ajuste = {
          ...original,
          cantidad: despuesCantidad,
          costoPerdida: despuesCantidad < 0 ? valorFinal : 0,
          lotesUsados: (t as TrabajoConUsos).usosFinales,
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

      // Período cerrado: compensatorio fechado hoy.
      valorFinal = await corregirPeriodoCerrado(t, original, todos, antes, despuesCantidad, costoUnit, ahora, refs);
      ajustarStockObjetivo(t, original, q(quedan + delta));
      const correccion: CorreccionAjuste = {
        id: genId('corr'),
        fecha: ahora,
        motivo: motivoFinal,
        antesCantidad: antes.cantidad,
        despuesCantidad,
        antesValor: antes.valor,
        despuesValor: valorFinal,
        compensatorioId: idAjusteCompensatorio(original.id),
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
    if (!r.sinCambio) {
      await recargarStoresRefs(refs, 'ajustes', 'lotes', 'asientos').catch((e) =>
        console.warn('corregir ajuste: no se pudieron regenerar los asientos (la corrección ya está guardada)', e)
      );
    }
    return r;
  }

  /**
   * Deja la existencia exactamente en el objetivo (stock de antes +
   * delta). Si sobra (p. ej. el lote sobrante ya se había vendido y
   * no pudo bajar su disponible), el resto se consume por FIFO; si
   * falta, algo cambió bajo los pies y se deshace todo.
   */
  function ajustarStockObjetivo(t: TrabajoLotes, original: Ajuste, objetivo: number): void {
    const exceso = q(stockDe(t.lotes, original.productoId) - objetivo);
    if (exceso > 1e-9) consumir(t, original.productoId, exceso, original.productoNombre);
    else if (exceso < -1e-9) throw new Error(MENSAJE_LOTE_CAMBIO);
  }

  /** Trabajo con los usos finales de la fila corregida en su sitio. */
  interface TrabajoConUsos extends TrabajoLotes {
    usosFinales?: LoteUsado[];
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
      const usosTotales: LoteUsado[] = [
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
   * Período cerrado: deja el efecto en compensatorio(s) fechados hoy
   * y devuelve el valor final efectivo. Deshace primero el efecto de
   * los compensatorios anteriores y aplica el nuevo, para que
   * re-corregir recalcule contra el original y nunca apile.
   *
   * El valor final de una merma no se estima a promedio: sale del
   * consumo/restauración real de lotes contra el original (cola de
   * los lotes usados al devolver, FIFO al quitar más), igual que en
   * la misma fila. Se simula sobre una copia para decidir si el
   * delta único puede llevar ese valor o hace falta el par
   * reversión + nuevo (cambio de costo con signo contrario).
   */
  async function corregirPeriodoCerrado(
    t: TrabajoLotes,
    original: Ajuste,
    todos: Ajuste[],
    antes: { cantidad: number; valor: number },
    despuesCantidad: number,
    costoUnit: number | null,
    ahora: string,
    refs: RefAfectado[]
  ): Promise<number> {
    void antes;
    const idComp = idAjusteCompensatorio(original.id);
    const idNuevo = idComp + '-nuevo';
    const previos = todos.filter((a) => a.corrigeA === original.id);
    const valorOriginal = valorFila(original, t.lotes);
    const aporteOriginal = contribucion(n(original.cantidad), valorOriginal);
    const cantidadComp = q(despuesCantidad - n(original.cantidad));
    const datosLote = {
      productoId: original.productoId,
      productoNombre: original.productoNombre,
      fecha: ahora,
    };

    // Valor final según el consumo real del compensatorio único,
    // simulado tras deshacer los previos sobre una copia.
    const sim = nuevoTrabajo(t.lotes);
    for (const previo of [...previos].reverse()) deshacerCompensatorio(sim, previo);
    let valorFinal: number;
    if (despuesCantidad > 0) {
      valorFinal = m(despuesCantidad * (costoUnit as number));
    } else if (despuesCantidad === 0) {
      valorFinal = 0;
    } else if (cantidadComp > 0) {
      // Original era merma y se devuelve parte: la pérdida que queda
      // es la original menos el costo de la cola restaurada.
      const usos = Array.isArray(original.lotesUsados) ? original.lotesUsados : [];
      const totalUsado = q(usos.reduce((sum, u) => sum + n(u.cantidad), 0));
      let restaurado = costoCola(usos, Math.min(cantidadComp, totalUsado));
      if (cantidadComp > totalUsado && n(original.cantidad) !== 0) {
        // Merma vieja sin lotesUsados: promedio de la pérdida.
        restaurado = m(restaurado + ((cantidadComp - totalUsado) * valorOriginal) / Math.abs(n(original.cantidad)));
      }
      valorFinal = m(Math.max(0, valorOriginal - restaurado));
    } else if (cantidadComp < 0) {
      const loteOriginal = loteOrigen(sim.lotes, original.id);
      const { usos, costoTotal } = consumir(
        sim,
        original.productoId,
        Math.abs(cantidadComp),
        original.productoNombre,
        loteOriginal?.id
      );
      valorFinal =
        n(original.cantidad) < 0 ? m(valorOriginal + costoTotal) : costoCola(usos, Math.abs(despuesCantidad));
    } else {
      valorFinal = valorOriginal;
    }
    const aporteComp = m(contribucion(despuesCantidad, valorFinal) - aporteOriginal);
    // El delta único representa el valor si los signos coinciden (o
    // ambos son cero). Si no, reversión + nuevo.
    const modoPar = !(
      (cantidadComp > 0 && aporteComp >= 0) ||
      (cantidadComp < 0 && aporteComp <= 0) ||
      (cantidadComp === 0 && aporteComp === 0)
    );

    // Deshacer compensatorios previos (en orden inverso).
    for (const previo of [...previos].reverse()) {
      deshacerCompensatorio(t, previo);
    }

    if (!modoPar) {
      // Fila única corr-<id>: cantidad = delta contra el original.
      const comp: Ajuste = {
        id: idComp,
        fecha: ahora,
        productoId: original.productoId,
        productoNombre: original.productoNombre,
        cantidad: cantidadComp,
        motivo: 'error',
        costoPerdida: 0,
        corrigeA: original.id,
      };
      if (cantidadComp > 0) {
        fijarLoteSobrante(t, idComp, datosLote, cantidadComp, aporteComp, idLoteCompensatorio(original.id));
      } else if (cantidadComp < 0) {
        const loteOriginal = loteOrigen(t.lotes, original.id);
        const { usos } = consumir(
          t,
          original.productoId,
          Math.abs(cantidadComp),
          original.productoNombre,
          loteOriginal?.id
        );
        comp.lotesUsados = usos;
        comp.costoPerdida = m(-aporteComp);
      } else {
        quitarLoteSobrante(t, idComp);
      }
      await P(db.ajustes, comp);
      refs.push({ tabla: 'ajustes', id: idComp });
      // Si antes hubo modo par, la fila -nuevo queda en cero.
      if (previos.some((previo) => previo.id === idNuevo)) {
        await P(db.ajustes, {
          id: idNuevo,
          fecha: ahora,
          productoId: original.productoId,
          productoNombre: original.productoNombre,
          cantidad: 0,
          motivo: 'error',
          costoPerdida: 0,
          corrigeA: original.id,
        });
        quitarLoteSobrante(t, idNuevo);
        refs.push({ tabla: 'ajustes', id: idNuevo });
      }
      return valorFinal;
    }

    // Modo par: reversión del original + registro corregido, cada
    // fila con su valor completo por los lectores (sobrante = lote,
    // merma = costoPerdida). Si el original añadía existencia, el
    // registro nuevo entra primero: revertir antes quitaría
    // existencia que el nuevo vuelve a poner y podría bloquear por
    // stock aunque el neto quepa.
    const reversion: Ajuste = {
      id: idComp,
      fecha: ahora,
      productoId: original.productoId,
      productoNombre: original.productoNombre,
      cantidad: q(-n(original.cantidad)),
      motivo: 'error',
      costoPerdida: 0,
      corrigeA: original.id,
    };
    const nuevo: Ajuste = {
      id: idNuevo,
      fecha: ahora,
      productoId: original.productoId,
      productoNombre: original.productoNombre,
      cantidad: despuesCantidad,
      motivo: 'error',
      costoPerdida: 0,
      corrigeA: original.id,
    };
    const aplicarReversion = () => {
      if (reversion.cantidad > 0) {
        fijarLoteSobrante(t, idComp, datosLote, reversion.cantidad, valorOriginal, idLoteCompensatorio(original.id));
      } else if (reversion.cantidad < 0) {
        const loteOriginal = loteOrigen(t.lotes, original.id);
        const loteNuevo = loteOrigen(t.lotes, idNuevo);
        const prioridad = [loteOriginal?.id, loteNuevo?.id].filter(Boolean) as string[];
        const { usos } = consumir(
          t,
          original.productoId,
          Math.abs(reversion.cantidad),
          original.productoNombre,
          prioridad
        );
        reversion.lotesUsados = usos;
        reversion.costoPerdida = valorOriginal;
      } else {
        quitarLoteSobrante(t, idComp);
      }
    };
    const aplicarNuevo = () => {
      if (despuesCantidad > 0) {
        fijarLoteSobrante(t, idNuevo, datosLote, despuesCantidad, valorFinal);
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
    if (n(original.cantidad) > 0) {
      aplicarNuevo();
      aplicarReversion();
    } else {
      aplicarReversion();
      aplicarNuevo();
    }
    await P(db.ajustes, reversion);
    refs.push({ tabla: 'ajustes', id: idComp });
    await P(db.ajustes, nuevo);
    refs.push({ tabla: 'ajustes', id: idNuevo });
    return valorFinal;
  }

  /** Deshace el efecto en lotes de un compensatorio previo. */
  function deshacerCompensatorio(t: TrabajoLotes, previo: Ajuste): void {
    if (n(previo.cantidad) > 0) {
      const lote = loteOrigen(t.lotes, previo.id);
      if (lote) {
        const disp = disponible(lote);
        if (disp > 0) {
          // Quitar la existencia que aportaba: consumir de su lote.
          tocar(t, { ...lote, cantidadVendida: q(n(lote.cantidadVendida) + disp) });
        }
        quitarLoteSobrante(t, previo.id);
      }
      // Si el compensatorio restauró lotes usados del original (modo
      // par viejo), esos usos no están en la fila: nada que deshacer
      // por aquí; el stock neto se valida contra el delta total.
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
