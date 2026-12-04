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
 * La función se activa con el interruptor "Cuadre por turno" en
 * Ajustes > Ventas (cfg.turnosActivos, apagado por defecto): con el
 * interruptor apagado no se muestra en ningún sitio.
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

export interface ResumenTurno {
  turno: Turno;
  ventas: number;
  numVentas: number;
  /** Efectivo esperado: inicial + ventas del turno. */
  efectivoEsperado: number;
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
    const r = calcularVentasTurno(t, new Date());
    return {
      turno: t,
      ventas: r.ventas,
      numVentas: r.numVentas,
      // Efectivo esperado: inicial + ventas EN EFECTIVO del turno.
      // Transferencia/tarjeta/fiado no son dinero en el cajón.
      efectivoEsperado: m(n(t.efectivoInicial) + r.ventasEfectivo),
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
   * Ventas no anuladas dentro del turno [fechaApertura, hasta].
   * Las ventas anuladas no cuentan (mismo criterio que el cuadre y el
   * cierre de período); las ventas de antes de la apertura tampoco.
   * `ventas` es el total de ingresos del turno (todos los métodos);
   * `ventasEfectivo` solo las cobradas en efectivo, que es lo que
   * alimenta el efectivo esperado (el resto no está en el cajón).
   */
  function calcularVentasTurno(
    turno: Turno,
    hasta: Date
  ): { ventas: number; numVentas: number; ventasEfectivo: number } {
    const enTurno = crearEnPeriodo(new Date(turno.fechaApertura), hasta);
    const vs = ventasStore.ventas.filter((v) => !v.anulada && enTurno(v.fecha));
    return {
      ventas: m(vs.reduce((s, v) => s + n(v.total), 0)),
      numVentas: vs.length,
      ventasEfectivo: m(
        vs.filter((v) => metodoPagoDeVenta(v) === 'efectivo').reduce((s, v) => s + n(v.total), 0)
      ),
    };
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
    const r = calcularVentasTurno(t, ahora);
    const esperado = m(n(t.efectivoInicial) + r.ventasEfectivo);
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
    cargarTurnos,
    turnosCargado: cargaTurnos.cargado,
    asegurarTurnos: cargaTurnos.asegurar,
    abrirTurno,
    cerrarTurno,
    cargarTodo,
  };
});

export default useTurnosStore;
