/**
 * Lote r4 (B4 — Robustez resto), nota de B3: `backupAuto()` NO debe
 * sobrescribir un buen respaldo con un snapshot vacío si la tienda está
 * configurada (las tablas de datos vacías con `config` superviviente son
 * el síntoma de pérdida de datos del H-E1).
 *
 * Como tests/backup-auto-r10.test.js: `datosDeStores` y el cifrado van
 * mockeados; lo que se prueba es la DECISIÓN de guardar o no.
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
import { backupAuto, respaldoSinDatos } from '../src/stores/backup/backupAuto';

function respaldoVacio(nombreTienda) {
  return {
    version: 16,
    fecha: new Date().toISOString(),
    // El nombre REAL es cfg.nombre; el legacy nombreTienda va vacío como en producción.
    cfg: nombreTienda ? { nombre: nombreTienda, nombreTienda: '' } : {},
    productos: [],
    lotes: [],
    ventas: [],
    compras: [],
    ajustes: [],
    arqueos: [],
    movCaja: [],
    cierres: [],
    capital: [],
    retiros: [],
    socios: [],
    distribuciones: [],
    gastos: [],
    pasivos: [],
    auditorias: [],
    turnos: [],
    fiados: [],
    clientes: [],
  };
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await db.config.clear();
  vi.mocked(datosDeStores).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('respaldoSinDatos', () => {
  it('true con todas las tablas vacías, false si hay un solo registro', () => {
    expect(respaldoSinDatos(respaldoVacio('Mi Tienda'))).toBe(true);
    const conDato = respaldoVacio('Mi Tienda');
    conDato.productos = [{ id: 'p1' }];
    expect(respaldoSinDatos(conDato)).toBe(false);
  });
});

describe('backupAuto no pisa un buen respaldo con un snapshot vacío', () => {
  it('tienda configurada + snapshot vacío: no guarda y avisa en Log', async () => {
    const previo = { sobre: 'bueno' };
    await db.config.put({ key: 'backupAuto', value: previo, fecha: new Date().toISOString() });
    vi.mocked(datosDeStores).mockResolvedValue(respaldoVacio('Mi Tienda'));
    const warn = vi.spyOn(Log, 'warn').mockImplementation(() => {});
    await backupAuto();
    expect((await db.config.get('backupAuto')).value).toEqual(previo);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('snapshot vacío'));
  });

  it('tienda configurada + snapshot con datos: guarda como antes', async () => {
    const conDatos = respaldoVacio('Mi Tienda');
    conDatos.productos = [{ id: 'p1', nombre: 'Aceite' }];
    vi.mocked(datosDeStores).mockResolvedValue(conDatos);
    await backupAuto();
    const rec = await db.config.get('backupAuto');
    expect(rec).toBeDefined();
    expect(rec.value).toContain('sobre:');
  });

  it('sin cambios entre ticks no reescribe el snapshot (dedup por hash estable)', async () => {
    const conDatos = respaldoVacio('Mi Tienda');
    conDatos.productos = [{ id: 'p1', nombre: 'Aceite' }];
    vi.mocked(datosDeStores).mockResolvedValue(conDatos);
    await backupAuto();
    const primero = await db.config.get('backupAuto');
    expect(primero.hash).toBeTruthy();
    // Envejecer la fecha a mano: si el segundo tick reescribiera, la
    // fecha volvería a hoy aunque el contenido sea el mismo (la `fecha`
    // del snapshot cambia en cada llamada y no debe contar como cambio).
    await db.config.put({ ...primero, fecha: '2026-01-01T00:00:00.000Z' });
    vi.mocked(datosDeStores).mockResolvedValue({ ...conDatos, fecha: new Date().toISOString() });
    await backupAuto();
    expect((await db.config.get('backupAuto')).fecha).toBe('2026-01-01T00:00:00.000Z');
  });

  it('tienda SIN configurar + snapshot vacío: guarda (nada que proteger)', async () => {
    vi.mocked(datosDeStores).mockResolvedValue(respaldoVacio(null));
    await backupAuto();
    expect(await db.config.get('backupAuto')).toBeDefined();
  });
});
