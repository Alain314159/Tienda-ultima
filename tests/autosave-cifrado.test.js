/**
 * Tests del cifrado en reposo del autosave (oleada P2-C, ítem 1.11):
 * - autosave cifrado se escribe y se lee de vuelta (clave del dispositivo
 *   y con PIN de sesión)
 * - autosave viejo en claro se sigue leyendo (compatibilidad hacia atrás)
 * - con PIN cambiado / PIN incorrecto no se descifra (y el respaldo NO se
 *   borra: sigue en la carpeta y se puede reintentar)
 * - export cifrado v2 existente sigue funcionando (sobre PBKDF2 sin tipo)
 * - backupAuto en IndexedDB queda cifrado y se restaura; el viejo en
 *   claro también
 * - la importación detecta el sobre del autosave: el de dispositivo se
 *   abre solo, el de PIN pide el PIN
 *
 * @capacitor/filesystem se mockea con un Map en memoria (como en
 * backupFolder.test.js); Storage (Preferences) con otro Map, para que la
 * clave del dispositivo y la sal del PIN vivan aisladas por test.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { toast } from 'vue-sonner';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

const archivos = new Map();
const prefs = new Map();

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
    rename: vi.fn(async (o) => {
      const f = archivos.get(o.from);
      if (!f) throw new Error('ENOENT');
      archivos.set(o.to, f);
      archivos.delete(o.from);
    }),
    readdir: vi.fn(async () => ({
      files: [...archivos.keys()].map((k) => ({ name: k.replace('backups/', '') })),
    })),
    deleteFile: vi.fn(async (o) => {
      archivos.delete(o.path);
    }),
  },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
}));

vi.mock('../src/services/storage', () => ({
  Storage: {
    get: vi.fn(async (k) => (prefs.has(k) ? prefs.get(k) : null)),
    set: vi.fn(async (k, v) => {
      prefs.set(k, String(v));
    }),
    remove: vi.fn(async (k) => {
      prefs.delete(k);
    }),
    getJSON: vi.fn(async (k) => {
      const raw = prefs.get(k);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }),
    setJSON: vi.fn(async (k, v) => {
      prefs.set(k, JSON.stringify(v));
    }),
  },
}));

import { esNativo } from '../src/services/platform';
import { BackupFolder } from '../src/services/backupFolder';
import { comprimirGzip, derivarClave, aBase64 } from '../src/services/backup';
import {
  cifrarRespaldo,
  descifrarSobre,
  esSobreCifrado,
  establecerClaveSesionPin,
  olvidarClaveSesionPin,
  hayClaveSesionPin,
  reiniciarClavesRespaldoParaTests,
} from '../src/services/claveRespaldo';
import { db } from '../src/db';
import { useBackupStore, reiniciarIntentosClave } from '../src/stores/useBackupStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useProductosStore } from '../src/stores/useProductosStore';

vi.mock('../src/services/platform', () => ({ esNativo: vi.fn(() => true) }));

const DATOS = { productos: [{ id: 'p1', nombre: 'Café Secreto', precio: 10 }], ventas: [], version: 11 };

function b64ABin(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function b64AGzipB64(texto) {
  const gz = await comprimirGzip(new Blob([texto], { type: 'application/json' }));
  const buf = new Uint8Array(await gz.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return btoa(bin);
}

function comoFile(bytes, nombre) {
  return new File([bytes], nombre);
}

function eventoInput(file) {
  return { target: { files: [file], value: 'cualquiera' } };
}

const RESPALDO_MIN = {
  version: '6.0',
  fecha: new Date().toISOString(),
  productos: [{ id: 'p9', nombre: 'Café', precio: 50 }],
  lotes: [],
  ventas: [],
  compras: [],
  gastos: [],
  capital: [],
  retiros: [],
  socios: [],
  distribuciones: [],
  ajustes: [],
  arqueos: [],
  movCaja: [],
  cierres: [],
};

beforeEach(async () => {
  archivos.clear();
  prefs.clear();
  reiniciarClavesRespaldoParaTests();
  reiniciarIntentosClave();
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  vi.mocked(esNativo).mockReturnValue(true);
  await Promise.all([db.config.clear(), db.productos.clear()]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('claveRespaldo: sobre cifrado', () => {
  it('sin PIN: cifra con la clave del dispositivo y el texto no aparece en claro', async () => {
    const sobre = await cifrarRespaldo(JSON.stringify(DATOS));
    expect(sobre.cifrado).toBe(true);
    expect(sobre.kdf.tipo).toBe('dispositivo');
    expect(JSON.stringify(sobre)).not.toContain('Café Secreto');
    const plano = await descifrarSobre(sobre);
    expect(JSON.parse(plano)).toEqual(DATOS);
  });

  it('la clave del dispositivo se genera una vez y se reutiliza', async () => {
    await cifrarRespaldo(JSON.stringify(DATOS));
    const primera = prefs.get('autosave_clave_dispositivo');
    expect(primera).toBeTruthy();
    await cifrarRespaldo(JSON.stringify(DATOS));
    expect(prefs.get('autosave_clave_dispositivo')).toBe(primera);
  });

  it('con PIN de sesión: cifra con PBKDF2 600k y se abre con el PIN', async () => {
    await establecerClaveSesionPin('1234');
    expect(hayClaveSesionPin()).toBe(true);
    const sobre = await cifrarRespaldo(JSON.stringify(DATOS));
    expect(sobre.kdf.tipo).toBe('pin');
    expect(sobre.kdf.iter).toBe(600000);
    expect(JSON.stringify(sobre)).not.toContain('Café Secreto');
    // Con la clave de sesión en memoria se abre sin pedir nada
    expect(JSON.parse(await descifrarSobre(sobre))).toEqual(DATOS);
    // Y con el PIN explícito también
    expect(JSON.parse(await descifrarSobre(sobre, '1234'))).toEqual(DATOS);
  });

  it('olvidar la clave de sesión: el sobre PIN pide el PIN (PIN_REQUERIDO)', async () => {
    await establecerClaveSesionPin('1234');
    const sobre = await cifrarRespaldo(JSON.stringify(DATOS));
    olvidarClaveSesionPin();
    expect(hayClaveSesionPin()).toBe(false);
    await expect(descifrarSobre(sobre)).rejects.toMatchObject({ codigo: 'PIN_REQUERIDO' });
    await expect(descifrarSobre(sobre, '1234')).resolves.toBe(JSON.stringify(DATOS));
  });

  it('PIN incorrecto no descifra (CLAVE_INCORRECTA)', async () => {
    await establecerClaveSesionPin('1234');
    const sobre = await cifrarRespaldo(JSON.stringify(DATOS));
    await expect(descifrarSobre(sobre, '0000')).rejects.toMatchObject({ codigo: 'CLAVE_INCORRECTA' });
  });

  it('sobre de dispositivo de OTRO teléfono no se abre (clave distinta)', async () => {
    const sobre = await cifrarRespaldo(JSON.stringify(DATOS));
    // Simular otro teléfono/navegador: se pierde la clave guardada y la
    // cache en memoria; la próxima lectura genera una clave nueva.
    prefs.delete('autosave_clave_dispositivo');
    reiniciarClavesRespaldoParaTests();
    await expect(descifrarSobre(sobre)).rejects.toMatchObject({ codigo: 'CLAVE_INCORRECTA' });
  });

  it('export cifrado v2 existente (sin tipo, PBKDF2 600k) se sigue descifrando', async () => {
    // Sobre tal como lo escribe exportarCifrado hoy: sin kdf.tipo.
    const pass = 'secreto123';
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await derivarClave(pass, salt, 600000);
    const cipher = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(JSON.stringify(DATOS))
    );
    const sobre = {
      version: 2,
      cifrado: true,
      kdf: { algo: 'PBKDF2-SHA256', iter: 600000 },
      salt: aBase64(salt),
      iv: aBase64(iv),
      data: aBase64(new Uint8Array(cipher)),
    };
    expect(JSON.parse(await descifrarSobre(sobre, pass))).toEqual(DATOS);
    await expect(descifrarSobre(sobre, 'otra-clave')).rejects.toMatchObject({ codigo: 'CLAVE_INCORRECTA' });
  }, 60000);

  it('esSobreCifrado distingue sobre de respaldo en claro', () => {
    expect(esSobreCifrado({ cifrado: true, iv: 'x', data: 'y' })).toBe(true);
    expect(esSobreCifrado(DATOS)).toBe(false);
    expect(esSobreCifrado(null)).toBe(false);
    expect(esSobreCifrado({ cifrado: true })).toBe(false);
  });
});

describe('BackupFolder cifrado (nativo)', () => {
  it('guardar cifra y leer lo restaura (round-trip con clave del dispositivo)', async () => {
    const nombre = await BackupFolder.guardar(DATOS, null);
    const guardado = archivos.get('backups/' + nombre);
    expect(guardado).toBeTruthy();
    // Lo guardado es gzip del SOBRE, no de los datos: ni descomprimido
    // aparece el nombre del producto en claro.
    const bytes = b64ABin(guardado.data);
    if (typeof CompressionStream !== 'undefined') {
      // si el runtime soporta gzip, debe estar comprimido (magic 1f 8b)
      expect(bytes[0]).toBe(0x1f);
      expect(bytes[1]).toBe(0x8b);
    }
    const { textoDesdeBytes } = await import('../src/services/backup');
    const interior = JSON.parse(await textoDesdeBytes(bytes));
    expect(interior.cifrado).toBe(true);
    expect(interior.kdf.tipo).toBe('dispositivo');
    expect(JSON.stringify(interior)).not.toContain('Café Secreto');
    expect(await BackupFolder.leer(nombre)).toEqual(DATOS);
  });

  it('autosave viejo en claro (gzip con JSON dentro) se sigue leyendo', async () => {
    // Formato de antes de P2-C: gzip(JSON de los datos), sin sobre.
    const b64 = await b64AGzipB64(JSON.stringify(DATOS));
    archivos.set('backups/backup-2026-10-01-0900.json.gz', { data: b64 });
    expect(await BackupFolder.leer('backup-2026-10-01-0900.json.gz')).toEqual(DATOS);
  });

  it('autosave viejo en claro SIN comprimir también se sigue leyendo', async () => {
    // El archivo viejo es el JSON en bytes UTF-8, sin gzip.
    const bytes = new TextEncoder().encode(JSON.stringify(DATOS));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    archivos.set('backups/backup-2026-10-01-0900.json.gz', { data: btoa(bin) });
    expect(await BackupFolder.leer('backup-2026-10-01-0900.json.gz')).toEqual(DATOS);
  });

  it('con PIN: sin sesión pide el PIN, con PIN malo falla y el archivo sigue intacto', async () => {
    await establecerClaveSesionPin('1234');
    const nombre = await BackupFolder.guardar(DATOS, null);
    olvidarClaveSesionPin();

    // Sin PIN: PIN_REQUERIDO, no null silencioso
    await expect(BackupFolder.leer(nombre)).rejects.toMatchObject({ codigo: 'PIN_REQUERIDO' });
    expect(archivos.has('backups/' + nombre)).toBe(true);
    // PIN incorrecto: CLAVE_INCORRECTA y el archivo sigue ahí
    await expect(BackupFolder.leer(nombre, { pin: '0000' })).rejects.toMatchObject({
      codigo: 'CLAVE_INCORRECTA',
    });
    expect(archivos.has('backups/' + nombre)).toBe(true);
    // PIN correcto: se abre
    expect(await BackupFolder.leer(nombre, { pin: '1234' })).toEqual(DATOS);
    expect(archivos.has('backups/' + nombre)).toBe(true);
  }, 60000);

  it('PIN cambiado: el autosave viejo solo se abre con el PIN anterior', async () => {
    await establecerClaveSesionPin('1234');
    const viejo = await BackupFolder.guardar(DATOS, 'backup-viejo.json.gz');
    // El usuario cambia el PIN: los autosaves nuevos usan el nuevo.
    await establecerClaveSesionPin('5678');
    const nuevo = await BackupFolder.guardar({ ...DATOS, version: 12 }, 'backup-nuevo.json.gz');

    // El nuevo se abre con el PIN nuevo y con la sesión actual
    expect(await BackupFolder.leer(nuevo)).toEqual({ ...DATOS, version: 12 });
    // El viejo NO se abre con el PIN nuevo ni con la sesión nueva...
    olvidarClaveSesionPin();
    await expect(BackupFolder.leer(viejo, { pin: '5678' })).rejects.toMatchObject({
      codigo: 'CLAVE_INCORRECTA',
    });
    // ...pero sí con el PIN anterior, y el archivo nunca se borró
    expect(await BackupFolder.leer(viejo, { pin: '1234' })).toEqual(DATOS);
    expect(archivos.has('backups/' + viejo)).toBe(true);
  }, 60000);
});

describe('BackupFolder cifrado (web)', () => {
  it('guardar persiste el sobre cifrado en IndexedDB sin descargar nada', async () => {
    vi.mocked(esNativo).mockReturnValue(false);
    const urlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const clicks = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      clicks.push(this.download);
    });
    const nombre = await BackupFolder.guardar(DATOS, null);
    // Hallazgo 3 (prueba dos pestañas 2026-12-09): en web el respaldo ya
    // no es solo una descarga — queda guardado (cifrado) en este
    // navegador, se lista y se restaura. Tampoco se descarga: el autosave
    // dispara `guardar` cada 10 operaciones y llenaría Descargas.
    expect(clicks).toEqual([]);
    expect(urlSpy).not.toHaveBeenCalled();
    expect((await BackupFolder.listar()).map((f) => f.name)).toEqual([nombre]);
    // El sobre guardado es JSON cifrado v2 (nunca en claro) y se descifra
    // a los datos en este navegador.
    const sobre = await BackupFolder.leerCrudo(nombre);
    expect(sobre.cifrado).toBe(true);
    expect(JSON.stringify(sobre)).not.toContain('Café Secreto');
    expect(JSON.parse(await descifrarSobre(sobre))).toEqual(DATOS);
    expect(await BackupFolder.leer(nombre)).toEqual(DATOS);
    clickSpy.mockRestore();
    urlSpy.mockRestore();
  });
});

describe('backupAuto cifrado (IndexedDB)', () => {
  it('backupAuto guarda el sobre cifrado y se descifra con los datos actuales', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 100 });
    await useProductosStore().cargarProductos();
    const s = useBackupStore();
    await s.backupAuto();
    const rec = await db.config.get('backupAuto');
    expect(rec).toBeTruthy();
    expect(rec.value.cifrado).toBe(true);
    expect(rec.value.kdf.tipo).toBe('dispositivo');
    expect(JSON.stringify(rec.value)).not.toContain('Aceite');
    const datos = JSON.parse(await descifrarSobre(rec.value));
    expect(datos.productos).toHaveLength(1);
    expect(datos.productos[0].nombre).toBe('Aceite');
  });

  it('restaurarBackupAuto restaura el backupAuto cifrado (sin pedir nada)', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const s = useBackupStore();
    const sobre = await cifrarRespaldo(JSON.stringify(RESPALDO_MIN));
    s.ultimoBackup = { fecha: new Date().toISOString(), value: sobre };
    const ui = useUIStore();
    const confirmarSpy = vi.spyOn(ui, 'confirmar').mockImplementation(({ onOk }) => onOk());
    s.restaurarBackupAuto();
    await vi.waitFor(async () => expect(await db.productos.count()).toBe(1), { timeout: 60000 });
    expect(confirmarSpy).toHaveBeenCalled();
    expect((await db.productos.toArray())[0].nombre).toBe('Café');
  });

  it('restaurarBackupAuto sigue restaurando el backupAuto viejo en claro', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const s = useBackupStore();
    s.ultimoBackup = { fecha: new Date().toISOString(), value: RESPALDO_MIN };
    const ui = useUIStore();
    vi.spyOn(ui, 'confirmar').mockImplementation(({ onOk }) => onOk());
    s.restaurarBackupAuto();
    await vi.waitFor(async () => expect(await db.productos.count()).toBe(1), { timeout: 60000 });
    expect((await db.productos.toArray())[0].nombre).toBe('Café');
  });

  it('resolverDatosBackupAuto con sobre PIN pide el PIN; con PIN malo devuelve null', async () => {
    const ui = useUIStore();
    const preguntarSpy = vi.spyOn(ui, 'preguntar');
    const s = useBackupStore();
    await establecerClaveSesionPin('1234');
    const sobre = await cifrarRespaldo(JSON.stringify(RESPALDO_MIN));
    olvidarClaveSesionPin();

    preguntarSpy.mockResolvedValue('1234');
    const datos = await s.resolverDatosBackupAuto(sobre);
    expect(datos.productos[0].nombre).toBe('Café');
    expect(preguntarSpy).toHaveBeenCalled();

    preguntarSpy.mockResolvedValue('0000');
    expect(await s.resolverDatosBackupAuto(sobre)).toBeNull();
  }, 60000);
});

describe('importación detecta el sobre del autosave', () => {
  function espiarUI() {
    const ui = useUIStore();
    let onOkCapturado = null;
    const confirmarSpy = vi.spyOn(ui, 'confirmar').mockImplementation(({ onOk }) => {
      onOkCapturado = onOk;
    });
    const preguntarSpy = vi.spyOn(ui, 'preguntar');
    return { ui, confirmarSpy, preguntarSpy, onOk: () => onOkCapturado };
  }

  it('sobre de dispositivo: se abre solo, sin pedir contraseña, y muestra la preview', async () => {
    const sobre = await cifrarRespaldo(JSON.stringify(RESPALDO_MIN));
    const b = useBackupStore();
    const { confirmarSpy, preguntarSpy, onOk } = espiarUI();
    b.onImportFile(eventoInput(comoFile(new TextEncoder().encode(JSON.stringify(sobre)), 'backup.json')));
    await vi.waitFor(() => expect(confirmarSpy).toHaveBeenCalled(), { timeout: 60000 });
    expect(preguntarSpy).not.toHaveBeenCalled();
    expect(b.importPreview.nuevos.productos).toBe(1);
    await onOk()();
    await vi.waitFor(async () => expect(await db.productos.count()).toBe(1), { timeout: 60000 });
  });

  it('sobre de PIN: pide el PIN (no una contraseña) y con el PIN correcto importa', async () => {
    await establecerClaveSesionPin('1234');
    const sobre = await cifrarRespaldo(JSON.stringify(RESPALDO_MIN));
    olvidarClaveSesionPin();
    const b = useBackupStore();
    const { confirmarSpy, preguntarSpy, onOk } = espiarUI();
    preguntarSpy.mockResolvedValue('1234');
    b.onImportFile(eventoInput(comoFile(new TextEncoder().encode(JSON.stringify(sobre)), 'backup.json')));
    // El descifrado deriva PBKDF2 600k: con la suite cargada supera 1 s.
    await vi.waitFor(() => expect(confirmarSpy).toHaveBeenCalled(), { timeout: 60000 });
    expect(preguntarSpy).toHaveBeenCalled();
    expect(preguntarSpy.mock.calls[0][0].placeholder).toBe('PIN');
    await onOk()();
    await vi.waitFor(async () => expect(await db.productos.count()).toBe(1), { timeout: 60000 });
  }, 60000);

  it('sobre de PIN con PIN incorrecto: no importa nada y no pide más de 5 veces', async () => {
    await establecerClaveSesionPin('1234');
    const sobre = await cifrarRespaldo(JSON.stringify(RESPALDO_MIN));
    olvidarClaveSesionPin();
    const b = useBackupStore();
    const { confirmarSpy, preguntarSpy } = espiarUI();
    preguntarSpy.mockResolvedValue('0000');
    b.onImportFile(eventoInput(comoFile(new TextEncoder().encode(JSON.stringify(sobre)), 'backup.json')));
    // Cada intento deriva PBKDF2 600k: 5 intentos tardan varios segundos.
    await vi.waitFor(() => expect(preguntarSpy.mock.calls.length).toBeGreaterThanOrEqual(5), {
      timeout: 60000,
    });
    expect(confirmarSpy).not.toHaveBeenCalled();
    expect(await db.productos.count()).toBe(0);
  }, 120000);
});
