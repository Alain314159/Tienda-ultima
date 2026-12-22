/**
 * Motor de respaldo (zona RESPALDO-MOTOR): cableado real del autosave.
 *
 * El fallo que cubre: el contador «cada 10 operaciones» se suscribía a
 * `db.on('changes')`, evento del addon dexie-observable que no está
 * instalado; en producción lanzaba, el catch lo tragaba y el contador
 * nunca se movía. Los tests viejos llamaban a `notificarOperacion()` a
 * mano: probaban el contador, no el cableado.
 *
 * Aquí se usa la Dexie REAL del repo (fake-indexeddb, sin addons de
 * test), el seguimiento real instalado por `src/db.ts` y la misma
 * suscripción que hace `main.ts`; solo BackupFolder va mockeado para
 * contar guardados sin cifrar de verdad. Escribir filas de negocio con
 * `P()` (la vía de producción) debe mover el contador y disparar.
 */
import { describe, it, expect, vi } from 'vitest';
import 'fake-indexeddb/auto';

const mocks = vi.hoisted(() => {
  let guardados = 0;
  const datosGuardados = [];
  return {
    backup: {
      guardar: vi.fn(async (data) => {
        guardados++;
        datosGuardados.push(data);
        return 'backup-test.json.gz';
      }),
      rotar: vi.fn(async () => 0),
    },
    cuenta: () => guardados,
    datosGuardados,
  };
});

vi.mock('../src/services/platform', () => ({ esNativo: () => false }));
vi.mock('../src/services/backupFolder', () => ({
  BackupFolder: mocks.backup,
  esErrorCuota: () => false,
}));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn() } }));

import { db, seguimiento } from '../src/db';
import { P } from '../src/utils/persistencia';
import { Autosave } from '../src/services/autosave';
import { datosDeStores } from '../src/stores/exportar';

// La misma suscripción que hace main.ts en producción.
seguimiento.suscribirEscrituras(() => Autosave.notificarOperacion());

describe('cableado autosave: escrituras reales disparan el contador', () => {
  it('9 escrituras de fila no guardan; la 10ª guarda la copia', async () => {
    await Autosave.init({ getData: datosDeStores });
    const antes = mocks.cuenta();
    for (let i = 0; i < 9; i++) {
      await P(db.productos, { id: 'cableado-' + i, nombre: 'Producto ' + i, precio: 10 });
    }
    // Dar tiempo a un guardado asíncrono que no debería existir.
    await new Promise((r) => setTimeout(r, 30));
    expect(mocks.cuenta()).toBe(antes);
    expect((await Autosave.info()).contadorActual).toBe(9);

    await P(db.productos, { id: 'cableado-9', nombre: 'Producto 9', precio: 10 });
    await vi.waitFor(() => expect(mocks.cuenta()).toBe(antes + 1));
    // La copia guardada trae los productos escritos (snapshot real).
    const guardado = mocks.datosGuardados[mocks.datosGuardados.length - 1];
    expect(guardado.productos.map((p) => p.id)).toContain('cableado-9');
    expect((await Autosave.info()).contadorActual).toBe(0);
  });

  it('sin cambios de negocio, verificarAlArrancar no duplica (hash estable)', async () => {
    // datosDeStores pone `fecha` nueva en cada snapshot: con el hash del
    // JSON completo el dedup nunca acertaba y cada arranque guardaba.
    const antes = mocks.cuenta();
    await Autosave.verificarAlArrancar();
    await Autosave._forzarGuardado('page-hidden');
    expect(mocks.cuenta()).toBe(antes);
  });

  it('snapshot vacío con tienda configurada no entra en la carpeta', async () => {
    // Vaciar las tablas y dejar la cfg con el nombre REAL (cfg.nombre):
    // la guarda debe proteger la última copia buena también en carpeta.
    await seguimiento.sinRegistrar(async () => {
      await db.productos.clear();
    });
    await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda', nombreTienda: '' } });
    const antes = mocks.cuenta();
    await Autosave.forzarBackupManual();
    expect(mocks.cuenta()).toBe(antes);
  });

  it('con datos de nuevo, el guardado vuelve a funcionar', async () => {
    const antes = mocks.cuenta();
    await P(db.productos, { id: 'vuelta-1', nombre: 'Aceite', precio: 25 });
    await Autosave.verificarAlArrancar();
    expect(mocks.cuenta()).toBe(antes + 1);
  });
});
