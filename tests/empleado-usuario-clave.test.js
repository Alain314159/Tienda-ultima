/**
 * Tests del store del empleado activo (Lote A5, D9 nuevo).
 *
 * - Entrar con usuario + contraseña (Dexie real, fake-indexeddb):
 *   verifica contra el hash, abre la sesión del día y la restaura al
 *   arrancar; revocado o caducado no entra.
 * - Login directo (rediseño 2026-12-07): con internet entra primero
 *   en la nube (cliente Supabase falso, sin red) y baja el registro si
 *   el teléfono no lo tiene; sin red o sin cuenta cae al login local.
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
import { useNubeStore } from '../src/stores/useNubeStore';
import { prepararEmpleadoNuevo } from '../src/services/empleados';
import { empleadoPuedeVender, identidadEmpleado, sesionEmpleadoVigente } from '../src/services/modoEmpleado';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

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
    const sesion = await empleado.iniciarSesion('ANA', 'secreta1', { soloLocal: true });
    expect(sesion.empleadoId).toBe(ana.id);
    expect(sesion.usuario).toBe('ana');
    expect(empleado.haySesionEmpleado).toBe(true);
    expect(empleado.empleadoActivo?.nombre).toBe('Ana');
    expect(empleado.vinculo).toBe('pendiente');
    expect(empleado.correoVinculo).toBe('ana@empleados.tienda');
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
    await expect(empleado.iniciarSesion('luis', 'secreta1', { soloLocal: true })).rejects.toThrow(/incorrectos/);
    await expect(empleado.iniciarSesion('ana', 'mala99', { soloLocal: true })).rejects.toThrow(/quedan 4/);
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(empleado.empleadoActivo).toBeNull();
  });

  it('revocado no entra aunque la sesión guardada siga vigente', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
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
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
    await empleado.cerrarSesion();
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(localStorage.getItem('tp-sesion-empleado')).toBeNull();
  });

  it('entrar es rápido: un hash PBKDF2, sin vueltas de más', async () => {
    await crearAna();
    const empleado = useEmpleadoStore();
    const t0 = Date.now();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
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
    await expect(empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true })).rejects.toThrow(/incorrectos/);
    expect(empleado.haySesionEmpleado).toBe(false);
  });
});

describe('useEmpleadoStore: login directo por nube (rediseño 2026-12-07)', () => {
  function clienteFalso({ signIn, rpc }) {
    return {
      auth: {
        signInWithPassword: vi.fn(signIn),
        signOut: vi.fn(async () => ({})),
      },
      rpc: vi.fn(rpc),
    };
  }

  const signInOk = async ({ email }) => ({
    data: { user: { id: 'uid_ana', email }, session: { user: { email } } },
    error: null,
  });
  // La membresía se comprueba con `mi_rol()` ('empleado' = activa) y la
  // tienda con `mi_tienda()`: el fake responde según la función.
  const tiendaOk = async (fn) => {
    if (fn === 'mi_rol') return { data: 'empleado', error: null };
    return { data: 'tienda_1', error: null };
  };

  it('con internet entra en la nube, abre la sesión y deja la sesión de nube en su cuenta', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({ signIn: signInOk, rpc: tiendaOk });
    const sesion = await empleado.iniciarSesion('ANA', 'secreta1', { clienteSupabase: cliente });
    expect(sesion.empleadoId).toBe(ana.id);
    expect(sesion.usuario).toBe('ana');
    expect(empleado.haySesionEmpleado).toBe(true);
    expect(empleado.entradaPorNube).toBe(true);
    expect(empleado.vinculo).toBe('pendiente');
    expect(empleado.correoVinculo).toBe('ana@empleados.tienda');
    expect(cliente.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@empleados.tienda',
      password: 'secreta1',
    });
    // La sesión de nube pasa a ser la del empleado (método correo).
    expect(useNubeStore().sesionCorreo).toBe('ana@empleados.tienda');
    expect(useNubeStore().puedeCrearTienda).toBe(false);
  });

  it('con membresía activa el vínculo queda vinculada', async () => {
    const ana = await crearAna();
    await db.miembros.put({
      id: 'mie_1',
      empleadoId: ana.id,
      authUserId: 'uid_ana',
      rol: 'empleado',
      activo: true,
      fechaAlta: new Date().toISOString(),
    });
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({ signIn: signInOk, rpc: tiendaOk });
    await empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente });
    expect(empleado.haySesionEmpleado).toBe(true);
    expect(empleado.vinculo).toBe('vinculada');
  });

  it('cuenta sin tienda: no abre la sesión local aunque el registro exista, y cierra la sesión de nube', async () => {
    await crearAna();
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({
      signIn: signInOk,
      rpc: async (fn) => (fn === 'mi_rol' ? { data: 'jefe', error: null } : { data: 'uid_ana', error: null }),
    });
    await expect(empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente })).rejects.toThrow(
      /no está unida a ninguna tienda/
    );
    expect(empleado.haySesionEmpleado).toBe(false);
    // R2 P1: el fallo definitivo no deja la sesión de nube activa.
    expect(cliente.auth.signOut).toHaveBeenCalled();
    expect(useNubeStore().sesionCorreo).toBeNull();
  });

  it('revocado en el servidor: fila local vieja activa pero sin membresía → rechazado', async () => {
    // R6 E1 (b): la fila local sigue activa (la revocación no llegó como
    // fila), pero el servidor dice que no hay membresía: el login por
    // nube no abre la sesión local con la fila vieja.
    await crearAna();
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({
      signIn: signInOk,
      rpc: async (fn) => (fn === 'mi_rol' ? { data: 'jefe', error: null } : { data: 'uid_ana', error: null }),
    });
    await expect(empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente })).rejects.toThrow(
      /no está unida a ninguna tienda/
    );
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(empleado.empleadoActivo).toBeNull();
    expect(cliente.auth.signOut).toHaveBeenCalled();
  });

  it('sin red (la nube falla) cae al login local y abre la sesión', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({
      signIn: async () => {
        throw new TypeError('Failed to fetch');
      },
      rpc: tiendaOk,
    });
    const sesion = await empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente });
    expect(sesion.empleadoId).toBe(ana.id);
    expect(empleado.haySesionEmpleado).toBe(true);
    expect(empleado.entradaPorNube).toBe(false);
    expect(empleado.vinculo).toBe('pendiente');
  });

  it('teléfono nuevo (sin registro local): baja el registro con la vuelta de sync', async () => {
    const ana = await prepararEmpleadoNuevo(
      { nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' },
      new Date('2026-12-07T12:00:00.000Z')
    );
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({ signIn: signInOk, rpc: tiendaOk });
    // La vuelta de sync simulada: entrega el registro como lo haría la nube.
    const sincronizar = vi.fn(async () => {
      await db.empleados.put(ana);
      return true;
    });
    const sesion = await empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente, sincronizar });
    expect(sincronizar).toHaveBeenCalledTimes(1);
    expect(sesion.empleadoId).toBe(ana.id);
    expect(empleado.haySesionEmpleado).toBe(true);
    expect(empleado.empleadoActivo?.nombre).toBe('Ana');
  });

  it('si la vuelta no trae el registro, no abre la sesión y cierra la sesión de nube', async () => {
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({ signIn: signInOk, rpc: tiendaOk });
    const sincronizar = vi.fn(async () => true);
    await expect(empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente, sincronizar })).rejects.toThrow(
      /No se pudo bajar tu registro/
    );
    expect(empleado.haySesionEmpleado).toBe(false);
    // R2 P1: el fallo definitivo ('sin-registro') no deja la sesión de nube activa.
    expect(cliente.auth.signOut).toHaveBeenCalled();
    expect(useNubeStore().sesionCorreo).toBeNull();
  });

  it('cerrar sesión cierra también la sesión de nube', async () => {
    // R2 P7 (salirEmpleado): al salir no queda sesión de nube activa
    // sincronizando con la cuenta del empleado.
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({ signIn: signInOk, rpc: tiendaOk });
    await empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente });
    expect(useNubeStore().sesionCorreo).toBe('ana@empleados.tienda');
    await empleado.cerrarSesion(cliente);
    expect(cliente.auth.signOut).toHaveBeenCalled();
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(useNubeStore().sesionCorreo).toBeNull();
    expect(localStorage.getItem('tp-sesion-empleado')).toBeNull();
    expect(ana.id).toBeTruthy();
  });

  it('sin cuenta en la nube y sin registro local: no entra', async () => {
    const empleado = useEmpleadoStore();
    const cliente = clienteFalso({
      signIn: async () => ({
        data: { user: null },
        error: { message: 'Invalid login credentials', code: 'invalid_credentials' },
      }),
      rpc: tiendaOk,
    });
    await expect(empleado.iniciarSesion('luis', 'secreta1', { clienteSupabase: cliente })).rejects.toThrow(
      /incorrectos/
    );
    expect(empleado.haySesionEmpleado).toBe(false);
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
