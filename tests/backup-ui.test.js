/**
 * Tests PROFUNDOS de BackupPanel + useBackupStore — Área 8 de la campaña
 * de cobertura profunda (80-90% de la app).
 *
 * El panel del respaldo automático (lista, backup ahora, restaurar con
 * confirmación propia) con el servicio BackupFolder moqueado, y los flujos
 * del store: backupAuto (local), safety net pre-import y la
 * zona peligrosa de borrarTodo con doble confirmación.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { descifrarSobre } from '../src/services/claveRespaldo';

const mockInfo = vi.fn();
const mockListar = vi.fn();
const mockGuardar = vi.fn();
const mockLeer = vi.fn();
const mockLeerCrudo = vi.fn();
const mockDescargar = vi.fn();
const mockRotar = vi.fn();
let mockEsNativo = false;

// R3 P1 (revisión final): BackupPanel migró a reka-ui Dialog; el Dialog
// real no renderiza su contenido en happy-dom, así que se usa el mismo stub
// passthrough que en tests/accesibilidad-r11.test.js.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    AlertDialogRoot: raiz('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

vi.mock('../src/services/backupFolder', () => ({
  KEY_LISTA_WEB: 'backupsWeb',
  esErrorCuota: (e) => e?.name === 'QuotaExceededError',
  fechaDeBackup: (a) => a?.fecha ?? null,
  BackupFolder: {
    info: (...a) => mockInfo(...a),
    listar: (...a) => mockListar(...a),
    guardar: (...a) => mockGuardar(...a),
    leer: (...a) => mockLeer(...a),
    leerCrudo: (...a) => mockLeerCrudo(...a),
    rotar: (...a) => mockRotar(...a),
    borrarTodo: async () => 0,
  },
}));
vi.mock('../src/stores/backup/entregarArchivo', () => ({
  descargar: (...a) => mockDescargar(...a),
  entregarArchivoRespaldo: vi.fn(async () => ({ destino: null, compartido: false, cancelado: true })),
}));
vi.mock('../src/services/platform', () => ({
  esNativo: () => mockEsNativo,
}));

async function esperar(cond, ms = 3000) {
  const fin = Date.now() + ms;
  while (!(await cond()) && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

const RESPALDO_MIN = {
  version: '6.0',
  fecha: new Date().toISOString(),
  productos: [],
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
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  mockEsNativo = false;
  mockInfo.mockReset().mockResolvedValue({ cantidad: 0, ultimo: null });
  mockListar.mockReset().mockResolvedValue([]);
  mockGuardar.mockReset().mockResolvedValue('backup-2026-10-14-1000.json.gz');
  mockLeer.mockReset().mockResolvedValue(null);
  mockLeerCrudo.mockReset().mockResolvedValue({ version: 2, cifrado: true });
  mockDescargar.mockReset();
  mockRotar.mockReset().mockResolvedValue(undefined);
  await Promise.all([db.config.clear(), db.productos.clear()]);
  await useConfigStore().cargarCfg?.();
});

// ============================================================
// BackupPanel (servicio moqueado)
// ============================================================
describe('BackupPanel', () => {
  async function montar() {
    const { default: BackupPanel } = await import('../src/components/BackupPanel.vue');
    const { default: AppIcon } = await import('../src/components/AppIcon.vue');
    const w = mount(BackupPanel, { global: { components: { Icon: AppIcon } } });
    await flushPromises();
    return w;
  }

  it('muestra estado inicial, lista vacía y aviso de modo web', async () => {
    mockInfo.mockResolvedValue({ cantidad: 3, ultimo: '2026-10-14 08:00' });
    const w = await montar();
    expect(w.text()).toContain('2026-10-14 08:00');
    expect(w.text()).toContain('3');
    expect(w.text()).toContain('Sin copias todavía');
    // Hallazgo 3 (prueba dos pestañas 2026-12-09): en web ya no se
    // descargan solos; se guardan cifrados en este navegador.
    expect(w.text()).toContain('se guardan cifradas en este navegador');
    expect(w.text()).toContain('copia en este teléfono, no copia fuera');
    expect(w.text()).toContain('Este navegador');
    expect(w.find('.btn.warn').attributes('disabled')).toBeDefined();
    w.unmount();
  });

  it('en nativo avisa que los archivos van cifrados', async () => {
    mockEsNativo = true;
    const w = await montar();
    expect(w.text()).toContain('Estas copias viven en este teléfono');
    expect(w.text()).not.toContain('se guardan cifradas en este navegador');
    w.unmount();
  });

  it('Backup ahora: guarda los datos de los stores, rota y recarga la lista', async () => {
    mockGuardar.mockResolvedValue('backup-nuevo.json.gz');
    mockListar.mockResolvedValueOnce([]).mockResolvedValue([{ name: 'backup-nuevo.json.gz' }]);
    const w = await montar();
    await w.find('.btn.pri').trigger('click');
    await flushPromises();

    expect(mockGuardar).toHaveBeenCalledTimes(1);
    const datos = mockGuardar.mock.calls[0][0];
    expect(datos).toHaveProperty('productos');
    expect(datos).toHaveProperty('ventas');
    expect(mockRotar).toHaveBeenCalledWith(30);
    expect(w.text()).toContain('Copia guardada en este teléfono: backup-nuevo.json.gz');
    expect(w.text()).toContain('backup-nuevo.json.gz');
    w.unmount();
  });

  it('Descargar (solo web): descarga el sobre como archivo .json', async () => {
    mockListar.mockResolvedValue([{ name: 'backup-2026-10-14.json.gz' }]);
    const w = await montar();
    await w
      .findAll('button')
      .filter((b) => b.text().trim() === 'Descargar')[0]
      .trigger('click');
    await flushPromises();

    expect(mockLeerCrudo).toHaveBeenCalledWith('backup-2026-10-14.json.gz');
    expect(mockDescargar).toHaveBeenCalledTimes(1);
    const [blob, nombre] = mockDescargar.mock.calls[0];
    expect(nombre).toBe('backup-2026-10-14.json');
    // happy-dom Blob no tiene .text(): leer con FileReader
    const texto = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = rej;
      r.readAsText(blob);
    });
    expect(JSON.parse(texto)).toEqual({ version: 2, cifrado: true });
    expect(w.text()).toContain('Copia fuera del teléfono descargada: backup-2026-10-14.json');
    w.unmount();
  });

  it('en nativo no hay botón Descargar (el archivo ya está en Documents)', async () => {
    mockEsNativo = true;
    mockListar.mockResolvedValue([{ name: 'backup-2026-10-14.json.gz' }]);
    const w = await montar();
    expect(w.findAll('button').filter((b) => b.text().trim() === 'Descargar')).toHaveLength(0);
    w.unmount();
  });

  it('restaurar un archivo: confirmación propia → leer → emit restore', async () => {
    mockListar.mockResolvedValue([{ name: 'backup-2026-10-14.json.gz' }]);
    mockLeer.mockResolvedValue(RESPALDO_MIN);
    const w = await montar();
    await w
      .findAll('button')
      .filter((b) => b.text().trim() === 'Restaurar')[0]
      .trigger('click');
    await flushPromises();

    const ui = useUIStore();
    expect(ui.confirm.titulo).toBe('Restaurar copia de este teléfono');
    expect(ui.confirm.msg).toContain('TODOS los datos');
    expect(mockLeer).not.toHaveBeenCalled();

    ui.okConfirm();
    await flushPromises();
    expect(mockLeer).toHaveBeenCalledWith('backup-2026-10-14.json.gz');
    expect(w.emitted('restore')[0]).toEqual([RESPALDO_MIN]);
    expect(w.text()).toContain('Copia restaurada');
    w.unmount();
  });

  it('restaurar el más reciente toma el primer archivo de la lista', async () => {
    mockListar.mockResolvedValue([{ name: 'a.json.gz' }, { name: 'b.json.gz' }]);
    mockLeer.mockResolvedValue(RESPALDO_MIN);
    const w = await montar();
    await w.find('.btn.warn').trigger('click');
    await flushPromises();
    useUIStore().okConfirm();
    await flushPromises();
    expect(mockLeer).toHaveBeenCalledWith('a.json.gz');
    w.unmount();
  });

  it('error de lectura: mensaje de error y sin emit', async () => {
    mockListar.mockResolvedValue([{ name: 'roto.json.gz' }]);
    mockLeer.mockRejectedValue(new Error('corrupto'));
    const w = await montar();
    await w
      .findAll('button')
      .filter((b) => b.text().trim() === 'Restaurar')[0]
      .trigger('click');
    await flushPromises();
    useUIStore().okConfirm();
    await flushPromises();
    expect(w.text()).toContain('No se pudo restaurar la copia: corrupto.');
    expect(w.emitted('restore')).toBeUndefined();
    w.unmount();
  });

  it('error cargando lista: mensaje de error visible', async () => {
    mockInfo.mockRejectedValue(new Error('sin permisos'));
    const w = await montar();
    expect(w.text()).toContain('No se pudo cargar la lista de copias de este teléfono: sin permisos.');
    w.unmount();
  });

  it('el botón × emite close', async () => {
    const w = await montar();
    await w.find('.modal-title .link-btn').trigger('click');
    expect(w.emitted('close')).toHaveLength(1);
    w.unmount();
  });
});

// ============================================================
// useBackupStore — backupAuto, safety net y zona peligrosa
// ============================================================
describe('useBackupStore: backupAuto', () => {
  it('escribe el respaldo local en db.config, también con la base vacía', async () => {
    const s = useBackupStore();
    await s.backupAuto();

    const rec = await db.config.get('backupAuto');
    expect(rec).toBeTruthy();
    // P2-C (1.11): backupAuto ya no guarda los datos en claro, sino un
    // sobre cifrado v2: para afirmar sobre el contenido hay que descifrar.
    expect(rec.value.cifrado).toBe(true);
    const datos = JSON.parse(await descifrarSobre(rec.value));
    expect(datos).toHaveProperty('productos');
    expect(rec.fecha).toBeTruthy();
  });

  it('con datos: guarda el respaldo local con los productos', async () => {
    const { useProductosStore } = await import('../src/stores/useProductosStore');
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 100 });
    await useProductosStore().cargarProductos();

    const s = useBackupStore();
    await s.backupAuto();

    const rec = await db.config.get('backupAuto');
    expect(rec).toBeTruthy();
    expect(JSON.stringify(rec.value)).not.toContain('Aceite');
    const datos = JSON.parse(await descifrarSobre(rec.value));
    expect(datos.productos).toHaveLength(1);
    expect(datos.productos[0].nombre).toBe('Aceite');
  });
});

describe('useBackupStore: restauraciones y safety net', () => {
  it('restaurarBackupAuto: sin último backup no hace nada; con él, confirma e importa', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const s = useBackupStore();
    s.restaurarBackupAuto();
    expect(useUIStore().confirm.activo).toBe(false);

    s.ultimoBackup = { fecha: '2026-10-14T08:00:00.000Z', value: RESPALDO_MIN };
    s.restaurarBackupAuto();
    const ui = useUIStore();
    expect(ui.confirm.titulo).toBe('Restaurar la copia de este teléfono');
    expect(ui.confirm.msg).toContain('14/10/26');
    ui.ajustesAbierto = true;
    ui.okConfirm();
    await esperar(() => useUIStore().ajustesAbierto === false);
  });

  it('onRestoreBackup: importa y avisa; con datos inválidos avisa del error', async () => {
    const okSpy = vi.spyOn(toast, 'success').mockImplementation(() => {});
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    const s = useBackupStore();
    await s.onRestoreBackup(RESPALDO_MIN);
    expect(okSpy).toHaveBeenCalled();

    await s.onRestoreBackup({ ...RESPALDO_MIN, ventas: [{ id: 'v1' }] }); // inválido
    expect(errSpy).toHaveBeenCalled();
  });

  it('cargarPreImportInfo y restaurarPreImport: la red de seguridad del import', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'warning').mockImplementation(() => {});
    const s = useBackupStore();

    // Sin registro previo
    await s.cargarPreImportInfo();
    expect(s.preImportDisponible).toBe(false);
    s.restaurarPreImport();
    await flushPromises();
    expect(useUIStore().confirm.activo).toBe(false); // no hay nada que confirmar

    // Con registro previo
    await db.config.put({ key: 'preImportBackup', value: RESPALDO_MIN, fecha: '2026-10-13T20:00:00.000Z' });
    await s.cargarPreImportInfo();
    expect(s.preImportDisponible).toBe(true);
    expect(s.preImportFecha).toBe('2026-10-13T20:00:00.000Z');

    s.restaurarPreImport();
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.titulo).toBe('Deshacer importación');
    ui.okConfirm();
    await esperar(() => vi.mocked(toast.success).mock.calls.some((c) => c[0] === 'Datos restaurados'));

    // P2-4 (revisión oleada APK+dinero): deshacer CONSUME la copia
    // previa. Antes quedaba guardada y el botón seguía ofreciendo
    // restaurar ese estado viejo días después, pisando lo nuevo.
    expect(s.preImportDisponible).toBe(false);
    expect(s.preImportFecha).toBeNull();
    expect(await db.config.get('preImportBackup')).toBeUndefined();
    await s.cargarPreImportInfo();
    expect(s.preImportDisponible).toBe(false);
    s.restaurarPreImport();
    await flushPromises();
    expect(useUIStore().confirm.activo).toBe(false);
  });
});

describe('useBackupStore: borrarTodo (zona peligrosa)', () => {
  it('doble confirmación: BORRAR exacto limpia todo; otra cosa cancela', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'warning').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'X', precio: 1 });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [],
      total: 0,
      ganancia: 0,
      anulada: false,
    });
    await db.config.put({ key: 'cfg', value: { nombreTienda: 'T' } });

    const s = useBackupStore();
    const ui = useUIStore();
    s.borrarTodo();
    await flushPromises();
    expect(ui.confirm.titulo).toContain('Borrar todo de este teléfono');
    ui.okConfirm();
    await flushPromises();

    // Prompt final: texto incorrecto → cancelado, datos intactos
    expect(ui.prompt.activo).toBe(true);
    ui.prompt.value = 'borrar';
    ui.okPrompt();
    await flushPromises();
    expect(await db.productos.count()).toBe(1);

    // Texto exacto → borra todo
    s.borrarTodo();
    await flushPromises();
    ui.okConfirm();
    await flushPromises();
    ui.prompt.value = 'BORRAR';
    ui.okPrompt();
    await esperar(async () => (await db.productos.count()) === 0);

    expect(await db.productos.count()).toBe(0);
    expect(await db.ventas.count()).toBe(0);
    expect(await db.config.count()).toBe(0);
  });
});
