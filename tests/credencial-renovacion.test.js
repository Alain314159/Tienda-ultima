/**
 * Tests del Lote A13 (renovación de la credencial del empleado).
 *
 * Hallazgo de la verificación de A13: la regla pura `renovarCredencial`
 * existía desde A4 («lo llama la sincronización en cada sync»), pero
 * nadie la llamaba — la credencial caducaba a los 7 días aunque el
 * empleado sincronizara a diario y el login sin internet dejaba de
 * entrar (`credencial-caducada`). El manual ya prometía que «se renueva
 * sola en cada sincronización»; ahora es verdad:
 *
 * - Tras cada sync correcta (`comprobarEstadoTrasSync`, nube y WiFi),
 *   si a la credencial le queda poco (≤ 1 día) o ya caducó, se renueva
 *   (7 días más) y se guarda (la fila viaja al otro teléfono con la
 *   próxima sync).
 * - Al entrar (nube o local), si la credencial caducó y la nube ya
 *   verificó quién es, se renueva; si le queda poco, también.
 * - Con la credencial sana no se toca nada (sin escrituras de más).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useEquipoStore } from '../src/stores/useEquipoStore';
import { useEmpleadoStore } from '../src/stores/useEmpleadoStore';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const AHORA = new Date('2026-12-07T12:00:00.000Z');
/** Por caducar: 12 h después de AHORA (≤ 1 día). */
const POR_CADUCAR = '2026-12-08T00:00:00.000Z';
/** Caducada: 1 h antes de AHORA. */
const CADUCADA = '2026-12-07T11:00:00.000Z';
/** Sana: 6 días después de AHORA. */
const SANA = '2026-12-13T12:00:00.000Z';
/** Lo que deja una renovación en AHORA: 7 días más. */
const RENOVADA = '2026-12-14T12:00:00.000Z';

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

async function ponerCaducidad(empleadoId, caducidadCredencial) {
  const fila = await db.empleados.get(empleadoId);
  await db.empleados.put({ ...fila, caducidadCredencial });
}

async function caducidadDe(empleadoId) {
  return (await db.empleados.get(empleadoId))?.caducidadCredencial;
}

describe('renovación de credencial tras la sync', () => {
  it('por caducar: se renueva a 7 días y la sesión sigue', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true, ahora: AHORA });
    await ponerCaducidad(ana.id, POR_CADUCAR);
    await empleado.comprobarEstadoTrasSync(undefined, AHORA);
    expect(await caducidadDe(ana.id)).toBe(RENOVADA);
    expect(empleado.empleadoActivo?.caducidadCredencial).toBe(RENOVADA);
    // La sesión se abrió con AHORA (2026-12-07): a la hora real de la
    // prueba ya pasó su medianoche, así que no se afirma su vigencia.
    expect(empleado.sesion?.empleadoId).toBe(ana.id);
  });

  it('caducada: se renueva a 7 días y la sesión sigue', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true, ahora: AHORA });
    await ponerCaducidad(ana.id, CADUCADA);
    await empleado.comprobarEstadoTrasSync(undefined, AHORA);
    expect(await caducidadDe(ana.id)).toBe(RENOVADA);
    expect(empleado.sesion?.empleadoId).toBe(ana.id);
  });

  it('sana: no se toca nada', async () => {
    const ana = await crearAna();
    const empleado = useEmpleadoStore();
    await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true, ahora: AHORA });
    await ponerCaducidad(ana.id, SANA);
    await empleado.comprobarEstadoTrasSync(undefined, AHORA);
    expect(await caducidadDe(ana.id)).toBe(SANA);
  });

  it('sin empleado activo no hace nada', async () => {
    const ana = await crearAna();
    await ponerCaducidad(ana.id, POR_CADUCAR);
    const empleado = useEmpleadoStore();
    await empleado.comprobarEstadoTrasSync(undefined, AHORA);
    expect(await caducidadDe(ana.id)).toBe(POR_CADUCAR);
  });
});

describe('renovación de credencial al entrar', () => {
  it('local y por caducar: entra y renueva', async () => {
    const ana = await crearAna();
    await ponerCaducidad(ana.id, POR_CADUCAR);
    const empleado = useEmpleadoStore();
    const sesion = await empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true, ahora: AHORA });
    expect(sesion.empleadoId).toBe(ana.id);
    expect(await caducidadDe(ana.id)).toBe(RENOVADA);
  });

  it('local y caducada: no entra (la nube es la que puede renovarla)', async () => {
    const ana = await crearAna();
    await ponerCaducidad(ana.id, CADUCADA);
    const empleado = useEmpleadoStore();
    await expect(empleado.iniciarSesion('ana', 'secreta1', { soloLocal: true, ahora: AHORA })).rejects.toThrow(/caduc/);
    expect(await caducidadDe(ana.id)).toBe(CADUCADA);
  });

  it('por nube y caducada: entra (la nube ya verificó quién es) y renueva', async () => {
    const ana = await crearAna();
    await ponerCaducidad(ana.id, CADUCADA);
    const empleado = useEmpleadoStore();
    const cliente = {
      auth: {
        signInWithPassword: vi.fn(async ({ email }) => ({
          data: { user: { id: 'uid_ana', email }, session: { user: { email } } },
          error: null,
        })),
        signOut: vi.fn(async () => ({})),
      },
      rpc: vi.fn(async (fn) =>
        fn === 'mi_rol' ? { data: 'empleado', error: null } : { data: 'tienda_1', error: null }
      ),
    };
    const sesion = await empleado.iniciarSesion('ana', 'secreta1', { clienteSupabase: cliente, ahora: AHORA });
    expect(sesion.empleadoId).toBe(ana.id);
    expect(empleado.entradaPorNube).toBe(true);
    expect(await caducidadDe(ana.id)).toBe(RENOVADA);
  });
});
