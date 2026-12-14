/**
 * Tests del servicio de empleados (Lote A4, reglas puras).
 *
 * - Validación: nombre, PIN de exactamente 4 dígitos, usuario y
 *   contraseña (D9 nuevo, Lote A5; el correo/clave temporal del D9
 *   viejo quedó eliminado).
 * - Crear: el PIN se hashea con PBKDF2 (nunca en claro) y la credencial
 *   caduca a los 7 días.
 * - Revocar / cambiar PIN (= revocar y volver a crear) / renovar
 *   credencial / caducidad y aviso de «por caducar».
 * - Invitación: código de 6 dígitos y texto `TP-INV-<empleado>-<código>`
 *   con ida y vuelta (parseo); no se confunde con el código de enlace
 *   WebRTC (`TP1…`).
 * - Solicitudes: pendiente = membresía inactiva + empleado activo.
 * - Camino, último contacto y «revocación pendiente de entrega».
 * - Permisos (mapa a mano, 2 roles): solo el jefe gestiona Equipo.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  NOMBRE_EMPLEADO_MAX,
  aprobarSolicitud,
  asignarAccesoEmpleado,
  cambiarClaveEmpleado,
  cambiarValidezCredencial,
  caminoEmpleado,
  correoDeUsuarioEmpleado,
  credencialPorCaducar,
  dispositivosDeEmpleado,
  esCodigoInvitacion,
  esSolicitudPendiente,
  formatearUltimoContacto,
  generarCodigoInvitacion,
  normalizarUsuarioEmpleado,
  nuevaCaducidad,
  parsearTextoInvitacion,
  prepararCambioPin,
  prepararEmpleadoNuevo,
  puede,
  puedeVerEquipo,
  renovarCredencial,
  revocarEmpleado,
  revocacionPendienteDeEntrega,
  textoCamino,
  textoInvitacion,
  ultimoContactoEmpleado,
  usuarioDeCorreoEmpleado,
  usuarioEnUso,
  validarClaveEmpleado,
  validarNombreEmpleado,
  validarPinEmpleado,
  validarUsuarioEmpleado,
} from '../src/services/empleados';
import { credencialCaducada, credencialIndefinida, esEmpleadoActivo } from '../src/types/empleado';
import { verificarPin } from '../src/services/pin';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const AHORA = new Date('2026-12-07T12:00:00.000Z');

function empleadoBase(over = {}) {
  return {
    id: 'emp_1',
    nombre: 'Ana',
    pinHash: 'pbkdf2$600000$AAAAAAAAAAAAAAAAAAAAAA==$BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
    activo: true,
    fechaRevocacion: null,
    caducidadCredencial: new Date('2026-12-14T12:00:00.000Z').toISOString(),
    ...over,
  };
}

describe('validación de los datos del jefe', () => {
  it('nombre vacío o solo espacios no vale; se normalizan los espacios', () => {
    expect(validarNombreEmpleado('').ok).toBe(false);
    expect(validarNombreEmpleado('   ').ok).toBe(false);
    expect(validarNombreEmpleado('Ana Pérez').ok).toBe(true);
    expect(validarNombreEmpleado('x'.repeat(NOMBRE_EMPLEADO_MAX + 1)).ok).toBe(false);
  });

  it('el PIN del empleado es exactamente 4 dígitos', () => {
    expect(validarPinEmpleado('1234').ok).toBe(true);
    expect(validarPinEmpleado('123').ok).toBe(false);
    expect(validarPinEmpleado('12345').ok).toBe(false);
    expect(validarPinEmpleado('12a4').ok).toBe(false);
    expect(validarPinEmpleado('').ok).toBe(false);
  });

  it('el usuario es único por tienda, en minúsculas y con caracteres válidos', () => {
    expect(validarUsuarioEmpleado('ana').ok).toBe(true);
    expect(validarUsuarioEmpleado('Ana-1_x').ok).toBe(true);
    expect(validarUsuarioEmpleado('AN').ok).toBe(false);
    expect(validarUsuarioEmpleado('an').ok).toBe(false);
    expect(validarUsuarioEmpleado('ana!').ok).toBe(false);
    expect(validarUsuarioEmpleado('.ana').ok).toBe(false);
    expect(validarUsuarioEmpleado('ana.').ok).toBe(false);
    expect(normalizarUsuarioEmpleado('  ANA  ')).toBe('ana');
    expect(usuarioEnUso('ANA', [empleadoBase({ usuario: 'ana' })])).toBe(true);
    expect(usuarioEnUso('luis', [empleadoBase({ usuario: 'ana' })])).toBe(false);
    expect(usuarioEnUso('ana', [empleadoBase({ usuario: 'ana', id: 'emp_1' })], 'emp_1')).toBe(false);
    expect(usuarioEnUso('ana', [empleadoBase({ usuario: 'ana', activo: false })])).toBe(false);
  });

  it('la contraseña tiene mínimo 8 caracteres, con letra y número, y máximo 128', () => {
    expect(validarClaveEmpleado('secreta1').ok).toBe(true);
    expect(validarClaveEmpleado('abcdef').ok).toBe(false);
    expect(validarClaveEmpleado('12345678').ok).toBe(false);
    expect(validarClaveEmpleado('abc123').ok).toBe(false);
    expect(validarClaveEmpleado('abc').ok).toBe(false);
    expect(validarClaveEmpleado('').ok).toBe(false);
    expect(validarClaveEmpleado('x'.repeat(129)).ok).toBe(false);
  });
});

describe('crear empleado', () => {
  it('hashea el PIN (nunca en claro), queda activo y caduca a los 7 días', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: '  Ana   Pérez ', pin: '1234' }, AHORA);
    expect(e.nombre).toBe('Ana Pérez');
    expect(e.pinHash).not.toContain('1234');
    expect(e.activo).toBe(true);
    expect(e.caducidadCredencial).toBe('2026-12-14T12:00:00.000Z');
    expect(await verificarPin('1234', e.pinHash)).toBe(true);
    expect(await verificarPin('4321', e.pinHash)).toBe(false);
  });

  it('rechaza nombre vacío y PIN que no sea de 4 dígitos', async () => {
    await expect(prepararEmpleadoNuevo({ nombre: '', pin: '1234' }, AHORA)).rejects.toThrow();
    await expect(prepararEmpleadoNuevo({ nombre: 'Ana', pin: '12' }, AHORA)).rejects.toThrow();
  });

  it('con usuario y contraseña: hashea la clave y el correo es solo el usuario', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234', usuario: 'ANA', clave: 'secreta1' }, AHORA);
    expect(e.usuario).toBe('ana');
    expect(e.claveHash).toBeTruthy();
    expect(e.claveHash).not.toContain('secreta1');
    expect(await verificarPin('secreta1', e.claveHash)).toBe(true);
    // Rediseño login directo 2026-12-07: sin cuentaId, el correo es solo el usuario.
    expect(e.cuentaId).toBeUndefined();
    expect(correoDeUsuarioEmpleado(e.usuario)).toBe('ana@empleados.tienda');
    expect(usuarioDeCorreoEmpleado('ana@empleados.tienda')).toEqual({ usuario: 'ana', sufijo: '' });
    expect(usuarioDeCorreoEmpleado('ana@correo.com')).toBeNull();
  });

  it('con credencial indefinida nace con caducidad null y nunca caduca', async () => {
    const e = await prepararEmpleadoNuevo(
      { nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1', credencialIndefinida: true },
      AHORA
    );
    expect(e.caducidadCredencial).toBeNull();
    expect(credencialIndefinida(e)).toBe(true);
    // Ni 30 días después caduca ni deja de vender.
    const muchoDespues = new Date('2027-01-06T12:00:00.000Z').getTime();
    expect(credencialCaducada(e, muchoDespues)).toBe(false);
    expect(esEmpleadoActivo(e, muchoDespues)).toBe(true);
    expect(credencialPorCaducar(e, muchoDespues)).toBe(false);
  });

  it('usuario sin contraseña (o al revés) no vale; sin los dos queda solo local', async () => {
    await expect(prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234', usuario: 'ana' }, AHORA)).rejects.toThrow();
    await expect(prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234', clave: 'secreta1' }, AHORA)).rejects.toThrow();
    await expect(
      prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'abc' }, AHORA)
    ).rejects.toThrow();
    const sinAcceso = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234' }, AHORA);
    expect(sinAcceso.usuario).toBeUndefined();
    expect(sinAcceso.claveHash).toBeUndefined();
  });
});

describe('correo derivado del usuario', () => {
  it('la regla es <usuario>@empleados.tienda (rediseño login directo 2026-12-07)', () => {
    expect(correoDeUsuarioEmpleado('Ana')).toBe('ana@empleados.tienda');
    expect(correoDeUsuarioEmpleado('  ANA  ')).toBe('ana@empleados.tienda');
    expect(correoDeUsuarioEmpleado('ana.maria')).toBe('ana.maria@empleados.tienda');
  });

  it('el formato viejo <usuario>.<cuentaId>@empleados.tienda se sigue leyendo', () => {
    expect(usuarioDeCorreoEmpleado('ana.ab12cd34@empleados.tienda')).toEqual({
      usuario: 'ana',
      sufijo: 'ab12cd34',
    });
    expect(usuarioDeCorreoEmpleado('ana@empleados.tienda')).toEqual({ usuario: 'ana', sufijo: '' });
    expect(usuarioDeCorreoEmpleado('ana@correo.com')).toBeNull();
    expect(usuarioDeCorreoEmpleado('.ana@empleados.tienda')).toBeNull();
    expect(usuarioDeCorreoEmpleado('ana.@empleados.tienda')).toBeNull();
  });
});

describe('cambiar PIN conserva el acceso; cambiar clave y dar acceso', () => {
  it('cambiar el PIN conserva usuario y hash de clave; el correo (solo el usuario) no cambia', async () => {
    const viejo = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' }, AHORA);
    const { nuevo } = await prepararCambioPin(viejo, '9999', AHORA);
    expect(nuevo.usuario).toBe('ana');
    expect(nuevo.claveHash).toBe(viejo.claveHash);
    expect(await verificarPin('secreta1', nuevo.claveHash)).toBe(true);
    expect(correoDeUsuarioEmpleado(nuevo.usuario)).toBe('ana@empleados.tienda');
  });

  it('cambiar el PIN conserva la validez: indefinida sigue indefinida, con fecha sigue a 7 días', async () => {
    const viejoIndefinido = await prepararEmpleadoNuevo(
      { nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1', credencialIndefinida: true },
      AHORA
    );
    const { nuevo: nuevoIndefinido } = await prepararCambioPin(viejoIndefinido, '9999', AHORA);
    expect(nuevoIndefinido.caducidadCredencial).toBeNull();
    const viejoFechado = await prepararEmpleadoNuevo(
      { nombre: 'Luis', pin: '1234', usuario: 'luis', clave: 'secreta1' },
      AHORA
    );
    const { nuevo: nuevoFechado } = await prepararCambioPin(viejoFechado, '9999', AHORA);
    expect(nuevoFechado.caducidadCredencial).toBe('2026-12-14T12:00:00.000Z');
  });

  it('cambiar la clave es la misma fila con otro hash', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' }, AHORA);
    const actualizado = await cambiarClaveEmpleado(e, 'nueva999');
    expect(actualizado.id).toBe(e.id);
    expect(actualizado.usuario).toBe('ana');
    expect(await verificarPin('nueva999', actualizado.claveHash)).toBe(true);
    expect(await verificarPin('secreta1', actualizado.claveHash)).toBe(false);
    await expect(cambiarClaveEmpleado(e, 'abc')).rejects.toThrow();
    await expect(cambiarClaveEmpleado(empleadoBase(), 'nueva999')).rejects.toThrow(/no tiene usuario/);
  });

  it('dar acceso a un empleado sin usuario le pone usuario y hash', async () => {
    const e = await prepararEmpleadoNuevo({ nombre: 'Luis', pin: '4321' }, AHORA);
    const actualizado = await asignarAccesoEmpleado(e, 'Luis', 'secreta99');
    expect(actualizado.usuario).toBe('luis');
    expect(await verificarPin('secreta99', actualizado.claveHash)).toBe(true);
    expect(correoDeUsuarioEmpleado(actualizado.usuario)).toBe('luis@empleados.tienda');
    const conAcceso = await prepararEmpleadoNuevo(
      { nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' },
      AHORA
    );
    await expect(asignarAccesoEmpleado(conAcceso, 'ana2', 'secreta99')).rejects.toThrow(/ya tiene usuario/);
  });
});

describe('revocar y cambiar PIN', () => {
  it('revocar pone activo=false y fecha de revocación; revocar dos veces no cambia nada', () => {
    const e = empleadoBase();
    const r = revocarEmpleado(e, AHORA);
    expect(r.activo).toBe(false);
    expect(r.fechaRevocacion).toBe('2026-12-07T12:00:00.000Z');
    expect(revocarEmpleado(r, new Date('2026-12-08T00:00:00.000Z'))).toBe(r);
  });

  it('cambiar el PIN revoca al viejo y crea uno nuevo con el mismo nombre', async () => {
    const viejo = empleadoBase();
    const { revocado, nuevo } = await prepararCambioPin(viejo, '9999', AHORA);
    expect(revocado.activo).toBe(false);
    expect(revocado.nombre).toBe('Ana');
    expect(nuevo.activo).toBe(true);
    expect(nuevo.nombre).toBe('Ana');
    expect(nuevo.id).not.toBe(viejo.id);
    expect(await verificarPin('9999', nuevo.pinHash)).toBe(true);
    expect(await verificarPin('1234', nuevo.pinHash)).toBe(false);
    expect(nuevo.caducidadCredencial).toBe('2026-12-14T12:00:00.000Z');
  });

  it('no se cambia el PIN de un empleado revocado', async () => {
    const revocado = empleadoBase({ activo: false, fechaRevocacion: '2026-12-07T12:00:00.000Z' });
    await expect(prepararCambioPin(revocado, '9999', AHORA)).rejects.toThrow(/revocado/);
  });
});

describe('caducidad de la credencial (7 días)', () => {
  it('sin caducidad no caduca; caducada no vende aunque siga activo', () => {
    const sinCaducidad = empleadoBase({ caducidadCredencial: null });
    expect(credencialCaducada(sinCaducidad, AHORA.getTime())).toBe(false);
    const caducado = empleadoBase({ caducidadCredencial: '2026-12-07T11:00:00.000Z' });
    expect(credencialCaducada(caducado, AHORA.getTime())).toBe(true);
    expect(esEmpleadoActivo(caducado, AHORA.getTime())).toBe(false);
    const vigente = empleadoBase();
    expect(esEmpleadoActivo(vigente, AHORA.getTime())).toBe(true);
  });

  it('renovar pone 7 días más desde ahora', () => {
    const e = empleadoBase({ caducidadCredencial: '2026-12-07T11:00:00.000Z' });
    expect(renovarCredencial(e, AHORA).caducidadCredencial).toBe('2026-12-14T12:00:00.000Z');
    expect(nuevaCaducidad(AHORA)).toBe('2026-12-14T12:00:00.000Z');
  });

  it('renovar NO le pone fecha a una credencial indefinida (sigue null)', () => {
    const e = empleadoBase({ caducidadCredencial: null });
    const renovado = renovarCredencial(e, new Date('2027-01-06T12:00:00.000Z'));
    expect(renovado.caducidadCredencial).toBeNull();
    expect(renovado).toBe(e);
  });

  it('cambiar la validez: con fecha pasa a indefinida y al revés pone 7 días desde ahora', () => {
    const conFecha = empleadoBase();
    expect(cambiarValidezCredencial(conFecha, true, AHORA).caducidadCredencial).toBeNull();
    const indefinida = empleadoBase({ caducidadCredencial: null });
    expect(cambiarValidezCredencial(indefinida, false, AHORA).caducidadCredencial).toBe('2026-12-14T12:00:00.000Z');
    expect(cambiarValidezCredencial(indefinida, true, AHORA).caducidadCredencial).toBeNull();
  });

  it('avisa cuando queda ≤ 1 día, pero no si ya caducó o está revocado', () => {
    const porCaducar = empleadoBase({ caducidadCredencial: '2026-12-08T11:00:00.000Z' });
    expect(credencialPorCaducar(porCaducar, AHORA.getTime())).toBe(true);
    expect(credencialPorCaducar(empleadoBase(), AHORA.getTime())).toBe(false);
    const caducado = empleadoBase({ caducidadCredencial: '2026-12-07T11:00:00.000Z' });
    expect(credencialPorCaducar(caducado, AHORA.getTime())).toBe(false);
    const revocado = empleadoBase({ activo: false, caducidadCredencial: '2026-12-08T11:00:00.000Z' });
    expect(credencialPorCaducar(revocado, AHORA.getTime())).toBe(false);
  });
});

describe('código de invitación', () => {
  it('siempre son 6 dígitos y el primero nunca es 0', () => {
    for (let i = 0; i < 200; i++) {
      const codigo = generarCodigoInvitacion();
      expect(esCodigoInvitacion(codigo)).toBe(true);
      expect(codigo[0]).not.toBe('0');
    }
    expect(generarCodigoInvitacion(() => 0)).toBe('100000');
    expect(generarCodigoInvitacion(() => 0.999999)).toBe('999999');
    expect(esCodigoInvitacion('12345')).toBe(false);
    expect(esCodigoInvitacion('1234567')).toBe(false);
    expect(esCodigoInvitacion('12a456')).toBe(false);
  });

  it('el texto de invitación va y vuelve; no se confunde con el código WebRTC', () => {
    const texto = textoInvitacion('emp_abc', '482913');
    expect(texto).toBe('TP-INV-emp_abc-482913');
    expect(parsearTextoInvitacion(texto)).toEqual({ empleadoId: 'emp_abc', codigo: '482913' });
    expect(parsearTextoInvitacion('TP1CUOABCDEF')).toBeNull();
    expect(parsearTextoInvitacion('hola')).toBeNull();
    expect(parsearTextoInvitacion('TP-INV-emp_abc-12345')).toBeNull();
    expect(parsearTextoInvitacion('')).toBeNull();
  });
});

describe('solicitudes pendientes', () => {
  const miembroPendiente = {
    id: 'mie_1',
    empleadoId: 'emp_1',
    authUserId: 'uid_ana',
    rol: 'empleado',
    activo: false,
    fechaAlta: '2026-12-07T10:00:00.000Z',
  };

  it('pendiente = membresía inactiva + empleado activo; revocado no es solicitud', () => {
    expect(esSolicitudPendiente(miembroPendiente, empleadoBase())).toBe(true);
    expect(esSolicitudPendiente({ ...miembroPendiente, activo: true }, empleadoBase())).toBe(false);
    expect(esSolicitudPendiente(miembroPendiente, empleadoBase({ activo: false }))).toBe(false);
    expect(esSolicitudPendiente(miembroPendiente, undefined)).toBe(false);
  });

  it('aprobar activa la membresía y pone fechaAlta en la aprobación', () => {
    const aprobado = aprobarSolicitud(miembroPendiente, AHORA);
    expect(aprobado.activo).toBe(true);
    expect(aprobado.fechaAlta).toBe('2026-12-07T12:00:00.000Z');
    expect(aprobado.authUserId).toBe('uid_ana');
  });
});

describe('camino y último contacto', () => {
  const dispositivos = [
    {
      id: 'dev_1',
      nombre: 'Teléfono de Ana',
      rol: 'empleado',
      empleadoId: 'emp_1',
      ultimaVezVisto: '2026-12-07T11:30:00.000Z',
    },
    {
      id: 'dev_2',
      nombre: 'Teléfono del jefe',
      rol: 'jefe',
      empleadoId: null,
      ultimaVezVisto: '2026-12-07T11:59:00.000Z',
    },
  ];

  it('camino: nube con cuenta, local con membresía sin cuenta, sin-vincular sin nada', () => {
    const conCuenta = {
      id: 'm1',
      empleadoId: 'emp_1',
      authUserId: 'uid_ana',
      rol: 'empleado',
      activo: true,
      fechaAlta: '2026-12-01T00:00:00.000Z',
    };
    const sinCuenta = { ...conCuenta, authUserId: null };
    expect(caminoEmpleado(empleadoBase(), conCuenta)).toBe('nube');
    expect(caminoEmpleado(empleadoBase(), sinCuenta)).toBe('local');
    expect(caminoEmpleado(empleadoBase(), undefined)).toBe('sin-vincular');
    expect(textoCamino('nube')).toBe('Por nube');
    expect(textoCamino('local')).toBe('Local');
    expect(textoCamino('sin-vincular')).toBe('Sin vincular');
  });

  it('último contacto: solo cuentan los teléfonos del empleado', () => {
    expect(dispositivosDeEmpleado('emp_1', dispositivos)).toHaveLength(1);
    expect(ultimoContactoEmpleado('emp_1', dispositivos)).toBe('2026-12-07T11:30:00.000Z');
    expect(ultimoContactoEmpleado('emp_otro', dispositivos)).toBeNull();
  });

  it('formato de último contacto: «hace…», «Nunca» y futuro = «Ahora mismo»', () => {
    expect(formatearUltimoContacto(null)).toBe('Nunca');
    expect(formatearUltimoContacto('no-fecha')).toBe('Nunca');
    expect(formatearUltimoContacto('2026-12-07T11:59:00.000Z', AHORA.getTime())).toMatch(/hace/);
    expect(formatearUltimoContacto('2026-12-08T12:00:00.000Z', AHORA.getTime())).toBe('Ahora mismo');
  });

  it('revocación pendiente de entrega: teléfono no visto desde la revocación', () => {
    const revocado = empleadoBase({ activo: false, fechaRevocacion: '2026-12-07T11:00:00.000Z' });
    // dev_1 se vio a las 11:30, después de revocar a las 11:00: entregada.
    expect(revocacionPendienteDeEntrega(revocado, dispositivos)).toBe(false);
    // Revocada a las 11:45: dev_1 (11:30) aún no la recibió.
    const revocadoTarde = empleadoBase({ activo: false, fechaRevocacion: '2026-12-07T11:45:00.000Z' });
    expect(revocacionPendienteDeEntrega(revocadoTarde, dispositivos)).toBe(true);
    // Sin teléfonos vinculados no hay nada que entregar.
    expect(revocacionPendienteDeEntrega(revocadoTarde, [])).toBe(false);
    // Activo nunca está pendiente.
    expect(revocacionPendienteDeEntrega(empleadoBase(), dispositivos)).toBe(false);
  });
});

describe('permisos (mapa a mano, 2 roles)', () => {
  it('solo el jefe gestiona y ve Equipo; el empleado solo vende', () => {
    expect(puede('jefe', 'gestionar-equipo')).toBe(true);
    expect(puedeVerEquipo('jefe')).toBe(true);
    expect(puede('empleado', 'gestionar-equipo')).toBe(false);
    expect(puedeVerEquipo('empleado')).toBe(false);
    expect(puede('empleado', 'vender')).toBe(true);
    expect(puede('jefe', 'vender')).toBe(true);
  });
});
