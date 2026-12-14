/**
 * Re-subida tras la aprobación (Lote A5, requisito de Alain 2026-12-07:
 * «Los dos deben actualizarse mutuamente»).
 *
 * Antes de que el jefe apruebe, la cuenta del empleado sube a SU propia
 * tienda vacía (`tienda_de` = su uid, migración 0003) y el cursor de
 * subida avanza. Al aprobarse la membresía la subida cambia de tienda:
 * la primera vez que se ve la membresía ACTIVA, el cursor se resetea
 * para que la próxima vuelta re-suba el estado completo bajo la tienda
 * del jefe; si no, las ventas de antes de la aprobación quedarían
 * varadas bajo el uid del empleado y el jefe no las vería nunca por
 * nube. El reseteo es una sola vez por aprobación (marca persistida).
 *
 * Rediseño login directo 2026-12-07: las membresías nuevas ya nacen
 * activas (el jefe crea la cuenta + membresía juntas), así que la
 * aprobación solo existe para las solicitudes pendientes VIEJAS. El
 * mecanismo de re-subida no cambia: la primera vez que se ve una
 * membresía activa, se resetea el cursor.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db';
import { genId } from '../src/utils/id';
import { CLAVE_ENVIADO, CLAVE_ESTADO_COMPLETO } from '../src/sync/nube';
import { CLAVE_RESUBIDA_APROBACION, useEmpleadoStore } from '../src/stores/useEmpleadoStore';
import { useEquipoStore } from '../src/stores/useEquipoStore';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

async function limpiar() {
  await Promise.all([
    db.empleados.clear(),
    db.dispositivos.clear(),
    db.miembros.clear(),
    db.cambios.clear(),
    db.syncMeta.clear(),
    db.config.clear(),
  ]);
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

/** Simula una subida ya hecha antes de la aprobación (cursor avanzado). */
async function simularSubidaPrevia() {
  await db.syncMeta.put({ clave: CLAVE_ENVIADO, value: 5 });
  await db.syncMeta.put({ clave: CLAVE_ESTADO_COMPLETO, value: { hasta: 5, cursor: null } });
}

async function aprobarAna(ana) {
  const equipo = useEquipoStore();
  // Solicitud pendiente vieja (la crea el flujo viejo; el nuevo ya no
  // registra solicitudes: la membresía nace activa).
  const solicitud = {
    id: genId('mie'),
    empleadoId: ana.id,
    authUserId: 'uid-ana',
    rol: 'empleado',
    activo: false,
    fechaAlta: new Date().toISOString(),
  };
  await db.miembros.put(solicitud);
  await equipo.cargarTodo();
  // La aprobación crea la membresía en el servidor: cliente falso, sin red.
  return equipo.aprobarSolicitud(solicitud.id, {
    clientePrincipal: { auth: {}, rpc: vi.fn(async () => ({ data: null, error: null })) },
  });
}

describe('useEmpleadoStore: re-subida tras la aprobación', () => {
  it('al aprobarse, el cursor de subida se resetea una sola vez', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
    expect(empleado.vinculo).toBe('pendiente');
    await simularSubidaPrevia();
    await aprobarAna(ana);

    await empleado.comprobarVinculacion();
    expect(empleado.vinculo).toBe('vinculada');
    expect(await db.syncMeta.get(CLAVE_ENVIADO)).toBeUndefined();
    expect(await db.syncMeta.get(CLAVE_ESTADO_COMPLETO)).toBeUndefined();
    expect((await db.config.get(CLAVE_RESUBIDA_APROBACION))?.value).toBe(ana.id);

    // Segunda comprobación: la marca impide re-subir el estado entero.
    await db.syncMeta.put({ clave: CLAVE_ENVIADO, value: 7 });
    await empleado.comprobarVinculacion();
    expect((await db.syncMeta.get(CLAVE_ENVIADO))?.value).toBe(7);
  });

  it('sin aprobación no se resetea nada', async () => {
    await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
    await simularSubidaPrevia();
    await empleado.comprobarVinculacion();
    expect((await db.syncMeta.get(CLAVE_ENVIADO))?.value).toBe(5);
    expect(await db.config.get(CLAVE_RESUBIDA_APROBACION)).toBeUndefined();
  });

  it('al revocarse se borra la marca: una re-aprobación vuelve a re-subir', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
    await simularSubidaPrevia();
    const miembro = await aprobarAna(ana);
    await empleado.comprobarVinculacion();
    expect((await db.config.get(CLAVE_RESUBIDA_APROBACION))?.value).toBe(ana.id);

    await db.miembros.put({ ...miembro, activo: false });
    await empleado.comprobarVinculacion();
    expect(await db.config.get(CLAVE_RESUBIDA_APROBACION)).toBeUndefined();

    await simularSubidaPrevia();
    await db.miembros.put({ ...miembro, activo: true });
    await empleado.comprobarVinculacion();
    expect(await db.syncMeta.get(CLAVE_ENVIADO)).toBeUndefined();
    expect((await db.config.get(CLAVE_RESUBIDA_APROBACION))?.value).toBe(ana.id);
  });

  it('sin empleado activo no hace nada', async () => {
    const empleado = useEmpleadoStore();
    await simularSubidaPrevia();
    await empleado.comprobarVinculacion();
    expect((await db.syncMeta.get(CLAVE_ENVIADO))?.value).toBe(5);
  });
});
