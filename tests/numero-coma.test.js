/**
 * Frente 1 (paquete A, OTA): coma decimal y modo explícito de prompt.
 *
 * - n() es la única puerta de parseo: «1,50» valía 1 en silencio
 *   (parseFloat trunca en la coma) y un abono/precio entraba mal.
 *   Regla de miles del informe: coma sin punto = decimal; con punto
 *   y coma manda el último separador y el otro es miles; solo puntos
 *   (o solo comas) repetidos = miles.
 * - Abonar y corregir con coma guarda el monto correcto.
 * - ModalPrompt decide el teclado por modo explícito
 *   (pin|clave|texto|nombre|confirmar), nunca por título ni
 *   infiriendo numérico desde type=password: eso bloquearía la
 *   contraseña de cifrado libre y dejaría respaldos sin abrir.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

// reka-ui Dialog no renderiza en happy-dom: stub passthrough (mismo
// patrón que tests/corregir-abono.test.js).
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
import { n, m } from '../src/utils/numero';
import { fmt } from '../src/utils/formato';
import AbonoFiadoModal from '../src/components/AbonoFiadoModal.vue';
import CorregirRegistroModal from '../src/components/CorregirRegistroModal.vue';
import ModalPrompt from '../src/components/ModalPrompt.vue';
import { useUIStore } from '../src/stores/useUIStore';

describe('n(): coma decimal con regla de miles', () => {
  it('casos fijos del informe', () => {
    expect(n('1,50')).toBe(1.5);
    expect(n('1.50')).toBe(1.5);
    expect(n('1.000,50')).toBe(1000.5);
    expect(n('1,000.50')).toBe(1000.5);
    expect(n('1,234.56')).toBe(1234.56);
    expect(n('1.234,56')).toBe(1234.56);
  });

  it('miles repetidos y decimales cortos', () => {
    expect(n('1.234.567')).toBe(1234567);
    expect(n('1,234,567')).toBe(1234567);
    expect(n('1.234.567,89')).toBe(1234567.89);
    expect(n('1,234,567.89')).toBe(1234567.89);
    expect(n(',5')).toBe(0.5);
    expect(n('.5')).toBe(0.5);
    expect(n('1,')).toBe(1);
    expect(n('-1,50')).toBe(-1.5);
    expect(n(' 2,25 ')).toBe(2.25);
  });

  it('lo de siempre no cambia: números, enteros, basura a 0', () => {
    expect(n(1.5)).toBe(1.5);
    expect(n('1000')).toBe(1000);
    expect(n('1.234')).toBe(1.234); // un solo punto: decimal, como hoy
    expect(n('')).toBe(0);
    expect(n(null)).toBe(0);
    expect(n(undefined)).toBe(0);
    expect(n('abc')).toBe(0);
    expect(m('1,005')).toBe(1.005);
  });

  it('propiedad: coma y punto valen lo mismo; ida y vuelta con fmt', () => {
    for (const entero of [0, 1, 12, 999, 1000, 12345]) {
      for (const cent of ['00', '05', '50', '99']) {
        expect(n(entero + ',' + cent)).toBe(n(entero + '.' + cent));
      }
    }
    // Lo que fmt pinta ($1,000.50) se puede pegar de vuelta sin truncar.
    expect(n(fmt(1000.5).replace('$', ''))).toBe(1000.5);
  });
});

describe('abonar y corregir con coma guarda el monto correcto', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    document.body.innerHTML = '';
    await Promise.all([
      db.fiados.clear(),
      db.movCaja.clear(),
      db.ventas.clear(),
      db.productos.clear(),
      db.cambios.clear(),
    ]);
  });

  it('abono tecleado «1,50» entra como 1.50, no como 1', async () => {
    const ahora = new Date().toISOString();
    const fiado = {
      id: 'f1',
      ventaId: 'v1',
      cliente: 'María',
      clienteId: null,
      total: 10,
      abonado: 0,
      saldoPendiente: 10,
      fechaVenta: ahora,
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [],
      actualizadoEn: 1,
    };
    await db.fiados.put(fiado);
    const w = mount(AbonoFiadoModal, { props: { fiado }, attachTo: document.body });
    await flushPromises();
    await w.find('#abono-monto').setValue('1,50');
    const btn = w.findAll('button').find((b) => b.text() === 'Registrar abono');
    await btn.trigger('click');
    await flushPromises();
    await new Promise((r) => setTimeout(r, 50));
    const guardado = await db.fiados.get('f1');
    expect(guardado.abonos).toHaveLength(1);
    expect(guardado.abonos[0].monto).toBe(1.5);
    expect(guardado.saldoPendiente).toBe(8.5);
    w.unmount();
  });

  it('corregir tecleando «100,50» entrega 100.50 al guardar', async () => {
    const guardar = vi.fn(async () => {});
    const w = mount(CorregirRegistroModal, {
      props: {
        abierto: true,
        clave: 'ab1',
        titulo: 'Corregir abono',
        contexto: 'Abono de María · registrado $1,000.00',
        etiquetaValor: 'Monto correcto',
        valorActual: 1000,
        motivoExtra: 'Cliente se arrepintió',
        textoAnular: 'Anular este abono',
        resumen: (valor) => 'Quedará en ' + valor,
        guardar,
      },
      attachTo: document.body,
      global: { stubs: { teleport: { template: '<div><slot /></div>' } } },
    });
    await flushPromises();
    await w.find('input[inputmode="decimal"]').setValue('100,50');
    const btn = w.findAll('button').find((b) => b.text() === 'Guardar corrección');
    await btn.trigger('click');
    await flushPromises();
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(guardar.mock.calls[0][0].valor).toBe(100.5);
    w.unmount();
  });
});

describe('ModalPrompt: modo explícito, nunca inferido', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    document.body.innerHTML = '';
  });

  const montarPrompt = (props) =>
    mount(ModalPrompt, {
      props: { activo: true, titulo: 'Lo que sea', msg: '', value: '', ...props },
      attachTo: document.body,
    });

  it('modo pin: teclado numérico aunque el título no sea el de seguridad', () => {
    const w = montarPrompt({ titulo: 'Respaldo cifrado con PIN', type: 'password', modo: 'pin' });
    const input = w.find('#modal-prompt-input');
    expect(input.attributes('inputmode')).toBe('numeric');
    expect(input.attributes('autocorrect')).toBe('off');
    w.unmount();
  });

  it('modo clave: password SIN teclado numérico (riesgo mayor del frente)', () => {
    const w = montarPrompt({ titulo: 'Contraseña de cifrado', type: 'password', modo: 'clave' });
    const input = w.find('#modal-prompt-input');
    expect(input.attributes('inputmode')).toBeUndefined();
    expect(input.attributes('autocorrect')).toBe('off');
    w.unmount();
  });

  it('password sin modo tampoco infiere numérico', () => {
    const w = montarPrompt({ titulo: 'PIN de seguridad', type: 'password' });
    expect(w.find('#modal-prompt-input').attributes('inputmode')).toBeUndefined();
    w.unmount();
  });

  it('modo confirmar: mayúsculas sin pelear con el autocorrector', () => {
    const w = montarPrompt({ titulo: 'Confirmación final', modo: 'confirmar' });
    const input = w.find('#modal-prompt-input');
    expect(input.attributes('autocapitalize')).toBe('characters');
    expect(input.attributes('autocorrect')).toBe('off');
    expect(input.attributes('spellcheck')).toBe('false');
    w.unmount();
  });

  it('modo nombre: mayúscula por palabra; texto libre como siempre', () => {
    const w = montarPrompt({ titulo: 'Confirmar como fiado', modo: 'nombre' });
    expect(w.find('#modal-prompt-input').attributes('autocapitalize')).toBe('words');
    w.unmount();
    const w2 = montarPrompt({ titulo: 'Motivo', modo: 'texto' });
    const input = w2.find('#modal-prompt-input');
    expect(input.attributes('autocorrect')).toBe('on');
    expect(input.attributes('autocapitalize')).toBe('sentences');
    w2.unmount();
  });

  it('preguntar() deja el modo en el prompt y pedirPin usa modo pin', async () => {
    const ui = useUIStore();
    const p = ui.preguntar({ titulo: 'Respaldo cifrado con PIN', type: 'password', modo: 'pin' });
    expect(ui.prompt.modo).toBe('pin');
    ui.cancelPrompt();
    await expect(p).resolves.toBeNull();
    const p2 = ui.preguntar({ titulo: 'Motivo' });
    expect(ui.prompt.modo).toBe('texto');
    ui.cancelPrompt();
    await expect(p2).resolves.toBeNull();
  });
});
