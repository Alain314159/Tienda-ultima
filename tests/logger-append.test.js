/**
 * Logger con appendFile (lote C4, hallazgo H4): el flush nativo añade
 * al final sin releer el archivo (antes era read-modify-write, O(n)
 * por flush). Con appendFile el coste no crece con el log del día.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Almacén en memoria del mock de Filesystem (por ruta).
const disco = vi.hoisted(() => ({ archivos: new Map() }));

vi.mock('../src/services/platform', () => ({
  esNativo: () => true,
  plataforma: () => 'android',
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) },
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    appendFile: vi.fn(async ({ path, data }) => {
      const prev = disco.archivos.get(path) || '';
      disco.archivos.set(path, prev + data);
    }),
    writeFile: vi.fn(async ({ path, data }) => {
      disco.archivos.set(path, data);
    }),
    readFile: vi.fn(async ({ path }) => {
      const data = disco.archivos.get(path);
      if (data === undefined) throw new Error('no existe');
      return { data };
    }),
    readdir: vi.fn(async () => ({ files: [] })),
    deleteFile: vi.fn(async () => {}),
  },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
}));

import { Log } from '../src/services/logger';
import { Filesystem } from '@capacitor/filesystem';

const HOY = new Date().toISOString().slice(0, 10);
const RUTA = `logs/app-${HOY}.log`;

function contenido() {
  return disco.archivos.get(RUTA) || '';
}

beforeEach(async () => {
  disco.archivos.clear();
  vi.clearAllMocks();
  await Log.init();
  Log.activar();
});

afterEach(async () => {
  await Log.flush();
});

describe('logger con appendFile (C4)', () => {
  it('el flush usa appendFile y no readFile', async () => {
    Log.evento('hola-append');
    await Log.flush();
    expect(Filesystem.appendFile).toHaveBeenCalled();
    expect(Filesystem.readFile).not.toHaveBeenCalled();
    expect(contenido()).toContain('hola-append');
  });

  it('el append conserva las líneas anteriores en orden', async () => {
    Log.evento('línea 1');
    await Log.flush();
    Log.evento('línea 2');
    await Log.flush();
    const texto = contenido();
    expect(texto).toContain('línea 1');
    expect(texto).toContain('línea 2');
    expect(texto.indexOf('línea 1')).toBeLessThan(texto.indexOf('línea 2'));
  });

  it('si appendFile falla (archivo nuevo), crea con writeFile', async () => {
    vi.mocked(Filesystem.appendFile).mockRejectedValueOnce(new Error('no existe'));
    Log.evento('primera línea');
    await Log.flush();
    expect(Filesystem.writeFile).toHaveBeenCalled();
    expect(contenido()).toContain('primera línea');
  });

  it('rendimiento: el flush no relee el log (O(1), no O(n))', async () => {
    // Log del día ya grande: 10.000 líneas (~500 KB) antes del flush.
    const grande = Array.from({ length: 10000 }, (_, i) => `vieja-${i}`).join('\n') + '\n';
    disco.archivos.set(RUTA, grande);
    Log.evento('nueva-1');
    Log.evento('nueva-2');
    await Log.flush();
    // No se leyó nada del archivo existente.
    expect(Filesystem.readFile).not.toHaveBeenCalled();
    // Solo se escribieron las líneas nuevas, no todo el archivo.
    const llamadas = vi.mocked(Filesystem.appendFile).mock.calls;
    expect(llamadas.length).toBeGreaterThan(0);
    const escrito = llamadas.map((c) => c[0].data).join('');
    expect(escrito).toContain('nueva-1');
    expect(escrito).toContain('nueva-2');
    expect(escrito.length).toBeLessThan(10000);
    // El archivo final es el viejo + lo nuevo, en orden.
    const final = contenido();
    expect(final.startsWith('vieja-0')).toBe(true);
    expect(final).toContain('nueva-2');
    expect(final.length).toBe(grande.length + escrito.length);
  });
});
