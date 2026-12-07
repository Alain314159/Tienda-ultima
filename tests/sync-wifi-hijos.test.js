/**
 * Hijos de SyncWifi (C-P9, lote r16): SyncProgreso, SyncQrCodigo,
 * SyncDescartes y el composable useDescartesSync (extraído de SyncWifi
 * en C-M3). Los tres componentes estaban al 0 % de cobertura.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import SyncProgreso from '../src/components/syncWifi/SyncProgreso.vue';
import SyncQrCodigo from '../src/components/syncWifi/SyncQrCodigo.vue';
import SyncDescartes from '../src/components/syncWifi/SyncDescartes.vue';
import { useDescartesSync } from '../src/components/syncWifi/useDescartesSync';

vi.mock('../src/sync/qr', () => ({
  qrACanvas: vi.fn(),
  ERROR_QR_VENDOR: 'qr-vendor-no-disponible',
}));
vi.mock('../src/sync/descartes', () => ({
  listarDescartesPagina: vi.fn(),
  restaurarDescarte: vi.fn(),
  NOMBRES_TABLAS_DESCARTES: { productos: 'Productos' },
}));
vi.mock('../src/stores/recarga', () => ({ recargarTodoStores: vi.fn(async () => {}) }));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { qrACanvas } from '../src/sync/qr';
import { listarDescartesPagina, restaurarDescarte } from '../src/sync/descartes';
import { recargarTodoStores } from '../src/stores/recarga';
import { toastMsg } from '../src/utils/toast';

const qrMock = vi.mocked(qrACanvas);
const listarMock = vi.mocked(listarDescartesPagina);
const restaurarMock = vi.mocked(restaurarDescarte);
const recargarMock = vi.mocked(recargarTodoStores);
const toastMock = vi.mocked(toastMsg);

const descarte = (id, motivo = 'reemplazado') => ({
  id,
  tabla: 'productos',
  registroId: 'p' + id,
  ts: 1765000000000,
  origen: 'wifi',
  motivo,
  datos: {},
});

beforeEach(() => {
  vi.clearAllMocks();
  qrMock.mockResolvedValue(undefined);
  restaurarMock.mockResolvedValue({ conservado: false });
});

describe('SyncProgreso', () => {
  const montar = (progreso) => mount(SyncProgreso, { props: { progreso } });

  it("fase 'conectando' y 'preparando' muestran su texto", () => {
    expect(montar({ fase: 'conectando', enviadas: 0, recibidas: 0, porEnviar: 0, porRecibir: 0 }).text()).toContain(
      'Conectando con el otro teléfono'
    );
    expect(montar({ fase: 'preparando', enviadas: 0, recibidas: 0, porEnviar: 0, porRecibir: 0 }).text()).toContain(
      'Preparando los datos'
    );
  });

  it('sincronizando muestra cuentas y la barra con el porcentaje', () => {
    const w = montar({ fase: 'sincronizando', enviadas: 3, recibidas: 2, porEnviar: 10, porRecibir: 10 });
    expect(w.text()).toContain('Enviados 3 de 10 · Recibidos 2 de 10');
    expect(w.find('.sync-barra-lleno').attributes('style')).toContain('width: 25%');
  });

  it('sin nada que enviar ni recibir el porcentaje es 0', () => {
    const w = montar({ fase: 'sincronizando', enviadas: 0, recibidas: 0, porEnviar: 0, porRecibir: 0 });
    expect(w.find('.sync-barra-lleno').attributes('style')).toContain('width: 0%');
  });
});

describe('SyncQrCodigo', () => {
  it('dibuja el código y muestra el canvas', async () => {
    const w = mount(SyncQrCodigo, { props: { codigo: 'TP1COABC' } });
    await flushPromises();
    expect(qrMock).toHaveBeenCalledTimes(1);
    expect(qrMock.mock.calls[0][1]).toBe('TP1COABC');
    expect(w.vm.codigoDibujado).toBe(true);
    expect(w.find('canvas').isVisible()).toBe(true);
  });

  it('si el vendor no cargó, avisa que el QR necesita internet', async () => {
    qrMock.mockRejectedValueOnce(new Error('qr-vendor-no-disponible'));
    const w = mount(SyncQrCodigo, { props: { codigo: 'TP1COABC' } });
    await flushPromises();
    expect(w.vm.codigoDibujado).toBe(false);
    expect(w.text()).toContain('necesita internet la primera vez');
  });

  it('si el código no cabe, avisa que se copie y se pegue', async () => {
    qrMock.mockRejectedValueOnce(new Error('code too long'));
    const w = mount(SyncQrCodigo, { props: { codigo: 'TP1COABC' } });
    await flushPromises();
    expect(w.text()).toContain('no cabe en un QR');
  });

  it('sin código no dibuja nada y avisa igual', async () => {
    const w = mount(SyncQrCodigo, { props: { codigo: '' } });
    await flushPromises();
    expect(qrMock).not.toHaveBeenCalled();
    expect(w.text()).toContain('no cabe en un QR');
  });

  it('redibuja cuando cambia el código', async () => {
    const w = mount(SyncQrCodigo, { props: { codigo: 'TP1COAAA' } });
    await flushPromises();
    await w.setProps({ codigo: 'TP1COBBB' });
    await flushPromises();
    expect(qrMock).toHaveBeenCalledTimes(2);
    expect(qrMock.mock.calls[1][1]).toBe('TP1COBBB');
  });
});

describe('SyncDescartes', () => {
  it('lista los descartes con su nombre de tabla y botón Restaurar', () => {
    const w = mount(SyncDescartes, { props: { descartes: [descarte(1), descarte(2)] } });
    expect(w.text()).toContain('Productos');
    expect(w.text()).toContain('fue reemplazada por una más nueva');
    expect(w.findAll('button')).toHaveLength(2);
  });

  it('restaurar llama al servicio, recarga y emite el evento', async () => {
    const d = descarte(1);
    const w = mount(SyncDescartes, { props: { descartes: [d] } });
    await w.find('button').trigger('click');
    await flushPromises();
    expect(restaurarMock).toHaveBeenCalledWith(d);
    expect(recargarMock).toHaveBeenCalledTimes(1);
    expect(w.emitted('restaurado')).toHaveLength(1);
    expect(toastMock).toHaveBeenCalledWith('Versión restaurada');
  });

  it('si la versión anterior quedó guardada, el toast lo dice', async () => {
    restaurarMock.mockResolvedValueOnce({ conservado: true });
    const w = mount(SyncDescartes, { props: { descartes: [descarte(1)] } });
    await w.find('button').trigger('click');
    await flushPromises();
    expect(toastMock).toHaveBeenCalledWith('Versión restaurada; la anterior quedó guardada como descarte');
  });

  it('«Mostrar más» emite mas y los inválidos se cuentan en singular y plural', () => {
    const w = mount(SyncDescartes, { props: { descartes: [descarte(1)], hayMas: true, invalidos: 1 } });
    expect(w.text()).toContain('1 versión descartada');
    expect(w.text()).toContain('no se puede restaurar');
    const mas = w.find('.sync-mas');
    expect(mas.exists()).toBe(true);
    mas.trigger('click');
    expect(w.emitted('mas')).toHaveLength(1);

    const w2 = mount(SyncDescartes, { props: { descartes: [], invalidos: 2 } });
    expect(w2.text()).toContain('2 versiones descartadas');
    expect(w2.text()).toContain('no se pueden restaurar');
  });

  it('sin descartes ni inválidos no renderiza nada', () => {
    const w = mount(SyncDescartes, { props: { descartes: [] } });
    expect(w.text()).toBe('');
  });
});

describe('useDescartesSync', () => {
  it('cargarDescartes pone la primera página y el cursor', async () => {
    listarMock.mockResolvedValueOnce({ items: [descarte(3), descarte(2)], hayMas: true, ultimoId: 2, invalidos: 1 });
    const c = useDescartesSync();
    await c.cargarDescartes();
    expect(listarMock).toHaveBeenCalledWith();
    expect(c.descartes.value).toHaveLength(2);
    expect(c.hayMasDescartes.value).toBe(true);
    expect(c.invalidosDescartes.value).toBe(1);
  });

  it('cargarMasDescartes concatena con el cursor y no hace nada sin más páginas', async () => {
    listarMock.mockResolvedValueOnce({ items: [descarte(3)], hayMas: true, ultimoId: 3, invalidos: 0 });
    const c = useDescartesSync();
    await c.cargarDescartes();
    listarMock.mockResolvedValueOnce({ items: [descarte(2)], hayMas: false, ultimoId: 2, invalidos: 0 });
    await c.cargarMasDescartes();
    expect(listarMock).toHaveBeenCalledWith({ ultimoId: 3 });
    expect(c.descartes.value.map((d) => d.id)).toEqual([3, 2]);
    expect(c.hayMasDescartes.value).toBe(false);
    await c.cargarMasDescartes();
    expect(listarMock).toHaveBeenCalledTimes(2);
  });

  it('cargarDescartes reinicia la lista desde la primera página', async () => {
    listarMock.mockResolvedValueOnce({ items: [descarte(3)], hayMas: true, ultimoId: 3, invalidos: 0 });
    const c = useDescartesSync();
    await c.cargarDescartes();
    listarMock.mockResolvedValueOnce({ items: [descarte(9)], hayMas: false, ultimoId: 9, invalidos: 0 });
    await c.cargarDescartes();
    expect(c.descartes.value.map((d) => d.id)).toEqual([9]);
  });
});
