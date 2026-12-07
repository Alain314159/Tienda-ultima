/**
 * Tests de la sesión local del empleado (Lote A5, D9 nuevo).
 *
 * - Sesión del día: se abre con usuario + contraseña verificados contra
 *   el hash guardado (sin internet vale) y caduca a medianoche local.
 * - Bloqueo por intentos: misma política que el PIN del jefe (5 fallos
 *   → bloqueo con espera creciente, tope 15 min), pero POR USUARIO.
 * - Acceso: revocado, credencial caducada y empleado sin clave no entran.
 * - Vínculo con la cuenta: vinculada / pendiente / sin-cuenta.
 * - Vincular la cuenta: `signUp` la primera vez (correo derivado del
 *   usuario), `signIn` si ya existe; el cliente Supabase es falso.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buscarEmpleadoPorUsuario,
  cerrarSesionLocal,
  empleadoBloqueado,
  estadoBloqueoEmpleado,
  finDelDiaMs,
  iniciarSesionLocal,
  intentosEmpleadoRestantes,
  mensajeErrorAcceso,
  msRestantesBloqueoEmpleado,
  sesionGuardada,
  sesionVigente,
  textoVinculo,
  vincularCuentaEmpleado,
  vinculoCuentaDe,
} from '../src/services/sesionEmpleado';
import { prepararEmpleadoNuevo } from '../src/services/empleados';

beforeEach(() => {
  localStorage.clear();
});

async function empleadoConAcceso(over = {}) {
  const e = await prepararEmpleadoNuevo(
    { nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1', ...over },
    new Date('2026-12-07T12:00:00.000Z')
  );
  return e;
}

const AHORA = new Date('2026-12-07T15:30:00.000Z').getTime();

describe('buscarEmpleadoPorUsuario', () => {
  it('encuentra por usuario sin distinguir mayúsculas ni espacios', async () => {
    const e = await empleadoConAcceso();
    expect(buscarEmpleadoPorUsuario([e], 'ANA')?.id).toBe(e.id);
    expect(buscarEmpleadoPorUsuario([e], '  ana ')).toBeDefined();
    expect(buscarEmpleadoPorUsuario([e], 'luis')).toBeUndefined();
    expect(buscarEmpleadoPorUsuario([e], '')).toBeUndefined();
  });
});

describe('sesión del día', () => {
  it('finDelDiaMs es la medianoche local siguiente', () => {
    const fin = finDelDiaMs(new Date('2026-12-07T15:30:00.000Z').getTime());
    const d = new Date(fin);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(fin).toBeGreaterThan(AHORA);
    expect(fin - AHORA).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });

  it('acierto abre la sesión del día y la guarda; al día siguiente ya no vale', async () => {
    const e = await empleadoConAcceso();
    const r = await iniciarSesionLocal(e, 'secreta1', AHORA);
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('debió entrar');
    expect(r.sesion.empleadoId).toBe(e.id);
    expect(r.sesion.usuario).toBe('ana');
    expect(r.sesion.nombre).toBe('Ana');
    expect(r.sesion.expiraMs).toBe(finDelDiaMs(AHORA));
    expect(sesionVigente(r.sesion, AHORA)).toBe(true);
    expect(sesionVigente(r.sesion, finDelDiaMs(AHORA) + 1000)).toBe(false);
    expect(sesionGuardada()?.empleadoId).toBe(e.id);
    cerrarSesionLocal();
    expect(sesionGuardada()).toBeNull();
  });

  it('clave incorrecta no abre sesión y el mensaje es en español', async () => {
    const e = await empleadoConAcceso();
    const r = await iniciarSesionLocal(e, 'otra99', AHORA);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('no debió entrar');
    expect(r.error).toBe('clave-incorrecta');
    expect(r.intentosRestantes).toBe(4);
    expect(mensajeErrorAcceso(r)).toMatch(/quedan 4 intentos/);
    expect(sesionGuardada()).toBeNull();
  });
});

describe('bloqueo por intentos (por usuario)', () => {
  it('5 fallos bloquean 1 min; el 6.º bloquea 2 min; un acierto limpia', async () => {
    const e = await empleadoConAcceso();
    let ahora = AHORA;
    for (let i = 0; i < 4; i++) {
      const r = await iniciarSesionLocal(e, 'mala99', ahora);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe('clave-incorrecta');
      ahora += 1000;
    }
    expect(intentosEmpleadoRestantes('ana', ahora)).toBe(1);
    const quinto = await iniciarSesionLocal(e, 'mala99', ahora);
    expect(quinto.ok).toBe(false);
    if (!quinto.ok) {
      expect(quinto.error).toBe('clave-incorrecta');
      expect(quinto.bloqueadoHastaMs).toBe(ahora + 60_000);
    }
    expect(empleadoBloqueado('ana', ahora)).toBe(true);
    expect(msRestantesBloqueoEmpleado('ana', ahora)).toBe(60_000);
    expect(intentosEmpleadoRestantes('ana', ahora)).toBe(0);
    // Bloqueado: ni la clave buena entra.
    const bloqueado = await iniciarSesionLocal(e, 'secreta1', ahora + 1000);
    expect(bloqueado.ok).toBe(false);
    if (!bloqueado.ok) expect(bloqueado.error).toBe('bloqueado');
    // Pasado el minuto, otro fallo bloquea 2 min (espera creciente).
    const sexto = await iniciarSesionLocal(e, 'mala99', ahora + 61_000);
    expect(sexto.ok).toBe(false);
    if (!sexto.ok) expect(sexto.bloqueadoHastaMs).toBe(ahora + 61_000 + 120_000);
    // Pasado el bloqueo, un acierto limpia el contador.
    const acierto = await iniciarSesionLocal(e, 'secreta1', ahora + 61_000 + 121_000);
    expect(acierto.ok).toBe(true);
    expect(estadoBloqueoEmpleado('ana')).toEqual({ fallos: 0, bloqueadoHasta: 0 });
    expect(intentosEmpleadoRestantes('ana')).toBe(5);
  });

  it('el bloqueo es por usuario: los fallos de uno no bloquean a otro', async () => {
    const ana = await empleadoConAcceso();
    const luis = await prepararEmpleadoNuevo(
      { nombre: 'Luis', pin: '4321', usuario: 'luis', clave: 'secreta2' },
      new Date('2026-12-07T12:00:00.000Z')
    );
    for (let i = 0; i < 5; i++) await iniciarSesionLocal(ana, 'mala99', AHORA + i * 1000);
    expect(empleadoBloqueado('ana', AHORA + 5000)).toBe(true);
    expect(empleadoBloqueado('luis', AHORA + 5000)).toBe(false);
    const r = await iniciarSesionLocal(luis, 'secreta2', AHORA + 5000);
    expect(r.ok).toBe(true);
  });
});

describe('acceso denegado por estado del empleado', () => {
  it('revocado, credencial caducada y sin clave no entran', async () => {
    const revocado = await empleadoConAcceso();
    const rRevocado = await iniciarSesionLocal({ ...revocado, activo: false }, 'secreta1', AHORA);
    expect(rRevocado.ok).toBe(false);
    if (!rRevocado.ok) {
      expect(rRevocado.error).toBe('revocado');
      expect(mensajeErrorAcceso(rRevocado)).toMatch(/revocado/);
    }

    const caducado = await empleadoConAcceso();
    const rCaducado = await iniciarSesionLocal(
      { ...caducado, caducidadCredencial: '2026-12-01T00:00:00.000Z' },
      'secreta1',
      AHORA
    );
    expect(rCaducado.ok).toBe(false);
    if (!rCaducado.ok) expect(rCaducado.error).toBe('credencial-caducada');

    const sinClave = await prepararEmpleadoNuevo({ nombre: 'Luis', pin: '4321' }, new Date('2026-12-07T12:00:00.000Z'));
    const rSinClave = await iniciarSesionLocal(sinClave, 'cualquiera', AHORA);
    expect(rSinClave.ok).toBe(false);
    if (!rSinClave.ok) expect(rSinClave.error).toBe('sin-clave');
  });
});

describe('vínculo con la cuenta', () => {
  it('vinculada si la membresía trae authUserId; pendiente si hay usuario; sin-cuenta si no', async () => {
    const e = await empleadoConAcceso();
    expect(vinculoCuentaDe(e, null)).toBe('pendiente');
    expect(vinculoCuentaDe(e, { authUserId: null })).toBe('pendiente');
    expect(vinculoCuentaDe(e, { authUserId: 'uid_ana' })).toBe('vinculada');
    const sinAcceso = await prepararEmpleadoNuevo(
      { nombre: 'Luis', pin: '4321' },
      new Date('2026-12-07T12:00:00.000Z')
    );
    expect(vinculoCuentaDe(sinAcceso, null)).toBe('sin-cuenta');
    expect(vinculoCuentaDe(null, null)).toBe('sin-cuenta');
    expect(textoVinculo('vinculada')).toBe('Cuenta vinculada');
    expect(textoVinculo('pendiente')).toBe('Cuenta pendiente de vincular');
    expect(textoVinculo('sin-cuenta')).toBe('Sin cuenta');
  });
});

describe('vincularCuentaEmpleado (cliente falso)', () => {
  function clienteFalso({ signUp, signIn, getUser }) {
    return {
      auth: {
        signUp: vi.fn(signUp),
        signInWithPassword: vi.fn(signIn),
        getUser: vi.fn(getUser),
      },
    };
  }

  const getUserOk = async () => ({ data: { user: { id: 'uid_ana' } }, error: null });
  const signInOk = async () => ({
    data: { user: { email: 'ana.x@empleados.tienda' }, session: { user: { email: 'ana.x@empleados.tienda' } } },
    error: null,
  });

  it('primera vez: signUp con el correo derivado y devuelve el uid', async () => {
    const e = await empleadoConAcceso();
    const cliente = clienteFalso({
      signUp: async ({ email }) => ({
        data: { user: { id: 'uid_ana', email } },
        error: null,
      }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const r = await vincularCuentaEmpleado(e, 'secreta1', cliente);
    expect(r.correo).toBe(`ana.${e.cuentaId}@empleados.tienda`);
    expect(r.authUserId).toBe('uid_ana');
    expect(cliente.auth.signUp).toHaveBeenCalledWith({
      email: `ana.${e.cuentaId}@empleados.tienda`,
      password: 'secreta1',
    });
    expect(cliente.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('cuenta ya existe: signIn con el correo derivado, sin signUp efectivo', async () => {
    const e = await empleadoConAcceso();
    const cliente = clienteFalso({
      signUp: async () => ({
        data: { user: null },
        error: { message: 'User already registered', code: 'user_already_exists' },
      }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const r = await vincularCuentaEmpleado(e, 'secreta1', cliente);
    expect(r.authUserId).toBe('uid_ana');
    expect(cliente.auth.signInWithPassword).toHaveBeenCalledWith({
      email: `ana.${e.cuentaId}@empleados.tienda`,
      password: 'secreta1',
    });
  });

  it('signUp sin usuario y sin error también cae al signIn', async () => {
    const e = await empleadoConAcceso();
    const cliente = clienteFalso({
      signUp: async () => ({ data: { user: null }, error: null }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const r = await vincularCuentaEmpleado(e, 'secreta1', cliente);
    expect(r.authUserId).toBe('uid_ana');
    expect(cliente.auth.signInWithPassword).toHaveBeenCalledTimes(1);
  });

  it('sin internet el error es en español; sin usuario no se intenta nada', async () => {
    const e = await empleadoConAcceso();
    const cliente = clienteFalso({
      signUp: async () => {
        throw new TypeError('Failed to fetch');
      },
      signIn: signInOk,
      getUser: getUserOk,
    });
    await expect(vincularCuentaEmpleado(e, 'secreta1', cliente)).rejects.toThrow(/Sin conexión/);
    const sinAcceso = await prepararEmpleadoNuevo(
      { nombre: 'Luis', pin: '4321' },
      new Date('2026-12-07T12:00:00.000Z')
    );
    await expect(vincularCuentaEmpleado(sinAcceso, 'x', cliente)).rejects.toThrow(/no tiene usuario/);
    expect(cliente.auth.signUp).toHaveBeenCalledTimes(1);
  });

  it('si no se puede leer la cuenta tras entrar, falla sin dejar vínculo a medias', async () => {
    const e = await empleadoConAcceso();
    const cliente = clienteFalso({
      signUp: async () => ({ data: { user: { id: 'uid_ana' } }, error: null }),
      signIn: signInOk,
      getUser: async () => ({ data: { user: null }, error: { message: 'no hay sesión' } }),
    });
    await expect(vincularCuentaEmpleado(e, 'secreta1', cliente)).rejects.toThrow(/No se pudo leer la cuenta/);
  });
});
