/**
 * Tests de CajaView + useCapitalStore tras ADR-0016 (sin socios,
 * 2026-12-22): la superficie es «movimiento del dueño» (meter/sacar
 * dinero, sin bloque de socios ni reparto). El modelo de socios sigue
 * existiendo por compatibilidad (otro teléfono en la versión anterior,
 * respaldos viejos): sus tests de store (reparto, eliminar socio) se
 * quedan como tests de modelo, no de superficie.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useSociosStore, calcularMontosReparto } from '../src/stores/useSociosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';

async function montar() {
  const wrapper = mount(CajaView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function cargarCapital() {
  const c = useCapitalStore();
  const s = useSociosStore();
  await Promise.all([c.cargarCapital(), s.cargarSocios(), s.cargarDistribuciones(), c.cargarRetiros()]);
}

async function clickBoton(w, texto) {
  const btn = w.findAll('button').filter((b) => b.text().includes(texto));
  expect(btn.length).toBeGreaterThan(0);
  await btn[0].trigger('click');
  await flushPromises();
}

/** Click por texto EXACTO dentro del modal abierto. */
async function clickEnModal(w, textoExacto) {
  const btn = w.findAll('.modal button').filter((b) => b.text().trim() === textoExacto);
  expect(btn.length).toBeGreaterThan(0);
  await btn[0].trigger('click');
  await flushPromises();
}

/** Siembra ganancia del período (base de gananciaDisponible). */
async function sembrarGanancia(ganancia) {
  await db.ventas.put({
    id: 'vg1',
    fecha: '2026-10-05T12:00:00.000Z',
    items: [
      { productoId: 'px', nombre: 'X', cantidad: 1, unidad: '', precio: ganancia, costo: 0, ganancia, lotesUsados: [] },
    ],
    total: ganancia,
    ganancia,
    anulada: false,
  });
  await useVentasStore().cargarVentas();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  // Limpieza TOTAL (6.1): antes solo se limpiaban 8 tablas y las filas
  // que quedaban (cambios, descartes, syncMeta, pasivos, auditorias…)
  // contaminaban los conteos según el orden de ejecución.
  await Promise.all(
    [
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
    ].map((t) => db.table(t).clear())
  );
  const config = useConfigStore();
  config.cfg.periodoInicio = PERIODO_INI;
  config.cfg.capitalInicial = 1000;
  await cargarCapital();
});

describe('modelo de socios (compatibilidad): eliminar socio', () => {
  it('eliminar socio CON aporte: caja intacta, aporte materializado como capital', async () => {
    await db.socios.put({ id: 'so1', nombre: 'Yuliet', porcentaje: 100, aporte: 500, activo: true });
    await db.distribuciones.put({
      id: 'd1',
      fecha: '2026-10-01T10:00:00.000Z',
      socioId: 'so1',
      socioNombre: 'Yuliet',
      montoTotal: 100,
      monto: 100,
      porcentaje: 100,
      concepto: 'Reparto previo',
    });
    await cargarCapital();
    await useSociosStore().eliminarSocio('so1');

    expect(await db.socios.count()).toBe(0);
    // El aporte quedó materializado como movimiento de capital (caja intacta)
    const caps = await db.capital.toArray();
    expect(caps.length).toBe(1);
    expect(caps[0].monto).toBe(500);
    expect(caps[0].nota).toBeTruthy();
    expect(useCapitalStore().aportesTotal).toBe(500);
    // La distribución previa se conserva
    expect(await db.distribuciones.count()).toBe(1);
  });
});

// ============================================================
// REPARTO DE GANANCIA (modelo: lo puede hacer un teléfono en la
// versión anterior; esta versión lo cuenta igual)
// ============================================================
describe('modelo de socios (compatibilidad): reparto de ganancia', () => {
  beforeEach(async () => {
    await db.socios.bulkPut([
      { id: 'so1', nombre: 'Yuliet', porcentaje: 75, aporte: 500, activo: true },
      { id: 'so2', nombre: 'Eliezer', porcentaje: 25, aporte: 200, activo: true },
    ]);
    await sembrarGanancia(1000);
    await cargarCapital();
  });

  it('reparto feliz: distribuciones exactas, retiro espejo, disponible baja', async () => {
    await useSociosStore().registrarReparto(200, 'Octubre');
    await cargarCapital();

    const dists = await db.distribuciones.toArray();
    const porYuliet = dists.find((d) => d.socioId === 'so1');
    const porEliezer = dists.find((d) => d.socioId === 'so2');
    expect(porYuliet.monto).toBe(150);
    expect(porEliezer.monto).toBe(50);
    expect(porYuliet.concepto).toBe('Octubre');

    // El retiro espejo baja la ganancia disponible
    const retiros = await db.retiros.toArray();
    expect(retiros.length).toBe(1);
    expect(retiros[0].monto).toBe(200);
    expect(retiros[0].concepto).toContain('Reparto a socios');
    expect(useCapitalStore().gananciaDisponible).toBe(800);
  });

  it('validaciones del reparto: monto, disponible y porcentajes', async () => {
    await expect(useSociosStore().registrarReparto(0, 'x')).rejects.toThrow('Monto inválido');
    await expect(useSociosStore().registrarReparto(5000, 'x')).rejects.toThrow(/Solo puedes sacar ahora/);
    expect(await db.distribuciones.count()).toBe(0);

    // Porcentajes que no suman 100
    await db.socios.put({ id: 'so2', nombre: 'Eliezer', porcentaje: 30, aporte: 200, activo: true });
    await expect(useSociosStore().registrarReparto(100, 'x')).rejects.toThrow('deben sumar 100%');
    expect(await db.distribuciones.count()).toBe(0);
  });

  it('con PIN activo, sacar dinero pide el PIN antes de tocar la BD', async () => {
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    config.cfg.pin = '1234';

    const w = await montar();
    await clickBoton(w, 'Sacar dinero');
    await w.find('input[placeholder="Monto a sacar"]').setValue('100');
    await w.find('input[placeholder="Concepto (obligatorio)"]').setValue('para mí');
    await w.find('.modal .btn.bad').trigger('click');
    await flushPromises();

    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(true);
    expect(await db.retiros.count()).toBe(0);
    ui.cancelPrompt();
    await flushPromises();
    expect(await db.retiros.count()).toBe(0);
    w.unmount();
  });
});

// ============================================================
// SACAR Y METER DINERO (modales)
// ============================================================
describe('CajaView: sacar y meter dinero', () => {
  beforeEach(async () => {
    await db.socios.put({ id: 'so1', nombre: 'Yuliet', porcentaje: 100, aporte: 500, activo: true });
    await sembrarGanancia(1000);
    await cargarCapital();
  });

  it('sacar dinero por el modal: valida, registra y cierra', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    const w = await montar();
    await clickBoton(w, 'Sacar dinero');

    // Sin selector ganancia/capital ni de socio: un solo disponible.
    expect(w.text()).toContain('Puedes sacar ahora');
    expect(w.find('.modal select').exists()).toBe(false);

    // Sin concepto: rechazado (el botón confirmar vive DENTRO del modal:
    // el que abre el modal también dice "Retirar" y hay que desambiguar)
    await w.find('input[placeholder="Monto a sacar"]').setValue('100');
    await w.find('.modal .btn.bad').trigger('click');
    await flushPromises();
    // Oleada 1 textos: el error sale por el contrato (qué pasó + causa).
    expect(errSpy).toHaveBeenCalledWith('No se pudo sacar el dinero: concepto obligatorio.', expect.anything());
    expect(await db.retiros.count()).toBe(0);

    // Excede lo que puede sacar: rechazado
    await w.find('input[placeholder="Concepto (obligatorio)"]').setValue('Gasto personal');
    await w.find('input[placeholder="Monto a sacar"]').setValue('5000');
    await w.find('.modal .btn.bad').trigger('click');
    // El máximo se valida contra la caja fresca (asíncrono).
    await esperar(() => errSpy.mock.calls.length === 2);
    expect(errSpy).toHaveBeenCalledTimes(2);
    expect(await db.retiros.count()).toBe(0);

    // Monto válido
    await w.find('input[placeholder="Monto a sacar"]').setValue('300');
    await w.find('.modal .btn.bad').trigger('click');
    await esperar(() => useCapitalStore().retiros.length === 1);

    const r = (await db.retiros.toArray())[0];
    expect(r.monto).toBe(300);
    expect(r.tipoRetiro).toBe('ganancia');
    expect(useCapitalStore().gananciaDisponible).toBe(700);
    expect(useUIStore().retiroAbierto).toBe(false);
    // Historial de capital lo muestra en negativo (render tras el reload)
    await esperar(() => w.text().includes('-$300.00'));
    w.unmount();
  });

  it('sacar más que la ganancia sale también del dinero metido, sin elegir', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    await clickBoton(w, 'Sacar dinero');
    await w.find('input[placeholder="Monto a sacar"]').setValue('1200');
    await w.find('input[placeholder="Concepto (obligatorio)"]').setValue('para mí');
    await w.find('.modal .btn.bad').trigger('click');
    await esperar(() => useCapitalStore().retiros.length === 2);
    const porTipo = Object.fromEntries((await db.retiros.toArray()).map((r) => [r.tipoRetiro, r.monto]));
    expect(porTipo).toEqual({ ganancia: 1000, capital: 200 });
    w.unmount();
  });

  it('meter dinero no pide socio y queda sin asignar', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    await clickBoton(w, 'Meter dinero');

    await w.find('input[placeholder="Monto a meter"]').setValue('250');
    await w.find('.modal input[placeholder="Nota (opcional)"]').setValue('inyección extra');
    expect(w.find('.modal select').exists()).toBe(false);
    await clickEnModal(w, 'Meter dinero');
    await esperar(() => useCapitalStore().capital.length === 1);

    const cap = (await db.capital.toArray())[0];
    expect(cap.monto).toBe(250);
    expect(cap.socioId ?? null).toBeNull();
    expect(cap.nota).toBe('inyección extra');
    expect(useUIStore().aporteAbierto).toBe(false);
    w.unmount();
  });

  it('meter con monto Infinity rechazado sin escribir', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    const w = await montar();
    await clickBoton(w, 'Meter dinero');
    await w.find('input[placeholder="Monto a meter"]').setValue('1e999');
    await clickEnModal(w, 'Meter dinero');
    expect(errSpy).toHaveBeenCalled();
    expect(await db.capital.count()).toBe(0);
    expect(useUIStore().aporteAbierto).toBe(true); // modal sigue abierto
    w.unmount();
  });

  it('cancelar sacar y meter no escribe nada', async () => {
    const w = await montar();
    await clickBoton(w, 'Sacar dinero');
    await w.find('input[placeholder="Monto a sacar"]').setValue('100');
    await clickEnModal(w, 'Cancelar');
    expect(useUIStore().retiroAbierto).toBe(false);

    await clickBoton(w, 'Meter dinero');
    await w.find('input[placeholder="Monto a meter"]').setValue('100');
    await clickEnModal(w, 'Cancelar');
    expect(useUIStore().aporteAbierto).toBe(false);
    expect(await db.retiros.count()).toBe(0);
    expect(await db.capital.count()).toBe(0);
    w.unmount();
  });
});

// ============================================================
// Puedes sacar ahora y por cobrar a clientes
// ============================================================
describe('CajaView: puedes sacar ahora y por cobrar', () => {
  it('con un fiado pendiente, el por cobrar se muestra junto a lo que puede sacar', async () => {
    await db.socios.put({ id: 'so1', nombre: 'Yuliet', porcentaje: 100, aporte: 0, activo: true });
    await sembrarGanancia(1000);
    await db.fiados.put({
      id: 'f1',
      ventaId: 'vg1',
      cliente: 'Ana',
      total: 400,
      abonado: 100,
      saldoPendiente: 300,
      fechaVenta: '2026-10-05T12:00:00.000Z',
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [],
      actualizadoEn: Date.now(),
    });
    await cargarCapital();

    const w = await montar();
    await esperar(() => w.text().includes('Por cobrar a clientes'));
    // Disponible del dueño 2000 (ganancia 1000 + dinero metido 1000) y
    // en caja 2000: puede sacar 2000; deben 300 los clientes.
    expect(w.text()).toContain('Puedes sacar ahora: $2,000.00');
    expect(w.text()).toContain('Por cobrar a clientes $300.00');
    w.unmount();
  });

  it('sin fiados pendientes, el por cobrar es cero', async () => {
    await db.socios.put({ id: 'so1', nombre: 'Yuliet', porcentaje: 100, aporte: 0, activo: true });
    await sembrarGanancia(1000);
    await cargarCapital();

    const w = await montar();
    await esperar(() => w.text().includes('Por cobrar a clientes'));
    expect(w.text()).toContain('Por cobrar a clientes $0.00');
    w.unmount();
  });

  it('el porCobrar es el total vivo: un fiado pagado ya no cuenta aunque el cierre guarde su foto', async () => {
    // FIX-A (R1 E-NUEVO-3): la foto de porCobrar guardada en el cierre
    // quedaba obsoleta — un abono a un fiado de período cerrado no la
    // bajaba y el «por cobrar» no bajaba nunca. Ahora vale el total
    // vivo de fiados pendientes (totalPorCobrar).
    // Cierre con porCobrar 200 guardado; el fiado ya se pagó después
    // (el vivo es 0): el desglose usa el vivo, no el snapshot.
    await db.cierres.put({
      id: 'c1',
      periodo: 'Sep 2026',
      periodoInicio: '2026-09-01T00:00:00.000Z',
      periodoFin: '2026-10-01T00:00:00.000Z',
      fechaCierre: '2026-10-01T20:00:00.000Z',
      ganancia: 500,
      porCobrar: 200,
    });
    await db.socios.put({ id: 'so1', nombre: 'Yuliet', porcentaje: 100, aporte: 0, activo: true });
    await sembrarGanancia(1000);
    await cargarCapital();

    const w = await montar();
    await esperar(() => w.text().includes('Por cobrar a clientes'));
    // Por cobrar 0 (vivo, no la foto del cierre).
    expect(w.text()).toContain('Por cobrar a clientes $0.00');
    w.unmount();
  });
});

// ============================================================
// P3 — el cálculo del reparto aplica el residuo (modelo)
// ============================================================
describe('calcularMontosReparto (HITO 3, P3)', () => {
  it('la suma repartida es exactamente el monto, con residuo al mayor porcentaje', () => {
    const socios = [
      { id: 'a', porcentaje: 33.33 },
      { id: 'b', porcentaje: 33.33 },
      { id: 'c', porcentaje: 33.34 },
    ];
    // 0.1 no se divide exacto a 4 decimales: 0.0333 × 3 = 0.0999.
    const montos = calcularMontosReparto(0.1, socios);
    expect(montos.map((x) => x.monto)).toEqual([0.0333, 0.0333, 0.0334]);
    expect(montos.reduce((s, x) => s + x.monto, 0)).toBeCloseTo(0.1, 10);

    // Caso sin residuo: no se toca nada.
    expect(
      calcularMontosReparto(200, [
        { id: 'a', porcentaje: 75 },
        { id: 'b', porcentaje: 25 },
      ])
    ).toEqual([
      { socioId: 'a', monto: 150 },
      { socioId: 'b', monto: 50 },
    ]);

    // Empate en el mayor porcentaje: el residuo va al último.
    const empate = calcularMontosReparto(0.1, [
      { id: 'a', porcentaje: 50 },
      { id: 'b', porcentaje: 50 },
    ]);
    expect(empate.map((x) => x.monto)).toEqual([0.05, 0.05]);
  });
});

// ============================================================
// HITO 3: P17/E12 — historial único con retiros en negativo
// ============================================================
describe('CajaView (HITO 3, P17/E12): historial único', () => {
  it('un solo historial con insignia de tipo; retiros en negativo; sin historiales separados', async () => {
    await db.socios.put({ id: 'so1', nombre: 'Yuliet', porcentaje: 100, aporte: 500, activo: true });
    await db.capital.put({ id: 'k1', fecha: '2026-10-02T10:00:00.000Z', monto: 250, nota: 'extra', socioId: 'so1' });
    await db.retiros.put({
      id: 'r1',
      fecha: '2026-10-03T10:00:00.000Z',
      monto: 300,
      concepto: 'Gasto personal',
      tipoRetiro: 'ganancia',
    });
    await db.gastos.put({
      id: 'g1',
      fecha: '2026-10-04T10:00:00.000Z',
      categoria: 'Luz',
      concepto: 'Recibo',
      monto: 80,
      saleDeCaja: true,
      movId: null,
    });
    await db.distribuciones.put({
      id: 'd1',
      fecha: '2026-10-05T10:00:00.000Z',
      socioId: 'so1',
      socioNombre: 'Yuliet',
      montoTotal: 100,
      monto: 100,
      porcentaje: 100,
      concepto: 'Octubre',
    });
    await cargarCapital();
    const { useGastosStore } = await import('../src/stores/useGastosStore');
    await useGastosStore().cargarGastos();

    const w = await montar();
    await esperar(() => w.text().includes('Recibo'));

    // Un solo historial: los viejos títulos ya no existen.
    expect(w.text()).not.toContain('Historial de capital');
    expect(w.text()).not.toContain('Historial de Distribuciones');
    // Un solo tipo de dueño más gasto (ADR-0016), con los montos y
    // signos de siempre para las filas viejas.
    expect(w.text()).toContain('Movimiento del dueño');
    expect(w.text()).toContain('Gasto');
    expect(w.text()).toContain('Metió dinero');
    expect(w.text()).toContain('Sacó dinero');
    expect(w.text()).toContain('Reparto viejo (ya salió como Sacó dinero)');
    // E12: sacar dinero va en negativo (como salida), no como ingreso.
    expect(w.text()).toContain('-$300.00');
    expect(w.text()).not.toContain('+$300.00');
    // El resto con su signo: metido +, gasto −; el reparto viejo va
    // neutro (oleada 2: ya salió como Sacó dinero, no suma dos veces).
    expect(w.text()).toContain('+$250.00');
    expect(w.text()).toContain('-$80.00');
    expect(w.text()).toContain('$100.00');
    expect(w.text()).not.toContain('+$100.00');
    w.unmount();
  });

  it('el filtro por tipo y la búsqueda acotan el historial', async () => {
    await db.retiros.bulkPut([
      { id: 'r1', fecha: '2026-10-03T10:00:00.000Z', monto: 300, concepto: 'Gasto personal', tipoRetiro: 'ganancia' },
      { id: 'r2', fecha: '2026-10-04T10:00:00.000Z', monto: 50, concepto: 'Taxi', tipoRetiro: 'ganancia' },
    ]);
    await db.gastos.put({
      id: 'g1',
      fecha: '2026-10-05T10:00:00.000Z',
      categoria: 'Luz',
      concepto: 'Recibo de luz',
      monto: 80,
      saleDeCaja: true,
      movId: null,
    });
    await cargarCapital();
    const { useGastosStore } = await import('../src/stores/useGastosStore');
    await useGastosStore().cargarGastos();

    const w = await montar();
    await esperar(() => w.text().includes('Recibo de luz'));

    // Filtro por tipo: solo gastos.
    await w.find('#hist-tipo').setValue('Gasto');
    await flushPromises();
    expect(w.text()).toContain('Recibo de luz');
    expect(w.text()).not.toContain('Gasto personal');

    // Búsqueda por concepto (patrón de Ventas: nombre + fecha + monto).
    await w.find('#hist-tipo').setValue('Todos');
    await w.find('input[aria-label="Buscar en el historial"]').setValue('taxi');
    await flushPromises();
    expect(w.text()).toContain('Taxi');
    expect(w.text()).not.toContain('Gasto personal');
    expect(w.text()).not.toContain('Recibo de luz');

    // Búsqueda por monto.
    await w.find('input[aria-label="Buscar en el historial"]').setValue('300');
    await flushPromises();
    expect(w.text()).toContain('Gasto personal');
    expect(w.text()).not.toContain('Taxi');
    w.unmount();
  });
});
