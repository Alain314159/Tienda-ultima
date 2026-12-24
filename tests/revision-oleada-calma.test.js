/**
 * Regresión de la revisión de la oleada calma (sobre ddf047b):
 * - P1: el gasto devengado de una deuda no se edita/elimina/reclasifica
 *   desde Caja (se redirige a Proveedores); montos de Proveedores y
 *   límite de fiado parsean miles con nDinero («10,000» = 10000).
 * - P2: recurrente cubierto en dos teléfonos se detecta y avisa al
 *   fusionar; teléfono viejo (guía: actualizar antes y verificar
 *   proveedores; copia vieja sin pasivos no los borra); eliminarDeuda
 *   no reescribe un período cerrado; CSV exporta nota/unidad/porPeso;
 *   devolución del resto fraccionario; cierre del día con por pagar
 *   a proveedores y rótulos de Caja correctos.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db, TiendaProDB } from '../src/db';
import { usePasivosStore } from '../src/stores/usePasivosStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { reclasificarGastoACompra, reclasificarGastoARetiro } from '../src/services/reclasificarGasto';
import { fusionarPasivo } from '../src/sync/fusionSemantica';
import { aplicarRemotas, obtenerCambiosDesde } from '../src/sync/motor';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { PASOS_CAMBIO_TELEFONO } from '../src/services/cambioTelefono';
import { tablasAusentes, copiaSinPasivos } from '../src/stores/importacion';
import { generarCSVProductos, parsearCSVProductos, importarProductosCSV } from '../src/services/csv';
import { generarTextoCierreDia } from '../src/services/cierreDia';
import { saldoDePasivo } from '../src/types/pasivos';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';
import ProveedoresView from '../src/views/ProveedoresView.vue';
import ClientesView from '../src/views/ClientesView.vue';

const CAPITAL = 100000;

async function limpiar() {
  for (const t of [
    'pasivos',
    'gastos',
    'movCaja',
    'cambios',
    'asientos',
    'config',
    'ventas',
    'compras',
    'capital',
    'socios',
    'retiros',
    'distribuciones',
    'fiados',
    'clientes',
    'productos',
    'lotes',
    'ajustes',
    'arqueos',
    'cierres',
    'turnos',
    'descartes',
  ]) {
    await db.table(t).clear();
  }
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiar();
  setActivePinia(createPinia());
  useConfigStore().cfg.capitalInicial = CAPITAL;
  await db.config.put({ key: 'cfg', value: { capitalInicial: CAPITAL } });
});

describe('P1 gasto vinculado a un pasivo', () => {
  it('no se elimina ni se reclasifica desde Caja; la deuda y su gasto quedan intactos', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', monto: 300 });
    const gasto = await db.gastos.get(deuda.gastoId);
    expect(gasto).toMatchObject({ pasivoId: deuda.id, origenPasivo: 'deuda', saleDeCaja: false });

    await expect(useGastosStore().eliminarGasto(deuda.gastoId)).rejects.toThrow(/cuenta por pagar/);
    await expect(reclasificarGastoARetiro(deuda.gastoId)).rejects.toThrow(/cuenta por pagar/);
    await db.productos.put({ id: 'p1', nombre: 'Arroz', precio: 10 });
    await expect(reclasificarGastoACompra(deuda.gastoId, { productoId: 'p1', cantidad: 3 })).rejects.toThrow(
      /cuenta por pagar/
    );

    expect(await db.gastos.get(deuda.gastoId)).toMatchObject({ monto: 300 });
    expect(saldoDePasivo(await db.pasivos.get(deuda.id))).toBe(300);
    expect(await db.compras.count()).toBe(0);
    expect(await db.retiros.count()).toBe(0);
  });

  it('en el historial de Caja se ve como cuenta por pagar y solo ofrece «Ver en Proveedores»', async () => {
    const s = usePasivosStore();
    await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', concepto: 'Factura 12', monto: 300 });
    await useGastosStore().cargarGastos();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() => expect(w.text()).toContain('Ver en Proveedores'));
    expect(w.text()).toContain('Cuenta por pagar a Distribuidora Sur · aún no sale de caja');
    expect(w.text()).not.toContain('Pagado fuera de caja');
    const botones = w.findAll('button').map((b) => b.attributes('aria-label') || b.text());
    expect(botones.some((t) => t.startsWith('Editar gasto:'))).toBe(false);
    expect(botones.some((t) => t.startsWith('Eliminar gasto:'))).toBe(false);
    expect(botones.some((t) => t.startsWith('No era gasto:'))).toBe(false);
    // Rótulos del cierre del día: por pagar visible y gastos «registrados».
    expect(w.text()).toContain('Por pagar a proveedores');
    expect(w.text()).toContain('Gastos registrados hoy');
    w.unmount();
  });
});

describe('P1 montos con nDinero (miles tecleados)', () => {
  it('Proveedores: deuda, pago y gasto fijo leen «10,000» como 10000, no como 10', async () => {
    const w = mount(ProveedoresView, { global: { components: { Icon: AppIcon } } });
    await flushPromises();
    await w
      .findAll('button')
      .find((b) => b.text().includes('Registrar deuda'))
      .trigger('click');
    await w.find('#deuda-acreedor').setValue('Distribuidora Sur');
    await w.find('#deuda-monto').setValue('10,000');
    await w.find('form').trigger('submit');
    await vi.waitFor(async () => expect(await db.pasivos.count()).toBe(1));
    const [deuda] = await db.pasivos.toArray();
    expect(deuda.monto).toBe(10000);

    await flushPromises();
    await w
      .findAll('button')
      .find((b) => b.text() === 'Pagar')
      .trigger('click');
    const pago = w.find('#pago-' + deuda.id);
    await pago.setValue('1,000');
    await pago.element.closest('form').dispatchEvent(new Event('submit'));
    await vi.waitFor(async () => expect(saldoDePasivo(await db.pasivos.get(deuda.id))).toBe(9000));

    await flushPromises();
    await w
      .findAll('button')
      .find((b) => b.text().includes('Añadir gasto fijo'))
      .trigger('click');
    await w.find('#fijo-nombre').setValue('Alquiler');
    await w.find('#fijo-monto').setValue('12.300');
    await vi.waitFor(() =>
      expect(
        w
          .findAll('button')
          .find((b) => b.text().includes('Guardar gasto fijo'))
          .attributes('disabled')
      ).toBeUndefined()
    );
    await w
      .findAll('form')
      .find((f) => f.find('#fijo-nombre').exists())
      .trigger('submit');
    await vi.waitFor(async () => expect(await db.pasivos.count()).toBe(2));
    const fijo = (await db.pasivos.toArray()).find((p) => p.tipo === 'recurrente');
    expect(fijo.monto).toBe(12300);
    w.unmount();
  });

  it('límite de fiado: «10,000» guarda 10000', async () => {
    await db.clientes.put({ id: 'c1', nombre: 'María', telefono: '51234567', creadoEn: Date.now() });
    await useClientesStore().cargarClientes();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/clientes', name: 'clientes', component: ClientesView },
        { path: '/clientes/:id', name: 'clientes-detalle', component: ClientesView },
        { path: '/fiados', name: 'fiados', component: { template: '<div>fiados</div>' } },
      ],
    });
    await router.push('/clientes/c1');
    await router.isReady();
    const w = mount(ClientesView, {
      global: { components: { Icon: AppIcon }, plugins: [router], stubs: { teleport: true } },
    });
    await vi.waitFor(() => expect(w.find('#cliente-limite').exists()).toBe(true));
    await w.find('#cliente-limite').setValue('10,000');
    await w
      .findAll('button')
      .find((b) => b.text().includes('Guardar datos'))
      .trigger('click');
    await vi.waitFor(async () => expect((await db.clientes.get('c1')).limiteCredito).toBe(10000));
    w.unmount();
  });
});

describe('P2 recurrente en dos teléfonos', () => {
  const base = {
    id: 'pas1',
    tipo: 'recurrente',
    fecha: '2026-12-01T12:00:00.000Z',
    acreedor: 'Alquiler',
    monto: 200,
    periodicidad: 'mensual',
    vencimiento: '2027-02-01',
    ultimoCiclo: '2027-01-01',
    ultimoCicloAccion: 'pagado',
  };
  const pagado = (gastoId) => ({
    ciclo: '2027-01-01',
    accion: 'pagado',
    gastoId,
    monto: 200,
    fecha: '2027-01-01T10:00:00.000Z',
  });

  it('fusionarPasivo detecta el mismo ciclo pagado en ambos y lo marca en la fila', () => {
    const local = { ...base, ultimoGastoId: 'gA', ciclosCubiertos: [pagado('gA')] };
    const remoto = { ...base, ultimoGastoId: 'gB', ciclosCubiertos: [pagado('gB')] };
    const f = fusionarPasivo(local, remoto, true);
    expect(f.avisoCicloDuplicado).toBe('2027-01-01|gA,gB');
    expect(f.fila.avisoCicloDuplicado).toBe('2027-01-01|gA,gB');
    expect(f.fila.ciclosCubiertos).toHaveLength(2);
    // Marcado revisado: la fusión ya no reavisa.
    const revisada = fusionarPasivo(
      { ...f.fila, cicloDuplicadoRevisado: f.avisoCicloDuplicado, avisoCicloDuplicado: null },
      remoto,
      false
    );
    expect(revisada.avisoCicloDuplicado).toBeNull();
    expect(revisada.fila.avisoCicloDuplicado).toBeNull();
  });

  it('pagado en uno y saltado en el otro también se detecta; legado sin historial igual', () => {
    const local = { ...base, ultimoGastoId: 'gA', ciclosCubiertos: [pagado('gA')] };
    const remoto = {
      ...base,
      ultimoGastoId: null,
      ultimoCicloAccion: 'saltado',
      ciclosCubiertos: [{ ciclo: '2027-01-01', accion: 'saltado', gastoId: null }],
    };
    expect(fusionarPasivo(local, remoto, true).avisoCicloDuplicado).toBe('2027-01-01|pagado+saltado');
    // Sin ciclosCubiertos (versión anterior): ultimoCiclo + ultimoGastoId bastan.
    const legadoA = { ...base, ultimoGastoId: 'gA' };
    const legadoB = { ...base, ultimoGastoId: 'gB' };
    expect(fusionarPasivo(legadoA, legadoB, true).avisoCicloDuplicado).toBe('2027-01-01|gA,gB');
  });

  it('al sincronizar, el aviso llega en res.avisos y la marca queda en la fila', async () => {
    const A = new TiendaProDB('RevisionCalmaA');
    const B = new TiendaProDB('RevisionCalmaB');
    try {
      const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
      const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };
      const fila = (gastoId) => ({ ...base, ultimoGastoId: gastoId, ciclosCubiertos: [pagado(gastoId)] });
      await ctxA.seg.sinRegistrar(() => A.pasivos.put(fila('gA')));
      await B.pasivos.put(fila('gB'));
      const res = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
      expect(res.avisos.join(' ')).toMatch(/se cubrió en los dos teléfonos/);
      expect((await A.pasivos.get('pas1')).avisoCicloDuplicado).toBe('2027-01-01|gA,gB');
    } finally {
      await A.delete();
      await B.delete();
    }
  });
});

describe('P2 teléfono viejo: guía e importar copia vieja', () => {
  it('la guía pide actualizar los dos teléfonos antes y verificar proveedores', () => {
    expect(PASOS_CAMBIO_TELEFONO[0].id).toBe('actualizar');
    expect(PASOS_CAMBIO_TELEFONO[0].detalle).toMatch(/Proveedores y gastos fijos/);
    const verificar = PASOS_CAMBIO_TELEFONO.find((p) => p.id === 'verificar');
    expect(verificar.detalle).toMatch(/por pagar a proveedores/);
  });

  it('importar una copia sin pasivos los conserva; un [] explícito sí los reemplaza', async () => {
    await db.pasivos.put({
      id: 'pas_local',
      tipo: 'proveedor',
      fecha: '2026-12-24T12:00:00.000Z',
      acreedor: 'Distribuidora Sur',
      monto: 300,
      pagos: [],
      pagadoTotal: 0,
      saldoPendiente: 300,
    });
    const vieja = { productos: [{ id: 'p1', nombre: 'Arroz', precio: 10 }], ventas: [] };
    expect(copiaSinPasivos(vieja)).toBe(true);
    expect(tablasAusentes(vieja)).not.toContain('pasivos');
    await useBackupStore().importarData(structuredClone(vieja));
    expect((await db.pasivos.get('pas_local'))?.acreedor).toBe('Distribuidora Sur');

    await useBackupStore().importarData({ productos: [], ventas: [], pasivos: [] });
    expect(await db.pasivos.count()).toBe(0);
  });
});

describe('P2 eliminarDeuda y período cerrado', () => {
  it('con el gasto en un período cerrado se rechaza y no se borra nada', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', monto: 300 });
    // Cierre posterior al alta: el gasto devengado queda en historia cerrada.
    const inicio = new Date(Date.now() + 86400000).toISOString();
    useConfigStore().cfg.periodoInicio = inicio;
    await db.config.put({ key: 'cfg', value: { capitalInicial: CAPITAL, periodoInicio: inicio } });
    await expect(s.eliminarDeuda(deuda.id)).rejects.toThrow(/período ya cerrado/);
    expect(await db.pasivos.count()).toBe(1);
    expect(await db.gastos.count()).toBe(1);
  });
});

describe('P2 CSV nota/unidad/porPeso', () => {
  it('exportar y reimportar conserva nota, unidad y porPeso', async () => {
    const csv = generarCSVProductos(
      [
        {
          id: 'p1',
          nombre: 'Arroz',
          precio: 10,
          codigo: '7501',
          nota: 'Proveedor de la esquina',
          unidad: 'lb',
          porPeso: true,
        },
        { id: 'p2', nombre: 'Aceite', precio: 100, nota: '', unidad: '', porPeso: false },
      ],
      []
    );
    expect(csv.trim().split('\r\n')[0]).toBe('nombre,precio,costo,stock,codigo,nota,unidad,porPeso');
    const r = await importarProductosCSV(csv);
    expect(r).toEqual({ creados: 2, errores: [] });
    const arroz = (await db.productos.toArray()).find((p) => p.nombre === 'Arroz');
    expect(arroz).toMatchObject({ nota: 'Proveedor de la esquina', unidad: 'lb', porPeso: true, codigo: '7501' });
    const aceite = (await db.productos.toArray()).find((p) => p.nombre === 'Aceite');
    expect(aceite.porPeso).toBe(false);
  });

  it('porPeso inválido se reporta por fila y un archivo viejo sin columnas entra igual', () => {
    const mal = parsearCSVProductos('nombre,precio,unidad,porPeso\nArroz,10,lb,quizás\n');
    expect(mal.filas).toEqual([]);
    expect(mal.errores[0].mensaje).toMatch(/porPeso inválido/);
    const viejo = parsearCSVProductos('nombre,precio\nAceite,100\n');
    expect(viejo.filas[0]).toMatchObject({ nota: '', unidad: '', porPeso: false });
  });
});

describe('P2 devolución del resto fraccionario', () => {
  it('quedan 0.5 de una venta de 2 ya devuelta 1.5 y el producto ya no es por peso: el resto se devuelve', async () => {
    await db.productos.put({ id: 'p_arroz', nombre: 'Arroz', precio: 10, unidad: 'lb', porPeso: false });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p_arroz',
      cantidadInicial: 2,
      cantidadVendida: 0.5,
      costo: 6,
      fecha: new Date().toISOString(),
    });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [
        {
          productoId: 'p_arroz',
          nombre: 'Arroz',
          cantidad: 0.5,
          cantidadDevuelta: 1.5,
          unidad: 'lb',
          precio: 10,
          costo: 3,
          ganancia: 2,
          lotesUsados: [{ loteId: 'l1', cantidad: 0.5, costo: 6 }],
        },
      ],
      total: 20,
      ganancia: 8,
      anulada: false,
      metodoPago: 'efectivo',
      devoluciones: [
        {
          id: 'dev-previa',
          fecha: new Date().toISOString(),
          motivo: 'devolución',
          tipo: 'devolucion',
          lineas: [
            { itemIndex: 0, productoId: 'p_arroz', nombre: 'Arroz', cantidad: 1.5, precio: 10, costo: 9, ganancia: 6 },
          ],
          totalDevuelto: 15,
          costoDevuelto: 9,
          gananciaRevertida: 6,
          metodoPago: 'efectivo',
          reembolsoCaja: 15,
          reduccionFiado: 0,
          diferenciaExtinguida: 0,
          movId: 'mc-dev-previa',
        },
      ],
    });
    const ventas = useVentasStore();
    await ventas.cargarVentas();
    const r = await ventas.devolverVenta('v1', [{ itemIndex: 0, cantidad: 0.5 }], 'devolución del resto');
    expect(r.devolucion.totalDevuelto).toBe(5);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0);
    expect((await db.ventas.get('v1')).items[0].cantidad).toBe(0);
  });
});

describe('P2 cierre del día', () => {
  it('el texto incluye por pagar a proveedores y el rótulo de gastos registrados', () => {
    const texto = generarTextoCierreDia({
      nombreTienda: 'La Esquina',
      fecha: '2026-12-24T21:30:00',
      ventasMonto: 100,
      ventasNum: 2,
      gastosMonto: 300,
      abonosMonto: 0,
      porCobrar: 50,
      porPagarProveedores: 900,
      efectivoCaja: 1000,
      arqueo: null,
      copiaFuera: '',
    });
    expect(texto).toContain('Gastos registrados hoy: $300.00');
    expect(texto).toContain('Por cobrar a clientes: $50.00');
    expect(texto).toContain('Por pagar a proveedores: $900.00');
  });
});

afterAll(async () => {
  await limpiar();
});
