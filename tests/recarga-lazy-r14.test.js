/**
 * Tests del lote r14 (C-P1 y C-P2).
 *
 * C-P1: `recarga.ts` ya no importa ningún store estáticamente: cada
 * tabla se resuelve con `import()` dinámico dentro de su función. El
 * comportamiento observable debe ser idéntico al de antes: recargar
 * una tabla re-lee la BD en el store, asegurar dos veces es un no-op,
 * los nombres desconocidos se ignoran y `cargarTodoStores` carga todo.
 *
 * C-P2: los stores de caja, cierres, capital y ventas ya no instancian
 * sus stores dependientes en el setup: cada getter/acción los resuelve
 * dentro, donde los usa. El comportamiento observable: crear uno de
 * estos stores NO crea los demás en Pinia (antes sí: crear la caja
 * creaba ventas, capital, config y compras); leer el getter que los
 * usa sí los crea, con los mismos valores que antes.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import {
  recargarStores,
  recargarStoresRefs,
  recargarTodoStores,
  asegurarStores,
  cargarTodoStores,
} from '../src/stores/recarga';

const TABLAS = [
  'productos',
  'lotes',
  'ventas',
  'compras',
  'ajustes',
  'arqueos',
  'movCaja',
  'cierres',
  'capital',
  'retiros',
  'socios',
  'distribuciones',
  'gastos',
  'asientos',
  'config',
  'fiados',
  'clientes',
  'devoluciones',
  'turnos',
];

const AHORA = new Date().toISOString();

async function semillarBD() {
  await db.productos.put({ id: 'p_1', nombre: 'Arroz', precio: 100, stockMinimo: 1, archivado: false });
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 50,
    fecha: AHORA,
  });
  await db.ventas.put({ id: 'v_1', fecha: AHORA, items: [], total: 200, ganancia: 100, anulada: false });
  await db.movCaja.put({
    id: 'mc_1',
    fecha: AHORA,
    tipo: 'ingreso',
    monto: 50,
    concepto: 'Aporte',
    metodoPago: 'efectivo',
  });
  await db.socios.put({ id: 's_1', nombre: 'Ana', porcentaje: 100, aporte: 1000, activo: true });
  await db.capital.put({ id: 'k_1', fecha: AHORA, monto: 500, nota: '', socioId: null });
}

/** Ids de stores creados en el Pinia activo (orden de creación). */
function storesCreados(pinia) {
  return [...pinia._s.keys()];
}

let pinia;

beforeEach(async () => {
  await Promise.all(TABLAS.map((t) => db.table(t).clear()));
  pinia = createPinia();
  setActivePinia(pinia);
});

describe('C-P1: recarga lazy (import dinámico por tabla)', () => {
  it('recargarStores re-lee la BD en el store y resuelve la misma instancia Pinia', async () => {
    await semillarBD();
    const ventas = useVentasStore();
    await ventas.cargarVentas();
    expect(ventas.ventas).toHaveLength(1);

    // Fila nueva escrita directo en la BD (otra pestaña / sincronización).
    await db.ventas.put({ id: 'v_2', fecha: AHORA, items: [], total: 300, ganancia: 150, anulada: false });
    await recargarStores('ventas');
    expect(ventas.ventas).toHaveLength(2);
    expect(ventas.ventas.map((v) => v.id).sort()).toEqual(['v_1', 'v_2']);
  });

  it('recargarStores recarga varias tablas a la vez, incluidas las de un mismo store', async () => {
    await semillarBD();
    const capital = useCapitalStore();
    const socios = useSociosStore();
    await recargarStores('capital', 'socios', 'movCaja');
    expect(capital.capital).toHaveLength(1);
    expect(socios.socios).toHaveLength(1);
    // movCaja vive en otro store pero se recargó en la misma llamada.
    expect(useCajaStore().movCaja).toHaveLength(1);
  });

  it('recargarStores ignora nombres desconocidos sin romper', async () => {
    await semillarBD();
    await expect(recargarStores('noExiste', 'ventas')).resolves.toBeUndefined();
    expect(useVentasStore().ventas).toHaveLength(1);
  });

  it('asegurarStores carga bajo demanda y la segunda vez es un no-op', async () => {
    await semillarBD();
    const ventas = useVentasStore();
    await asegurarStores('ventas');
    expect(ventas.ventas).toHaveLength(1);

    await db.ventas.put({ id: 'v_2', fecha: AHORA, items: [], total: 300, ganancia: 150, anulada: false });
    await asegurarStores('ventas');
    expect(ventas.ventas).toHaveLength(1); // no re-leyó

    await recargarStores('ventas');
    expect(ventas.ventas).toHaveLength(2); // la forzada sí
  });

  it('recargarStoresRefs recarga las tablas y regenera asientos solo para los refs', async () => {
    await semillarBD();
    const ventas = useVentasStore();
    await recargarStoresRefs([{ tabla: 'ventas', id: 'v_1' }], 'ventas', 'asientos');
    expect(ventas.ventas).toHaveLength(1);
  });

  it('recargarTodoStores recarga todos los stores de datos', async () => {
    await semillarBD();
    await recargarTodoStores();
    expect(useVentasStore().ventas).toHaveLength(1);
    expect(useCajaStore().movCaja).toHaveLength(1);
    expect(useSociosStore().socios).toHaveLength(1);
    expect(useCapitalStore().capital).toHaveLength(1);
    expect(await useProductosStoreLazy()).toBe(true);
  });

  it('cargarTodoStores hace recarga forzada de todas las tablas', async () => {
    await semillarBD();
    await useVentasStore().cargarVentas();
    // Fila nueva tras la primera carga: la forzada la trae.
    await db.ventas.put({ id: 'v_2', fecha: AHORA, items: [], total: 300, ganancia: 150, anulada: false });
    await cargarTodoStores();
    expect(useVentasStore().ventas).toHaveLength(2);
    expect(await useProductosStoreLazy()).toBe(true);
    expect(useCajaStore().movCaja).toHaveLength(1);
  });

  it('el registro lazy no crea stores al importar recarga', async () => {
    // Importar recarga no instancia nada: en este test recarga ya está
    // importada arriba, así que se verifica que ningún store se creó
    // solo por haberla importado (Pinia sigue vacío hasta el primer uso).
    expect(storesCreados(pinia)).toEqual([]);
  });
});

// Helper local: evita importar useProductosStore en la cabecera del test
// solo para una comprobación (la recarga ya lo resolvió por su lado).
async function useProductosStoreLazy() {
  const { useProductosStore } = await import('../src/stores/useProductosStore');
  return useProductosStore().productos.length === 1;
}

describe('C-P2: instanciación perezosa en el setup', () => {
  it('crear la caja NO crea ventas, capital, config ni compras', () => {
    useCajaStore();
    expect(storesCreados(pinia)).toEqual(['caja']);
  });

  it('crear capital NO crea config ni cierres', () => {
    useCapitalStore();
    expect(storesCreados(pinia)).toEqual(['capital']);
  });

  it('crear ventas NO crea lotes, productos ni config', () => {
    useVentasStore();
    expect(storesCreados(pinia)).toEqual(['ventas']);
  });

  it('crear cierres NO crea ventas, gastos, lotes, config, compras ni ajustes', () => {
    useCierresStore();
    expect(storesCreados(pinia)).toEqual(['cierres']);
  });

  it('leer saldoCaja crea los dependientes bajo demanda y da el mismo valor', async () => {
    await semillarBD();
    const caja = useCajaStore();
    await caja.cargarMovCaja();
    await useCapitalStore().cargarCapital();
    await useSociosStore().cargarSocios();
    await useVentasStore().cargarVentas();
    await (await useComprasStoreLazy()).cargarCompras();
    // capitalInicial 0 + capital 500 + aporte socio 1000 + ventas 200
    // + movCaja 50 − retiros 0 − compras 0 = 1750.
    expect(caja.saldoCaja).toBe(1750);
    expect(storesCreados(pinia)).toEqual(expect.arrayContaining(['caja', 'capital', 'config', 'ventas', 'compras']));
  });

  it('leer gananciaNetaPeriodo crea sus dependientes bajo demanda', async () => {
    await semillarBD();
    const cierres = useCierresStore();
    await useVentasStore().cargarVentas();
    // Sin gastos ni mermas ni ajustes de arqueo: bruta 100.
    expect(cierres.gananciaNetaPeriodo).toBe(100);
    expect(storesCreados(pinia)).toEqual(
      expect.arrayContaining(['cierres', 'ventas', 'gastos', 'ajustes', 'config', 'caja'])
    );
  });

  it('leer gananciasAcumuladas crea cierres bajo demanda', async () => {
    const capital = useCapitalStore();
    expect(capital.gananciasAcumuladas).toBe(0);
    // gananciasAcumuladas lee cierres.gananciaNetaPeriodo, que a su vez
    // resuelve ventas/gastos/ajustes/config/caja al evaluar: todos ellos
    // llegan perezosos, ninguno estaba creado al crear capital.
    expect(storesCreados(pinia)).toEqual(
      expect.arrayContaining(['capital', 'cierres', 'ventas', 'gastos', 'ajustes', 'config', 'caja'])
    );
  });

  it('leer capitalTotal crea config y socios bajo demanda', async () => {
    const capital = useCapitalStore();
    expect(capital.capitalTotal).toBe(0);
    // capitalTotal → aportesTotal → useSociosStore() perezoso (C-P2,
    // r14): la instancia de socios se crea al evaluar, pero su tabla
    // no se carga (sociosActivos lee el array vacío hasta cargarSocios).
    expect(storesCreados(pinia)).toEqual(['capital', 'config', 'socios']);
  });

  it('listaVenta y masVendidos resuelven lotes/productos al evaluar, no al crear', async () => {
    await semillarBD();
    const ventas = useVentasStore();
    expect(storesCreados(pinia)).toEqual(['ventas']);
    await ventas.cargarVentas();
    await (await useLotesStoreLazy()).cargarLotes();
    await (await useProductosStoreLazy2()).cargarProductos();
    expect(ventas.listaVenta.map((p) => p.id)).toEqual(['p_1']);
    expect(ventas.masVendidos).toEqual([]);
    expect(storesCreados(pinia)).toEqual(expect.arrayContaining(['ventas', 'lotes', 'productos']));
  });

  it('config por defecto: el período arranca hoy y capitalInicial es 0', () => {
    const cfg = useConfigStore();
    expect(cfg.capitalInicial).toBe(0);
    expect(typeof cfg.periodoInicio).toBe('string');
  });
});

async function useComprasStoreLazy() {
  const { useComprasStore } = await import('../src/stores/useComprasStore');
  return useComprasStore();
}

async function useLotesStoreLazy() {
  const { useLotesStore } = await import('../src/stores/useLotesStore');
  return useLotesStore();
}

async function useProductosStoreLazy2() {
  const { useProductosStore } = await import('../src/stores/useProductosStore');
  return useProductosStore();
}
