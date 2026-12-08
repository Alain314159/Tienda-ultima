/**
 * Tests del Lote A10 (revocación): corte en el servidor, reintento de
 * cortes pendientes y borrado de datos en el teléfono revocado.
 *
 * - El jefe revoca: la fila local queda `activo: false` y, si el
 *   empleado tiene cuenta, el RPC `revocar_miembro` corta la membresía
 *   en el servidor al instante. Sin internet (o si el RPC falla) el
 *   corte queda pendiente y se reintenta tras cada sync correcta.
 * - El teléfono revocado, al recibir la revocación: guarda un registro
 *   local de lo que vendió (auditoría), cierra la sesión y BORRA los
 *   datos del negocio (catálogo, ventas, fiados, cambios y cursores).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { genId } from '../src/utils/id';
import { useEquipoStore } from '../src/stores/useEquipoStore';
import { useEmpleadoStore } from '../src/stores/useEmpleadoStore';
import {
  CLAVE_CORTES_PENDIENTES,
  agregarCortePendiente,
  guardarRegistroRevocacion,
  leerCortesPendientes,
  leerRegistroRevocacion,
  quitarCortePendiente,
  ventasPropiasParaAuditoria,
} from '../src/services/revocacion';
import { CLAVE_EMPAREJAMIENTOS } from '../src/sync/canalPersistente';

const AHORA = new Date('2026-12-07T12:00:00.000Z');

function clientePrincipalFalso({ rpc }) {
  return { auth: {}, rpc: vi.fn(rpc) };
}

const rpcOk = async () => ({ data: null, error: null });
const rpcFalla = async () => ({ data: null, error: { message: 'sin conexión' } });
/** Cliente falso para el cierre de sesión de nube (no toca Supabase real). */
const clienteNubeFalso = { auth: { signOut: vi.fn(async () => ({ error: null })) } };

async function limpiar() {
  await Promise.all([
    db.empleados.clear(),
    db.dispositivos.clear(),
    db.miembros.clear(),
    db.avisos.clear(),
    db.cambios.clear(),
    db.ventas.clear(),
    db.productos.clear(),
    db.clientes.clear(),
    db.fiados.clear(),
  ]);
  localStorage.clear();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await limpiar();
});

/** Crea un empleado con cuenta (miembro activo con authUserId). */
async function crearAnaConCuenta() {
  const equipo = useEquipoStore();
  await equipo.cargarTodo();
  const e = await equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
  await db.miembros.put({
    id: genId('mie'),
    empleadoId: e.id,
    authUserId: 'uid_ana',
    rol: 'empleado',
    activo: true,
    fechaAlta: AHORA.toISOString(),
  });
  await equipo.cargarTodo();
  return e;
}

describe('cortes de membresía pendientes (localStorage)', () => {
  it('agregar no duplica por empleado; quitar lo saca; leer aguanta datos rotos', () => {
    expect(leerCortesPendientes()).toEqual([]);
    agregarCortePendiente({ empleadoId: 'e1', authUserId: 'u1', fecha: AHORA.toISOString() });
    agregarCortePendiente({ empleadoId: 'e1', authUserId: 'u1', fecha: AHORA.toISOString() });
    expect(leerCortesPendientes()).toHaveLength(1);
    agregarCortePendiente({ empleadoId: 'e2', authUserId: 'u2', fecha: AHORA.toISOString() });
    expect(leerCortesPendientes()).toHaveLength(2);
    quitarCortePendiente('e1');
    expect(leerCortesPendientes().map((c) => c.empleadoId)).toEqual(['e2']);
    localStorage.setItem(CLAVE_CORTES_PENDIENTES, 'no-json');
    expect(leerCortesPendientes()).toEqual([]);
  });
});

describe('registro de auditoría de la revocación', () => {
  it('ventasPropiasParaAuditoria resume solo las del empleado', () => {
    const ventas = [
      { id: 'v1', fecha: '2026-12-07T10:00:00.000Z', total: 100, vendedor: 'emp_ana', anulada: false },
      { id: 'v2', fecha: '2026-12-07T11:00:00.000Z', total: 50, vendedor: 'emp_ana', anulada: true },
      { id: 'v3', fecha: '2026-12-07T12:00:00.000Z', total: 999, vendedor: 'emp_luis', anulada: false },
      { id: 'v4', fecha: '2026-12-07T13:00:00.000Z', total: 30, anulada: false },
    ];
    expect(ventasPropiasParaAuditoria(ventas, 'emp_ana')).toEqual([
      { id: 'v1', fecha: '2026-12-07T10:00:00.000Z', total: 100, anulada: false },
      { id: 'v2', fecha: '2026-12-07T11:00:00.000Z', total: 50, anulada: true },
    ]);
  });

  it('guardar/leer el registro aguanta datos rotos', () => {
    expect(leerRegistroRevocacion()).toBeNull();
    guardarRegistroRevocacion({
      empleadoId: 'emp_ana',
      nombre: 'Ana',
      fechaRevocacion: AHORA.toISOString(),
      ventas: [{ id: 'v1', fecha: AHORA.toISOString(), total: 100, anulada: false }],
    });
    const registro = leerRegistroRevocacion();
    expect(registro?.nombre).toBe('Ana');
    expect(registro?.ventas).toHaveLength(1);
  });
});

describe('useEquipoStore: revocarEmpleado corta la membresía en el servidor', () => {
  it('con cuenta y RPC ok: corta al instante y no deja pendiente', async () => {
    const ana = await crearAnaConCuenta();
    const equipo = useEquipoStore();
    const rpc = vi.fn(rpcOk);
    const revocado = await equipo.revocarEmpleado(ana.id, { clientePrincipal: clientePrincipalFalso({ rpc }) });
    expect(revocado?.activo).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('revocar_miembro', { miembro: 'uid_ana' });
    expect(equipo.cortesPendientes).toHaveLength(0);
    expect(leerCortesPendientes()).toHaveLength(0);
  });

  it('con cuenta y RPC que falla: la revocación local entra igual y el corte queda pendiente', async () => {
    const ana = await crearAnaConCuenta();
    const equipo = useEquipoStore();
    const rpc = vi.fn(rpcFalla);
    const revocado = await equipo.revocarEmpleado(ana.id, { clientePrincipal: clientePrincipalFalso({ rpc }) });
    expect(revocado?.activo).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(equipo.cortesPendientes).toHaveLength(1);
    expect(equipo.cortesPendientes[0].empleadoId).toBe(ana.id);
    expect(equipo.cortesPendientes[0].authUserId).toBe('uid_ana');
    expect(equipo.cortePendienteDe(ana.id)).toBe(true);
    expect(leerCortesPendientes()).toHaveLength(1);
  });

  it('sin cuenta no hay RPC ni pendiente', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const e = await equipo.crearEmpleado({ nombre: 'Luis', pin: '4321', usuario: 'luis', clave: 'secreta2' });
    const rpc = vi.fn(rpcOk);
    await equipo.revocarEmpleado(e.id, { clientePrincipal: clientePrincipalFalso({ rpc }) });
    expect(rpc).not.toHaveBeenCalled();
    expect(equipo.cortesPendientes).toHaveLength(0);
  });

  it('reintentarCortesMembresiaPendientes corta los pendientes y los limpia', async () => {
    const ana = await crearAnaConCuenta();
    const equipo = useEquipoStore();
    const rpcFallo = vi.fn(rpcFalla);
    await equipo.revocarEmpleado(ana.id, { clientePrincipal: clientePrincipalFalso({ rpc: rpcFallo }) });
    expect(equipo.cortesPendientes).toHaveLength(1);
    const rpc = vi.fn(rpcOk);
    const cortados = await equipo.reintentarCortesMembresiaPendientes({
      clientePrincipal: clientePrincipalFalso({ rpc }),
    });
    expect(cortados).toBe(1);
    expect(rpc).toHaveBeenCalledWith('revocar_miembro', { miembro: 'uid_ana' });
    expect(equipo.cortesPendientes).toHaveLength(0);
    expect(leerCortesPendientes()).toHaveLength(0);
    expect(equipo.cortePendienteDe(ana.id)).toBe(false);
  });

  it('reintentar sin pendientes no llama al RPC', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    const rpc = vi.fn(rpcOk);
    expect(await equipo.reintentarCortesMembresiaPendientes({ clientePrincipal: clientePrincipalFalso({ rpc }) })).toBe(
      0
    );
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('useEmpleadoStore: comprobarEstadoTrasSync y borrado al revocar', () => {
  async function sesionAnaConDatos() {
    const ana = await crearAnaConCuenta();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
    expect(empleado.haySesionEmpleado).toBe(true);
    // Datos del negocio en este teléfono: catálogo, ventas propias y de
    // otro, fiados y un emparejamiento de red local.
    await db.productos.put({ id: 'p1', nombre: 'Arroz', precio: 100, stock: 5 });
    await db.ventas.put({
      id: 'v1',
      fecha: '2026-12-07T16:00:00.000Z',
      total: 100,
      vendedor: ana.id,
      metodoPago: 'efectivo',
      items: [],
    });
    await db.ventas.put({
      id: 'v2',
      fecha: '2026-12-07T16:00:00.000Z',
      total: 999,
      vendedor: 'emp_luis',
      metodoPago: 'efectivo',
      items: [],
    });
    await db.fiados.put({ id: 'f1', ventaId: 'v1', cliente: 'María', total: 100, abonado: 0, estado: 'pendiente' });
    localStorage.setItem(CLAVE_EMPAREJAMIENTOS, JSON.stringify([{ remotoDispositivo: 'dev_jefe' }]));
    return ana;
  }

  it('bloqueo que llega por sync: bloqueado=true y la sesión sigue', async () => {
    const ana = await sesionAnaConDatos();
    const empleado = useEmpleadoStore();
    await db.empleados.put({ ...(await db.empleados.get(ana.id)), bloqueado: true, bloqueadoEn: AHORA.toISOString() });
    await empleado.comprobarEstadoTrasSync(clienteNubeFalso);
    expect(empleado.bloqueado).toBe(true);
    expect(empleado.haySesionEmpleado).toBe(true);
    expect(empleado.revocado).toBe(false);
    expect(await db.productos.count()).toBe(1);
  });

  it('desbloqueo que llega por sync: bloqueado=false', async () => {
    const ana = await sesionAnaConDatos();
    const empleado = useEmpleadoStore();
    await db.empleados.put({ ...(await db.empleados.get(ana.id)), bloqueado: true, bloqueadoEn: AHORA.toISOString() });
    await empleado.comprobarEstadoTrasSync(clienteNubeFalso);
    expect(empleado.bloqueado).toBe(true);
    await db.empleados.put({ ...(await db.empleados.get(ana.id)), bloqueado: false, bloqueadoEn: null });
    await empleado.comprobarEstadoTrasSync(clienteNubeFalso);
    expect(empleado.bloqueado).toBe(false);
  });

  it('revocación que llega por sync: cierra la sesión, borra los datos del negocio y guarda el registro', async () => {
    const ana = await sesionAnaConDatos();
    const empleado = useEmpleadoStore();
    await db.empleados.put({
      ...(await db.empleados.get(ana.id)),
      activo: false,
      fechaRevocacion: AHORA.toISOString(),
    });
    await empleado.comprobarEstadoTrasSync(clienteNubeFalso);

    expect(empleado.revocado).toBe(true);
    expect(empleado.haySesionEmpleado).toBe(false);
    expect(empleado.empleadoActivo).toBeNull();
    // Datos del negocio borrados (catálogo, ventas, fiados, empleados).
    expect(await db.productos.count()).toBe(0);
    expect(await db.ventas.count()).toBe(0);
    expect(await db.fiados.count()).toBe(0);
    expect(await db.empleados.count()).toBe(0);
    expect(await db.cambios.count()).toBe(0);
    // Emparejamientos olvidados: el teléfono ya no vuelve solo a la tienda.
    expect(localStorage.getItem(CLAVE_EMPAREJAMIENTOS)).toBeNull();
    // Registro de auditoría: solo lo que vendió ella.
    const registro = leerRegistroRevocacion();
    expect(registro?.empleadoId).toBe(ana.id);
    expect(registro?.ventas).toEqual([{ id: 'v1', fecha: '2026-12-07T16:00:00.000Z', total: 100, anulada: false }]);
  });

  it('sin empleado activo no hace nada', async () => {
    const empleado = useEmpleadoStore();
    await db.productos.put({ id: 'p1', nombre: 'Arroz', precio: 100, stock: 5 });
    await empleado.comprobarEstadoTrasSync(clienteNubeFalso);
    expect(await db.productos.count()).toBe(1);
    expect(empleado.revocado).toBe(false);
  });
});
