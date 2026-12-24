/**
 * Oleada 2 zona FIADO-CLIENTE (frentes 46/48/21):
 * 1. «Fiar los $X que faltan»: venta fiada + abono inicial enlazado por
 *    movId a su espejo de caja en la misma transacción. Caja, libro,
 *    saldo del cliente, stock y sync cuadran antes/después; doble
 *    toque no duplica; Deshacer corrige el abono inicial a 0 y anula.
 * 2. Fecha de abono retroactiva plegada: guardas (no futura, no antes
 *    de la venta, período cerrado con borde del día del cierre) y
 *    doble fecha registradaEn en abono y espejo.
 * 3. «Maria»/«María» no parten la deuda al crear/fiar (clave que pliega
 *    vocales, ñ protegida); las variantes históricas NO se fusionan a
 *    ciegas: propuesta visible, unión confirmada reversible con rastro
 *    que viaja por sync y alias para el fiado tardío.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    AlertDialogRoot: raiz('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import { db, seguimiento, TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerCambiosDesde } from '../src/sync/motor';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { regenerarAsientos, balanceGeneral, CUENTAS } from '../src/services/libroDiario';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { claveNombreCliente, claveNombreExactaCliente } from '../src/utils/clienteNombre';
import { fechaLocal, fechaLocalHaceDias, hoyLocal } from '../src/utils/fecha';
import { generarTextoRecibo } from '../src/utils/recibo';
import { useCobro } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useFiadosStore, resolverFechaAbono, ultimoAbonoDe } from '../src/stores/useFiadosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { datosDeStores } from '../src/stores/exportar';
import { toastMsg } from '../src/utils/toast';
import AbonoFiadoModal from '../src/components/AbonoFiadoModal.vue';
import HistorialVentaItem from '../src/components/HistorialVentaItem.vue';

const pausa = () => new Promise((r) => setTimeout(r, 5));
async function esperar(condicion, intentos = 200) {
  for (let i = 0; i < intentos; i++) {
    if (await condicion()) return;
    await pausa();
    await flushPromises();
  }
  throw new Error('esperar: la condición no se cumplió');
}

async function limpiar() {
  for (const t of [
    'productos',
    'lotes',
    'ventas',
    'compras',
    'gastos',
    'fiados',
    'clientes',
    'movCaja',
    'capital',
    'socios',
    'retiros',
    'ajustes',
    'arqueos',
    'cierres',
    'asientos',
    'cambios',
    'descartes',
    'config',
  ]) {
    await db.table(t).clear();
  }
}

/** Producto de $1000 con stock y carrito listo; cliente opcional. */
async function semillarCobro({ cliente = null } = {}) {
  await db.productos.put({ id: 'p1', nombre: 'Café', precio: 1000, archivado: false });
  await db.lotes.put({
    id: 'l1',
    productoId: 'p1',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 600,
    fecha: new Date().toISOString(),
  });
  if (cliente) await db.clientes.put(cliente);
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useClientesStore().cargarClientes();
  useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: 1000, unidad: 'u' }];
}

const cajaBD = () => saldoCajaFresco(0);
async function libroNeto() {
  await regenerarAsientos();
  const asientos = await db.asientos.toArray();
  const neto = (cuenta) =>
    asientos.reduce(
      (s, a) => s + (a.cuentaDebe === cuenta ? a.monto : 0) - (a.cuentaHaber === cuenta ? a.monto : 0),
      0
    );
  return { asientos, caja: neto(CUENTAS.CAJA), porCobrar: neto(CUENTAS.POR_COBRAR), ingresos: neto(CUENTAS.INGRESOS) };
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await limpiar();
  useConfigStore().cfg.pinActivo = false;
  useConfigStore().cfg.periodoInicio = '2026-01-01T00:00:00.000Z';
});

describe('clave de identidad del cliente (frente 21)', () => {
  it('pliega vocales con tilde/diéresis y protege la ñ', () => {
    expect(claveNombreCliente('Maria')).toBe(claveNombreCliente('María'));
    expect(claveNombreCliente('MARÍA  PÉREZ')).toBe(claveNombreCliente('maria perez'));
    expect(claveNombreCliente('Güero')).toBe(claveNombreCliente('Guero'));
    expect(claveNombreCliente('Peña')).not.toBe(claveNombreCliente('Pena'));
    // La clave exacta (fusión automática de sync) sí distingue la tilde.
    expect(claveNombreExactaCliente('Maria')).not.toBe(claveNombreExactaCliente('María'));
  });

  it('crear «Maria» existiendo «María» devuelve la misma y no duplica', async () => {
    const store = useClientesStore();
    const maria = await store.obtenerOCrear('María');
    const otra = await store.obtenerOCrear('Maria');
    expect(otra.id).toBe(maria.id);
    expect(otra.nombre).toBe('María');
    expect(await db.clientes.count()).toBe(1);
    expect(store.clientePorNombre('maria').id).toBe(maria.id);
    expect(store.buscarClientes('maria').map((c) => c.id)).toEqual([maria.id]);
  });
});

describe('fiar lo que falta (frente 46)', () => {
  it('$1000 con $700 en mano: caja +700, deuda $300, libro y stock cuadran', async () => {
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', creadoEn: 1 } });
    expect(await cajaBD()).toBe(0);
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    expect(cobro.cobroModal.falta).toBe(300);
    cobro.fiarLoQueFalta();
    expect(cobro.cobroModal.metodoPago).toBe('fiado');
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    await esperar(async () => (await db.ventas.count()) === 1 && useUIStore().cobroAbierto === false);

    const venta = (await db.ventas.toArray())[0];
    expect(venta).toMatchObject({ metodoPago: 'fiado', total: 1000, recibido: 700 });
    expect(venta.vuelto).toBeUndefined();
    const fiado = (await db.fiados.toArray())[0];
    expect(fiado).toMatchObject({
      clienteId: 'c1',
      cliente: 'María',
      total: 1000,
      abonado: 700,
      saldoPendiente: 300,
      estado: 'pendiente',
    });
    expect(fiado.abonos).toHaveLength(1);
    const abono = fiado.abonos[0];
    expect(abono).toMatchObject({ monto: 700, nota: 'Pagó al comprar' });
    // Fecha del abono = fecha exacta de la venta; espejo enlazado.
    expect(abono.fecha).toBe(venta.fecha);
    expect(abono.registradaEn).toBe(venta.fecha);
    const espejo = await db.movCaja.get(abono.movId);
    expect(espejo).toMatchObject({
      tipo: 'ingreso',
      monto: 700,
      fecha: venta.fecha,
      concepto: 'Abono de fiado: María',
    });
    // Antes/después: caja, saldo del cliente, stock.
    expect(await cajaBD()).toBe(700);
    await useClientesStore().actualizarSaldos();
    expect(useClientesStore().saldoDe('c1')).toBe(300);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(1);
    // Libro neto: Caja +700, Por cobrar +300, Ingresos +1000 (haber = -).
    const libro = await libroNeto();
    expect(libro.caja).toBe(700);
    expect(libro.porCobrar).toBe(300);
    expect(libro.ingresos).toBe(-1000);
    // Sin doble conteo: ningún asiento ajusteCaja por el espejo.
    expect(libro.asientos.filter((a) => a.refTipo === 'ajusteCaja')).toHaveLength(0);
    expect(balanceGeneral(libro.asientos).cuadra).not.toBe(false);
    // Toast y recibo dicen pagó/debe, sin vuelto.
    expect(toastMsg).toHaveBeenCalledWith(
      expect.stringContaining('pagó $700.00 ahora, debe $300.00'),
      expect.anything(),
      'Deshacer',
      expect.any(Function),
      30000,
      'deshacer-cobro'
    );
    const texto = generarTextoRecibo({ venta, nombreTienda: 'Tienda', recibido: 700, cliente: 'María' });
    expect(texto).toContain('Recibido: $700.00');
    expect(texto).toContain('Debe: $300.00');
    expect(texto).not.toContain('Vuelto');
    // Historial: «Fiado $300 de $1000».
    const w = mount(HistorialVentaItem, { props: { venta, expandida: false, editable: true } });
    expect(w.text()).toContain('Fiado $300.00 de $1,000.00');
    // Sync: la fila pasa la validación remota (saldo y suma de abonos).
    expect(
      validarFilaRemota({ tabla: 'fiados', id: fiado.id, ts: Date.now(), dispositivo: 'dev_x', datos: fiado })
    ).toBeNull();
    expect(
      validarFilaRemota({ tabla: 'movCaja', id: espejo.id, ts: Date.now(), dispositivo: 'dev_x', datos: espejo })
    ).toBeNull();
    // Abono posterior de $300 salda; mayor se limita al saldo.
    await expect(useFiadosStore().registrarAbono(fiado.id, 400)).resolves.toMatchObject({
      estado: 'pagado',
      abonado: 1000,
    });
    expect(await cajaBD()).toBe(1000);
  });

  it('doble toque en confirmar no duplica venta, fiado ni espejo', async () => {
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', creadoEn: 1 } });
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    cobro.confirmarPago();
    await esperar(async () => (await db.ventas.count()) === 1 && useUIStore().cobroAbierto === false);
    await pausa();
    expect(await db.ventas.count()).toBe(1);
    expect(await db.fiados.count()).toBe(1);
    expect(await db.movCaja.count()).toBe(1);
    expect(await cajaBD()).toBe(700);
  });

  it('cliente nuevo escrito sin tilde fía a la existente; nuevo de verdad nace en la transacción', async () => {
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', creadoEn: 1 } });
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    // Como lo deja VentasView si no elige de la lista: nombre nuevo.
    cobro.cobroModal.clienteNuevoNombre = 'Maria';
    cobro.cobroModal.clienteNombre = 'Maria';
    cobro.confirmarPago();
    await esperar(async () => (await db.fiados.count()) === 1 && useUIStore().cobroAbierto === false);
    expect(await db.clientes.count()).toBe(1);
    expect((await db.fiados.toArray())[0]).toMatchObject({ clienteId: 'c1', cliente: 'María', saldoPendiente: 300 });

    // Nombre realmente nuevo: un solo cliente más, ligado al fiado.
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: 1000, unidad: 'u' }];
    cobro.iniciarCobro();
    cobro.elegirMetodoPago('fiado');
    cobro.cobroModal.clienteNuevoNombre = 'Juan';
    cobro.cobroModal.clienteNombre = 'Juan';
    cobro.confirmarPago();
    await esperar(async () => (await db.fiados.count()) === 2);
    expect(await db.clientes.count()).toBe(2);
    const fiadoJuan = (await db.fiados.toArray()).find((f) => f.cliente === 'Juan');
    expect(fiadoJuan.clienteId).toBeTruthy();
    expect(fiadoJuan.saldoPendiente).toBe(1000);
  });

  it('límite mira la falta: $500 de límite pagando $700 pasa sin PIN; falta $600 pide PIN y lo dice', async () => {
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', limiteCredito: 500, creadoEn: 1 } });
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    // Esperar también el cierre: desde el frente dinero, confirmarPago
    // se ignora mientras el cobro anterior procesa (anti doble toque,
    // botón deshabilitado en UI); armar la venta siguiente antes de
    // que termine dejaba el segundo confirmarPago descartado.
    await esperar(async () => (await db.ventas.count()) === 1 && useUIStore().cobroAbierto === false);
    expect(useUIStore().confirm.activo).toBe(false);

    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: 1000, unidad: 'u' }];
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '400';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    await esperar(() => useUIStore().confirm.activo === true);
    // Ya debe $300; con los $600 que fía quedaría en $900 > $500.
    expect(useUIStore().confirm.msg).toContain('Con los $600.00 que fía');
    expect(useUIStore().confirm.msg).not.toContain('venta de $1,000');
    expect(await db.ventas.count()).toBe(1);
  });

  it('volver atrás y sumar un billete que cubre confirma como efectivo con vuelto, no fiado', async () => {
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', creadoEn: 1 } });
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.elegirMetodoPago('efectivo');
    cobro.cobroModal.recibido = '1100';
    cobro.actualizarRecibido();
    cobro.confirmarPago();
    await esperar(async () => (await db.ventas.count()) === 1 && useUIStore().cobroAbierto === false);
    const venta = (await db.ventas.toArray())[0];
    expect(venta).toMatchObject({ metodoPago: 'efectivo', recibido: 1100, vuelto: 100 });
    expect(await db.fiados.count()).toBe(0);
    expect(await db.movCaja.count()).toBe(0);
    expect(await cajaBD()).toBe(1000);
  });

  it('Deshacer el parcial devuelve el pago inicial y anula (corregir abono a 0)', async () => {
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', creadoEn: 1 } });
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    await esperar(async () => (await db.ventas.count()) === 1 && useUIStore().cobroAbierto === false);
    expect(await cajaBD()).toBe(700);
    const llamada = toastMsg.mock.calls.find((c) => c[2] === 'Deshacer');
    expect(llamada).toBeTruthy();
    llamada[3]();
    await esperar(async () => (await db.ventas.toArray())[0]?.anulada === true);
    expect(await cajaBD()).toBe(0);
    expect(await db.fiados.count()).toBe(0);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0);
    expect(useVentasStore().carrito).toHaveLength(1);
    const libro = await libroNeto();
    expect(libro.caja).toBe(0);
    expect(libro.porCobrar).toBe(0);
  });

  it('anular desde historial con abono bloquea en texto llano con la salida', async () => {
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', creadoEn: 1 } });
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    await esperar(async () => (await db.ventas.count()) === 1);
    const venta = (await db.ventas.toArray())[0];
    await useVentasStore().cargarVentas();
    await expect(useVentasStore().anularVenta(venta.id, 'Error de precio')).rejects.toThrow(
      /corrige o anula ese abono en Fiados/
    );
    expect(await cajaBD()).toBe(700);
  });
});

describe('fecha de abono retroactiva (frente 48)', () => {
  async function semillarFiado() {
    const fechaVenta = new Date(Date.now() - 5 * 86400000).toISOString();
    await db.clientes.put({ id: 'c1', nombre: 'María', creadoEn: 1 });
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'María',
      clienteId: 'c1',
      total: 1000,
      abonado: 0,
      saldoPendiente: 1000,
      fechaVenta,
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [],
      actualizadoEn: 1,
    });
    await useFiadosStore().cargarFiados();
    return fechaVenta;
  }

  it('abono de ayer: fecha mediodía local, registradaEn ahora en abono y espejo, caja igual', async () => {
    await semillarFiado();
    const ayer = fechaLocalHaceDias(1);
    const actualizado = await useFiadosStore().registrarAbono('f1', 300, '', { fecha: ayer });
    const abono = actualizado.abonos[0];
    expect(fechaLocal(abono.fecha)).toBe(ayer);
    expect(new Date(abono.fecha).getHours()).toBe(12);
    expect(fechaLocal(abono.registradaEn)).toBe(hoyLocal());
    const espejo = await db.movCaja.get(abono.movId);
    expect(espejo.fecha).toBe(abono.fecha);
    expect(espejo.registradaEn).toBe(abono.registradaEn);
    expect(await cajaBD()).toBe(300);
    expect(actualizado.saldoPendiente).toBe(700);
    expect(
      validarFilaRemota({ tabla: 'fiados', id: 'f1', ts: Date.now(), dispositivo: 'dev_x', datos: actualizado })
    ).toBeNull();
  });

  it('guardas: futura, antes de la venta y período cerrado se rechazan sin escribir', async () => {
    const fechaVenta = await semillarFiado();
    const manana = fechaLocal(new Date(Date.now() + 86400000));
    await expect(useFiadosStore().registrarAbono('f1', 100, '', { fecha: manana })).rejects.toThrow(
      'todavía no ha llegado'
    );
    const antesVenta = fechaLocal(new Date(new Date(fechaVenta).getTime() - 86400000));
    await expect(useFiadosStore().registrarAbono('f1', 100, '', { fecha: antesVenta })).rejects.toThrow(
      'antes de la venta'
    );
    // Período que empezó ayer: anteayer ya está cerrado.
    useConfigStore().cfg.periodoInicio = new Date(Date.now() - 86400000).toISOString();
    await db.config.put({ key: 'cfg', value: { periodoInicio: useConfigStore().cfg.periodoInicio } });
    await expect(useFiadosStore().registrarAbono('f1', 100, '', { fecha: fechaLocalHaceDias(2) })).rejects.toThrow(
      'ya está cerrado'
    );
    expect((await db.fiados.get('f1')).abonos).toHaveLength(0);
    expect(await db.movCaja.count()).toBe(0);
    expect(await cajaBD()).toBe(0);
  });

  it('día del cierre: la hora se fija tras el cierre y avisa; cuenta en el período actual', () => {
    const dia = '2026-12-20';
    const cierre = new Date(dia + 'T15:00:00');
    const resuelta = resolverFechaAbono(dia, {
      ahora: new Date('2026-12-23T10:00:00').toISOString(),
      periodoInicio: cierre.toISOString(),
      fechaVenta: '2026-12-19T10:00:00.000Z',
    });
    expect(resuelta.avisoPeriodoActual).toBe(true);
    expect(new Date(resuelta.fecha).getTime()).toBe(cierre.getTime() + 1);
    expect(fechaLocal(resuelta.fecha)).toBe(dia);
    expect(fechaLocal(resuelta.registradaEn)).toBe('2026-12-23');
  });

  it('modal: fecha plegada «hoy», «Fue otro día» despliega y el toast nombra ayer', async () => {
    await semillarFiado();
    const fiado = await db.fiados.get('f1');
    const w = mount(AbonoFiadoModal, { props: { fiado }, attachTo: document.body });
    await flushPromises();
    expect(w.text()).toContain('Fecha: hoy');
    expect(w.find('#abono-fecha').exists()).toBe(false);
    const botonOtroDia = w.findAll('button').find((b) => b.text() === 'Fue otro día');
    await botonOtroDia.trigger('click');
    await w.find('#abono-fecha').setValue(fechaLocalHaceDias(1));
    await w.find('#abono-monto').setValue('300');
    const boton = w.findAll('button').find((b) => b.text() === 'Registrar abono');
    await boton.trigger('click');
    await esperar(async () => (await db.fiados.get('f1')).abonos.length === 1);
    // El toast llega tras la escritura en BD: esperar la llamada, no solo el abono.
    await vi.waitFor(() =>
      expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('Abono de ayer registrado: $300.00'))
    );
    w.unmount();
  });

  it('último abono manda la fecha del hecho, no el registro', async () => {
    await semillarFiado();
    await useFiadosStore().registrarAbono('f1', 100);
    const actualizado = await useFiadosStore().registrarAbono('f1', 200, '', { fecha: fechaLocalHaceDias(1) });
    expect(ultimoAbonoDe(actualizado).monto).toBe(100);
    expect(await cajaBD()).toBe(300);
  });
});

describe('fusión propuesta visible y reversible (frente 21)', () => {
  async function semillarDuplicadas() {
    await db.clientes.bulkPut([
      { id: 'c1', nombre: 'María', telefono: '555-1', limiteCredito: 500, creadoEn: 10 },
      { id: 'c2', nombre: 'Maria', notas: 'vecina', limiteCredito: 300, creadoEn: 20 },
    ]);
    await db.fiados.bulkPut([
      {
        id: 'f1',
        ventaId: 'v1',
        cliente: 'María',
        clienteId: 'c1',
        total: 400,
        abonado: 0,
        saldoPendiente: 400,
        fechaVenta: new Date().toISOString(),
        estado: 'pendiente',
        abonos: [],
      },
      {
        id: 'f2',
        ventaId: 'v2',
        cliente: 'Maria',
        clienteId: 'c2',
        total: 250,
        abonado: 0,
        saldoPendiente: 250,
        fechaVenta: new Date().toISOString(),
        estado: 'pendiente',
        abonos: [],
      },
    ]);
    const store = useClientesStore();
    await store.cargarClientes();
    await store.actualizarSaldos();
    return store;
  }

  it('propuesta con deudas; unir re-enlaza, deja rastro y deshacer restaura todo', async () => {
    const store = await semillarDuplicadas();
    expect(store.propuestasFusion).toHaveLength(1);
    expect(store.propuestasFusion[0].clientes.map((c) => c.nombre).sort()).toEqual(['Maria', 'María']);
    await db.cambios.clear();

    const unida = await store.unirClientes('c1', 'c2');
    expect(unida.nombre).toBe('María');
    expect(unida.telefono).toBe('555-1');
    expect(unida.notas).toBe('vecina');
    expect(unida.limiteCredito).toBe(300);
    expect(await db.clientes.count()).toBe(1);
    expect((await db.fiados.get('f2')).clienteId).toBe('c1');
    await store.actualizarSaldos();
    expect(store.saldoDe('c1')).toBe(650);
    expect(store.propuestasFusion).toHaveLength(0);
    // Rastro sync: put superviviente, delete perdedor y put del fiado.
    const cambios = await db.cambios.toArray();
    expect(cambios.some((c) => c.tabla === 'clientes' && c.registroId === 'c2' && c.tipo === 'delete')).toBe(true);
    expect(cambios.some((c) => c.tabla === 'fiados' && c.registroId === 'f2' && c.tipo === 'put')).toBe(true);
    expect(store.ultimaFusionDeshacible.rastro.perdedor.nombre).toBe('Maria');

    await store.deshacerUnionClientes();
    expect(await db.clientes.count()).toBe(2);
    expect((await db.clientes.get('c2')).nombre).toBe('Maria');
    expect((await db.fiados.get('f2')).clienteId).toBe('c2');
    expect((await db.clientes.get('c1')).limiteCredito).toBe(500);
    await store.actualizarSaldos();
    expect(store.saldoDe('c1')).toBe(400);
    expect(store.saldoDe('c2')).toBe(250);
    expect(store.ultimaFusionDeshacible).toBeNull();
  });

  it('no une nombres que no son el mismo con distinta tilde', async () => {
    const store = await semillarDuplicadas();
    await db.clientes.put({ id: 'c3', nombre: 'Juan', creadoEn: 30 });
    await expect(store.unirClientes('c1', 'c3')).rejects.toThrow(/no son el mismo/);
    expect(await db.clientes.count()).toBe(3);
  });
});

describe('sync y respaldo del parcial y la identidad', () => {
  const B = new TiendaProDB('Oleada2FiadoB');
  const ctxA = { db, seg: seguimiento };
  const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };
  afterAll(async () => {
    await B.delete();
  });
  async function limpiarB() {
    for (const t of TABLAS_SINCRONIZABLES) await B.table(t).clear();
    await B.cambios.clear();
    await B.descartes.clear();
  }

  it('el parcial viaja entero: B queda con deuda $300 y caja $700', async () => {
    await limpiarB();
    await semillarCobro({ cliente: { id: 'c1', nombre: 'María', creadoEn: 1 } });
    await db.cambios.clear();
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    await esperar(async () => (await db.fiados.count()) === 1 && useUIStore().cobroAbierto === false);
    const { filas } = await obtenerCambiosDesde(ctxA, 0);
    const res = await aplicarRemotas(ctxB, filas, 'wifi');
    expect(res.invalidos).toBe(0);
    const fiadoB = (await B.fiados.toArray())[0];
    expect(fiadoB).toMatchObject({ abonado: 700, saldoPendiente: 300 });
    const espejoB = await B.movCaja.get(fiadoB.abonos[0].movId);
    expect(espejoB.monto).toBe(700);
    expect(await saldoCajaFresco(0, B)).toBe(700);
  });

  it('«Maria» remota con «María» local NO se fusiona a ciegas: avisa y propone', async () => {
    await limpiarB();
    await db.clientes.put({ id: 'c1', nombre: 'María', creadoEn: Date.now() });
    const filas = [
      {
        tabla: 'clientes',
        id: 'c9',
        ts: Date.now(),
        dispositivo: 'dev_zzz',
        datos: { id: 'c9', nombre: 'Maria', creadoEn: Date.now() },
      },
    ];
    const res = await aplicarRemotas(ctxA, filas, 'wifi');
    expect(res.avisos.some((a) => a.includes('no se unieron solos'))).toBe(true);
    expect(await db.clientes.count()).toBe(2);
    const store = useClientesStore();
    await store.cargarClientes();
    expect(store.propuestasFusion).toHaveLength(1);
  });

  it('fiado tardío al cliente unido cae en el superviviente (alias)', async () => {
    await limpiarB();
    await db.clientes.bulkPut([
      { id: 'c1', nombre: 'María', creadoEn: 10 },
      { id: 'c2', nombre: 'Maria', creadoEn: 20 },
    ]);
    await db.fiados.put({
      id: 'f2',
      ventaId: 'v2',
      cliente: 'Maria',
      clienteId: 'c2',
      total: 250,
      abonado: 0,
      saldoPendiente: 250,
      fechaVenta: new Date().toISOString(),
      estado: 'pendiente',
      abonos: [],
    });
    const store = useClientesStore();
    await store.cargarClientes();
    await store.unirClientes('c1', 'c2');
    // El otro teléfono, sin conexión, le fió a c2 y el fiado llega ahora.
    const filas = [
      {
        tabla: 'fiados',
        id: 'f9',
        ts: Date.now() + 1000,
        dispositivo: 'dev_zzz',
        datos: {
          id: 'f9',
          ventaId: 'v9',
          cliente: 'Maria',
          clienteId: 'c2',
          total: 100,
          abonado: 0,
          saldoPendiente: 100,
          fechaVenta: new Date().toISOString(),
          estado: 'pendiente',
          abonos: [],
        },
      },
    ];
    const res = await aplicarRemotas(ctxA, filas, 'wifi');
    expect(res.invalidos).toBe(0);
    expect(await db.fiados.get('f9')).toMatchObject({ clienteId: 'c1', cliente: 'María', saldoPendiente: 100 });
  });

  it('respaldo ida y vuelta conserva registradaEn; copia vieja sin el campo importa', async () => {
    await db.clientes.put({ id: 'c1', nombre: 'María', creadoEn: Date.now() });
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 1000, archivado: false });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date(Date.now() - 5 * 86400000).toISOString(),
      total: 1000,
      ganancia: 400,
      metodoPago: 'fiado',
      items: [{ productoId: 'p1', nombre: 'Café', cantidad: 1, precio: 1000, costo: 600, ganancia: 400 }],
    });
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'María',
      clienteId: 'c1',
      total: 1000,
      abonado: 0,
      saldoPendiente: 1000,
      fechaVenta: new Date(Date.now() - 5 * 86400000).toISOString(),
      estado: 'pendiente',
      abonos: [],
    });
    await useFiadosStore().registrarAbono('f1', 300, '', { fecha: fechaLocalHaceDias(1) });
    const respaldo = await datosDeStores();
    const exportado = respaldo.fiados.find((f) => f.id === 'f1');
    expect(exportado.abonos[0].registradaEn).toBeTruthy();
    await db.fiados.clear();
    await db.movCaja.clear();
    await useBackupStore().importarData(structuredClone(respaldo));
    const f = await db.fiados.get('f1');
    expect(f.abonos[0].registradaEn).toBe(exportado.abonos[0].registradaEn);
    expect(await cajaBD()).toBe(300);

    // Copia vieja sin registradaEn: importa y se lee como fecha.
    const viejo = structuredClone(respaldo);
    delete viejo.fiados[0].abonos[0].registradaEn;
    for (const mov of viejo.movCaja || []) delete mov.registradaEn;
    await useBackupStore().importarData(viejo);
    expect((await db.fiados.get('f1')).abonos[0].registradaEn).toBeUndefined();
    expect(await cajaBD()).toBe(300);
  });
});
