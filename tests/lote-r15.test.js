/**
 * Tests del LOTE B15 (r15) — Código problemas (C-P4..C-P8).
 *
 * C-P4: ComprasView, GastoForm y CajaView validan con
 *   validar(compraSchema|gastoSchema|socioSchema) y sin validación
 *   manual duplicada; registrarRetiro/registrarAporte usan
 *   validar(retiroSchema). Equivalencia: los mismos inputs que antes
 *   se rechazaban se siguen rechazando (mismos mensajes, salvo el
 *   monto no finito, que ahora dice 'Monto inválido' / 'Costo
 *   inválido' / etc. en vez del mensaje de signo) y los válidos se
 *   siguen guardando por el camino real (DOM).
 * C-P5: una sola lista canónica de métodos de pago en types/index.ts
 *   y derivados por filtro con etiquetas en un solo mapa.
 * C-P6: búsqueda/filtros/formularios fuera de los stores de datos
 *   (búsqueda y filtros en useUIStore; formularios de retiro/aporte
 *   locales en CajaView; registrarRetiro/registrarAporte por parámetros).
 * C-P7: código muerto borrado (calcularVentasTurno, TIPO_ASIENTO,
 *   SECCIONES_EMPLEADO, alias RefTipo, barril stores/index.ts, esWeb)
 *   y SkeletonLoader cableado en CajaView.
 * C-P8: ventasEfectivo(ventas) pura, reutilizada en los 3 sitios
 *   (ventasEfectivoTotal, saldoCajaDe, calcularFlujoTurno) + test de
 *   invariante: los 3 valores coinciden para el mismo juego de ventas.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useTurnosStore } from '../src/stores/useTurnosStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useUIStore } from '../src/stores/useUIStore';
import { compraSchema, gastoSchema, socioSchema, retiroSchema, validar } from '../src/schemas/index';
import {
  METODOS_PAGO,
  METODOS_PAGO_VENTA,
  METODOS_PAGO_VENTA_UI,
  METODOS_PAGO_GASTO_UI,
  ETIQUETAS_METODO_PAGO,
  opcionesMetodoPago,
} from '../src/types/index';
import { saldoCajaDe, ventasEfectivo } from '../src/services/saldoCaja';
import AppIcon from '../src/components/AppIcon.vue';
import ComprasView from '../src/views/ComprasView.vue';
import CajaView from '../src/views/CajaView.vue';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const leerSrc = (rel) => readFileSync(join(raiz, rel), 'utf8');

async function limpiarDb() {
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.compras.clear(),
    db.ventas.clear(),
    db.gastos.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.socios.clear(),
    db.retiros.clear(),
    db.distribuciones.clear(),
    db.config.clear(),
  ]);
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await limpiarDb();
  useConfigStore().cfg.capitalInicial = 1000;
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

// ============================================================
// C-P4: equivalencia de validación por schema (nivel validar())
// ============================================================
describe('C-P4: validar() rechaza lo mismo que la validación manual', () => {
  it('compraSchema: válida, sin producto, cantidad 0, cantidad ∞, costo ∞', () => {
    expect(validar(compraSchema, { productoId: 'p1', cantidad: '5', costo: '20' }).ok).toBe(true);
    expect(validar(compraSchema, { productoId: '', cantidad: 1, costo: 1 }).error).toBe('Selecciona producto');
    expect(validar(compraSchema, { productoId: 'p1', cantidad: 0, costo: 1 }).error).toBe('Cantidad debe ser > 0');
    expect(validar(compraSchema, { productoId: 'p1', cantidad: '1e999', costo: 1 }).error).toBe('Cantidad inválida');
    expect(validar(compraSchema, { productoId: 'p1', cantidad: 1, costo: '1e999' }).error).toBe('Costo inválido');
    // El schema exige costo >= 0; el > 0 estricto (E11) es regla de
    // negocio de la vista (mensaje distinto por modo) y se prueba en DOM.
    expect(validar(compraSchema, { productoId: 'p1', cantidad: 1, costo: 0 }).ok).toBe(true);
  });

  it('gastoSchema: válido, categoría/concepto vacíos, monto 0, monto ∞', () => {
    expect(validar(gastoSchema, { categoria: 'Luz', concepto: 'Recibo', monto: '50' }).ok).toBe(true);
    expect(validar(gastoSchema, { categoria: '', concepto: 'X', monto: 1 }).error).toBe('Categoría obligatoria');
    expect(validar(gastoSchema, { categoria: 'Luz', concepto: '', monto: 1 }).error).toBe('Concepto obligatorio');
    expect(validar(gastoSchema, { categoria: 'Luz', concepto: 'X', monto: 0 }).error).toBe('Monto debe ser > 0');
    expect(validar(gastoSchema, { categoria: 'Luz', concepto: 'X', monto: '1e999' }).error).toBe('Monto inválido');
  });

  it('socioSchema: válido, nombre vacío, porcentaje fuera de rango, aporte ∞', () => {
    expect(validar(socioSchema, { nombre: 'Ana', porcentaje: 50, aporte: 1000 }).ok).toBe(true);
    expect(validar(socioSchema, { nombre: '', porcentaje: 50, aporte: 0 }).error).toBe('Nombre obligatorio');
    expect(validar(socioSchema, { nombre: 'Ana', porcentaje: 101, aporte: 0 }).error).toBe('Porcentaje entre 0 y 100');
    expect(validar(socioSchema, { nombre: 'Ana', porcentaje: -1, aporte: 0 }).error).toBe('Porcentaje entre 0 y 100');
    expect(validar(socioSchema, { nombre: 'Ana', porcentaje: 50, aporte: '1e999' }).error).toBe('Aporte inválido');
    expect(validar(socioSchema, { nombre: 'A'.repeat(81), porcentaje: 50, aporte: 0 }).error).toBe(
      'Nombre demasiado largo'
    );
  });

  it('retiroSchema: monto ∞ y monto 0 se rechazan con el mensaje del campo', () => {
    // El schema del retiro dice 'Monto inválido' para <= 0 y para no
    // finito (mismo mensaje que el check manual anterior).
    expect(validar(retiroSchema, { monto: '1e999' }).error).toBe('Monto inválido');
    expect(validar(retiroSchema, { monto: 0 }).error).toBe('Monto inválido');
    expect(validar(retiroSchema, { monto: '500' }).ok).toBe(true);
  });
});

// ============================================================
// C-P4: camino real por el DOM (los mensajes sobreviven a la migración)
// ============================================================
async function montarCompras() {
  const w = mount(ComprasView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return w;
}

async function seleccionarProducto(w, nombre) {
  const input = w.find('input[placeholder="Buscar producto..."]');
  await input.trigger('focus');
  await input.setValue(nombre);
  await flushPromises();
  const items = w.findAll('.drop-item');
  expect(items.length).toBeGreaterThan(0);
  await items[0].trigger('click');
  await flushPromises();
}

async function montarCaja() {
  const w = mount(CajaView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return w;
}

describe('C-P4: el camino real (DOM) valida con los schemas', () => {
  it('ComprasView: costo ∞ se rechaza con el mensaje del schema y costo 0 con el de E11', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useComprasStore().cargarCompras();
    await useCajaStore().cargarMovCaja();

    const w = await montarCompras();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('5');
    await w.find('input[placeholder="Costo por unidad"]').setValue('1e999');
    await w.find('button.btn.pri').trigger('click');
    await new Promise((r) => setTimeout(r, 150));
    await flushPromises();
    expect(errSpy).toHaveBeenLastCalledWith('Costo inválido', expect.anything());
    expect(await db.compras.count()).toBe(0);

    // E11: el costo 0 sigue diciendo el mensaje por modo, no el del schema.
    await w.find('input[placeholder="Costo por unidad"]').setValue('0');
    await w.find('button.btn.pri').trigger('click');
    await new Promise((r) => setTimeout(r, 150));
    await flushPromises();
    expect(errSpy).toHaveBeenLastCalledWith('El costo por unidad debe ser mayor que 0', expect.anything());
    expect(await db.compras.count()).toBe(0);

    // Y la compra válida se sigue guardando por el mismo camino.
    await w.find('input[placeholder="Costo por unidad"]').setValue('20');
    await w.find('button.btn.pri').trigger('click');
    await new Promise((r) => setTimeout(r, 200));
    await flushPromises();
    expect(await db.compras.count()).toBe(1);
    expect((await db.compras.toArray())[0].total).toBe(100);
    w.unmount();
  });

  it('GastoForm: monto ∞ se rechaza con el mensaje del schema y el gasto válido se guarda', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await useGastosStore().cargarGastos();
    const w = await montarCaja();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar gasto'))[0]
      .trigger('click');
    await flushPromises();
    const form = w.find('#ref-gasto');
    await form.findAll('select')[0].setValue('Luz');
    await form.find('input[placeholder^="Concepto"]').setValue('Recibo');
    await form.find('input[placeholder="Monto"]').setValue('1e999');
    await form.find('button.btn.warn').trigger('click');
    await flushPromises();
    expect(errSpy).toHaveBeenLastCalledWith('Monto inválido', expect.anything());
    expect(await db.gastos.count()).toBe(0);

    await form.find('input[placeholder="Monto"]').setValue('50');
    await form.find('button.btn.warn').trigger('click');
    await flushPromises();
    expect(await db.gastos.count()).toBe(1);
    expect((await db.gastos.toArray())[0].monto).toBe(50);
    w.unmount();
  });

  it('CajaView (socio): porcentaje 101 se rechaza y el socio válido se guarda', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await useSociosStore().cargarSocios();
    const w = await montarCaja();
    await w.find('#socio-nombre').setValue('Ana');
    await w.find('#socio-porcentaje').setValue('101');
    await w.find('#socio-aporte').setValue('1000');
    await w
      .findAll('button.btn.pri')
      .filter((b) => b.text().includes('Agregar socio'))[0]
      .trigger('click');
    await flushPromises();
    expect(errSpy).toHaveBeenLastCalledWith('Porcentaje entre 0 y 100', expect.anything());
    expect(await db.socios.count()).toBe(0);

    await w.find('#socio-porcentaje').setValue('50');
    await w
      .findAll('button.btn.pri')
      .filter((b) => b.text().includes('Agregar socio'))[0]
      .trigger('click');
    await flushPromises();
    expect(await db.socios.count()).toBe(1);
    expect((await db.socios.toArray())[0].nombre).toBe('Ana');
    w.unmount();
  });

  it('registrarRetiro/registrarAporte validan con retiroSchema por parámetros', async () => {
    const capital = useCapitalStore();
    await capital.cargarTodo();
    await expect(capital.registrarAporte({ monto: '1e999', nota: 'bomba' })).rejects.toThrow('Monto inválido');
    await expect(capital.registrarRetiro({ monto: 0, concepto: 'x' })).rejects.toThrow('Monto inválido');
    await expect(capital.registrarRetiro({ monto: 10, concepto: '' })).rejects.toThrow('Concepto obligatorio');
    await capital.registrarAporte({ monto: '500', nota: '', socioId: '' });
    expect((await db.capital.toArray()).length).toBe(1);
  });
});

// ============================================================
// C-P5: una sola lista canónica de métodos de pago
// ============================================================
describe('C-P5: lista canónica única de métodos de pago', () => {
  it('METODOS_PAGO es la única lista: 5 métodos, en orden', () => {
    expect(METODOS_PAGO).toEqual(['efectivo', 'transferencia', 'tarjeta', 'fiado', 'otro']);
  });

  it('los derivados son filtros de la canónica (misma membresía que antes)', () => {
    expect(METODOS_PAGO_VENTA).toEqual(['efectivo', 'transferencia', 'tarjeta', 'fiado']);
    // Solo efectivo (ADR-0014, 2026-12-09): el cobro solo ofrece
    // efectivo y fiado; el gasto solo efectivo. Transferencia/tarjeta
    // siguen en METODOS_PAGO_VENTA (respaldos viejos) pero ya no se
    // ofrecen en ningún selector.
    expect(METODOS_PAGO_VENTA_UI.map((o) => o.value)).toEqual(['efectivo', 'fiado']);
    expect(METODOS_PAGO_GASTO_UI.map((o) => o.value)).toEqual(['efectivo']);
    // 'otro' no entra a ventas; 'fiado' no entra a gastos.
    expect(METODOS_PAGO_VENTA_UI.map((o) => o.value)).not.toContain('otro');
    expect(METODOS_PAGO_GASTO_UI.map((o) => o.value)).not.toContain('fiado');
  });

  it('las etiquetas viven en un solo mapa y los derivados las usan', () => {
    expect(Object.keys(ETIQUETAS_METODO_PAGO).sort()).toEqual([...METODOS_PAGO].sort());
    expect(ETIQUETAS_METODO_PAGO).toEqual({
      efectivo: 'Efectivo',
      transferencia: 'Transferencia',
      tarjeta: 'Tarjeta',
      fiado: 'Fiado',
      otro: 'Otro',
    });
    expect(opcionesMetodoPago(['efectivo', 'otro'])).toEqual([
      { value: 'efectivo', label: 'Efectivo' },
      { value: 'otro', label: 'Otro' },
    ]);
    // Solo efectivo (ADR-0014): las listas de UI ya no son
    // `opcionesMetodoPago(METODOS_PAGO_VENTA)`; son el subconjunto
    // efectivo + fiado (ventas) y efectivo (gastos).
    expect(METODOS_PAGO_VENTA_UI).toEqual(opcionesMetodoPago(['efectivo', 'fiado']));
    expect(METODOS_PAGO_GASTO_UI).toEqual(opcionesMetodoPago(['efectivo']));
  });

  it('constants.ts ya no define listas de métodos de pago', () => {
    const src = leerSrc('src/constants.ts');
    expect(src).not.toContain('export const METODOS_PAGO');
    expect(src).not.toContain('export const METODOS_PAGO_VENTA_UI');
  });
});

// ============================================================
// C-P6: estado de UI fuera de los stores de datos
// ============================================================
describe('C-P6: búsqueda/filtros/formularios fuera de los stores de datos', () => {
  it('los stores de datos ya no exponen estado de UI', async () => {
    const ventas = useVentasStore();
    expect('busqVenta' in ventas).toBe(false);
    expect('focusVenta' in ventas).toBe(false);
    expect('ventaExpandida' in ventas).toBe(false);
    expect('setBusqVenta' in ventas).toBe(false);
    expect('toggleExpandirVenta' in ventas).toBe(false);

    const prods = useProductosStore();
    expect('busqProd' in prods).toBe(false);
    expect('filtroStock' in prods).toBe(false);
    expect('mostrarArchivados' in prods).toBe(false);
    expect('setBusqProd' in prods).toBe(false);
    expect('setFiltroStock' in prods).toBe(false);
    expect('limpiarFiltroStock' in prods).toBe(false);
    expect('toggleMostrarArchivados' in prods).toBe(false);

    const capital = useCapitalStore();
    expect('retiroForm' in capital).toBe(false);
    expect('aporteForm' in capital).toBe(false);
    // Las acciones reciben los valores por parámetro y sin ellos
    // rechazan con el mensaje del schema (no con un TypeError).
    await expect(capital.registrarRetiro()).rejects.toThrow('Monto inválido');
    await expect(capital.registrarAporte()).rejects.toThrow('Monto inválido');
  });

  it('la búsqueda vive en useUIStore y sigue moviendo listaVenta/ventasFiltradas', async () => {
    const AHORA = new Date().toISOString();
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Leche', precio: 5, archivado: false },
      { id: 'p2', nombre: 'Café', precio: 8, archivado: false },
    ]);
    await db.lotes.bulkPut([
      { id: 'l1', productoId: 'p1', cantidadInicial: 10, cantidadVendida: 0, costo: 2, fecha: AHORA },
      { id: 'l2', productoId: 'p2', cantidadInicial: 10, cantidadVendida: 0, costo: 3, fecha: AHORA },
    ]);
    await db.ventas.put({
      id: 'v1',
      fecha: AHORA,
      items: [{ productoId: 'p1', nombre: 'Leche', cantidad: 1, precio: 5, costo: 2, ganancia: 3 }],
      total: 5,
      ganancia: 3,
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
    const ui = useUIStore();
    const ventas = useVentasStore();

    ui.setBusqVenta('leche');
    expect(ventas.listaVenta.map((p) => p.id)).toEqual(['p1']);
    expect(ventas.ventasFiltradas.map((v) => v.id)).toEqual(['v1']);
    ui.setBusqVenta('café');
    expect(ventas.listaVenta.map((p) => p.id)).toEqual(['p2']);
    expect(ventas.ventasFiltradas).toHaveLength(0);

    // toggleExpandirVenta también vive en UI y no en el store de datos.
    expect(ui.ventaExpandida).toBeNull();
    ui.toggleExpandirVenta('v1');
    expect(ui.ventaExpandida).toBe('v1');
    ui.toggleExpandirVenta('v1');
    expect(ui.ventaExpandida).toBeNull();

    // agregarCarrito sigue cerrando el buscador (ahora vía useUIStore).
    ui.setBusqVenta('leche');
    ui.focusVenta = true;
    ventas.agregarCarrito(useProductosStore().productos[0]);
    expect(ui.busqVenta).toBe('');
    expect(ui.focusVenta).toBe(false);
  });

  it('el filtro de stock vive en useUIStore y sigue moviendo productosFiltrados', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'A', precio: 1, archivado: false },
      { id: 'p2', nombre: 'B', precio: 1, archivado: false },
    ]);
    await db.lotes.bulkPut([
      { id: 'l1', productoId: 'p1', cantidadInicial: 5, cantidadVendida: 0, costo: 1, fecha: new Date().toISOString() },
      { id: 'l2', productoId: 'p2', cantidadInicial: 0, cantidadVendida: 0, costo: 1, fecha: new Date().toISOString() },
    ]);
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const ui = useUIStore();
    const prods = useProductosStore();

    ui.setFiltroStock('agotados');
    expect(prods.productosFiltrados.map((p) => p.id)).toEqual(['p2']);
    ui.setFiltroStock('con-existencia');
    expect(prods.productosFiltrados.map((p) => p.id)).toEqual(['p1']);
    ui.limpiarFiltroStock();
    expect(prods.productosFiltrados.map((p) => p.id).sort()).toEqual(['p1', 'p2']);

    ui.setBusqProd('b');
    expect(prods.productosFiltrados.map((p) => p.id)).toEqual(['p2']);
    ui.setBusqProd('');
    expect(prods.productosFiltrados).toHaveLength(2);
  });
});

// ============================================================
// C-P7: código muerto borrado; SkeletonLoader cableado
// ============================================================
describe('C-P7: el código muerto ya no existe', () => {
  it('el barril stores/index.ts no existe en disco', () => {
    expect(existsSync(join(raiz, 'src/stores/index.ts'))).toBe(false);
  });

  it('calcularVentasTurno, TIPO_ASIENTO, SECCIONES_EMPLEADO, RefTipo y esWeb no existen en src', () => {
    // Se afirma la definición, no el nombre a secas: los comentarios
    // que documentan el borrado mencionan el nombre.
    expect(leerSrc('src/stores/useTurnosStore.ts')).not.toContain('function calcularVentasTurno');
    expect(leerSrc('src/constants.ts')).not.toContain('export const TIPO_ASIENTO');
    expect(leerSrc('src/services/modoEmpleado.ts')).not.toContain('export const SECCIONES_EMPLEADO');
    expect(leerSrc('src/services/libroDiario.ts')).not.toContain('export type RefTipo =');
    expect(leerSrc('src/services/platform.ts')).not.toContain('export const esWeb');
    // Y sus gemelos/canónicos siguen vivos y funcionando.
    expect(leerSrc('src/stores/useTurnosStore.ts')).toContain('calcularFlujoTurno');
    expect(leerSrc('src/services/libroDiario.ts')).toContain('RefTipoAsiento');
  });

  it('platform ya no exporta esWeb (runtime) y modoEmpleado sigue con sus reglas', async () => {
    const platform = await import('../src/services/platform');
    expect('esWeb' in platform).toBe(false);
    expect(typeof platform.esNativo).toBe('function');
    const modo = await import('../src/services/modoEmpleado');
    expect('SECCIONES_EMPLEADO' in modo).toBe(false);
    expect(modo.rutaPermitidaEnModoEmpleado('ventas')).toBe(true);
    expect(modo.rutaPermitidaEnModoEmpleado('caja')).toBe(false);
  });

  it('SkeletonLoader está cableado en CajaView (ya no solo en tests)', () => {
    const src = leerSrc('src/views/CajaView.vue');
    expect(src).toContain("import SkeletonLoader from '../components/SkeletonLoader.vue'");
    expect(src).toContain('<SkeletonLoader v-if="cargandoDistribuciones"');
    expect(src).not.toContain('>Cargando repartos…</div>');
  });
});

// ============================================================
// C-P8: invariante — los 3 sitios dan el mismo efectivo
// ============================================================
function ventasMezcla() {
  const f = '2026-06-01T10:00:00.000Z';
  const v = (id, metodoPago, total, anulada = false) => ({
    id,
    fecha: f,
    items: [],
    total,
    ganancia: 0,
    anulada,
    ...(metodoPago === undefined ? {} : { metodoPago }),
  });
  return [
    v('v1', 'efectivo', 100),
    v('v2', 'transferencia', 50),
    v('v3', 'tarjeta', 30),
    v('v4', 'fiado', 20),
    v('v5', undefined, 40), // venta vieja sin metodoPago: cuenta como efectivo
    v('v6', 'efectivo', '25'), // total como string: también cuenta
    v('v7', 'efectivo', 1000, true), // anulada: no cuenta
    v('v8', 'transferencia', 500, true), // anulada: no cuenta
  ];
}

describe('C-P8: ventasEfectivo — invariante entre los 3 sitios', () => {
  it('la función pura suma solo efectivo no anulado (viejas sin método = efectivo)', () => {
    expect(ventasEfectivo(ventasMezcla())).toBe(165);
    expect(ventasEfectivo([])).toBe(0);
  });

  it('ventasEfectivoTotal, saldoCajaDe y calcularFlujoTurno coinciden', async () => {
    const ventas = ventasMezcla();
    await db.ventas.bulkPut(ventas);
    await useVentasStore().cargarVentas();
    const esperado = ventasEfectivo(ventas);

    // Sitio 1: el getter del store de ventas.
    expect(useVentasStore().ventasEfectivoTotal).toBe(esperado);
    // Sitio 2: el saldo de caja con todo lo demás a cero es el efectivo.
    expect(
      saldoCajaDe({
        capitalInicial: 0,
        capital: [],
        socios: [],
        ventas,
        compras: [],
        retiros: [],
        movCaja: [],
      })
    ).toBe(esperado);
    // Sitio 3: el flujo de un turno que cubre todas las ventas.
    const turnos = useTurnosStore();
    const flujo = turnos.calcularFlujoTurno(
      { id: 't1', fechaApertura: '2026-01-01T00:00:00.000Z' },
      new Date('2026-12-01T00:00:00.000Z')
    );
    expect(flujo.ventasEfectivo).toBe(esperado);
    expect(flujo.ventas).toBe(265);
    expect(flujo.numVentas).toBe(6);
  });
});
