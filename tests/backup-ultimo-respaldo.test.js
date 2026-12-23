/**
 * Tests de `ultimoRespaldo` (useBackupStore) — unificación del «Último
 * respaldo» (hallazgo 3 de la prueba en dos pestañas 2026-12-09).
 *
 * Hay DOS fuentes de respaldo: el snapshot `backupAuto` (db.config) y la
 * carpeta (autosave / «Backup ahora»). Ajustes decía «Último respaldo:
 * 09/12/26 13:14» (snapshot) mientras «Ver respaldos» decía que no había
 * ninguno (carpeta web vacía). `ultimoRespaldo` es el más reciente de
 * ambas, y es lo que muestran TODAS las pantallas.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

const mockInfo = vi.fn();
const mockLeerCrudo = vi.fn();

vi.mock('../src/services/backupFolder', () => ({
  esErrorCuota: () => false,
  BackupFolder: {
    info: (...a) => mockInfo(...a),
    leerCrudo: (...a) => mockLeerCrudo(...a),
  },
}));

import { useBackupStore } from '../src/stores/useBackupStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { db } from '../src/db';

beforeEach(async () => {
  setActivePinia(createPinia());
  mockInfo.mockReset().mockResolvedValue({ cantidad: 0, ultimo: null, fechaUltimo: null });
  mockLeerCrudo.mockReset().mockResolvedValue(null);
  await Promise.all([db.config.clear(), db.productos.clear()]);
  await useConfigStore().cargarCfg?.();
});

describe('ultimoRespaldo', () => {
  it('sin snapshot ni carpeta: null en ambas pantallas', async () => {
    const backup = useBackupStore();
    await backup.actualizarUltimoRespaldo();
    expect(backup.ultimoRespaldo).toBeNull();
  });

  it('solo carpeta: el último respaldo es el de la carpeta', async () => {
    mockInfo.mockResolvedValue({
      cantidad: 1,
      ultimo: 'backup-2026-12-09-1315.json.gz',
      fechaUltimo: '2026-12-09T13:15:00.000Z',
    });
    mockLeerCrudo.mockResolvedValue({ version: 2, cifrado: true });
    const backup = useBackupStore();
    await backup.actualizarUltimoRespaldo();
    expect(backup.ultimoRespaldo).toEqual({ fecha: '2026-12-09T13:15:00.000Z' });
    // Y `ultimoBackup` (lo que restaura «Restaurar backup local») apunta
    // al sobre de la carpeta: el más reciente de verdad.
    expect(backup.ultimoBackup).toEqual({ fecha: '2026-12-09T13:15:00.000Z', value: { version: 2, cifrado: true } });
  });

  it('snapshot más reciente que la carpeta: gana el snapshot y no se pisa', async () => {
    mockInfo.mockResolvedValue({
      cantidad: 1,
      ultimo: 'backup-2026-12-09-1200.json.gz',
      fechaUltimo: '2026-12-09T12:00:00.000Z',
    });
    const backup = useBackupStore();
    backup.ultimoBackup = { fecha: '2026-12-09T13:14:00.000Z', value: { version: 2, cifrado: true } };
    await backup.actualizarUltimoRespaldo();
    expect(backup.ultimoRespaldo).toEqual({ fecha: '2026-12-09T13:14:00.000Z' });
    expect(backup.ultimoBackup.fecha).toBe('2026-12-09T13:14:00.000Z');
    expect(mockLeerCrudo).not.toHaveBeenCalled();
  });

  it('carpeta más reciente que el snapshot: gana la carpeta', async () => {
    mockInfo.mockResolvedValue({
      cantidad: 1,
      ultimo: 'backup-2026-12-09-1315.json.gz',
      fechaUltimo: '2026-12-09T13:15:00.000Z',
    });
    mockLeerCrudo.mockResolvedValue({ version: 2, cifrado: true });
    const backup = useBackupStore();
    backup.ultimoBackup = { fecha: '2026-12-09T13:14:00.000Z', value: { version: 2, cifrado: true } };
    await backup.actualizarUltimoRespaldo();
    expect(backup.ultimoRespaldo).toEqual({ fecha: '2026-12-09T13:15:00.000Z' });
    expect(backup.ultimoBackup).toEqual({ fecha: '2026-12-09T13:15:00.000Z', value: { version: 2, cifrado: true } });
  });

  it('si la carpeta no se puede leer, no rompe nada y queda el snapshot', async () => {
    mockInfo.mockRejectedValue(new Error('IDB rota'));
    const backup = useBackupStore();
    backup.ultimoBackup = { fecha: '2026-12-09T13:14:00.000Z', value: { version: 2, cifrado: true } };
    await backup.actualizarUltimoRespaldo();
    expect(backup.ultimoRespaldo).toEqual({ fecha: '2026-12-09T13:14:00.000Z' });
  });
});
