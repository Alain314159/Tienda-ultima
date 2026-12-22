/**
 * Tests de services/backupFolder.ts — antes 4.8% cubierto.
 * Cubre: descarga web como JSON texto con el sobre cifrado (regresión:
 * se descargaba gzip con nombre .json, irreimportable), escritura nativa
 * gzip + round-trip de lectura, listado filtrado/ordenado, rotación y
 * borrado.
 *
 * @capacitor/filesystem se mockea con un Map en memoria; platform.esNativo
 * se alterna por test.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';

const archivos = new Map();

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(async (o) => {
      archivos.set(o.path, { data: o.data, encoding: o.encoding });
    }),
    readFile: vi.fn(async (o) => {
      const f = archivos.get(o.path);
      if (!f) throw new Error('ENOENT');
      return { data: f.data };
    }),
    // rename existe en @capacitor/filesystem 8: guardar escribe al temporal
    // y renombra al final (escritura atómica); el mock lo modela igual.
    rename: vi.fn(async (o) => {
      const f = archivos.get(o.from);
      if (!f) throw new Error('ENOENT');
      archivos.set(o.to, f);
      archivos.delete(o.from);
    }),
    readdir: vi.fn(async () => ({
      // readdir real devuelve solo NOMBRES dentro de la carpeta
      files: [...archivos.keys()].map((k) => ({ name: k.replace('backups/', '') })),
    })),
    deleteFile: vi.fn(async (o) => {
      archivos.delete(o.path);
    }),
  },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
}));

import { esNativo } from '../src/services/platform';
import { BackupFolder, KEY_LISTA_WEB } from '../src/services/backupFolder';
import { descifrarSobre } from '../src/services/claveRespaldo';
import { db } from '../src/db';

vi.mock('../src/services/platform', () => ({ esNativo: vi.fn(() => false) }));

beforeEach(async () => {
  archivos.clear();
  await db.config.delete(KEY_LISTA_WEB);
  vi.restoreAllMocks(); // restaura esNativo al default del mock (false)
});

function b64ABin(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

describe('BackupFolder (web)', () => {
  it('guardar persiste el sobre cifrado en IndexedDB y NO descarga nada', async () => {
    const urlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const clicks = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      clicks.push(this.download);
    });
    const datos = { productos: [{ id: 'p1' }], version: 9 };

    const nombre = await BackupFolder.guardar(datos, null);

    expect(nombre).toMatch(/^backup-\d{4}-\d{2}-\d{2}-\d{6}\.json\.gz$/); // con segundos: no se pisan en el mismo minuto
    // Regresión hallazgo 3 (prueba dos pestañas 2026-12-09): antes el
    // guardado web era solo una descarga y la lista quedaba vacía.
    // Ahora no se descarga nada (el autosave dispara `guardar` cada 10
    // operaciones: descargar en cada disparo llenaría Descargas).
    expect(clicks).toEqual([]);
    expect(urlSpy).not.toHaveBeenCalled();
    // El sobre guardado es JSON cifrado v2 y se descifra a los datos.
    const crudo = await BackupFolder.leerCrudo(nombre);
    expect(crudo.cifrado).toBe(true);
    expect(crudo).not.toHaveProperty('productos');
    expect(JSON.parse(await descifrarSobre(crudo))).toEqual(datos);
    clickSpy.mockRestore();
    urlSpy.mockRestore();
  });

  it('guardar → listar → leer: round-trip de extremo a extremo en web', async () => {
    const datos = { productos: [{ id: 'p1', nombre: 'Café' }], ventas: [], version: 9 };
    const nombre = await BackupFolder.guardar(datos, null);

    const lista = await BackupFolder.listar();
    expect(lista.map((f) => f.name)).toEqual([nombre]);
    expect(lista[0].fecha).toBeTruthy();
    expect(await BackupFolder.leer(nombre)).toEqual(datos);

    const info = await BackupFolder.info();
    expect(info.cantidad).toBe(1);
    expect(info.ultimo).toBe(nombre);
    expect(info.fechaUltimo).toBeTruthy();
  });

  it('listar ordena descendente y leer de un nombre inexistente da null', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-2026-10-01-0900.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-2026-10-03-0900.json.gz');
    await BackupFolder.guardar({ n: 3 }, 'backup-2026-10-02-0900.json.gz');
    expect((await BackupFolder.listar()).map((f) => f.name)).toEqual([
      'backup-2026-10-03-0900.json.gz',
      'backup-2026-10-02-0900.json.gz',
      'backup-2026-10-01-0900.json.gz',
    ]);
    expect(await BackupFolder.leer('no-existe.json.gz')).toBeNull();
    expect(await BackupFolder.leerCrudo('no-existe.json.gz')).toBeNull();
  });

  it('guardar con el mismo nombre sobrescribe en vez de duplicar', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-x.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-x.json.gz');
    expect(await BackupFolder.listar()).toHaveLength(1);
    expect(await BackupFolder.leer('backup-x.json.gz')).toEqual({ n: 2 });
  });

  it('rotar conserva como máximo N backups y eliminar borra uno (web)', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-2026-10-01-0900.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-2026-10-02-0900.json.gz');
    await BackupFolder.guardar({ n: 3 }, 'backup-2026-10-03-0900.json.gz');
    expect(await BackupFolder.rotar(2)).toBe(1);
    expect((await BackupFolder.listar()).map((f) => f.name)).toEqual([
      'backup-2026-10-03-0900.json.gz',
      'backup-2026-10-02-0900.json.gz',
    ]);
    await BackupFolder.eliminar('backup-2026-10-02-0900.json.gz');
    expect((await BackupFolder.listar()).map((f) => f.name)).toEqual(['backup-2026-10-03-0900.json.gz']);
  });

  it('borrarTodo en web borra la lista y devuelve cuántos (P1-B)', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-2026-10-01-0900.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-2026-10-02-0900.json.gz');
    expect(await BackupFolder.borrarTodo()).toBe(2);
    expect(await BackupFolder.listar()).toEqual([]);
    expect(await BackupFolder.borrarTodo()).toBe(0);
  });

  it('lista vacía al inicio: listar [], info 0/null, leer null', async () => {
    expect(await BackupFolder.listar()).toEqual([]);
    expect(await BackupFolder.info()).toMatchObject({ cantidad: 0, ultimo: null, fechaUltimo: null });
    expect(await BackupFolder.leer('x.json.gz')).toBeNull();
  });
});

describe('BackupFolder (nativo)', () => {
  beforeEach(() => {
    vi.mocked(esNativo).mockReturnValue(true);
  });

  it('guardar escribe gzip y leer lo restaura (round-trip)', async () => {
    const datos = { productos: [{ id: 'p1', nombre: 'Café' }], ventas: [], version: 9 };
    const nombre = await BackupFolder.guardar(datos, null);

    const guardado = archivos.get('backups/' + nombre);
    expect(guardado).toBeTruthy();
    const bytes = b64ABin(guardado.data);
    if (typeof CompressionStream !== 'undefined') {
      // si el runtime soporta gzip, debe estar comprimido (magic 1f 8b)
      expect(bytes[0]).toBe(0x1f);
      expect(bytes[1]).toBe(0x8b);
    }
    const leido = await BackupFolder.leer(nombre);
    expect(leido).toEqual(datos);
  });

  it('guardar respeta nombre personalizado', async () => {
    await BackupFolder.guardar({ a: 1 }, 'mi-backup.json.gz');
    expect(archivos.has('backups/mi-backup.json.gz')).toBe(true);
    expect(await BackupFolder.leer('mi-backup.json.gz')).toEqual({ a: 1 });
  });

  it('listar devuelve solo .json.gz ordenados descendente', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-2026-10-01-0900.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-2026-10-03-0900.json.gz');
    await BackupFolder.guardar({ n: 3 }, 'backup-2026-10-02-0900.json.gz');
    await BackupFolder.guardar({ n: 4 }, 'backup-2026-10-02-0900.json'); // sin .gz
    const lista = await BackupFolder.listar();
    expect(lista.map((f) => f.name)).toEqual([
      'backup-2026-10-03-0900.json.gz',
      'backup-2026-10-02-0900.json.gz',
      'backup-2026-10-01-0900.json.gz',
    ]);
  });

  it('rotar conserva como máximo N backups y elimina los sobrantes', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-2026-10-01-0900.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-2026-10-02-0900.json.gz');
    await BackupFolder.guardar({ n: 3 }, 'backup-2026-10-03-0900.json.gz');
    const sobrantes = await BackupFolder.rotar(2);
    expect(sobrantes).toBe(1);
    expect(await BackupFolder.listar()).toHaveLength(2);
    expect(archivos.has('backups/backup-2026-10-01-0900.json.gz')).toBe(false);
  });

  it('eliminar borra el archivo', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-x.json.gz');
    await BackupFolder.eliminar('backup-x.json.gz');
    expect(archivos.has('backups/backup-x.json.gz')).toBe(false);
  });

  it('info resume cantidad y el más reciente', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-2026-10-01-0900.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-2026-10-02-0900.json.gz');
    const info = await BackupFolder.info();
    expect(info.cantidad).toBe(2);
    expect(info.ultimo).toBe('backup-2026-10-02-0900.json.gz');
  });

  it('borrarTodo borra todos los respaldos y devuelve cuántos (P1-B)', async () => {
    await BackupFolder.guardar({ n: 1 }, 'backup-2026-10-01-0900.json.gz');
    await BackupFolder.guardar({ n: 2 }, 'backup-2026-10-02-0900.json.gz');
    expect((await BackupFolder.listar()).length).toBe(2);
    expect(await BackupFolder.borrarTodo()).toBe(2);
    expect(await BackupFolder.listar()).toEqual([]);
    expect(archivos.size).toBe(0);
  });

  it('borrarTodo sin respaldos devuelve 0', async () => {
    expect(await BackupFolder.borrarTodo()).toBe(0);
  });
});
