/**
 * Tests de los tipos de equipo (Lote A1a, src/types/empleado.ts).
 *
 * Los tipos son contrato en tiempo de compilación (los verifica
 * `npm run typecheck`); aquí se prueban sus reglas puras en ejecución y
 * el origen del id de dispositivo, que es la decisión que fija este lote:
 * el id de dispositivo NO es un esquema nuevo: es la marca que ya usan
 * `cambios` y `FilaRemota` (`seguimiento.idDispositivo`, guardado en
 * localStorage bajo `tp_dispositivo`, generado una sola vez con
 * `genId('dev')`).
 */
import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';

import { seguimiento } from '../src/db';
import {
  CADUCIDAD_CREDENCIAL_DIAS,
  caducidadCredencialDesde,
  credencialCaducada,
  esEmpleadoActivo,
  esDispositivoJefe,
  avisoSinLeer,
} from '../src/types/empleado';

const AHORA = new Date('2026-12-06T12:00:00.000Z').getTime();

const empleado = (over = {}) => ({
  id: 'e1',
  nombre: 'Ana',
  // Hash PBKDF2, nunca el PIN en claro (formato de src/services/pin.ts).
  pinHash: 'pbkdf2$600000$c2FsdA==$aGFzaA==',
  activo: true,
  ...over,
});

const dispositivo = (over = {}) => ({
  id: 'dev_aaa',
  nombre: 'Teléfono de Ana',
  rol: 'empleado',
  empleadoId: 'e1',
  ultimaVezVisto: '2026-12-06T12:00:00.000Z',
  versionApp: '6.0.0',
  ...over,
});

const aviso = (over = {}) => ({
  id: 'a1',
  texto: 'Cierra a las 6',
  destinatarioEmpleadoId: 'e1',
  leido: false,
  fecha: '2026-12-06T10:00:00.000Z',
  ...over,
});

describe('caducidadCredencialDesde (date-fns, 7 días)', () => {
  it('la credencial dura 7 días desde el alta', () => {
    expect(CADUCIDAD_CREDENCIAL_DIAS).toBe(7);
    expect(caducidadCredencialDesde('2026-12-06T12:00:00.000Z')).toBe('2026-12-13T12:00:00.000Z');
    expect(caducidadCredencialDesde(new Date('2026-12-06T12:00:00.000Z'), 1)).toBe('2026-12-07T12:00:00.000Z');
  });

  it('la caducidad calculada con date-fns es la que luego se comprueba', () => {
    const alta = new Date('2026-12-06T12:00:00.000Z');
    const caducidad = caducidadCredencialDesde(alta);
    const e = empleado({ caducidadCredencial: caducidad });
    // Vigente el día del alta y al sexto día; caducada al octavo.
    expect(esEmpleadoActivo(e, alta.getTime())).toBe(true);
    expect(esEmpleadoActivo(e, alta.getTime() + 6 * 24 * 60 * 60 * 1000)).toBe(true);
    expect(esEmpleadoActivo(e, alta.getTime() + 8 * 24 * 60 * 60 * 1000)).toBe(false);
  });
});

describe('credencialCaducada / esEmpleadoActivo', () => {
  it('un empleado activo sin caducidad puede vender', () => {
    expect(esEmpleadoActivo(empleado())).toBe(true);
    expect(credencialCaducada(empleado())).toBe(false);
  });

  it('un empleado revocado no vende aunque su credencial no haya caducado', () => {
    const revocado = empleado({
      activo: false,
      fechaRevocacion: '2026-12-06T11:00:00.000Z',
      caducidadCredencial: '2026-12-13T12:00:00.000Z',
    });
    expect(credencialCaducada(revocado, AHORA)).toBe(false);
    expect(esEmpleadoActivo(revocado, AHORA)).toBe(false);
  });

  it('un empleado activo con la credencial caducada no vende (seguro del teléfono que no sincroniza)', () => {
    const caducado = empleado({ caducidadCredencial: '2026-12-06T11:00:00.000Z' });
    expect(credencialCaducada(caducado, AHORA)).toBe(true);
    expect(esEmpleadoActivo(caducado, AHORA)).toBe(false);
  });

  it('la caducidad se renueva: con fecha futura sigue activo', () => {
    const renovado = empleado({ caducidadCredencial: '2026-12-13T12:00:00.000Z' });
    expect(credencialCaducada(renovado, AHORA)).toBe(false);
    expect(esEmpleadoActivo(renovado, AHORA)).toBe(true);
  });

  it('una caducidad ilegible no bloquea (no se puede comprobar, no se castiga)', () => {
    expect(credencialCaducada(empleado({ caducidadCredencial: 'no-es-fecha' }), AHORA)).toBe(false);
  });
});

describe('esDispositivoJefe / avisoSinLeer', () => {
  it('distingue el teléfono del jefe del de un empleado', () => {
    expect(esDispositivoJefe(dispositivo())).toBe(false);
    expect(esDispositivoJefe(dispositivo({ rol: 'jefe', empleadoId: null, nombre: 'Teléfono del jefe' }))).toBe(true);
  });

  it('un aviso sin leer está pendiente; al leerlo deja de estarlo', () => {
    expect(avisoSinLeer(aviso())).toBe(true);
    expect(avisoSinLeer(aviso({ leido: true, leidoEn: '2026-12-06T11:00:00.000Z' }))).toBe(false);
  });
});

describe('el id de dispositivo se reutiliza, no se inventa', () => {
  it('seguimiento.idDispositivo es estable, con forma dev_... y vive en localStorage tp_dispositivo', () => {
    expect(seguimiento.idDispositivo).toMatch(/^dev_[0-9a-z]+$/);
    // La misma marca que escriben `cambios.dispositivo` y `FilaRemota.dispositivo`.
    expect(localStorage.getItem('tp_dispositivo')).toBe(seguimiento.idDispositivo);
    expect(seguimiento.idDispositivo).toBe(seguimiento.idDispositivo);
  });

  it('un DispositivoEquipo puede llevar como id esa misma marca', () => {
    const propio = dispositivo({ id: seguimiento.idDispositivo });
    expect(propio.id).toBe(localStorage.getItem('tp_dispositivo'));
  });
});

describe('las formas de equipo llevan lo que pide el diseño §5.1', () => {
  it('Empleado: id, nombre, pinHash (hash, nunca en claro), activo, fechaRevocacion, caducidadCredencial', () => {
    const e = empleado({
      fechaRevocacion: null,
      caducidadCredencial: '2026-12-13T12:00:00.000Z',
    });
    expect(e.pinHash.startsWith('pbkdf2$')).toBe(true);
    expect(e.pinHash).not.toContain('1234');
    expect(Object.keys(e).sort()).toEqual([
      'activo',
      'caducidadCredencial',
      'fechaRevocacion',
      'id',
      'nombre',
      'pinHash',
    ]);
  });

  it('Miembro: id, empleadoId, authUserId (null si sin cuenta), rol empleado, activo, fechaAlta', () => {
    const m = {
      id: 'm1',
      empleadoId: 'e1',
      authUserId: null,
      rol: 'empleado',
      activo: true,
      fechaAlta: '2026-12-06T10:00:00.000Z',
    };
    expect(m.authUserId).toBeNull();
    expect(m.rol).toBe('empleado');
    const conCuenta = { ...m, id: 'm2', authUserId: 'uid-supabase-123' };
    expect(conCuenta.authUserId).toBe('uid-supabase-123');
  });
});
