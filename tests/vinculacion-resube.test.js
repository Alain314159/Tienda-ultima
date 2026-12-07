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
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db';
import { CLAVE_ENVIADO, CLAVE_ESTADO_COMPLETO } from '../src/sync/nube';
import { CLAVE_RESUBIDA_APROBACION, useEmpleadoStore } from '../src/stores/useEmpleadoStore';
import { useEquipoStore } from '../src/stores/useEquipoStore';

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
  const solicitud = await equipo.registrarSolicitud(ana.id, 'uid-ana');
  await equipo.cargarTodo();
  return equipo.aprobarSolicitud(solicitud.id);
}

describe('useEmpleadoStore: re-subida tras la aprobación', () => {
  it('al aprobarse, el cursor de subida se resetea una sola vez', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false });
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
    await empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false });
    await simularSubidaPrevia();
    await empleado.comprobarVinculacion();
    expect((await db.syncMeta.get(CLAVE_ENVIADO))?.value).toBe(5);
    expect(await db.config.get(CLAVE_RESUBIDA_APROBACION)).toBeUndefined();
  });

  it('al revocarse se borra la marca: una re-aprobación vuelve a re-subir', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { autoVincular: false });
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
