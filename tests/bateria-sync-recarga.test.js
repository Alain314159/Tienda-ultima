/**
 * Oleada batería/sync (2026-12-24): sync adaptativo y recarga selectiva.
 *
 * - Cadena de fondo: visible + Realtime sano + sin cola se espacia a
 *   minutos; con cola nunca se espacia (y aparecer cola acorta la
 *   cadena ya espaciada); oculta la cadena se pausa y la vuelta corre
 *   al volver y al recuperar la red; tras un fallo, 5 minutos.
 * - Latido del canal persistente espaciado en fondo sin que el otro
 *   lado lo lea como caída.
 * - Recarga tras sync: solo las tablas tocadas, el historial dormido
 *   se invalida sin materializarlo (el agregado de arranque se
 *   recalcula en streaming), pull sin cambios no recarga nada y el
 *   libro diario se regenera por refs.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';

import { db, TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { CanalPersistente } from '../src/sync/canalPersistente';
import { crearSyncFondo, intervaloSiguienteFondo } from '../src/stores/nube/syncFondo';
import { recargarTrasSync } from '../src/stores/recarga';
import { agregadosArranque, calcularAgregadosArranque } from '../src/stores/agregadosArranque';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useConfigStore } from '../src/stores/useConfigStore';

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const AHORA = new Date().toISOString();

describe('intervaloSiguienteFondo', () => {
  const base = { resultado: 'ok', visible: true, tiempoRealSano: false, hayCola: false };

  it('visible con Realtime sano y sin cola: se espacia a minutos', () => {
    expect(intervaloSiguienteFondo({ ...base, tiempoRealSano: true })).toBe(5 * 60 * 1000);
  });

  it('con cola nunca se espacia, aunque Realtime esté sano', () => {
    expect(intervaloSiguienteFondo({ ...base, tiempoRealSano: true, hayCola: true })).toBe(45 * 1000);
  });

  it('sin Realtime sano manda el ritmo de siempre', () => {
    expect(intervaloSiguienteFondo(base)).toBe(45 * 1000);
    expect(intervaloSiguienteFondo({ ...base, resultado: 'sin-nada', tiempoRealSano: true })).toBe(5 * 60 * 1000);
  });

  it('tras un fallo, 5 minutos aunque haya cola', () => {
    expect(intervaloSiguienteFondo({ ...base, resultado: 'fallo', hayCola: true })).toBe(5 * 60 * 1000);
  });

  it('oculta: la cadena se pausa (null)', () => {
    expect(intervaloSiguienteFondo({ ...base, visible: false })).toBeNull();
    expect(intervaloSiguienteFondo({ ...base, visible: false, resultado: 'fallo' })).toBeNull();
  });
});

describe('cadena de fondo adaptativa', () => {
  let fondo;
  let sincronizarAhora;
  let visible;
  let hayCola;
  let estadoTiempoReal;

  function arrancar(opciones = {}) {
    visible = opciones.visibleInicial ?? true;
    delete opciones.visibleInicial;
    hayCola = false;
    estadoTiempoReal = ref('apagado');
    sincronizarAhora = vi.fn(async () => true);
    fondo = crearSyncFondo({
      syncPausada: ref(false),
      sesionCorreo: ref('dueno@example.com'),
      medirRelojSiToca: async () => undefined,
      restaurarSesion: async () => 'ok',
      sincronizarAhora,
      hayCola: () => hayCola,
      estadoTiempoReal,
      ultimoEventoTiempoReal: ref(null),
      sincronizando: ref(false),
    });
    fondo.iniciarSyncFondo({
      intervaloMs: 40,
      intervaloFalloMs: 400,
      intervaloEspaciadoMs: 5000,
      esperaPrimeraVueltaMs: 10,
      verificarConectividad: async () => true,
      esVisible: () => visible,
      ...opciones,
    });
    return fondo;
  }

  afterEach(() => {
    fondo?.detenerSyncFondo();
    fondo = null;
  });

  it('visible + Realtime sano + sin cola: tras la primera vuelta se espacia', async () => {
    arrancar();
    estadoTiempoReal.value = 'en-vivo';
    await dormir(120);
    expect(sincronizarAhora).toHaveBeenCalledTimes(1);
    await dormir(150);
    expect(sincronizarAhora).toHaveBeenCalledTimes(1);
  });

  it('aparecer cola acorta la cadena espaciada al ritmo de siempre', async () => {
    arrancar();
    estadoTiempoReal.value = 'en-vivo';
    await dormir(80);
    expect(sincronizarAhora).toHaveBeenCalledTimes(1);
    hayCola = true;
    fondo.despertarSiCola();
    await dormir(150);
    expect(sincronizarAhora.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('con cola desde el principio no se espacia aunque Realtime esté sano', async () => {
    arrancar();
    estadoTiempoReal.value = 'en-vivo';
    hayCola = true;
    await dormir(220);
    expect(sincronizarAhora.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('oculta pausa la cadena; al volver corre la vuelta y se reanuda', async () => {
    arrancar();
    await dormir(80);
    const antes = sincronizarAhora.mock.calls.length;
    expect(antes).toBeGreaterThanOrEqual(1);
    visible = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await dormir(180);
    expect(sincronizarAhora).toHaveBeenCalledTimes(antes);
    visible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await dormir(220);
    expect(sincronizarAhora.mock.calls.length).toBeGreaterThan(antes);
  });

  it('al recuperar la red (online) corre la vuelta aunque esté oculta, sin reanudar la cadena', async () => {
    arrancar({ visibleInicial: false });
    await dormir(120);
    expect(sincronizarAhora).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    await dormir(80);
    expect(sincronizarAhora).toHaveBeenCalledTimes(1);
    // Sigue oculta: la cadena no se reanuda sola.
    await dormir(180);
    expect(sincronizarAhora).toHaveBeenCalledTimes(1);
  });

  it('tras un fallo la siguiente espera el intervalo de fallo, no el base', async () => {
    arrancar();
    sincronizarAhora.mockResolvedValue(false);
    await dormir(200);
    expect(sincronizarAhora).toHaveBeenCalledTimes(1);
    await dormir(350);
    expect(sincronizarAhora.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('latido del canal persistente en fondo', () => {
  const A = new TiendaProDB('BateriaCanalA');
  const B = new TiendaProDB('BateriaCanalB');
  const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
  const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };
  let ctrlA;
  let ctrlB;

  afterEach(() => {
    ctrlA?.detener();
    ctrlB?.detener();
  });

  it('oculta espacia el latido y el otro lado no lo da por caído', async () => {
    const receptores = [[], []];
    const lado = (yo) => ({
      abierto: Promise.resolve(),
      enviar: (texto) => setTimeout(() => receptores[1 - yo].forEach((f) => f(texto)), 0),
      alRecibir: (fn) => receptores[yo].push(fn),
      cerrar: () => undefined,
    });
    let latidosEnB = 0;
    const opciones = {
      latidoMs: 30,
      latidoFondoMs: 5000,
      presenciaMs: 120,
      reintentoBaseMs: 50,
      reintentoMaxMs: 200,
      esperaConexionMs: 5000,
      anuncio: null,
      almacen: null,
    };
    ctrlA = new CanalPersistente({
      ctx: ctxA,
      nombre: 'Jefe',
      rol: 'jefe',
      abrirCanal: async () => lado(0),
      esVisible: () => false,
      ...opciones,
    });
    ctrlB = new CanalPersistente({
      ctx: ctxB,
      nombre: 'Ana',
      rol: 'empleado',
      empleadoId: 'emp_ana',
      abrirCanal: async () => lado(1),
      esVisible: () => true,
      alLatido: (l) => {
        if (l) latidosEnB++;
      },
      ...opciones,
    });
    ctrlA.iniciar();
    ctrlB.iniciar();
    await dormir(350);
    // A oculta: un latido al conectar y ninguno más en 350 ms (sin
    // espaciar serían ~11). B sigue conectado: la ventana de
    // presencia anunciada en fondo no lo da por caído a los 120 ms.
    expect(latidosEnB).toBeLessThanOrEqual(2);
    expect(ctrlB.estado).toBe('conectado');
    expect(ctrlA.estado).toBe('conectado');
  });
});

describe('recarga selectiva tras sync', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    agregadosArranque.value = null;
    await Promise.all([
      db.ventas.clear(),
      db.gastos.clear(),
      db.asientos.clear(),
      db.config.clear(),
      db.cierres.clear(),
      db.lotes.clear(),
    ]);
  });

  it('pull sin cambios no recarga nada', async () => {
    const gastos = useGastosStore();
    await gastos.asegurarGastos();
    const espia = vi.spyOn(gastos, 'cargarGastos');
    await recargarTrasSync([], []);
    await recargarTrasSync(['tabla-que-no-existe'], []);
    expect(espia).not.toHaveBeenCalled();
  });

  it('historial dormido se invalida sin materializar y el agregado se recalcula', async () => {
    await db.ventas.put({ id: 'v_1', fecha: AHORA, items: [], total: 200, ganancia: 100, anulada: false });
    const config = useConfigStore();
    await config.asegurarCfg();
    await calcularAgregadosArranque(config.periodoInicio);
    expect(agregadosArranque.value.ventas.total).toBe(200);

    // Llega una venta remota: la BD cambia por debajo, ventas dormida.
    await db.ventas.put({ id: 'v_2', fecha: AHORA, items: [], total: 50, ganancia: 20, anulada: false });
    await recargarTrasSync(['ventas'], [{ tabla: 'ventas', id: 'v_2' }]);

    const ventas = useVentasStore();
    expect(ventas.cargado).toBe(false);
    expect(ventas.ventas).toHaveLength(0);
    // El total que lee Inicio/Caja (agregado) ya incluye la remota.
    expect(agregadosArranque.value.ventas.total).toBe(250);
    expect(agregadosArranque.value.conteos.ventas).toBe(2);
  });

  it('tabla en memoria se relee; la no tocada no se toca', async () => {
    await db.gastos.put({ id: 'g_1', fecha: AHORA, categoria: 'Luz', concepto: 'Recibo', monto: 8 });
    const gastos = useGastosStore();
    await gastos.asegurarGastos();
    expect(gastos.gastos[0].monto).toBe(8);

    await db.gastos.put({ id: 'g_1', fecha: AHORA, categoria: 'Luz', concepto: 'Recibo', monto: 12 });
    await recargarTrasSync(['gastos'], [{ tabla: 'gastos', id: 'g_1' }]);
    expect(gastos.cargado).toBe(true);
    expect(gastos.gastos[0].monto).toBe(12);
  });

  it('el libro diario se regenera por refs tras la sync', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 0 } });
    await db.gastos.put({ id: 'g_1', fecha: AHORA, categoria: 'Luz', concepto: 'Recibo', monto: 8 });
    await recargarTrasSync(['gastos'], [{ tabla: 'gastos', id: 'g_1' }]);
    let asientos = await db.asientos.toArray();
    expect(asientos.map((a) => a.id)).toEqual(['gasto:g_1']);

    await db.gastos.put({ id: 'g_1', fecha: AHORA, categoria: 'Luz', concepto: 'Recibo', monto: 15 });
    await recargarTrasSync(['gastos'], [{ tabla: 'gastos', id: 'g_1' }]);
    asientos = await db.asientos.toArray();
    expect(asientos).toHaveLength(1);
    expect(JSON.stringify(asientos[0])).toContain('15');
  });
});
