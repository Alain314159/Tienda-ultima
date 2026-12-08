/**
 * PDFs REALES con jsPDF sin mockear (R4 E1 y R4 P3).
 *
 * tests/pdf.test.js mockea jsPDF y verifica la orquestación; aquí se
 * genera el PDF de verdad y se lee su contenido: las dimensiones de la
 * página apaisada (E1: banda y pie dentro de 297×210) y que los recibos
 * de venta y de abono salgan como PDFs válidos con su contenido.
 *
 * Cómo se lee el PDF: jsPDF no comprime por defecto, así que los flujos
 * de contenido de cada página son texto plano con operadores PDF (`re`
 * para rectángulos, `x y Td (texto) Tj` para el texto, coordenadas en
 * puntos con origen abajo a la izquierda).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const capState = vi.hoisted(() => ({ nativo: true, escritas: [] }));

// APK instalado: el PDF se escribe en Documentos/ con Filesystem y se
// captura el base64, sin tocar doc.save() (que en happy-dom no existe).
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => capState.nativo, getPlatform: () => 'android' },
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

import { generarPDFCuadre, generarPDFRecibo, generarPDFReciboAbono } from '../src/services/pdf';

beforeEach(() => {
  capState.escritas.length = 0;
});

/** Flujos de contenido del PDF, uno por página, en orden. */
function flujosPdf(pdf) {
  const out = [];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = re.exec(pdf))) out.push(m[1]);
  return out;
}

/** Rectángulos `x y w h re` de un flujo (puntos). */
function rects(flujo) {
  const out = [];
  const re = /(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) re/g;
  let m;
  while ((m = re.exec(flujo))) out.push({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] });
  return out;
}

/** Textos `x y Td (texto) Tj` de un flujo (puntos, origen abajo-izquierda). */
function textos(flujo) {
  const out = [];
  const re = /([\d.]+) ([\d.]+) Td\s*\(([^)]*)\) Tj/g;
  let m;
  while ((m = re.exec(flujo))) out.push({ x: +m[1], y: +m[2], texto: m[3] });
  return out;
}

/** PDF generado por la última llamada, como texto latin1. */
function ultimoPdf() {
  expect(capState.escritas).toHaveLength(1);
  return Buffer.from(capState.escritas[0].data, 'base64').toString('latin1');
}

function resultadoBase() {
  return {
    ingresos: 1000,
    cogs: 600,
    bruta: 400,
    mermas: 50,
    gastos: 150,
    neta: 200,
    margenB: '40.00',
    margenN: '20.00',
    numVentas: 10,
    cuadre: [
      {
        id: 'p_1',
        nombre: 'Prod A',
        compras: 10,
        costoCompra: 5,
        ventas: 8,
        precioVenta: 10,
        ingresos: 80,
        costo: 40,
        ganancia: 40,
        stockFinal: 2,
        valorInv: 10,
        subfilas: [],
      },
    ],
    totales: { compras: 10, ventas: 8, ingresos: 80, costo: 40, ganancia: 40, stockFinal: 2, valorInv: 10 },
    _fechaI: '2026-10-01',
    _fechaF: '2026-10-14',
  };
}

function ctxBase() {
  return {
    nombreTienda: 'La Bodega',
    saldoCaja: 500,
    valorInventario: 300,
    capitalTotal: 700,
    gananciasAcumuladas: 120,
    gananciaDisponible: 60,
    patrimonioTotal: 720,
    retirosAcumulados: 100,
    gastosFueraCaja: 40,
    socios: [],
  };
}

function reciboBase() {
  return {
    venta: {
      id: 'v1',
      fecha: '2026-12-06T21:24:00.000Z',
      items: [{ productoId: 'p1', nombre: 'Refresco', cantidad: 2, unidad: '', precio: 25, costo: 10, ganancia: 30 }],
      total: 50,
      ganancia: 30,
      anulada: false,
      metodoPago: 'efectivo',
    },
    nombreTienda: 'La Bodega',
    recibido: 50,
  };
}

function abonoBase() {
  return {
    tipo: 'abono',
    nombreTienda: 'La Bodega',
    abono: {
      cliente: 'Ana',
      monto: 50,
      saldoRestante: 30,
      fecha: '2026-12-06T21:24:00.000Z',
      totalFiado: 170,
      abonadoTotal: 140,
      fechaVenta: '2026-12-01T10:00:00.000Z',
      nota: 'Pago parcial',
    },
  };
}

describe('generarPDFCuadre real: página apaisada dentro de sus 297×210 mm (R4 E1)', () => {
  it('banda azul de ancho completo y pie a 6 mm del borde en la apaisada', async () => {
    const destino = await generarPDFCuadre(resultadoBase(), ctxBase());
    expect(destino).toBe('Documentos/cuadre-2026-10-01-2026-10-14.pdf');
    const pdf = ultimoPdf();
    expect(pdf.startsWith('%PDF')).toBe(true);
    const flujos = flujosPdf(pdf);
    expect(flujos).toHaveLength(2);
    const [flujo1, flujo2] = flujos;

    // Página 1 (vertical 210×297 = 595.28×841.89 pt): banda de 30 mm.
    const bandas1 = rects(flujo1).filter((r) => Math.abs(r.w - 595.28) < 1 && Math.abs(Math.abs(r.h) - 85.04) < 1);
    expect(bandas1.length).toBeGreaterThanOrEqual(1);

    // Página 2 (apaisada 297×210 = 841.89×595.28 pt): banda de 16 mm
    // con el ANCHO APAISADO (841.89 pt). Antes se dibujaba con el ancho
    // vertical (595.28 pt) y quedaba recortada.
    const bandas2 = rects(flujo2).filter((r) => Math.abs(r.w - 841.89) < 1 && Math.abs(Math.abs(r.h) - 45.35) < 1);
    expect(bandas2.length).toBeGreaterThanOrEqual(1);
    const bandasViejas = rects(flujo2).filter((r) => Math.abs(r.w - 595.28) < 1 && Math.abs(Math.abs(r.h) - 45.35) < 1);
    expect(bandasViejas).toHaveLength(0);

    // Pie de la página 2 a 6 mm del borde inferior (y ≈ 17 pt en
    // coordenadas PDF): antes iba a y = PH-6 = 291 mm desde arriba, es
    // decir, y ≈ -230 pt — fuera de la página, invisible.
    const pie2 = textos(flujo2).find((t) => t.texto === 'Pagina 2 de 2');
    expect(pie2).toBeDefined();
    expect(pie2.y).toBeGreaterThan(10);
    expect(pie2.y).toBeLessThan(25);
    expect(pie2.x).toBeGreaterThan(700); // a la derecha (PW2 - 10 mm)
    const generado2 = textos(flujo2).find((t) => t.texto.includes('Generado'));
    expect(generado2).toBeDefined();
    expect(generado2.y).toBeGreaterThan(10);
    expect(generado2.y).toBeLessThan(25);

    // La página 1 sigue con su pie a 6 mm del borde.
    const pie1 = textos(flujo1).find((t) => t.texto === 'Pagina 1 de 2');
    expect(pie1).toBeDefined();
    expect(pie1.y).toBeGreaterThan(10);
    expect(pie1.y).toBeLessThan(25);
  });
});

describe('recibos reales: PDF válido con su contenido (R4 P3)', () => {
  it('recibo de venta: PDF válido con productos y totales', async () => {
    const destino = await generarPDFRecibo(reciboBase());
    expect(destino).toBe('Documentos/recibo-202612062124.pdf');
    const pdf = ultimoPdf();
    expect(pdf.startsWith('%PDF')).toBe(true);
    expect(pdf).toContain('Recibo de venta');
    expect(pdf).toContain('Refresco');
    expect(pdf).toContain('La Bodega');
  });

  it('recibo de abono: PDF válido con cliente, montos y saldo (también vía generarPDFRecibo)', async () => {
    // Despacho: generarPDFRecibo con tipo 'abono' produce el abono.
    const destino = await generarPDFRecibo(abonoBase());
    expect(destino).toBe('Documentos/recibo-abono-202612062124.pdf');
    const pdf = ultimoPdf();
    expect(pdf.startsWith('%PDF')).toBe(true);
    expect(pdf).toContain('Recibo de abono');
    expect(pdf).toContain('Ana');
    expect(pdf).toContain('Queda por pagar');

    // Directo: mismo documento.
    capState.escritas.length = 0;
    await generarPDFReciboAbono(abonoBase());
    expect(ultimoPdf()).toContain('Recibo de abono');
  });
});
