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
 * Segunda revisión (sobre 47ce38c): importar una copia vieja conserva
 * pasivos Y sus gastos vinculados con espejos; el gasto huérfano de
 * un pasivo inexistente tiene salida en Caja; el aviso de duplicados
 * recurrentes nombra todos los ciclos no revisados.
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
import { recargarTrasSync } from '../src/stores/recarga';
import { pasivoDeGasto, esGastoHuerfanoPasivo } from '../src/services/gastoPasivo';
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

  it('en el historial de Caja se ve como cuenta por pagar y solo ofrece «Proveedores»', async () => {
    const s = usePasivosStore();
    await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', concepto: 'Factura 12', monto: 300 });
    await useGastosStore().cargarGastos();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() => expect(w.text()).toContain('se gestiona en Proveedores'));
    expect(w.text()).toContain('Cuenta por pagar a Distribuidora Sur · aún no sale de caja');
    expect(w.text()).not.toContain('Pagado fuera de caja');
    const botones = w.findAll('button').map((b) => b.attributes('aria-label') || b.text());
    expect(botones.some((t) => t.startsWith('Editar gasto:'))).toBe(false);
    expect(botones.some((t) => t.startsWith('Eliminar gasto:'))).toBe(false);
    expect(botones.some((t) => t.startsWith('No era gasto:'))).toBe(false);
    await w
      .findAll('button')
      .find((b) => b.attributes('title') === 'Proveedores')
      .trigger('click');
    // Rótulos del cierre del día: por pagar visible y gastos «registrados».
    expect(w.text()).toContain('Por pagar');
    expect(w.text()).toContain('Gastos hoy');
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
    // Esperar a que el guardado anterior suelte `guardando`: enviar el
    // form con el botón deshabilitado se ignoraba en CI (carrera).
    await vi.waitFor(() =>
      expect(
        w
          .findAll('button')
          .find((b) => b.text() === 'Confirmar pago')
          .attributes('disabled')
      ).toBeUndefined()
    );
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

describe('segunda revisión: importar copia vieja conserva el vínculo completo', () => {
  it('conserva pasivos, sus gastos vinculados y los espejos de caja de pagos y ciclos', async () => {
    const s = usePasivosStore();
    const deuda = await s.crearDeudaProveedor({ acreedor: 'Distribuidora Sur', monto: 300 });
    const deudaPagada = await s.pagarDeuda(deuda.id, 100);
    const movPagoDeuda = deudaPagada.pagos[0].movId;
    const fijo = await s.crearRecurrente({
      acreedor: 'Alquiler',
      monto: 200,
      periodicidad: 'mensual',
      vencimiento: '2026-12-01',
    });
    const fijoPagado = await s.pagarRecurrente(fijo.id, 200);
    const gastoFijo = await db.gastos.get(fijoPagado.ultimoGastoId);
    // Gasto de un ciclo ya recortado del historial: el vínculo vive
    // solo en gasto.pasivoId y también debe sobrevivir a la copia vieja.
    await db.gastos.put({
      id: 'g_fijo_viejo',
      fecha: '2026-11-01T12:00:00.000Z',
      categoria: 'Otros',
      concepto: 'Alquiler',
      monto: 200,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g_fijo_viejo',
      pasivoId: fijo.id,
      origenPasivo: 'recurrente',
      cicloPasivo: '2026-11-01',
    });
    await db.movCaja.put({
      id: 'mc-g_fijo_viejo',
      fecha: '2026-11-01T12:00:00.000Z',
      tipo: 'egreso',
      monto: 200,
      concepto: 'Gasto: Otros - Alquiler',
      metodoPago: 'efectivo',
    });
    // Aporte de bolsillo vinculado solo desde capital.gastoId (el
    // gasto no trae aporteId): también forma parte del vínculo.
    await db.capital.put({
      id: 'cap_g_fijo_viejo',
      fecha: '2026-11-01T12:00:00.000Z',
      monto: 200,
      nota: 'Alquiler de bolsillo',
      socioId: null,
      gastoId: 'g_fijo_viejo',
    });

    const ahora = new Date().toISOString();
    await useBackupStore().importarData({
      productos: [{ id: 'p_viejo', nombre: 'Arroz', precio: 10 }],
      ventas: [],
      gastos: [
        {
          id: 'g_viejo',
          fecha: ahora,
          categoria: 'Transporte',
          concepto: 'Viaje anterior a la copia',
          monto: 50,
          metodoPago: 'efectivo',
          saleDeCaja: true,
          movId: 'mc-g_viejo',
        },
      ],
      movCaja: [
        {
          id: 'mc-g_viejo',
          fecha: ahora,
          tipo: 'egreso',
          monto: 50,
          concepto: 'Gasto: Transporte - Viaje anterior a la copia',
          metodoPago: 'efectivo',
        },
      ],
    });

    expect((await db.pasivos.toArray()).map((p) => p.id).sort()).toEqual([deuda.id, fijo.id].sort());
    // La recarga tras importar refresca la memoria del store ya creado.
    expect(s.pasivos.map((p) => p.id).sort()).toEqual([deuda.id, fijo.id].sort());
    expect(saldoDePasivo(await db.pasivos.get(deuda.id))).toBe(200);
    expect(await db.gastos.get(deuda.gastoId)).toMatchObject({ pasivoId: deuda.id, monto: 300 });
    expect(await db.gastos.get(gastoFijo.id)).toMatchObject({ pasivoId: fijo.id, monto: 200 });
    expect(await db.gastos.get('g_fijo_viejo')).toMatchObject({ pasivoId: fijo.id });
    expect(await db.gastos.get('g_viejo')).toMatchObject({ monto: 50 });
    expect(await db.movCaja.get(movPagoDeuda)).toMatchObject({ tipo: 'egreso', monto: 100 });
    expect(await db.movCaja.get(gastoFijo.movId)).toMatchObject({ tipo: 'egreso', monto: 200 });
    expect(await db.movCaja.get('mc-g_fijo_viejo')).toMatchObject({ tipo: 'egreso', monto: 200 });
    expect(await db.movCaja.get('mc-g_viejo')).toMatchObject({ tipo: 'egreso', monto: 50 });
    expect(await db.capital.get('cap_g_fijo_viejo')).toMatchObject({ gastoId: 'g_fijo_viejo', monto: 200 });
  });
});

describe('segunda revisión: gasto huérfano de un pasivo inexistente', () => {
  const huerfano = (id, concepto) => ({
    id,
    fecha: new Date().toISOString(),
    categoria: 'Otros',
    concepto,
    monto: 300,
    nota: 'Cuenta por pagar a Distribuidora Sur',
    metodoPago: 'otro',
    saleDeCaja: false,
    movId: null,
    pasivoId: 'pas_que_ya_no_existe',
    origenPasivo: 'deuda',
  });

  it('en Caja no manda a Proveedores: ofrece editar, eliminar y «No era gasto»', async () => {
    await db.gastos.put(huerfano('g_huerfano', 'Factura sin deuda'));
    await useGastosStore().cargarGastos();
    await usePasivosStore().cargarPasivos();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() => expect(w.text()).toContain('la cuenta por pagar ya no existe'));
    expect(w.findAll('button').some((b) => b.attributes('title') === 'Proveedores')).toBe(false);
    const botones = w.findAll('button').map((b) => b.attributes('aria-label') || b.text());
    expect(botones.some((t) => t.startsWith('Editar gasto:'))).toBe(true);
    expect(botones.some((t) => t.startsWith('Eliminar gasto:'))).toBe(true);
    expect(botones.some((t) => t.startsWith('No era gasto:'))).toBe(true);
    await w
      .findAll('button')
      .find((b) => b.attributes('title') === 'Repetir')
      .trigger('click');
    await flushPromises();
    w.unmount();
  });

  it('se puede eliminar y reclasificar; al editarlo queda como gasto normal', async () => {
    // Vínculo viejo sin marca en el gasto: vive solo en pasivo.gastoId
    // y la guarda lo sigue reconociendo como deuda viva.
    await db.pasivos.put({
      id: 'pas_viejo',
      tipo: 'proveedor',
      fecha: new Date().toISOString(),
      acreedor: 'Distribuidora Sur',
      monto: 300,
      gastoId: 'g_vinculo_viejo',
      pagos: [],
      pagadoTotal: 0,
      saldoPendiente: 300,
      pagado: false,
    });
    await db.gastos.put({
      id: 'g_vinculo_viejo',
      fecha: new Date().toISOString(),
      categoria: 'Otros',
      concepto: 'Factura vieja',
      monto: 300,
      metodoPago: 'otro',
      saleDeCaja: false,
      movId: null,
    });
    expect((await pasivoDeGasto('g_vinculo_viejo'))?.id).toBe('pas_viejo');
    expect(await esGastoHuerfanoPasivo(await db.gastos.get('g_vinculo_viejo'))).toBe(false);
    expect(await esGastoHuerfanoPasivo(huerfano('g_suelto', 'Suelto'))).toBe(true);

    await db.gastos.bulkPut([
      huerfano('g_huerfano_borrar', 'Factura para borrar'),
      huerfano('g_huerfano_reclasificar', 'Factura para reclasificar'),
      huerfano('g_huerfano_editar', 'Factura para editar'),
    ]);
    await useGastosStore().cargarGastos();
    await usePasivosStore().cargarPasivos();

    await useGastosStore().eliminarGasto('g_huerfano_borrar');
    expect(await db.gastos.get('g_huerfano_borrar')).toBeUndefined();
    await reclasificarGastoARetiro('g_huerfano_reclasificar');
    expect(await db.gastos.get('g_huerfano_reclasificar')).toBeUndefined();

    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() =>
      expect(w.find('[aria-label="Editar gasto: Otros · Factura para editar"]').exists()).toBe(true)
    );
    await w.find('[aria-label="Editar gasto: Otros · Factura para editar"]').trigger('click');
    await vi.waitFor(() => expect(w.find('#gasto-monto').element.value).toBe('300'));
    await w.find('#gasto-monto').setValue('350');
    await w
      .findAll('button')
      .find((b) => b.text().trim() === 'Actualizar')
      .trigger('click');
    await vi.waitFor(async () => expect((await db.gastos.get('g_huerfano_editar'))?.monto).toBe(350));
    const editado = await db.gastos.get('g_huerfano_editar');
    expect(editado.pasivoId ?? null).toBeNull();
    expect(editado.origenPasivo).toBeUndefined();
    w.unmount();
  });
});

describe('segunda revisión: aviso de duplicados de todos los ciclos no revisados', () => {
  const base = {
    id: 'pas1',
    tipo: 'recurrente',
    fecha: '2026-12-01T12:00:00.000Z',
    acreedor: 'Alquiler',
    monto: 200,
    periodicidad: 'mensual',
    vencimiento: '2027-03-01',
    ultimoCiclo: '2027-02-01',
    ultimoCicloAccion: 'pagado',
  };
  const ciclo = (fecha, accion, gastoId) => ({
    ciclo: fecha,
    accion,
    gastoId,
    ...(accion === 'pagado' ? { monto: 200, fecha: fecha + 'T10:00:00.000Z' } : {}),
  });

  it('fusionar conserva cada ciclo duplicado y solo calla los ya revisados', () => {
    const local = {
      ...base,
      ultimoGastoId: 'gA2',
      ciclosCubiertos: [ciclo('2027-01-01', 'pagado', 'gA1'), ciclo('2027-02-01', 'pagado', 'gA2')],
    };
    const remoto = {
      ...base,
      ultimoGastoId: null,
      ultimoCicloAccion: 'saltado',
      ciclosCubiertos: [ciclo('2027-01-01', 'pagado', 'gB1'), ciclo('2027-02-01', 'saltado', null)],
    };
    const f = fusionarPasivo(local, remoto, true);
    expect(f.avisoCicloDuplicado).toBe('2027-01-01|gA1,gB1;2027-02-01|pagado+saltado');
    expect(f.fila.avisoCicloDuplicado).toBe(f.avisoCicloDuplicado);

    const unoRevisado = fusionarPasivo({ ...local, cicloDuplicadoRevisado: '2027-01-01|gA1,gB1' }, remoto, false);
    expect(unoRevisado.avisoCicloDuplicado).toBe('2027-02-01|pagado+saltado');
    expect(unoRevisado.fila.cicloDuplicadoRevisado).toBe('2027-01-01|gA1,gB1');
  });

  it('un aviso viejo no se pierde aunque su ciclo salga del historial acotado', () => {
    const fila = {
      ...base,
      ultimoGastoId: 'gA2',
      ciclosCubiertos: [ciclo('2027-02-01', 'pagado', 'gA2')],
      avisoCicloDuplicado: '2027-01-01|gA1,gB1',
    };
    const f = fusionarPasivo(fila, { ...fila, avisoCicloDuplicado: null }, false);
    expect(f.avisoCicloDuplicado).toBe('2027-01-01|gA1,gB1');
    expect(f.fila.avisoCicloDuplicado).toBe('2027-01-01|gA1,gB1');
  });

  it('marcar revisado acumula todos los ciclos y Proveedores los nombra todos', async () => {
    await db.pasivos.put({
      ...base,
      ultimoGastoId: 'gA2',
      ciclosCubiertos: [ciclo('2027-01-01', 'pagado', 'gA1'), ciclo('2027-02-01', 'pagado', 'gA2')],
      avisoCicloDuplicado: '2027-01-01|gA1,gB1;2027-02-01|pagado+saltado',
      cicloDuplicadoRevisado: '2026-12-01|g0,g9',
    });
    const s = usePasivosStore();
    await s.cargarPasivos();
    const w = mount(ProveedoresView, { global: { components: { Icon: AppIcon } } });
    await flushPromises();
    expect(w.text()).toContain('los ciclos del 01/01/27 y del 01/02/27');
    await w
      .findAll('button')
      .find((b) => b.text() === 'Ya lo revisé')
      .trigger('click');
    await vi.waitFor(async () => expect((await db.pasivos.get('pas1')).avisoCicloDuplicado).toBeNull());
    const revisado = await db.pasivos.get('pas1');
    expect(revisado.cicloDuplicadoRevisado).toBe('2026-12-01|g0,g9;2027-01-01|gA1,gB1;2027-02-01|pagado+saltado');

    await flushPromises();
    await vi.waitFor(() =>
      expect(
        w
          .findAll('button')
          .find((b) => b.text() === 'Pausar aviso')
          .attributes('disabled')
      ).toBeUndefined()
    );
    await w
      .findAll('button')
      .find((b) => b.text() === 'Pausar aviso')
      .trigger('click');
    await vi.waitFor(async () => expect((await db.pasivos.get('pas1')).activo).toBe(false));
    w.unmount();
  });
});

describe('segunda revisión: recarga de pasivos sin ciclo recarga ↔ store', () => {
  const fila = (id) => ({
    id,
    tipo: 'recurrente',
    fecha: '2026-12-01T12:00:00.000Z',
    acreedor: 'Alquiler ' + id,
    monto: 200,
    periodicidad: 'mensual',
    vencimiento: '2027-01-01',
    activo: true,
  });

  it('sin store creado no rompe; dormido se invalida y cargado se relee tras sync', async () => {
    setActivePinia(createPinia());
    await recargarTrasSync(['pasivos'], [{ tabla: 'pasivos', id: 'pas1' }]);

    const s = usePasivosStore();
    await db.pasivos.put(fila('pas1'));
    await recargarTrasSync(['pasivos'], [{ tabla: 'pasivos', id: 'pas1' }]);
    expect(s.cargado).toBe(false);
    await s.asegurarPasivos();
    expect(s.pasivos.map((p) => p.id)).toEqual(['pas1']);

    await db.pasivos.put(fila('pas2'));
    await recargarTrasSync(['pasivos'], [{ tabla: 'pasivos', id: 'pas2' }]);
    expect(s.pasivos.map((p) => p.id).sort()).toEqual(['pas1', 'pas2']);

    await s.eliminarRecurrente('pas2');
    expect(await db.pasivos.get('pas2')).toBeUndefined();
    expect(s.pasivos.map((p) => p.id)).toEqual(['pas1']);
  });
});

afterAll(async () => {
  await limpiar();
});
