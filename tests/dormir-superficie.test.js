/**
 * Dormir superficie (2026-12-22, informe «Tienda Pro para una sola
 * persona», DORMIR 1/3/4/5/7): comportamiento de lo que cambió, con
 * la llave real apagada.
 *
 * - «Más» sin Nube y sin WiFi (la nube desde el indicador de la
 *   cabecera; el WiFi dentro de «Nube y sincronización» como «Pasar a
 *   otro teléfono sin internet»). Oleada 1 (navegación) movió Fiados a
 *   la barra inferior y devolvió Compras y Clientes a la hoja Más.
 * - La puerta de stores dormidos con la llave apagada: cargar no
 *   importa nada y el reposo es «sin sesión, sin equipo, sin turno»,
 *   así que la firma de venta/abono sigue siendo la del jefe.
 * - Notificaciones apagadas: ni piden permiso ni programan/envían
 *   nada, aunque el permiso del sistema siga concedido (antes el
 *   aviso de producto agotado tras cada venta programaba igual).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../src/features';
import {
  cargarStoresEmpleados,
  empleadoSiCargado,
  useEmpleadoDormido,
  useEquipoDormido,
  useTurnosDormido,
} from '../src/stores/empleadosDormidos';
import { firmaVenta, firmaAbono } from '../src/services/modoEmpleado';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useNotificacionesStore } from '../src/stores/useNotificacionesStore';
import AppIcon from '../src/components/AppIcon.vue';
import SheetMas from '../src/components/SheetMas.vue';
import CuentaNube from '../src/components/CuentaNube.vue';

vi.mock('../src/sync/nube', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    sesionNube: vi.fn(async () => null),
    entrarConGoogle: vi.fn(async () => {}),
    googleListo: vi.fn(async () => true),
    alVolverDeGoogle: vi.fn(() => () => {}),
  };
});
vi.mock('../src/stores/recarga', () => ({ recargarTodoStores: vi.fn(async () => {}) }));

// Stub passthrough de reka-ui Dialog (happy-dom no renderiza el
// Dialog real), el mismo de tests/cuentas-desactivadas.test.js.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

function montar(componente, props = {}) {
  return mount(componente, {
    props,
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

let origNotification;

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all([db.config.clear(), db.productos.clear(), db.lotes.clear()]);
  origNotification = window.Notification;
});

afterEach(() => {
  vi.restoreAllMocks();
  if (origNotification === undefined) delete window.Notification;
  else window.Notification = origNotification;
});

describe('«Más» sin Nube ni WiFi (oleada 1: Compras y Clientes primeras, Fiados en la barra)', () => {
  it('Compras, Clientes, Caja, Resúmenes y Ajustes; Ajustes sigue emitiendo', async () => {
    const w = montar(SheetMas, { abierto: true, sec: 'dashboard' });
    const botones = w.findAll('.sheet-btn').map((b) => b.text().trim());
    expect(botones).toEqual(['Compras', 'Clientes', 'Caja', 'Resúmenes', 'Proveedores y gastos fijos', 'Ajustes']);
    expect(botones).not.toContain('Fiados');
    const ajustes = w.findAll('.sheet-btn').find((b) => b.text().includes('Ajustes'));
    await ajustes.trigger('click');
    expect(w.emitted('abrir-ajustes')).toHaveLength(1);
    w.unmount();
  });

  it('con conflictos aparece «Ventas en conflicto» y nada más cambia', () => {
    const w = montar(SheetMas, { abierto: true, sec: 'dashboard', conflictos: 2 });
    expect(w.text()).toContain('Ventas en conflicto');
    expect(w.text()).toContain('Clientes');
    w.unmount();
  });
});

describe('WiFi dentro de «Nube y sincronización»', () => {
  it('«Pasar a otro teléfono sin internet» abre el WiFi con abrir-sync', async () => {
    const w = montar(CuentaNube, { abierto: true });
    await flushPromises();
    expect(w.text()).toContain('Pasar a otro teléfono sin internet');
    const btn = w.findAll('button').find((b) => b.text().trim() === 'Compartir por WiFi');
    expect(btn).toBeTruthy();
    await btn.trigger('click');
    expect(w.emitted('abrir-sync')).toHaveLength(1);
    w.unmount();
  });
});

describe('puerta de stores dormidos con la llave apagada', () => {
  it('la llave está apagada y cargar resuelve sin sesión ni equipo ni turno', async () => {
    expect(CUENTAS_EMPLEADOS_ACTIVO).toBe(false);
    await cargarStoresEmpleados();
    const empleado = useEmpleadoDormido().value;
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(empleado.bloqueado).toBe(false);
    expect(empleado.revocado).toBe(false);
    expect(empleado.empleadoActivo).toBeNull();
    expect(useEquipoDormido().value.empleadosActivos).toEqual([]);
    expect(useTurnosDormido().value.turnoAbierto).toBeNull();
    expect(empleadoSiCargado().haySesionEmpleado).toBe(false);
  });

  it('la firma de venta y abono sigue siendo la del jefe (sin vendedor)', () => {
    const empleado = empleadoSiCargado();
    const identidad = empleado.haySesionEmpleado ? empleado.empleadoActivo : null;
    expect(firmaVenta(identidad, 'disp-1')).toEqual({ dispositivo: 'disp-1' });
    expect(firmaAbono(identidad, 'disp-1')).toEqual({ dispositivo: 'disp-1' });
  });
});

describe('notificaciones apagadas no piden permiso ni programan', () => {
  function permisoConcedido() {
    const ctor = vi.fn();
    const requestPermission = vi.fn(async () => 'granted');
    window.Notification = Object.assign(ctor, { permission: 'granted', requestPermission });
    return { ctor, requestPermission };
  }

  it('enviarNotif con notifActivo apagado no envía aunque haya permiso', async () => {
    const { ctor, requestPermission } = permisoConcedido();
    useConfigStore().cfg.notifActivo = false;
    const r = await useNotificacionesStore().enviarNotif('Tienda Pro', 'hola');
    expect(r).toEqual({ ok: false, motivo: 'desactivadas' });
    expect(ctor).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('el aviso de producto agotado tras vender no programa nada apagadas', async () => {
    const { ctor, requestPermission } = permisoConcedido();
    useConfigStore().cfg.notifActivo = false;
    useConfigStore().cfg.productosAvisados = [];
    useProductosStore().productos = [{ id: 'p1', nombre: 'Café', precio: 10, stockMinimo: 0, activo: true }];
    await useNotificacionesStore().chequearAgotados();
    expect(ctor).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('chequearNotificaciones e iniciarChequeos apagadas no piden permiso', async () => {
    const { ctor, requestPermission } = permisoConcedido();
    useConfigStore().cfg.notifActivo = false;
    const s = useNotificacionesStore();
    await s.chequearNotificaciones();
    s.iniciarChequeos();
    await new Promise((r) => setTimeout(r, 350));
    s.detenerChequeos();
    expect(ctor).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('encendidas sí envían (la puerta no rompe el camino vivo)', async () => {
    const { ctor } = permisoConcedido();
    useConfigStore().cfg.notifActivo = true;
    const r = await useNotificacionesStore().enviarNotif('Tienda Pro', 'hola');
    expect(r.ok).toBe(true);
    expect(ctor).toHaveBeenCalledTimes(1);
  });
});
