/**
 * Tests REN-M2 (lote r10): medición del backup automático y
 * aplazamiento a idle cuando supera el umbral.
 *
 * Regresión cubierta:
 * - El tick del backup cada 2 h serializaba toda la BD en el hilo
 *   principal sin medir nada; ahora registra tamaño del JSON y
 *   duración, y si supera el umbral el siguiente tick espera a idle.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';

vi.mock('../src/stores/exportar', () => ({
  datosDeStores: vi.fn(),
}));

vi.mock('../src/services/claveRespaldo', () => ({
  cifrarRespaldo: vi.fn(async (json) => 'sobre:' + json.length),
  descifrarSobre: vi.fn(),
  esSobreCifrado: vi.fn(() => false),
  ErrorClaveRespaldo: class ErrorClaveRespaldo extends Error {},
}));

import { datosDeStores } from '../src/stores/exportar';
import { Log } from '../src/services/logger';
import {
  backupAuto,
  iniciarBackupInterval,
  detenerBackupInterval,
  metricasBackupAuto,
  backupSuperaUmbral,
  UMBRAL_BACKUP_JSON_CHARS,
} from '../src/stores/backup/backupAuto';

const DOS_HORAS = 2 * 60 * 60 * 1000;

beforeEach(() => {
  setActivePinia(createPinia());
  vi.mocked(datosDeStores).mockResolvedValue({ productos: [], ventas: [] });
});

afterEach(() => {
  detenerBackupInterval();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(datosDeStores).mockReset();
});

describe('REN-M2 métricas del backup automático', () => {
  it('registra tamaño del JSON y duración del tick', async () => {
    const info = vi.spyOn(Log, 'info').mockImplementation(() => {});
    await backupAuto();
    const m = metricasBackupAuto();
    expect(m.jsonChars).toBe(JSON.stringify({ productos: [], ventas: [] }).length);
    expect(m.duracionMs).toBeGreaterThanOrEqual(0);
    expect(backupSuperaUmbral()).toBe(false);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('backupAuto: JSON'));
    expect(info).toHaveBeenCalledWith(expect.stringContaining('tick'));
    // El respaldo se guardó igualmente.
    const rec = await db.config.get('backupAuto');
    expect(rec).toBeTruthy();
    expect(rec.value).toContain('sobre:');
  });

  it('un JSON mayor que el umbral marca supera-umbral y avisa', async () => {
    const warn = vi.spyOn(Log, 'warn').mockImplementation(() => {});
    vi.mocked(datosDeStores).mockResolvedValue({ relleno: 'x'.repeat(UMBRAL_BACKUP_JSON_CHARS + 100) });
    await backupAuto();
    expect(metricasBackupAuto().jsonChars).toBeGreaterThan(UMBRAL_BACKUP_JSON_CHARS);
    expect(backupSuperaUmbral()).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('supera el umbral'));
  });

  it('el tick se difiere a idle cuando el anterior superó el umbral', async () => {
    const _warn = vi.spyOn(Log, 'warn').mockImplementation(() => {});
    vi.spyOn(Log, 'info').mockImplementation(() => {});
    vi.mocked(datosDeStores).mockResolvedValue({ relleno: 'x'.repeat(UMBRAL_BACKUP_JSON_CHARS + 100) });
    await backupAuto();
    expect(backupSuperaUmbral()).toBe(true);

    // Timers falsos SOLO a partir de aquí: fake-indexeddb usa timers
    // internos y el backupAuto inicial no resolvería con ellos activos.
    vi.useFakeTimers();
    vi.mocked(datosDeStores).mockClear();
    iniciarBackupInterval();
    await vi.advanceTimersByTimeAsync(DOS_HORAS);
    // Disparó el intervalo pero el trabajo espera a idle: aún no se llamó.
    expect(datosDeStores).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(datosDeStores).toHaveBeenCalledTimes(1);
  });

  it('el tick corre directo cuando no se supera el umbral', async () => {
    vi.spyOn(Log, 'info').mockImplementation(() => {});
    await backupAuto();
    expect(backupSuperaUmbral()).toBe(false);

    // Timers falsos SOLO a partir de aquí (ver test anterior).
    vi.useFakeTimers();
    vi.mocked(datosDeStores).mockClear();
    iniciarBackupInterval();
    await vi.advanceTimersByTimeAsync(DOS_HORAS);
    expect(datosDeStores).toHaveBeenCalledTimes(1);
  });
});
