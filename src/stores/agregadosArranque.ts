/**
 * Agregados de arranque (oleada 4, punto 15).
 *
 * Antes, `cargarInicioStores()` materializaba en memoria las 12 tablas
 * del conjunto de inicio con `toArray()`: con años de historial, el
 * arranque pagaba leer y retener miles de ventas/compras/gastos solo
 * para que el Dashboard sumara sus totales. Ahora el arranque carga
 * enteras solo `cfg`, `productos` y `lotes` (el catálogo y el stock
 * FIFO se leen fila a fila) y para el historial calcula AGREGADOS
 * recorriendo Dexie en streaming (`each()`, una fila cada vez, sin
 * retener el array): totales históricos, totales del período, saldo
 * de caja por componentes, series de los gráficos y el contador de
 * ventas en conflicto.
 *
 * Contrato con los stores: cada getter de totales lee el agregado SOLO
 * mientras su tabla no esté cargada en memoria (`cargado === false`).
 * En cuanto una vista asegura su tabla (como ya hacían arqueos,
 * fiados o distribuciones), el getter vuelve a calcular desde el
 * array completo, con el mismo criterio: los totales no cambian al
 * cargar la tabla (lo verifica tests/oleada4-arranque-agregados).
 *
 * Los totales de PERÍODO del agregado valen para el `periodoInicio`
 * con el que se calcularon. Si el período avanza (cierre) sin que la
 * tabla esté cargada, el getter de período devuelve 0 —el período
 * nuevo acaba de empezar y aún no tiene movimientos— en vez de un
 * total del período viejo; los totales históricos siguen válidos.
 * Cualquier escritura real pasa por una vista que asegura su tabla o
 * por `recargarStores()`, que la carga entera: el agregado nunca
 * compite con datos más nuevos en memoria.
 */
import { ref } from 'vue';
import { db } from '../db';
import type { Cierre, Venta } from '../types';
import {
  esCapitalInicial,
  metodoPagoDeVenta,
  efectivoDeVenta,
  diferenciaCobroDeVenta,
  devolucionesVenta,
} from '../types';
import { n, m } from '../utils/numero';
import {
  crearEnPeriodo,
  fechaLocal,
  fechaMs,
  hoyLocal,
  momentoActual,
  desplazarDias,
  inicioDiaDe,
  finDiaDe,
  inicioMesRelativo,
  finMesRelativo,
} from '../utils/fecha';
import { cuentaEnPeriodoActual } from '../services/conflictos';
import { sumaGananciaCierresDe, ultimoCierreVigente } from '../services/cierres';
import { aporteGananciaAjuste } from '../services/aporteAjustes';
import type { Lote } from '../types';
import type { BucketVentas, ProductoTop } from '../composables/useGraficos';

export interface AgregadosArranque {
  /** periodoInicio con el que se calcularon los totales de período. */
  periodoInicio: string;
  conteos: Record<string, number>;
  ventas: {
    total: number;
    efectivoTotal: number;
    periodo: number;
    gananciaBrutaPeriodo: number;
    diferenciasCobroPeriodo: number;
    enConflicto: Venta[];
    /** Series de los gráficos del Dashboard (mismos buckets que useGraficos). */
    series: Record<'dia' | 'semana' | 'mes', { v: number; g: number }[]>;
    /** Top de productos por período de gráfico y criterio. */
    top: Record<'semana' | 'mes', Record<'vendidos' | 'margen', ProductoTop[]>>;
  };
  compras: { total: number; periodo: number };
  gastos: { total: number; periodo: number; porCategoria: { cat: string; monto: number }[] };
  ajustes: { mermasPeriodo: number; sobrantesPeriodoIds: string[]; aporteAjustesPeriodo: number };
  movCaja: { neto: number; ajustesArqueoPeriodo: number };
  capital: { aportes: number; inicialFila: number };
  retiros: { total: number; capital: number; ganancia: number };
  socios: { aportesActivos: number; sumaPorcentajes: number };
  cierres: { sumaGanancia: number; ultimo: Cierre | null };
  /**
   * Bloque «hoy» para Inicio (z16 frente 1): mismas cifras que el
   * resumen de hoy calculaba filtrando ventas/gastos enteros en
   * memoria, acumuladas en el mismo streaming de arranque sin una
   * lectura más. `fecha` es el día local del cálculo: si Inicio se
   * abre otro día sin recargar la tabla, el bloque no vale y la
   * vista cae a la ventana por índice (ver DashboardView).
   * Las devoluciones de hoy cuentan aunque la venta sea vieja (la
   * corrección cuenta al devolver, igual que `sumaDevoluciones`).
   */
  hoy: {
    fecha: string;
    ventasMonto: number;
    ventasNum: number;
    gananciaVentas: number;
    diferenciasCobro: number;
    devolucionesTotal: number;
    devolucionesGanancia: number;
    devolucionesDiferencia: number;
    /** Parte de las devoluciones de hoy sobre ventas que NO son de
     * hoy: Inicio refresca las ventas de hoy por ventana de índice
     * (fresca tras vender/anular sin cargar la tabla) y suma esta
     * parte del agregado sin doble contar las de ventas de hoy. */
    devolucionesViejasTotal: number;
    devolucionesViejasGanancia: number;
    devolucionesViejasDiferencia: number;
    gastosMonto: number;
  };
}

/** Agregado vigente del arranque (null si aún no se calculó). */
export const agregadosArranque = ref<AgregadosArranque | null>(null);

/**
 * Agregado utilizable para un getter: el histórico siempre; el de
 * período solo si el período no avanzó desde que se calculó.
 */
export function agregadoVigente(periodoInicio?: string): AgregadosArranque | null {
  const a = agregadosArranque.value;
  if (!a) return null;
  if (periodoInicio !== undefined && a.periodoInicio !== periodoInicio) return null;
  return a;
}

/** Rangos de buckets de los gráficos, idénticos a useGraficos.datosVentas. */
export function rangosGraficos(vista: 'dia' | 'semana' | 'mes', ahora: Date): BucketVentas[] {
  const data: BucketVentas[] = [];
  if (vista === 'dia') {
    for (let i = 13; i >= 0; i--) {
      const ini = inicioDiaDe(desplazarDias(ahora, -i));
      data.push({
        ini,
        fin: finDiaDe(ini),
        label: ini.getDate() + '/' + (ini.getMonth() + 1),
        v: 0,
        g: 0,
        tipo: 'dia',
      });
    }
  } else if (vista === 'semana') {
    for (let i = 7; i >= 0; i--) {
      const fin = finDiaDe(desplazarDias(ahora, -i * 7));
      const ini = inicioDiaDe(desplazarDias(fin, -6));
      data.push({ ini, fin, label: ini.getDate() + '/' + (ini.getMonth() + 1), v: 0, g: 0, tipo: 'semana' });
    }
  } else {
    for (let i = 5; i >= 0; i--) {
      const ini = inicioMesRelativo(ahora, -i);
      data.push({
        ini,
        fin: finMesRelativo(ahora, -i),
        label: ini.toLocaleDateString('es', { month: 'short' }),
        v: 0,
        g: 0,
        tipo: 'mes',
      });
    }
  }
  return data;
}

/**
 * Calcula los agregados recorriendo cada tabla de historial en
 * streaming. No retiene filas salvo las ventas en conflicto (pocas y
 * necesarias para el badge) y el último cierre.
 */
export async function calcularAgregadosArranque(
  periodoInicio: string,
  // Tablas que el arranque YA materializó (lotes para stock/FIFO y
  // cierres para avanzar periodoInicio): reutilizarlas evita releer
  // lotes enteros en streaming solo para el mapa de sobrantes y
  // cierres solo para su suma/último. Solo se pasan si su carga tuvo
  // éxito; sin ellas se recorre Dexie como antes.
  yaCargados?: { lotes?: Lote[] | undefined; cierres?: Cierre[] | undefined }
): Promise<{ agregados: AgregadosArranque; fallidas: string[] }> {
  const enPeriodo = crearEnPeriodo(periodoInicio);
  const ahora = momentoActual();
  const seriesRangos = {
    dia: rangosGraficos('dia', ahora),
    semana: rangosGraficos('semana', ahora),
    mes: rangosGraficos('mes', ahora),
  };
  const limites = (Object.keys(seriesRangos) as ('dia' | 'semana' | 'mes')[]).map((vista) => ({
    vista,
    rangos: seriesRangos[vista].map((b) => ({ b, iniMs: b.ini.getTime(), finMs: b.fin.getTime() })),
  }));
  const iniSemanaTop = inicioDiaDe(desplazarDias(ahora, -6)).getTime();
  const iniMesTop = inicioMesRelativo(ahora, 0).getTime();
  const topMapas: Record<'semana' | 'mes', Record<string, ProductoTop>> = { semana: {}, mes: {} };

  const a: AgregadosArranque = {
    periodoInicio,
    // Conteos nacen en 0: una tabla vacía no dispara el callback de
    // `each()` y su conteo quedaba undefined, indistinguible de «no
    // se sabe» para quien afirma un vacío (puerta del dinero inicial
    // de Inicio). Si una tabla falla, va en `fallidas` y su conteo
    // parcial no se usa para afirmar nada (H-E2).
    conteos: {
      ventas: 0,
      compras: 0,
      gastos: 0,
      ajustes: 0,
      movCaja: 0,
      capital: 0,
      retiros: 0,
      socios: 0,
      cierres: 0,
    },
    ventas: {
      total: 0,
      efectivoTotal: 0,
      periodo: 0,
      gananciaBrutaPeriodo: 0,
      diferenciasCobroPeriodo: 0,
      enConflicto: [],
      series: { dia: [], semana: [], mes: [] },
      top: { semana: { vendidos: [], margen: [] }, mes: { vendidos: [], margen: [] } },
    },
    compras: { total: 0, periodo: 0 },
    gastos: { total: 0, periodo: 0, porCategoria: [] },
    ajustes: { mermasPeriodo: 0, sobrantesPeriodoIds: [], aporteAjustesPeriodo: 0 },
    movCaja: { neto: 0, ajustesArqueoPeriodo: 0 },
    capital: { aportes: 0, inicialFila: 0 },
    retiros: { total: 0, capital: 0, ganancia: 0 },
    socios: { aportesActivos: 0, sumaPorcentajes: 0 },
    cierres: { sumaGanancia: 0, ultimo: null },
    hoy: {
      fecha: hoyLocal(),
      ventasMonto: 0,
      ventasNum: 0,
      gananciaVentas: 0,
      diferenciasCobro: 0,
      devolucionesTotal: 0,
      devolucionesGanancia: 0,
      devolucionesDiferencia: 0,
      devolucionesViejasTotal: 0,
      devolucionesViejasGanancia: 0,
      devolucionesViejasDiferencia: 0,
      gastosMonto: 0,
    },
  };
  const esHoy = (fecha?: string) => !!fecha && fechaLocal(fecha) === a.hoy.fecha;
  const fallidas: string[] = [];
  // Una tabla que falla no tumba el resto del agregado: se nombra en
  // `fallidas` (banner H-E2) y sus totales quedan a cero hasta el
  // reintento, igual que antes con la carga entera por tabla.
  const intentar = async (tabla: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      console.error('Error calculando agregados de ' + tabla + ':', e);
      fallidas.push(tabla);
    }
  };
  const contar = (tabla: string) => {
    a.conteos[tabla] = (a.conteos[tabla] || 0) + 1;
  };

  await intentar('ventas', () =>
    db.ventas.each((v) => {
      contar('ventas');
      if (!v.anulada && v.estadoConflicto) a.ventas.enConflicto.push(v);
      if (v.anulada) return;
      a.ventas.total += n(v.total);
      // Devoluciones: netean el total histórico y, fechadas en el
      // período, ventas/ganancia/diferencias del período (igual que
      // los getters del store; la caja va por el movCaja espejo).
      for (const d of devolucionesVenta(v)) {
        a.ventas.total -= n(d.totalDevuelto);
        if (esHoy(d.fecha)) {
          a.hoy.devolucionesTotal += n(d.totalDevuelto);
          a.hoy.devolucionesGanancia += n(d.gananciaRevertida);
          a.hoy.devolucionesDiferencia += n(d.diferenciaExtinguida);
          if (!esHoy(v.fecha)) {
            a.hoy.devolucionesViejasTotal += n(d.totalDevuelto);
            a.hoy.devolucionesViejasGanancia += n(d.gananciaRevertida);
            a.hoy.devolucionesViejasDiferencia += n(d.diferenciaExtinguida);
          }
        }
        if (enPeriodo(d.fecha)) {
          a.ventas.periodo -= n(d.totalDevuelto);
          a.ventas.gananciaBrutaPeriodo -= n(d.gananciaRevertida);
          a.ventas.diferenciasCobroPeriodo -= n(d.diferenciaExtinguida);
        }
        const fd = fechaMs(d.fecha);
        for (const { rangos } of limites) {
          const bucket = rangos.find((l) => fd >= l.iniMs && fd <= l.finMs)?.b;
          if (bucket) {
            bucket.v -= n(d.totalDevuelto);
            // Neta: la devolución también extingue parte de la falta
            // de cobro, que ya restó en el bucket de la venta.
            bucket.g -= n(d.gananciaRevertida) - n(d.diferenciaExtinguida);
          }
        }
      }
      if (metodoPagoDeVenta(v) === 'efectivo') a.ventas.efectivoTotal += efectivoDeVenta(v);
      if (esHoy(v.fecha)) {
        a.hoy.ventasMonto += n(v.total);
        a.hoy.ventasNum += 1;
        a.hoy.gananciaVentas += n(v.ganancia);
        a.hoy.diferenciasCobro += diferenciaCobroDeVenta(v);
      }
      if (cuentaEnPeriodoActual(v, periodoInicio)) {
        a.ventas.periodo += n(v.total);
        a.ventas.gananciaBrutaPeriodo += n(v.ganancia);
        a.ventas.diferenciasCobroPeriodo += diferenciaCobroDeVenta(v);
      }
      const f = fechaMs(v.fecha);
      for (const { rangos } of limites) {
        const bucket = rangos.find((l) => f >= l.iniMs && f <= l.finMs)?.b;
        if (bucket) {
          bucket.v += n(v.total);
          // Ganancia neta de la diferencia de cobro (zona F 7.11):
          // misma serie que datosVentas en memoria.
          bucket.g += n(v.ganancia) - diferenciaCobroDeVenta(v);
        }
      }
      for (const periodoTop of ['semana', 'mes'] as const) {
        if (f < (periodoTop === 'semana' ? iniSemanaTop : iniMesTop)) continue;
        const mapa = topMapas[periodoTop];
        for (const it of v.items || []) {
          if (it.anulado) continue; // ítem anulado: no cuenta en el top
          if (!mapa[it.productoId])
            mapa[it.productoId] = { id: it.productoId, nombre: it.nombre, cantidad: 0, ganancia: 0, ingresos: 0 };
          const acc = mapa[it.productoId] as ProductoTop;
          acc.cantidad += n(it.cantidad);
          acc.ganancia += n(it.ganancia);
          acc.ingresos += n(it.precio) * n(it.cantidad);
        }
      }
    })
  );
  a.ventas.enConflicto.sort((x, y) => (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : x.id < y.id ? -1 : 1));
  for (const vista of ['dia', 'semana', 'mes'] as const)
    a.ventas.series[vista] = seriesRangos[vista].map((b) => ({ v: b.v, g: b.g }));
  for (const periodoTop of ['semana', 'mes'] as const) {
    const lista = Object.values(topMapas[periodoTop]);
    a.ventas.top[periodoTop].vendidos = [...lista].sort((x, y) => y.cantidad - x.cantidad).slice(0, 6);
    a.ventas.top[periodoTop].margen = [...lista].sort((x, y) => y.ganancia - x.ganancia).slice(0, 6);
  }
  a.ventas.total = m(a.ventas.total);
  a.ventas.efectivoTotal = m(a.ventas.efectivoTotal);
  a.ventas.periodo = m(a.ventas.periodo);
  a.ventas.gananciaBrutaPeriodo = m(a.ventas.gananciaBrutaPeriodo);
  a.ventas.diferenciasCobroPeriodo = m(a.ventas.diferenciasCobroPeriodo);

  await intentar('compras', () =>
    db.compras.each((c) => {
      contar('compras');
      if (c.anulada) return;
      a.compras.total += n(c.total);
      if (enPeriodo(c.fecha)) a.compras.periodo += n(c.total);
    })
  );
  a.compras.total = m(a.compras.total);
  a.compras.periodo = m(a.compras.periodo);

  const porCategoria = new Map<string, number>();
  await intentar('gastos', () =>
    db.gastos.each((g) => {
      contar('gastos');
      a.gastos.total += n(g.monto);
      if (esHoy(g.fecha)) a.hoy.gastosMonto += n(g.monto);
      if (enPeriodo(g.fecha)) a.gastos.periodo += n(g.monto);
      const cat = g.categoria || 'Sin categoría';
      porCategoria.set(cat, (porCategoria.get(cat) || 0) + n(g.monto));
    })
  );
  a.gastos.total = m(a.gastos.total);
  a.gastos.periodo = m(a.gastos.periodo);
  a.gastos.porCategoria = [...porCategoria.entries()]
    .map(([cat, monto]) => ({ cat, monto: m(monto) }))
    .sort((x, y) => y.monto - x.monto);

  // Lotes origen de sobrantes, solo para valorar compensatorios
  // viejos sin aporteGanancia en el aporte del período.
  const lotesPorOrigen = new Map<string, Lote>();
  if (yaCargados?.lotes) {
    for (const l of yaCargados.lotes) {
      if (l.compraId && l.compraId.startsWith('aj-')) lotesPorOrigen.set(l.compraId, l);
    }
  } else {
    await intentar('lotes', () =>
      db.lotes.each((l) => {
        if (l.compraId && l.compraId.startsWith('aj-')) lotesPorOrigen.set(l.compraId, l);
      })
    );
  }
  await intentar('ajustes', () =>
    db.ajustes.each((aj) => {
      contar('ajustes');
      if (!enPeriodo(aj.fecha)) return;
      if (n(aj.cantidad) < 0) a.ajustes.mermasPeriodo += n(aj.costoPerdida);
      else if (n(aj.cantidad) > 0) a.ajustes.sobrantesPeriodoIds.push(aj.id);
      a.ajustes.aporteAjustesPeriodo += aporteGananciaAjuste(aj, lotesPorOrigen);
    })
  );
  a.ajustes.mermasPeriodo = m(a.ajustes.mermasPeriodo);
  a.ajustes.aporteAjustesPeriodo = m(a.ajustes.aporteAjustesPeriodo);

  await intentar('movCaja', () =>
    db.movCaja.each((x) => {
      contar('movCaja');
      a.movCaja.neto += x.tipo === 'ingreso' ? n(x.monto) : x.tipo === 'egreso' ? -n(x.monto) : 0;
      if (enPeriodo(x.fecha) && (x.concepto || '').startsWith('Ajuste por arqueo'))
        a.movCaja.ajustesArqueoPeriodo += x.tipo === 'ingreso' ? n(x.monto) : -n(x.monto);
    })
  );
  a.movCaja.neto = m(a.movCaja.neto);
  a.movCaja.ajustesArqueoPeriodo = m(a.movCaja.ajustesArqueoPeriodo);

  await intentar('capital', () =>
    db.capital.each((x) => {
      contar('capital');
      if (esCapitalInicial(x)) {
        if (!a.capital.inicialFila) a.capital.inicialFila = m(n(x.monto));
      } else a.capital.aportes += n(x.monto);
    })
  );
  a.capital.aportes = m(a.capital.aportes);

  await intentar('retiros', () =>
    db.retiros.each((r) => {
      contar('retiros');
      a.retiros.total += n(r.monto);
      if (r.tipoRetiro === 'capital') a.retiros.capital += n(r.monto);
      if ((r.tipoRetiro || 'ganancia') === 'ganancia') a.retiros.ganancia += n(r.monto);
    })
  );
  a.retiros.total = m(a.retiros.total);
  a.retiros.capital = m(a.retiros.capital);
  a.retiros.ganancia = m(a.retiros.ganancia);

  await intentar('socios', () =>
    db.socios.each((s) => {
      contar('socios');
      if (s.activo === false) return;
      a.socios.aportesActivos += n(s.aporte);
      a.socios.sumaPorcentajes += n(s.porcentaje);
    })
  );
  a.socios.aportesActivos = m(a.socios.aportesActivos);
  a.socios.sumaPorcentajes = m(a.socios.sumaPorcentajes);

  // Cierres es una fila por período: se retienen para aplicar la
  // regla de qué suma (oleada 2: fuera deshechos, descartados y
  // solapados sin elegir; último = último vigente).
  const cierresArranque: Cierre[] = [];
  if (yaCargados?.cierres) {
    cierresArranque.push(...yaCargados.cierres);
    a.conteos.cierres = cierresArranque.length;
  } else {
    await intentar('cierres', () =>
      db.cierres.each((c) => {
        contar('cierres');
        cierresArranque.push(c);
      })
    );
  }
  a.cierres.sumaGanancia = sumaGananciaCierresDe(cierresArranque);
  a.cierres.ultimo = ultimoCierreVigente(cierresArranque);

  a.hoy.ventasMonto = m(a.hoy.ventasMonto);
  a.hoy.gananciaVentas = m(a.hoy.gananciaVentas);
  a.hoy.diferenciasCobro = m(a.hoy.diferenciasCobro);
  a.hoy.devolucionesTotal = m(a.hoy.devolucionesTotal);
  a.hoy.devolucionesGanancia = m(a.hoy.devolucionesGanancia);
  a.hoy.devolucionesDiferencia = m(a.hoy.devolucionesDiferencia);
  a.hoy.devolucionesViejasTotal = m(a.hoy.devolucionesViejasTotal);
  a.hoy.devolucionesViejasGanancia = m(a.hoy.devolucionesViejasGanancia);
  a.hoy.devolucionesViejasDiferencia = m(a.hoy.devolucionesViejasDiferencia);
  a.hoy.gastosMonto = m(a.hoy.gastosMonto);

  agregadosArranque.value = a;
  return { agregados: a, fallidas };
}
