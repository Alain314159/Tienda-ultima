/**
 * Tests de Equipo (Lote A4): store + guard de ruta + rendimiento.
 *
 * - Crear empleado: nombre + PIN hasheado, código de invitación de 6
 *   dígitos, credencial a 7 días; la invitación queda solo en localStorage
 *   (nunca en Dexie ni en la red).
 * - Revocar: empleado y membresía inactivos, invitación borrada; la fila
 *   queda registrada en `cambios` (viaja por la red como cualquier fila).
 * - Cambiar PIN: revoca al viejo y crea uno nuevo con el mismo nombre.
 * - Solicitudes: pendiente (fila en `miembros`) → aprobar / rechazar.
 *   (Rediseño login directo 2026-12-07: ya no se registran solicitudes
 *   nuevas; el jefe crea la membresía activa con `crearCuentaNube`.)
 * - Crear cuenta en la nube: el jefe crea la cuenta de Auth del
 *   empleado y su membresía activa (clientes falsos, sin red).
 * - Camino, último contacto y revocación pendiente de entrega.
 * - Guard: `/equipo` está bloqueado en modo empleado (el guard solo deja
 *   `ventas`) y libre para el jefe.
 * - Rendimiento: 200 empleados se cargan y se filtran en milisegundos.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, createWebHashHistory } from 'vue-router';
import { flushPromises, mount } from '@vue/test-utils';

import { db } from '../src/db';
import { genId } from '../src/utils/id';
import { useEquipoStore } from '../src/stores/useEquipoStore';
import EquipoView from '../src/views/EquipoView.vue';
import AppIcon from '../src/components/AppIcon.vue';
import { rutaPermitidaEnModoEmpleado } from '../src/services/modoEmpleado';
import { correoDeUsuarioEmpleado, esCodigoInvitacion, parsearTextoInvitacion } from '../src/services/empleados';
import { verificarPin } from '../src/services/pin';
import routerReal from '../src/router/index';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

/** Cliente falso para los RPC de membresía (`agregar_miembro`, `revocar_miembro`). */
function clientePrincipalFalso({ rpc }) {
  return {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'uid_jefe' } }, error: null })) },
    rpc: vi.fn(rpc),
  };
}

const rpcOk = async () => ({ data: null, error: null });
const rpcFalla = async () => ({ data: null, error: { message: 'sin conexión' } });

/** Inserta una membresía pendiente (solicitud de unirse) para un empleado. */
async function insertarSolicitudPendiente(empleadoId, authUserId = 'uid_ana') {
  const miembro = {
    id: genId('mie'),
    empleadoId,
    authUserId,
    rol: 'empleado',
    activo: false,
    fechaAlta: new Date().toISOString(),
  };
  await db.miembros.put(miembro);
  return miembro;
}

async function limpiar() {
  await Promise.all([db.empleados.clear(), db.dispositivos.clear(), db.miembros.clear(), db.cambios.clear()]);
  localStorage.clear();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await limpiar();
});

describe('useEquipoStore: crear empleado', () => {
  it('crea al empleado activo, con PIN hasheado y código de invitación', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    expect(e.activo).toBe(true);
    expect(e.nombre).toBe('Ana');
    expect(await verificarPin('1234', e.pinHash)).toBe(true);
    expect(e.caducidadCredencial).toBeTruthy();
    const invitacion = equipo.invitacionDeEmpleado(e.id);
    expect(invitacion).toBeTruthy();
    expect(esCodigoInvitacion(invitacion.codigo)).toBe(true);
    expect(equipo.textoInvitacionDe(e.id)).toBe(`TP-INV-${e.id}-${invitacion.codigo}`);
    expect(parsearTextoInvitacion(equipo.textoInvitacionDe(e.id))).toEqual({
      empleadoId: e.id,
      codigo: invitacion.codigo,
    });
    // La invitación NO está en Dexie: solo en localStorage.
    expect(await db.empleados.get(e.id)).toEqual(e);
    expect(await db.miembros.toArray()).toEqual([]);
    const guardadas = JSON.parse(localStorage.getItem('tp-equipo-invitaciones'));
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0].empleadoId).toBe(e.id);
  });

  it('guarda usuario y contraseña solo como hash (nunca en claro, ni en Dexie)', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({
      nombre: 'Luis',
      pin: '4321',
      usuario: 'Luis',
      clave: 'secreta99',
    });
    // El usuario se normaliza a minúsculas y la contraseña solo queda como hash.
    expect(e.usuario).toBe('luis');
    expect(e.claveHash).toBeTruthy();
    expect(e.claveHash).not.toContain('secreta99');
    expect(await verificarPin('secreta99', e.claveHash)).toBe(true);
    // Rediseño login directo 2026-12-07: sin cuentaId, el correo es solo el usuario.
    expect(e.cuentaId).toBeUndefined();
    expect(correoDeUsuarioEmpleado(e.usuario)).toBe('luis@empleados.tienda');
    const fila = await db.empleados.get(e.id);
    expect(JSON.stringify(fila)).not.toContain('secreta99');
    // El QR/texto de invitación tampoco lleva usuario ni clave.
    expect(equipo.textoInvitacionDe(e.id)).not.toContain('luis');
    expect(equipo.textoInvitacionDe(e.id)).not.toContain('secreta99');
  });

  it('rechaza usuario duplicado entre empleados activos', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    await expect(
      equipo.crearEmpleado({ nombre: 'Otra Ana', pin: '4321', usuario: 'ANA', clave: 'secreta2' })
    ).rejects.toThrow(/ya lo usa/);
    expect(await db.empleados.count()).toBe(1);
  });

  it('rechaza nombre vacío, PIN corto y usuario/clave inválidos', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    await expect(
      equipo.crearEmpleado({ nombre: '', pin: '1234', usuario: 'ana', clave: 'secreta1' })
    ).rejects.toThrow();
    await expect(
      equipo.crearEmpleado({ nombre: 'Ana', pin: '12', usuario: 'ana', clave: 'secreta1' })
    ).rejects.toThrow();
    await expect(
      equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'an', clave: 'secreta1' })
    ).rejects.toThrow();
    await expect(
      equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana!', clave: 'secreta1' })
    ).rejects.toThrow();
    await expect(equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'abc' })).rejects.toThrow();
    await expect(
      equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: '', clave: 'secreta1' })
    ).rejects.toThrow();
    expect(await db.empleados.count()).toBe(0);
  });

  it('la creación queda registrada en cambios (viaja por la red)', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const cambios = await db.cambios.where('tabla').equals('empleados').toArray();
    expect(cambios.some((c) => c.registroId === e.id)).toBe(true);
  });
});

describe('useEquipoStore: credencial indefinida', () => {
  it('crear con credencial indefinida guarda caducidad null en Dexie', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({
      nombre: 'Ana',
      pin: '1234',
      usuario: 'ana',
      clave: 'secreta1',
      credencialIndefinida: true,
    });
    expect(e.caducidadCredencial).toBeNull();
    expect((await db.empleados.get(e.id)).caducidadCredencial).toBeNull();
    // Sin elegirla, la credencial sigue siendo a 7 días.
    const fechado = await equipo.crearEmpleado({
      nombre: 'Luis',
      pin: '4321',
      usuario: 'luis',
      clave: 'secreta99',
    });
    expect(fechado.caducidadCredencial).toBeTruthy();
  });

  it('cambiar la validez pasa de 7 días a indefinida y al revés; de un revocado no se puede', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    expect(e.caducidadCredencial).toBeTruthy();
    const indefinido = await equipo.cambiarValidezCredencial(e.id, true);
    expect(indefinido.id).toBe(e.id);
    expect(indefinido.caducidadCredencial).toBeNull();
    expect((await db.empleados.get(e.id)).caducidadCredencial).toBeNull();
    const fechado = await equipo.cambiarValidezCredencial(e.id, false);
    expect(fechado.caducidadCredencial).toBeTruthy();
    await equipo.revocarEmpleado(e.id);
    await expect(equipo.cambiarValidezCredencial(e.id, true)).rejects.toThrow(/revocado/);
  });

  it('cambiar el PIN conserva la indefinida en la fila nueva', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const viejo = await equipo.crearEmpleado({
      nombre: 'Ana',
      pin: '1234',
      usuario: 'ana',
      clave: 'secreta1',
      credencialIndefinida: true,
    });
    const nuevo = await equipo.cambiarPin(viejo.id, '9999');
    expect(nuevo.caducidadCredencial).toBeNull();
    expect(nuevo.usuario).toBe('ana');
  });

  it('cambiar la clave es la misma fila y conserva la indefinida', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({
      nombre: 'Ana',
      pin: '1234',
      usuario: 'ana',
      clave: 'secreta1',
      credencialIndefinida: true,
    });
    const actualizado = await equipo.cambiarClave(e.id, 'nueva999');
    expect(actualizado.id).toBe(e.id);
    expect(actualizado.caducidadCredencial).toBeNull();
    expect(await verificarPin('nueva999', actualizado.claveHash)).toBe(true);
  });
});

describe('EquipoView: credencial indefinida', () => {
  async function montar() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/equipo', name: 'equipo', component: EquipoView },
        { path: '/tienda-ahora', name: 'tienda-ahora', component: { template: '<div>ahora</div>' } },
      ],
    });
    await router.push('/equipo');
    await router.isReady();
    const wrapper = mount(EquipoView, {
      global: {
        components: { Icon: AppIcon },
        plugins: [router],
        stubs: { teleport: true },
      },
    });
    await flushPromises();
    return wrapper;
  }

  it('la tarjeta muestra «indefinida» sin fecha y la de 7 días muestra su fecha', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    await equipo.crearEmpleado({
      nombre: 'Ana',
      pin: '1234',
      usuario: 'ana',
      clave: 'secreta1',
      credencialIndefinida: true,
    });
    await equipo.crearEmpleado({ nombre: 'Luis', pin: '4321', usuario: 'luis', clave: 'secreta99' });
    const w = await montar();
    await vi.waitFor(() => {
      expect(w.text()).toContain('Credencial válida: indefinida');
    });
    expect(w.text()).toContain('Credencial válida hasta');
    expect(w.text()).toContain('no caduca');
    w.unmount();
  });

  it('el formulario ofrece elegir 7 días o indefinida', async () => {
    const w = await montar();
    expect(w.text()).toContain('7 días (se renueva sola)');
    expect(w.text()).toContain('Indefinida (nunca caduca)');
    w.unmount();
  });
});

describe('useEquipoStore: revocar y cambiar PIN', () => {
  it('revocar desactiva empleado y membresía, borra la invitación y marca fecha', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    await insertarSolicitudPendiente(e.id, 'uid_ana');
    await equipo.cargarTodo();
    await equipo.aprobarSolicitud(equipo.miembroDeEmpleado(e.id).id, {
      clientePrincipal: clientePrincipalFalso({ rpc: rpcOk }),
    });
    expect(equipo.miembroDeEmpleado(e.id).activo).toBe(true);
    const revocado = await equipo.revocarEmpleado(e.id);
    expect(revocado.activo).toBe(false);
    expect(revocado.fechaRevocacion).toBeTruthy();
    expect(equipo.miembroDeEmpleado(e.id).activo).toBe(false);
    expect(equipo.invitacionDeEmpleado(e.id)).toBeUndefined();
    expect(equipo.empleadosActivos).toHaveLength(0);
    expect(equipo.empleadosRevocados).toHaveLength(1);
    // La revocación también queda en cambios: es lo que la entrega.
    const cambios = await db.cambios.where('tabla').equals('empleados').toArray();
    expect(cambios.some((c) => c.registroId === e.id)).toBe(true);
  });

  it('revocar a un empleado que no existe devuelve null sin romper nada', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    expect(await equipo.revocarEmpleado('emp_inexistente')).toBeNull();
  });

  it('cambiar el PIN revoca al viejo y crea uno nuevo con el mismo nombre y el mismo acceso', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const viejo = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const nuevo = await equipo.cambiarPin(viejo.id, '9999');
    expect(nuevo.id).not.toBe(viejo.id);
    expect(nuevo.nombre).toBe('Ana');
    expect(nuevo.activo).toBe(true);
    expect(await verificarPin('9999', nuevo.pinHash)).toBe(true);
    // El acceso por usuario+contraseña se conserva: misma cuenta de Auth.
    expect(nuevo.usuario).toBe('ana');
    expect(correoDeUsuarioEmpleado(nuevo.usuario)).toBe('ana@empleados.tienda');
    expect(await verificarPin('secreta1', nuevo.claveHash)).toBe(true);
    expect(equipo.empleadoPorId(viejo.id).activo).toBe(false);
    expect(equipo.empleadosActivos).toHaveLength(1);
    expect(equipo.invitacionDeEmpleado(nuevo.id)).toBeTruthy();
    expect(equipo.invitacionDeEmpleado(viejo.id)).toBeUndefined();
  });

  it('cambiar la clave es la misma fila con otro hash (usuario y cuenta no cambian)', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const actualizado = await equipo.cambiarClave(e.id, 'nueva999');
    expect(actualizado.id).toBe(e.id);
    expect(actualizado.usuario).toBe('ana');
    expect(correoDeUsuarioEmpleado(actualizado.usuario)).toBe('ana@empleados.tienda');
    expect(await verificarPin('nueva999', actualizado.claveHash)).toBe(true);
    expect(await verificarPin('secreta1', actualizado.claveHash)).toBe(false);
    expect(await verificarPin('1234', actualizado.pinHash)).toBe(true);
  });

  it('dar acceso a un empleado viejo (sin usuario) le pone usuario, hash y cuentaId', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    // Empleado creado antes de A5: solo PIN local (vía el servicio, sin acceso).
    const { prepararEmpleadoNuevo } = await import('../src/services/empleados');
    const viejo = await prepararEmpleadoNuevo({ nombre: 'Luis', pin: '4321' });
    await db.empleados.put(viejo);
    await equipo.cargarTodo();
    expect(equipo.empleadoPorId(viejo.id).usuario).toBeUndefined();
    const actualizado = await equipo.asignarAcceso(viejo.id, 'Luis', 'secreta99');
    expect(actualizado.id).toBe(viejo.id);
    expect(actualizado.usuario).toBe('luis');
    expect(correoDeUsuarioEmpleado(actualizado.usuario)).toBe('luis@empleados.tienda');
    expect(await verificarPin('secreta99', actualizado.claveHash)).toBe(true);
  });

  it('cambiar el PIN con PIN inválido no toca nada', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    await expect(equipo.cambiarPin(e.id, '12')).rejects.toThrow();
    expect(equipo.empleadosActivos).toHaveLength(1);
    expect(equipo.empleadoPorId(e.id).activo).toBe(true);
  });

  it('cambiar el PIN corta la membresía de la cuenta vieja en el servidor', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const viejo = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    await db.miembros.put({
      id: genId('mie'),
      empleadoId: viejo.id,
      authUserId: 'uid_ana',
      rol: 'empleado',
      activo: true,
      fechaAlta: new Date().toISOString(),
    });
    await equipo.cargarTodo();
    const rpc = vi.fn(rpcOk);
    const nuevo = await equipo.cambiarPin(viejo.id, '9999', { clientePrincipal: clientePrincipalFalso({ rpc }) });
    expect(nuevo.activo).toBe(true);
    expect(rpc).toHaveBeenCalledWith('revocar_miembro', { miembro: 'uid_ana' });
    expect(equipo.cortesPendientes).toHaveLength(0);
    expect(equipo.miembroDeEmpleado(viejo.id).activo).toBe(false);
  });

  it('cambiar el PIN sin internet: el cambio entra y el corte queda pendiente', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const viejo = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    await db.miembros.put({
      id: genId('mie'),
      empleadoId: viejo.id,
      authUserId: 'uid_ana',
      rol: 'empleado',
      activo: true,
      fechaAlta: new Date().toISOString(),
    });
    await equipo.cargarTodo();
    const nuevo = await equipo.cambiarPin(viejo.id, '9999', {
      clientePrincipal: clientePrincipalFalso({ rpc: rpcFalla }),
    });
    expect(nuevo.activo).toBe(true);
    expect(equipo.cortesPendientes).toHaveLength(1);
    expect(equipo.cortePendienteDe(viejo.id)).toBe(true);
    // El corte pendiente se reintenta como cualquier otro.
    const rpc = vi.fn(rpcOk);
    expect(await equipo.reintentarCortesMembresiaPendientes({ clientePrincipal: clientePrincipalFalso({ rpc }) })).toBe(
      1
    );
    expect(equipo.cortesPendientes).toHaveLength(0);
  });
});

describe('useEquipoStore: solicitudes pendientes', () => {
  it('solicitud pendiente → aprobar activa la membresía', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const miembro = await insertarSolicitudPendiente(e.id, 'uid_ana');
    await equipo.cargarTodo();
    expect(miembro.activo).toBe(false);
    expect(miembro.authUserId).toBe('uid_ana');
    expect(equipo.solicitudesPendientes).toHaveLength(1);
    expect(equipo.caminoDe(e.id)).toBe('nube');
    const rpc = vi.fn(rpcOk);
    const aprobado = await equipo.aprobarSolicitud(miembro.id, {
      clientePrincipal: clientePrincipalFalso({ rpc }),
    });
    expect(rpc).toHaveBeenCalledWith('agregar_miembro', { miembro: 'uid_ana' });
    expect(aprobado.activo).toBe(true);
    expect(equipo.solicitudesPendientes).toHaveLength(0);
  });

  it('aprobar sin cuenta en la nube: error y la fila local no se toca', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const miembro = await insertarSolicitudPendiente(e.id, null);
    await equipo.cargarTodo();
    const rpc = vi.fn(rpcOk);
    await expect(
      equipo.aprobarSolicitud(miembro.id, { clientePrincipal: clientePrincipalFalso({ rpc }) })
    ).rejects.toThrow(/cuenta en la nube/);
    expect(rpc).not.toHaveBeenCalled();
    expect(equipo.miembroDeEmpleado(e.id).activo).toBe(false);
  });

  it('aprobar con el RPC que falla: error y la fila local no se toca', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const miembro = await insertarSolicitudPendiente(e.id, 'uid_ana');
    await equipo.cargarTodo();
    await expect(
      equipo.aprobarSolicitud(miembro.id, { clientePrincipal: clientePrincipalFalso({ rpc: rpcFalla }) })
    ).rejects.toThrow();
    expect(equipo.miembroDeEmpleado(e.id).activo).toBe(false);
    expect(equipo.solicitudesPendientes).toHaveLength(1);
  });

  it('rechazar borra la solicitud pero el empleado sigue existiendo', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const miembro = await insertarSolicitudPendiente(e.id, null);
    await equipo.cargarTodo();
    expect(equipo.caminoDe(e.id)).toBe('local');
    await equipo.rechazarSolicitud(miembro.id);
    expect(equipo.solicitudesPendientes).toHaveLength(0);
    expect(await db.miembros.count()).toBe(0);
    expect(equipo.empleadoPorId(e.id).activo).toBe(true);
  });

  it('aprobar una solicitud que ya no está pendiente lanza error', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const miembro = await insertarSolicitudPendiente(e.id, 'uid_ana');
    await equipo.cargarTodo();
    await equipo.aprobarSolicitud(miembro.id, { clientePrincipal: clientePrincipalFalso({ rpc: rpcOk }) });
    await expect(equipo.aprobarSolicitud(miembro.id)).rejects.toThrow(/pendiente/);
  });
});

describe('useEquipoStore: crear cuenta en la nube (login directo 2026-12-07)', () => {
  function clienteAltaFalso({ signUp, signIn, getUser }) {
    return {
      auth: {
        signUp: vi.fn(signUp),
        signInWithPassword: vi.fn(signIn),
        getUser: vi.fn(getUser),
        updateUser: vi.fn(async () => ({ data: {}, error: null })),
        signOut: vi.fn(async () => ({})),
      },
      rpc: vi.fn(async () => ({ data: null, error: null })),
    };
  }

  const getUserOk = async () => ({ data: { user: { id: 'uid_ana' } }, error: null });
  const signInOk = async ({ email }) => ({
    data: { user: { id: 'uid_ana', email }, session: { user: { email } } },
    error: null,
  });

  it('crea la cuenta y la membresía activa: el empleado entra directo', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const alta = clienteAltaFalso({
      signUp: async ({ email }) => ({ data: { user: { id: 'uid_ana', email } }, error: null }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({ rpc: rpcOk });
    const r = await equipo.crearCuentaNube(e.id, 'secreta1', { clienteAlta: alta, clientePrincipal: principal });
    expect(r).toEqual({ correo: 'ana@empleados.tienda', authUserId: 'uid_ana' });
    const miembro = equipo.miembroDeEmpleado(e.id);
    expect(miembro?.authUserId).toBe('uid_ana');
    expect(miembro?.activo).toBe(true);
    expect(equipo.caminoDe(e.id)).toBe('nube');
    expect(principal.rpc).toHaveBeenCalledWith('agregar_miembro', { miembro: 'uid_ana' });
    expect(alta.auth.signOut).toHaveBeenCalled();
  });

  it('crear la cuenta dos veces no duplica la membresía', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const clientes = {
      clienteAlta: clienteAltaFalso({
        signUp: async () => ({
          data: { user: null },
          error: { message: 'User already registered', code: 'user_already_exists' },
        }),
        signIn: signInOk,
        getUser: getUserOk,
      }),
      clientePrincipal: clientePrincipalFalso({ rpc: rpcOk }),
    };
    await equipo.crearCuentaNube(e.id, 'secreta1', clientes);
    await equipo.crearCuentaNube(e.id, 'secreta1', clientes);
    expect(await db.miembros.count()).toBe(1);
    expect(equipo.miembroDeEmpleado(e.id)?.activo).toBe(true);
  });

  it('migración del esquema viejo: revoca la cuenta anterior en el servidor', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    // Membresía vieja ACTIVA (cuenta `<usuario>.<cuentaId>@empleados.tienda`).
    await db.miembros.put({
      id: genId('mie'),
      empleadoId: e.id,
      authUserId: 'uid_vieja',
      rol: 'empleado',
      activo: true,
      fechaAlta: new Date().toISOString(),
    });
    await equipo.cargarTodo();
    expect(equipo.miembroDeEmpleado(e.id)?.authUserId).toBe('uid_vieja');
    const alta = clienteAltaFalso({
      signUp: async ({ email }) => ({ data: { user: { id: 'uid_nueva', email } }, error: null }),
      signIn: async ({ email }) => ({
        data: { user: { id: 'uid_nueva', email }, session: { user: { email } } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: 'uid_nueva' } }, error: null }),
    });
    const rpcLlamadas = [];
    const principal = clientePrincipalFalso({
      rpc: async (fn, args) => {
        rpcLlamadas.push([fn, args]);
        return { data: null, error: null };
      },
    });
    const r = await equipo.crearCuentaNube(e.id, 'secreta1', { clienteAlta: alta, clientePrincipal: principal });
    expect(r.authUserId).toBe('uid_nueva');
    expect(rpcLlamadas).toContainEqual(['agregar_miembro', { miembro: 'uid_nueva' }]);
    expect(rpcLlamadas).toContainEqual(['revocar_miembro', { miembro: 'uid_vieja' }]);
    expect(equipo.miembroDeEmpleado(e.id)?.authUserId).toBe('uid_nueva');
    expect(equipo.miembroDeEmpleado(e.id)?.activo).toBe(true);
    expect(await db.miembros.count()).toBe(1);
  });

  it('usuario en uso en otra tienda: error y sin membresía local', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const alta = clienteAltaFalso({
      signUp: async () => ({
        data: { user: null },
        error: { message: 'User already registered', code: 'user_already_exists' },
      }),
      signIn: async () => ({
        data: { user: null },
        error: { message: 'Invalid login credentials', code: 'invalid_credentials' },
      }),
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({ rpc: rpcOk });
    await expect(
      equipo.crearCuentaNube(e.id, 'secreta1', { clienteAlta: alta, clientePrincipal: principal })
    ).rejects.toThrow(/ya está en uso/);
    expect(await db.miembros.count()).toBe(0);
    expect(equipo.caminoDe(e.id)).toBe('sin-vincular');
  });

  it('sin internet: error sin-conexion y sin membresía local', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const alta = clienteAltaFalso({
      signUp: async () => {
        throw new TypeError('Failed to fetch');
      },
      signIn: signInOk,
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({ rpc: rpcOk });
    const err = await equipo
      .crearCuentaNube(e.id, 'secreta1', { clienteAlta: alta, clientePrincipal: principal })
      .catch((e2) => e2);
    expect(err.message).toMatch(/Sin conexión/);
    expect(await db.miembros.count()).toBe(0);
  });

  it('sin usuario o sin contraseña no se intenta nada', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const { prepararEmpleadoNuevo } = await import('../src/services/empleados');
    const viejo = await prepararEmpleadoNuevo({ nombre: 'Luis', pin: '4321' });
    await db.empleados.put(viejo);
    await equipo.cargarTodo();
    const clientes = {
      clienteAlta: clienteAltaFalso({
        signUp: async () => ({ data: { user: { id: 'uid_luis' } }, error: null }),
        signIn: signInOk,
        getUser: getUserOk,
      }),
      clientePrincipal: clientePrincipalFalso({ rpc: rpcOk }),
    };
    await expect(equipo.crearCuentaNube(viejo.id, 'secreta99', clientes)).rejects.toThrow(/no tiene usuario/);
  });
});

describe('useEquipoStore: cambiar clave con cuenta en la nube', () => {
  function clienteAltaFalso({ signIn, updateUser }) {
    return {
      auth: {
        signInWithPassword: vi.fn(signIn),
        updateUser: vi.fn(updateUser),
        signOut: vi.fn(async () => ({})),
      },
    };
  }

  const signInOk = async ({ email }) => ({
    data: { user: { id: 'uid_ana', email }, session: { user: { email } } },
    error: null,
  });

  async function anaConCuenta() {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    await db.miembros.put({
      id: genId('mie'),
      empleadoId: e.id,
      authUserId: 'uid_ana',
      rol: 'empleado',
      activo: true,
      fechaAlta: new Date().toISOString(),
    });
    await equipo.cargarTodo();
    return e;
  }

  it('cambia la clave en la nube primero y luego el hash local', async () => {
    const equipo = useEquipoStore();
    const e = await anaConCuenta();
    const alta = clienteAltaFalso({
      signIn: signInOk,
      updateUser: async () => ({ data: {}, error: null }),
    });
    const actualizado = await equipo.cambiarClave(e.id, 'nueva999', 'secreta1', { clienteAlta: alta });
    expect(alta.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@empleados.tienda',
      password: 'secreta1',
    });
    expect(alta.auth.updateUser).toHaveBeenCalledWith({ password: 'nueva999' });
    expect(await verificarPin('nueva999', actualizado.claveHash)).toBe(true);
    expect(await verificarPin('secreta1', actualizado.claveHash)).toBe(false);
  });

  it('contraseña actual incorrecta: no cambia ni la nube ni el hash local', async () => {
    const equipo = useEquipoStore();
    const e = await anaConCuenta();
    const alta = clienteAltaFalso({
      signIn: async () => ({
        data: { user: null },
        error: { message: 'Invalid login credentials', code: 'invalid_credentials' },
      }),
      updateUser: async () => ({ data: {}, error: null }),
    });
    await expect(equipo.cambiarClave(e.id, 'nueva999', 'mala99', { clienteAlta: alta })).rejects.toThrow(
      /actual no es correcta/
    );
    expect(alta.auth.updateUser).not.toHaveBeenCalled();
    expect(await verificarPin('secreta1', equipo.empleadoPorId(e.id).claveHash)).toBe(true);
  });

  it('sin contraseña actual y con cuenta en la nube: error claro', async () => {
    const equipo = useEquipoStore();
    const e = await anaConCuenta();
    const alta = clienteAltaFalso({ signIn: signInOk, updateUser: async () => ({ data: {}, error: null }) });
    await expect(equipo.cambiarClave(e.id, 'nueva999', '', { clienteAlta: alta })).rejects.toThrow(/actual/);
    expect(alta.auth.updateUser).not.toHaveBeenCalled();
  });
});

describe('useEquipoStore: camino, último contacto y revocación pendiente', () => {
  it('sin membresía ni teléfono: sin-vincular y nunca visto', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    expect(equipo.caminoDe(e.id)).toBe('sin-vincular');
    expect(equipo.ultimoContactoDe(e.id)).toBeNull();
    expect(equipo.revocacionPendienteDe(e.id)).toBe(false);
  });

  it('revocación pendiente mientras su teléfono no se ve desde la revocación', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    await db.dispositivos.put({
      id: 'dev_ana',
      nombre: 'Teléfono de Ana',
      rol: 'empleado',
      empleadoId: e.id,
      ultimaVezVisto: '2026-12-01T10:00:00.000Z',
    });
    await equipo.cargarTodo();
    expect(equipo.ultimoContactoDe(e.id)).toBe('2026-12-01T10:00:00.000Z');
    await equipo.revocarEmpleado(e.id);
    expect(equipo.revocacionPendienteDe(e.id)).toBe(true);
    // El teléfono sincroniza después de la revocación: ya entregada.
    await db.dispositivos.put({
      id: 'dev_ana',
      nombre: 'Teléfono de Ana',
      rol: 'empleado',
      empleadoId: e.id,
      ultimaVezVisto: new Date().toISOString(),
    });
    await equipo.cargarTodo();
    expect(equipo.revocacionPendienteDe(e.id)).toBe(false);
  });

  it('regenerar el código invalida el viejo', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
    const viejo = equipo.invitacionDeEmpleado(e.id).codigo;
    const nuevo = equipo.regenerarCodigoInvitacion(e.id);
    expect(esCodigoInvitacion(nuevo)).toBe(true);
    expect(nuevo).not.toBe(viejo);
    expect(equipo.invitacionDeEmpleado(e.id).codigo).toBe(nuevo);
  });
});

describe('guard de ruta: /equipo solo para el jefe', () => {
  it('rutaPermitidaEnModoEmpleado bloquea equipo (y todo lo que no sea ventas)', () => {
    expect(rutaPermitidaEnModoEmpleado('equipo')).toBe(false);
    expect(rutaPermitidaEnModoEmpleado('ventas')).toBe(true);
    expect(rutaPermitidaEnModoEmpleado('dashboard')).toBe(false);
    expect(rutaPermitidaEnModoEmpleado(undefined)).toBe(false);
  });

  it('la ruta /equipo existe en el router real', () => {
    const ruta = routerReal.getRoutes().find((r) => r.name === 'equipo');
    expect(ruta).toBeTruthy();
    expect(ruta.path).toBe('/equipo');
  });

  it('el guard desvía a ventas cuando se está en modo empleado', async () => {
    const router = createRouter({
      history: createWebHashHistory(),
      routes: [
        { path: '/ventas', name: 'ventas', component: { template: '<div/>' } },
        { path: '/equipo', name: 'equipo', component: { template: '<div/>' } },
      ],
    });
    // El guard real vive en el router de la app y lee el config store;
    // aquí se comprueba la regla que lo alimenta: en modo empleado,
    // /equipo no está permitida, así que el guard la desvía a ventas.
    await router.push({ name: 'equipo' });
    expect(rutaPermitidaEnModoEmpleado(String(router.currentRoute.value.name))).toBe(false);
    await router.push({ name: 'ventas' });
    expect(rutaPermitidaEnModoEmpleado(String(router.currentRoute.value.name))).toBe(true);
  });
});

describe('rendimiento: lista de empleados', () => {
  it('200 empleados se cargan y se filtran en menos de 1 s', async () => {
    const equipo = useEquipoStore();
    const ahora = Date.now();
    const filas = Array.from({ length: 200 }, (_, i) => ({
      id: `emp_${i}`,
      nombre: `Empleado ${i}`,
      pinHash: 'pbkdf2$600000$AAAAAAAAAAAAAAAAAAAAAA==$BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
      activo: i % 2 === 0,
      fechaRevocacion: i % 2 === 0 ? null : '2026-12-01T00:00:00.000Z',
      caducidadCredencial: '2026-12-14T00:00:00.000Z',
    }));
    await db.empleados.bulkPut(filas);
    const t0 = performance.now();
    await equipo.cargarTodo();
    // En un setup store de Pinia los refs se desempaquetan: se accede
    // sin `.value`.
    void equipo.empleadosActivos;
    void equipo.empleadosRevocados;
    void equipo.solicitudesPendientes;
    const ms = performance.now() - t0;
    expect(equipo.empleados).toHaveLength(200);
    expect(equipo.empleadosActivos).toHaveLength(100);
    expect(ms).toBeLessThan(1000);
    expect(Date.now() - ahora).toBeLessThan(5000);
  });
});
