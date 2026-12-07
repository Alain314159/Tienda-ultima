/**
 * Tests del store del empleado activo (Lote A5, D9 nuevo).
 *
 * - Entrar con usuario + contraseña (Dexie real, fake-indexeddb):
 *   verifica contra el hash, abre la sesión del día y la restaura al
 *   arrancar; revocado o caducado no entra.
 * - El vínculo con la cuenta: pendiente al entrar sin internet, vinculada
 *   tras vincular (cliente Supabase falso, sin red).
 * - Cerrar sesión limpia la guardada.
 * - Identidad del empleado en `modoEmpleado.ts`: quién vende, si su
 *   sesión vale y si puede vender.
 *
 * Rendimiento: entrar verifica UN hash PBKDF2 (600k iteraciones); la
 * prueba mide que un login completo no se dispare en tiempo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db';
import { useEquipoStore } from '../src/stores/useEquipoStore';
import { useEmpleadoStore } from '../src/stores/useEmpleadoStore';
import { empleadoPuedeVender, identidadEmpleado, sesionEmpleadoVigente } from '../src/services/modoEmpleado';

async function limpiar() {
  await Promise.all([db.empleados.clear(), db.dispositivos.clear(), db.miembros.clear(), db.cambios.clear()]);
  localStorage.clear();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await limpiar();
});

async function crearAna() {
  const equipo = useEquipoStore();
  await equipo.cargarTodo();
  return equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
}

describe('useEmpleadoStore: entrar y sesión del día', () => {
  it('entra con usuario + contraseña y la sesión se restaura al arrancar', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    const sesion = await empleado.iniciarSesion('ANA', 'secreta1', { autoVincular: false });
    expect(sesion.empleadoId).toBe(ana.id);
    expect(sesion.usuario).toBe('ana');
    expect(empleado.haySesionEmpleado).toBe(true);
    expect(empleado.empleadoActivo?.nombre).toBe('Ana');
    expect(empleado.vinculo).toBe('pendiente');
    expect(empleado.correoVinculo).toBe(`ana.${ana.cuentaId}@empleados.tienda`);
    expect(empleado.error).toBe('');

    // Recargar la app: la sesión del día se restaura sola.
    setActivePinia(createPinia());
    const otro = useEmpleadoStore();
    expect(otro.haySesionEmpleado).toBe(false);
    await otro.cargarSesion();
    expect(otro.haySesionEmpleado).toBe(true);
    expect(otro.empleadoActivo?.id).toBe(ana.id);
  });

  it('usuario o contraseña incorrectos no entran y el error es en español', async () => {
    await crearAna();
    const empleado = useEmpleadoStore();
    await expect(empleado.iniciarSesion('luis', 'secreta1', { autoVincular: false })).rejects.toThrow(/incorrectos/);
    await expect(empleado.iniciarSesion('ana', 'mala99', { autoVincular: false })).rejects.toThrow(/quedan 4/);
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(empleado.empleadoActivo).toBeNull();
  });

  it('revocado no entra aunque la sesión guardada siga vigente', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false });
    expect(empleado.haySesionEmpleado).toBe(true);
    await useEquipoStore().revocarEmpleado(ana.id);
    setActivePinia(createPinia());
    const otro = useEmpleadoStore();
    await otro.cargarSesion();
    expect(otro.haySesionEmpleado).toBe(false);
    expect(otro.empleadoActivo).toBeNull();
    expect(localStorage.getItem('tp-sesion-empleado')).toBeNull();
  });

  it('cerrar sesión limpia la guardada y el estado', async () => {
    await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false });
    empleado.cerrarSesion();
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(localStorage.getItem('tp-sesion-empleado')).toBeNull();
  });

  it('entrar es rápido: un hash PBKDF2, sin vueltas de más', async () => {
    await crearAna();
    const empleado = useEmpleadoStore();
    const t0 = Date.now();
    await empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false });
    const ms = Date.now() - t0;
    expect(ms).toBeLessThan(5000);
  });
});

describe('useEmpleadoStore: modo solo (sin empleados)', () => {
  it('sin empleados no hay sesión ni vínculo, y nada bloquea al usuario solo', async () => {
    const empleado = useEmpleadoStore();
    await empleado.cargarSesion();
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(empleado.empleadoActivo).toBeNull();
    expect(empleado.vinculo).toBe('sin-cuenta');
    expect(empleado.correoVinculo).toBeNull();
    // Entrar como empleado sin empleados no abre nada (y no rompe nada).
    await expect(empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false })).rejects.toThrow(/incorrectos/);
    expect(empleado.haySesionEmpleado).toBe(false);
  });
});

describe('useEmpleadoStore: vínculo con la cuenta', () => {
  function clienteFalso() {
    return {
      auth: {
        signUp: vi.fn(async ({ email }) => ({ data: { user: { id: 'uid_ana', email } }, error: null })),
        signInWithPassword: vi.fn(async () => ({
          data: { user: { email: 'ana@empleados.tienda' }, session: { user: {} } },
          error: null,
        })),
        getUser: vi.fn(async () => ({ data: { user: { id: 'uid_ana' } }, error: null })),
      },
    };
  }

  it('vincular crea la cuenta, registra la solicitud y deja el vínculo en vinculada', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false });
    expect(empleado.vinculo).toBe('pendiente');
    // Cliente falso: ninguna prueba toca la red ni el proyecto real.
    const r = await empleado.vincularCuenta('secreta1', clienteFalso());
    expect(r.authUserId).toBe('uid_ana');
    expect(empleado.vinculo).toBe('vinculada');
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const miembro = equipo.miembroDeEmpleado(ana.id);
    expect(miembro?.authUserId).toBe('uid_ana');
    expect(miembro?.activo).toBe(false);
    expect(equipo.solicitudesPendientes).toHaveLength(1);
  });

  it('sin sesión no se puede vincular', async () => {
    const empleado = useEmpleadoStore();
    await expect(empleado.vincularCuenta('secreta1')).rejects.toThrow(/entra primero/);
  });
});

describe('modoEmpleado: identidad del empleado activo', () => {
  it('identidad, vigencia de sesión y permiso de venta', async () => {
    const ana = await crearAna();
    expect(identidadEmpleado(null)).toBeNull();
    expect(identidadEmpleado(ana)).toEqual({ id: ana.id, nombre: 'Ana', usuario: 'ana' });
    expect(empleadoPuedeVender(ana)).toBe(true);
    expect(empleadoPuedeVender(null)).toBe(false);
    expect(empleadoPuedeVender({ ...ana, activo: false })).toBe(false);
    const ahora = Date.now();
    expect(sesionEmpleadoVigente(null, ahora)).toBe(false);
    expect(
      sesionEmpleadoVigente(
        { empleadoId: ana.id, usuario: 'ana', nombre: 'Ana', inicioMs: ahora - 1000, expiraMs: ahora + 1000 },
        ahora
      )
    ).toBe(true);
    expect(
      sesionEmpleadoVigente(
        { empleadoId: ana.id, usuario: 'ana', nombre: 'Ana', inicioMs: ahora - 2000, expiraMs: ahora - 1000 },
        ahora
      )
    ).toBe(false);
  });
});
