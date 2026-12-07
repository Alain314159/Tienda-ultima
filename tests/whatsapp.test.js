/**
 * Tests de la cobranza de fiados por WhatsApp (falta #2 del segundo
 * informe de mercado).
 * - Texto del recordatorio: nombre, lo que debe, desde cuándo y el
 *   vencimiento (sin vencimiento no se inventa ninguno).
 * - Teléfono: móvil cubano sin código de país se completa con 53;
 *   teléfonos inválidos no generan número.
 * - URL wa.me: con teléfono abre el chat de ese contacto; sin teléfono
 *   abre el selector.
 * - compartirPorWhatsApp: Share de Capacitor primero, navigator.share
 *   después, wa.me como último recurso; cancelar no sigue al fallback
 *   ni avisa de error.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

const shareState = vi.hoisted(() => ({ comportamiento: 'ok', llamadas: [] }));

vi.mock('@capacitor/share', () => ({
  Share: {
    share: vi.fn(async (opts) => {
      shareState.llamadas.push(opts);
      if (shareState.comportamiento === 'abortar') {
        const e = new Error('User cancelled');
        e.name = 'AbortError';
        throw e;
      }
      if (shareState.comportamiento === 'no-disponible') throw new Error('Share API not available');
    }),
  },
}));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import {
  normalizarTelefonoWa,
  urlWhatsApp,
  fechaCortaSinZona,
  generarTextoRecordatorioFiado,
  generarTextoRecordatorioCliente,
} from '../src/utils/whatsapp';
import { useCompartir } from '../src/composables/useCompartir';
import { toastMsg } from '../src/utils/toast';

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  shareState.comportamiento = 'ok';
  shareState.llamadas = [];
  Object.defineProperty(window, 'open', { value: vi.fn(), configurable: true });
});

describe('normalizarTelefonoWa', () => {
  it('móvil cubano de 8 dígitos se completa con 53', () => {
    expect(normalizarTelefonoWa('58154333')).toBe('5358154333');
    expect(normalizarTelefonoWa('58 15 43 33')).toBe('5358154333');
    expect(normalizarTelefonoWa('+53 58154333')).toBe('5358154333');
    expect(normalizarTelefonoWa('005358154333')).toBe('5358154333');
  });

  it('número ya internacional se deja como está', () => {
    expect(normalizarTelefonoWa('5358154333')).toBe('5358154333');
    expect(normalizarTelefonoWa('+1 555 123 4567')).toBe('15551234567');
  });

  it('teléfono inválido o vacío devuelve vacío', () => {
    expect(normalizarTelefonoWa('')).toBe('');
    expect(normalizarTelefonoWa('123')).toBe('');
    expect(normalizarTelefonoWa('abc')).toBe('');
    expect(normalizarTelefonoWa('123456789012345678')).toBe('');
  });
});

describe('urlWhatsApp', () => {
  it('con teléfono abre el chat de ese contacto con el texto codificado', () => {
    const url = urlWhatsApp('Hola María', '58154333');
    expect(url).toBe('https://wa.me/5358154333?text=' + encodeURIComponent('Hola María'));
  });

  it('sin teléfono abre el selector con el texto', () => {
    const url = urlWhatsApp('Hola');
    expect(url).toBe('https://wa.me/?text=' + encodeURIComponent('Hola'));
  });
});

describe('fechaCortaSinZona', () => {
  it('YYYY-MM-DD no cae al día anterior por la zona horaria', () => {
    expect(fechaCortaSinZona('2026-12-09')).toBe('09/12/26');
    expect(fechaCortaSinZona('2026-01-05')).toBe('05/01/26');
  });

  it('sin fecha devuelve vacío', () => {
    expect(fechaCortaSinZona(null)).toBe('');
    expect(fechaCortaSinZona(undefined)).toBe('');
  });
});

describe('generarTextoRecordatorioFiado', () => {
  it('lleva nombre, saldo, fecha de la venta y vencimiento', () => {
    const texto = generarTextoRecordatorioFiado({
      nombreTienda: 'Tienda Pro',
      cliente: 'María',
      saldo: 1500,
      fechaVenta: '2026-12-02T10:00:00.000Z',
      fechaVencimiento: '2026-12-09',
    });
    expect(texto).toContain('Hola María, te escribe *Tienda Pro*.');
    expect(texto).toContain('saldo pendiente de *$1,500.00*');
    expect(texto).toContain('por tu compra del 02/12/26.');
    expect(texto).toContain('Fecha límite de pago: 09/12/26.');
    expect(texto).toContain('¡Gracias!');
  });

  it('sin vencimiento no inventa fecha límite', () => {
    const texto = generarTextoRecordatorioFiado({
      nombreTienda: 'Tienda Pro',
      cliente: 'María',
      saldo: 500,
      fechaVenta: '2026-12-02T10:00:00.000Z',
      fechaVencimiento: null,
    });
    expect(texto).not.toContain('Fecha límite');
    expect(texto).toContain('saldo pendiente de *$500.00*');
  });
});

describe('generarTextoRecordatorioCliente', () => {
  it('resume el saldo total, la compra más antigua y el vencimiento más cercano', () => {
    const texto = generarTextoRecordatorioCliente({
      nombreTienda: 'La Esquina',
      cliente: 'Pedro',
      saldoTotal: 3200,
      fechaMasAntigua: '2026-11-20T10:00:00.000Z',
      vencimientoMasCercano: '2026-12-05',
    });
    expect(texto).toContain('Hola Pedro, te escribe *La Esquina*.');
    expect(texto).toContain('saldo pendiente total de *$3,200.00*');
    expect(texto).toContain('Tu compra más antigua es del 20/11/26.');
    expect(texto).toContain('La fecha límite más cercana es el 05/12/26.');
  });

  it('sin fechas conocidas solo lleva el saldo total', () => {
    const texto = generarTextoRecordatorioCliente({
      nombreTienda: 'Tienda Pro',
      cliente: 'Pedro',
      saldoTotal: 100,
    });
    expect(texto).toContain('saldo pendiente total de *$100.00*');
    expect(texto).not.toContain('compra más antigua');
    expect(texto).not.toContain('fecha límite');
  });
});

describe('compartirPorWhatsApp', () => {
  function mockNavigatorShare(impl) {
    Object.defineProperty(navigator, 'share', { value: impl, configurable: true });
  }

  it('usa Share de Capacitor primero (no cae a navigator.share ni a wa.me)', async () => {
    mockNavigatorShare(vi.fn(async () => {}));
    const { compartirPorWhatsApp } = useCompartir();
    const via = await compartirPorWhatsApp('Hola María', '58154333');
    expect(via).toBe('share');
    expect(shareState.llamadas).toHaveLength(1);
    expect(shareState.llamadas[0].text).toBe('Hola María');
    expect(navigator.share).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(toastMsg).toHaveBeenCalledWith('Compartido');
  });

  it('si Share no está disponible, cae a navigator.share', async () => {
    shareState.comportamiento = 'no-disponible';
    const share = vi.fn(async () => {});
    mockNavigatorShare(share);
    const { compartirPorWhatsApp } = useCompartir();
    const via = await compartirPorWhatsApp('Hola María', '58154333');
    expect(via).toBe('share');
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hola María' }));
    expect(window.open).not.toHaveBeenCalled();
  });

  it('sin Share ni navigator.share, abre wa.me con el teléfono y el texto', async () => {
    shareState.comportamiento = 'no-disponible';
    mockNavigatorShare(undefined);
    const { compartirPorWhatsApp } = useCompartir();
    const via = await compartirPorWhatsApp('Hola María', '58154333');
    expect(via).toBe('wa');
    expect(window.open).toHaveBeenCalledWith(
      'https://wa.me/5358154333?text=' + encodeURIComponent('Hola María'),
      '_blank'
    );
  });

  it('cancelar el diálogo no abre wa.me ni avisa de error', async () => {
    shareState.comportamiento = 'abortar';
    mockNavigatorShare(vi.fn(async () => {}));
    const { compartirPorWhatsApp } = useCompartir();
    const via = await compartirPorWhatsApp('Hola María', '58154333');
    expect(via).toBe('share');
    expect(navigator.share).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(toastMsg).not.toHaveBeenCalledWith('No se pudo compartir', expect.anything());
  });
});
