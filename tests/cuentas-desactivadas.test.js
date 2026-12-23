/**
 * ADR-0015 (2026-12-14): empleados y cuentas desactivados con la llave
 * `CUENTAS_EMPLEADOS_ACTIVO` apagada (sin mock: la llave real). Nada de
 * empleados se muestra y ninguna sesión de empleado puede activarse:
 * - SheetMas sin Equipo, sin «La tienda ahora mismo» y sin «Turnos y
 *   empleados»; la entrada de nube es «Nube y sincronización».
 * - CuentaNube sin formulario de empleado ni correo y clave: solo
 *   entrar con Google.
 * - SyncWifi sin «Me uno como empleado».
 * - Las rutas /equipo, /turnos-empleados, /tienda-ahora y
 *   /ventas/abonos no existen (caen al Dashboard) y
 *   /ventas-conflicto tiene vista propia desde la oleada 1 (sin
 *   reactivar cuentas): una venta sin-stock entre los teléfonos del
 *   dueño necesita salida aunque no haya empleados.
 * - useEmpleadoStore no restaura la sesión guardada ni deja entrar.
 *
 * Los tests del sistema dormido corren con la llave encendida (mock de
 * `../src/features`) en sus propios archivos.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../src/features';
import { useEmpleadoStore } from '../src/stores/useEmpleadoStore';
import AppIcon from '../src/components/AppIcon.vue';
import SheetMas from '../src/components/SheetMas.vue';
import CuentaNube from '../src/components/CuentaNube.vue';
import SyncWifi from '../src/components/SyncWifi.vue';
import router from '../src/router/index.ts';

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

// A-E3 (lote r11): stub passthrough de reka-ui Dialog (happy-dom no
// renderiza el Dialog real), el mismo de tests/accesibilidad.test.js.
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

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all([db.empleados.clear(), db.config.clear()]);
});

describe('ADR-0015: llave apagada', () => {
  it('la llave está apagada en el código', () => {
    expect(CUENTAS_EMPLEADOS_ACTIVO).toBe(false);
  });
});

describe('ADR-0015: navegación sin empleados', () => {
  it('SheetMas no muestra Equipo, La tienda ahora mismo ni Turnos y empleados', () => {
    const w = montar(SheetMas, { abierto: true, sec: 'dashboard', conflictos: 3 });
    const texto = w.text();
    expect(texto).not.toContain('Equipo');
    expect(texto).not.toContain('La tienda ahora mismo');
    expect(texto).not.toContain('Turnos y empleados');
    expect(texto).not.toContain('Nube y cuenta');
    // Dormir superficie (2026-12-22): Nube y WiFi fuera de «Más» (la
    // nube desde el indicador de la cabecera; el WiFi dentro de «Nube
    // y sincronización»). Oleada 1 (navegación): Compras y Clientes
    // primeras en la hoja; Fiados vive en la barra, no en la hoja.
    expect(texto).toContain('Compras');
    expect(texto).toContain('Clientes');
    expect(texto).not.toContain('Nube y sincronización');
    expect(texto).not.toContain('Compartir por WiFi');
    expect(w.findAll('.sheet-btn').map((b) => b.text().trim())).not.toContain('Fiados');
    expect(texto).toContain('Caja');
    expect(texto).toContain('Resúmenes');
    expect(texto).toContain('Ajustes');
    w.unmount();
  });
});

describe('ADR-0015: Nube y sincronización solo con Google', () => {
  it('sin formulario de empleado ni correo y clave; solo Entrar con Google', async () => {
    const w = montar(CuentaNube, { abierto: true });
    await flushPromises();
    const texto = w.text();
    expect(texto).toContain('Nube y sincronización');
    expect(texto).toContain('Entrar con Google');
    expect(texto).not.toContain('¿Eres empleado de una tienda?');
    expect(texto).not.toContain('Entrar como empleado');
    expect(texto).not.toContain('Entrar con correo y clave');
    expect(w.find('input[type="password"]').exists()).toBe(false);
    w.unmount();
  });
});

describe('ADR-0015: WiFi sin unirse como empleado', () => {
  it('SyncWifi no ofrece «Me uno como empleado» y sí unir dos teléfonos', async () => {
    const w = montar(SyncWifi, { abierto: true });
    await flushPromises();
    const texto = w.text();
    expect(texto).not.toContain('Me uno como empleado');
    expect(texto).toContain('Este teléfono crea el enlace');
    expect(texto).toContain('Este teléfono se une');
    w.unmount();
  });
});

describe('ADR-0015: rutas de empleados cerradas', () => {
  it.each(['/equipo', '/turnos-empleados', '/tienda-ahora', '/ventas/abonos'])('%s cae al Dashboard', async (ruta) => {
    await router.push(ruta);
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('dashboard');
  });

  it('/ventas-conflicto abre su pantalla sin reactivar cuentas (oleada 1)', async () => {
    await router.push('/ventas-conflicto');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('ventas-conflicto');
  });

  it('las rutas de siempre siguen abiertas', async () => {
    await router.push('/ventas');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('ventas');
    await router.push('/caja');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('caja');
  });
});

describe('ADR-0015: ninguna sesión de empleado se activa', () => {
  it('cargarSesion no restaura la sesión guardada', async () => {
    localStorage.setItem(
      'tp-sesion-empleado',
      JSON.stringify({ empleadoId: 'emp-1', nombre: 'Luis', expira: new Date(Date.now() + 86400000).toISOString() })
    );
    const emp = useEmpleadoStore();
    await emp.cargarSesion();
    expect(emp.haySesionEmpleado).toBe(false);
    expect(emp.empleadoActivo).toBeNull();
    expect(emp.revocado).toBe(false);
    expect(emp.bloqueado).toBe(false);
  });

  it('iniciarSesion rechaza la entrada como empleado', async () => {
    const emp = useEmpleadoStore();
    await expect(emp.iniciarSesion('luis', 'clave123')).rejects.toThrow(/desactivadas/);
    expect(emp.haySesionEmpleado).toBe(false);
  });
});
