/**
 * Tests del generador de PDF del cuadre (services/pdf.ts):
 * jsPDF/autoTable mockeados para verificar la ORQUESTACIÓN (responsabilidad
 * del módulo): portada, resumen, situación financiera, reparto entre socios,
 * página apaisada de detalle, footers con numeración y nombre de archivo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const pdfState = vi.hoisted(() => ({ instancias: [], tablas: [] }));
const capState = vi.hoisted(() => ({ nativo: false, escritas: [] }));

// Capacitor moqueado: plataforma conmutable para probar la entrega del PDF
// en web (descarga del navegador) vs APK instalado (Filesystem → Documentos).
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
      this.textosXY = [];
      this.rects = [];
      this.paginas = [1];
      this.paginaActual = 1;
      this.setPages = [];
      this.savedName = null;
      // A4 vertical en puntos (595.28×841.89): el mock imita a jsPDF y
      // cambia de dimensiones al añadir una página apaisada (R4 E1).
      this.anchoPagina = 595.28;
      this.altoPagina = 841.89;
      pdfState.instancias.push(this);
    }
    internal = {
      pageSize: { getWidth: () => this.anchoPagina, getHeight: () => this.altoPagina },
      getNumberOfPages: () => this.paginas.length,
    };
    setFillColor() {}
    rect(x, y, w, h) {
      this.rects.push({ x, y, w, h });
    }
    setTextColor() {}
    setFontSize() {}
    setFont() {}
    text(str, x, y) {
      this.textos.push(String(str));
      this.textosXY.push({ str: String(str), x, y });
    }
    addPage(_formato, orientacion) {
      // jsPDF cambia el tamaño de página al añadirla: vertical 595×842,
      // apaisada 842×595. El mock lo imita para cazar el uso de las
      // dimensiones de la página 1 en la apaisada (R4 E1).
      if (orientacion === 'landscape') {
        this.anchoPagina = 841.89;
        this.altoPagina = 595.28;
      } else {
        this.anchoPagina = 595.28;
        this.altoPagina = 841.89;
      }
      this.paginas.push(this.paginas.length + 1);
    }
    setPage(p) {
      this.paginaActual = p;
      this.setPages.push(p);
      if (p === 1) {
        this.anchoPagina = 595.28;
        this.altoPagina = 841.89;
      } else {
        this.anchoPagina = 841.89;
        this.altoPagina = 595.28;
      }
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

import { generarPDFCuadre } from '../src/services/pdf';

/** Resultado mínimo con la forma que consume el PDF. */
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
        subfilas: [
          {
            costo: 5,
            precio: 10,
            comprasCant: 10,
            cantVend: 8,
            ingresos: 80,
            costoVend: 40,
            ganancia: 40,
            stockActual: 2,
            valorActual: 10,
          },
        ],
      },
    ],
    totales: { compras: 10, ventas: 8, ingresos: 80, costo: 40, ganancia: 40, stockFinal: 2, valorInv: 10 },
    _fechaI: '2026-10-01',
    _fechaF: '2026-10-14',
  };
}

function ctxBase(socios = []) {
  return {
    nombreTienda: 'La Bodega',
    saldoCaja: 500,
    valorInventario: 300,
    capitalTotal: 700,
    gananciasAcumuladas: 120,
    gananciaDisponible: 60,
    patrimonioTotal: 720, // capital 700 + ganancias 120 - retiros 100
    retirosAcumulados: 100,
    gastosFueraCaja: 40,
    socios,
  };
}

beforeEach(() => {
  pdfState.instancias.length = 0;
  pdfState.tablas.length = 0;
  capState.nativo = false;
  capState.escritas.length = 0;
});

describe('generarPDFCuadre', () => {
  it('genera resumen + situación financiera y guarda con el nombre correcto', async () => {
    await generarPDFCuadre(resultadoBase(), ctxBase());

    expect(pdfState.instancias).toHaveLength(1);
    const doc = pdfState.instancias[0];
    expect(doc.savedName).toBe('cuadre-2026-10-01-2026-10-14.pdf');

    // Sin socios: resumen + situación en página 1, detalle en página 2
    expect(pdfState.tablas).toHaveLength(3);

    // Tabla 1: resumen con los 6 conceptos y márgenes
    const resumen = pdfState.tablas[0];
    expect(resumen.head).toEqual([['Concepto', 'Monto']]);
    expect(resumen.body.map((f) => f[0])).toEqual([
      'Ingresos por ventas',
      'Costo de lo vendido (COGS)',
      'GANANCIA BRUTA',
      'Gastos operativos',
      'Mermas',
      'GANANCIA NETA',
    ]);
    expect(resumen.body[2][1]).toBe('$400.00  (40.00%)');
    expect(resumen.body[5][1]).toBe('$200.00  (20.00%)');

    // Tabla 2: situación financiera con activos y patrimonio
    const situacion = pdfState.tablas[1];
    expect(situacion.body.map((f) => f[0])).toEqual([
      'Caja',
      'Valor del inventario',
      'ACTIVOS TOTALES',
      'Capital aportado',
      'Ganancias acumuladas',
      'Retiros acumulados',
      'PATRIMONIO NETO',
      'Disponible para retiro',
      'Gastos pagados fuera de caja',
    ]);
    expect(situacion.body[2][1]).toBe('$800.00'); // caja + inventario
    expect(situacion.body[6][1]).toBe('$720.00'); // capital + ganancias - retiros
    expect(situacion.body[5][1]).toBe('- $100.00'); // retiros con signo
    expect(situacion.body[8][1]).toBe('- $40.00'); // gastos fuera de caja

    // Portada: nombre de tienda y período
    expect(doc.textos).toContain('La Bodega');
    expect(doc.textos.some((t) => t.includes('2026-10-01 al 2026-10-14'))).toBe(true);
  });

  it('con socios activos añade la tabla de reparto con fila TOTAL', async () => {
    // El filtrado por activo lo hace useCuadre antes de llamar al PDF:
    // aquí entra solo lo que el renderer debe pintar.
    const socios = [
      { nombre: 'Ana', porcentaje: 60 },
      { nombre: 'Beto', porcentaje: 40 },
    ];
    await generarPDFCuadre(resultadoBase(), ctxBase(socios));

    expect(pdfState.tablas).toHaveLength(4); // resumen + situación + reparto + detalle
    const reparto = pdfState.tablas[2];
    expect(reparto.head).toEqual([['Socio', '% Participacion', 'Monto a recibir']]);
    expect(reparto.body).toEqual([
      ['Ana', '60.00%', '$120.00'], // 200 * 60%
      ['Beto', '40.00%', '$80.00'],
      ['TOTAL', '100.00%', '$200.00'],
    ]);
  });

  it('la página de detalle por producto es apaisada y termina en fila TOTAL', async () => {
    await generarPDFCuadre(resultadoBase(), ctxBase());

    const doc = pdfState.instancias[0];
    expect(doc.paginas.length).toBe(2); // retrato + detalle
    expect(doc.paginaActual).toBe(2); // addPage fue llamada

    const detalle = pdfState.tablas[pdfState.tablas.length - 1];
    expect(detalle.head[0][0]).toBe('Producto');
    // Fila del producto + subfila de lote + fila TOTAL
    expect(detalle.body).toHaveLength(3);
    expect(detalle.body[0][0].content).toBe('Prod A');
    expect(detalle.body[1][0].content).toContain('Lote 1');
    expect(detalle.body[2][0].content).toBe('TOTAL');
    expect(detalle.body[2][6].content).toBe('$40.00'); // ganancia total
  });

  it('la página apaisada usa sus propias dimensiones: cabecera completa y pie dentro (R4 E1)', async () => {
    await generarPDFCuadre(resultadoBase(), ctxBase());

    const doc = pdfState.instancias[0];
    // Banda azul de la página 2: 841.89 pt = 297 mm (ancho apaisado),
    // no 595.28 pt = 210 mm (el ancho vertical que usaba antes y la
    // dejaba recortada). La banda de la página 1 mide 30 de alto; la
    // de la 2, 16: se distinguen por el alto.
    const bandasApaisadas = doc.rects.filter((r) => r.y === 0 && r.h === 16);
    expect(bandasApaisadas).toHaveLength(1);
    expect(bandasApaisadas[0].w).toBe(841.89);

    // Pies dentro de su página: la 1 a PH-6 = 835.89, la 2 a PH2-6 =
    // 589.28 (antes la 2 iba a 835.89, fuera de sus 595.28 pt de alto).
    const pie1 = doc.textosXY.find((t) => t.str === 'Pagina 1 de 2');
    const pie2 = doc.textosXY.find((t) => t.str === 'Pagina 2 de 2');
    expect(pie1.y).toBe(835.89);
    expect(pie1.x).toBe(585.28); // PW - 10
    expect(pie2.y).toBe(589.28);
    expect(pie2.x).toBe(831.89); // PW2 - 10
  });

  it('pie de página en todas las páginas con numeración', async () => {
    await generarPDFCuadre(resultadoBase(), ctxBase([{ nombre: 'Ana', porcentaje: 100 }]));

    const doc = pdfState.instancias[0];
    // El footer recorre las 2 páginas (setPage por cada una)
    expect(doc.setPages).toEqual([1, 2]);
    expect(doc.textos).toContain('Pagina 1 de 2');
    expect(doc.textos).toContain('Pagina 2 de 2');
  });

  it('nombre de tienda vacío cae a "Tienda Pro"', async () => {
    await generarPDFCuadre(resultadoBase(), ctxBase());
    const doc2 = pdfState.instancias[0];
    expect(doc2.textos).toContain('La Bodega'); // sanity

    pdfState.instancias.length = 0;
    await generarPDFCuadre(resultadoBase(), { ...ctxBase(), nombreTienda: '' });
    expect(pdfState.instancias[0].textos).toContain('Tienda Pro');
  });
});

// ============================================================
// ENTREGA POR PLATAFORMA — APK instalado (Android WebView)
// doc.save() dispara una descarga blob: que el WebView ignora:
// en nativo el PDF debe escribirse con Filesystem en Documentos/.
// ============================================================
describe('generarPDFCuadre: entrega del archivo por plataforma', () => {
  it('en WEB: descarga del navegador (doc.save) y no escribe archivos', async () => {
    const destino = await generarPDFCuadre(resultadoBase(), ctxBase());

    expect(destino).toBe(null); // web: el toast dice "PDF generado"
    const doc = pdfState.instancias[0];
    expect(doc.savedName).toBe('cuadre-2026-10-01-2026-10-14.pdf');
    expect(capState.escritas).toHaveLength(0); // nunca Filesystem en web
  });

  it('en NATIVO (APK): escribe en Documentos/ con Filesystem y devuelve la ruta', async () => {
    capState.nativo = true;
    const destino = await generarPDFCuadre(resultadoBase(), ctxBase());

    // La ruta devuelta alimenta el toast ("PDF guardado en …")
    expect(destino).toBe('Documentos/cuadre-2026-10-01-2026-10-14.pdf');

    const doc = pdfState.instancias[0];
    expect(doc.savedName).toBe(null); // doc.save JAMAS en nativo (no hace nada)

    expect(capState.escritas).toHaveLength(1);
    const escritura = capState.escritas[0];
    expect(escritura.path).toBe('cuadre-2026-10-01-2026-10-14.pdf');
    expect(escritura.directory).toBe('DOCUMENTS');
    expect(escritura.recursive).toBe(true);
    // base64 del dataURI sin el prefijo "data:…;base64," (formato del plugin)
    expect(escritura.data).toBe('JVBERi0xLjQK');
  });
});

// ============================================================
// PDF DEL RECIBO (falta 4): mismo patrón que el cuadre.
// ============================================================
import { generarPDFRecibo } from '../src/services/pdf';

function reciboBase(sobre = {}) {
  return {
    venta: {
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
    },
    nombreTienda: 'La Bodega',
    recibido: 200,
    ...sobre,
  };
}

describe('generarPDFRecibo', () => {
  it('tabla de productos + totales con vuelto y nombre con fecha', async () => {
    await generarPDFRecibo(reciboBase());

    expect(pdfState.instancias).toHaveLength(1);
    const doc = pdfState.instancias[0];
    expect(doc.savedName).toBe('recibo-202612062124.pdf');

    // Portada: tienda y título
    expect(doc.textos).toContain('La Bodega');
    expect(doc.textos).toContain('Recibo de venta');

    // Tabla 1: productos con cantidad, precio y subtotal
    expect(pdfState.tablas).toHaveLength(2);
    const productos = pdfState.tablas[0];
    expect(productos.head).toEqual([['Producto', 'Cant.', 'Precio', 'Subtotal']]);
    expect(productos.body).toEqual([
      ['Refresco', '2', '$25.00', '$50.00'],
      ['Aceite', '1 L', '$120.00', '$120.00'],
    ]);

    // Tabla 2: totales (Total, Pago, Recibido, Vuelto)
    const totales = pdfState.tablas[1];
    expect(totales.body.map((f) => f[0])).toEqual(['Total', 'Pago', 'Recibido', 'Vuelto']);
    expect(totales.body[0][1]).toBe('$170.00');
    expect(totales.body[1][1]).toBe('Efectivo');
    expect(totales.body[2][1]).toBe('$200.00');
    expect(totales.body[3][1]).toBe('$30.00');
  });

  it('pago exacto: totales sin Recibido ni Vuelto', async () => {
    await generarPDFRecibo(reciboBase({ recibido: undefined }));
    const totales = pdfState.tablas[1];
    expect(totales.body.map((f) => f[0])).toEqual(['Total', 'Pago']);
  });

  it('fiado: totales con el cliente y sin dinero contado', async () => {
    await generarPDFRecibo(
      reciboBase({ venta: { ...reciboBase().venta, metodoPago: 'fiado' }, recibido: undefined, cliente: 'Ana' })
    );
    const totales = pdfState.tablas[1];
    expect(totales.body.map((f) => f[0])).toEqual(['Total', 'Pago', 'Cliente']);
    expect(totales.body[1][1]).toBe('Fiado');
    expect(totales.body[2][1]).toBe('Ana');
  });

  it('en NATIVO (APK): escribe en Documentos/ y devuelve la ruta', async () => {
    capState.nativo = true;
    const destino = await generarPDFRecibo(reciboBase());
    expect(destino).toBe('Documentos/recibo-202612062124.pdf');
    expect(pdfState.instancias[0].savedName).toBe(null);
    expect(capState.escritas).toHaveLength(1);
    expect(capState.escritas[0].path).toBe('recibo-202612062124.pdf');
    expect(capState.escritas[0].directory).toBe('DOCUMENTS');
  });

  it('el «¡Gracias!» va tras la tabla de totales, no en una Y fija (R4 M5)', async () => {
    await generarPDFRecibo(reciboBase());
    const doc = pdfState.instancias[0];
    const gracias = doc.textosXY.find((t) => t.str === '¡Gracias por su compra!');
    // La tabla de totales termina en finalY=120 (mock): el gracias va a
    // 130, no a PH-14 = 827.89, donde solapaba la tabla con muchos productos.
    expect(gracias.y).toBe(130);
    expect(gracias.x).toBe(14);
  });
});

// ============================================================
// PDF DEL RECIBO DE ABONO (falta #8 del segundo informe de
// mercado, R4 P3): sin tests hasta ahora — generarPDFRecibo
// despacha aquí con esReciboAbono (tipo 'abono').
// ============================================================
import { generarPDFReciboAbono } from '../src/services/pdf';
import { fmtFH } from '../src/utils/formato';

function abonoBase(sobre = {}) {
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
      ...sobre,
    },
  };
}

describe('generarPDFReciboAbono', () => {
  it('generarPDFRecibo despacha al recibo de abono con tipo abono', async () => {
    const destino = await generarPDFRecibo(abonoBase());
    expect(destino).toBe(null);
    const doc = pdfState.instancias[0];
    expect(doc.savedName).toBe('recibo-abono-202612062124.pdf');
    expect(doc.textos).toContain('La Bodega');
    expect(doc.textos).toContain('Recibo de abono');
  });

  it('tabla de detalle con cliente, montos y fecha de la venta', async () => {
    await generarPDFReciboAbono(abonoBase());
    expect(pdfState.tablas).toHaveLength(1);
    const detalle = pdfState.tablas[0];
    expect(detalle.body).toEqual([
      ['Cliente', 'Ana'],
      ['Venta del', fmtFH('2026-12-01T10:00:00.000Z')],
      ['Abono', '$50.00'],
      ['Total del fiado', '$170.00'],
      ['Abonado', '$140.00'],
      ['Queda por pagar', '$30.00'],
      ['Nota', 'Pago parcial'],
    ]);
  });

  it('sin nota no hay fila Nota', async () => {
    await generarPDFReciboAbono(abonoBase({ nota: undefined }));
    const detalle = pdfState.tablas[0];
    expect(detalle.body.map((f) => f[0])).toEqual([
      'Cliente',
      'Venta del',
      'Abono',
      'Total del fiado',
      'Abonado',
      'Queda por pagar',
    ]);
  });

  it('con saldo pendiente agradece el pago; saldado dice «Fiado pagado»', async () => {
    await generarPDFReciboAbono(abonoBase());
    expect(pdfState.instancias[0].textos).toContain('¡Gracias por su pago!');
    expect(pdfState.instancias[0].textos).not.toContain('¡Fiado pagado, gracias!');

    pdfState.instancias.length = 0;
    await generarPDFReciboAbono(abonoBase({ saldoRestante: 0 }));
    expect(pdfState.instancias[0].textos).toContain('¡Fiado pagado, gracias!');
    expect(pdfState.instancias[0].textos).not.toContain('¡Gracias por su pago!');
  });

  it('el «¡Gracias!» va tras la tabla, no en una Y fija (R4 M5)', async () => {
    await generarPDFReciboAbono(abonoBase());
    const doc = pdfState.instancias[0];
    const gracias = doc.textosXY.find((t) => t.str === '¡Gracias por su pago!');
    expect(gracias.y).toBe(130); // finalY=120 (mock) + 10
  });

  it('fecha inválida: nombre genérico recibo-abono.pdf', async () => {
    await generarPDFReciboAbono(abonoBase({ fecha: 'no-fecha' }));
    expect(pdfState.instancias[0].savedName).toBe('recibo-abono.pdf');
  });

  it('en NATIVO (APK): escribe en Documentos/ y devuelve la ruta', async () => {
    capState.nativo = true;
    const destino = await generarPDFReciboAbono(abonoBase());
    expect(destino).toBe('Documentos/recibo-abono-202612062124.pdf');
    expect(pdfState.instancias[0].savedName).toBe(null);
    expect(capState.escritas).toHaveLength(1);
    expect(capState.escritas[0].path).toBe('recibo-abono-202612062124.pdf');
    expect(capState.escritas[0].directory).toBe('DOCUMENTS');
  });
});
