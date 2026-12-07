/**
 * Pruebas de rendimiento REN-M2 (lote r10): coste real del tick del
 * backup automático con números antes/después.
 *
 * ANTES: el tick corría directo en el hilo principal cada 2 h, sin
 * medir nada: `JSON.stringify` de toda la BD + cifrado, bloqueando
 * la UI mientras durase.
 * DESPUÉS: cada tick mide y registra tamaño del JSON y duración, y
 * si supera el umbral (2 MiB de JSON o 1 s de tick) el siguiente
 * tick se difiere a idle en vez de dispararse en el momento.
 *
 * Esta suite imprime la tabla de medidas (tamaño → stringify ms →
 * tick ms → supera umbral) y comprueba que las métricas que registra
 * `backupAuto()` coinciden con lo medido.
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
  UMBRAL_BACKUP_TICK_MS,
} from '../src/stores/backup/backupAuto';

const KiB = 1024;
const MiB = 1024 * 1024;

/** Respaldo realista: ventas con items + relleno hasta el tamaño pedido. */
function respaldoDe(bytes) {
  const ventas = [];
  for (let i = 0; i < 200; i++) {
    ventas.push({
      id: 'v' + i,
      fecha: '2026-12-06T10:00:00.000Z',
      items: [
        { productoId: 'p1', nombre: 'Arroz 1kg', cantidad: 2, precio: 350 },
        { productoId: 'p2', nombre: 'Aceite 900ml', cantidad: 1, precio: 1200 },
      ],
      total: 1900,
      metodo: 'efectivo',
    });
  }
  const base = { productos: [], ventas, compras: [], fiados: [], relleno: '' };
  const fijo = JSON.stringify(base).length;
  base.relleno = 'x'.repeat(Math.max(0, bytes - fijo));
  return base;
}

/** Mediana de `n` mediciones de `fn` (ms, con performance.now). */
function medirMediana(fn, n = 3) {
  const tiempos = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn();
    tiempos.push(performance.now() - t0);
  }
  tiempos.sort((a, b) => a - b);
  return tiempos[Math.floor(n / 2)];
}

beforeEach(() => {
  setActivePinia(createPinia());
});

afterEach(() => {
  detenerBackupInterval();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(datosDeStores).mockReset();
});

describe('REN-M2 rendimiento del tick de backup (con números)', () => {
  // Prueba de rendimiento con trabajo real (stringify de hasta 5 MiB +
  // 4 ticks con Dexie): 60 s para no dar falsos positivos cuando la VM
  // va cargada (la suite completa es lenta en este entorno).
  it('tabla de coste: tamaño del JSON → stringify ms → tick ms → umbral', async () => {
    const info = vi.spyOn(Log, 'info').mockImplementation(() => {});
    const warn = vi.spyOn(Log, 'warn').mockImplementation(() => {});
    const filas = [];
    for (const bytes of [100 * KiB, 1 * MiB, 2 * MiB, 5 * MiB]) {
      const data = respaldoDe(bytes);
      const json = JSON.stringify(data);
      const stringifyMs = medirMediana(() => JSON.stringify(data));
      vi.mocked(datosDeStores).mockResolvedValue(data);
      await backupAuto();
      const m = metricasBackupAuto();
      // La métrica registrada coincide con lo medido.
      expect(m.jsonChars).toBe(json.length);
      expect(m.duracionMs).toBeGreaterThanOrEqual(0);
      filas.push({
        jsonKiB: Math.round(m.jsonChars / KiB),
        stringifyMs: Math.round(stringifyMs * 100) / 100,
        tickMs: m.duracionMs,
        superaUmbral: backupSuperaUmbral(),
      });
      expect(filas.at(-1).superaUmbral).toBe(
        m.jsonChars > UMBRAL_BACKUP_JSON_CHARS || m.duracionMs > UMBRAL_BACKUP_TICK_MS
      );
    }
    // El umbral parte la tabla: 100 KiB y 1 MiB no lo superan; 5 MiB sí.
    expect(filas[0].superaUmbral).toBe(false);
    expect(filas[1].superaUmbral).toBe(false);
    expect(filas[3].superaUmbral).toBe(true);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('backupAuto: JSON'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('supera el umbral'));
    console.log('REN-M2 tabla de coste del tick (JSON KiB | stringify ms | tick ms | supera umbral):');
    for (const f of filas) {
      console.log(`  ${f.jsonKiB} KiB | ${f.stringifyMs} ms | ${f.tickMs} ms | ${f.superaUmbral}`);
    }
    // El respaldo se guardó en todos los tamaños.
    const rec = await db.config.get('backupAuto');
    expect(rec).toBeTruthy();
  }, 60000);

  it('DESPUÉS: con el umbral superado el tick NO bloquea al dispararse, espera a idle', async () => {
    vi.spyOn(Log, 'info').mockImplementation(() => {});
    vi.spyOn(Log, 'warn').mockImplementation(() => {});
    vi.mocked(datosDeStores).mockResolvedValue(respaldoDe(3 * MiB));
    await backupAuto();
    expect(backupSuperaUmbral()).toBe(true);

    // Timers falsos SOLO a partir de aquí: fake-indexeddb usa timers
    // internos y el backupAuto inicial no resolvería con ellos activos.
    vi.useFakeTimers();
    vi.mocked(datosDeStores).mockClear();
    iniciarBackupInterval();
    // ANTES: al disparar el intervalo el trabajo corría ya (bloqueo).
    // DESPUÉS: al disparar, el trabajo aún no ha corrido.
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    expect(datosDeStores).not.toHaveBeenCalled();
    // ...corre cuando el navegador queda idle (fallback 200 ms).
    await vi.advanceTimersByTimeAsync(500);
    expect(datosDeStores).toHaveBeenCalledTimes(1);
  });
});
