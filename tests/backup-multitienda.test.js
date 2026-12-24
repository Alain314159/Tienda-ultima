/**
 * Tests multi-tienda de la zona BACKUP (oleada 2026-12-24):
 * - el export identifica su tienda (tiendaId + nombre);
 * - importar la copia de otra tienda en la activa exige confirmación
 *   explícita: sin ella se rechaza y no se toca nada;
 * - el formato viejo sin tiendaId es la principal (compatible);
 * - el respaldo de todas las tiendas es un array y al restaurarlo cada
 *   copia vuelve a la base de su tienda, sin tocar la activa si no
 *   viene en el archivo, y creando en el registro las que no existan.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { createPinia, setActivePinia } from 'pinia';
import { toast } from 'vue-sonner';

import { db, TiendaProDB } from '../src/db';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useUIStore } from '../src/stores/useUIStore';
import { datosDeStores, datosDeTodasLasTiendas } from '../src/stores/exportar';
import { identidadRespaldo, esRespaldoDeOtraTienda, validarRespaldoTodas } from '../src/stores/backup/identidadTienda';
import { restaurarTodasLasTiendas } from '../src/stores/backup/multiTienda';
import { guardarRegistro, leerRegistro } from '../src/services/registroTiendas';
import { BackupFolder, fechaDeBackup, tiendaDeBackup } from '../src/services/backupFolder';
import { TABLAS_RESPALDABLES } from '../src/tablasDatos';

const SUCURSAL = {
  id: 'sucursal-1',
  nombre: 'Sucursal Centro',
  dbNombre: 'TiendaProDB-sucursal-1',
  rol: 'sucursal',
  matrizId: 'principal',
  creadaEn: '2026-12-24T00:00:00.000Z',
};
const PRINCIPAL = {
  id: 'principal',
  nombre: 'Tienda principal',
  dbNombre: 'TiendaProDB',
  rol: 'matriz',
  creadaEn: '2026-12-24T00:00:00.000Z',
};

function ponerRegistro(tiendas, activaId = 'principal') {
  guardarRegistro({ version: 1, activaId, tiendas });
}

/** Respaldo mínimo válido de una tienda, con los productos dados. */
function respaldoDe(tienda, productos) {
  const d = {
    version: 17,
    fecha: new Date().toISOString(),
    tiendaId: tienda.id,
    tiendaNombre: tienda.nombre,
    tiendaRol: tienda.rol,
    ...(tienda.matrizId ? { tiendaMatrizId: tienda.matrizId } : {}),
    cfg: { nombre: tienda.nombre },
    asientos: [],
  };
  for (const t of TABLAS_RESPALDABLES) d[t] = [];
  d.productos = productos;
  return d;
}

const producto = (id, nombre) => ({ id, nombre, precio: 10, archivado: false });

async function productosDe(dbNombre) {
  const base = new TiendaProDB(dbNombre);
  try {
    return (await base.productos.toArray()).map((p) => p.id).sort();
  } finally {
    base.close();
  }
}

beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  vi.spyOn(toast, 'success').mockImplementation(() => {});
  vi.spyOn(toast, 'error').mockImplementation(() => {});
  vi.spyOn(toast, 'warning').mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  await Dexie.delete(SUCURSAL.dbNombre);
  await Dexie.delete('TiendaProDB-nueva-1');
});

describe('export: la copia identifica su tienda', () => {
  it('datosDeStores lleva tiendaId y nombre de la tienda activa', async () => {
    ponerRegistro([PRINCIPAL]);
    await db.productos.put(producto('p1', 'Aceite'));
    const d = await datosDeStores();
    expect(d.tiendaId).toBe('principal');
    expect(d.tiendaNombre).toBe('Tienda principal');
    expect(d.productos.map((p) => p.id)).toEqual(['p1']);
  });

  it('datosDeTodasLasTiendas devuelve un array con una copia por tienda, sin mezclar', async () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    await db.productos.put(producto('p-principal', 'De la principal'));
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    await sucursal.productos.put(producto('p-sucursal', 'De la sucursal'));
    sucursal.close();

    const todas = await datosDeTodasLasTiendas();
    expect(Array.isArray(todas)).toBe(true);
    expect(todas.map((d) => d.tiendaId)).toEqual(['principal', 'sucursal-1']);
    expect(todas[0].tiendaNombre).toBe('Tienda principal');
    expect(todas[1].tiendaNombre).toBe('Sucursal Centro');
    expect(todas[0].productos.map((p) => p.id)).toEqual(['p-principal']);
    expect(todas[1].productos.map((p) => p.id)).toEqual(['p-sucursal']);
    expect(validarRespaldoTodas(todas).ok).toBe(true);
  });
});

describe('identidad: formato viejo = principal', () => {
  it('sin tiendaId se interpreta como la principal y no es otra tienda', () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    const viejo = { cfg: { nombre: 'Mi tienda' }, productos: [], ventas: [] };
    expect(identidadRespaldo(viejo).tiendaId).toBe('principal');
    expect(identidadRespaldo(viejo).formatoViejo).toBe(true);
    expect(esRespaldoDeOtraTienda(viejo)).toBe(false);
  });

  it('con la sucursal abierta, la copia vieja sí es de otra tienda', () => {
    ponerRegistro([PRINCIPAL, SUCURSAL], 'sucursal-1');
    const viejo = { cfg: { nombre: 'Mi tienda' }, productos: [], ventas: [] };
    expect(esRespaldoDeOtraTienda(viejo)).toBe(true);
  });
});

describe('importar en la activa la copia de otra tienda', () => {
  it('sin confirmación explícita se rechaza y no se toca nada', async () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    await db.productos.put(producto('p-actual', 'Actual'));
    const copia = respaldoDe(SUCURSAL, [producto('p-sucursal', 'De la sucursal')]);

    await expect(useBackupStore().importarData(copia)).rejects.toThrow(/Sucursal Centro/);
    expect(await productosDe('TiendaProDB')).toEqual(['p-actual']);
  });

  it('con confirmación explícita se importa en la tienda abierta', async () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    await db.productos.put(producto('p-actual', 'Actual'));
    const copia = respaldoDe(SUCURSAL, [producto('p-sucursal', 'De la sucursal')]);

    await useBackupStore().importarData(copia, { confirmarOtraTienda: true });
    expect(await productosDe('TiendaProDB')).toEqual(['p-sucursal']);
  });

  it('la copia vieja sin tiendaId se importa en la principal como siempre', async () => {
    ponerRegistro([PRINCIPAL]);
    await db.productos.put(producto('p-actual', 'Actual'));
    const viejo = respaldoDe(PRINCIPAL, [producto('p-viejo', 'Viejo')]);
    delete viejo.tiendaId;
    delete viejo.tiendaNombre;
    delete viejo.tiendaRol;

    await useBackupStore().importarData(viejo);
    expect(await productosDe('TiendaProDB')).toEqual(['p-viejo']);
  });

  it('onRestoreBackup avisa y espera confirmación antes de tocar datos', async () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    await db.productos.put(producto('p-actual', 'Actual'));
    const copia = respaldoDe(SUCURSAL, [producto('p-sucursal', 'De la sucursal')]);

    await useBackupStore().onRestoreBackup(copia);
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).toContain('Sucursal Centro');
    expect(ui.confirm.msg).toContain('Tienda principal');
    expect(await productosDe('TiendaProDB')).toEqual(['p-actual']);

    ui.okConfirm();
    await vi.waitFor(async () => {
      expect(await productosDe('TiendaProDB')).toEqual(['p-sucursal']);
    });
  });
});

describe('validarRespaldoTodas', () => {
  it('rechaza tienda repetida, sin identificar y dañada', () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    const a = respaldoDe(PRINCIPAL, []);
    const b = respaldoDe(SUCURSAL, []);
    expect(validarRespaldoTodas([a, a]).ok).toBe(false);
    const sinId = respaldoDe(SUCURSAL, []);
    delete sinId.tiendaId;
    expect(validarRespaldoTodas([a, sinId]).ok).toBe(false);
    const danada = respaldoDe(SUCURSAL, [{ nombre: 'sin id' }]);
    expect(validarRespaldoTodas([a, danada]).ok).toBe(false);
    expect(validarRespaldoTodas([]).ok).toBe(false);
    expect(validarRespaldoTodas([a, b]).ok).toBe(true);
  });
});

describe('restaurar todas las tiendas', () => {
  it('cada copia vuelve a su base y la activa se recarga con la suya', async () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    await db.productos.put(producto('p-viejo', 'Viejo principal'));
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    await sucursal.productos.put(producto('p-suc-viejo', 'Viejo sucursal'));
    sucursal.close();

    const archivo = [
      respaldoDe(PRINCIPAL, [producto('p-nuevo', 'Nuevo principal')]),
      respaldoDe(SUCURSAL, [producto('p-suc-nuevo', 'Nuevo sucursal')]),
    ];
    const { ref } = await import('vue');
    const restauradas = await restaurarTodasLasTiendas(archivo, ref(false));

    expect(restauradas.map((r) => r.tiendaId)).toEqual(['principal', 'sucursal-1']);
    expect(await productosDe('TiendaProDB')).toEqual(['p-nuevo']);
    expect(await productosDe(SUCURSAL.dbNombre)).toEqual(['p-suc-nuevo']);

    // La sucursal queda con sync en pausa y copia previa para deshacer.
    const base = new TiendaProDB(SUCURSAL.dbNombre);
    expect((await base.config.get('syncPausada'))?.value).toBe(true);
    expect((await base.config.get('preImportBackup'))?.value).toBeTruthy();
    base.close();
  });

  it('si la activa no viene en el archivo, no se toca; la tienda nueva se crea', async () => {
    ponerRegistro([PRINCIPAL]);
    await db.productos.put(producto('p-actual', 'Actual'));
    const nueva = { id: 'nueva-1', nombre: 'Tienda Nueva', rol: 'independiente' };
    const archivo = [respaldoDe(nueva, [producto('p-nueva', 'De la nueva')])];

    const { ref } = await import('vue');
    const restauradas = await restaurarTodasLasTiendas(archivo, ref(false));

    expect(restauradas).toEqual([{ tiendaId: 'nueva-1', tiendaNombre: 'Tienda Nueva', creada: true, esActiva: false }]);
    expect(await productosDe('TiendaProDB')).toEqual(['p-actual']);
    expect(await productosDe('TiendaProDB-nueva-1')).toEqual(['p-nueva']);
    const registro = leerRegistro();
    expect(registro.activaId).toBe('principal');
    expect(registro.tiendas.map((t) => t.id)).toContain('nueva-1');
  });

  it('un archivo con una tienda dañada no restaura ninguna', async () => {
    ponerRegistro([PRINCIPAL, SUCURSAL]);
    await db.productos.put(producto('p-actual', 'Actual'));
    const archivo = [
      respaldoDe(PRINCIPAL, [producto('p-nuevo', 'Nuevo')]),
      respaldoDe(SUCURSAL, [{ nombre: 'sin id' }]),
    ];
    const { ref } = await import('vue');
    await expect(restaurarTodasLasTiendas(archivo, ref(false))).rejects.toThrow(/no sirve/);
    expect(await productosDe('TiendaProDB')).toEqual(['p-actual']);
  });
});

describe('carpeta de copias automáticas por tienda', () => {
  it('el nombre lleva la tienda y la fecha se sigue leyendo', async () => {
    const nombre = await BackupFolder.guardar({ tiendaId: 'sucursal-1', productos: [] });
    expect(nombre).toMatch(/^backup-\d{4}-\d{2}-\d{2}-\d{6}-sucursal-1\.json\.gz$/);
    expect(tiendaDeBackup(nombre)).toBe('sucursal-1');
    expect(fechaDeBackup({ name: nombre })).toBeInstanceOf(Date);
    expect(tiendaDeBackup('backup-2026-12-22-101530.json.gz')).toBe('principal');
  });

  it('la copia de la principal conserva el nombre histórico', async () => {
    const nombre = await BackupFolder.guardar({ tiendaId: 'principal', productos: [] });
    expect(nombre).toMatch(/^backup-\d{4}-\d{2}-\d{2}-\d{6}\.json\.gz$/);
  });
});
