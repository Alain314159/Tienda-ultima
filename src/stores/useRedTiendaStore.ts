/**
 * Red de la tienda (Lote A7, diseño §3.4): presencia, camino y selector.
 *
 * Un solo store para «por dónde van los datos ahora mismo»:
 * - `camino`: 'local' (canal persistente WebRTC con el jefe/empleado, < 1 s),
 *   'nube' (Supabase, segundos) u 'offline' (sin camino: se vende igual y
 *   los cambios quedan en cola, «se pasarán solas»).
 * - `presencia`: por empleado, camino actual + último contacto (lo que
 *   Equipo ya mostraba por `dispositivos`, ahora en vivo por latido).
 * - `textoIndicador`: «En red local · 2 empleados» / «Por nube · al día · hoy 10:32» / «Sin conexión · N cambios en cola» (diseño §3.4).
 *
 * MODO SOLO: `hayEquipo` es false sin empleados emparejados (jefe solo, o
 * empleado sin sesión) y el store no crea ningún canal ni cambia nada:
 * el indicador sigue siendo el de siempre y el usuario usa la app como
 * siempre. El canal persistente y el indicador de camino solo se activan
 * cuando hay empleados emparejados.
 *
 * El store es el dueño de los `CanalPersistente` (uno por peer: el jefe
 * es el hub en estrella, diseño §3.2). La fábrica de cada canal abre
 * WebRTC por señalización con el código de sala recordado; sin código de
 * sala (emparejamiento solo por QR) no hay reapertura automática: el
 * canal queda en `sin-red` y lo reabre «Volver a conectar» en SyncWifi.
 * La nube sigue siendo el respaldo: `sincronizarAhora()` empuja por
 * local si hay canal y si no, cae a `useNubeStore.sincronizarAhora()`.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { db, seguimiento } from '../db';
import { P } from '../utils/persistencia';
import { fmtUltimaSync } from '../utils/formato';
import { online } from '../services/conectividad';
import { contarVentasEnCola } from '../sync/nube';
// Oleada 3: estático — recarga ya estaba en el grafo inicial (varios
// stores y vistas lo importan estático); el import() dinámico de
// alDelta era inefectivo. recarga resuelve cada store con import()
// dentro de sus funciones, así que no hay ciclo en tiempo de carga.
import { recargarTrasSync } from './recarga';
import { canalEncuentroWifi, canalSenalWifi } from '../sync/nube';
import {
  anunciarSala,
  buscarIdSala,
  crearOferta,
  unirseASala,
  esperarUnionPorSenal,
  vigilarConexion,
} from '../sync/webrtc';
import type { Canal } from '../sync/enlace';
import {
  CanalPersistente,
  almacenGlobal,
  leerEmparejamientos,
  olvidarEmparejamiento,
  recordarEmparejamiento,
} from '../sync/canalPersistente';
import type { EmparejamientoRecordado, EstadoCanal, Latido, RolCanal } from '../sync/canalPersistente';
import { useNubeStore } from './useNubeStore';
import { empleadoSiCargado } from './empleadosDormidos';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { esTiendaPrincipal, identidadTiendaActiva } from '../sync/tiendaSync';

export type CaminoTienda = 'local' | 'nube' | 'offline';

export interface PresenciaEmpleado {
  empleadoId: string;
  nombre: string;
  camino: CaminoTienda;
  ultimoContacto: string | null;
  dispositivo: string | null;
  conectadoLocal: boolean;
  /**
   * Ventas sin sincronizar que anunció el teléfono en su último latido
   * (Lote A10, cierre de día). null = sin dato (sin latido reciente).
   */
  pendientes?: number | null;
}

/** El teléfono no pregunta: local si lo hay, nube si hay sesión, si no offline. */
export function elegirCamino(o: { local: boolean; online: boolean; sesionNube: boolean }): CaminoTienda {
  if (o.local) return 'local';
  if (o.online && o.sesionNube) return 'nube';
  return 'offline';
}

/** «ahora mismo» / «hace 2 min» / «hace 3 h» / «hace 2 días» / «nunca». */
export function haceTiempo(iso: string | null, ahoraMs: number = Date.now()): string {
  if (!iso) return 'nunca';
  const ms = ahoraMs - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'ahora mismo';
  if (ms < 60_000) return 'ahora mismo';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return `hace ${d} ${d === 1 ? 'día' : 'días'}`;
}

/** Texto del indicador por camino (diseño §3.4, tabla). */
export function textoIndicadorCamino(
  camino: CaminoTienda,
  conectadosLocal: number,
  ultimaSync: string | null,
  cambiosEnCola: number,
  ahoraMs: number = Date.now()
): string {
  if (camino === 'local') {
    // ADR-0015: sin cuentas no se habla de empleados en el indicador.
    if (!CUENTAS_EMPLEADOS_ACTIVO) return 'En red local';
    return `En red local · ${conectadosLocal} ${conectadosLocal === 1 ? 'empleado' : 'empleados'}`;
  }
  if (camino === 'nube') {
    // Pieza 11: fecha llana, no «hace 2 min» sin día.
    return ultimaSync ? `Por nube · al día · ${fmtUltimaSync(ultimaSync, ahoraMs)}` : 'Por nube · sin sync aún';
  }
  return `Sin conexión · ${cambiosEnCola} ${cambiosEnCola === 1 ? 'cambio' : 'cambios'} en cola`;
}

/** La sala del jefe espera al empleado hasta 5 min, como en SyncWifi. */
export const ESPERA_SALA_JEFE_MS = 300_000;

export const useRedTiendaStore = defineStore('redTienda', () => {
  const estado = ref<EstadoCanal>('apagado');
  /** ¿Hay empleados emparejados? Sin ellos, nada de esto se activa. */
  const hayEquipo = ref(false);
  /** ¿Este teléfono es el lado jefe (hub) o el lado empleado? */
  const esJefe = ref(true);
  const presencia = ref<Record<string, PresenciaEmpleado>>({});
  const cambiosEnCola = ref(0);
  /** ¿Hay empleados pero aún sin emparejamiento recordado? (Falta el QR.) */
  const emparejamientosPendientes = computed(
    () => hayEquipo.value && leerEmparejamientos(almacenGlobal()).length === 0
  );

  const nube = useNubeStore();
  const controladores = new Map<string, CanalPersistente>();
  const conectadosLocal = computed(() => Object.values(presencia.value).filter((p) => p.conectadoLocal).length);
  const camino = computed<CaminoTienda>(() =>
    elegirCamino({ local: conectadosLocal.value > 0, online: online.value, sesionNube: !!nube.sesionCorreo })
  );
  const textoIndicador = computed(() =>
    hayEquipo.value
      ? textoIndicadorCamino(camino.value, conectadosLocal.value, nube.ultimaSync, cambiosEnCola.value)
      : null
  );
  /** Latencia del último empuje local confirmado (ms), si la hay. */
  const ultimaLatenciaMs = computed(() => {
    const latencias = [...controladores.values()]
      .map((c) => c.ultimaLatenciaMs)
      .filter((v): v is number => typeof v === 'number');
    return latencias.length ? Math.min(...latencias) : null;
  });

  let iniciado = false;
  let empleadoIdActivo: string | null = null;
  let nombreLocal = 'Jefe';
  /** Última persistencia de `ultimaVezVisto` por dispositivo (tope 1/min). */
  const ultimoPersistido = new Map<string, number>();

  async function actualizarCambiosEnCola(): Promise<void> {
    try {
      cambiosEnCola.value = await contarVentasEnCola({ db, seg: seguimiento });
    } catch {
      // Best-effort: el contador se queda con el valor viejo.
    }
  }

  /**
   * Decide si hay equipo y de qué lado está este teléfono. Empleado con
   * sesión manda sobre jefe: un teléfono con empleado activo es terminal,
   * aunque el jefe también tenga empleados creados.
   */
  async function actualizarHayEquipo(): Promise<boolean> {
    // ADR-0015: con las cuentas desactivadas no hay equipo que
    // detectar: no se abre el canal persistente jefe/empleado ni se
    // muestra el indicador de camino. Compartir por WiFi a mano sigue
    // disponible en su panel.
    if (!CUENTAS_EMPLEADOS_ACTIVO) {
      hayEquipo.value = false;
      return false;
    }
    // Multi-tienda: el equipo (jefe/empleados) es de la tienda
    // principal, como la membresía del servidor. En otra tienda no se
    // abre el canal persistente: un emparejamiento recordado de la
    // principal no puede empujar sus deltas dentro de otra base.
    if (!esTiendaPrincipal(identidadTiendaActiva())) {
      hayEquipo.value = false;
      return false;
    }
    // Dormir de verdad (ADR-0015): estos stores dormidos se piden por
    // import() dinámico solo con la llave encendida (esta función ya
    // salió arriba con la llave apagada); la red WiFi entre teléfonos
    // del dueño no los descarga ni los precachea.
    const { useEmpleadoStore } = await import('./useEmpleadoStore');
    const emp = useEmpleadoStore();
    try {
      await emp.cargarSesion();
      if (emp.empleadoActivo) {
        hayEquipo.value = true;
        esJefe.value = false;
        empleadoIdActivo = emp.empleadoActivo.id;
        nombreLocal = emp.empleadoActivo.nombre;
        return true;
      }
    } catch {
      // Sin sesión de empleado: puede ser el jefe.
    }
    try {
      const { useEquipoStore } = await import('./useEquipoStore');
      const eq = useEquipoStore();
      await eq.cargarTodo();
      hayEquipo.value = eq.empleadosActivos.length > 0;
      esJefe.value = true;
      empleadoIdActivo = null;
      nombreLocal = 'Jefe';
      return hayEquipo.value;
    } catch {
      hayEquipo.value = false;
      return false;
    }
  }

  function recalcularEstado(): void {
    const estados = [...controladores.values()].map((c) => c.estado);
    if (estados.some((s) => s === 'conectado')) estado.value = 'conectado';
    else if (estados.some((s) => s === 'reconectando')) estado.value = 'reconectando';
    else if (estados.some((s) => s === 'sin-red')) estado.value = 'sin-red';
    else if (estados.length) estado.value = 'conectando';
    else estado.value = 'apagado';
  }

  /** Fábrica WebRTC de un canal: oferta (jefe) o unión (empleado). */
  async function abrirCanalPara(
    reg: EmparejamientoRecordado,
    fabrica?: (reg: EmparejamientoRecordado) => Promise<Canal>
  ): Promise<Canal> {
    if (fabrica) return fabrica(reg);
    if (!reg.codigoSala) throw new Error('sin-senal');
    const alCaer = (): void => {
      controladores.get(reg.remotoDispositivo)?.notificarCaida();
    };
    const soyJefe = (reg.rolLocal ?? (esJefe.value ? 'jefe' : 'empleado')) === 'jefe';
    // Oleada 1 punto 4: el código de sala recordado (6 dígitos) ya no
    // nombra el canal. Cada reapertura crea una sala con id largo nuevo
    // y el jefe lo anuncia cifrado con ese código en el encuentro; el
    // empleado lo descifra. El código recordado no cambia.
    if (soyJefe) {
      const enlace = await crearOferta();
      const senal = await canalSenalWifi(enlace.idSala);
      const encuentro = await canalEncuentroWifi(reg.codigoSala);
      const dejarDeAnunciar = await anunciarSala(encuentro, reg.codigoSala, enlace.idSala);
      vigilarConexion(enlace.pc, alCaer);
      await esperarUnionPorSenal(enlace, senal, { esperaMs: ESPERA_SALA_JEFE_MS }).finally(() => dejarDeAnunciar());
      return enlace.canal;
    }
    const encuentro = await canalEncuentroWifi(reg.codigoSala);
    const idSala = await buscarIdSala(encuentro, reg.codigoSala, { esperaMs: 60_000 });
    const senal = await canalSenalWifi(idSala);
    const enlace = await unirseASala(senal, { esperaMs: 60_000 });
    vigilarConexion(enlace.pc, alCaer);
    return enlace.canal;
  }

  function marcarPresencia(reg: EmparejamientoRecordado, latido: Latido): void {
    const clave = latido.empleadoId ?? (latido.rol === 'jefe' ? 'jefe' : latido.dispositivo);
    const contacto = new Date(latido.hora).toISOString();
    presencia.value = {
      ...presencia.value,
      [clave]: {
        empleadoId: clave,
        nombre: latido.nombre,
        camino: 'local',
        ultimoContacto: contacto,
        dispositivo: latido.dispositivo,
        conectadoLocal: true,
        pendientes: latido.pendientes ?? null,
      },
    };
    void persistirUltimoContacto(latido, contacto);
  }

  function marcarDesconectado(reg: EmparejamientoRecordado): void {
    let cambiado = false;
    const copia = { ...presencia.value };
    for (const [clave, p] of Object.entries(copia)) {
      if (p.dispositivo === reg.remotoDispositivo && p.conectadoLocal) {
        copia[clave] = { ...p, conectadoLocal: false, camino: 'offline' };
        cambiado = true;
      }
    }
    if (cambiado) presencia.value = copia;
  }

  /** `dispositivos.ultimaVezVisto` al día, como mucho una vez por minuto. */
  async function persistirUltimoContacto(latido: Latido, contacto: string): Promise<void> {
    const ahora = Date.now();
    if (ahora - (ultimoPersistido.get(latido.dispositivo) ?? 0) < 60_000) return;
    ultimoPersistido.set(latido.dispositivo, ahora);
    try {
      const fila = await db.dispositivos.get(latido.dispositivo);
      if (fila) await P(db.dispositivos, { ...fila, ultimaVezVisto: contacto });
    } catch {
      // Best-effort.
    }
  }

  function crearControlador(
    reg: EmparejamientoRecordado,
    fabrica?: (reg: EmparejamientoRecordado) => Promise<Canal>
  ): void {
    if (nube.syncPausada) return;
    if (controladores.has(reg.remotoDispositivo)) return;
    // El lado lo fija el emparejamiento (ver `rolLocal`); si no lo trae,
    // vale lo deducido de la sesión del empleado.
    const rol: RolCanal = reg.rolLocal ?? (esJefe.value ? 'jefe' : 'empleado');
    const ctrl = new CanalPersistente({
      ctx: { db, seg: seguimiento },
      nombre: nombreLocal,
      rol,
      ...(rol === 'empleado' && empleadoIdActivo ? { empleadoId: empleadoIdActivo } : {}),
      // Cada latido anuncia cuántas ventas siguen sin sincronizar en
      // este teléfono (Lote A10, cierre de día): el jefe lo ve en vivo.
      pendientesActuales: () => contarVentasEnCola({ db, seg: seguimiento }),
      almacen: almacenGlobal(),
      abrirCanal: () => abrirCanalPara(reg, fabrica),
      alEstado: () => recalcularEstado(),
      alLatido: (latido) => {
        if (latido) {
          marcarPresencia(reg, latido);
          // Lote A8, diseño §3.6: el jefe emite su hora en cada latido y
          // cada teléfono corrige sus marcas con el desfase. Solo valen
          // los latidos DEL jefe (el empleado no corrige al jefe).
          if (latido.rol === 'jefe') seguimiento.corregirReloj(latido.hora - Date.now());
        } else marcarDesconectado(reg);
      },
      alDelta: async (resumen) => {
        // Lo que llegó por local ya está aplicado: recargar solo las
        // tablas que el delta tocó (oleada batería/sync); un delta
        // sin cambios no recarga nada.
        try {
          if (resumen.tablas.length) await recargarTrasSync(resumen.tablas, resumen.refs);
        } catch {
          // Best-effort: el dato ya está en la base.
        }
        await actualizarCambiosEnCola();
        // Lo que llegó puede ser un bloqueo o una revocación para este
        // teléfono (Lote A10): se comprueba el estado del empleado.
        try {
          await empleadoSiCargado().comprobarEstadoTrasSync();
        } catch {
          // Best-effort: la próxima vuelta lo revisa.
        }
      },
    });
    controladores.set(reg.remotoDispositivo, ctrl);
    ctrl.iniciar();
  }

  function alOnline(): void {
    reintentarSiToca();
  }
  function alVisible(): void {
    if (document.visibilityState === 'visible') reintentarSiToca();
  }

  /**
   * Arranca la red local. Solo con equipo: sin empleados emparejados
   * devuelve 'sin-equipo' y no crea ningún canal. Con equipo pero sin
   * emparejamiento recordado, 'sin-emparejar' (falta el QR en SyncWifi).
   * `fabrica` solo existe para las pruebas (canal de memoria).
   */
  async function iniciar(
    opciones: {
      abrirCanal?: (reg: EmparejamientoRecordado) => Promise<Canal>;
    } = {}
  ): Promise<'ok' | 'sin-equipo' | 'sin-emparejar' | 'en-pausa'> {
    // Pausa tras restaurar: el canal persistente no se abre ni se
    // reabre hasta reanudar; lo restaurado no puede pasar al otro
    // teléfono por WiFi saltándose la pausa de la nube.
    if (nube.syncPausada) {
      detener();
      return 'en-pausa';
    }
    if (iniciado) return 'ok';
    const hay = await actualizarHayEquipo();
    if (!hay) {
      estado.value = 'apagado';
      return 'sin-equipo';
    }
    await actualizarCambiosEnCola();
    const regs = leerEmparejamientos(almacenGlobal());
    if (regs.length === 0) {
      estado.value = 'apagado';
      return 'sin-emparejar';
    }
    // El lado lo fija el emparejamiento recordado (SyncWifi lo supo al
    // emparejar): sin él, vale lo deducido de la sesión del empleado.
    const rolRecordado = regs.find((r) => r.rolLocal)?.rolLocal;
    if (rolRecordado) {
      esJefe.value = rolRecordado === 'jefe';
      if (rolRecordado === 'empleado') empleadoIdActivo = empleadoIdActivo ?? regs[0]?.empleadoId ?? null;
    }
    iniciado = true;
    for (const reg of regs) crearControlador(reg, opciones.abrirCanal);
    recalcularEstado();
    try {
      window.addEventListener('online', alOnline);
      document.addEventListener('visibilitychange', alVisible);
    } catch {
      // Sin ventana (pruebas): el reintento es manual.
    }
    return 'ok';
  }

  function detener(): void {
    iniciado = false;
    try {
      window.removeEventListener('online', alOnline);
      document.removeEventListener('visibilitychange', alVisible);
    } catch {
      // Best-effort.
    }
    for (const ctrl of controladores.values()) ctrl.detener();
    controladores.clear();
    estado.value = 'apagado';
  }

  /** Al volver la red o el primer plano, reintentar los canales caídos. */
  function reintentarSiToca(): void {
    if (nube.syncPausada) return;
    if (!iniciado) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    for (const ctrl of controladores.values()) ctrl.reintentarAhora();
  }

  /** Empuje inmediato por local (al cobrar o «Sincronizar ahora»). */
  async function empujarAhora(): Promise<boolean> {
    if (nube.syncPausada) return false;
    let alguno = false;
    for (const ctrl of controladores.values()) {
      try {
        if (await ctrl.empujarCambiosPendientes()) alguno = true;
      } catch {
        // Un canal no puede tumbar el empuje de los demás.
      }
    }
    await actualizarCambiosEnCola();
    return alguno;
  }

  /**
   * Pide a cada teléfono conectado sus cambios pendientes (Lote A10,
   * cierre de día): el otro responde con un `delta`. No hace nada si
   * no hay canal. No espera la respuesta: quien llama espera unos
   * segundos y relee el resumen.
   */
  async function pedirCambiosPendientes(): Promise<void> {
    if (nube.syncPausada) return;
    for (const ctrl of controladores.values()) {
      try {
        await ctrl.pedirCambios();
      } catch {
        // Un canal no puede tumbar el pedido a los demás.
      }
    }
  }

  /**
   * Selector de camino (lo usa el botón «Sincronizar ahora» en modo
   * empleado): local si hay canal, si no la nube como respaldo, y
   * 'sin-conexion' si no hay ni sesión de nube.
   */
  async function sincronizarAhora(): Promise<'local' | 'nube' | 'sin-conexion'> {
    if (nube.syncPausada) return 'sin-conexion';
    if (!hayEquipo.value) return 'sin-conexion';
    if ([...controladores.values()].some((c) => c.estado === 'conectado')) {
      await empujarAhora();
      return 'local';
    }
    if (!nube.sesionCorreo) return 'sin-conexion';
    await nube.sincronizarAhora({ origen: 'manual' });
    return 'nube';
  }

  /**
   * Tras una sync WiFi correcta, recordar al otro teléfono para que el
   * canal se reabra solo. Si la red ya está en marcha y es un peer nuevo,
   * se le abre su canal ahora.
   */
  function recordarTrasSync(par: {
    remotoDispositivo: string;
    remotoNombre?: string;
    rolRemoto: RolCanal;
    codigoSala?: string;
    empleadoId?: string;
    /** De qué lado está este teléfono (lo sabe SyncWifi al emparejar). */
    rolLocal?: RolCanal;
  }): void {
    const reg: EmparejamientoRecordado = {
      remotoDispositivo: par.remotoDispositivo,
      remotoNombre: par.remotoNombre ?? (par.rolRemoto === 'jefe' ? 'Jefe' : 'Empleado'),
      rolRemoto: par.rolRemoto,
      ...(par.empleadoId ? { empleadoId: par.empleadoId } : {}),
      ...(par.codigoSala ? { codigoSala: par.codigoSala } : {}),
      ...(par.rolLocal ? { rolLocal: par.rolLocal } : {}),
      ultimoContacto: new Date().toISOString(),
    };
    recordarEmparejamiento(almacenGlobal(), reg);
    if (nube.syncPausada) return;
    if (iniciado && !controladores.has(reg.remotoDispositivo)) {
      crearControlador(reg);
      recalcularEstado();
    }
  }

  /** Olvida un emparejamiento y cierra su canal, si lo había. */
  function olvidar(remotoDispositivo: string): void {
    olvidarEmparejamiento(almacenGlobal(), remotoDispositivo);
    const ctrl = controladores.get(remotoDispositivo);
    if (ctrl) {
      ctrl.detener();
      controladores.delete(remotoDispositivo);
    }
    marcarDesconectado({ remotoDispositivo, remotoNombre: '', rolRemoto: 'empleado' });
    recalcularEstado();
  }

  return {
    estado,
    hayEquipo,
    esJefe,
    presencia,
    cambiosEnCola,
    emparejamientosPendientes,
    conectadosLocal,
    camino,
    textoIndicador,
    ultimaLatenciaMs,
    actualizarHayEquipo,
    actualizarCambiosEnCola,
    iniciar,
    detener,
    reintentarSiToca,
    empujarAhora,
    pedirCambiosPendientes,
    sincronizarAhora,
    recordarTrasSync,
    olvidar,
  };
});
