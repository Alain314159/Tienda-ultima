/**
 * Tests del directorio de clientes (falta #1 del análisis de mercado):
 * - normalización del nombre: sin espacios de más, primera letra de cada
 *   palabra en mayúscula, resto en minúscula.
 * - dos nombres con distinta capitalización son el MISMO cliente (no se
 *   duplica y la deuda no se parte en dos).
 * - migración one-shot de fiados viejos: cada nombre distinto normalizado
 *   con deuda se convierte en un cliente y sus fiados quedan ligados;
 *   el fiado sin nombre válido queda como está (no se inventan datos);
 *   la migración es idempotente.
 * - saldo actual por cliente (pendiente, tras abono y tras saldar).
 * - la venta fiada nueva nace ya ligada a su cliente (clienteId).
 * - respaldo/export incluye clientes y la validación los comprueba.
 * - ClientesView lista deudores con su saldo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import {
  useClientesStore,
  normalizarNombreCliente,
  claveNombreCliente,
} from '../src/stores/useClientesStore';
import { useFiadosStore, saldoPendienteDe } from '../src/stores/useFiadosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCobro } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { datosDeStores } from '../src/stores/exportar';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import AppIcon from '../src/components/AppIcon.vue';
import ClientesView from '../src/views/ClientesView.vue';

const AHORA = () => new Date().toISOString();

/** Fiado viejo (anterior al directorio): sin clienteId, solo nombre. */
function fiadoViejo(id, cliente, total, abonado = 0) {
  return {
    id,
    ventaId: 'v_' + id,
    cliente,
    total,
    abonado,
    saldoPendiente: total - abonado,
    fechaVenta: AHORA(),
    fechaVencimiento: null,
    estado: abonado >= total ? 'pagado' : 'pendiente',
    abonos: [],
  };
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

describe('normalizarNombreCliente', () => {
  it('quita espacios de más y capitaliza cada palabra', () => {
    expect(normalizarNombreCliente('  maría   pérez ')).toBe('María Pérez');
    expect(normalizarNombreCliente('JUAN')).toBe('Juan');
    expect(normalizarNombreCliente('juan pérez')).toBe('Juan Pérez');
    expect(normalizarNombreCliente('')).toBe('');
    expect(normalizarNombreCliente('   ')).toBe('');
  });

  it('la clave de igualdad ignora capitalización y espacios', () => {
    expect(claveNombreCliente('MARÍA  PÉREZ')).toBe(claveNombreCliente('maría pérez'));
    expect(claveNombreCliente('Juan')).toBe(claveNombreCliente('JUAN'));
  });
});

describe('crear / obtener cliente', () => {
  it('dos nombres con distinta capitalización son el mismo cliente', async () => {
    const store = useClientesStore();
    const a = await store.obtenerOCrear('MARÍA');
    const b = await store.obtenerOCrear('maría');
    const c = await store.obtenerOCrear('  María  ');
    expect(a.id).toBe(b.id);
    expect(a.id).toBe(c.id);
    expect(a.nombre).toBe('María');
    expect(await db.clientes.count()).toBe(1);
    expect(store.clientes).toHaveLength(1);
  });

  it('crearCliente con nombre vacío rechaza y no crea nada', async () => {
    const store = useClientesStore();
    await expect(store.crearCliente('   ')).rejects.toThrow(/nombre del cliente/);
    expect(await db.clientes.count()).toBe(0);
  });

  it('crearCliente guarda teléfono y notas, y actualizarCliente los edita', async () => {
    const store = useClientesStore();
    const c = await store.crearCliente('Ana', ' 555-123 ', 'vecina');
    expect(c.telefono).toBe('555-123');
    expect(c.notas).toBe('vecina');
    const actualizado = await store.actualizarCliente(c.id, { telefono: '555-999', notas: '' });
    expect(actualizado.telefono).toBe('555-999');
    expect(actualizado.notas).toBeUndefined();
    // El nombre no se renombra: es la clave del directorio.
    expect(actualizado.nombre).toBe('Ana');
  });
});

describe('migración de fiados viejos a clientes', () => {
  it('cada nombre distinto con deuda se convierte en un cliente y sus fiados quedan ligados', async () => {
    await db.fiados.bulkPut([
      fiadoViejo('f1', 'María', 100),
      fiadoViejo('f2', 'MARÍA', 50),
      fiadoViejo('f3', 'Juan Pérez', 30),
      fiadoViejo('f4', '  juan   pérez ', 20),
    ]);
    const mig = await useClientesStore().migrarDesdeFiados();
    expect(mig.clientesCreados).toBe(2);
    expect(mig.fiadosLigados).toBe(4);

    const clientes = useClientesStore();
    expect(clientes.clientesOrdenados.map((c) => c.nombre)).toEqual(['Juan Pérez', 'María']);
    const maria = clientes.clientePorNombre('maría');
    expect(maria).toBeDefined();
    expect(clientes.saldoDe(maria.id)).toBe(150);
    expect(clientes.saldoDe(clientes.clientePorNombre('JUAN PÉREZ').id)).toBe(50);

    const fiados = await db.fiados.toArray();
    expect(fiados.filter((f) => f.clienteId === maria.id)).toHaveLength(2);
    // La migración también normaliza el nombre guardado en el fiado.
    expect(fiados.find((f) => f.id === 'f2').cliente).toBe('María');
    expect(fiados.find((f) => f.id === 'f4').cliente).toBe('Juan Pérez');
  });

  it('el fiado sin nombre válido queda como está (no se inventan datos)', async () => {
    await db.fiados.bulkPut([fiadoViejo('f1', 'María', 100), fiadoViejo('f2', '   ', 40), fiadoViejo('f3', '', 10)]);
    const mig = await useClientesStore().migrarDesdeFiados();
    expect(mig.clientesCreados).toBe(1);
    expect(mig.fiadosLigados).toBe(1);
    expect((await db.fiados.get('f2')).clienteId).toBeUndefined();
    expect((await db.fiados.get('f3')).clienteId).toBeUndefined();
    expect(await db.clientes.count()).toBe(1);
  });

  it('la migración es idempotente: correrla dos veces no duplica nada', async () => {
    await db.fiados.bulkPut([fiadoViejo('f1', 'María', 100), fiadoViejo('f2', 'MARÍA', 50)]);
    const primera = await useClientesStore().migrarDesdeFiados();
    expect(primera).toEqual({ clientesCreados: 1, fiadosLigados: 2 });
    const segunda = await useClientesStore().migrarDesdeFiados();
    expect(segunda).toEqual({ clientesCreados: 0, fiadosLigados: 0 });
    expect(await db.clientes.count()).toBe(1);
  });

  it('cargarFiados dispara la migración sola (el fiado viejo queda ligado al entrar a Fiados)', async () => {
    await db.fiados.bulkPut([fiadoViejo('f1', 'María', 100)]);
    await useFiadosStore().cargarFiados();
    const fiado = useFiadosStore().fiados[0];
    expect(fiado.clienteId).toBeTruthy();
    const cliente = useClientesStore().clientePorId(fiado.clienteId);
    expect(cliente.nombre).toBe('María');
    expect(useClientesStore().saldoDe(cliente.id)).toBe(100);
  });
});

describe('saldo actual por cliente', () => {
  it('baja con cada abono y a 0 al saldar; el cliente pasa a "ya no debe"', async () => {
    const clientes = useClientesStore();
    const maria = await clientes.obtenerOCrear('María');
    await db.fiados.put(fiadoViejo('f1', 'María', 30));
    await useFiadosStore().cargarFiados();
    // Ligar el fiado al cliente (la migración lo hace al cargar).
    const fiado = useFiadosStore().fiados[0];
    expect(fiado.clienteId).toBe(maria.id);
    expect(clientes.saldoDe(maria.id)).toBe(30);
    expect(clientes.deudores).toHaveLength(1);
    expect(clientes.totalPorCobrarClientes).toBe(30);

    await useFiadosStore().registrarAbono(fiado.id, 10);
    await clientes.actualizarSaldos();
    expect(clientes.saldoDe(maria.id)).toBe(20);
    expect(saldoPendienteDe(useFiadosStore().fiados[0])).toBe(20);

    await useFiadosStore().saldarFiado(fiado.id);
    await clientes.actualizarSaldos();
    expect(clientes.saldoDe(maria.id)).toBe(0);
    expect(clientes.deudores).toHaveLength(0);
    expect(clientes.sinDeuda).toHaveLength(1);
    expect(clientes.sinDeuda[0].nombre).toBe('María');
  });

  it('fiadosDeCliente devuelve el historial del cliente, el más reciente primero', async () => {
    const clientes = useClientesStore();
    await db.fiados.bulkPut([fiadoViejo('f1', 'María', 100), fiadoViejo('f2', 'Juan', 50)]);
    await clientes.migrarDesdeFiados();
    const maria = clientes.clientePorNombre('María');
    const historial = await clientes.fiadosDeCliente(maria.id);
    expect(historial).toHaveLength(1);
    expect(historial[0].id).toBe('f1');
    expect(await clientes.fiadosDeCliente(clientes.clientePorNombre('Juan').id)).toHaveLength(1);
  });
});

describe('venta fiada nueva nace ligada a su cliente', () => {
  it('el fiado guarda clienteId y el cliente existe en el directorio', async () => {
    await db.productos.put({ id: 'p_1', nombre: 'Refresco p_1', precio: 15, archivado: false });
    await db.lotes.put({
      id: 'l_p_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: AHORA(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();

    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco p_1', cant: 2, precio: 15, unidad: 'u' }];
    useUIStore().cobroAbierto = true;
    const { procesarVenta, cobroModal } = useCobro();
    const cliente = await useClientesStore().obtenerOCrear('Juan Pérez');
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteId = cliente.id;
    cobroModal.clienteNombre = cliente.nombre;
    await procesarVenta();

    const fiado = (await db.fiados.toArray())[0];
    expect(fiado).toBeDefined();
    expect(fiado.cliente).toBe('Juan Pérez');
    expect(fiado.clienteId).toBe(cliente.id);
    expect(fiado.total).toBe(30);
    await useClientesStore().actualizarSaldos();
    expect(useClientesStore().saldoDe(cliente.id)).toBe(30);
  });
});

describe('respaldo/export incluye clientes', () => {
  it('datosDeStores lleva los clientes y validarEsquema los comprueba', async () => {
    const clientes = useClientesStore();
    const maria = await clientes.obtenerOCrear('María');
    const datos = await datosDeStores();
    expect(datos.version).toBe(16);
    expect(datos.clientes).toHaveLength(1);
    expect(datos.clientes[0].id).toBe(maria.id);

    const v = validarEsquema(datos);
    expect(v.ok).toBe(true);

    const sinNombre = { ...datos, clientes: [{ ...maria, nombre: '  ' }] };
    expect(validarEsquema(sinNombre).ok).toBe(false);
    expect(validarEsquema(sinNombre).errores.join(' ')).toMatch(/sin nombre/);
  });
});

describe('ClientesView', () => {
  async function montar() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/clientes', name: 'clientes', component: ClientesView },
        { path: '/clientes/:id', name: 'clientes-detalle', component: ClientesView },
        { path: '/fiados', name: 'fiados', component: { template: '<div>fiados</div>' } },
      ],
    });
    await router.push('/clientes');
    await router.isReady();
    const wrapper = mount(ClientesView, {
      global: {
        components: { Icon: AppIcon },
        plugins: [router],
        stubs: { teleport: true },
      },
    });
    await flushPromises();
    return wrapper;
  }

  it('lista los deudores con lo que debe cada uno', async () => {
    await db.fiados.bulkPut([fiadoViejo('f1', 'María', 100), fiadoViejo('f2', 'Juan Pérez', 30)]);
    await useFiadosStore().cargarFiados();
    const w = await montar();
    await vi.waitFor(() => {
      expect(w.text()).toContain('María');
    });
    expect(w.text()).toContain('Juan Pérez');
    expect(w.text()).toContain('Deben ahora');
  });
});
