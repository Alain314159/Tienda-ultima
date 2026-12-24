/**
 * Store de obligaciones: cuentas por pagar a proveedores y gastos
 * recurrentes con aviso (oleada calma 2026-12-24). Tabla `pasivos`
 * (ver types/pasivos.ts para el modelo de dinero completo).
 *
 * Reglas que este store hace cumplir en la escritura, no solo en la
 * vista:
 * - Registrar una deuda crea su gasto devengado fuera de caja en la
 *   misma transacción: ganancia y libro bajan al deber, no al pagar.
 * - Pagar (deuda o recurrente) sale de caja en efectivo y no puede
 *   dejar la caja en negativo: se valida con el saldo fresco dentro
 *   de la transacción, mismo criterio que gasto de caja y compra.
 * - Un pago nunca supera el saldo de la deuda.
 * - Una deuda con pagos no se elimina (el dinero ya salió y su
 *   espejo vive en caja); sin pagos se elimina con su gasto.
 */
import { defineStore, getActivePinia } from 'pinia';
import { ref, computed } from 'vue';
import type { CicloPasivo, Gasto, Pasivo, PeriodicidadPasivo } from '../types';
import {
  AVISO_DIAS_DEFECTO,
  esRecurrente,
  estadoAvisoPasivo,
  reconciliarPasivo,
  saldoDePasivo,
  siguienteVencimiento,
} from '../types/pasivos';
import { n, m } from '../utils/numero';
import { fmt } from '../utils/formato';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { fechaValida, hoyLocal } from '../utils/fecha';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { db } from '../db';
import { saldoCajaFresco } from '../services/saldoCaja';
import { programarRegeneracionAsientos, type RefAfectado } from '../services/libroDiario';
import {
  claveIntencion,
  huellaDe,
  idMovDeGasto,
  limpiarIntencion,
  prepararIntencion,
} from '../services/diarioIntencion';
import { useConfigStore } from './useConfigStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { registrarCargaPasivos } from './registroCargaPasivos';

export interface DatosDeudaProveedor {
  acreedor: string;
  concepto?: string;
  categoria?: string;
  monto: number;
  vencimiento?: string | null;
  avisoDias?: number;
  nota?: string;
}

export interface DatosGastoRecurrente {
  acreedor: string;
  concepto?: string;
  categoria?: string;
  monto: number;
  periodicidad: PeriodicidadPasivo;
  vencimiento: string;
  avisoDias?: number;
  nota?: string;
}

function textoObligatorio(valor: string, mensaje: string, max = 120): string {
  const limpio = (valor || '').trim();
  if (!limpio) throw new Error(mensaje);
  if (limpio.length > max) throw new Error('El texto es demasiado largo (máx. ' + max + ' caracteres)');
  return limpio;
}

function montoPositivo(valor: number, mensaje: string): number {
  if (!Number.isFinite(valor) || valor <= 0) throw new Error(mensaje);
  return m(valor);
}

function avisoDiasValido(valor: number | undefined): number {
  if (valor === undefined || !Number.isFinite(valor)) return AVISO_DIAS_DEFECTO;
  return Math.min(30, Math.max(0, Math.floor(valor)));
}

function resultadoSeguro(r: Pasivo | null): Pasivo {
  if (!r) throw new Error('La operación no se completó: inténtalo de nuevo.');
  return r;
}

/** Tope del historial de ciclos: basta para detectar duplicados recientes. */
const MAX_CICLOS_CUBIERTOS = 24;

/** Añade un ciclo cubierto al historial (sin duplicar el mismo gesto). */
function conCicloCubierto(p: Pasivo, ciclo: CicloPasivo): CicloPasivo[] {
  const previos = Array.isArray(p.ciclosCubiertos) ? p.ciclosCubiertos : [];
  const ya = previos.some(
    (c) => c.ciclo === ciclo.ciclo && c.accion === ciclo.accion && (c.gastoId || null) === (ciclo.gastoId || null)
  );
  return (ya ? previos : [...previos, ciclo]).slice(-MAX_CICLOS_CUBIERTOS);
}

/** Claves de aviso de ciclo duplicado guardadas en un campo (`;`). */
function clavesAvisoCiclo(valor: string | null | undefined): string[] {
  return typeof valor === 'string'
    ? valor
        .split(';')
        .map((c) => c.trim())
        .filter(Boolean)
    : [];
}

/** Une claves de aviso sin duplicar, ordenadas por ciclo. */
function unirClavesAviso(...listas: string[][]): string | null {
  const claves = [...new Set(listas.flat())].sort((a, b) => {
    const ca = a.split('|')[0] ?? '';
    const cb = b.split('|')[0] ?? '';
    return ca < cb ? -1 : ca > cb ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
  return claves.length > 0 ? claves.join(';') : null;
}

function diaValido(dia: string | null | undefined, mensaje: string): string {
  const limpio = (dia || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limpio) || !fechaValida(limpio)) throw new Error(mensaje);
  return limpio;
}

export const usePasivosStore = defineStore('pasivos', () => {
  const configStore = useConfigStore();
  const pasivos = ref<Pasivo[]>([]);
  const cargas = crearRegistroCargas({ pasivos: cargarPasivos });

  const deudas = computed(() =>
    pasivos.value
      .filter((p) => !esRecurrente(p))
      .sort(
        (a, b) =>
          saldoDePasivo(b) - saldoDePasivo(a) || String(a.vencimiento || '').localeCompare(String(b.vencimiento || ''))
      )
  );
  const recurrentes = computed(() =>
    pasivos.value
      .filter((p) => esRecurrente(p))
      .sort((a, b) => String(a.vencimiento || '').localeCompare(String(b.vencimiento || '')))
  );
  const totalPorPagar = computed(() => m(deudas.value.reduce((s, p) => s + saldoDePasivo(p), 0)));
  /** Obligaciones que avisan hoy: vencidas o dentro de su ventana. */
  const porAvisar = computed(() => {
    const hoy = hoyLocal();
    return pasivos.value.filter((p) => estadoAvisoPasivo(p, hoy) !== 'al-dia');
  });
  const vencidas = computed(() => {
    const hoy = hoyLocal();
    return pasivos.value.filter((p) => estadoAvisoPasivo(p, hoy) === 'vencido');
  });

  async function cargarPasivos() {
    try {
      pasivos.value = await db.pasivos.toArray();
      cargas.pasivos.marcarCargado();
    } catch (e) {
      console.error('Error cargando proveedores y gastos fijos:', e);
      throw e;
    }
  }

  /** Refresca memoria y libro tras una escritura (refs = asientos afectados). */
  async function refrescar(refs: RefAfectado[]) {
    await cargarPasivos();
    const { recargarStores } = await import('./recarga');
    await recargarStores('gastos', 'movCaja').catch(() => undefined);
    programarRegeneracionAsientos(250, refs).catch((e) => console.warn('regenerar asientos', e));
  }

  /** Tablas que lee saldoCajaFresco: van en la transacción del pago. */
  const tablasPago = () => [
    db.pasivos,
    db.gastos,
    db.movCaja,
    db.cambios,
    db.ventas,
    db.compras,
    db.capital,
    db.socios,
    db.retiros,
    db.config,
  ];

  async function assertCajaAlcanza(monto: number, que: string) {
    const disponible = await saldoCajaFresco(n(configStore.capitalInicial));
    if (monto > disponible + 0.01) {
      throw new Error(
        'Efectivo en caja insuficiente para ' + que + ': son ' + fmt(monto) + ' y hay ' + fmt(disponible) + '.'
      );
    }
  }

  /**
   * Registra una cuenta por pagar a un proveedor. Nace el gasto
   * devengado fuera de caja: la deuda ya cuenta en ganancia y libro;
   * la caja se mueve cuando se pague.
   */
  async function crearDeudaProveedor(datos: DatosDeudaProveedor): Promise<Pasivo> {
    const acreedor = textoObligatorio(datos.acreedor, 'Escribe el nombre del proveedor');
    const monto = montoPositivo(datos.monto, 'Escribe el monto que se debe, mayor que 0');
    const concepto = (datos.concepto || '').trim().slice(0, 200);
    const categoria = (datos.categoria || '').trim() || 'Otros';
    const vencimiento = datos.vencimiento ? diaValido(datos.vencimiento, 'La fecha de vencimiento no es válida') : null;
    const ahora = new Date().toISOString();
    const gastoId = genId('g');
    const pasivoId = genId('pas');
    const pasivo: Pasivo = reconciliarPasivo({
      id: pasivoId,
      tipo: 'proveedor',
      fecha: ahora,
      acreedor,
      concepto,
      categoria,
      monto,
      vencimiento,
      avisoDias: avisoDiasValido(datos.avisoDias),
      nota: (datos.nota || '').trim().slice(0, 300) || undefined,
      gastoId,
      pagos: [],
    });
    const gasto: Gasto = {
      id: gastoId,
      fecha: ahora,
      categoria,
      concepto: concepto || 'Deuda con ' + acreedor,
      monto,
      nota: 'Cuenta por pagar a ' + acreedor + (vencimiento ? ' · vence el ' + vencimiento : ''),
      metodoPago: 'otro',
      saleDeCaja: false,
      movId: null,
      // Marca en el gasto: Caja lo reconoce como devengado de la
      // deuda (no editable/eliminable/reclasificable desde ahí) y
      // el vínculo sobrevive aunque un teléfono viejo no conozca
      // la tabla pasivos (conserva los campos que no entiende).
      pasivoId,
      origenPasivo: 'deuda',
    };
    await db.transaction('rw', [db.pasivos, db.gastos, db.cambios], async () => {
      await P(db.gastos, gasto);
      await P(db.pasivos, pasivo);
    });
    await refrescar([
      { tabla: 'gastos', id: gastoId },
      { tabla: 'pasivos', id: pasivo.id },
    ]);
    return pasivo;
  }

  /** Paga una parte o el saldo completo de una deuda, en efectivo. */
  async function pagarDeuda(id: string, montoCrudo: number, nota?: string): Promise<Pasivo> {
    const monto = montoPositivo(montoCrudo, 'Escribe el monto del pago, mayor que 0');
    // Diario de intención (7.12): apagón tras confirmar + reintento con
    // la misma huella reutiliza el id del pago y no duplica el egreso.
    const clave = claveIntencion('pagoProveedor', id);
    const { id: pagoId } = prepararIntencion({
      clave,
      tipo: 'pagoProveedor',
      huella: huellaDe([id, monto, (nota || '').trim()]),
      resumen: 'el pago de ' + fmt(monto) + ' a proveedor',
      prefijoId: 'pago',
      extra: { pasivoId: id },
    });
    let resultado: Pasivo | null = null;
    await db.transaction('rw', tablasPago(), async () => {
      const fresco = await db.pasivos.get(id);
      if (!fresco || esRecurrente(fresco)) throw new Error('Esta deuda ya no existe.');
      if ((fresco.pagos || []).some((p) => p.id === pagoId)) {
        resultado = fresco;
        return;
      }
      const saldo = saldoDePasivo(fresco);
      if (saldo <= 0) throw new Error('Esta deuda ya está saldada.');
      if (monto > saldo + 0.01) {
        throw new Error('El pago supera lo que se debe: el saldo es ' + fmt(saldo) + '.');
      }
      await assertCajaAlcanza(monto, 'pagar a ' + fresco.acreedor);
      const movId = 'mc-' + pagoId;
      const ahora = new Date().toISOString();
      await P(db.movCaja, {
        id: movId,
        fecha: ahora,
        tipo: 'egreso' as const,
        monto,
        concepto: 'Pago a proveedor: ' + fresco.acreedor,
        nota: (nota || '').trim().slice(0, 200) || undefined,
        metodoPago: 'efectivo',
      });
      resultado = reconciliarPasivo({
        ...fresco,
        pagos: [
          ...(fresco.pagos || []),
          { id: pagoId, fecha: ahora, monto, movId, nota: (nota || '').trim() || undefined },
        ],
      });
      await P(db.pasivos, resultado);
    });
    const refs: RefAfectado[] = [
      { tabla: 'pasivos', id },
      { tabla: 'movCaja', id: 'mc-' + pagoId },
    ];
    await refrescar(refs);
    limpiarIntencion(clave, pagoId);
    return resultadoSeguro(resultado);
  }

  /** Elimina una deuda sin pagos, con su gasto devengado. */
  async function eliminarDeuda(id: string): Promise<void> {
    let gastoId: string | null = null;
    await db.transaction('rw', [db.pasivos, db.gastos, db.cambios, db.config], async () => {
      const fresco = await db.pasivos.get(id);
      if (!fresco || esRecurrente(fresco)) throw new Error('Esta deuda ya no existe.');
      if ((fresco.pagos || []).length > 0 || (fresco.pagado && !fresco.gastoId)) {
        throw new Error('Esta deuda ya tiene pagos registrados: no se puede eliminar sin descuadrar la caja.');
      }
      // Período cerrado: eliminar borra también el gasto devengado,
      // y eso reescribiría la ganancia ya cerrada. Como el resto de
      // guardas E3, se rechaza y la salida es deshacer el cierre.
      const periodoInicio =
        ((await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined)?.periodoInicio ||
        configStore.periodoInicio;
      const gasto = fresco.gastoId ? await db.gastos.get(fresco.gastoId) : undefined;
      assertFechaEnPeriodoActual(gasto?.fecha || fresco.fecha, periodoInicio);
      gastoId = fresco.gastoId || null;
      await db.pasivos.delete(id);
      if (gastoId) await db.gastos.delete(gastoId);
    });
    await refrescar([{ tabla: 'pasivos', id }, ...(gastoId ? [{ tabla: 'gastos' as const, id: gastoId }] : [])]);
  }

  /** Crea la plantilla de un gasto recurrente (sin mover dinero). */
  async function crearRecurrente(datos: DatosGastoRecurrente): Promise<Pasivo> {
    const acreedor = textoObligatorio(datos.acreedor, 'Escribe el nombre del gasto fijo');
    const monto = montoPositivo(datos.monto, 'Escribe el monto habitual, mayor que 0');
    if (datos.periodicidad !== 'semanal' && datos.periodicidad !== 'mensual') {
      throw new Error('Elige si el gasto se repite cada semana o cada mes');
    }
    const vencimiento = diaValido(datos.vencimiento, 'Escribe la fecha del próximo pago');
    const pasivo: Pasivo = {
      id: genId('pas'),
      tipo: 'recurrente',
      fecha: new Date().toISOString(),
      acreedor,
      concepto: (datos.concepto || '').trim().slice(0, 200),
      categoria: (datos.categoria || '').trim() || 'Otros',
      monto,
      vencimiento,
      avisoDias: avisoDiasValido(datos.avisoDias),
      nota: (datos.nota || '').trim().slice(0, 300) || undefined,
      periodicidad: datos.periodicidad,
      activo: true,
      ultimoCiclo: null,
      ultimoGastoId: null,
      ciclosCubiertos: [],
    };
    await db.transaction('rw', [db.pasivos, db.cambios], async () => {
      await P(db.pasivos, pasivo);
    });
    await cargarPasivos();
    return pasivo;
  }

  /**
   * Paga el ciclo vigente de un gasto recurrente: nace el gasto de
   * caja normal por el monto real pagado y el vencimiento avanza un
   * ciclo. Si venía atrasado varios ciclos, el siguiente vencimiento
   * sigue en el pasado y el aviso continúa hasta ponerse al día.
   */
  async function pagarRecurrente(id: string, montoCrudo?: number): Promise<Pasivo> {
    // Diario de intención (7.12): la huella no lleva el vencimiento,
    // que ya avanzó si el intento anterior guardó; así el reintento
    // tras un apagón no paga el ciclo siguiente.
    const clave = claveIntencion('pagoRecurrente', id);
    const { id: gastoId } = prepararIntencion({
      clave,
      tipo: 'pagoRecurrente',
      huella: huellaDe([id, montoCrudo === undefined ? null : m(montoCrudo)]),
      resumen: 'el pago del gasto fijo',
      prefijoId: 'g',
      extra: { pasivoId: id },
    });
    let resultado: Pasivo | null = null;
    await db.transaction('rw', tablasPago(), async () => {
      const fresco = await db.pasivos.get(id);
      if (!fresco || !esRecurrente(fresco)) throw new Error('Este gasto fijo ya no existe.');
      if (await db.gastos.get(gastoId)) {
        resultado = fresco;
        return;
      }
      const monto = montoPositivo(montoCrudo ?? fresco.monto, 'Escribe el monto pagado, mayor que 0');
      await assertCajaAlcanza(monto, 'pagar ' + fresco.acreedor);
      const ahora = new Date().toISOString();
      const movId = idMovDeGasto(gastoId);
      const categoria = fresco.categoria || 'Otros';
      const concepto = fresco.concepto || fresco.acreedor;
      await P(db.movCaja, {
        id: movId,
        fecha: ahora,
        tipo: 'egreso' as const,
        monto,
        concepto: 'Gasto: ' + categoria + ' - ' + concepto,
        metodoPago: 'efectivo',
      });
      const cubierto = (fresco.vencimiento || hoyLocal()).slice(0, 10);
      const gasto: Gasto = {
        id: gastoId,
        fecha: ahora,
        categoria,
        concepto,
        monto,
        nota: 'Gasto fijo: ' + fresco.acreedor,
        metodoPago: 'efectivo',
        saleDeCaja: true,
        movId,
        pasivoId: fresco.id,
        origenPasivo: 'recurrente',
        cicloPasivo: cubierto,
      };
      await P(db.gastos, gasto);
      resultado = {
        ...fresco,
        monto,
        ultimoCiclo: cubierto,
        ultimoGastoId: gastoId,
        ultimoCicloAccion: 'pagado',
        ciclosCubiertos: conCicloCubierto(fresco, {
          ciclo: cubierto,
          accion: 'pagado',
          gastoId,
          monto,
          fecha: ahora,
        }),
        vencimiento: siguienteVencimiento(cubierto, fresco.periodicidad || 'mensual'),
      };
      await P(db.pasivos, resultado);
    });
    await refrescar([{ tabla: 'gastos', id: gastoId }]);
    limpiarIntencion(clave, gastoId);
    return resultadoSeguro(resultado);
  }

  /** Salta el ciclo vigente sin registrar gasto (p. ej. mes sin alquiler). */
  async function saltarRecurrente(id: string): Promise<Pasivo> {
    let resultado: Pasivo | null = null;
    await db.transaction('rw', [db.pasivos, db.cambios], async () => {
      const fresco = await db.pasivos.get(id);
      if (!fresco || !esRecurrente(fresco)) throw new Error('Este gasto fijo ya no existe.');
      const cubierto = (fresco.vencimiento || hoyLocal()).slice(0, 10);
      resultado = {
        ...fresco,
        ultimoCiclo: cubierto,
        ultimoGastoId: null,
        ultimoCicloAccion: 'saltado',
        ciclosCubiertos: conCicloCubierto(fresco, {
          ciclo: cubierto,
          accion: 'saltado',
          gastoId: null,
          fecha: new Date().toISOString(),
        }),
        vencimiento: siguienteVencimiento(cubierto, fresco.periodicidad || 'mensual'),
      };
      await P(db.pasivos, resultado);
    });
    await cargarPasivos();
    return resultadoSeguro(resultado);
  }

  async function alternarActivoRecurrente(id: string): Promise<Pasivo> {
    let resultado: Pasivo | null = null;
    await db.transaction('rw', [db.pasivos, db.cambios], async () => {
      const fresco = await db.pasivos.get(id);
      if (!fresco || !esRecurrente(fresco)) throw new Error('Este gasto fijo ya no existe.');
      resultado = { ...fresco, activo: fresco.activo === false };
      await P(db.pasivos, resultado);
    });
    await cargarPasivos();
    return resultadoSeguro(resultado);
  }

  /**
   * Marca revisado el aviso de ciclos duplicados (el dueño ya
   * comprobó en Caja si fue el mismo pago y corrigió el gasto que
   * sobraba). Todas las claves del aviso se ACUMULAN en las ya
   * revisadas para que la fusión no reavise ningún ciclo.
   */
  async function marcarCicloDuplicadoRevisado(id: string): Promise<Pasivo> {
    let resultado: Pasivo | null = null;
    await db.transaction('rw', [db.pasivos, db.cambios], async () => {
      const fresco = await db.pasivos.get(id);
      if (!fresco || !esRecurrente(fresco)) throw new Error('Este gasto fijo ya no existe.');
      resultado = {
        ...fresco,
        cicloDuplicadoRevisado: unirClavesAviso(
          clavesAvisoCiclo(fresco.cicloDuplicadoRevisado),
          clavesAvisoCiclo(fresco.avisoCicloDuplicado)
        ),
        avisoCicloDuplicado: null,
      };
      await P(db.pasivos, resultado);
    });
    await cargarPasivos();
    return resultadoSeguro(resultado);
  }

  /** Elimina la plantilla; los gastos ya pagados quedan en el historial. */
  async function eliminarRecurrente(id: string): Promise<void> {
    await db.transaction('rw', [db.pasivos, db.cambios], async () => {
      const fresco = await db.pasivos.get(id);
      if (!fresco || !esRecurrente(fresco)) throw new Error('Este gasto fijo ya no existe.');
      await db.pasivos.delete(id);
    });
    await cargarPasivos();
  }

  // `recarga.ts` refresca esta tabla tras sync/importación sin
  // importarla (rompería el ciclo recarga ↔ este store): el store se
  // anota en el registro de su Pinia al crearse.
  const piniaActiva = getActivePinia();
  if (piniaActiva) {
    registrarCargaPasivos(piniaActiva, {
      cargar: cargarPasivos,
      asegurar: cargas.pasivos.asegurar,
      carga: {
        get cargado() {
          return cargas.pasivos.cargado.value;
        },
        invalidar: () => cargas.pasivos.invalidar(),
      },
    });
  }

  return {
    pasivos,
    deudas,
    recurrentes,
    totalPorPagar,
    porAvisar,
    vencidas,
    cargarPasivos,
    cargado: cargas.pasivos.cargado,
    asegurarPasivos: cargas.pasivos.asegurar,
    crearDeudaProveedor,
    pagarDeuda,
    eliminarDeuda,
    crearRecurrente,
    pagarRecurrente,
    saltarRecurrente,
    alternarActivoRecurrente,
    marcarCicloDuplicadoRevisado,
    eliminarRecurrente,
    cargas,
  };
});

export default usePasivosStore;
