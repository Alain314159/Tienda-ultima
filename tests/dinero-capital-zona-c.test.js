/**
 * Zona C (dinero/capital): una sola «Ganancia disponible».
 *
 * 1) Capitalizar usaba la ganancia bruta interna (`gananciaDisponible`,
 *    sin descontar un capital sobregirado) mientras la tarjeta muestra
 *    la neta del saco (`gananciaSinRetirar`) con el mismo nombre: se
 *    podía capitalizar más de lo que la tarjeta anunciaba. Ahora el
 *    máximo capitalizable ES la ganancia disponible mostrada, en el
 *    store, en el modal, en la frase de efecto y al corregir el par.
 * 2) El top de productos contaba ítems anulados dentro de ventas vivas
 *    (la venta anulada entera ya se excluía), tanto en el gráfico como
 *    en el agregado de arranque.
 * 3) «Añadir inversión» y «Capitalizar ganancias» no tenían diario de
 *    intención (robustez cerró venta/compra/abono/gasto/arqueo/retiro,
 *    no estas dos): un apagón tras guardar + reintento duplicaba la
 *    inversión o el par. Ahora ambas son idempotentes y la
 *    reconciliación de arranque las resuelve sin registrar a ciegas.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useGraficos } from '../src/composables/useGraficos';
import { useMovimientoDuenoCaja } from '../src/views/caja/useMovimientoDuenoCaja';
import { calcularAgregadosArranque, agregadosArranque } from '../src/stores/agregadosArranque';
import {
  claveIntencion,
  huellaDe,
  guardarIntencion,
  leerIntencion,
  reconciliarIntenciones,
} from '../src/services/diarioIntencion';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';
const VIEJA = () => Date.now() - 60000;

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  agregadosArranque.value = null;
  await Promise.all(
    [
      'ventas',
      'compras',
      'gastos',
      'ajustes',
      'movCaja',
      'cierres',
      'capital',
      'retiros',
      'socios',
      'config',
      'cambios',
    ].map((t) => db.table(t).clear())
  );
  const config = useConfigStore();
  config.cfg.periodoInicio = PERIODO_INI;
  config.cfg.capitalInicial = 0;
  await db.config.put({ key: 'cfg', value: { periodoInicio: PERIODO_INI, capitalInicial: 0 } });
});

async function cargar() {
  await Promise.all([
    useCapitalStore().cargarTodo(),
    useVentasStore().cargarVentas(),
    useCierresStore().asegurarCierres(),
  ]);
  return useCapitalStore();
}

/** Inversión 1000, retiro de capital 1200 (sobregiro viejo) y ganancia 500. */
async function sembrarCapitalSobregirado() {
  await db.capital.put({ id: 'k1', fecha: '2026-10-01T10:00:00.000Z', monto: 1000, nota: '', socioId: null });
  await db.retiros.put({
    id: 'r-cap',
    fecha: '2026-10-02T10:00:00.000Z',
    monto: 1200,
    concepto: 'Retiro de inversión',
    tipoRetiro: 'capital',
    socioId: null,
  });
  await db.ventas.put({
    id: 'v1',
    fecha: '2026-10-03T10:00:00.000Z',
    total: 700,
    ganancia: 500,
    anulada: false,
    items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 700, costo: 200, ganancia: 500 }],
  });
  return cargar();
}

describe('capitalizable = ganancia disponible mostrada', () => {
  it('con capital sobregirado, el máximo es el saco mostrado y no la bruta interna', async () => {
    const capital = await sembrarCapitalSobregirado();
    // Bruta interna 500; la tarjeta («Ganancia disponible») muestra 300.
    expect(capital.gananciaDisponible).toBe(500);
    expect(capital.gananciaSinRetirar).toBe(300);
    expect(capital.gananciaCapitalizable).toBe(capital.gananciaSinRetirar);
    expect(capital.inversionDisponible).toBe(0);

    await expect(capital.dejarGananciaEnTienda({ monto: 301 })).rejects.toThrow(
      /El monto máximo a capitalizar es \$300\.00, equivalente a la ganancia disponible/
    );
    expect(await db.capital.count()).toBe(1); // solo la inversión inicial
    expect(await db.retiros.count()).toBe(1); // solo el retiro de capital

    const r = await capital.dejarGananciaEnTienda({ monto: 300 });
    // 200 del aporte rellenan el sobregiro: la ganancia mostrada baja
    // a 200 y la inversión queda en 100 (no baja 1:1).
    expect(r.gananciaDespues).toBe(200);
    expect(capital.gananciaSinRetirar).toBe(200);
    expect(capital.inversionDisponible).toBe(100);
  });

  it('el modal y la frase usan la misma ganancia disponible mostrada', async () => {
    const capital = await sembrarCapitalSobregirado();
    const mov = useMovimientoDuenoCaja({ gastoAbierto: ref(false), gastoFormRef: ref(null) });
    expect(mov.gananciaParaDejar.value).toBe(300);
    expect(mov.gananciaParaDejar.value).toBe(capital.gananciaSinRetirar);

    mov.dejarForm.value.monto = '300';
    expect(mov.fraseDejar.value).toContain('La ganancia disponible quedará en $200.00');
    expect(mov.fraseDejar.value).toContain('la inversión aumentará a $100.00');
    expect(mov.fraseDejar.value).toContain('El efectivo en caja no cambia');

    mov.dejarForm.value.monto = '301';
    expect(mov.fraseDejar.value).toContain('El monto máximo a capitalizar es $300.00');
  });

  it('corregir el par tampoco supera la ganancia disponible mostrada sin el par', async () => {
    const capital = await sembrarCapitalSobregirado();
    const r = await capital.dejarGananciaEnTienda({ monto: 300 });

    const mov = useMovimientoDuenoCaja({ gastoAbierto: ref(false), gastoFormRef: ref(null) });
    mov.abrirCorregirDueno({
      tipo: 'dejar-ganancia',
      ids: [r.retiroId, r.aporteId],
      traspasoId: r.traspasoId,
      monto: 300,
      titulo: 'Capitalizó ganancias',
      detalle: '',
      fecha: new Date().toISOString(),
    });
    expect(mov.bloqueoCorregirDueno(301)).toContain('El monto máximo a capitalizar es $300.00');
    expect(mov.bloqueoCorregirDueno(300)).toBeNull();

    await expect(capital.corregirDejarGanancia(r.traspasoId, 301, 'Error al teclear')).rejects.toThrow(
      /El monto máximo a capitalizar es \$300\.00/
    );
  });
});

describe('top de productos sin anulados', () => {
  function ventasConAnulados() {
    const ahora = new Date().toISOString();
    const item = (productoId, nombre, cantidad, ganancia, anulado = false) => ({
      productoId,
      nombre,
      cantidad,
      precio: 10,
      costo: 10 * cantidad - ganancia,
      ganancia,
      ...(anulado ? { anulado: true } : {}),
    });
    return [
      {
        id: 'v1',
        fecha: ahora,
        total: 50,
        ganancia: 20,
        anulada: false,
        items: [item('p1', 'Pan', 2, 20), item('p1', 'Pan', 100, 999, true), item('p2', 'Leche', 3, 5)],
      },
      { id: 'v2', fecha: ahora, total: 1000, ganancia: 999, anulada: true, items: [item('p3', 'Anulado', 100, 999)] },
    ];
  }

  it('el gráfico excluye el ítem anulado de una venta viva (cantidad y margen)', () => {
    const config = useConfigStore();
    config.cfg.graficoProdPeriodo = 'mes';
    const ventas = useVentasStore();
    ventas.ventas = ventasConAnulados();

    config.cfg.graficoProdTipo = 'vendidos';
    const top = useGraficos().topProductos();
    expect(top.map((x) => x.id)).toEqual(['p2', 'p1']);
    expect(top.find((x) => x.id === 'p1').cantidad).toBe(2);

    config.cfg.graficoProdTipo = 'margen';
    const topMargen = useGraficos().topProductos();
    expect(topMargen[0].id).toBe('p1');
    expect(topMargen[0].ganancia).toBe(20);
    expect(topMargen.map((x) => x.id)).not.toContain('p3');
  });

  it('el agregado de arranque excluye el ítem anulado igual que el gráfico', async () => {
    for (const v of ventasConAnulados()) await db.ventas.put(v);
    await calcularAgregadosArranque(PERIODO_INI);
    const top = agregadosArranque.value.ventas.top.mes;
    expect(top.vendidos.map((x) => x.id)).toEqual(['p2', 'p1']);
    expect(top.vendidos.find((x) => x.id === 'p1').cantidad).toBe(2);
    expect(top.margen.find((x) => x.id === 'p1').ganancia).toBe(20);
  });
});

describe('añadir inversión: idempotencia ante apagón + reintento', () => {
  it('reintento tras guardar sin limpiar la intención no duplica la inversión', async () => {
    const capital = await cargar();
    await capital.registrarAporte({ monto: 500, nota: '' });
    const fila = (await db.capital.toArray())[0];
    // Apagón justo tras guardar, antes de limpiar el diario.
    guardarIntencion(claveIntencion('aporte'), {
      tipo: 'aporte',
      id: fila.id,
      huella: huellaDe(['aporte', 500, '', null]),
      ts: VIEJA(),
      resumen: 'la inversión de $500.00',
    });

    await capital.registrarAporte({ monto: 500, nota: '' });
    expect(await db.capital.count()).toBe(1);
    expect(leerIntencion(claveIntencion('aporte'))).toBeNull();
  });

  it('doble llamada simultánea con el mismo importe crea una sola inversión', async () => {
    const capital = await cargar();
    await Promise.all([
      capital.registrarAporte({ monto: 500, nota: 'de mi bolsillo' }),
      capital.registrarAporte({ monto: 500, nota: 'de mi bolsillo' }),
    ]);
    expect(await db.capital.count()).toBe(1);
  });

  it('una segunda inversión igual DESPUÉS de confirmar sí es otra inversión', async () => {
    const capital = await cargar();
    await capital.registrarAporte({ monto: 500, nota: '' });
    await capital.registrarAporte({ monto: 500, nota: '' });
    expect(await db.capital.count()).toBe(2);
    expect(capital.inversionDisponible).toBe(1000);
  });

  it('la reconciliación completa lo guardado y descarta lo no guardado sin registrarlo', async () => {
    const capital = await cargar();
    await capital.registrarAporte({ monto: 500, nota: '' });
    const fila = (await db.capital.toArray())[0];
    guardarIntencion(claveIntencion('aporte'), {
      tipo: 'aporte',
      id: fila.id,
      huella: huellaDe(['aporte', 500, '', null]),
      ts: VIEJA(),
      resumen: 'la inversión de $500.00',
    });
    let r = await reconciliarIntenciones();
    expect(r.completadas.map((x) => x.tipo)).toEqual(['aporte']);
    expect(await db.capital.count()).toBe(1);

    guardarIntencion(claveIntencion('aporte'), {
      tipo: 'aporte',
      id: 'k-no-quedo',
      huella: huellaDe(['aporte', 700, '', null]),
      ts: VIEJA(),
      resumen: 'la inversión de $700.00',
    });
    r = await reconciliarIntenciones();
    expect(r.descartadas.map((x) => x.tipo)).toEqual(['aporte']);
    expect(await db.capital.count()).toBe(1); // no se registra a ciegas
  });
});

describe('capitalizar ganancias: idempotencia ante apagón + reintento', () => {
  async function sembrarGanancia(ganancia = 500) {
    await db.ventas.put({
      id: 'v1',
      fecha: '2026-10-03T10:00:00.000Z',
      total: ganancia,
      ganancia,
      anulada: false,
      items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: ganancia, costo: 0, ganancia }],
    });
    return cargar();
  }

  it('reintento tras guardar sin limpiar la intención no duplica el par', async () => {
    const capital = await sembrarGanancia();
    const r1 = await capital.dejarGananciaEnTienda({ monto: 200, nota: '' });
    guardarIntencion(claveIntencion('capitalizar'), {
      tipo: 'capitalizar',
      id: r1.traspasoId,
      huella: huellaDe(['capitalizar', 200, '']),
      ts: VIEJA(),
      resumen: 'la capitalización de ganancias de $200.00',
    });

    const r2 = await capital.dejarGananciaEnTienda({ monto: 200, nota: '' });
    expect(r2.yaEstaba).toBe(true);
    expect(r2.traspasoId).toBe(r1.traspasoId);
    expect(await db.capital.count()).toBe(1);
    expect(await db.retiros.count()).toBe(1);
    expect(capital.gananciaSinRetirar).toBe(300);
    expect(leerIntencion(claveIntencion('capitalizar'))).toBeNull();
  });

  it('doble llamada simultánea crea un solo par y ambas confirman el mismo', async () => {
    const capital = await sembrarGanancia();
    const [r1, r2] = await Promise.all([
      capital.dejarGananciaEnTienda({ monto: 200 }),
      capital.dejarGananciaEnTienda({ monto: 200 }),
    ]);
    expect(r2.traspasoId).toBe(r1.traspasoId);
    expect(await db.capital.count()).toBe(1);
    expect(await db.retiros.count()).toBe(1);
  });

  it('doble llamada simultánea por TODA la ganancia: un solo par, sin rebote', async () => {
    const capital = await sembrarGanancia(200);
    const [r1, r2] = await Promise.all([
      capital.dejarGananciaEnTienda({ monto: 200 }),
      capital.dejarGananciaEnTienda({ monto: 200 }),
    ]);
    expect(r2.traspasoId).toBe(r1.traspasoId);
    expect(await db.capital.count()).toBe(1);
    expect(await db.retiros.count()).toBe(1);
    expect(capital.gananciaSinRetirar).toBe(0);
  });

  it('capitalizar otra vez el mismo importe DESPUÉS de confirmar sí es otra capitalización', async () => {
    const capital = await sembrarGanancia();
    await capital.dejarGananciaEnTienda({ monto: 200 });
    await capital.dejarGananciaEnTienda({ monto: 200 });
    expect(await db.capital.count()).toBe(2);
    expect(await db.retiros.count()).toBe(2);
    expect(capital.gananciaSinRetirar).toBe(100);
  });

  it('un rechazo por máximo no deja intención viva que bloquee el reintento corregido', async () => {
    const capital = await sembrarGanancia(100);
    await expect(capital.dejarGananciaEnTienda({ monto: 101 })).rejects.toThrow(/El monto máximo a capitalizar es/);
    expect(leerIntencion(claveIntencion('capitalizar'))).toBeNull();
    await capital.dejarGananciaEnTienda({ monto: 100 });
    expect(await db.capital.count()).toBe(1);
  });

  it('la reconciliación completa lo guardado y descarta lo no guardado sin registrarlo', async () => {
    const capital = await sembrarGanancia();
    const r1 = await capital.dejarGananciaEnTienda({ monto: 200 });
    guardarIntencion(claveIntencion('capitalizar'), {
      tipo: 'capitalizar',
      id: r1.traspasoId,
      huella: huellaDe(['capitalizar', 200, '']),
      ts: VIEJA(),
      resumen: 'la capitalización de ganancias de $200.00',
    });
    let r = await reconciliarIntenciones();
    expect(r.completadas.map((x) => x.tipo)).toEqual(['capitalizar']);

    guardarIntencion(claveIntencion('capitalizar'), {
      tipo: 'capitalizar',
      id: 'trasp-no-quedo',
      huella: huellaDe(['capitalizar', 200, '']),
      ts: VIEJA(),
      resumen: 'la capitalización de ganancias de $200.00',
    });
    r = await reconciliarIntenciones();
    expect(r.descartadas.map((x) => x.tipo)).toEqual(['capitalizar']);
    expect(await db.capital.count()).toBe(1);
    expect(await db.retiros.count()).toBe(1);
  });
});
