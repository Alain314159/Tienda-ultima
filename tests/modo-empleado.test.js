/**
 * Tests del modo empleado y del patrón de interruptores en Ajustes:
 * - las reglas puras (services/modoEmpleado): qué rutas se permiten y
 *   cuándo se puede activar el modo (solo con PIN configurado)
 * - la config por defecto: turnos y modo empleado APAGADOS (mismo patrón
 *   que la calculadora de billetes: calcBilletesActiva)
 * - el guard del router: en modo empleado cualquier ruta que no sea Ventas
 *   se desvía a Ventas
 * - el modo empleado NO viaja en los respaldos (sanearCfgImportada lo
 *   ignora): un respaldo no puede encenderlo en un teléfono sin PIN
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { rutaPermitidaEnModoEmpleado, puedeActivarModoEmpleado } from '../src/services/modoEmpleado';
import { useConfigStore } from '../src/stores/useConfigStore';
import { sanearCfgImportada } from '../src/stores/useBackupStore';
import router from '../src/router/index';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

beforeEach(() => {
  setActivePinia(createPinia());
});

describe('reglas puras del modo empleado', () => {
  it('solo Ventas está permitida en modo empleado', () => {
    expect(rutaPermitidaEnModoEmpleado('ventas')).toBe(true);
    for (const ruta of ['dashboard', 'compras', 'inventario', 'caja', 'turnos-empleados', 'resumenes', 'fiados']) {
      expect(rutaPermitidaEnModoEmpleado(ruta)).toBe(false);
    }
    expect(rutaPermitidaEnModoEmpleado(undefined)).toBe(false);
    expect(rutaPermitidaEnModoEmpleado(null)).toBe(false);
    expect(rutaPermitidaEnModoEmpleado('')).toBe(false);
  });

  it('solo se puede activar con PIN configurado y activo', () => {
    expect(puedeActivarModoEmpleado({ pinActivo: true, pin: '1234' })).toBe(true);
    expect(puedeActivarModoEmpleado({ pinActivo: false, pin: '1234' })).toBe(false);
    expect(puedeActivarModoEmpleado({ pinActivo: true, pin: '' })).toBe(false);
    expect(puedeActivarModoEmpleado({ pinActivo: true })).toBe(false);
    expect(puedeActivarModoEmpleado({})).toBe(false);
  });
});

describe('config por defecto (patrón calcBilletesActiva)', () => {
  it('turnos y modo empleado nacen APAGADOS', () => {
    const cfg = useConfigStore().cfg;
    expect(cfg.turnosActivos).toBe(false);
    expect(cfg.modoEmpleado).toBe(false);
    // La calculadora de billetes sigue con su mismo valor por defecto.
    expect(cfg.calcBilletesActiva).toBe(false);
  });
});

describe('guard del router en modo empleado', () => {
  it('desvía a Ventas cualquier ruta que no sea Ventas', async () => {
    const config = useConfigStore();
    config.cfg.modoEmpleado = true;
    await router.push('/caja');
    expect(router.currentRoute.value.name).toBe('ventas');
    await router.push('/dashboard');
    expect(router.currentRoute.value.name).toBe('ventas');
    await router.push('/turnos-empleados');
    expect(router.currentRoute.value.name).toBe('ventas');
    // /socios ya no existe: redirige a /caja (y en modo empleado, a Ventas)
    await router.push('/socios');
    expect(router.currentRoute.value.name).toBe('ventas');
    // Ventas sí se abre
    await router.push('/ventas');
    expect(router.currentRoute.value.name).toBe('ventas');
  });

  it('con el modo apagado las rutas se abren normal', async () => {
    const config = useConfigStore();
    config.cfg.modoEmpleado = false;
    await router.push('/caja');
    expect(router.currentRoute.value.name).toBe('caja');
    await router.push('/turnos-empleados');
    expect(router.currentRoute.value.name).toBe('turnos-empleados');
    await router.push('/socios');
    expect(router.currentRoute.value.name).toBe('caja');
    await router.push('/dashboard');
    expect(router.currentRoute.value.name).toBe('dashboard');
  });
});

describe('el modo empleado no viaja en los respaldos', () => {
  it('sanearCfgImportada ignora modoEmpleado pero acepta turnosActivos', () => {
    const { cfg, avisos } = sanearCfgImportada({
      modoEmpleado: true,
      turnosActivos: true,
      pinActivo: true,
      pin: '1234',
    });
    // turnosActivos es un ajuste normal: sí viaja (como calcBilletesActiva)
    expect(cfg.turnosActivos).toBe(true);
    // modoEmpleado y el PIN no se importan jamás
    expect('modoEmpleado' in cfg).toBe(false);
    expect('pin' in cfg).toBe(false);
    expect('pinActivo' in cfg).toBe(false);
    expect(avisos.some((a) => a.includes('modoEmpleado'))).toBe(true);
  });
});
