/**
 * Oleada 1 zona FIADOS (frentes 20/43 + #21 pruebas web):
 * - «Saldar $X» en 1 toque sin diálogo + barra Deshacer durable
 *   (persistida: sobrevive a navegar y a reabrir dentro de 10 min,
 *   caduca, reversión exacta de caja/saldo/estado, sin doble
 *   reversión, doble toque no duplica).
 * - Aviso de vencido directo al abono con monto puesto; sin avisos
 *   falsos tras saldar (reprogramación del plan completo); cuerpo
 *   sin nombre del cliente.
 * - Deuda total con varias deudas del mismo cliente: suma real,
 *   nunca «ya no debe nada» debiendo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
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
import { toastMsg } from '../src/utils/toast';
import AppIcon from '../src/components/AppIcon.vue';
import FiadosView from '../src/views/FiadosView.vue';
import BarraDeshacer from '../src/components/BarraDeshacer.vue';
import AbonoFiadoModal from '../src/components/AbonoFiadoModal.vue';
import {
  useFiadosStore,
  deudaTotalCliente,
  textoTrasSaldar,
  resumenCorreccionAbono,
} from '../src/stores/useFiadosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useSaldarFiado } from '../src/composables/useSaldarFiado';
import { leerDeshacerPendiente, validarDeshacerPendiente, VENTANA_DESHACER_MS } from '../src/services/deshacerSaldar';
import {
  planificarRecordatorios,
  cuerpoFiadoVencido,
  programadoFiadoYaSonoHoy,
} from '../src/services/notificacionesProgramadas';
import { useNotificacionesStore } from '../src/stores/useNotificacionesStore';

const AYER = () => new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const HACE_3_DIAS = () => new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);

let seq = 0;
async function semillarFiado({
  cliente = 'Juan',
  clienteId = 'c_juan',
  total = 300,
  abonado = 0,
  vencimiento = null,
} = {}) {
  seq += 1;
  const f = {
    id: 'f_' + seq,
    ventaId: 'v_' + seq,
    cliente,
    clienteId,
    total,
    abonado,
    saldoPendiente: total - abonado,
    fechaVenta: new Date(Date.now() - seq * 3600000).toISOString(),
    fechaVencimiento: vencimiento,
    estado: 'pendiente',
    abonos: [],
    actualizadoEn: Date.now(),
  };
  await db.fiados.put(f);
  return f;
}

async function montarFiados(query = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/fiados', name: 'fiados', component: FiadosView },
      { path: '/clientes', name: 'clientes', component: { template: '<div />' } },
      { path: '/clientes/:id', name: 'clientes-detalle', component: { template: '<div />' } },
    ],
  });
  await router.push({ name: 'fiados', query });
  await router.isReady();
  const w = mount(FiadosView, {
    global: { plugins: [router], components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return { w, router };
}

function botonSaldar(w) {
  return w.findAll('button').find((b) => b.attributes('title') === 'Saldar');
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  seq = 0;
  await Promise.all([
    db.fiados.clear(),
    db.clientes.clear(),
    db.movCaja.clear(),
    db.asientos.clear(),
    db.cambios.clear(),
    db.config.clear(),
    db.arqueos.clear(),
    db.productos.clear(),
    db.lotes.clear(),
  ]);
  await useFiadosStore().cargarFiados();
});

describe('saldar 1 toque + deshacer durable', () => {
  it('«Saldar $300» sin diálogo: paga, entra a caja y ofrece Deshacer con hora límite', async () => {
    const f = await semillarFiado({ total: 300 });
    await useFiadosStore().cargarFiados();
    const { w } = await montarFiados();
    const barra = mount(BarraDeshacer, { global: { components: { Icon: AppIcon } } });
    const btn = botonSaldar(w);
    expect(btn.attributes('aria-label')).toContain('Saldar');
    expect(btn.attributes('aria-label')).toContain('$300.00');
    await btn.trigger('click');
    await vi.waitFor(async () => {
      expect((await db.fiados.get(f.id)).estado).toBe('pagado');
    });
    await flushPromises();
    // Sin diálogo de confirmación en ningún momento.
    expect(w.text()).not.toContain('¿Registrar el pago completo');
    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(300);
    // Pendiente persistido con caducidad de 10 min.
    await vi.waitFor(async () => expect(await leerDeshacerPendiente()).not.toBeNull());
    const p = await leerDeshacerPendiente();
    expect(p.fiadoId).toBe(f.id);
    expect(p.monto).toBe(300);
    expect(p.expiraEn - p.creadoEn).toBe(VENTANA_DESHACER_MS);
    // La barra global lo ofrece (sobrevive a navegar: vive en App).
    await vi.waitFor(() => expect(barra.text()).toContain('Deshacer'));
    expect(barra.text()).toContain('ya no debe nada');
    expect(barra.text()).toContain('Puedes deshacer hasta las');
    barra.unmount();
    w.unmount();
  });

  it('deshacer tras recarga (remontar la barra) revierte exacto caja, saldo y estado; doble toque no duplica', async () => {
    const f = await semillarFiado({ total: 300, vencimiento: AYER() });
    await useFiadosStore().cargarFiados();
    const { saldarConDeshacer } = useSaldarFiado();
    await saldarConDeshacer(f.id);
    expect(useCajaStore().saldoCaja).toBe(300);
    // «Apagón corto»: barra nueva, como al reabrir la app.
    const barra = mount(BarraDeshacer, { global: { components: { Icon: AppIcon } } });
    await vi.waitFor(() => expect(barra.text()).toContain('Saldaste a Juan $300.00'));
    const btn = barra.findAll('button').find((b) => b.text() === 'Deshacer');
    await Promise.all([btn.trigger('click'), btn.trigger('click')]);
    await vi.waitFor(async () => {
      expect((await db.fiados.get(f.id)).estado).toBe('pendiente');
    });
    await flushPromises();
    const enDb = await db.fiados.get(f.id);
    expect(enDb.saldoPendiente).toBe(300);
    expect(enDb.abonado).toBe(0);
    expect(enDb.abonos).toHaveLength(1);
    expect(enDb.abonos[0].anulado).toBe(true);
    expect(enDb.abonos[0].correcciones.at(-1).motivo).toBe('Toque sin querer');
    // Caja revertida exacta y una sola anulación pese al doble toque.
    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(0);
    expect(useCajaStore().saldoCaja).toBe(0);
    expect(await leerDeshacerPendiente()).toBeNull();
    await vi.waitFor(() => expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('vuelve a deber $300.00')));
    barra.unmount();
  });

  it('doble toque en Saldar no duplica abono ni caja', async () => {
    const f = await semillarFiado({ total: 200 });
    await useFiadosStore().cargarFiados();
    const store = useFiadosStore();
    const [a, b] = await Promise.all([store.saldarFiado(f.id), store.saldarFiado(f.id)]);
    expect(a.id).toBe(b.id);
    const enDb = await db.fiados.get(f.id);
    expect(enDb.abonos).toHaveLength(1);
    expect(await db.movCaja.count()).toBe(1);
    expect(useCajaStore().saldoCaja).toBe(200);
  });

  it('pendiente caducado no se reofrece y se limpia', async () => {
    const f = await semillarFiado({ total: 100 });
    await useFiadosStore().cargarFiados();
    await useSaldarFiado().saldarConDeshacer(f.id);
    const p = await leerDeshacerPendiente();
    await db.config.put({
      key: 'deshacerPendiente',
      value: { ...p, creadoEn: p.creadoEn - VENTANA_DESHACER_MS - 1000, expiraEn: Date.now() - 1000 },
    });
    const barra = mount(BarraDeshacer, { global: { components: { Icon: AppIcon } } });
    await flushPromises();
    expect(barra.text()).not.toContain('Deshacer');
    expect(await leerDeshacerPendiente()).toBeNull();
    // El saldar queda hecho: caducar no deshace nada solo.
    expect((await db.fiados.get(f.id)).estado).toBe('pagado');
    barra.unmount();
  });

  it('invalidaciones: período cerrado, abono posterior y reloj atrás no deshacen', async () => {
    const f = await semillarFiado({ total: 100 });
    await useFiadosStore().cargarFiados();
    await useSaldarFiado().saldarConDeshacer(f.id);
    const p = await leerDeshacerPendiente();
    const enDb = await db.fiados.get(f.id);
    expect(validarDeshacerPendiente(p, enDb, 'otro-periodo').ok).toBe(false);
    const conPosterior = {
      ...enDb,
      abonos: [...enDb.abonos, { id: 'ab_x', fecha: new Date().toISOString(), monto: 10 }],
    };
    expect(validarDeshacerPendiente(p, conPosterior, p.periodoInicio).ok).toBe(false);
    expect(
      validarDeshacerPendiente({ ...p, creadoEn: Date.now() + VENTANA_DESHACER_MS + 60000 }, enDb, p.periodoInicio).ok
    ).toBe(false);
    expect(validarDeshacerPendiente(p, enDb, p.periodoInicio).ok).toBe(true);
  });
});

describe('varias deudas del mismo cliente (#21)', () => {
  it('deudaTotalCliente suma todos los fiados y los textos no mienten', async () => {
    const a = await semillarFiado({ total: 100 });
    await semillarFiado({ total: 200 });
    await semillarFiado({ cliente: 'María', clienteId: 'c_maria', total: 50 });
    await useFiadosStore().cargarFiados();
    const fiados = useFiadosStore().fiados;
    expect(deudaTotalCliente(fiados, a)).toBe(300);
    expect(textoTrasSaldar('Juan', 100, 200)).toContain('aún debe $200.00 en total');
    expect(textoTrasSaldar('Juan', 100, 0)).toContain('ya no debe nada');
    // Resumen de corregir con otra deuda: nunca «ya no deberá nada».
    const f = { ...a, abonos: [{ id: 'ab1', fecha: new Date().toISOString(), monto: 0 }] };
    const frase = resumenCorreccionAbono(f, f.abonos[0], 100, 0, 0, 200);
    expect(frase).toContain('seguirá debiendo $200.00 en total');
    expect(frase).not.toContain('ya no deberá nada');
  });

  it('P3: deudaTotalCliente no suma un fiado sin clienteId a un cliente con id por nombre', async () => {
    const a = await semillarFiado({ total: 100 });
    await semillarFiado({ total: 50 });
    await semillarFiado({ clienteId: null, total: 200 });
    await semillarFiado({ clienteId: 'c_otro_juan', total: 400 });
    await useFiadosStore().cargarFiados();
    const fiados = useFiadosStore().fiados;
    // Con id manda el id: ni el sin ligar ni el homónimo con otro id.
    expect(deudaTotalCliente(fiados, a)).toBe(150);
    // Sin id en la referencia (fiado viejo) se sigue casando por nombre.
    expect(deudaTotalCliente(fiados, { cliente: 'Juan' })).toBe(750);
  });

  it('P3: la barra recalcula la deuda restante al mostrar, no usa la foto del saldar', async () => {
    const a = await semillarFiado({ total: 100 });
    const b = await semillarFiado({ total: 200 });
    await useFiadosStore().cargarFiados();
    await useSaldarFiado().saldarConDeshacer(a.id);
    expect((await leerDeshacerPendiente()).deudaRestante).toBe(200);
    // Antes de reabrir/mostrar, el otro fiado baja a $50 (abono fuera
    // de esta sesión): la barra debe decir $50, no los $200 guardados.
    const bEnDb = await db.fiados.get(b.id);
    await db.fiados.put({ ...bEnDb, abonado: 150, saldoPendiente: 50 });
    const barra = mount(BarraDeshacer, { global: { components: { Icon: AppIcon } } });
    await vi.waitFor(() => expect(barra.text()).toContain('Aún debe $50.00 en total'));
    expect(barra.text()).not.toContain('$200.00');
    barra.unmount();
  });

  it('saldar uno de dos fiados: la barra dice que aún debe el otro', async () => {
    const a = await semillarFiado({ total: 100 });
    await semillarFiado({ total: 200 });
    await useFiadosStore().cargarFiados();
    await useSaldarFiado().saldarConDeshacer(a.id);
    const p = await leerDeshacerPendiente();
    expect(p.deudaRestante).toBe(200);
    const barra = mount(BarraDeshacer, { global: { components: { Icon: AppIcon } } });
    await vi.waitFor(() => expect(barra.text()).toContain('Aún debe $200.00 en total'));
    expect(barra.text()).not.toContain('ya no debe nada');
    barra.unmount();
  });

  it('abono parcial: el toast dice el total, no solo este fiado', async () => {
    const a = await semillarFiado({ total: 100 });
    await semillarFiado({ total: 200 });
    await useFiadosStore().cargarFiados();
    const f = useFiadosStore().fiados.find((x) => x.id === a.id);
    const w = mount(AbonoFiadoModal, {
      props: { fiado: f },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(w.text()).toContain('en total debe $300.00');
    await w.find('#abono-monto').setValue('40');
    await w.findAll('button.btn.ok')[0].trigger('click');
    await vi.waitFor(() => expect(toastMsg).toHaveBeenCalled());
    const texto = toastMsg.mock.calls.at(-1)[0];
    expect(texto).toContain('quedan $60.00 de este fiado; en total debe $260.00');
    w.unmount();
  });
});

describe('aviso de vencido directo al abono', () => {
  it('llegar con ?abono=<id> abre el modal con el saldo puesto', async () => {
    const viejo = await semillarFiado({ total: 300, vencimiento: HACE_3_DIAS() });
    await semillarFiado({ total: 100, vencimiento: AYER() });
    await useFiadosStore().cargarFiados();
    const { w } = await montarFiados({ abono: viejo.id });
    await vi.waitFor(() => expect(w.find('#abono-monto').exists()).toBe(true));
    expect(w.find('#abono-monto').element.value).toBe('300');
    expect(w.text()).toContain('Todo $300.00');
    w.unmount();
  });

  it('cuerpo del aviso: conteo y total, sin nombre del cliente', () => {
    expect(cuerpoFiadoVencido(2, 1250)).toBe('Tienes 2 fiados vencidos. Por cobrar: $1,250.00. Toca para cobrar.');
    expect(cuerpoFiadoVencido(1, 300)).not.toContain('Juan');
  });

  it('plan: vencidos 3 días + próximo coexisten, con extra al abono y sin duplicar mañana', () => {
    const ahora = new Date('2026-12-23T15:00:00');
    const plan = planificarRecordatorios(
      {
        horaArqueo: '',
        hayArqueoHoy: false,
        fiadosVencidos: 2,
        totalVencido: 400,
        fiadoVencidoId: 'f_viejo',
        proximoVencimientoFiado: '2026-12-27',
        totalProximo: 100,
        fiadosProximos: 1,
        fiadoProximoId: 'f_prox',
        productosStockBajo: 0,
        yaAvisadoHoy: true,
      },
      ahora
    );
    const vencidos = plan.filter((r) => r.title === 'Fiado vencido');
    expect(vencidos).toHaveLength(3);
    expect(vencidos[0].at).toEqual(new Date('2026-12-24T09:00:00'));
    expect(vencidos[2].at).toEqual(new Date('2026-12-26T09:00:00'));
    expect(vencidos[0].extra).toEqual({ destino: 'fiados-vencidos', fiadoId: 'f_viejo' });
    expect(vencidos[0].body).toContain('Por cobrar: $400.00');
    const proximo = plan.find((r) => r.title === 'Fiado por vencer');
    expect(proximo.at).toEqual(new Date('2026-12-27T09:00:00'));
    expect(proximo.extra.fiadoId).toBe('f_prox');
  });

  it('P3: un aviso de fiados por mañana (por vencer no duplica al de vencidos)', () => {
    const ahora = new Date('2026-12-23T15:00:00');
    const plan = planificarRecordatorios(
      {
        horaArqueo: '',
        hayArqueoHoy: false,
        fiadosVencidos: 2,
        totalVencido: 400,
        fiadoVencidoId: 'f_viejo',
        // Vence el 25: esa mañana ya suena el aviso de vencidos.
        proximoVencimientoFiado: '2026-12-25',
        totalProximo: 100,
        fiadosProximos: 1,
        fiadoProximoId: 'f_prox',
        productosStockBajo: 0,
        yaAvisadoHoy: true,
      },
      ahora
    );
    const mananas = plan.filter((r) => r.title.includes('Fiado')).map((r) => r.at.toDateString());
    expect(new Set(mananas).size).toBe(mananas.length);
    expect(plan.some((r) => r.title === 'Fiado por vencer')).toBe(false);
    expect(plan.filter((r) => r.title === 'Fiado vencido')).toHaveLength(3);
  });

  it('P3: el programado ya sonado cubre los 3 días de su serie, no solo el primero', () => {
    const aLas10 = new Date('2026-12-25T10:00:00');
    // Serie que empezó el 23: el 25 a las 10:00 ya sonó el de hoy.
    expect(programadoFiadoYaSonoHoy('2026-12-23', '2026-12-25', aLas10)).toBe(true);
    expect(programadoFiadoYaSonoHoy('2026-12-23', '2026-12-24', new Date('2026-12-24T10:00:00'))).toBe(true);
    // Antes de las 9:00 aún no sonó; al 4.º día la serie ya acabó.
    expect(programadoFiadoYaSonoHoy('2026-12-23', '2026-12-25', new Date('2026-12-25T08:00:00'))).toBe(false);
    expect(programadoFiadoYaSonoHoy('2026-12-23', '2026-12-26', new Date('2026-12-26T10:00:00'))).toBe(false);
    expect(programadoFiadoYaSonoHoy(null, '2026-12-25', aLas10)).toBe(false);
    expect(programadoFiadoYaSonoHoy('roto', '2026-12-25', aLas10)).toBe(false);
  });

  it('vence hoy tras las 9:00: mañana suena como vencido, no se descarta', () => {
    const plan = planificarRecordatorios(
      {
        horaArqueo: '',
        hayArqueoHoy: false,
        fiadosVencidos: 0,
        proximoVencimientoFiado: '2026-12-23',
        totalProximo: 80,
        productosStockBajo: 0,
      },
      new Date('2026-12-23T15:00:00')
    );
    expect(plan).toHaveLength(1);
    expect(plan[0].title).toBe('Fiado vencido');
    expect(plan[0].at).toEqual(new Date('2026-12-24T09:00:00'));
  });

  it('sin avisos falsos tras saldar: reprogramar deja el plan sin fiados y con arqueo intacto', async () => {
    useConfigStore().cfg.notifActivo = true;
    useConfigStore().cfg.horaArqueo = '18:30';
    const f = await semillarFiado({ total: 300, vencimiento: AYER() });
    await useFiadosStore().cargarFiados();
    const notif = useNotificacionesStore();
    const antes = await notif.reprogramarRecordatorios();
    expect(antes.some((r) => r.title === 'Fiado vencido')).toBe(true);
    expect(antes.some((r) => r.title === 'Arqueo pendiente')).toBe(true);
    await useFiadosStore().saldarFiado(f.id);
    const despues = await notif.reprogramarRecordatorios();
    expect(despues.some((r) => r.title.includes('Fiado'))).toBe(false);
    // Plan completo: reprogramar tras saldar no apagó el arqueo.
    expect(despues.some((r) => r.title === 'Arqueo pendiente')).toBe(true);
    expect((await db.config.get('planNotifFiadoVencido'))?.value).toBeUndefined();
  });
});
