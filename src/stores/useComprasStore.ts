/**
 * Store de Compras
 * Gestiona compras, proveedores y lógica relacionada.
 *
 * NOTA: la escritura de compras (alta/edición) vive en ComprasView, que
 * enlaza lote↔compra vía `compraId`. La anulación SÍ vive aquí
 * (anularCompra, P6): la vista solo la dispara tras PIN + confirmación.
 * La vieja guardarCompra de este store se eliminó: era código muerto
 * (la vista nunca la llamó) y su reversión de lote era ambigua (matched
 * por cantidad+costo en vez de por enlace).
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Ajuste, Compra, CorreccionCompra, Venta } from '../types';
import { MOTIVO_CORRECCION_MAX, MOTIVO_CORRECCION_PRESELECCIONADO } from '../types/correcciones';
import { n, m } from '../utils/numero';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { crearEnPeriodo, ordenarPorFecha } from '../utils/fecha';
import { assertFechaEnPeriodoActual, fechaEnPeriodoCerrado } from '../utils/periodo';
import { programarRegeneracionAsientos, type RefAfectado } from '../services/libroDiario';
import { recargarStoresRefs } from './recarga';
import {
  ajustarAporteCompraOrigen,
  aporteDeCompraOrigen,
  borrarAporteCompraOrigen,
} from '../services/aporteOrigenGasto';
import { useConfigStore } from './useConfigStore';
import { useLotesStore } from './useLotesStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';

export const useComprasStore = defineStore('compras', () => {
  // ===== STORES DEPENDIENTES =====
  const configStore = useConfigStore();
  const lotesStore = useLotesStore();

  // ===== ESTADO =====
  const compras = ref<Compra[]>([]);

  const cargas = crearRegistroCargas({ compras: cargarCompras });

  // ===== GETTERS =====

  /**
   * Compras ordenadas por fecha (más reciente primero)
   */
  const comprasOrdenadas = computed(() => {
    return ordenarPorFecha(compras.value, (a) => a.fecha);
  });

  /**
   * Compras del período actual
   */
  const comprasPeriodo = computed(() => {
    if (!cargas.compras.cargado.value && compras.value.length === 0) {
      const a = agregadoVigente(configStore.periodoInicio);
      if (a) return a.compras.periodo;
      if (agregadosArranque.value) return 0;
    }
    const enPeriodoActual = crearEnPeriodo(configStore.periodoInicio);
    return m(compras.value.filter((c) => !c.anulada && enPeriodoActual(c.fecha)).reduce((s, c) => s + n(c.total), 0));
  });

  /**
   * Total de compras (todas)
   */
  const comprasTotal = computed(() => {
    if (!cargas.compras.cargado.value && compras.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.compras.total;
    }
    return m(compras.value.filter((c) => !c.anulada).reduce((s, c) => s + n(c.total), 0));
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga las compras desde IndexedDB
   */
  async function cargarCompras() {
    try {
      compras.value = await db.compras.toArray();
      cargas.compras.marcarCargado();
    } catch (e) {
      console.error('Error cargando compras:', e);
      throw e;
    }
  }

  /**
   * Anula una compra (P6, lote C2b): la compra queda en el historial
   * como anulada (ya NO se borra en duro) y su lote se revierte entero.
   * Espejo de anularVenta: mismo guard E3 de período cerrado, mismo
   * flag optimista anti doble-tap, misma revalidación FRESCA dentro de
   * la transacción y misma regeneración de su asiento (el libro diario
   * ya excluye las compras anuladas, igual que las ventas).
   *
   * El lote solo revierte entero: si ya tiene ventas registradas la
   * compra no se puede anular —el stock vendido no se puede
   * "descomprar"— igual que editar/eliminar la bloqueaban antes.
   * FIX-A (R1 P-NUEVO): el motivo es OBLIGATORIO, igual que en
   * anularVenta: queda guardado en la compra (motivoAnulacion).
   */
  async function anularCompra(id: string, motivo?: string) {
    const c = compras.value.find((x) => x.id === id);
    if (!c || c.anulada) return;
    const motivoLimpio = (motivo || '').trim();
    if (!motivoLimpio) throw new Error('Escribe el motivo de la anulación');
    if (motivoLimpio.length > 200) throw new Error('El motivo es demasiado largo (máx. 200 caracteres)');
    // E3 (lote C2): una compra de un período cerrado no se puede anular:
    // el guard va ANTES del flag optimista para no dejar la UI marcada.
    assertFechaEnPeriodoActual(c.fecha, configStore.periodoInicio);

    // Guard anti doble-tap: se marca ANTES de la transacción para que una
    // segunda llamada salga por el check de arriba. Si la transacción
    // falla, el catch recarga desde la BD y el flag optimista se revierte.
    c.anulada = true;
    c.motivoAnulacion = motivoLimpio;

    let aporteBorradoId: string | null = null;
    try {
      await db.transaction('rw', [db.compras, db.lotes, db.cambios, db.capital], async () => {
        // Lectura FRESCA de la BD: la compra pudo cambiar en otra pestaña
        // (anulación) y escribir el objeto obsoleto pisaba esos cambios.
        const cDB = await db.compras.get(id);
        if (!cDB || cDB.anulada) throw new Error('La compra ya está anulada.');
        // E3 (lote C2): re-chequeo con el registro FRESCO — el período
        // pudo avanzar (otro cierre) entre el guard de arriba y la
        // transacción; el check reactivo no basta.
        assertFechaEnPeriodoActual(cDB.fecha, configStore.periodoInicio);
        const l = await db.lotes.where('compraId').equals(id).first();
        if (l && n(l.cantidadVendida) > 0)
          throw new Error('No se puede anular: esta compra ya tiene ventas registradas.');
        await P(db.compras, {
          ...cDB,
          anulada: true,
          fechaAnulacion: new Date().toISOString(),
          motivoAnulacion: motivoLimpio,
        });
        // La lápida del borrado nace en la misma transacción que el
        // borrado (P1-1): sin `cambios` en el alcance, el otro teléfono
        // nunca se enteraría y el lote resucitaría al sincronizar.
        if (l) await db.lotes.delete(l.id);
        // Compra nacida de un gasto de bolsillo (P1-3): su aporte
        // muere con ella; si se quedara, la caja ganaría un dinero
        // que nadie puso (aporte sin compra que lo respalde).
        aporteBorradoId = await borrarAporteCompraOrigen(cDB.origenGastoId);
      });

      await cargarCompras();
      await lotesStore.cargarLotes();
      if (aporteBorradoId) {
        const { useCapitalStore } = await import('./useCapitalStore');
        await useCapitalStore()
          .cargarCapital()
          .catch(() => undefined);
      }
      // El libro diario excluye compras anuladas: regenerar solo su asiento (P2-B, 4.4)
      programarRegeneracionAsientos(250, [
        { tabla: 'compras', id },
        ...(aporteBorradoId ? [{ tabla: 'capital' as const, id: aporteBorradoId }] : []),
      ]).catch((e) => console.warn('regenerar asientos', e));
    } catch (e) {
      // La transacción revirtió la BD, pero el flag optimista del guard
      // anti doble-tap quedó puesto: resincronizar desde la BD
      await Promise.allSettled([cargarCompras(), lotesStore.cargarLotes()]);
      console.error('Error anulando compra:', e);
      throw e;
    }
  }

  /**
   * Corrige el COSTO TOTAL de una compra cuyo lote ya tiene ventas
   * (oleada 2 compras, corrección guiada). La cantidad no se toca:
   * cambiarla con ventas encima inventaría stock o reasignaría
   * ventas ya cobradas, así que esa salida es ajuste/merma, no esta.
   *
   * Mecanismo, todo en una transacción con lectura fresca:
   * - compra.total/costo y lote.costo pasan al total bueno (costo
   *   por unidad = total ÷ cantidad, precisión completa);
   * - cada venta que consumió el lote ajusta su ítem: costo y
   *   ganancia se mueven solo por la cantidad que salió de ESTE
   *   lote, y `lotesUsados[].costo` queda al costo bueno;
   * - cada merma que consumió el lote ajusta su `costoPerdida`
   *   igual. Así caja (compra), ganancia (ventas), mermas, valor
   *   del anaquel (lote) y libro (compra − costo − merma =
   *   restante × costo bueno) cuadran sin inventar stock.
   * - rastro `correcciones[]` en la compra con antes/después.
   *
   * Guardas (fuera con motivo, nunca a ciegas): compra anulada,
   * lote sin ventas (eso es Editar), compra o venta/merma afectada
   * en período cerrado (el cierre ya contó esa ganancia: no se
   * reescribe), desglose incompleto (lo consumido del lote no
   * cuadra con ventas+mermas atribuidas: no se inventa ganancia),
   * merma ya corregida (su libro manda desde su rastro) y cantidad
   * del lote distinta de la compra. Doble toque: si ya vale el
   * total bueno y el lote cuadra, no-op sin rastro nuevo; si el
   * total ya es el bueno pero el lote quedó desincronizado por
   * sync (ganador LWW distinto por fila), se repara lote/ventas/
   * mermas sin rastro nuevo. El id de la corrección es
   * determinista (compra + antes + después + nº de rastro): la
   * misma corrección en los dos teléfonos escribe lo mismo.
   */
  async function corregirCompraVendida(id: string, totalNuevo: number, motivo: string) {
    if (!Number.isFinite(totalNuevo) || totalNuevo <= 0)
      throw new Error('Escribe el costo total correcto, mayor que 0.');
    const despuesTotal = m(totalNuevo);
    const motivoFinal = (motivo || '').trim().slice(0, MOTIVO_CORRECCION_MAX) || MOTIVO_CORRECCION_PRESELECCIONADO;
    const ahora = new Date().toISOString();
    const refs: RefAfectado[] = [{ tabla: 'compras', id }];
    let resultado: {
      sinCambio: boolean;
      antesTotal: number;
      despuesTotal: number;
      deltaCaja: number;
      deltaGanancia: number;
      cantidadVendida: number;
      restante: number;
    } | null = null;

    const tablasCorregir = [db.compras, db.lotes, db.ventas, db.ajustes, db.cambios, db.config, db.capital];
    await db.transaction('rw', tablasCorregir, async () => {
      const c = await db.compras.get(id);
      if (!c) throw new Error('Esta compra ya no existe: pudo eliminarse en otro dispositivo.');
      if (c.anulada) throw new Error('Esta compra está anulada: no se puede corregir.');
      const cfgTx = (await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined;
      const periodoInicio = cfgTx?.periodoInicio || configStore.periodoInicio;
      if (fechaEnPeriodoCerrado(c.fecha, periodoInicio))
        throw new Error(
          'Esta compra es de un período ya cerrado y su ganancia ya se contó en el cierre: no se reescribe. ' +
            'Si el dinero de caja quedó mal, corrígelo con un movimiento de hoy en Caja.'
        );
      const lote = await db.lotes.where('compraId').equals(id).first();
      if (!lote) throw new Error('Esta compra no tiene lote en el inventario: no se puede corregir así.');
      const vendida = n(lote.cantidadVendida);
      if (vendida <= 0) throw new Error('Esta compra aún no tiene ventas: corrígela con Editar.');
      if (Math.abs(n(lote.cantidadInicial) - n(c.cantidad)) > 0.0001)
        throw new Error(
          'La cantidad del lote no cuadra con la compra: revisa el inventario antes de corregir el costo.'
        );
      const cantidad = n(c.cantidad);
      if (cantidad <= 0) throw new Error('La cantidad de esta compra no es válida: no se puede corregir el costo.');
      const antesTotal = m(n(c.total));
      const costoNuevo = despuesTotal / cantidad;
      const esReparacion = despuesTotal === antesTotal;
      // Aporte de bolsillo vinculado (P1-3): si quedó en otro total
      // que la compra (sync a medias), la reparación también lo
      // deja en el total vigente aunque el lote ya cuadre.
      const aporteVinculado = c.origenGastoId ? await aporteDeCompraOrigen(c.origenGastoId) : undefined;
      const aporteDescuadrado = !!aporteVinculado && m(n(aporteVinculado.monto)) !== despuesTotal;
      if (esReparacion && Math.abs(n(lote.costo) - costoNuevo) <= 1e-12 && !aporteDescuadrado) {
        resultado = {
          sinCambio: true,
          antesTotal,
          despuesTotal,
          deltaCaja: 0,
          deltaGanancia: 0,
          cantidadVendida: vendida,
          restante: m(Math.max(0, cantidad - vendida)),
        };
        return;
      }

      const [ventas, ajustes] = await Promise.all([db.ventas.toArray(), db.ajustes.toArray()]);
      const ventasAfectadas: { venta: Venta; deltaCosto: number }[] = [];
      const ajustesAfectados: { ajuste: Ajuste; deltaCosto: number }[] = [];
      let atribuida = 0;
      let deltaGanancia = 0;

      for (const v of ventas) {
        if (v.anulada || !Array.isArray(v.items)) continue;
        let deltaVenta = 0;
        let toca = false;
        for (const it of v.items) {
          if (it.anulado || !Array.isArray(it.lotesUsados)) continue;
          for (const uso of it.lotesUsados) {
            if (uso.loteId !== lote.id) continue;
            toca = true;
            atribuida = m(atribuida + n(uso.cantidad));
            deltaVenta = m(deltaVenta + n(uso.cantidad) * (costoNuevo - n(uso.costo)));
          }
        }
        if (!toca) continue;
        if (fechaEnPeriodoCerrado(v.fecha, periodoInicio))
          throw new Error(
            'Parte de esta compra se vendió en un período ya cerrado y esa ganancia ya se contó: no se reescribe. ' +
              'Si el dinero de caja quedó mal, corrígelo con un movimiento de hoy en Caja.'
          );
        ventasAfectadas.push({ venta: v, deltaCosto: deltaVenta });
        deltaGanancia = m(deltaGanancia - deltaVenta);
      }
      for (const a of ajustes) {
        if (a.anulado || n(a.cantidad) >= 0 || !Array.isArray(a.lotesUsados)) continue;
        let deltaAjuste = 0;
        let toca = false;
        for (const uso of a.lotesUsados) {
          if (uso.loteId !== lote.id) continue;
          toca = true;
          atribuida = m(atribuida + n(uso.cantidad));
          deltaAjuste = m(deltaAjuste + n(uso.cantidad) * (costoNuevo - n(uso.costo)));
        }
        if (!toca) continue;
        if (a.corrigeA || (Array.isArray(a.correcciones) && a.correcciones.length > 0))
          throw new Error(
            'Parte de esta compra salió en una merma ya corregida: corregir también el costo mezclaría dos rastros. ' +
              'Déjalo así o corrige la merma primero.'
          );
        if (fechaEnPeriodoCerrado(a.fecha, periodoInicio))
          throw new Error(
            'Parte de esta compra salió en una merma de un período ya cerrado: no se reescribe el cierre.'
          );
        ajustesAfectados.push({ ajuste: a, deltaCosto: deltaAjuste });
      }
      if (Math.abs(atribuida - vendida) > 0.0001)
        throw new Error(
          'Parte de lo que salió de esta compra no tiene desglose de venta o merma, así que no se puede ajustar ' +
            'la ganancia sin inventarla. No se cambió nada.'
        );

      for (const { venta } of ventasAfectadas) {
        const items = venta.items.map((it) => {
          if (it.anulado || !Array.isArray(it.lotesUsados) || !it.lotesUsados.some((u) => u.loteId === lote.id))
            return it;
          const deltaItem = m(
            it.lotesUsados
              .filter((u) => u.loteId === lote.id)
              .reduce((s, u) => s + n(u.cantidad) * (costoNuevo - n(u.costo)), 0)
          );
          const costoItem = m(n(it.costo) + deltaItem);
          if (costoItem < -0.0001)
            throw new Error('El costo corregido dejaría una venta con costo negativo: revisa el total.');
          return {
            ...it,
            costo: Math.max(0, costoItem),
            ganancia: m(n(it.ganancia) - deltaItem),
            lotesUsados: it.lotesUsados.map((u) => (u.loteId === lote.id ? { ...u, costo: costoNuevo } : u)),
          };
        });
        await P(db.ventas, {
          ...venta,
          items,
          ganancia: m(items.filter((it) => !it.anulado).reduce((s, it) => s + n(it.ganancia), 0)),
        });
        refs.push({ tabla: 'ventas', id: venta.id });
      }
      for (const { ajuste, deltaCosto } of ajustesAfectados) {
        await P(db.ajustes, {
          ...ajuste,
          costoPerdida: Math.max(0, m(n(ajuste.costoPerdida) + deltaCosto)),
          lotesUsados: (ajuste.lotesUsados || []).map((u) => (u.loteId === lote.id ? { ...u, costo: costoNuevo } : u)),
        });
        refs.push({ tabla: 'ajustes', id: ajuste.id });
      }
      await P(db.lotes, { ...lote, costo: costoNuevo });
      const rastro = Array.isArray(c.correcciones) ? c.correcciones : [];
      const correccion: CorreccionCompra = {
        id: 'corr-compra-' + id + '-' + antesTotal + '-' + despuesTotal + '-' + rastro.length,
        fecha: ahora,
        motivo: motivoFinal,
        antesTotal,
        despuesTotal,
        antesCosto: n(c.costo),
        despuesCosto: costoNuevo,
        cantidadVendida: vendida,
      };
      await P(db.compras, {
        ...c,
        costo: costoNuevo,
        total: despuesTotal,
        correcciones: esReparacion ? c.correcciones : [...rastro, correccion],
      });
      // Mismo total en el aporte de bolsillo, misma transacción
      // (P1-3): sin esto la diferencia quedaba como caja fantasma.
      const aporteId = await ajustarAporteCompraOrigen(c.origenGastoId, despuesTotal);
      if (aporteId) refs.push({ tabla: 'capital', id: aporteId });
      resultado = {
        sinCambio: false,
        antesTotal,
        despuesTotal,
        deltaCaja: m(antesTotal - despuesTotal),
        deltaGanancia,
        cantidadVendida: vendida,
        restante: m(Math.max(0, cantidad - vendida)),
      };
    });

    type Resultado = {
      sinCambio: boolean;
      antesTotal: number;
      despuesTotal: number;
      deltaCaja: number;
      deltaGanancia: number;
      cantidadVendida: number;
      restante: number;
    };
    const r = resultado as unknown as Resultado;
    if (!r.sinCambio) {
      await recargarStoresRefs(refs, 'compras', 'lotes', 'ventas', 'ajustes', 'capital', 'asientos').catch((e) =>
        console.warn('corregir compra: no se pudieron regenerar los asientos (la corrección ya está guardada)', e)
      );
    }
    return r;
  }

  // ===== EXPORTS =====
  return {
    compras,
    comprasOrdenadas,
    comprasPeriodo,
    comprasTotal,
    cargarCompras,
    cargado: cargas.compras.cargado,
    asegurarCompras: cargas.compras.asegurar,
    anularCompra,
    corregirCompraVendida,
    cargas,
  };
});

export default useComprasStore;
