/**
 * Regresión zona B (dinero/cobro, frentes mínimos 2026-12-23):
 * 1) «Falta dinero, confirmar completo» sumaba el total a caja aunque
 *    entró menos y la diferencia no quedaba registrada: la caja debe
 *    sumar lo que entró de verdad y la diferencia debe quedar visible
 *    (historial) y registrada (libro), nunca inventar efectivo.
 * 2) Cancelar mientras el cobro procesa dejaba la venta siguiente
 *    expuesta: al terminar, el cobro vaciaba el carrito nuevo y
 *    cerraba el modal nuevo. Cancelar debe bloquearse procesando y la
 *    finalización debe aislarse de la venta siguiente.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useCobro } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { ventasEfectivo, saldoCajaDe } from '../src/services/saldoCaja';
import { generarAsientos, CUENTAS } from '../src/services/libroDiarioGeneracion';

const ventaFalta = {
  id: 'v-falta',
  fecha: '2026-12-23T10:00:00.000Z',
  items: [{ productoId: 'p_1', nombre: 'Refresco', cantidad: 2, precio: 15, costo: 20, ganancia: 10 }],
  total: 30,
  ganancia: 10,
  metodoPago: 'efectivo',
  recibido: 20,
};

async function limpiarDb() {
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.config.clear(),
    db.fiados.clear(),
    db.movCaja.clear(),
    db.clientes.clear(),
  ]);
}

async function semillar() {
  await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15, archivado: false });
  await db.productos.put({ id: 'p_2', nombre: 'Pan', precio: 10, archivado: false });
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 10,
    fecha: new Date().toISOString(),
  });
  await db.lotes.put({
    id: 'l_2',
    productoId: 'p_2',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 5,
    fecha: new Date().toISOString(),
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  useVentasStore().carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];
}

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) await new Promise((r) => setTimeout(r, 25));
  return cond();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiarDb();
  setActivePinia(createPinia());
});

describe('falta confirmada: caja suma lo que entró, diferencia registrada', () => {
  it('ventasEfectivo y saldoCajaDe suman el recibido si falta, el total si sobra o es exacto', () => {
    const ventas = [
      ventaFalta,
      { ...ventaFalta, id: 'v-vuelto', recibido: 50, vuelto: 20 },
      { ...ventaFalta, id: 'v-exacta', recibido: undefined },
      { ...ventaFalta, id: 'v-fiada', metodoPago: 'fiado', recibido: 20 },
      { ...ventaFalta, id: 'v-anulada', anulada: true },
    ];
    // 20 (falta) + 30 (vuelto: neto) + 30 (exacta); fiado y anulada no entran.
    expect(ventasEfectivo(ventas)).toBe(80);
    expect(
      saldoCajaDe({ capitalInicial: 0, capital: [], socios: [], ventas, compras: [], retiros: [], movCaja: [] })
    ).toBe(80);
  });

  it('el libro debita Caja solo por lo recibido y registra la diferencia', () => {
    const asientos = generarAsientos({
      capitalInicial: 0,
      ventas: [ventaFalta],
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
      fiados: [],
    });
    const aCaja = asientos.filter((a) => a.cuentaDebe === CUENTAS.CAJA);
    expect(aCaja.reduce((s, a) => s + a.monto, 0)).toBe(20);
    const diferencia = asientos.find((a) => a.id === 'diferenciaCobro:v-falta');
    expect(diferencia).toBeTruthy();
    expect(diferencia.monto).toBe(10);
    expect(diferencia.cuentaHaber).toBe(CUENTAS.INGRESOS);
    expect(diferencia.concepto).toContain('Diferencia de cobro');
    // Ingresos sigue siendo el total vendido: 20 + 10.
    const ingresos = asientos.filter((a) => a.cuentaHaber === CUENTAS.INGRESOS);
    expect(ingresos.reduce((s, a) => s + a.monto, 0)).toBe(30);
  });

  it('confirmar con falta: diálogo serio, venta guarda recibido y caja suma 20, no 30', async () => {
    await semillar();
    const { iniciarCobro, confirmarPago, cobroModal } = useCobro();
    iniciarCobro();
    cobroModal.recibido = '20';
    confirmarPago();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Falta dinero');
    expect(ui.confirm.msg).toContain('solo se registrarán');
    expect(ui.confirm.msg).toContain('diferencia');
    expect(ui.confirm.msg).not.toContain('completo de todos modos');

    ui.confirm.onOk?.();
    await esperar(() => useVentasStore().ventas.length === 1 && ui.cobroAbierto === false);
    const venta = (await db.ventas.toArray())[0];
    expect(venta.total).toBe(30);
    expect(venta.recibido).toBe(20);
    expect(ventasEfectivo([venta])).toBe(20);
  });

  it('la diferencia descuenta la ganancia neta y lo capitalizable (integración cobro×capital)', async () => {
    await semillar();
    const { iniciarCobro, confirmarPago, cobroModal } = useCobro();
    iniciarCobro();
    cobroModal.recibido = '20';
    confirmarPago();
    const ui = useUIStore();
    ui.confirm.onOk?.();
    await esperar(() => useVentasStore().ventas.length === 1 && ui.cobroAbierto === false);
    // Ganancia bruta 10 (30 − costo 20) menos diferencia 10: resultado 0,
    // como el libro (Ajustes de caja contra Ingresos). Antes la ganancia
    // disponible prometía esos 10 como retirables/capitalizables aunque
    // nunca entraron a caja.
    expect(useVentasStore().diferenciasCobroPeriodo).toBe(10);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(0);
    expect(useCapitalStore().gananciaSinRetirar).toBe(0);
    expect(useCapitalStore().gananciaCapitalizable).toBe(0);
  });
});

describe('cancelar mientras procesa no vacía la venta siguiente', () => {
  it('cerrarCobro (botón/Escape/atrás) no cierra el modal mientras procesa', async () => {
    await semillar();
    const cobro = useCobro();
    cobro.iniciarCobro();
    const ui = useUIStore();
    expect(ui.cobroAbierto).toBe(true);

    const promesa = cobro.procesarVenta();
    expect(cobro.procesandoVenta.value).toBe(true);
    cobro.cerrarCobro();
    ui.cerrarCobro();
    expect(ui.cobroAbierto).toBe(true);
    expect(ui.confirm.activo).toBe(false);

    await promesa;
    await esperar(() => ui.cobroAbierto === false);
    expect(await db.ventas.count()).toBe(1);
  });

  it('si el carrito cambia durante el proceso, la finalización no lo vacía ni cierra el cobro nuevo', async () => {
    await semillar();
    const cobro = useCobro();
    cobro.iniciarCobro();
    const ui = useUIStore();
    const ventas = useVentasStore();

    const promesa = cobro.procesarVenta();
    expect(cobro.procesandoVenta.value).toBe(true);
    // Venta siguiente armada mientras el cobro anterior procesa
    // (cancelación forzada por otra vía, otra pestaña, etc.).
    ventas.carrito = [{ productoId: 'p_2', nombre: 'Pan', cant: 1, precio: 10, unidad: 'u' }];
    localStorage.setItem('carritoPro', JSON.stringify(ventas.carrito));
    ui.cobroAbierto = false;
    cobro.iniciarCobro();
    expect(ui.cobroAbierto).toBe(true);
    expect(cobro.cobroModal.total).toBe(10);

    await promesa;
    expect(await db.ventas.count()).toBe(1);
    // La venta siguiente sigue intacta y su cobro sigue abierto.
    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.carrito[0].productoId).toBe('p_2');
    expect(ui.cobroAbierto).toBe(true);
    expect(localStorage.getItem('carritoPro')).toContain('p_2');
  });
});
