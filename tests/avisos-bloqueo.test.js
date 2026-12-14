/**
 * Tests del Lote A10 (avisos + bloqueo temporal): reglas puras, stores y guard.
 *
 * - Avisos: validación del texto, creación, acuse de lectura y orden.
 *   El aviso viaja por `cambios` como cualquier fila (D7) y la lectura
 *   vuelve como «visto» para el jefe.
 * - Bloqueo: reglas puras (bloquear/desbloquear, idempotencia, un
 *   revocado no se bloquea) y acciones del store de Equipo.
 * - Guard: el empleado bloqueado solo llega a Ventas (ni a abonos).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useEquipoStore } from '../src/stores/useEquipoStore';
import { useEmpleadoStore } from '../src/stores/useEmpleadoStore';
import { useAvisosStore } from '../src/stores/useAvisosStore';
import {
  AVISO_TEXTO_MAX,
  avisosDe,
  avisosSinLeerDe,
  crearAviso,
  marcarAvisoLeido,
  validarTextoAviso,
} from '../src/services/avisos';
import {
  bloquearEmpleado as bloquearEmpleadoRegla,
  desbloquearEmpleado as desbloquearEmpleadoRegla,
  prepararEmpleadoNuevo,
} from '../src/services/empleados';
import { empleadoBloqueado } from '../src/types/empleado';
import routerReal from '../src/router/index';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const AHORA = new Date('2026-12-07T12:00:00.000Z');

async function limpiar() {
  await Promise.all([
    db.empleados.clear(),
    db.dispositivos.clear(),
    db.miembros.clear(),
    db.avisos.clear(),
    db.cambios.clear(),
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

describe('avisos: reglas puras', () => {
  it('valida el texto: vacío no vale, más de 280 caracteres tampoco', () => {
    expect(validarTextoAviso('').ok).toBe(false);
    expect(validarTextoAviso('   ').ok).toBe(false);
    expect(validarTextoAviso('x'.repeat(AVISO_TEXTO_MAX + 1)).ok).toBe(false);
    expect(validarTextoAviso('Cierra a las 6').ok).toBe(true);
    expect(validarTextoAviso('x'.repeat(AVISO_TEXTO_MAX)).ok).toBe(true);
  });

  it('crea el aviso sin leer, con destinatario y fecha', () => {
    const aviso = crearAviso('emp_ana', '  El arroz subió  ', AHORA);
    expect(aviso.texto).toBe('El arroz subió');
    expect(aviso.destinatarioEmpleadoId).toBe('emp_ana');
    expect(aviso.leido).toBe(false);
    expect(aviso.leidoEn).toBeNull();
    expect(aviso.fecha).toBe(AHORA.toISOString());
    expect(aviso.id.startsWith('avi_')).toBe(true);
  });

  it('crea vacío lanza', () => {
    expect(() => crearAviso('emp_ana', '   ')).toThrow();
  });

  it('marcar como leído pone leido + fecha, y es idempotente', () => {
    const aviso = crearAviso('emp_ana', 'Cierra a las 6', AHORA);
    const leido = marcarAvisoLeido(aviso, new Date('2026-12-07T13:00:00.000Z'));
    expect(leido.leido).toBe(true);
    expect(leido.leidoEn).toBe('2026-12-07T13:00:00.000Z');
    expect(marcarAvisoLeido(leido)).toBe(leido);
  });

  it('avisosDe ordena del más reciente al más viejo; avisosSinLeerDe filtra', () => {
    const a1 = crearAviso('emp_ana', 'Primero', new Date('2026-12-07T10:00:00.000Z'));
    const a2 = crearAviso('emp_ana', 'Segundo', new Date('2026-12-07T11:00:00.000Z'));
    const a3 = crearAviso('emp_luis', 'Otro empleado', new Date('2026-12-07T12:00:00.000Z'));
    const lista = [a1, a2, a3];
    expect(avisosDe(lista, 'emp_ana').map((a) => a.texto)).toEqual(['Segundo', 'Primero']);
    expect(avisosSinLeerDe(lista, 'emp_ana')).toHaveLength(2);
    const leidos = [marcarAvisoLeido(a2), a1, a3];
    expect(avisosSinLeerDe(leidos, 'emp_ana').map((a) => a.texto)).toEqual(['Primero']);
  });
});

describe('bloqueo: reglas puras', () => {
  it('bloquear pone bloqueado + fecha; desbloquear lo quita', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234' }, AHORA);
    const bloqueado = bloquearEmpleadoRegla(e, AHORA);
    expect(bloqueado.bloqueado).toBe(true);
    expect(bloqueado.bloqueadoEn).toBe(AHORA.toISOString());
    expect(bloqueado.activo).toBe(true);
    expect(empleadoBloqueado(bloqueado)).toBe(true);
    const libre = desbloquearEmpleadoRegla(bloqueado);
    expect(libre.bloqueado).toBe(false);
    expect(libre.bloqueadoEn).toBeNull();
    expect(empleadoBloqueado(libre)).toBe(false);
  });

  it('bloquear dos veces devuelve la misma fila; desbloquear sin bloqueo también', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234' }, AHORA);
    const b1 = bloquearEmpleadoRegla(e, AHORA);
    expect(bloquearEmpleadoRegla(b1, AHORA)).toBe(b1);
    expect(desbloquearEmpleadoRegla(e)).toBe(e);
  });

  it('un revocado no se bloquea (ya no vende)', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234' }, AHORA);
    const revocado = { ...e, activo: false, fechaRevocacion: AHORA.toISOString() };
    expect(bloquearEmpleadoRegla(revocado, AHORA)).toBe(revocado);
  });
});

describe('useAvisosStore', () => {
  it('enviarAviso guarda el aviso y queda en cambios (viaja por la red)', async () => {
    const ana = await crearAna();
    const avisos = useAvisosStore();
    await avisos.cargarAvisos();
    const aviso = await avisos.enviarAviso(ana.id, 'Cierra a las 6');
    expect(aviso.leido).toBe(false);
    expect(await db.avisos.get(aviso.id)).toBeTruthy();
    const cambios = await db.cambios.where('tabla').equals('avisos').toArray();
    expect(cambios.some((c) => c.registroId === aviso.id)).toBe(true);
    expect(avisos.avisosSinLeerDe(ana.id)).toHaveLength(1);
    expect(avisos.tieneSinLeer(ana.id)).toBe(true);
  });

  it('enviarAviso con texto vacío lanza y no guarda nada', async () => {
    const ana = await crearAna();
    const avisos = useAvisosStore();
    await expect(avisos.enviarAviso(ana.id, '   ')).rejects.toThrow();
    expect(await db.avisos.count()).toBe(0);
  });

  it('marcarLeido pone visto + fecha y también viaja por cambios', async () => {
    const ana = await crearAna();
    const avisos = useAvisosStore();
    const aviso = await avisos.enviarAviso(ana.id, 'El arroz subió');
    const leido = await avisos.marcarLeido(aviso.id);
    expect(leido?.leido).toBe(true);
    expect(leido?.leidoEn).toBeTruthy();
    expect(avisos.avisosSinLeerDe(ana.id)).toHaveLength(0);
    expect(avisos.tieneSinLeer(ana.id)).toBe(false);
    expect(avisos.avisosDe(ana.id)[0].leido).toBe(true);
  });

  it('marcarLeido de un aviso que no existe devuelve null', async () => {
    const avisos = useAvisosStore();
    await avisos.cargarAvisos();
    expect(await avisos.marcarLeido('avi_inexistente')).toBeNull();
  });
});

describe('useEquipoStore: bloquear / desbloquear', () => {
  it('bloquear pone bloqueado en la fila y queda en cambios; desbloquear lo quita', async () => {
    const ana = await crearAna();
    const equipo = useEquipoStore();
    const bloqueado = await equipo.bloquearEmpleado(ana.id);
    expect(bloqueado?.bloqueado).toBe(true);
    expect(bloqueado?.bloqueadoEn).toBeTruthy();
    expect(bloqueado?.activo).toBe(true);
    const cambios = await db.cambios.where('tabla').equals('empleados').toArray();
    expect(cambios.some((c) => c.registroId === ana.id)).toBe(true);
    const libre = await equipo.desbloquearEmpleado(ana.id);
    expect(libre?.bloqueado).toBe(false);
    expect(libre?.bloqueadoEn).toBeNull();
  });

  it('bloquear un empleado que no existe devuelve null', async () => {
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    expect(await equipo.bloquearEmpleado('emp_inexistente')).toBeNull();
    expect(await equipo.desbloquearEmpleado('emp_inexistente')).toBeNull();
  });
});

describe('guard: empleado bloqueado solo llega a Ventas', () => {
  it('bloqueado: ventas-abonos desvía a ventas; desbloqueado: entra', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    // Login local (sin nube): la sesión del día queda abierta.
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true });
    expect(empleado.haySesionEmpleado).toBe(true);
    const equipo = useEquipoStore();
    await equipo.bloquearEmpleado(ana.id);
    await empleado.comprobarEstadoTrasSync();
    expect(empleado.bloqueado).toBe(true);

    await routerReal.push({ name: 'ventas-abonos' });
    expect(routerReal.currentRoute.value.name).toBe('ventas');

    await equipo.desbloquearEmpleado(ana.id);
    await empleado.comprobarEstadoTrasSync();
    expect(empleado.bloqueado).toBe(false);
    await routerReal.push({ name: 'ventas-abonos' });
    expect(routerReal.currentRoute.value.name).toBe('ventas-abonos');
  });
});
