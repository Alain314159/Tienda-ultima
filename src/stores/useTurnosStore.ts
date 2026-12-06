/**
 * Store de Turnos de venta (cuadre por turno).
 *
 * Un turno es un periodo de trabajo con apertura y cierre, pensado para
 * cuando un empleado vende: se abre con el efectivo inicial y al cerrar
 * muestra las ventas del turno, el efectivo esperado (inicial + ventas),
 * el efectivo contado y la diferencia.
 *
 * El cierre de turno NO mueve caja ni genera asientos: es solo un
 * registro. Las ventas del turno ya se cuentan una vez por fecha en el
 * cuadre por período y en el cierre de período; si el cierre de turno
 * creara un movimiento de caja, la diferencia se contaría dos veces.
 *
 * La función se activaba con el interruptor "Cuadre por turno" en
 * Ajustes > Ventas (cfg.turnosActivos, apagado por defecto). APARCADA
 * por decisión de Alain (2026-12-06): el interruptor se quitó de
 * Ajustes y cargarCfg fuerza turnosActivos a false, así que no se
 * puede activar desde la app. Este store y PanelTurno se quedan tal
 * cual para después; E4 (compras en mitad de turno en el efectivo
 * esperado) queda sin efecto mientras los turnos estén aparcados y
 * calcularFlujoTurno no se toca por E4.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Turno } from '../types';
import { metodoPagoDeVenta } from '../types';
import { n, m } from '../utils/numero';
import { P, genId } from '../utils/id';
import { db } from '../db';
import { crearEnPeriodo } from '../utils/fecha';
import { useVentasStore } from './useVentasStore';
import { crearCargaPerezosa } from './cargaPerezosa';

// NOTA: gastos/fiados/capital/caja se instancian PEREZOSOS dentro de
// calcularFlujoTurno, no en el setup: capital → cierres → caja → capital
// ya es un ciclo que los stores resuelven con lazy, y turnos no debe
// añadir otro en la inicialización. En el momento de calcular (resumen en
// vivo o cierre) todos los stores ya existen.
import { useGastosStore } from './useGastosStore';
import { useFiadosStore } from './useFiadosStore';
import { useCapitalStore } from './useCapitalStore';
import { useCajaStore } from './useCajaStore';

export interface ResumenTurno {
  turno: Turno;
  ventas: number;
  numVentas: number;
  /** Efectivo esperado: inicial + ventas en efectivo + abonos + aportes +
   *  movCaja de ingresos − gastos de caja − retiros − movCaja de egresos. */
  efectivoEsperado: number;
  /** Desglose del efectivo esperado (E4): para que el cuadre se pueda
   *  auditar, no solo el total. */
  ventasEfectivo: number;
  abonos: number;
  aportes: number;
  gastosCaja: number;
  retiros: number;
  movIngresos: number;
  movEgresos: number;
}

export const useTurnosStore = defineStore('turnos', () => {
  // ===== STORES DEPENDIENTES =====
  const ventasStore = useVentasStore();

  // ===== ESTADO =====
  const turnos = ref<Turno[]>([]);

  // ===== GETTERS =====

  /** Turno abierto ahora mismo, si lo hay (solo puede haber uno). */
  const turnoAbierto = computed(() => {
    return turnos.value.find((t) => t.estado === 'abierto') || null;
  });

  /** Turnos ordenados por apertura (el más reciente primero). */
  const turnosOrdenados = computed(() => {
    return turnos.value
      .slice()
      .sort((a, b) => new Date(b.fechaApertura).getTime() - new Date(a.fechaApertura).getTime());
  });

  /** Turnos ya cerrados (historial), el más reciente primero. */
  const turnosCerrados = computed(() => turnosOrdenados.value.filter((t) => t.estado === 'cerrado'));

  /**
   * Resumen en vivo del turno abierto: ventas hasta ahora y efectivo
   * esperado. Null si no hay turno abierto.
   */
  const resumenAbierto = computed((): ResumenTurno | null => {
    const t = turnoAbierto.value;
    if (!t) return null;
    const r = calcularFlujoTurno(t, new Date());
    return {
      turno: t,
      ventas: r.ventas,
      numVentas: r.numVentas,
      // Efectivo esperado (E4): inicial + ventas EN EFECTIVO + abonos +
      // aportes + movCaja de ingresos − gastos de caja − retiros −
      // movCaja de egresos. Transferencia/tarjeta/fiado no son dinero en
      // el cajón; las ventas fiadas solo entran por sus abonos.
      efectivoEsperado: r.efectivoEsperado,
      ventasEfectivo: r.ventasEfectivo,
      abonos: r.abonos,
      aportes: r.aportes,
      gastosCaja: r.gastosCaja,
      retiros: r.retiros,
      movIngresos: r.movIngresos,
      movEgresos: r.movEgresos,
    };
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): `turnos` no se carga al arrancar (solo la usan
  // Reportes y la barra de turno de Ventas); cada vista la asegura al entrar.
  const cargaTurnos = crearCargaPerezosa(cargarTurnos);

  /**
   * Carga los turnos desde IndexedDB
   */
  async function cargarTurnos() {
    try {
      turnos.value = await db.turnos.toArray();
      cargaTurnos.marcarCargado();
    } catch (e) {
      console.error('Error cargando turnos:', e);
    }
  }

  /**
   * Flujo de caja de un turno [fechaApertura, hasta]: ventas no anuladas
   * y todos los movimientos de efectivo del rango. Las ventas anuladas no
   * cuentan (mismo criterio que el cuadre y el cierre de período); las
   * ventas de antes de la apertura tampoco. `ventas` es el total de
   * ingresos del turno (todos los métodos); `ventasEfectivo` solo las
   * cobradas en efectivo, que es lo que alimenta el efectivo esperado
   * (el resto no está en el cajón).
   *
   * E4 (lote C2): antes el efectivo esperado era solo inicial + ventas en
   * efectivo e ignoraba abonos, aportes, gastos, retiros y movimientos de
   * caja — un turno con un gasto o un abono descuadraba siempre.
   *
   * Sin doble conteo: los abonos y los gastos de caja YA tienen su espejo
   * en movCaja (movId en el abono / en el gasto), así que se cuentan UNA
   * vez por su fuente y sus espejos se excluyen del movCaja genérico. El
   * movCaja genérico que queda son arqueos y movimientos manuales. Los
   * aportes y retiros NO tienen espejo en movCaja (viven en capital /
   * retiros), así que se suman/restan directos. Un gasto viejo sin espejo
   * (saleDeCaja sin movId) también se resta por su fuente.
   *
   * Los aportes conservados de socios eliminados NO son dinero nuevo (el
   * aporte ya entró al crear el socio): se excluyen, igual que en
   * esAporteSinAsignar. Los aportes iniciales de socios creados en el
   * rango sí entran (su fecha es la de alta; no crean MovCapital).
   */
  function calcularFlujoTurno(
    turno: Turno,
    hasta: Date
  ): {
    ventas: number;
    numVentas: number;
    ventasEfectivo: number;
    abonos: number;
    aportes: number;
    gastosCaja: number;
    retiros: number;
    movIngresos: number;
    movEgresos: number;
    efectivoEsperado: number;
  } {
    const enTurno = crearEnPeriodo(new Date(turno.fechaApertura), hasta);
    const vs = ventasStore.ventas.filter((v) => !v.anulada && enTurno(v.fecha));
    const ventas = m(vs.reduce((s, v) => s + n(v.total), 0));
    const ventasEfectivo = m(vs.filter((v) => metodoPagoDeVenta(v) === 'efectivo').reduce((s, v) => s + n(v.total), 0));

    const fiadosStore = useFiadosStore();
    const abonos = m(
      fiadosStore.fiados
        .flatMap((f) => f.abonos || [])
        .filter((a) => enTurno(a.fecha))
        .reduce((s, a) => s + n(a.monto), 0)
    );

    const capitalStore = useCapitalStore();
    const aportes = m(
      capitalStore.capital
        .filter((x) => enTurno(x.fecha) && !x.socioEliminado && !(x.nota || '').startsWith('Aporte conservado'))
        .reduce((s, x) => s + n(x.monto), 0) +
        capitalStore.socios.filter((s) => s.fecha && enTurno(s.fecha)).reduce((s, x) => s + n(x.aporte), 0)
    );
    const retiros = m(capitalStore.retiros.filter((r) => enTurno(r.fecha)).reduce((s, r) => s + n(r.monto), 0));

    const gastosStore = useGastosStore();
    const gastosCaja = m(
      gastosStore.gastos.filter((g) => g.saleDeCaja !== false && enTurno(g.fecha)).reduce((s, g) => s + n(g.monto), 0)
    );

    // Espejos de abonos y gastos: ya contados por su fuente, fuera del
    // movCaja genérico (contarlos dos veces descuadraría al revés).
    const espejos = new Set<string>();
    gastosStore.gastos.forEach((g) => {
      if (g.movId) espejos.add(g.movId);
    });
    fiadosStore.fiados.forEach((f) => {
      (f.abonos || []).forEach((a) => {
        if (a.movId) espejos.add(a.movId);
      });
    });
    const cajaStore = useCajaStore();
    const movRango = cajaStore.movCaja.filter((x) => enTurno(x.fecha) && !espejos.has(x.id));
    const movIngresos = m(movRango.filter((x) => x.tipo === 'ingreso').reduce((s, x) => s + n(x.monto), 0));
    const movEgresos = m(movRango.filter((x) => x.tipo === 'egreso').reduce((s, x) => s + n(x.monto), 0));

    return {
      ventas,
      numVentas: vs.length,
      ventasEfectivo,
      abonos,
      aportes,
      gastosCaja,
      retiros,
      movIngresos,
      movEgresos,
      efectivoEsperado: m(
        n(turno.efectivoInicial) + ventasEfectivo + abonos + aportes + movIngresos - gastosCaja - retiros - movEgresos
      ),
    };
  }

  /**
   * Ventas no anuladas dentro del turno [fechaApertura, hasta].
   * Las ventas anuladas no cuentan (mismo criterio que el cuadre y el
   * cierre de período); las ventas de antes de la apertura tampoco.
   * `ventas` es el total de ingresos del turno (todos los métodos);
   * `ventasEfectivo` solo las cobradas en efectivo, que es lo que
   * alimenta el efectivo esperado (el resto no está en el cajón).
   * @deprecated Usar calcularFlujoTurno (E4: el turno mueve más caja que
   * las ventas). Se mantiene para no romper consumidores externos.
   */
  function calcularVentasTurno(
    turno: Turno,
    hasta: Date
  ): { ventas: number; numVentas: number; ventasEfectivo: number } {
    const r = calcularFlujoTurno(turno, hasta);
    return { ventas: r.ventas, numVentas: r.numVentas, ventasEfectivo: r.ventasEfectivo };
  }

  /**
   * Abre un turno con el efectivo inicial en caja.
   * Solo puede haber un turno abierto a la vez.
   */
  async function abrirTurno(efectivoInicial: number, vendedor = ''): Promise<Turno> {
    if (turnoAbierto.value) {
      throw new Error('Ya hay un turno abierto. Ciérralo antes de abrir otro.');
    }
    if (!isFinite(n(efectivoInicial)) || n(efectivoInicial) < 0) {
      throw new Error('El efectivo inicial no es válido');
    }
    const turno: Turno = {
      id: genId('t'),
      fechaApertura: new Date().toISOString(),
      fechaCierre: null,
      estado: 'abierto',
      vendedor: vendedor.trim(),
      efectivoInicial: m(n(efectivoInicial)),
    };
    await P(db.turnos, turno);
    await cargarTurnos();
    return turno;
  }

  /**
   * Cierra el turno abierto: calcula las ventas del turno, el efectivo
   * esperado y la diferencia contra el efectivo contado.
   *
   * NO registra ningún movimiento de caja ni asiento: la diferencia queda
   * guardada en el turno para que el dueño la vea; si hace falta ajustar
   * la caja, se hace con un arqueo, que es el que registra el ajuste.
   * Así el cierre de período cuenta las ventas del turno una sola vez.
   */
  async function cerrarTurno(efectivoContado: number, nota = ''): Promise<Turno> {
    const t = turnoAbierto.value;
    if (!t) {
      throw new Error('No hay ningún turno abierto.');
    }
    if (!isFinite(n(efectivoContado)) || n(efectivoContado) < 0) {
      throw new Error('El efectivo contado no es válido');
    }
    const ahora = new Date();
    const r = calcularFlujoTurno(t, ahora);
    const esperado = r.efectivoEsperado;
    const cerrado: Turno = {
      ...t,
      estado: 'cerrado',
      fechaCierre: ahora.toISOString(),
      ventas: r.ventas,
      numVentas: r.numVentas,
      efectivoEsperado: esperado,
      efectivoContado: m(n(efectivoContado)),
      diferencia: m(n(efectivoContado) - esperado),
      nota: nota.trim(),
      // E4: desglose del cuadre, para auditar el esperado en el historial.
      abonos: r.abonos,
      aportes: r.aportes,
      gastosCaja: r.gastosCaja,
      retiros: r.retiros,
      movIngresos: r.movIngresos,
      movEgresos: r.movEgresos,
    };
    await P(db.turnos, cerrado);
    await cargarTurnos();
    return cerrado;
  }

  /**
   * Carga todos los datos de turnos
   */
  async function cargarTodo() {
    await cargarTurnos();
  }

  // ===== EXPORTS =====
  return {
    turnos,
    turnoAbierto,
    turnosOrdenados,
    turnosCerrados,
    resumenAbierto,
    calcularFlujoTurno,
    cargarTurnos,
    turnosCargado: cargaTurnos.cargado,
    asegurarTurnos: cargaTurnos.asegurar,
    abrirTurno,
    cerrarTurno,
    cargarTodo,
  };
});

export default useTurnosStore;
