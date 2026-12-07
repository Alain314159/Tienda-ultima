/**
 * Tests del recibo digital por venta (falta 4 del análisis de mercado).
 * Cubre: contenido del recibo a partir de una venta, formato del texto
 * a compartir (WhatsApp), detalle del pago (recibido / vuelto / falta),
 * ajuste por defecto APAGADO y que con el ajuste apagado no se ofrece
 * ningún recibo. El PDF se prueba en pdf.test.js (mocks de jsPDF).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { generarTextoRecibo, detallePago, etiquetaMetodoPagoRecibo } from '../src/utils/recibo';
import { fmtFH } from '../src/utils/formato';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useRecibo } from '../src/composables/useRecibo';

function ventaBase(sobre = {}) {
  return {
    id: 'v1',
    fecha: '2026-12-06T21:24:00.000Z',
    items: [
      { productoId: 'p1', nombre: 'Refresco', cantidad: 2, unidad: '', precio: 25, costo: 10, ganancia: 30 },
      { productoId: 'p2', nombre: 'Aceite', cantidad: 1, unidad: 'L', precio: 120, costo: 80, ganancia: 40 },
    ],
    total: 170,
    ganancia: 70,
    anulada: false,
    metodoPago: 'efectivo',
    ...sobre,
  };
}

function mockCompartir({ sinShare = false } = {}) {
  const share = vi.fn(async () => {});
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'share', { value: sinShare ? undefined : share, configurable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return { share, writeText };
}

beforeEach(() => {
  setActivePinia(createPinia());
});

describe('generarTextoRecibo', () => {
  it('arma el recibo con tienda, fecha, productos, total, método y vuelto', () => {
    const texto = generarTextoRecibo({ venta: ventaBase(), nombreTienda: 'La Esquina', recibido: 200 });
    expect(texto).toContain('🧾 *LA ESQUINA*');
    expect(texto).toContain('_Recibo · ' + fmtFH('2026-12-06T21:24:00.000Z') + '_');
    expect(texto).toContain('• Refresco × 2 — $50.00');
    expect(texto).toContain('• Aceite × 1 L — $120.00');
    expect(texto).toContain('Total: $170.00');
    expect(texto).toContain('Pago: Efectivo');
    expect(texto).toContain('Recibido: $200.00');
    expect(texto).toContain('Vuelto: $30.00');
    expect(texto).toContain('¡Gracias por su compra!');
  });

  it('pago exacto (sin recibido): no muestra ni Recibido ni Vuelto', () => {
    const texto = generarTextoRecibo({ venta: ventaBase(), nombreTienda: 'Tienda Pro' });
    expect(texto).toContain('Total: $170.00');
    expect(texto).toContain('Pago: Efectivo');
    expect(texto).not.toContain('Recibido');
    expect(texto).not.toContain('Vuelto');
    expect(texto).not.toContain('Falta');
  });

  it('recibido igual al total: muestra Recibido, sin Vuelto', () => {
    const texto = generarTextoRecibo({ venta: ventaBase(), nombreTienda: 'Tienda Pro', recibido: 170 });
    expect(texto).toContain('Recibido: $170.00');
    expect(texto).not.toContain('Vuelto');
  });

  it('recibido menor que el total: muestra lo que Falta', () => {
    const texto = generarTextoRecibo({ venta: ventaBase(), nombreTienda: 'Tienda Pro', recibido: 140 });
    expect(texto).toContain('Recibido: $140.00');
    expect(texto).toContain('Falta: $30.00');
    expect(texto).not.toContain('Vuelto');
  });

  it('fiado: muestra el cliente y no hay recibido ni vuelto', () => {
    const texto = generarTextoRecibo({
      venta: ventaBase({ metodoPago: 'fiado' }),
      nombreTienda: 'Tienda Pro',
      cliente: 'Ana Pérez',
    });
    expect(texto).toContain('Pago: Fiado');
    expect(texto).toContain('Cliente: Ana Pérez');
    expect(texto).not.toContain('Recibido');
    expect(texto).not.toContain('Vuelto');
  });

  it('transferencia/tarjeta: sin líneas de dinero contado aunque se pase recibido', () => {
    const texto = generarTextoRecibo({
      venta: ventaBase({ metodoPago: 'transferencia' }),
      nombreTienda: 'Tienda Pro',
      recibido: 200,
    });
    expect(texto).toContain('Pago: Transferencia');
    expect(texto).not.toContain('Recibido');
    expect(texto).not.toContain('Vuelto');
  });

  it('ventas viejas sin metodoPago se tratan como efectivo', () => {
    const venta = ventaBase();
    delete venta.metodoPago;
    const texto = generarTextoRecibo({ venta, nombreTienda: 'Tienda Pro', recibido: 200 });
    expect(texto).toContain('Pago: Efectivo');
    expect(texto).toContain('Vuelto: $30.00');
  });
});

describe('detallePago / etiquetaMetodoPagoRecibo', () => {
  it('detallePago calcula vuelto y falta con redondeo a centavos', () => {
    expect(detallePago({ venta: ventaBase(), nombreTienda: 'T', recibido: 200 })).toEqual({
      recibido: 200,
      vuelto: 30,
      falta: 0,
    });
    expect(detallePago({ venta: ventaBase(), nombreTienda: 'T', recibido: 100 })).toEqual({
      recibido: 100,
      vuelto: 0,
      falta: 70,
    });
    expect(detallePago({ venta: ventaBase(), nombreTienda: 'T' })).toEqual({ recibido: 0, vuelto: 0, falta: 0 });
  });

  it('etiqueta desconocida cae a Efectivo', () => {
    expect(etiquetaMetodoPagoRecibo('tarjeta')).toBe('Tarjeta');
    expect(etiquetaMetodoPagoRecibo('invento')).toBe('Efectivo');
    expect(etiquetaMetodoPagoRecibo(undefined)).toBe('Efectivo');
  });
});

describe('ajuste reciboActivo', () => {
  it('viene APAGADO por defecto (decisión de Alain)', () => {
    expect(useConfigStore().cfg.reciboActivo).toBe(false);
  });

  it('con el ajuste apagado no se ofrece ningún recibo', () => {
    const { ofrecerRecibo } = useRecibo();
    const ui = useUIStore();
    expect(ofrecerRecibo(ventaBase(), 200)).toBe(false);
    expect(ui.reciboAbierto).toBe(false);
    expect(ui.reciboDatos).toBeNull();
  });

  it('con el ajuste activado se ofrece el recibo con los datos de la venta', () => {
    const config = useConfigStore();
    config.cfg.reciboActivo = true;
    config.cfg.nombre = 'La Esquina';
    const { ofrecerRecibo, textoRecibo } = useRecibo();
    const ui = useUIStore();
    expect(ofrecerRecibo(ventaBase(), 200)).toBe(true);
    expect(ui.reciboAbierto).toBe(true);
    expect(ui.reciboDatos?.venta.id).toBe('v1');
    expect(ui.reciboDatos?.nombreTienda).toBe('La Esquina');
    expect(textoRecibo.value).toContain('Total: $170.00');
    expect(textoRecibo.value).toContain('Vuelto: $30.00');
  });

  it('cerrarRecibo limpia el estado', () => {
    useConfigStore().cfg.reciboActivo = true;
    const { ofrecerRecibo, cerrarRecibo } = useRecibo();
    const ui = useUIStore();
    ofrecerRecibo(ventaBase());
    cerrarRecibo();
    expect(ui.reciboAbierto).toBe(false);
    expect(ui.reciboDatos).toBeNull();
  });
});

describe('compartir / copiar el recibo', () => {
  it('con navigator.share comparte el texto del recibo', async () => {
    useConfigStore().cfg.reciboActivo = true;
    const { share, writeText } = mockCompartir();
    const { ofrecerRecibo, compartirRecibo } = useRecibo();
    ofrecerRecibo(ventaBase(), 200);
    await compartirRecibo();
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].title).toBe('Recibo de venta');
    expect(share.mock.calls[0][0].text).toContain('Total: $170.00');
    expect(share.mock.calls[0][0].text).toContain('Vuelto: $30.00');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('sin navigator.share copia el texto al portapapeles', async () => {
    useConfigStore().cfg.reciboActivo = true;
    const { share, writeText } = mockCompartir({ sinShare: true });
    const { ofrecerRecibo, compartirRecibo } = useRecibo();
    ofrecerRecibo(ventaBase(), 200);
    await compartirRecibo();
    expect(navigator.share).toBeUndefined();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('Total: $170.00');
  });

  it('copiarRecibo copia el texto aunque haya compartir disponible', async () => {
    useConfigStore().cfg.reciboActivo = true;
    const { share, writeText } = mockCompartir();
    const { ofrecerRecibo, copiarRecibo } = useRecibo();
    ofrecerRecibo(ventaBase());
    await copiarRecibo();
    expect(share).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('🧾 *TIENDA PRO*');
  });
});
