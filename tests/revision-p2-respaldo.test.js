/**
 * Revisión independiente, P2 de respaldo/copia fuera:
 * - P2-1: en Android el export se escribe en Documents/backups/ (la
 *   única ruta que expone el FileProvider) y se comparte desde ahí;
 *   la lista/rotación/borrado de copias automáticas no se lo lleva.
 * - P2-2: el export cifrado pide el PIN antes que la contraseña.
 * - P2-3: compartir deja «pendiente de guardar fuera» (no registra
 *   copia fuera ni apaga el recordatorio hasta confirmar) y una sync
 *   con rechazados/cuarentena es parcial (no actualiza ultimaSyncNube).
 * - P2-5: filas locales en tablas retiradas (pasivos/auditorias)
 *   avisan al exportar de que no van en el respaldo.
 * - P3: repetir un gasto viejo no efectivo avisa de la conversión.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';

const archivos = new Map();
const shareNativo = vi.fn(async () => {});

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(async (o) => {
      archivos.set(o.path, { data: o.data });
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
    readdir: vi.fn(async (o) => ({
      files: [...archivos.keys()]
        .filter((k) => k.startsWith(o.path + '/'))
        .map((k) => ({ name: k.slice(o.path.length + 1) })),
    })),
    deleteFile: vi.fn(async (o) => {
      archivos.delete(o.path);
    }),
    getUri: vi.fn(async (o) => ({ uri: 'file:///Documents/' + o.path })),
    rmdir: vi.fn(async () => {}),
  },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: shareNativo } }));
vi.mock('../src/services/platform', () => ({ esNativo: vi.fn(() => false), plataforma: () => 'web' }));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
// La vuelta de sync importa los stores dormidos para comprobaciones
// posteriores; aquí no se prueban y el real arrastraría red.
vi.mock('../src/stores/useEmpleadoStore', () => ({
  useEmpleadoStore: () => ({
    haySesionEmpleado: false,
    comprobarVinculacion: async () => {},
    comprobarEstadoTrasSync: async () => {},
  }),
}));
vi.mock('../src/stores/useEquipoStore', () => ({
  useEquipoStore: () => ({ reintentarCortesMembresiaPendientes: async () => {} }),
}));

import { db } from '../src/db';
import { esNativo } from '../src/services/platform';
import { entregarArchivoRespaldo } from '../src/stores/backup/entregarArchivo';
import { BackupFolder } from '../src/services/backupFolder';
import { leerEstadoCopiaFuera } from '../src/services/copiaFuera';
import { avisoFilasLocalesNoRespaldables } from '../src/stores/exportar';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { toastMsg } from '../src/utils/toast';
import GastoForm from '../src/components/GastoForm.vue';

let shareOriginal;
let canShareOriginal;
let crearURLOriginal;
let clickOriginal;
let blobsDescargados;

beforeEach(async () => {
  setActivePinia(createPinia());
  archivos.clear();
  shareNativo.mockClear();
  vi.mocked(toastMsg).mockClear();
  vi.mocked(esNativo).mockReturnValue(false);
  await Promise.all([
    db.config.clear(),
    db.descartes.clear(),
    db.syncMeta.clear(),
    db.productos.clear(),
    db.cambios.clear(),
    db.table('pasivos').clear(),
    db.table('auditorias').clear(),
  ]);
  shareOriginal = navigator.share;
  canShareOriginal = navigator.canShare;
  crearURLOriginal = URL.createObjectURL;
  clickOriginal = HTMLAnchorElement.prototype.click;
  blobsDescargados = [];
  URL.createObjectURL = (b) => {
    blobsDescargados.push(b);
    return 'blob:falso';
  };
  HTMLAnchorElement.prototype.click = () => {};
});

afterEach(() => {
  if (shareOriginal === undefined) delete navigator.share;
  else navigator.share = shareOriginal;
  if (canShareOriginal === undefined) delete navigator.canShare;
  else navigator.canShare = canShareOriginal;
  URL.createObjectURL = crearURLOriginal;
  HTMLAnchorElement.prototype.click = clickOriginal;
  vi.restoreAllMocks();
});

describe('P2-1: compartir respaldo en Android va por Documents/backups/', () => {
  it('escribe el export bajo backups/ y comparte esa URI (la expuesta por file_paths.xml)', async () => {
    vi.mocked(esNativo).mockReturnValue(true);
    const r = await entregarArchivoRespaldo('{"hola":1}', 'respaldo-tienda-2026-12-22-120000.json');
    expect(r.compartido).toBe(true);
    expect(r.destino).toBe('Documentos/backups/respaldo-tienda-2026-12-22-120000.json');
    expect([...archivos.keys()]).toEqual(['backups/respaldo-tienda-2026-12-22-120000.json']);
    expect(shareNativo).toHaveBeenCalledTimes(1);
    expect(shareNativo.mock.calls[0][0].files).toEqual([
      'file:///Documents/backups/respaldo-tienda-2026-12-22-120000.json',
    ]);
  });

  it('el export .json en backups/ no se lista, no rota y borrarTodo no se lo lleva', async () => {
    vi.mocked(esNativo).mockReturnValue(true);
    archivos.set('backups/respaldo-cifrado-2026-12-22-120000.json', { data: 'e30=' });
    archivos.set('backups/backup-2026-12-22-120000.json.gz', { data: 'e30=' });
    const lista = await BackupFolder.listar();
    expect(lista.map((a) => a.name)).toEqual(['backup-2026-12-22-120000.json.gz']);
    await BackupFolder.rotar(0);
    expect(archivos.has('backups/respaldo-cifrado-2026-12-22-120000.json')).toBe(true);
    archivos.set('backups/backup-2026-12-22-130000.json.gz', { data: 'e30=' });
    const borrados = await BackupFolder.borrarTodo();
    expect(borrados).toBe(1);
    expect(archivos.has('backups/respaldo-cifrado-2026-12-22-120000.json')).toBe(true);
  });
});

describe('P2-2: export cifrado pide PIN antes que la contraseña', () => {
  it('con PIN activo y sin darlo, no pide contraseña ni exporta', async () => {
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    config.cfg.pin = '1234';
    const ui = useUIStore();
    const pedirPin = vi.spyOn(ui, 'pedirPin').mockImplementation(() => {});
    const preguntar = vi.spyOn(ui, 'preguntar');
    void useBackupStore().exportarCifrado();
    expect(pedirPin).toHaveBeenCalledTimes(1);
    expect(preguntar).not.toHaveBeenCalled();
    expect(blobsDescargados).toHaveLength(0);
  });

  it('tras el PIN, la contraseña se pide después (orden PIN → contraseña)', async () => {
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    config.cfg.pin = '1234';
    const ui = useUIStore();
    const pedirPin = vi.spyOn(ui, 'pedirPin').mockImplementation((cb) => cb());
    const preguntar = vi.spyOn(ui, 'preguntar').mockResolvedValue('123');
    await useBackupStore().exportarCifrado();
    expect(pedirPin.mock.invocationCallOrder[0]).toBeLessThan(preguntar.mock.invocationCallOrder[0]);
    // Contraseña corta: no se entrega nada.
    expect(blobsDescargados).toHaveLength(0);
  });
});

describe('P2-3: compartir no afirma la salida; confirma el usuario', () => {
  it('compartir completado deja pendiente y el recordatorio sigue; al confirmar se registra', async () => {
    navigator.canShare = () => true;
    navigator.share = vi.fn().mockResolvedValue(undefined);
    const backup = useBackupStore();
    const ui = useUIStore();
    await backup.exportar();
    expect(navigator.share).toHaveBeenCalledTimes(1);
    // No se afirma copia fuera: pendiente sí, marca de copia fuera no.
    expect(await db.config.get('ultimoExportCompartido')).toBeUndefined();
    expect((await db.config.get('exportCompartidoPendiente'))?.value).toBeTruthy();
    expect(backup.estadoCopiaFuera.exportCompartidoPendiente).toBeTruthy();
    expect(backup.estadoCopiaFuera.ultimaCopiaFuera).toBeNull();
    expect(backup.estadoCopiaFuera.recordatorioVencido).toBe(true);
    expect(vi.mocked(toastMsg).mock.calls.flat().join(' ')).toMatch(/pendiente de guardar fuera/);
    expect(vi.mocked(toastMsg).mock.calls.flat().join(' ')).not.toMatch(/ya tienes copia fuera/);
    // Diálogo de confirmación abierto; confirmar registra la copia fuera.
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toMatch(/guardado fuera/);
    ui.okConfirm();
    await vi.waitFor(async () => {
      expect((await db.config.get('ultimoExportCompartido'))?.value).toBeTruthy();
    });
    expect(await db.config.get('exportCompartidoPendiente')).toBeUndefined();
    expect(backup.estadoCopiaFuera.via).toBe('export-compartido');
    expect(backup.estadoCopiaFuera.recordatorioVencido).toBe(false);
  });

  it('sin confirmar, el pendiente se puede descartar desde el store (Ajustes)', async () => {
    navigator.canShare = () => true;
    navigator.share = vi.fn().mockResolvedValue(undefined);
    const backup = useBackupStore();
    await backup.exportar();
    expect(backup.estadoCopiaFuera.exportCompartidoPendiente).toBeTruthy();
    const estado = await backup.descartarCopiaFueraPendiente();
    expect(estado.exportCompartidoPendiente).toBeNull();
    expect(estado.ultimaCopiaFuera).toBeNull();
    expect(estado.recordatorioVencido).toBe(true);
  });
});

describe('P2-3: sync con rechazados/cuarentena es parcial, no copia fuera completa', () => {
  it('no actualiza ultimaSyncNube, el badge sigue y al subir todo sí cuenta', { timeout: 90000 }, async () => {
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10, stockMinimo: 0 });
    const clienteRechaza = {
      empujar: vi.fn(async () => ({
        aceptadas: 0,
        rechazadas: [{ tabla: 'productos', id: 'p1', motivo: 'inválido' }],
      })),
      tirar: vi.fn(async () => []),
    };
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente: clienteRechaza })).toBe(true);
    expect(await db.config.get('ultimaSyncNube')).toBeUndefined();
    expect((await db.config.get('ultimaSyncParcialNube'))?.value).toBeTruthy();
    expect(nube.ultimaSync).toBeNull();
    expect(nube.ultimaSyncParcial).toBeTruthy();
    expect(nube.ultimoResumen).toMatch(/incompleta/);
    expect(nube.pendientesRevision.totalParaBadge).toBeGreaterThan(0);
    const estado = await leerEstadoCopiaFuera();
    expect(estado.ultimaCopiaFuera).toBeNull();
    expect(estado.recordatorioVencido).toBe(true);

    // La siguiente vuelta sube lo de la cuarentena: ahora sí es completa.
    const clienteAcepta = {
      empujar: vi.fn(async () => ({ aceptadas: 1, rechazadas: [] })),
      tirar: vi.fn(async () => []),
    };
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente: clienteAcepta })).toBe(true);
    expect((await db.config.get('ultimaSyncNube'))?.value).toBeTruthy();
    expect(nube.ultimaSync).toBeTruthy();
    expect((await leerEstadoCopiaFuera()).via).toBe('sync');
  });
});

describe('P2-5: filas locales en tablas retiradas avisan al exportar', () => {
  it('sin filas no hay aviso; con auditorías el aviso dice que no viajan (pasivos ya viaja)', async () => {
    expect(await avisoFilasLocalesNoRespaldables()).toBeNull();
    await db.table('pasivos').put({ id: 'd1', acreedor: 'Banco', monto: 100, pagado: false });
    await db.table('auditorias').put({ id: 'a1', fechaInicio: '2026-01-01', estado: 'cerrada' });
    await db.table('auditorias').put({ id: 'a2', fechaInicio: '2026-02-01', estado: 'cerrada' });
    const aviso = await avisoFilasLocalesNoRespaldables();
    expect(aviso).toMatch(/2 auditorías/);
    expect(aviso).not.toMatch(/deudas/);
    expect(aviso).toMatch(/no van en el respaldo/);
  });

  it('exportar lleva pasivos en el respaldo y avisa solo de auditorías locales', async () => {
    delete navigator.share;
    delete navigator.canShare;
    await db.table('pasivos').put({
      id: 'd1',
      fecha: '2026-01-01T12:00:00.000Z',
      acreedor: 'Banco',
      monto: 100,
      pagado: false,
    });
    await db.table('auditorias').put({ id: 'a1', fechaInicio: '2026-01-01', estado: 'cerrada' });
    await useBackupStore().exportar();
    expect(blobsDescargados).toHaveLength(1);
    const datos = JSON.parse(await blobsDescargados[0].text());
    expect(datos.pasivos.map((x) => x.id)).toEqual(['d1']);
    expect(vi.mocked(toastMsg).mock.calls.flat().join(' ')).toMatch(/1 auditorías/);
  });
});

describe('P3: repetir gasto viejo no efectivo avisa de la conversión', () => {
  it('gasto por transferencia: avisa que al repetirlo saldrá de caja en efectivo', async () => {
    const gastos = useGastosStore();
    gastos.gastos = [
      {
        id: 'g1',
        fecha: '2026-01-01',
        categoria: 'Otros',
        concepto: 'Luz',
        monto: 50,
        metodoPago: 'transferencia',
        saleDeCaja: false,
      },
    ];
    const w = mount(GastoForm, { global: { stubs: { icon: true } } });
    w.vm.repetirGasto('g1');
    expect(vi.mocked(toastMsg).mock.calls.flat().join(' ')).toMatch(/saldrá de caja/);
    w.unmount();
  });

  it('gasto en efectivo de caja: sin aviso', async () => {
    const gastos = useGastosStore();
    gastos.gastos = [
      {
        id: 'g2',
        fecha: '2026-01-01',
        categoria: 'Otros',
        concepto: 'Pan',
        monto: 20,
        metodoPago: 'efectivo',
        saleDeCaja: true,
      },
    ];
    const w = mount(GastoForm, { global: { stubs: { icon: true } } });
    w.vm.repetirGasto('g2');
    expect(vi.mocked(toastMsg).mock.calls.flat().join(' ')).not.toMatch(/saldrá de caja/);
    w.unmount();
  });
});
