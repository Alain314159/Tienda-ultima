/**
 * ADR-0016 (sin socios, decisión de Alain 2026-12-22): la superficie
 * diaria ya no tiene bloque de socios/reparto ni selectores de socio;
 * capital/retiros/distribuciones se muestran como UN solo concepto,
 * «movimiento del dueño» (meter dinero / sacar dinero).
 *
 * El modelo NO cambia (tablas socios/distribuciones/capital/retiros y
 * su sync quedan igual): estos tests demuestran que con datos viejos
 * de socios (aportes iniciales, aportes con socio, retiros de
 * ganancia/capital, un reparto con sus distribuciones) los totales de
 * caja y del historial son exactamente los de antes, y que meter/sacar
 * escribe filas que la versión anterior ya entiende.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { useCapitalStore, dividirSalidaDueno } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useHistorialCaja } from '../src/views/caja/useHistorialCaja';
import { saldoCajaDe, saldoCajaFresco } from '../src/services/saldoCaja';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';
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
  'pasivos',
  'auditorias',
  'config',
  'cambios',
  'descartes',
  'syncMeta',
];

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function cargarTodo() {
  await Promise.all([
    useCapitalStore().cargarCapital(),
    useCapitalStore().cargarRetiros(),
    useSociosStore().cargarSocios(),
    useSociosStore().cargarDistribuciones(),
    useVentasStore().cargarVentas(),
    useComprasStore().cargarCompras(),
    useGastosStore().cargarGastos(),
    useCajaStore().cargarMovCaja(),
    useCierresStore().cargarCierres(),
  ]);
}

/**
 * Datos viejos con socios. Totales «de antes» (a mano):
 * - aportesTotal = capital sin fila inicial (200+150+100) + socios
 *   activos (500+300) = 1250; capitalTotal = 1000 + 1250 = 2250.
 * - retiros: total 400 (ganancia 120+200 del reparto, capital 80).
 * - caja = 1000 + 1250 + 900 (venta efectivo) - 400 (compra) - 400 = 2350.
 * - ganancia acumulada = 600 - 50 (gasto) = 550; ganancia disponible
 *   550-320 = 230; capital disponible 2250-80 = 2170; el dueño puede
 *   sacar 2400 en total, pero en caja hay 2350.
 * - historial: 3 socios (+1799, el inactivo también está), 4 capital
 *   (+1450, incluida la fila del dinero inicial), 3 retiros (-400),
 *   2 distribuciones (+200) y 1 gasto (-50): suma con signo 2999.
 */
async function sembrarDatosViejos() {
  await db.config.put({ key: 'cfg', value: { capitalInicial: 1000, periodoInicio: PERIODO_INI } });
  const config = useConfigStore();
  config.cfg.capitalInicial = 1000;
  config.cfg.periodoInicio = PERIODO_INI;
  await db.socios.bulkPut([
    { id: 'so1', nombre: 'Ana', porcentaje: 60, aporte: 500, fecha: '2026-09-02T10:00:00.000Z', activo: true },
    { id: 'so2', nombre: 'Luis', porcentaje: 40, aporte: 300, fecha: '2026-09-02T11:00:00.000Z', activo: true },
    { id: 'so3', nombre: 'Inactivo', porcentaje: 0, aporte: 999, fecha: '2026-09-02T12:00:00.000Z', activo: false },
  ]);
  await db.capital.bulkPut([
    {
      id: 'capital-inicial',
      fecha: '2026-09-01T10:00:00.000Z',
      monto: 1000,
      nota: 'Capital inicial',
      socioId: null,
      tipo: 'inicial',
    },
    { id: 'k1', fecha: '2026-09-03T10:00:00.000Z', monto: 200, nota: 'extra de Ana', socioId: 'so1' },
    { id: 'k2', fecha: '2026-09-04T10:00:00.000Z', monto: 150, nota: '', socioId: null },
    {
      id: 'k3',
      fecha: '2026-09-05T10:00:00.000Z',
      monto: 100,
      nota: 'Aporte conservado (socio eliminado): Viejo',
      socioId: 'soX',
      socioEliminado: true,
    },
  ]);
  await db.retiros.bulkPut([
    {
      id: 'r1',
      fecha: '2026-10-03T10:00:00.000Z',
      monto: 120,
      concepto: 'Gasto personal',
      tipoRetiro: 'ganancia',
      socioId: 'so1',
    },
    {
      id: 'r2',
      fecha: '2026-10-04T10:00:00.000Z',
      monto: 80,
      concepto: 'Devolver parte',
      tipoRetiro: 'capital',
      socioId: null,
    },
    {
      id: 'r3',
      fecha: '2026-10-05T10:00:00.000Z',
      monto: 200,
      concepto: 'Reparto a socios: Octubre',
      socios: [
        { socioId: 'so1', nombre: 'Ana', monto: 120 },
        { socioId: 'so2', nombre: 'Luis', monto: 80 },
      ],
    },
  ]);
  await db.distribuciones.bulkPut([
    {
      id: 'd1',
      fecha: '2026-10-05T10:00:00.000Z',
      socioId: 'so1',
      socioNombre: 'Ana',
      montoTotal: 200,
      monto: 120,
      porcentaje: 60,
      concepto: 'Octubre',
    },
    {
      id: 'd2',
      fecha: '2026-10-05T10:00:00.000Z',
      socioId: 'so2',
      socioNombre: 'Luis',
      montoTotal: 200,
      monto: 80,
      porcentaje: 40,
      concepto: 'Octubre',
    },
  ]);
  await db.ventas.put({
    id: 'v1',
    fecha: '2026-10-06T12:00:00.000Z',
    metodoPago: 'efectivo',
    items: [
      {
        productoId: 'px',
        nombre: 'X',
        cantidad: 1,
        unidad: '',
        precio: 900,
        costo: 300,
        ganancia: 600,
        lotesUsados: [],
      },
    ],
    total: 900,
    ganancia: 600,
    anulada: false,
  });
  await db.compras.put({
    id: 'c1',
    fecha: '2026-10-07T12:00:00.000Z',
    productoId: 'px',
    productoNombre: 'X',
    cantidad: 1,
    costo: 400,
    total: 400,
    anulada: false,
  });
  await db.gastos.put({
    id: 'g1',
    fecha: '2026-10-08T10:00:00.000Z',
    categoria: 'Luz',
    concepto: 'Recibo',
    monto: 50,
    saleDeCaja: true,
    movId: null,
  });
  await cargarTodo();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await Promise.all(TABLAS.map((t) => db.table(t).clear()));
  const config = useConfigStore();
  config.cfg.periodoInicio = PERIODO_INI;
  config.cfg.capitalInicial = 0;
});

describe('sin socios: totales con datos viejos, antes y después', () => {
  it('caja, disponible e historial suman igual que con la superficie de socios', async () => {
    await sembrarDatosViejos();
    const capital = useCapitalStore();

    expect(capital.aportesTotal).toBe(1250);
    expect(capital.capitalTotal).toBe(2250);
    expect(capital.retirosTotal).toBe(400);
    expect(capital.retirosGananciaTotal).toBe(320);
    expect(capital.retirosCapitalTotal).toBe(80);
    expect(capital.gananciaDisponible).toBe(230);
    expect(capital.capitalDisponible).toBe(2170);
    expect(capital.disponibleDueno).toBe(2400);
    expect(useSociosStore().totalDistribuido).toBe(200);

    // Caja por las tres vías: store, fórmula pura y datos frescos.
    expect(useCajaStore().saldoCaja).toBe(2350);
    expect(await saldoCajaFresco()).toBe(2350);
    expect(
      saldoCajaDe({
        capitalInicial: 1000,
        capital: await db.capital.toArray(),
        socios: await db.socios.toArray(),
        ventas: await db.ventas.toArray(),
        compras: await db.compras.toArray(),
        retiros: await db.retiros.toArray(),
        movCaja: [],
      })
    ).toBe(2350);

    // Historial: ninguna fila vieja se pierde y la suma con signo es la
    // de antes; el tipo visible ya es uno solo.
    const { historialUnico, filtroTipo, historialFiltrado } = useHistorialCaja();
    const items = historialUnico.value;
    expect(items).toHaveLength(13);
    // Oleada 2: el reparto viejo va con signo neutro (ya salió como
    // Sacó dinero): la suma con signo ya no lo cuenta dos veces.
    expect(
      items.reduce((s, fila) => s + (fila.signo === '-' ? -fila.monto : fila.signo === '+' ? fila.monto : 0), 0)
    ).toBe(2799);
    expect(new Set(items.map((fila) => fila.tipo))).toEqual(new Set(['Movimiento del dueño', 'Gasto']));
    // El registro histórico conserva el nombre guardado en el detalle.
    expect(items.some((fila) => fila.detalle.includes('Ana'))).toBe(true);
    expect(items.filter((fila) => fila.titulo === 'Reparto anterior (ya registrado como retiro)')).toHaveLength(2);
    filtroTipo.value = 'Movimiento del dueño';
    expect(historialFiltrado.value).toHaveLength(12);
    filtroTipo.value = 'Gasto';
    expect(historialFiltrado.value).toHaveLength(1);
  });

  it('la superficie de Caja no tiene socios ni reparto, y sí meter/sacar', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarDatosViejos();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await esperar(() => w.text().includes('Movimiento del dueño'));

    const texto = w.text();
    expect(texto).not.toContain('Agregar socio');
    expect(texto).not.toContain('Socios activos');
    expect(texto).not.toContain('Repartir ganancia');
    expect(texto).not.toContain('Buscar socio');
    expect(texto).not.toContain('Aportes sin asignar');
    expect(w.find('#retiro-socio').exists()).toBe(false);
    expect(w.find('#aporte-socio').exists()).toBe(false);
    expect(w.find('#migrar-socio').exists()).toBe(false);
    expect(texto).toContain('Añadir inversión');
    expect(texto).toContain('Retirar ganancias');
    expect(texto).toContain('Retirar inversión');
    // Puedes sacar ahora = menor entre disponible (2400) y caja (2350).
    expect(texto).toContain('Inversión: $2,170.00 · Ganancia disponible: $230.00');
    w.unmount();
  });
});

describe('sin socios: meter y sacar dinero', () => {
  it('meter por la pantalla escribe capital sin socio y sube la caja', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarDatosViejos();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const meter = w.findAll('button').filter((b) => b.text().includes('Añadir inversión'))[0];
    await meter.trigger('click');
    await flushPromises();
    await w.find('#meter-monto').setValue('100');
    await w.find('#meter-nota').setValue('de mi bolsillo');
    const confirmar = w.findAll('.modal button').filter((b) => b.text().trim() === 'Añadir inversión')[0];
    await confirmar.trigger('click');
    await esperar(() => useCapitalStore().aportesTotal === 1350);

    const filas = await db.capital.toArray();
    const nueva = filas.find((f) => f.nota === 'de mi bolsillo');
    expect(nueva).toBeTruthy();
    expect(nueva.monto).toBe(100);
    expect(nueva.socioId ?? null).toBeNull();
    expect(await saldoCajaFresco()).toBe(2450);
    w.unmount();
  });

  it('retirar inversión no toca la ganancia: una sola fila de capital', async () => {
    await sembrarDatosViejos();
    const capital = useCapitalStore();
    // Sacos: ganancia 230 + inversión 2170. Retirar 300 de inversión.
    const r = await capital.registrarSalidaDueno({ monto: 300, concepto: 'para mí', saco: 'inversion' });
    expect(r.filas).toBe(1);
    const nuevas = (await db.retiros.toArray()).filter((x) => x.concepto === 'para mí');
    expect(nuevas).toHaveLength(1);
    expect(nuevas[0].tipoRetiro).toBe('capital');
    expect(nuevas[0].monto).toBe(300);
    expect(capital.gananciaSinRetirar).toBe(230);
    expect(capital.inversionDisponible).toBe(1870);
    expect(await saldoCajaFresco()).toBe(2050);
    // Ninguna fila vieja se tocó.
    expect(await db.socios.count()).toBe(3);
    expect(await db.distribuciones.count()).toBe(2);
  });

  it('sacar sin ganancia sale del capital; con pérdida, el tope es la suma', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 0, periodoInicio: PERIODO_INI } });
    await db.capital.put({ id: 'k1', fecha: '2026-09-03T10:00:00.000Z', monto: 500, nota: '', socioId: null });
    await db.cierres.put({ id: 'ci1', periodo: 'anterior', ganancia: -100, fechaCierre: '2026-08-31T00:00:00.000Z' });
    await cargarTodo();
    const capital = useCapitalStore();
    // Ganancia disponible -100, capital disponible 500: puede sacar 400.
    expect(capital.disponibleDueno).toBe(400);
    expect(capital.inversionDisponible).toBe(400);
    // De ganancia no hay nada (pérdida); de inversión quedan 400
    // (500 puestos menos 100 de pérdida, ronda 2: el saco no promete
    // los 500 enteros).
    await expect(capital.registrarSalidaDueno({ monto: 1, concepto: 'x', saco: 'ganancia' })).rejects.toThrow(
      /El retiro máximo de la (?:inversión|ganancia disponible) es \$0\.00/
    );
    expect(await db.retiros.count()).toBe(0);
    const r = await capital.registrarSalidaDueno({ monto: 400, concepto: 'todo lo mío', saco: 'inversion' });
    expect(r.filas).toBe(1);
    const fila = (await db.retiros.toArray())[0];
    expect(fila.tipoRetiro).toBe('capital');
    expect(fila.monto).toBe(400);
    expect(capital.perdidaInversion).toBe(100);
    expect(capital.inversionDisponible).toBe(0);
  });

  it('sacar más que el efectivo en caja se rechaza sin escribir', async () => {
    await sembrarDatosViejos();
    const capital = useCapitalStore();
    // Disponible 2400 pero en caja hay 2350.
    // Inversión 2170 pero en caja 2350: el saco manda.
    await expect(capital.registrarSalidaDueno({ monto: 2400, concepto: 'x', saco: 'inversion' })).rejects.toThrow(
      /El retiro máximo de la (?:inversión|ganancia disponible) es \$2,170\.00/
    );
    expect(await db.retiros.count()).toBe(3);
    await expect(capital.registrarSalidaDueno({ monto: 10, concepto: '', saco: 'ganancia' })).rejects.toThrow(
      'Concepto obligatorio'
    );
    await expect(capital.registrarSalidaDueno({ monto: '1e999', concepto: 'x', saco: 'ganancia' })).rejects.toThrow(
      'Monto inválido'
    );
    await expect(capital.registrarSalidaDueno({ monto: 10, concepto: 'x' })).rejects.toThrow(
      'Elige si retiras ganancias o inversión'
    );
  });

  it('dividirSalidaDueno: casos borde', () => {
    expect(dividirSalidaDueno(300, 230, 2170)).toEqual({ deGanancia: 230, deCapital: 70, disponible: 2400 });
    expect(dividirSalidaDueno(800, -200, 1000)).toEqual({ deGanancia: 0, deCapital: 800, disponible: 800 });
    expect(dividirSalidaDueno(400, 500, -100)).toEqual({ deGanancia: 400, deCapital: 0, disponible: 400 });
    expect(dividirSalidaDueno(401, 500, -100)).toBeNull();
    expect(dividirSalidaDueno(10, -50, -50)).toBeNull();
  });
});

describe('sin socios: compatibilidad con la versión anterior', () => {
  it('las tablas viejas siguen viajando por sync', () => {
    for (const t of ['capital', 'retiros', 'socios', 'distribuciones']) {
      expect(TABLAS_SINCRONIZABLES).toContain(t);
    }
  });

  it('filas viejas de socio/distribución y filas nuevas de meter/sacar pasan la validación remota', () => {
    const fila = (tabla, datos) => ({ tabla, id: datos.id, ts: Date.now(), dispositivo: 'otro-telefono', datos });
    // Lo que un teléfono en la versión anterior puede mandar durante la OTA.
    expect(
      validarFilaRemota(
        fila('socios', {
          id: 'so9',
          nombre: 'Ana',
          porcentaje: 60,
          aporte: 500,
          fecha: '2026-09-02T10:00:00.000Z',
          activo: true,
        })
      )
    ).toBeNull();
    expect(
      validarFilaRemota(
        fila('distribuciones', {
          id: 'd9',
          fecha: '2026-10-05T10:00:00.000Z',
          socioId: 'so9',
          socioNombre: 'Ana',
          montoTotal: 200,
          monto: 120,
          porcentaje: 60,
          concepto: 'Octubre',
        })
      )
    ).toBeNull();
    expect(
      validarFilaRemota(
        fila('capital', {
          id: 'k9',
          fecha: '2026-09-03T10:00:00.000Z',
          monto: 200,
          nota: 'extra',
          socioId: 'so9',
        })
      )
    ).toBeNull();
    // Lo que esta versión escribe al meter/sacar: la validación de la
    // versión anterior es esta misma y las acepta igual.
    expect(
      validarFilaRemota(
        fila('capital', {
          id: 'k10',
          fecha: '2026-10-09T10:00:00.000Z',
          monto: 100,
          nota: '',
          socioId: null,
        })
      )
    ).toBeNull();
    expect(
      validarFilaRemota(
        fila('retiros', {
          id: 'r9',
          fecha: '2026-10-09T10:00:00.000Z',
          monto: 230,
          concepto: 'para mí',
          tipoRetiro: 'ganancia',
          socioId: null,
        })
      )
    ).toBeNull();
    expect(
      validarFilaRemota(
        fila('retiros', {
          id: 'r10',
          fecha: '2026-10-09T10:00:00.000Z',
          monto: 70,
          concepto: 'para mí',
          tipoRetiro: 'capital',
          socioId: null,
        })
      )
    ).toBeNull();
  });
});
