/**
 * Tests de la sesión local del empleado (Lote A5, D9 nuevo).
 *
 * - Sesión del día: se abre con usuario + contraseña verificados contra
 *   el hash guardado (sin internet vale) y caduca a medianoche local.
 * - Bloqueo por intentos: misma política que el PIN del jefe (5 fallos
 *   → bloqueo con espera creciente, tope 15 min), pero POR USUARIO.
 * - Acceso: revocado, credencial caducada y empleado sin clave no entran.
 * - Vínculo con la cuenta: vinculada / pendiente / sin-cuenta.
 * - Login directo (rediseño 2026-12-07): `entrarEmpleadoNube` entra
 *   con el correo derivado solo del usuario y comprueba la tienda;
 *   `crearCuentaEmpleadoNube` crea la cuenta (la crea el jefe, con
 *   cliente secundario + membresía) y `cambiarClaveEmpleadoNube`
 *   cambia su contraseña. El cliente Supabase es falso.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buscarEmpleadoPorUsuario,
  cambiarClaveEmpleadoNube,
  cerrarSesionLocal,
  crearCuentaEmpleadoNube,
  empleadoBloqueado,
  entrarEmpleadoNube,
  esErrorSinConexion,
  esErrorSinMembresia,
  esErrorUsuarioEnUso,
  estadoBloqueoEmpleado,
  finDelDiaMs,
  iniciarSesionLocal,
  intentosEmpleadoRestantes,
  mensajeErrorAcceso,
  msRestantesBloqueoEmpleado,
  sesionGuardada,
  sesionVigente,
  textoDuracionSesionEmpleado,
  textoVinculo,
  vinculoCuentaDe,
} from '../src/services/sesionEmpleado';
import { prepararEmpleadoNuevo } from '../src/services/empleados';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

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

  it('con dos filas del mismo usuario (cambio de PIN), prefiere la activa aunque la revocada salga antes', async () => {
    const vieja = await empleadoConAcceso();
    const { prepararCambioPin } = await import('../src/services/empleados');
    const { revocado, nuevo } = await prepararCambioPin(vieja, '9999');
    // En orden de PK la vieja sale antes (genId ordenable por tiempo).
    expect(buscarEmpleadoPorUsuario([revocado, nuevo], 'ana')?.id).toBe(nuevo.id);
    expect(buscarEmpleadoPorUsuario([revocado, nuevo], 'ana')?.activo).toBe(true);
    // Sin fila activa, devuelve la revocada: el login falla con «revocado».
    expect(buscarEmpleadoPorUsuario([revocado], 'ana')?.id).toBe(revocado.id);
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
  // 7 derivaciones PBKDF2 seguidas: lento por diseño; 60 s para no flakear bajo carga.
  it('5 fallos bloquean 1 min; el 6.º bloquea 2 min; un acierto limpia', { timeout: 60_000 }, async () => {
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

  // 6 derivaciones PBKDF2 seguidas: lento por diseño; 60 s para no flakear bajo carga.
  it('el bloqueo es por usuario: los fallos de uno no bloquean a otro', { timeout: 60_000 }, async () => {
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

  it('con credencial indefinida entra sin internet pasados 7 días (nunca caduca)', async () => {
    const indefinido = await empleadoConAcceso({ credencialIndefinida: true });
    expect(indefinido.caducidadCredencial).toBeNull();
    // 30 días después de creada: la sesión del día abre igual.
    const treintaDiasDespues = new Date('2027-01-06T15:30:00.000Z').getTime();
    const r = await iniciarSesionLocal(indefinido, 'secreta1', treintaDiasDespues);
    expect(r.ok).toBe(true);
  });

  it('el texto de duración distingue la credencial indefinida de la de 7 días', () => {
    expect(textoDuracionSesionEmpleado()).toMatch(/7 días/);
    expect(textoDuracionSesionEmpleado(true)).toMatch(/no caduca/);
    expect(textoDuracionSesionEmpleado(true)).toMatch(/dura el día/);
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

describe('entrarEmpleadoNube (login directo, cliente falso)', () => {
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

  it('entra con el correo derivado SOLO del usuario y devuelve la tienda', async () => {
    const cliente = clienteFalso({ signIn: signInOk, rpc: tiendaOk });
    const r = await entrarEmpleadoNube('ANA', 'secreta1', cliente);
    expect(r).toEqual({ correo: 'ana@empleados.tienda', tiendaId: 'tienda_1' });
    expect(cliente.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@empleados.tienda',
      password: 'secreta1',
    });
    expect(cliente.rpc).toHaveBeenCalledWith('mi_rol');
    expect(cliente.rpc).toHaveBeenCalledWith('mi_tienda');
  });

  it('credenciales incorrectas: error en español, sin código de red ni de membresía', async () => {
    const cliente = clienteFalso({
      signIn: async () => ({
        data: { user: null },
        error: { message: 'Invalid login credentials', code: 'invalid_credentials' },
      }),
      rpc: tiendaOk,
    });
    await expect(entrarEmpleadoNube('ana', 'mala99', cliente)).rejects.toThrow(/incorrectos/);
    expect(cliente.rpc).not.toHaveBeenCalled();
  });

  it('sin internet el error lleva código sin-conexion', async () => {
    const cliente = clienteFalso({
      signIn: async () => {
        throw new TypeError('Failed to fetch');
      },
      rpc: tiendaOk,
    });
    const err = await entrarEmpleadoNube('ana', 'secreta1', cliente).catch((e) => e);
    expect(esErrorSinConexion(err)).toBe(true);
    expect(err.message).toMatch(/Sin conexión/);
  });

  it('cuenta sin tienda: error con código sin-membresia', async () => {
    const cliente = clienteFalso({
      signIn: signInOk,
      rpc: async (fn) => (fn === 'mi_rol' ? { data: 'jefe', error: null } : { data: null, error: null }),
    });
    const err = await entrarEmpleadoNube('ana', 'secreta1', cliente).catch((e) => e);
    expect(esErrorSinMembresia(err)).toBe(true);
    expect(err.message).toMatch(/no está unida a ninguna tienda/);
  });

  it('cuenta revocada: mi_tienda devuelve el uid propio pero mi_rol dice jefe → sin-membresia', async () => {
    // R6 E1: `mi_tienda()` nunca es null (coalesce a uid en `tienda_de`),
    // así que el chequeo viejo no cazaba la revocación. Con `mi_rol()`
    // en 'jefe' la cuenta no entra aunque `mi_tienda()` devuelva su uid.
    const cliente = clienteFalso({
      signIn: signInOk,
      rpc: async (fn) => (fn === 'mi_rol' ? { data: 'jefe', error: null } : { data: 'uid_ana', error: null }),
    });
    const err = await entrarEmpleadoNube('ana', 'secreta1', cliente).catch((e) => e);
    expect(esErrorSinMembresia(err)).toBe(true);
    expect(cliente.rpc).toHaveBeenCalledWith('mi_rol');
    expect(cliente.rpc).not.toHaveBeenCalledWith('mi_tienda');
  });

  it('sin usuario o sin contraseña no se intenta nada', async () => {
    const cliente = clienteFalso({ signIn: signInOk, rpc: tiendaOk });
    await expect(entrarEmpleadoNube('', 'secreta1', cliente)).rejects.toThrow(/usuario/);
    await expect(entrarEmpleadoNube('ana', '', cliente)).rejects.toThrow(/contraseña/);
    expect(cliente.auth.signInWithPassword).not.toHaveBeenCalled();
  });
});

describe('crearCuentaEmpleadoNube (la crea el jefe, clientes falsos)', () => {
  function clienteAltaFalso({ signUp, signIn, getUser, updateUser, rpc }) {
    return {
      auth: {
        signUp: vi.fn(signUp),
        signInWithPassword: vi.fn(signIn),
        getUser: vi.fn(getUser),
        updateUser: vi.fn(updateUser ?? (async () => ({ data: {}, error: null }))),
        signOut: vi.fn(async () => ({})),
      },
      // Consentimiento de membresía (#27): la cuenta del empleado, con
      // su sesión secundaria, consiente unirse a la tienda del jefe.
      rpc: vi.fn(rpc ?? (async () => ({ data: null, error: null }))),
    };
  }

  function clientePrincipalFalso({ rpc }) {
    return {
      // El jefe: su uid es la tienda a la que el empleado consiente unirse.
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'uid_jefe' } }, error: null })) },
      rpc: vi.fn(rpc),
    };
  }

  const getUserOk = async () => ({ data: { user: { id: 'uid_ana' } }, error: null });
  const signInOk = async ({ email }) => ({
    data: { user: { id: 'uid_ana', email }, session: { user: { email } } },
    error: null,
  });
  const rpcOk = async () => ({ data: null, error: null });

  it('primera vez: signUp con el correo derivado y membresía en la tienda del jefe', async () => {
    const alta = clienteAltaFalso({
      signUp: async ({ email }) => ({ data: { user: { id: 'uid_ana', email } }, error: null }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({ rpc: rpcOk });
    const r = await crearCuentaEmpleadoNube('ANA', 'secreta1', alta, principal);
    expect(r).toEqual({ correo: 'ana@empleados.tienda', authUserId: 'uid_ana' });
    expect(alta.auth.signUp).toHaveBeenCalledWith({ email: 'ana@empleados.tienda', password: 'secreta1' });
    expect(alta.auth.signInWithPassword).not.toHaveBeenCalled();
    // Primero el empleado consiente (su sesión) y después el jefe lo añade.
    expect(alta.rpc).toHaveBeenCalledWith('consentir_membresia', { tienda: 'uid_jefe' });
    expect(principal.rpc).toHaveBeenCalledWith('agregar_miembro', { miembro: 'uid_ana' });
    // La sesión del cliente secundario se cierra siempre.
    expect(alta.auth.signOut).toHaveBeenCalled();
  });

  it('cuenta ya existe: signIn con la misma contraseña y se sigue (reintento idempotente)', async () => {
    const alta = clienteAltaFalso({
      signUp: async () => ({
        data: { user: null },
        error: { message: 'User already registered', code: 'user_already_exists' },
      }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({ rpc: rpcOk });
    const r = await crearCuentaEmpleadoNube('ana', 'secreta1', alta, principal);
    expect(r.authUserId).toBe('uid_ana');
    expect(alta.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@empleados.tienda',
      password: 'secreta1',
    });
    expect(principal.rpc).toHaveBeenCalledWith('agregar_miembro', { miembro: 'uid_ana' });
  });

  it('cuenta ya existe pero la contraseña no coincide: usuario en uso', async () => {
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
    const err = await crearCuentaEmpleadoNube('ana', 'otra99', alta, principal).catch((e) => e);
    expect(esErrorUsuarioEnUso(err)).toBe(true);
    expect(err.message).toMatch(/ya está en uso/);
    expect(principal.rpc).not.toHaveBeenCalled();
  });

  it('membresía ya activa (miembro-ya-activo) se toma como éxito', async () => {
    const alta = clienteAltaFalso({
      signUp: async ({ email }) => ({ data: { user: { id: 'uid_ana', email } }, error: null }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({
      rpc: async () => ({ data: null, error: { message: 'miembro-ya-activo' } }),
    });
    const r = await crearCuentaEmpleadoNube('ana', 'secreta1', alta, principal);
    expect(r.authUserId).toBe('uid_ana');
  });

  it('miembro de otra tienda: usuario en uso', async () => {
    const alta = clienteAltaFalso({
      signUp: async ({ email }) => ({ data: { user: { id: 'uid_ana', email } }, error: null }),
      signIn: signInOk,
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({
      rpc: async () => ({ data: null, error: { message: 'miembro-en-otra-tienda' } }),
    });
    const err = await crearCuentaEmpleadoNube('ana', 'secreta1', alta, principal).catch((e) => e);
    expect(esErrorUsuarioEnUso(err)).toBe(true);
  });

  it('sin internet el error lleva código sin-conexion y se cierra la sesión secundaria', async () => {
    const alta = clienteAltaFalso({
      signUp: async () => {
        throw new TypeError('Failed to fetch');
      },
      signIn: signInOk,
      getUser: getUserOk,
    });
    const principal = clientePrincipalFalso({ rpc: rpcOk });
    const err = await crearCuentaEmpleadoNube('ana', 'secreta1', alta, principal).catch((e) => e);
    expect(esErrorSinConexion(err)).toBe(true);
    expect(alta.auth.signOut).toHaveBeenCalled();
  });

  it('si no se puede leer la cuenta tras crearla, falla sin dejar vínculo a medias', async () => {
    const alta = clienteAltaFalso({
      signUp: async () => ({ data: { user: { id: 'uid_ana' } }, error: null }),
      signIn: signInOk,
      getUser: async () => ({ data: { user: null }, error: { message: 'no hay sesión' } }),
    });
    const principal = clientePrincipalFalso({ rpc: rpcOk });
    await expect(crearCuentaEmpleadoNube('ana', 'secreta1', alta, principal)).rejects.toThrow(
      /No se pudo leer la cuenta/
    );
    expect(principal.rpc).not.toHaveBeenCalled();
  });
});

describe('cambiarClaveEmpleadoNube (la cambia el jefe, cliente falso)', () => {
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

  it('entra con la actual y cambia la contraseña; la sesión secundaria se cierra', async () => {
    const alta = clienteAltaFalso({
      signIn: signInOk,
      updateUser: async () => ({ data: { user: { id: 'uid_ana' } }, error: null }),
    });
    const r = await cambiarClaveEmpleadoNube('ana', 'secreta1', 'nueva999', alta);
    expect(r).toEqual({ correo: 'ana@empleados.tienda' });
    expect(alta.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@empleados.tienda',
      password: 'secreta1',
    });
    expect(alta.auth.updateUser).toHaveBeenCalledWith({ password: 'nueva999' });
    expect(alta.auth.signOut).toHaveBeenCalled();
  });

  it('contraseña actual incorrecta: error claro y no se cambia nada', async () => {
    const alta = clienteAltaFalso({
      signIn: async () => ({
        data: { user: null },
        error: { message: 'Invalid login credentials', code: 'invalid_credentials' },
      }),
      updateUser: async () => ({ data: {}, error: null }),
    });
    await expect(cambiarClaveEmpleadoNube('ana', 'mala99', 'nueva999', alta)).rejects.toThrow(/actual no es correcta/);
    expect(alta.auth.updateUser).not.toHaveBeenCalled();
  });

  it('sin contraseña actual no se intenta nada', async () => {
    const alta = clienteAltaFalso({ signIn: signInOk, updateUser: async () => ({ data: {}, error: null }) });
    await expect(cambiarClaveEmpleadoNube('ana', '', 'nueva999', alta)).rejects.toThrow(/actual/);
    expect(alta.auth.signInWithPassword).not.toHaveBeenCalled();
  });
});
