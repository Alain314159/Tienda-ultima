/**
 * Tests de ResumenesView (HITO 2): sección nueva que reúne el Cuadre por
 * Período y el Libro diario, movidos desde ReportesView.
 * - Selector de período + botón «Actualizar cuadre» (P19, ya no «Generar Cuadre»)
 * - Botones Costo de lo vendido / Ganancia con desglose Por ventas / Por productos
 * - P1: porCobrar junto a la ganancia
 * - E9: al entrar regenera los asientos antes de leerlos
 * - M8: balance general acotado al filtro del Libro diario
 * - M9: diagnóstico Por cobrar (libro) vs suma de saldoPendiente de fiados
 * - M10c: cuadre apilado por producto, con desglose por lote aunque haya un solo lote
 * - P5/P17: reparto etiquetado «Si se repartiera toda la ganancia neta… (del período elegido)»
 * - ?turno=<id>: cuadre del turno pedido desde Turnos y empleados (PanelTurno)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

const mockPush = vi.hoisted(() => vi.fn());
const routeQuery = vi.hoisted(() => ({}));
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), currentRoute: { value: { name: 'resumenes' } } }),
  useRoute: () => ({ hash: '', query: routeQuery }),
}));

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { inicioDiaLocal, hoyLocal, mesAnteriorRango } from '../src/utils/fecha';
import AppIcon from '../src/components/AppIcon.vue';
import ResumenesView from '../src/views/ResumenesView.vue';

const AHORA = () => new Date().toISOString();

async function montar() {
  const w = mount(ResumenesView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  // Esperar la condición observable (el cuadre generado al entrar),
  // no un sleep fijo: con la máquina cargada 200 ms se quedaban
  // cortos y el test fallaba a ratos (flake, revisión oleada 2).
  await esperar(() => w.text().includes('Ventas realizadas'));
  await flushPromises();
  return w;
}

async function esperar(cond, ms = 3000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

/** Venta de hoy: 6 x $15 = $90, COGS $60 (un solo lote, costo $10). */
async function sembrarVentaHoy(opciones = {}) {
  const { metodoPago, total = 90, costo = 60, cant = 6 } = opciones;
  await db.productos.put({ id: 'p1', nombre: 'Pan', precio: 15, archivado: false, stockMinimo: 5 });
  await db.lotes.put({
    id: 'l1',
    productoId: 'p1',
    cantidadInicial: 10,
    cantidadVendida: cant,
    costo: 10,
    fecha: AHORA(),
  });
  await db.ventas.put({
    id: 'v1',
    fecha: AHORA(),
    items: [
      {
        productoId: 'p1',
        nombre: 'Pan',
        cantidad: cant,
        unidad: '',
        precio: 15,
        costo,
        ganancia: total - costo,
        lotesUsados: [{ loteId: 'l1', cantidad: cant, costo: 10 }],
      },
    ],
    total,
    ganancia: total - costo,
    anulada: false,
    ...(metodoPago ? { metodoPago } : {}),
  });
  const { useVentasStore } = await import('../src/stores/useVentasStore');
  const { useProductosStore } = await import('../src/stores/useProductosStore');
  const { useLotesStore } = await import('../src/stores/useLotesStore');
  await useVentasStore().cargarVentas();
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

function botonCon(w, texto) {
  return w.findAll('button').filter((b) => b.text().includes(texto))[0];
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  mockPush.mockClear();
  for (const k of Object.keys(routeQuery)) delete routeQuery[k];
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.ajustes.clear(),
    db.movCaja.clear(),
    db.arqueos.clear(),
    db.cierres.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.socios.clear(),
    db.distribuciones.clear(),
    db.asientos.clear(),
    db.fiados.clear(),
    db.turnos.clear(),
    db.config.clear(),
  ]);
  const config = useConfigStore();
  config.cfg.capitalInicial = 100;
  config.cfg.periodoInicio = inicioDiaLocal('2026-09-01').toISOString();
  await db.config.put({
    key: 'cfg',
    value: { capitalInicial: 100, periodoInicio: inicioDiaLocal('2026-09-01').toISOString() },
  });
  await useCajaStore().cargarTodo();
  await useCierresStore().cargarTodo();
  vi.spyOn(toast, 'success').mockImplementation(() => {});
  vi.spyOn(toast, 'error').mockImplementation(() => {});
});

describe('ResumenesView: selector de período y Actualizar cuadre (P19)', () => {
  it('muestra Hoy, 7d, Mes, Mes ant, Año y Período actual; SIN botón Actualizar cuadre (R8: el cuadre se regenera solo)', async () => {
    await sembrarVentaHoy();
    const w = await montar();
    const txt = w.text();
    for (const etiqueta of ['Hoy', '7d', 'Mes', 'Mes ant', 'Año', 'Período actual']) {
      expect(txt).toContain(etiqueta);
    }
    expect(txt).not.toContain('Actualizar cuadre');
    expect(txt).not.toContain('Generar Cuadre');
    // El cuadre de hoy se genera solo al entrar
    expect(txt).toContain('Ventas realizadas: 1');
    w.unmount();
  });
});

describe('ResumenesView: sin Retirar ganancias y períodos plegados (Alain 2026-12-27)', () => {
  it('no muestra Retirar ganancias; de los cerrados se ve uno y Mostrar resto despliega', async () => {
    await sembrarVentaHoy();
    for (const [id, periodo, fecha] of [
      ['c1', 'Período 04/12/2026 al 13/12/2026', '2026-12-13T23:59:59.000Z'],
      ['c2', 'Período 22/11/2026 al 4/12/2026', '2026-12-04T23:59:59.000Z'],
      ['c3', 'Período 8/11/2026 al 22/11/2026', '2026-11-22T23:59:59.000Z'],
    ]) {
      await db.cierres.put({ id, periodo, fecha, ventas: 100, ganancia: 10 });
    }
    await useCierresStore().cargarTodo();
    const w = await montar();
    expect(w.text()).not.toContain('Retirar ganancias');
    expect(w.text()).toContain('Período 04/12/2026 al 13/12/2026');
    expect(w.text()).not.toContain('Período 22/11/2026 al 4/12/2026');
    await botonCon(w, 'Mostrar resto (2)').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Período 22/11/2026 al 4/12/2026');
    expect(w.text()).toContain('Período 8/11/2026 al 22/11/2026');
    w.unmount();
  });
});

describe('ResumenesView: Costo de lo vendido y Ganancia con desglose', () => {
  it('los botones muestran los totales; el selector Por ventas / Por productos cambia AMBOS desgloses', async () => {
    await sembrarVentaHoy();
    const w = await montar();

    // Totales: COGS $60, neta $30
    expect(w.text()).toContain('Costo de lo vendido');
    expect(w.text()).toContain('-$60.00');
    expect(botonCon(w, 'Ganancia').text()).toContain('$30.00');

    // Desglose del costo, por defecto Por productos
    await botonCon(w, 'Costo de lo vendido').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Por ventas');
    expect(w.text()).toContain('Por productos');
    let desglose = w.text();
    expect(desglose).toContain('Pan');
    expect(desglose).toContain('-$60.00');

    // El mismo selector cambia el desglose de la ganancia
    await botonCon(w, 'Ganancia').trigger('click');
    await flushPromises();
    await botonCon(w, 'Por ventas').trigger('click');
    await flushPromises();
    desglose = w.text();
    // Por ventas: la fila es la venta de hoy (fecha + nº de artículos en
    // el costo; fecha + total en la ganancia). El nombre del producto ya
    // no aparece en el desglose (sigue en el cuadre apilado de abajo).
    expect(desglose).toContain('1 artículo');
    expect(desglose).toContain('-$60.00');
    expect(desglose).toContain('$30.00');
    w.unmount();
  });

  it('P1: junto a la ganancia, lo aún por cobrar', async () => {
    await sembrarVentaHoy();
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'Ana',
      total: 90,
      abonado: 30,
      saldoPendiente: 60,
      fechaVenta: AHORA(),
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [],
      actualizadoEn: Date.now(),
    });
    const w = await montar();
    expect(w.text()).toContain('Por cobrar: $60.00 en total.');
    expect(w.text()).not.toContain('De esta ganancia');
    expect(w.text()).toContain('Ganancia neta');
    w.unmount();
  });
});

describe('ResumenesView: Libro diario expandible (E9, M8, M9)', () => {
  it('E9: al entrar regenera los asientos antes de leerlos (libro vacío en BD → se reconstruye)', async () => {
    await sembrarVentaHoy();
    expect(await db.asientos.count()).toBe(0);
    const w = await montar();
    await esperar(() => true);
    expect(await db.asientos.count()).toBeGreaterThan(0);

    await botonCon(w, 'Ver diagnóstico').trigger('click');
    await flushPromises();
    const txt = w.text();
    expect(txt).toContain('Balanza de comprobación');
    expect(txt).toContain('Balanceado');
    expect(txt).not.toContain('Descuadre');
    // Diagnóstico alineado con balanceGeneral().resultado (lote C1):
    // resultado del libro $30 = ganancia acumulada $30 → ✓, no ≠
    const filaRes = w.findAll('.row').filter((r) => r.text().includes('Resultado neto histórico'));
    expect(filaRes.length).toBe(1);
    expect(filaRes[0].text()).toContain('$30.00');
    expect(filaRes[0].text()).toContain('✓');
    expect(filaRes[0].text()).not.toContain('≠');
    w.unmount();
  });

  it('M9: diagnóstico Por cobrar (libro) vs suma de saldoPendiente de fiados', async () => {
    // Venta fiada $60 (4 x $15, COGS $40) + abono $25: por cobrar $35
    await sembrarVentaHoy({ metodoPago: 'fiado', total: 60, costo: 40, cant: 4 });
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'Ana',
      total: 60,
      abonado: 25,
      saldoPendiente: 35,
      fechaVenta: AHORA(),
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [{ id: 'ab1', monto: 25, fecha: AHORA(), movId: 'mc_ab1' }],
      actualizadoEn: Date.now(),
    });
    await db.movCaja.put({
      id: 'mc_ab1',
      fecha: AHORA(),
      tipo: 'ingreso',
      monto: 25,
      concepto: 'Abono de fiado: Ana',
    });
    const w = await montar();
    await botonCon(w, 'Ver diagnóstico').trigger('click');
    await flushPromises();
    const fila = w.findAll('.row').filter((r) => r.text().includes('Por cobrar según las cuentas'));
    expect(fila.length).toBe(1);
    expect(fila[0].text()).toContain('Por cobrar según las cuentas vs lo que falta por cobrar de los fiados');
    expect(fila[0].text()).toContain('$35.00');
    expect(fila[0].text()).toContain('✓');
    w.unmount();
  });

  it('M8/Z09-96: con filtro no se presenta como estado de situación', async () => {
    await sembrarVentaHoy();
    const w = await montar();
    await botonCon(w, 'Ver diagnóstico').trigger('click');
    await flushPromises();
    // 2026-12-09 (hallazgo 6): al entrar, el libro ya sigue el período
    // del cuadre (hoy). Z09-96: eso no es un estado de situación (sin
    // saldos de apertura) y ya no se titula como tal.
    expect(w.text()).toContain('Movimientos del período (no es el estado de situación)');
    expect(w.find('#libro-desde').element.value).toBe(hoyLocal());
    // «Ver todo el historial» vacía el filtro: vuelve el balance completo.
    await botonCon(w, 'Ver todo el historial').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Balance general (estado de situación)');
    expect(w.text()).not.toContain('Movimientos del período');
    const hoy = hoyLocal();
    await w.find('#libro-desde').setValue(hoy);
    await w.find('#libro-hasta').setValue(hoy);
    await w.find('#libro-desde').trigger('change');
    await flushPromises();
    expect(w.text()).toContain('Movimientos del período (no es el estado de situación)');
    w.unmount();
  });
});

describe('ResumenesView: cuadre apilado y reparto (M10c, P5, P17)', () => {
  it('M10c: el cuadre por producto muestra el desglose por lote aunque haya un solo lote', async () => {
    await sembrarVentaHoy();
    const w = await montar();
    // El cuadre por producto está cerrado por defecto (orden de Alain
    // 2026-12-07): se expande al tocar el botón.
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Ver cuadre por producto'))[0]
      .trigger('click');
    await flushPromises();
    const txt = w.text();
    // El botón ya dice «Ocultar…»: la sección está abierta.
    expect(txt).toContain('Ocultar cuadre por producto');
    expect(txt).toContain('Pan');
    // Columnas inequívocas: izquierda Compras, derecha Ventas
    // (Alain 2026-12-27); ingresos y costo vendido bajo Ventas.
    expect(txt).toContain('Compras');
    expect(txt).toContain('Ventas');
    expect(txt).toContain('Ingresos');
    expect(txt).toContain('Costo vendido');
    // Lotes plegados por defecto: se despliegan al tocar «Lotes (1)».
    expect(txt).not.toContain('Lote 1');
    await botonCon(w, 'Lotes (1)').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Lote 1');
    expect(w.text()).toContain('costo $10.00 → precio $15.00');
    w.unmount();
  });

  it('sin socios (ADR-0016): no hay bloque de reparto aunque haya filas viejas', async () => {
    await sembrarVentaHoy();
    useSociosStore().socios = [{ id: 's1', nombre: 'Ana', porcentaje: 50, aporte: 0, activo: true }];
    const w = await montar();
    const txt = w.text();
    expect(txt).not.toContain('Reparto entre socios');
    expect(txt).not.toContain('Si se repartiera toda la ganancia neta');
    w.unmount();
  });
});

describe('ResumenesView: cuadre del turno (?turno=)', () => {
  it('con ?turno=<id> genera el cuadre del rango del turno', async () => {
    await sembrarVentaHoy();
    const apertura = new Date(Date.now() - 3600000).toISOString();
    const cierre = new Date(Date.now() + 3600000).toISOString();
    await db.turnos.put({
      id: 't1',
      fechaApertura: apertura,
      fechaCierre: cierre,
      estado: 'cerrado',
      vendedor: 'Ana',
      efectivoInicial: 0,
    });
    routeQuery.turno = 't1';
    const w = await montar();
    const txt = w.text();
    expect(txt).toContain('Ventas realizadas: 1');
    expect(txt).toContain('$90.00');
    w.unmount();
  });
});

describe('ResumenesView: fechas locales (hallazgo 5 de la prueba en dos pestañas)', () => {
  const TZ_ORIGINAL = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = 'America/Havana'; // la TZ real del dueño (UTC-5 en diciembre)
  });
  afterEach(() => {
    process.env.TZ = TZ_ORIGINAL;
  });

  it('«Anulaciones del período» muestra el día local, no el día UTC anterior', async () => {
    await sembrarVentaHoy();
    const w = await montar();
    // El cuadre es de hoy en La Habana; el bug mostraba el día anterior
    // (fmtFecha parseaba 'YYYY-MM-DD' como medianoche UTC = 19:00 del día
    // anterior en Cuba: el cuadre del 09/12 salía «08/12/26»).
    const hoy = hoyLocal();
    const [y, m, d] = hoy.split('-');
    const esperado = `${d}/${m}/${y.slice(2)}`;
    expect(w.text()).toContain(`Ventas anuladas del ${esperado} al ${esperado}`);
    w.unmount();
  });
});

describe('ResumenesView: el Libro Diario sigue el período elegido (hallazgo 6)', () => {
  it('al entrar arranca en el período del cuadre; al cambiar a «Mes ant.» filtra a ese mes', async () => {
    await sembrarVentaHoy();
    const w = await montar();
    await botonCon(w, 'Ver diagnóstico').trigger('click');
    await flushPromises();

    // Al entrar, el filtro del libro es el período del cuadre (hoy).
    expect(w.find('#libro-desde').element.value).toBe(hoyLocal());
    expect(w.find('#libro-hasta').element.value).toBe(hoyLocal());

    // «Mes ant.»: el cuadre se pone a cero y el libro DEBE seguirlo (antes
    // seguía mostrando diciembre, $3890, con el cuadre en cero).
    await botonCon(w, 'Mes ant').trigger('click');
    await flushPromises();
    const rango = mesAnteriorRango();
    await esperar(() => w.find('#libro-desde').element?.value === rango.inicio);
    expect(w.find('#libro-desde').element.value).toBe(rango.inicio);
    expect(w.find('#libro-hasta').element.value).toBe(rango.fin);
    expect(w.text()).toContain('mismo período que el cuadre de arriba');
    expect(w.text()).toContain('Sin movimientos en ese período');
    expect(w.text()).not.toContain('Balanza de comprobación');
    w.unmount();
  });
});

describe('ResumenesView: la línea del lote no se trunca (hallazgo 11)', () => {
  it('la subfila del lote puede envolverse y estrecharse en su contenedor flex', async () => {
    await sembrarVentaHoy();
    const w = await montar();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Ver cuadre por producto'))[0]
      .trigger('click');
    await flushPromises();
    // Lotes plegados (Alain 2026-12-27): desplegar antes de mirar.
    await botonCon(w, 'Lotes (1)').trigger('click');
    await flushPromises();
    const lote = w.findAll('.det').find((el) => el.text().includes('Lote 1'));
    expect(lote).toBeTruthy();
    expect(lote.text()).toContain('stock 4 ($40.00)');
    expect(lote.classes()).toContain('cuadre-lote');
    w.unmount();
  });
});
