/**
 * Tests del recibo de abono (falta #8 del segundo informe de mercado).
 * - Texto del recibo: quién pagó, cuánto, cuánto queda por pagar y la
 *   fecha; si el abono salda el fiado, lo dice.
 * - El recibo de venta sigue intacto (el union no lo rompe).
 * - Ofrecer tras el abono respeta el ajuste de recibo (apagado por
 *   defecto = no se ofrece); ver el recibo desde FiadosView no pasa
 *   por el ajuste (el jefe lo pidió explícitamente).
 * - PDF del recibo de abono (jsPDF/autoTable mockeados, como pdf.test.js).
 * - ultimoAbonoDe: el último abono, o undefined si no hay abonos.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

const pdfState = vi.hoisted(() => ({ instancias: [], tablas: [] }));
const capState = vi.hoisted(() => ({ nativo: false, escritas: [] }));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => capState.nativo,
    getPlatform: () => (capState.nativo ? 'android' : 'web'),
  },
}));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(async (opts) => {
      capState.escritas.push(opts);
      return {};
    }),
  },
  Directory: { Documents: 'DOCUMENTS' },
}));
vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor() {
      this.textos = [];
      pdfState.instancias.push(this);
    }
    internal = {
      pageSize: { getWidth: () => 595.28, getHeight: () => 841.89 },
      getNumberOfPages: () => 1,
    };
    setFillColor() {}
    rect() {}
    setTextColor() {}
    setFontSize() {}
    setFont() {}
    text(str) {
      this.textos.push(String(str));
    }
    save(nombre) {
      this.savedName = nombre;
    }
    output(type) {
      if (type === 'datauristring') return 'data:application/pdf;base64,JVBERi0xLjQK';
      return '';
    }
  },
}));
vi.mock('jspdf-autotable', () => ({
  default: (doc, opts) => {
    doc.lastAutoTable = { finalY: 120 };
    pdfState.tablas.push(opts);
  },
}));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { generarTextoRecibo, generarTextoReciboAbono, esReciboAbono } from '../src/utils/recibo';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useRecibo } from '../src/composables/useRecibo';
import { ultimoAbonoDe } from '../src/stores/useFiadosStore';
import { generarPDFRecibo } from '../src/services/pdf';

function fiadoBase(sobre = {}) {
  return {
    id: 'f1',
    ventaId: 'v1',
    cliente: 'María',
    clienteId: 'c1',
    total: 2000,
    abonado: 1500,
    saldoPendiente: 500,
    fechaVenta: '2026-12-02T10:00:00.000Z',
    fechaVencimiento: '2026-12-09',
    estado: 'pendiente',
    abonos: [
      { id: 'ab1', fecha: '2026-12-05T10:00:00.000Z', monto: 1000, movId: 'mc1' },
      { id: 'ab2', fecha: '2026-12-07T10:30:00.000Z', monto: 500, movId: 'mc2', nota: 'En efectivo' },
    ],
    ...sobre,
  };
}

function datosAbono(f) {
  const abono = f.abonos[f.abonos.length - 1];
  return {
    tipo: 'abono',
    nombreTienda: 'Tienda Pro',
    abono: {
      cliente: f.cliente,
      monto: abono.monto,
      saldoRestante: f.saldoPendiente,
      fecha: abono.fecha,
      totalFiado: f.total,
      abonadoTotal: f.abonado,
      fechaVenta: f.fechaVenta,
      nota: abono.nota,
    },
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  pdfState.instancias = [];
  pdfState.tablas = [];
  capState.nativo = false;
  capState.escritas = [];
});

describe('generarTextoReciboAbono', () => {
  it('lleva quién pagó, cuánto, cuánto queda y la fecha', () => {
    const f = fiadoBase();
    const texto = generarTextoReciboAbono(datosAbono(f).abono, 'Tienda Pro');
    expect(texto).toContain('🧾 *TIENDA PRO*');
    expect(texto).toContain('_Recibo de abono · 07/12/26 10:30_');
    expect(texto).toContain('Cliente: María');
    expect(texto).toContain('Venta del: 02/12/26');
    expect(texto).toContain('Abono: $500.00');
    expect(texto).toContain('Total del fiado: $2,000.00');
    expect(texto).toContain('Abonado: $1,500.00');
    expect(texto).toContain('Queda por pagar: $500.00');
    expect(texto).toContain('Nota: En efectivo');
    expect(texto).toContain('¡Gracias por su pago!');
  });

  it('si el abono salda el fiado, lo dice', () => {
    const f = fiadoBase({ abonado: 2000, saldoPendiente: 0, estado: 'pagado' });
    const texto = generarTextoReciboAbono(datosAbono(f).abono, 'Tienda Pro');
    expect(texto).toContain('Queda por pagar: $0.00');
    expect(texto).toContain('¡Fiado pagado, gracias!');
  });

  it('sin nota no inventa línea de nota', () => {
    const f = fiadoBase();
    const abono = { ...datosAbono(f).abono, nota: undefined };
    expect(generarTextoReciboAbono(abono, 'Tienda Pro')).not.toContain('Nota:');
  });
});

describe('generarTextoRecibo con abono (union)', () => {
  it('despacha al texto de abono cuando el recibo es de abono', () => {
    const texto = generarTextoRecibo(datosAbono(fiadoBase()));
    expect(texto).toContain('Recibo de abono');
    expect(texto).toContain('Queda por pagar: $500.00');
    expect(esReciboAbono(datosAbono(fiadoBase()))).toBe(true);
  });

  it('el recibo de venta sigue intacto (sin tipo = venta)', () => {
    const venta = {
      id: 'v1',
      fecha: '2026-12-06T21:24:00.000Z',
      items: [{ productoId: 'p1', nombre: 'Refresco', cantidad: 2, unidad: '', precio: 25, costo: 10, ganancia: 30 }],
      total: 50,
      ganancia: 30,
      anulada: false,
      metodoPago: 'efectivo',
    };
    const texto = generarTextoRecibo({ venta, nombreTienda: 'Tienda Pro', recibido: 50 });
    expect(texto).toContain('• Refresco × 2 — $50.00');
    expect(texto).toContain('Total: $50.00');
    expect(texto).not.toContain('Recibo de abono');
    expect(esReciboAbono({ venta, nombreTienda: 'Tienda Pro' })).toBe(false);
  });
});

describe('ultimoAbonoDe', () => {
  it('devuelve el último abono', () => {
    expect(ultimoAbonoDe(fiadoBase()).id).toBe('ab2');
  });

  it('sin abonos devuelve undefined', () => {
    expect(ultimoAbonoDe(fiadoBase({ abonos: [] }))).toBeUndefined();
  });
});

describe('useRecibo: ofrecer y mostrar recibo de abono', () => {
  it('con el ajuste apagado (por defecto) no ofrece el recibo tras el abono', () => {
    const f = fiadoBase();
    const { ofrecerReciboAbono } = useRecibo();
    expect(useConfigStore().cfg.reciboActivo).toBe(false);
    expect(ofrecerReciboAbono(f, f.abonos[1])).toBe(false);
    expect(useUIStore().reciboAbierto).toBe(false);
  });

  it('con el ajuste activado ofrece el recibo del abono', () => {
    const f = fiadoBase();
    useConfigStore().cfg.reciboActivo = true;
    const { ofrecerReciboAbono, textoRecibo } = useRecibo();
    expect(ofrecerReciboAbono(f, f.abonos[1])).toBe(true);
    expect(useUIStore().reciboAbierto).toBe(true);
    expect(textoRecibo.value).toContain('Recibo de abono');
    expect(textoRecibo.value).toContain('Queda por pagar: $500.00');
  });

  it('mostrarReciboAbono no pasa por el ajuste (el jefe lo pidió)', () => {
    const f = fiadoBase();
    const { mostrarReciboAbono, textoRecibo } = useRecibo();
    expect(mostrarReciboAbono(f, f.abonos[0])).toBe(true);
    expect(useUIStore().reciboAbierto).toBe(true);
    expect(textoRecibo.value).toContain('Abono: $1,000.00');
    expect(textoRecibo.value).toContain('Queda por pagar: $500.00');
  });
});

describe('generarPDFRecibo de abono', () => {
  it('genera el PDF con portada de abono y tabla de detalle', async () => {
    await generarPDFRecibo(datosAbono(fiadoBase()));
    expect(pdfState.instancias).toHaveLength(1);
    const doc = pdfState.instancias[0];
    expect(doc.textos).toContain('Tienda Pro');
    expect(doc.textos).toContain('Recibo de abono');
    expect(doc.savedName).toMatch(/^recibo-abono-20261207\d+\.pdf$/);
    const tabla = pdfState.tablas[0];
    const cuerpo = tabla.body.map((fila) => fila.join(': ')).join('\n');
    expect(cuerpo).toContain('Cliente: María');
    expect(cuerpo).toContain('Abono: $500.00');
    expect(cuerpo).toContain('Queda por pagar: $500.00');
  });

  it('en nativo escribe en Documentos/ en vez de descargar', async () => {
    capState.nativo = true;
    const destino = await generarPDFRecibo(datosAbono(fiadoBase()));
    expect(destino).toMatch(/^Documentos\/recibo-abono-/);
    expect(capState.escritas).toHaveLength(1);
    expect(capState.escritas[0].directory).toBe('DOCUMENTS');
  });
});
