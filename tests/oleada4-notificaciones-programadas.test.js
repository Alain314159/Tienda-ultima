/**
 * Oleada 4: notificaciones nativas programadas (arqueo, fiados,
 * stock) con IDs estables, sin depender de push ni de app abierta.
 * El plan es puro; el programador se prueba con mock de
 * LocalNotifications y plataforma nativa simulada.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const schedule = vi.fn(async () => ({}));
const cancel = vi.fn(async () => ({}));
const checkPermissions = vi.fn(async () => ({ display: 'granted' }));
let nativo = true;

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    schedule: (...a) => schedule(...a),
    cancel: (...a) => cancel(...a),
    checkPermissions: (...a) => checkPermissions(...a),
  },
}));
vi.mock('../src/services/platform', () => ({
  esNativo: () => nativo,
}));

import {
  planificarRecordatorios,
  programarRecordatorios,
  cancelarRecordatorios,
  ID_NOTIF_ARQUEO,
  ID_NOTIF_FIADOS,
  ID_NOTIF_STOCK,
  ID_NOTIF_FIADO_PROXIMO,
  ID_NOTIF_FIADOS_2,
  ID_NOTIF_FIADOS_3,
} from '../src/services/notificacionesProgramadas';

const base = {
  horaArqueo: '',
  hayArqueoHoy: false,
  fiadosVencidos: 0,
  proximoVencimientoFiado: null,
  productosStockBajo: 0,
};
const ahora = new Date('2026-12-16T10:00:00');

beforeEach(() => {
  schedule.mockClear();
  cancel.mockClear();
  checkPermissions.mockClear();
  checkPermissions.mockResolvedValue({ display: 'granted' });
  nativo = true;
});

describe('planificarRecordatorios', () => {
  it('sin datos no programa nada', () => {
    expect(planificarRecordatorios(base, ahora)).toEqual([]);
  });

  it('arqueo hoy si la hora no pasó y no hay arqueo', () => {
    const plan = planificarRecordatorios({ ...base, horaArqueo: '18:30' }, ahora);
    expect(plan).toHaveLength(1);
    expect(plan[0].id).toBe(ID_NOTIF_ARQUEO);
    expect(plan[0].at).toEqual(new Date('2026-12-16T18:30:00'));
  });

  it('arqueo mañana si ya hay arqueo hoy o la hora pasó', () => {
    const conArqueo = planificarRecordatorios({ ...base, horaArqueo: '18:30', hayArqueoHoy: true }, ahora);
    expect(conArqueo[0].at).toEqual(new Date('2026-12-17T18:30:00'));
    const pasada = planificarRecordatorios({ ...base, horaArqueo: '08:00' }, ahora);
    expect(pasada[0].at).toEqual(new Date('2026-12-17T08:00:00'));
  });

  it('fiados vencidos: 3 mañanas 9:00 con conteo y total, sin nombre', () => {
    const plan = planificarRecordatorios({ ...base, fiadosVencidos: 3, totalVencido: 900 }, ahora);
    expect(plan).toHaveLength(3);
    expect(plan[0].id).toBe(ID_NOTIF_FIADOS);
    expect(plan[0].body).toContain('3 fiados vencidos');
    expect(plan[0].body).toContain('Por cobrar: $900.00');
    expect(plan[0].at).toEqual(new Date('2026-12-17T09:00:00'));
    expect(plan[2].at).toEqual(new Date('2026-12-19T09:00:00'));
  });

  it('fiado por vencer: 9:00 del día de vencimiento', () => {
    const plan = planificarRecordatorios({ ...base, proximoVencimientoFiado: '2026-12-20' }, ahora);
    expect(plan[0].title).toBe('Fiado por vencer');
    expect(plan[0].at).toEqual(new Date('2026-12-20T09:00:00'));
  });

  it('stock bajo: mañana 9:00', () => {
    const plan = planificarRecordatorios({ ...base, productosStockBajo: 2 }, ahora);
    expect(plan[0].id).toBe(ID_NOTIF_STOCK);
    expect(plan[0].at).toEqual(new Date('2026-12-17T09:00:00'));
  });
});

describe('programarRecordatorios / cancelarRecordatorios', () => {
  it('cancela los IDs estables y programa el plan', async () => {
    const plan = planificarRecordatorios({ ...base, horaArqueo: '18:30', productosStockBajo: 1 }, ahora);
    expect(await programarRecordatorios(plan)).toBe(true);
    expect(cancel).toHaveBeenCalledWith({
      notifications: [
        { id: ID_NOTIF_ARQUEO },
        { id: ID_NOTIF_FIADOS },
        { id: ID_NOTIF_STOCK },
        { id: ID_NOTIF_FIADO_PROXIMO },
        { id: ID_NOTIF_FIADOS_2 },
        { id: ID_NOTIF_FIADOS_3 },
      ],
    });
    const programadas = schedule.mock.calls[0][0].notifications;
    expect(programadas.map((n) => n.id)).toEqual([ID_NOTIF_ARQUEO, ID_NOTIF_STOCK]);
    expect(programadas[0].schedule.at).toEqual(new Date('2026-12-16T18:30:00'));
    // Robustez: nunca alarma exacta (el plugin la pide por defecto y
    // en Android 12+ abre ajustes pidiendo el permiso).
    expect(programadas.every((n) => n.isExactNotification === false)).toBe(true);
  });

  it('plan vacío solo cancela (no deja recordatorios viejos)', async () => {
    expect(await programarRecordatorios([])).toBe(true);
    expect(cancel).toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });

  it('sin permiso no programa', async () => {
    checkPermissions.mockResolvedValue({ display: 'denied' });
    expect(await programarRecordatorios(planificarRecordatorios({ ...base, horaArqueo: '18:30' }, ahora))).toBe(false);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('en web no hace nada', async () => {
    nativo = false;
    expect(await programarRecordatorios(planificarRecordatorios({ ...base, horaArqueo: '18:30' }, ahora))).toBe(false);
    await cancelarRecordatorios();
    expect(schedule).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });
});
