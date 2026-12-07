/**
 * Conectividad real para la interfaz (lote C1, hallazgo H1).
 * Rama nativa: el servicio usa el plugin `@capacitor/network`
 * (mockeado aquí) y el evento `networkStatusChange`.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// Estado que controla el mock del plugin.
const redFalsa = vi.hoisted(() => ({
  estado: { connected: true, connectionType: 'wifi' },
  escuchas: [],
}));

vi.mock('../src/services/platform', () => ({
  esNativo: () => true,
  plataforma: () => 'android',
}));

vi.mock('@capacitor/network', () => ({
  Network: {
    getStatus: vi.fn(async () => redFalsa.estado),
    addListener: vi.fn(async (_evento, cb) => {
      redFalsa.escuchas.push(cb);
      return { remove: vi.fn() };
    }),
  },
}));

import {
  online,
  tipoConexion,
  iniciarConectividad,
  detenerConectividad,
  cuandoOnline,
} from '../src/services/conectividad';
import { Network } from '@capacitor/network';

describe('conectividad (nativo)', () => {
  beforeEach(async () => {
    redFalsa.estado = { connected: true, connectionType: 'wifi' };
    redFalsa.escuchas = [];
    Network.getStatus.mockClear();
    Network.addListener.mockClear();
    detenerConectividad();
    await iniciarConectividad();
  });

  it('arranca con el estado que da getStatus', () => {
    expect(online.value).toBe(true);
    expect(tipoConexion.value).toBe('wifi');
  });

  it('networkStatusChange a sin conexión pone online en false y tipo none', async () => {
    expect(redFalsa.escuchas.length).toBe(1);
    redFalsa.escuchas[0]({ connected: false, connectionType: 'none' });
    expect(online.value).toBe(false);
    expect(tipoConexion.value).toBe('none');
  });

  it('networkStatusChange a datos móviles actualiza el tipo', async () => {
    redFalsa.escuchas[0]({ connected: true, connectionType: 'cellular' });
    expect(online.value).toBe(true);
    expect(tipoConexion.value).toBe('cellular');
  });

  it('cuandoOnline resuelve de inmediato si ya hay conexión', async () => {
    await expect(cuandoOnline(100)).resolves.toBeUndefined();
  });

  it('cuandoOnline espera y resuelve cuando el evento dice conectado', async () => {
    redFalsa.escuchas[0]({ connected: false, connectionType: 'none' });
    expect(online.value).toBe(false);
    const promesa = cuandoOnline(2000);
    redFalsa.escuchas[0]({ connected: true, connectionType: 'wifi' });
    await expect(promesa).resolves.toBeUndefined();
    expect(online.value).toBe(true);
  });

  it('cuandoOnline rechaza si expira el tope', async () => {
    redFalsa.escuchas[0]({ connected: false, connectionType: 'none' });
    await expect(cuandoOnline(50)).rejects.toThrow('conectividad-timeout');
  });

  it('rendimiento: sin polling, getStatus solo se llama una vez al arrancar', async () => {
    // El estado inicial viene de getStatus; los cambios llegan por evento.
    expect(Network.getStatus).toHaveBeenCalledTimes(1);
    redFalsa.escuchas[0]({ connected: false, connectionType: 'none' });
    redFalsa.escuchas[0]({ connected: true, connectionType: 'cellular' });
    redFalsa.escuchas[0]({ connected: true, connectionType: 'wifi' });
    expect(Network.getStatus).toHaveBeenCalledTimes(1);
    expect(online.value).toBe(true);
    expect(tipoConexion.value).toBe('wifi');
  });
});
