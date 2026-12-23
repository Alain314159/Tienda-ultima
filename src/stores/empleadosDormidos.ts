/**
 * Puerta de carga de los stores de empleados/cuentas dormidos
 * (ADR-0015, llave `CUENTAS_EMPLEADOS_ACTIVO` apagada).
 *
 * Dormir de verdad (2026-12-22): el código vivo (App, router, Ventas,
 * Fiados, Caja, Resúmenes, indicador de sync, «Nube y sincronización»,
 * cobro, abonos y la red WiFi) ya NO importa estáticamente
 * `useEmpleadoStore`, `useEquipoStore` ni `useTurnosStore`. Antes esos
 * imports arrastraban los stores y sus servicios
 * (`sesionEmpleado`, `empleados`, `revocacion`…) al bundle de arranque
 * y al precache del service worker aunque ninguna pantalla de
 * empleados pudiera abrirse. Ahora:
 *
 * - Con la llave apagada nadie llama a `cargarStoresEmpleados()` y los
 *   chunks dormidos no se descargan ni se precachean (ver
 *   `globIgnores` en vite.config.ts). La app lee el sustituto en
 *   reposo de abajo, que es exactamente el estado «sin sesión de
 *   empleado, sin equipo, sin turno» que ya veía con la llave apagada.
 * - Con la llave encendida, cada pantalla viva pide la carga en su
 *   setup y el computed se intercambia por el store real en cuanto el
 *   import() dinámico resuelve: reactivar sigue siendo poner la llave
 *   en `true` (más los pasos de ADR-0015), sin tocar este archivo.
 * - Los turnos tienen una puerta propia (`cargarTurnosDormido`): el
 *   aviso «hay un turno abierto» de Caja y el cuadre por turno de
 *   Resúmenes dependen de `cfg.turnosActivos`/del enlace profundo, no
 *   de la llave de cuentas, así que ese chunk se pide solo si hace
 *   falta y tampoco va en el precache.
 *
 * Las vistas dormidas (Equipo, Turnos y empleados, La tienda ahora
 * mismo, PanelTurno) importan los stores reales directamente: sus
 * chunks ya están fuera del precache y solo existen con la llave
 * encendida.
 */
import { computed, shallowRef } from 'vue';
import { getActivePinia } from 'pinia';
import type { Pinia } from 'pinia';
import type { ComputedRef } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import type { useEmpleadoStore } from './useEmpleadoStore';
import type { useEquipoStore } from './useEquipoStore';
import type { useTurnosStore } from './useTurnosStore';
import type { useAvisosStore } from './useAvisosStore';

export type EmpleadoStore = ReturnType<typeof useEmpleadoStore>;
export type EquipoStore = ReturnType<typeof useEquipoStore>;
export type TurnosStore = ReturnType<typeof useTurnosStore>;
export type AvisosStore = ReturnType<typeof useAvisosStore>;

const empleadoReal = shallowRef<EmpleadoStore | null>(null);
const equipoReal = shallowRef<EquipoStore | null>(null);
const turnosReal = shallowRef<TurnosStore | null>(null);
const avisosReal = shallowRef<AvisosStore | null>(null);

/**
 * Sustitutos en reposo: el mismo estado inicial que los stores reales
 * sin sesión, sin equipo cargado y sin turnos. Solo exponen lo que el
 * código vivo lee con la llave apagada; las acciones son no-op porque
 * ningún camino vivo puede dispararlas sin sesión de empleado (las
 * pantallas que las llaman están tras la llave y, al encenderla, el
 * store real sustituye a este antes de que se puedan tocar).
 */
const empleadoEnReposo = {
  empleadoActivo: null,
  sesion: null,
  vinculo: 'sin-cuenta',
  entradaPorNube: false,
  ocupado: false,
  error: '',
  bloqueado: false,
  revocado: false,
  haySesionEmpleado: false,
  correoVinculo: null,
  cargarSesion: async () => undefined,
  refrescarVinculo: async () => undefined,
  comprobarVinculacion: async () => undefined,
  comprobarEstadoTrasSync: async () => undefined,
  aplicarRevocacion: async () => undefined,
  iniciarSesion: async () => undefined,
  cerrarSesion: async () => undefined,
} as unknown as EmpleadoStore;

const equipoEnReposo = {
  empleados: [],
  dispositivos: [],
  miembros: [],
  invitaciones: {},
  cortesPendientes: [],
  empleadosActivos: [],
  empleadosRevocados: [],
  solicitudesPendientes: [],
  cargarTodo: async () => undefined,
  cargaEquipo: {
    cargado: false,
    asegurar: async () => undefined,
    marcarCargado: () => undefined,
    cargar: async () => undefined,
  },
  empleadoPorId: () => undefined,
  miembroDeEmpleado: () => undefined,
  invitacionDeEmpleado: () => undefined,
  caminoDe: () => undefined,
  ultimoContactoDe: () => null,
  revocacionPendienteDe: () => false,
  cortePendienteDe: () => false,
  textoInvitacionDe: () => '',
  cargas: {},
} as unknown as EquipoStore;

const turnosEnReposo = {
  turnos: [],
  turnoAbierto: null,
  turnosOrdenados: [],
  turnosCerrados: [],
  resumenAbierto: null,
  cargarTurnos: async () => undefined,
  turnosCargado: false,
  asegurarTurnos: async () => undefined,
  cargarTodo: async () => undefined,
  cargas: {},
} as unknown as TurnosStore;

/** Store de empleado para pantallas vivas: real si ya cargó, reposo si no. */
export function useEmpleadoDormido(): ComputedRef<EmpleadoStore> {
  return computed(() => empleadoReal.value ?? empleadoEnReposo);
}

/** Store de equipo para pantallas vivas: real si ya cargó, reposo si no. */
export function useEquipoDormido(): ComputedRef<EquipoStore> {
  return computed(() => equipoReal.value ?? equipoEnReposo);
}

const avisosEnReposo = {
  avisos: [],
  cargaAvisos: {
    cargado: false,
    asegurar: async () => undefined,
    marcarCargado: () => undefined,
    cargar: async () => undefined,
  },
  cargarAvisos: async () => undefined,
  avisosDe: () => [],
  avisosSinLeerDe: () => [],
  tieneSinLeer: () => false,
  marcarLeido: async () => null,
  cargas: {},
} as unknown as AvisosStore;

/** Store de avisos del jefe para Ventas: real si ya cargó, reposo si no. */
export function useAvisosDormido(): ComputedRef<AvisosStore> {
  return computed(() => avisosReal.value ?? avisosEnReposo);
}

/** Store de turnos para pantallas vivas: real si ya cargó, reposo si no. */
export function useTurnosDormido(): ComputedRef<TurnosStore> {
  return computed(() => turnosReal.value ?? turnosEnReposo);
}

/**
 * Lectura síncrona fuera de componentes (firma de venta/abono, red
 * WiFi): el store real si ya se cargó; si no, el reposo («sin sesión»,
 * que es la verdad con la llave apagada y también antes de que la
 * carga termine con la llave encendida).
 */
export function empleadoSiCargado(): EmpleadoStore {
  return empleadoReal.value ?? empleadoEnReposo;
}

let cargaEmpleados: Promise<void> | null = null;
let cargaEmpleado: Promise<void> | null = null;
let cargaEquipo: Promise<void> | null = null;
let cargaTurnos: Promise<void> | null = null;
/**
 * Pinia con la que se instanciaron los stores reales. En la app hay
 * una sola Pinia toda la sesión; si la activa cambia (tests que crean
 * una Pinia por caso), los stores guardados serían de la Pinia vieja
 * y hay que reinstanciarlos en la nueva.
 */
let piniaCargada: Pinia | undefined;

/**
 * Si la Pinia activa cambió desde la última carga, descarta todas las
 * cargas guardadas (los stores reales serían de la Pinia vieja). Se
 * hace síncrono y una sola vez: si cada cargar* lo mirara por su
 * cuenta, la primera en correr marcaría la Pinia nueva y las demás
 * creerían que no cambió nada.
 */
function sincronizarPinia(): void {
  const activa = getActivePinia();
  if (!activa) return;
  if (piniaCargada && activa !== piniaCargada) {
    cargaEmpleados = null;
    cargaEmpleado = null;
    cargaEquipo = null;
    cargaTurnos = null;
  }
  piniaCargada = activa;
}

/**
 * Cachea la promesa de carga SOLO si resuelve: si el chunk falla
 * (sin internet la primera vez, un despliegue a medias…), la promesa
 * rechazada se descarta para que la próxima llamada reintente de
 * verdad. Antes la rechazada quedaba cacheada y todo lo que esperaba
 * la carga (cobro, abono, Caja, Resúmenes) fallaba para siempre en
 * esa sesión, aunque volviera la conexión.
 */
function cargarConReintento(
  leer: () => Promise<void> | null,
  guardar: (p: Promise<void> | null) => void,
  cargar: () => Promise<void>
): Promise<void> {
  const existente = leer();
  if (existente) return existente;
  let base: Promise<void>;
  try {
    base = cargar();
  } catch (e) {
    base = Promise.reject(e);
  }
  const promesa: Promise<void> = base.catch((e: unknown) => {
    if (leer() === promesa) guardar(null);
    throw e;
  });
  guardar(promesa);
  return promesa;
}

/**
 * Carga los tres stores dormidos (solo con la llave encendida; con la
 * llave apagada resuelve sin importar nada). Idempotente: las
 * pantallas vivas lo piden en su setup y comparten la misma promesa.
 */
export function cargarStoresEmpleados(): Promise<void> {
  if (!CUENTAS_EMPLEADOS_ACTIVO) return Promise.resolve();
  sincronizarPinia();
  return cargarConReintento(
    () => cargaEmpleados,
    (p) => {
      cargaEmpleados = p;
    },
    async () => {
      const [empleado, equipo, avisos] = await Promise.all([
        import('./useEmpleadoStore'),
        import('./useEquipoStore'),
        import('./useAvisosStore'),
      ]);
      empleadoReal.value = empleado.useEmpleadoStore();
      equipoReal.value = equipo.useEquipoStore();
      avisosReal.value = avisos.useAvisosStore();
      await cargarTurnosDormido();
    }
  );
}

/**
 * Carga solo el store del empleado activo (lo que necesita el guard
 * del router para decidir; equipo/avisos/turnos no hacen falta ahí).
 * Solo con la llave encendida.
 */
export function cargarEmpleadoDormido(): Promise<void> {
  if (!CUENTAS_EMPLEADOS_ACTIVO) return Promise.resolve();
  sincronizarPinia();
  return cargarConReintento(
    () => cargaEmpleado,
    (p) => {
      cargaEmpleado = p;
    },
    async () => {
      const empleado = await import('./useEmpleadoStore');
      empleadoReal.value = empleado.useEmpleadoStore();
    }
  );
}

/**
 * Carga solo el store de equipo, sin mirar la llave de cuentas: lo
 * pide «Ventas en conflicto» cuando una venta en conflicto la vendió
 * un empleado y hay que mostrar su nombre (la vista es viva con la
 * llave apagada; el chunk solo se descarga en ese caso).
 */
export function cargarEquipoDormido(): Promise<void> {
  sincronizarPinia();
  return cargarConReintento(
    () => cargaEquipo,
    (p) => {
      cargaEquipo = p;
    },
    async () => {
      const equipo = await import('./useEquipoStore');
      equipoReal.value = equipo.useEquipoStore();
    }
  );
}

/**
 * Carga solo el store de turnos, sin mirar la llave de cuentas: lo
 * piden Caja (aviso de turno abierto con `cfg.turnosActivos`) y
 * Resúmenes (cuadre enlazado por `?turno=`). Sin esa necesidad nadie
 * lo llama y el chunk no se descarga.
 */
export function cargarTurnosDormido(): Promise<void> {
  sincronizarPinia();
  return cargarConReintento(
    () => cargaTurnos,
    (p) => {
      cargaTurnos = p;
    },
    async () => {
      const turnos = await import('./useTurnosStore');
      turnosReal.value = turnos.useTurnosStore();
    }
  );
}

/**
 * Firma de venta/abono best-effort: si el chunk dormido no carga
 * (sin internet la primera vez), cobrar NO se cae: se firma como
 * jefe (el reposo, sin vendedor) y `firmaSinSaber` avisa a quien
 * llama para que lo diga, porque pudo ser un empleado. Si el store
 * real ya estaba cargado de antes, la firma es la suya y no hay
 * aviso aunque otra parte de la carga falle.
 */
export async function empleadoParaFirmar(): Promise<{ empleado: EmpleadoStore; firmaSinSaber: boolean }> {
  try {
    await cargarStoresEmpleados();
    return { empleado: empleadoSiCargado(), firmaSinSaber: false };
  } catch (e) {
    console.warn('empleados dormidos: no cargó el chunk para firmar; se firma como jefe', e);
    return { empleado: empleadoSiCargado(), firmaSinSaber: empleadoReal.value === null };
  }
}
