/**
 * Tests de la oleada calma «compartir» (2026-12-24): los cuatro textos
 * compartibles salen por un solo camino (Share nativo de Capacitor ->
 * Web Share -> WhatsApp si ese es el destino -> portapapeles), cancelar
 * no sigue al fallback, y los textos nuevos (cierre del día,
 * recordatorio con varias compras/vencido) dicen la verdad sin inventar.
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

import { compartirTextoSistema, copiarTextoSistema } from '../src/composables/useCompartir';
import { generarTextoCierreDia } from '../src/services/cierreDia';
import { generarTextoRecordatorioCliente, generarTextoRecordatorioFiado } from '../src/utils/whatsapp';
import { toastMsg } from '../src/utils/toast';

function mockNavigator({ share, clipboard } = {}) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  Object.defineProperty(navigator, 'clipboard', {
    value: clipboard ? { writeText: clipboard } : undefined,
    configurable: true,
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  shareState.comportamiento = 'ok';
  shareState.llamadas = [];
  Object.defineProperty(window, 'open', { value: vi.fn(() => ({})), configurable: true });
});

describe('compartirTextoSistema: orden de vías', () => {
  it('Share nativo primero, con título y texto', async () => {
    const share = vi.fn(async () => {});
    const write = vi.fn(async () => {});
    mockNavigator({ share, clipboard: write });
    const via = await compartirTextoSistema({ titulo: 'Cierre del día', texto: 'resumen' });
    expect(via).toBe('share');
    expect(shareState.llamadas).toEqual([{ title: 'Cierre del día', text: 'resumen', dialogTitle: 'Cierre del día' }]);
    expect(share).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('sin Share nativo cae a Web Share (navigator.share)', async () => {
    shareState.comportamiento = 'no-disponible';
    const share = vi.fn(async () => {});
    mockNavigator({ share, clipboard: vi.fn(async () => {}) });
    const via = await compartirTextoSistema({ titulo: 'Recibo de venta', texto: 'total' });
    expect(via).toBe('share');
    expect(share).toHaveBeenCalledWith({ title: 'Recibo de venta', text: 'total' });
  });

  it('sin ningún selector cae al portapapeles', async () => {
    shareState.comportamiento = 'no-disponible';
    const write = vi.fn(async () => {});
    mockNavigator({ share: undefined, clipboard: write });
    const via = await compartirTextoSistema({
      titulo: 'Lista de precios',
      texto: 'precios',
      mensajeCopiado: 'Lista copiada',
    });
    expect(via).toBe('clipboard');
    expect(write).toHaveBeenCalledWith('precios');
    expect(toastMsg).toHaveBeenCalledWith('Lista copiada');
    expect(window.open).not.toHaveBeenCalled();
  });

  it('cancelar el selector no copia, no abre WhatsApp y no avisa de error', async () => {
    shareState.comportamiento = 'abortar';
    const write = vi.fn(async () => {});
    mockNavigator({ share: vi.fn(async () => {}), clipboard: write });
    const via = await compartirTextoSistema({
      titulo: 'Recordatorio de cobro',
      texto: 'debes',
      telefono: '51234567',
      preferirWhatsApp: true,
    });
    expect(via).toBe('cancelado');
    expect(write).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(toastMsg).not.toHaveBeenCalled();
  });

  it('recordatorio sin selector abre wa.me con el teléfono del cliente', async () => {
    shareState.comportamiento = 'no-disponible';
    mockNavigator({ share: undefined, clipboard: vi.fn(async () => {}) });
    const via = await compartirTextoSistema({
      titulo: 'Recordatorio de cobro',
      texto: 'Hola María',
      telefono: '51234567',
      preferirWhatsApp: true,
    });
    expect(via).toBe('wa');
    expect(window.open).toHaveBeenCalledWith(
      'https://wa.me/5351234567?text=' + encodeURIComponent('Hola María'),
      '_blank'
    );
  });

  it('recordatorio sin teléfono abre el selector de WhatsApp (wa.me sin número)', async () => {
    shareState.comportamiento = 'no-disponible';
    mockNavigator({ share: undefined, clipboard: vi.fn(async () => {}) });
    const via = await compartirTextoSistema({
      titulo: 'Recordatorio de cobro',
      texto: 'Hola María',
      preferirWhatsApp: true,
    });
    expect(via).toBe('wa');
    expect(window.open).toHaveBeenCalledWith('https://wa.me/?text=' + encodeURIComponent('Hola María'), '_blank');
  });

  it('si WhatsApp queda bloqueado (ventana null), el texto se copia', async () => {
    shareState.comportamiento = 'no-disponible';
    Object.defineProperty(window, 'open', { value: vi.fn(() => null), configurable: true });
    const write = vi.fn(async () => {});
    mockNavigator({ share: undefined, clipboard: write });
    const via = await compartirTextoSistema({
      titulo: 'Recordatorio de cobro',
      texto: 'Hola María',
      preferirWhatsApp: true,
    });
    expect(via).toBe('clipboard');
    expect(write).toHaveBeenCalledWith('Hola María');
  });

  it('sin ninguna vía devuelve error y avisa', async () => {
    shareState.comportamiento = 'no-disponible';
    mockNavigator({ share: undefined, clipboard: vi.fn(async () => Promise.reject(new Error('denegado'))) });
    document.execCommand = vi.fn(() => false);
    const via = await compartirTextoSistema({ titulo: 'Cierre del día', texto: 'resumen' });
    expect(via).toBe('error');
    expect(toastMsg).toHaveBeenCalledWith('No se pudo compartir', expect.anything());
  });
});

describe('copiarTextoSistema', () => {
  it('sin clipboard API usa textarea + copy', async () => {
    mockNavigator({ share: undefined, clipboard: undefined });
    document.execCommand = vi.fn(() => true);
    await expect(copiarTextoSistema('texto a copiar')).resolves.toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    // El textarea temporal no queda en el DOM.
    expect(document.querySelector('textarea')).toBeNull();
  });
});

describe('generarTextoCierreDia', () => {
  const base = {
    nombreTienda: 'La Esquina',
    fecha: '2026-12-24T21:30:00',
    ventasMonto: 12400,
    ventasNum: 38,
    gastosMonto: 900,
    abonosMonto: 1500,
    porCobrar: 6200,
    efectivoCaja: 18750,
    arqueo: { fisico: 18750, diferencia: 0, hora: '21:25' },
    copiaFuera: 'al día (24/12/26 21:00)',
  };

  it('lleva todas las cifras de la tarjeta, con el efectivo destacado', () => {
    const texto = generarTextoCierreDia(base);
    expect(texto).toContain('*LA ESQUINA*');
    expect(texto).toContain('_Cierre del día · 24/12/26 21:30_');
    expect(texto).toContain('Ventas de hoy: $12,400.00 (38 ventas)');
    expect(texto).toContain('Gastos registrados hoy: $900.00');
    expect(texto).toContain('Abonos cobrados hoy: $1,500.00');
    expect(texto).toContain('Por cobrar a clientes: $6,200.00');
    expect(texto).toContain('*Efectivo en caja: $18,750.00*');
    expect(texto).toContain('Arqueo de hoy (21:25): $18,750.00 (cuadra)');
    expect(texto).toContain('Copia fuera del teléfono: al día (24/12/26 21:00)');
  });

  it('sin arqueo dice pendiente, no inventa un cuadre; 1 venta en singular', () => {
    const texto = generarTextoCierreDia({ ...base, ventasNum: 1, arqueo: null, copiaFuera: '' });
    expect(texto).toContain('(1 venta)');
    expect(texto).toContain('Arqueo de hoy: pendiente de contar');
    expect(texto).not.toContain('Copia fuera');
  });

  it('diferencia del arqueo: sobraron / faltaron con su monto', () => {
    expect(generarTextoCierreDia({ ...base, arqueo: { fisico: 18800, diferencia: 50 } })).toContain(
      '(sobraron $50.00)'
    );
    expect(generarTextoCierreDia({ ...base, arqueo: { fisico: 18700, diferencia: -50 } })).toContain(
      '(faltaron $50.00)'
    );
  });
});

describe('recordatorio de cobro enriquecido', () => {
  it('cliente con varias compras y vencido: lo dice todo, sin amenazas', () => {
    const texto = generarTextoRecordatorioCliente({
      nombreTienda: 'La Esquina',
      cliente: 'Pedro',
      saldoTotal: 3200,
      fechaMasAntigua: '2026-11-20T10:00:00.000Z',
      vencimientoMasCercano: '2026-12-05',
      cantidadFiados: 3,
      vencido: true,
    });
    expect(texto).toContain('saldo pendiente total de *$3,200.00*');
    expect(texto).toContain('(3 compras pendientes)');
    expect(texto).toContain('La fecha límite más cercana era el 05/12/26 y ya venció.');
    expect(texto).toContain('abonar o saldar cuando te convenga');
    expect(texto).toContain('Si ya pagaste, ignora este mensaje.');
  });

  it('fiado con varias compras: el saldo es el total, no el de una compra', () => {
    const texto = generarTextoRecordatorioFiado({
      nombreTienda: 'Tienda Pro',
      cliente: 'María',
      saldo: 4500,
      fechaVenta: '2026-12-02T10:00:00.000Z',
      fechaVencimiento: '2026-12-09',
      cantidadFiados: 2,
      vencido: true,
    });
    expect(texto).toContain('saldo pendiente total de *$4,500.00* en 2 compras fiadas');
    expect(texto).toContain('La compra de referencia es del 02/12/26.');
    expect(texto).toContain('La fecha límite de pago era el 09/12/26 y ya venció.');
  });
});
