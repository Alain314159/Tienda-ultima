/**
 * Frente respaldo visible y recompartir (z12-4/31) + cuarentena con
 * salida accionable (z13-14):
 * - Cada copia del panel se puede compartir otra vez sin re-exportar;
 *   la portable (PIN) deja el pendiente de confirmación con la fecha
 *   DEL ARCHIVO, y la de clave de dispositivo avisa antes y no cuenta
 *   como copia fuera.
 * - Compartir pide PIN si está activo, como cualquier export.
 * - Los registros sin subir se listan descritos (qué son, desde
 *   cuándo, intentos) y tienen salida: reintentar (reinicia intentos)
 *   o descartar (sale de pendientes sin borrar el registro local).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

const mockInfo = vi.fn();
const mockListar = vi.fn();
const mockLeerCrudo = vi.fn();
const mockEntregar = vi.fn();
vi.mock('../src/services/backupFolder', () => ({
  KEY_LISTA_WEB: 'backupsWeb',
  esErrorCuota: () => false,
  fechaDeBackup: (a) => (a?.fecha ? new Date(a.fecha) : null),
  BackupFolder: {
    info: (...a) => mockInfo(...a),
    listar: (...a) => mockListar(...a),
    guardar: vi.fn(),
    leer: vi.fn(),
    leerCrudo: (...a) => mockLeerCrudo(...a),
    rotar: vi.fn(),
    borrarTodo: async () => 0,
  },
}));
vi.mock('../src/stores/backup/entregarArchivo', () => ({
  descargar: vi.fn(),
  entregarArchivoRespaldo: (...a) => mockEntregar(...a),
}));
vi.mock('../src/services/platform', () => ({ esNativo: () => true }));

import { db } from '../src/db';
import { useUIStore } from '../src/stores/useUIStore';
import { tipoSobreCopia } from '../src/stores/backup/copiaFuera';
import {
  listarRegistrosSinSubir,
  reintentarRegistroSinSubir,
  descartarRegistroSinSubir,
} from '../src/sync/cuarentenaAcciones';
import { leerEstadoPendientesRevision } from '../src/sync/estadoRevision';
import SyncDescartes from '../src/components/syncWifi/SyncDescartes.vue';

const COPIA = { name: 'backup-2026-12-20-100000.json.gz', fecha: '2026-12-20T10:00:00.000Z' };
const SOBRE_PIN = { version: 2, cifrado: true, kdf: { tipo: 'pin' }, salt: 'x', iv: 'y', data: 'z' };
const SOBRE_DISPOSITIVO = { version: 2, cifrado: true, kdf: { tipo: 'dispositivo' }, salt: 'x', iv: 'y', data: 'z' };

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  mockInfo.mockResolvedValue({ cantidad: 1, ultimo: COPIA.name });
  mockListar.mockResolvedValue([COPIA]);
  mockLeerCrudo.mockResolvedValue(SOBRE_PIN);
  mockEntregar.mockResolvedValue({ destino: 'Documentos/backups/' + COPIA.name, compartido: true, cancelado: false });
  await Promise.all([
    db.config.clear(),
    db.syncMeta.clear(),
    db.descartes.clear(),
    db.productos.clear(),
    db.ventas.clear(),
  ]);
});

async function montarPanel() {
  const { default: BackupPanel } = await import('../src/components/BackupPanel.vue');
  const { default: AppIcon } = await import('../src/components/AppIcon.vue');
  const w = mount(BackupPanel, { global: { components: { Icon: AppIcon } } });
  await flushPromises();
  return w;
}

describe('tipo de sobre: qué abre fuera y qué no', () => {
  it('distingue PIN portable, dispositivo, cifrada y sin cifrar', () => {
    expect(tipoSobreCopia(SOBRE_PIN)).toBe('pin');
    expect(tipoSobreCopia(SOBRE_DISPOSITIVO)).toBe('dispositivo');
    expect(tipoSobreCopia({ cifrado: true })).toBe('cifrada');
    expect(tipoSobreCopia({ productos: [] })).toBe('sin-cifrar');
    expect(tipoSobreCopia(null)).toBe('desconocida');
  });
});

describe('BackupPanel: recompartir una copia guardada', () => {
  it('copia PIN: comparte sin re-exportar y el pendiente lleva la fecha del archivo', async () => {
    const w = await montarPanel();
    expect(w.text()).toContain('Copia fuera del teléfono');
    expect(w.text()).toContain('Ninguna todavía');
    expect(w.text()).toContain('Más reciente');
    await w.find('[data-accion="compartir-copia"]').trigger('click');
    await flushPromises();
    expect(mockEntregar).toHaveBeenCalledTimes(1);
    expect(mockEntregar.mock.calls[0][1]).toBe('backup-2026-12-20-100000.json');
    // Pendiente sí, con la edad real del archivo; copia fuera todavía no.
    expect((await db.config.get('exportCompartidoPendiente'))?.value).toBe(COPIA.fecha);
    expect(await db.config.get('ultimoExportCompartido')).toBeUndefined();
    await vi.waitFor(() => expect(w.text()).toContain('pendiente de confirmar que quedó guardada fuera'));
    w.unmount();
  });

  it('copia de dispositivo: avisa antes y compartirla no cuenta como copia fuera', async () => {
    mockLeerCrudo.mockResolvedValue(SOBRE_DISPOSITIVO);
    const w = await montarPanel();
    await w.find('[data-accion="compartir-copia"]').trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.titulo).toBe('Esta copia solo se abre en este teléfono');
    expect(mockEntregar).not.toHaveBeenCalled();
    ui.okConfirm();
    await flushPromises();
    expect(mockEntregar).toHaveBeenCalledTimes(1);
    expect(await db.config.get('exportCompartidoPendiente')).toBeUndefined();
    expect(w.text()).toContain('no cuenta como copia fuera');
    w.unmount();
  });

  it('con PIN activo, compartir pide PIN y no entrega nada sin él', async () => {
    const w = await montarPanel();
    const ui = useUIStore();
    const pedirPin = vi.spyOn(ui, 'pedirPin').mockImplementation(() => {});
    await w.find('[data-accion="compartir-copia"]').trigger('click');
    await flushPromises();
    expect(pedirPin).toHaveBeenCalledTimes(1);
    expect(mockEntregar).not.toHaveBeenCalled();
    w.unmount();
  });
});

describe('registros sin subir: ver cuáles y darles salida', () => {
  async function sembrar() {
    await db.ventas.put({
      id: 'v1',
      fecha: '2026-12-20T09:00:00.000Z',
      items: [{ nombre: 'Café molido', precio: 100, cantidad: 1 }],
      total: 100,
      ganancia: 40,
      anulada: false,
    });
    await db.productos.put({ id: 'p1', nombre: 'Azúcar', precio: 250, stockMinimo: 1, archivado: false });
    await db.syncMeta.put({
      clave: 'nube_cuarentena',
      value: {
        'ventas\u0000v1': { tabla: 'ventas', id: 'v1', motivo: 'rechazada', intentos: 3, ts: 1, desde: 2000 },
        'productos\u0000p1': { tabla: 'productos', id: 'p1', motivo: 'rechazada', intentos: 1, ts: 1, desde: 1000 },
      },
    });
    await db.descartes.bulkAdd([
      { tabla: 'ventas', registroId: 'v1', ts: 1, origen: 'nube', motivo: 'rechazado-servidor', datos: {} },
      { tabla: 'productos', registroId: 'p1', ts: 1, origen: 'nube', motivo: 'rechazado-servidor', datos: {} },
    ]);
  }

  it('lista cada registro descrito, con intentos y agotado', async () => {
    await sembrar();
    const lista = await listarRegistrosSinSubir();
    expect(lista).toHaveLength(2);
    expect(lista[0]).toMatchObject({ tabla: 'ventas', etiquetaTabla: 'Ventas', intentos: 3, agotado: true });
    expect(lista[0].descripcion).toContain('Café molido');
    expect(lista[0].descripcion).toContain('$100.00');
    expect(lista[1].descripcion).toContain('Azúcar');
    expect(lista[1].agotado).toBe(false);
  });

  it('reintentar reinicia los intentos sin tocar el registro', async () => {
    await sembrar();
    expect(await reintentarRegistroSinSubir('ventas', 'v1')).toBe(true);
    const lista = await listarRegistrosSinSubir();
    expect(lista.find((r) => r.id === 'v1')).toMatchObject({ intentos: 0, agotado: false });
    expect(await db.ventas.get('v1')).toBeTruthy();
    expect(await reintentarRegistroSinSubir('ventas', 'no-esta')).toBe(false);
  });

  it('descartar sale de pendientes, borra el rastro y no borra el registro local', async () => {
    await sembrar();
    expect((await leerEstadoPendientesRevision()).totalParaBadge).toBe(2);
    expect(await descartarRegistroSinSubir('ventas', 'v1')).toBe(true);
    expect((await listarRegistrosSinSubir()).map((r) => r.id)).toEqual(['p1']);
    expect(await db.descartes.count()).toBe(1);
    expect((await leerEstadoPendientesRevision()).totalParaBadge).toBe(1);
    expect(await db.ventas.get('v1')).toBeTruthy();
    expect(await descartarRegistroSinSubir('ventas', 'v1')).toBe(false);
  });

  it('la pantalla muestra qué es y emite reintentar/descartar', async () => {
    await sembrar();
    const sinSubir = await listarRegistrosSinSubir();
    const w = mount(SyncDescartes, { props: { descartes: [], sinSubir, rechazadosServidor: 2 } });
    expect(w.text()).toContain('Sin subir a la nube');
    expect(w.text()).toContain('Café molido');
    expect(w.text()).toContain('ya no se reintenta solo');
    // Con la lista visible no se repite el conteo genérico.
    expect(w.text()).not.toContain('La nube no aceptó 2 cosas');
    const botones = w.findAll('button');
    await botones.filter((b) => b.text() === 'Reintentar ahora')[0].trigger('click');
    await botones.filter((b) => b.text() === 'Descartar')[0].trigger('click');
    expect(w.emitted('reintentar-sin-subir')[0][0]).toMatchObject({ tabla: 'ventas', id: 'v1' });
    expect(w.emitted('descartar-sin-subir')[0][0]).toMatchObject({ tabla: 'ventas', id: 'v1' });
  });
});
