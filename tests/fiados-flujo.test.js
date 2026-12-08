/**
 * Tests del flujo completo de fiados (ventas a crédito / por cobrar):
 * - vender fiado: la caja NO sube, el por cobrar sube, el libro diario
 *   debita Cuentas por cobrar y el fiado queda creado con su cliente.
 * - vender fiado sin cliente: el cobro no se procesa.
 * - abonar parcial: la caja sube el abono, el saldo baja, el libro
 *   debita Caja y acredita Por cobrar (sin duplicar el espejo de caja).
 * - saldar: estado pagado y caja completa.
 * - abono mayor que el saldo: se limita al saldo (P11) y salda el fiado.
 * - fiado vencido: aparece en la lista de vencidos y en el recordatorio.
 * - venta fiada se sincroniza: deja su entrada en `cambios`.
 * - respaldo/export incluye fiados (y la validación los comprueba).
 * - anular venta fiada sin abonos borra el fiado; con abonos se rechaza;
 *   la anulación parcial ajusta el total del fiado.
 * - el balance general cuadra con ventas fiadas y abonos (Por cobrar es
 *   activo).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

// R3 P1 (revisión final): el modal de abono de FiadosView migró a reka-ui
// Dialog; el Dialog real no renderiza su contenido en happy-dom, así que se
// usa el mismo stub passthrough que en tests/accesibilidad-r11.test.js.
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

import { db } from '../src/db';
import {
  generarAsientos,
  balanceGeneral,
  CUENTAS,
  regenerarAsientos,
  regenerarAsientosPorRefs,
} from '../src/services/libroDiario';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useFiadosStore, esFiadoVencido, saldoPendienteDe } from '../src/stores/useFiadosStore';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCobro } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { validarFilaRemota } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { datosDeStores } from '../src/stores/exportar';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import AppIcon from '../src/components/AppIcon.vue';
import FiadosView from '../src/views/FiadosView.vue';

const AHORA = () => new Date().toISOString();
const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const AYER = () => HACE(1).slice(0, 10);
const MANANA = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

async function semillarProducto(id = 'p_1', precio = 15, costo = 10, stock = 10) {
  await db.productos.put({ id, nombre: 'Refresco ' + id, precio, archivado: false });
  await db.lotes.put({
    id: 'l_' + id,
    productoId: id,
    cantidadInicial: stock,
    cantidadVendida: 0,
    costo,
    fecha: AHORA(),
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

/** Vende 2 uds. de p_1 a 15 fiado a Juan Pérez (total 30). Devuelve la venta y el fiado. */
async function venderFiado(opciones = {}) {
  await semillarProducto();
  const ventas = useVentasStore();
  ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco p_1', cant: 2, precio: 15, unidad: 'u' }];
  useUIStore().cobroAbierto = true;

  const { procesarVenta, cobroModal } = useCobro();
  cobroModal.metodoPago = 'fiado';
  // El cliente del fiado se elige del directorio (ya no se escribe a mano).
  const cliente = await useClientesStore().obtenerOCrear(opciones.cliente ?? 'Juan Pérez');
  cobroModal.clienteId = cliente.id;
  cobroModal.clienteNombre = cliente.nombre;
  cobroModal.fechaVencimiento = opciones.fechaVencimiento ?? '';
  await procesarVenta();

  await ventas.cargarVentas();
  const fiados = useFiadosStore();
  await fiados.cargarFiados();
  // La última venta fiada (el helper se llama varias veces en un mismo test).
  const ventasFiadas = (await db.ventas.toArray()).filter((v) => v.metodoPago === 'fiado');
  const venta = ventasFiadas[ventasFiadas.length - 1];
  return { venta, fiado: fiados.fiados.find((f) => f.ventaId === venta.id) };
}

/** Libro regenerado completo desde la BD (vía pública, no snapshot manual). */
async function libroActual() {
  await regenerarAsientos();
  return db.asientos.toArray();
}

function asientoPorId(asientos, id) {
  return asientos.find((a) => a.id === id);
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.fiados.clear(),
    db.clientes.clear(),
    db.movCaja.clear(),
    db.asientos.clear(),
    db.cambios.clear(),
    db.config.clear(),
  ]);
});

describe('vender fiado', () => {
  it('la caja NO sube, el por cobrar sube y el libro debita Cuentas por cobrar', async () => {
    const { venta, fiado } = await venderFiado({ fechaVencimiento: MANANA() });

    expect(venta).toBeDefined();
    expect(venta.metodoPago).toBe('fiado');
    expect(venta.total).toBe(30);
    expect(fiado).toBeDefined();
    expect(fiado.cliente).toBe('Juan Pérez');
    expect(fiado.ventaId).toBe(venta.id);
    expect(fiado.total).toBe(30);
    expect(fiado.abonado).toBe(0);
    expect(fiado.saldoPendiente).toBe(30);
    expect(fiado.estado).toBe('pendiente');
    expect(fiado.fechaVencimiento).toBe(MANANA());
    expect(fiado.abonos).toEqual([]);

    // Solo el efectivo entra a caja: el saldo sigue en 0.
    expect(useCajaStore().saldoCaja).toBe(0);

    // El total por cobrar del store sube en 30.
    expect(useFiadosStore().totalPorCobrar).toBe(30);

    // Libro diario: venta debita Por cobrar (no Caja) y acredita Ingresos.
    const asientos = await libroActual();
    const ventaAsiento = asientoPorId(asientos, 'venta:' + venta.id);
    expect(ventaAsiento).toBeDefined();
    expect(ventaAsiento.cuentaDebe).toBe(CUENTAS.POR_COBRAR);
    expect(ventaAsiento.cuentaHaber).toBe(CUENTAS.INGRESOS);
    expect(ventaAsiento.monto).toBe(30);
    // Balance: Por cobrar 30 en el activo, patrimonio con el resultado.
    const bg = balanceGeneral(asientos);
    expect(bg.porCobrar).toBe(30);
    expect(bg.caja).toBe(0);
    expect(bg.cuadra).toBe(true);
  });

  it('sin cliente el cobro no se procesa (ni venta ni fiado)', async () => {
    await semillarProducto();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco p_1', cant: 2, precio: 15, unidad: 'u' }];
    useUIStore().cobroAbierto = true;

    const { procesarVenta, cobroModal, confirmarPago } = useCobro();
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteId = '';
    cobroModal.clienteNombre = '   ';
    confirmarPago();

    expect(await db.ventas.count()).toBe(0);
    expect(await db.fiados.count()).toBe(0);
    expect(useUIStore().cobroAbierto).toBe(true);
    // Y con cliente sí procesa (misma sesión de cobro).
    const cliente = await useClientesStore().obtenerOCrear('María');
    cobroModal.clienteId = cliente.id;
    cobroModal.clienteNombre = cliente.nombre;
    await procesarVenta();
    expect(await db.ventas.count()).toBe(1);
    expect(await db.fiados.count()).toBe(1);
  });

  it('la venta fiada deja su entrada en `cambios` (se sincroniza)', async () => {
    expect(TABLAS_SINCRONIZABLES).toContain('fiados');
    const { fiado } = await venderFiado();
    const entradas = await db.cambios.where('tabla').equals('fiados').toArray();
    expect(entradas.length).toBeGreaterThanOrEqual(1);
    expect(entradas.some((c) => c.registroId === fiado.id && c.tipo === 'put' && c.propagar === 1)).toBe(true);
  });
});

describe('abonos', () => {
  it('abono parcial: caja sube el abono, saldo baja y el libro es correcto', async () => {
    const { venta, fiado } = await venderFiado();
    const store = useFiadosStore();

    const actualizado = await store.registrarAbono(fiado.id, 10);
    expect(actualizado.abonado).toBe(10);
    expect(actualizado.saldoPendiente).toBe(20);
    expect(actualizado.estado).toBe('pendiente');
    expect(actualizado.abonos).toHaveLength(1);
    expect(actualizado.abonos[0].monto).toBe(10);
    expect(actualizado.abonos[0].movId).toBeTruthy();

    // El abono SÍ entra a caja.
    expect(useCajaStore().saldoCaja).toBe(10);
    expect(useFiadosStore().totalPorCobrar).toBe(20);

    // El espejo en movCaja existe y es el del abono.
    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].id).toBe(actualizado.abonos[0].movId);
    expect(movs[0].tipo).toBe('ingreso');
    expect(movs[0].monto).toBe(10);

    // Libro: el abono debita Caja y acredita Por cobrar; el espejo NO
    // genera asiento de ajuste de caja (sin duplicar).
    const asientos = await libroActual();
    const abono = asientoPorId(asientos, 'abonoFiado:' + fiado.id + ':' + actualizado.abonos[0].id);
    expect(abono).toBeDefined();
    expect(abono.cuentaDebe).toBe(CUENTAS.CAJA);
    expect(abono.cuentaHaber).toBe(CUENTAS.POR_COBRAR);
    expect(abono.monto).toBe(10);
    expect(asientos.filter((a) => a.refTipo === 'ajusteCaja')).toHaveLength(0);
    expect(asientoPorId(asientos, 'venta:' + venta.id).cuentaDebe).toBe(CUENTAS.POR_COBRAR);
    const bg = balanceGeneral(asientos);
    expect(bg.porCobrar).toBe(20);
    expect(bg.caja).toBe(10);
    expect(bg.cuadra).toBe(true);
  });

  it('la regeneración incremental por refs cubre el abono (sin caer a completa)', async () => {
    const { fiado } = await venderFiado();
    const store = useFiadosStore();
    const actualizado = await store.registrarAbono(fiado.id, 10);
    const movId = actualizado.abonos[0].movId;

    // Borrar los asientos y regenerar solo por refs (vía incremental).
    await db.asientos.clear();
    const total = await regenerarAsientosPorRefs([
      { tabla: 'fiados', id: fiado.id },
      { tabla: 'movCaja', id: movId },
    ]);
    expect(total).toBeGreaterThan(0);
    const asientos = await db.asientos.toArray();
    expect(asientoPorId(asientos, 'abonoFiado:' + fiado.id + ':' + actualizado.abonos[0].id)).toBeDefined();
    expect(asientos.filter((a) => a.refTipo === 'ajusteCaja')).toHaveLength(0);
  });

  it('saldar: estado pagado, caja completa y por cobrar en 0', async () => {
    const { fiado } = await venderFiado();
    const store = useFiadosStore();

    await store.registrarAbono(fiado.id, 12);
    const saldado = await store.saldarFiado(fiado.id);
    expect(saldado.estado).toBe('pagado');
    expect(saldado.abonado).toBe(30);
    expect(saldado.saldoPendiente).toBe(0);
    expect(saldado.abonos).toHaveLength(2);
    expect(useCajaStore().saldoCaja).toBe(30);
    expect(useFiadosStore().totalPorCobrar).toBe(0);
    expect(useFiadosStore().fiadosPagados).toHaveLength(1);

    const asientos = await libroActual();
    const bg = balanceGeneral(asientos);
    expect(bg.porCobrar).toBe(0);
    expect(bg.caja).toBe(30);
    expect(bg.cuadra).toBe(true);
  });

  it('abono mayor que el saldo: se limita al saldo (P11), sin registrar de más en caja', async () => {
    const { fiado } = await venderFiado();
    const store = useFiadosStore();

    // Antes (P11): se rechazaba. Ahora se limita al saldo y salda el fiado.
    const actualizado = await store.registrarAbono(fiado.id, 31);
    expect(actualizado.estado).toBe('pagado');
    expect(actualizado.abonado).toBe(30);
    expect(actualizado.saldoPendiente).toBe(0);
    expect(actualizado.abonos).toHaveLength(1);
    expect(actualizado.abonos[0].monto).toBe(30);

    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(30);
    expect(useCajaStore().saldoCaja).toBe(30);

    // Monto inválido sigue rechazándose.
    await expect(store.registrarAbono(fiado.id, 0)).rejects.toThrow(/mayor que 0/);
    await expect(store.registrarAbono(fiado.id, -5)).rejects.toThrow(/mayor que 0/);
  });

  it('abonar un fiado ya pagado: rechazado', async () => {
    const { fiado } = await venderFiado();
    const store = useFiadosStore();
    await store.saldarFiado(fiado.id);
    await expect(store.registrarAbono(fiado.id, 5)).rejects.toThrow(/ya está pagado/);
  });
});

describe('fiado vencido', () => {
  it('vencido = pendiente, con saldo y vencimiento pasado', async () => {
    const { fiado } = await venderFiado({ fechaVencimiento: AYER() });
    const store = useFiadosStore();
    expect(esFiadoVencido(fiado)).toBe(true);
    expect(store.fiadosVencidos).toHaveLength(1);
    expect(store.totalVencido).toBe(30);

    // Con vencimiento mañana no está vencido; sin vencimiento tampoco.
    const { fiado: f2 } = await venderFiado({ fechaVencimiento: MANANA() });
    expect(esFiadoVencido(f2)).toBe(false);
    expect(store.fiadosVencidos).toHaveLength(1);
  });

  it('pagado aunque venciera: ya no es vencido', async () => {
    const { fiado } = await venderFiado({ fechaVencimiento: AYER() });
    const store = useFiadosStore();
    await store.saldarFiado(fiado.id);
    const pagado = await db.fiados.get(fiado.id);
    expect(esFiadoVencido(pagado)).toBe(false);
    expect(store.fiadosVencidos).toHaveLength(0);
  });
});

describe('anulación de ventas fiadas', () => {
  it('anular la venta sin abonos borra su fiado y restaura el stock', async () => {
    const { venta, fiado } = await venderFiado();
    await useVentasStore().anularVenta(venta.id, 'cliente se arrepintió');
    expect(await db.fiados.get(fiado.id)).toBeUndefined();
    expect((await db.ventas.get(venta.id)).anulada).toBe(true);
    // El libro ya no tiene la venta (ni su Por cobrar).
    const asientos = await libroActual();
    expect(asientoPorId(asientos, 'venta:' + venta.id)).toBeUndefined();
    expect(balanceGeneral(asientos).porCobrar).toBe(0);
  });

  it('anular la venta con abonos se rechaza (el dinero ya está en caja)', async () => {
    const { venta } = await venderFiado();
    await useFiadosStore().registrarAbono((await db.fiados.toArray())[0].id, 10);
    await expect(useVentasStore().anularVenta(venta.id, 'error de precio')).rejects.toThrow(/abonos/);
    expect((await db.ventas.get(venta.id)).anulada).toBe(false);
    expect(await db.fiados.count()).toBe(1);
  });

  it('anulación parcial: el fiado sigue al total nuevo', async () => {
    await semillarProducto('p_1', 15, 10);
    await semillarProducto('p_2', 10, 5);
    const ventas = useVentasStore();
    ventas.carrito = [
      { productoId: 'p_1', nombre: 'Refresco p_1', cant: 1, precio: 15, unidad: 'u' },
      { productoId: 'p_2', nombre: 'Refresco p_2', cant: 1, precio: 10, unidad: 'u' },
    ];
    useUIStore().cobroAbierto = true;
    const { procesarVenta, cobroModal } = useCobro();
    cobroModal.metodoPago = 'fiado';
    const cliente = await useClientesStore().obtenerOCrear('Ana');
    cobroModal.clienteId = cliente.id;
    cobroModal.clienteNombre = cliente.nombre;
    await procesarVenta();
    await ventas.cargarVentas();
    const venta = (await db.ventas.toArray())[0];
    expect(venta.total).toBe(25);

    await ventas.anularProductoEnVenta(venta.id, 0, 'producto dañado');
    const fiado = (await db.fiados.toArray())[0];
    expect(fiado.total).toBe(10);
    expect(fiado.saldoPendiente).toBe(10);
    expect((await db.ventas.get(venta.id)).total).toBe(10);
  });
});

describe('sync: validarFilaRemota de fiados', () => {
  const fila = (datos, overrides = {}) => ({
    tabla: 'fiados',
    id: 'f1',
    datos,
    borrado: false,
    ts: Date.now(),
    dispositivo: 'dev1',
    ...overrides,
  });
  const bueno = {
    id: 'f1',
    ventaId: 'v1',
    cliente: 'Juan',
    total: 100,
    abonado: 40,
    saldoPendiente: 60,
    fechaVenta: AHORA(),
    fechaVencimiento: MANANA(),
    estado: 'pendiente',
    abonos: [{ id: 'ab1', fecha: AHORA(), monto: 40, movId: 'mc1' }],
  };

  it('acepta el fiado válido', () => {
    expect(validarFilaRemota(fila(bueno))).toBe(null);
  });

  it('rechaza abonado mayor que el total y saldo incoherente', () => {
    // saldo 0 (≥ 0, pasa el check por campo) con abonado 120 > total 100.
    expect(validarFilaRemota(fila({ ...bueno, abonado: 120, saldoPendiente: 0 }))).toMatch(/abonado mayor/);
    expect(validarFilaRemota(fila({ ...bueno, saldoPendiente: 50 }))).toMatch(/saldo pendiente/);
  });

  it('rechaza cliente vacío y suma de abonos distinta de abonado', () => {
    expect(validarFilaRemota(fila({ ...bueno, cliente: '  ' }))).toMatch(/cliente/);
    expect(validarFilaRemota(fila({ ...bueno, abonos: [{ id: 'ab1', fecha: AHORA(), monto: 10 }] }))).toMatch(
      /suma de abonos/
    );
  });

  it('rechaza abono con monto negativo y fechas inválidas', () => {
    expect(validarFilaRemota(fila({ ...bueno, abonos: [{ id: 'ab1', fecha: AHORA(), monto: -1 }] }))).toMatch(/abono/);
    expect(validarFilaRemota(fila({ ...bueno, fechaVenta: 'basura' }))).toMatch(/fecha/);
    expect(validarFilaRemota(fila({ ...bueno, fechaVencimiento: '9999-01-01' }))).toMatch(/fecha/);
  });
});

describe('respaldo/export incluye fiados', () => {
  it('datosDeStores lleva los fiados y validarEsquema los comprueba', async () => {
    const { fiado } = await venderFiado();
    const datos = await datosDeStores();
    expect(datos.version).toBe(17);
    expect(datos.fiados).toHaveLength(1);
    expect(datos.fiados[0].id).toBe(fiado.id);

    const v = validarEsquema(datos);
    expect(v.ok).toBe(true);

    const malo = { ...datos, fiados: [{ ...fiado, saldoPendiente: 99 }] };
    expect(validarEsquema(malo).ok).toBe(false);
    expect(validarEsquema(malo).errores.join(' ')).toMatch(/saldo incoherente/);

    const sinCliente = { ...datos, fiados: [{ ...fiado, cliente: '' }] };
    expect(validarEsquema(sinCliente).errores.join(' ')).toMatch(/sin cliente/);

    const sobreAbonado = { ...datos, fiados: [{ ...fiado, abonado: 40, saldoPendiente: -10 }] };
    expect(validarEsquema(sobreAbonado).errores.join(' ')).toMatch(/abonado mayor/);
  });
});

describe('FiadosView', () => {
  async function montar() {
    const wrapper = mount(FiadosView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return wrapper;
  }

  it('muestra el total por cobrar, el pendiente y el vencido', async () => {
    await venderFiado({ fechaVencimiento: AYER() });
    const w = await montar();
    expect(w.text()).toContain('Juan Pérez');
    expect(w.text()).toContain('Vencidos');
    expect(w.text()).toContain('Pendientes');
  });

  it('abonar desde la vista reduce el saldo y sube la caja', async () => {
    const { fiado } = await venderFiado();
    const w = await montar();
    // Abre el modal de abono del primer pendiente.
    const botones = w.findAll('button.link-btn').filter((b) => b.text() === 'Abonar');
    expect(botones.length).toBeGreaterThan(0);
    await botones[0].trigger('click');
    await w.find('#abono-monto').setValue('10');
    await w.findAll('button.btn.ok')[0].trigger('click');
    // La transacción Dexie del abono es asíncrona (eventos IndexedDB):
    // flushPromises no basta para asentarla; esperar a que la BD la vea.
    await vi.waitFor(async () => {
      expect((await db.fiados.get(fiado.id)).abonado).toBe(10);
    });
    // La recarga de movCaja del store corre después del commit: esperar a
    // que la caja vea el ingreso antes de leer el saldo.
    await vi.waitFor(() => {
      expect(useCajaStore().movCaja.length).toBe(1);
    });
    const enDb = await db.fiados.get(fiado.id);
    expect(enDb.saldoPendiente).toBe(20);
    expect(useCajaStore().saldoCaja).toBe(10);
  });
});
