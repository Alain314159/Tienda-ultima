/**
 * Tests de comportamiento del diálogo compartido de corregir
 * (salida a errores §3.0 y §6 UI/textos, zona compartida):
 * valor precargado, chip «Error al teclear» preseleccionado, resumen
 * en una frase vivo, «Anular» secundario en el mismo diálogo, PIN
 * solo si está activo y pedido al guardar (no al abrir), doble toque
 * y textos sin jerga. Las piezas (abono/ajuste/arqueo) prueban su
 * store y su superficie en sus propios archivos.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import CorregirRegistroModal from '../src/components/CorregirRegistroModal.vue';
import { useUIStore } from '../src/stores/useUIStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { motivosCorreccion, motivoCorreccionFinal } from '../src/types/correcciones';

function montar(extra = {}, guardar = vi.fn(async () => {})) {
  const props = {
    abierto: true,
    clave: 'ab1',
    titulo: 'Corregir abono',
    contexto: 'Abono de María · 20/12/26 10:30 · registrado $1,000.00',
    etiquetaValor: 'Monto correcto',
    valorActual: 1000,
    motivoExtra: 'Cliente se arrepintió',
    textoAnular: 'Anular este abono',
    resumen: (valor, anulando) =>
      anulando
        ? 'El abono quedará anulado: María volverá a deber $1,000.00 y la caja bajará $1,000.00'
        : 'María quedará debiendo $' + (1000 - valor) + ' y la caja cambiará según el monto',
    guardar,
    ...extra,
  };
  const w = mount(CorregirRegistroModal, {
    props,
    attachTo: document.body,
    // El portal de reka-ui teletransporta a body; el stub por defecto
    // de test-utils no renderiza el slot y el diálogo quedaría vacío.
    // Este stub lo deja en su sitio para poder consultarlo.
    global: { stubs: { teleport: { template: '<div><slot /></div>' } } },
  });
  return { w, guardar };
}

const boton = (w, texto) => w.findAll('button').find((b) => b.text() === texto);
const inputValor = (w) => w.find('input[inputmode="decimal"]');
const inputMotivo = (w) => w.find('input[placeholder="Cuenta qué pasó (opcional)"]');
const resumen = (w) => w.find('.corregir-resumen').text();

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.removeItem('tp_pin_bloqueo');
  document.body.innerHTML = '';
});

describe('CorregirRegistroModal: precarga y motivo', () => {
  it('precarga el valor actual, preselecciona «Error al teclear» y avisa si no cambia', async () => {
    const { w } = montar();
    await flushPromises();
    expect(inputValor(w).element.value).toBe('1000');
    expect(boton(w, 'Error al teclear').attributes('aria-pressed')).toBe('true');
    expect(boton(w, 'Cliente se arrepintió').attributes('aria-pressed')).toBe('false');
    expect(boton(w, 'Otro').exists()).toBe(true);
    expect(resumen(w)).toBe('Es el mismo valor: no hay nada que corregir');
    expect(boton(w, 'Guardar corrección').attributes('disabled')).toBeDefined();
    expect(w.text()).toContain('Corregir abono');
    expect(w.text()).toContain('Abono de María');
    w.unmount();
  });

  it('el resumen cambia en vivo al teclear y guardar entrega valor y motivo chip', async () => {
    const { w, guardar } = montar();
    await flushPromises();
    await inputValor(w).setValue('100');
    expect(resumen(w)).toContain('debiendo $900');
    expect(boton(w, 'Guardar corrección').attributes('disabled')).toBeUndefined();
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(guardar.mock.calls[0][0]).toEqual({
      valor: 100,
      motivo: 'Error al teclear',
      anulando: false,
      costoUnitario: null,
    });
    expect(w.emitted('guardado')).toHaveLength(1);
    expect(w.emitted('update:abierto')).toEqual([[false]]);
    w.unmount();
  });

  it('el texto libre manda sobre el chip y se recorta a 200', async () => {
    const { w, guardar } = montar();
    await flushPromises();
    await inputValor(w).setValue('100');
    await boton(w, 'Otro').trigger('click');
    await inputMotivo(w).setValue('  Pagué con un billete de más  ');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0].motivo).toBe('Pagué con un billete de más');
    expect(motivoCorreccionFinal('Otro', 'x'.repeat(300))).toHaveLength(200);
    expect(motivoCorreccionFinal('', '')).toBe('Error al teclear');
    expect(motivosCorreccion('abono')).toEqual(['Error al teclear', 'Cliente se arrepintió']);
    expect(motivosCorreccion('ajuste')).toEqual(['Error al teclear', 'Conteo equivocado']);
    expect(motivosCorreccion('arqueo')).toEqual(['Error al teclear', 'Conteo equivocado']);
    w.unmount();
  });

  it('al reabrir precarga de nuevo y olvida lo tecleado', async () => {
    const { w } = montar();
    await flushPromises();
    await inputValor(w).setValue('5');
    await boton(w, 'Cliente se arrepintió').trigger('click');
    await w.setProps({ abierto: false });
    await w.setProps({ abierto: true });
    await flushPromises();
    expect(inputValor(w).element.value).toBe('1000');
    expect(boton(w, 'Error al teclear').attributes('aria-pressed')).toBe('true');
    w.unmount();
  });

  it('valor vacío o negativo no deja guardar y lo dice simple', async () => {
    const { w, guardar } = montar({ textoValorInvalido: 'Escribe cuánto efectivo hay, 0 o más' });
    await flushPromises();
    await inputValor(w).setValue('');
    expect(resumen(w)).toBe('Escribe cuánto efectivo hay, 0 o más');
    expect(boton(w, 'Guardar corrección').attributes('disabled')).toBeDefined();
    await inputValor(w).setValue('-50');
    expect(boton(w, 'Guardar corrección').attributes('disabled')).toBeDefined();
    await boton(w, 'Guardar corrección').trigger('click');
    expect(guardar).not.toHaveBeenCalled();
    w.unmount();
  });

  it('tope y bloqueo de la pieza desactivan Guardar con su frase', async () => {
    const conTope = montar({
      maximo: 900,
      textoMaximo: 'Lo máximo que puede quedar este abono es $900.00, porque el resto ya está pagado',
    });
    await flushPromises();
    await inputValor(conTope.w).setValue('950');
    expect(resumen(conTope.w)).toContain('Lo máximo que puede quedar');
    expect(boton(conTope.w, 'Guardar corrección').attributes('disabled')).toBeDefined();
    conTope.w.unmount();

    const conBloqueo = montar({
      bloqueo: (valor) => (valor < 400 ? 'Solo quedan 3 en existencia. Corrige solo hasta ahí.' : null),
    });
    await flushPromises();
    await inputValor(conBloqueo.w).setValue('100');
    expect(resumen(conBloqueo.w)).toContain('Solo quedan 3');
    expect(boton(conBloqueo.w, 'Guardar corrección').attributes('disabled')).toBeDefined();
    await inputValor(conBloqueo.w).setValue('500');
    expect(boton(conBloqueo.w, 'Guardar corrección').attributes('disabled')).toBeUndefined();
    conBloqueo.w.unmount();
  });
});

describe('CorregirRegistroModal: anular secundario', () => {
  it('Anular pone el valor en cero en el mismo diálogo, sin otro diálogo', async () => {
    const { w, guardar } = montar();
    await flushPromises();
    await boton(w, 'Anular este abono').trigger('click');
    expect(inputValor(w).element.value).toBe('0');
    expect(resumen(w)).toContain('quedará anulado');
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(false);
    expect(ui.prompt.activo).toBe(false);
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0]).toMatchObject({ valor: 0, anulando: true });
    w.unmount();
  });

  it('teclear encima tras Anular vuelve a ser corrección normal', async () => {
    const { w, guardar } = montar();
    await flushPromises();
    await boton(w, 'Anular este abono').trigger('click');
    await inputValor(w).setValue('250');
    expect(resumen(w)).toContain('debiendo $750');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0]).toMatchObject({ valor: 250, anulando: false });
    w.unmount();
  });

  it('en arqueo, Anular lleva al efectivo que decía el sistema, no a cero', async () => {
    const { w, guardar } = montar({
      titulo: 'Corregir arqueo',
      etiquetaValor: 'Efectivo contado correcto',
      valorActual: 12300,
      valorAnulado: 11800,
      motivoExtra: 'Conteo equivocado',
      textoAnular: 'Anular este arqueo',
      resumen: (valor, anulando) => (anulando ? 'El arqueo quedará anulado' : 'La caja quedará en $' + valor),
    });
    await flushPromises();
    await boton(w, 'Anular este arqueo').trigger('click');
    expect(inputValor(w).element.value).toBe('11800');
    expect(resumen(w)).toBe('El arqueo quedará anulado');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0]).toMatchObject({ valor: 11800, anulando: true });
    w.unmount();
  });

  it('un registro ya anulado se revive escribiendo un valor y Anular queda desactivado', async () => {
    const { w, guardar } = montar({ valorActual: 0 });
    await flushPromises();
    expect(boton(w, 'Anular este abono').attributes('disabled')).toBeDefined();
    await inputValor(w).setValue('300');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0]).toMatchObject({ valor: 300, anulando: false });
    w.unmount();
  });
});

describe('CorregirRegistroModal: ajuste con signo y costo', () => {
  it('precarga Quitar con la magnitud y entrega cantidad con signo', async () => {
    const { w, guardar } = montar({
      titulo: 'Corregir ajuste',
      etiquetaValor: 'Cantidad correcta',
      valorActual: -10,
      conSigno: true,
      etiquetaQuitar: 'Quitar (merma)',
      etiquetaAnadir: 'Añadir (sobrante)',
      costoUnitarioActual: 10,
      motivoExtra: 'Conteo equivocado',
      textoAnular: 'Anular este ajuste',
      resumen: (valor) => 'La existencia cambiará en ' + valor,
    });
    await flushPromises();
    expect(inputValor(w).element.value).toBe('10');
    expect(boton(w, 'Quitar (merma)').attributes('aria-pressed')).toBe('true');
    // En Quitar no se pide costo.
    expect(w.findAll('input[inputmode="decimal"]')).toHaveLength(1);
    await inputValor(w).setValue('4');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0]).toMatchObject({ valor: -4, costoUnitario: null });
    w.unmount();
  });

  it('en Añadir precarga el costo y lo entrega; cambiar solo el costo ya es corrección', async () => {
    const { w, guardar } = montar({
      titulo: 'Corregir ajuste',
      etiquetaValor: 'Cantidad correcta',
      valorActual: 5,
      conSigno: true,
      costoUnitarioActual: 10,
      motivoExtra: 'Conteo equivocado',
      textoAnular: 'Anular este ajuste',
      resumen: (valor, _anulando, costo) => 'Entran ' + valor + ' a $' + costo + ' cada uno',
    });
    await flushPromises();
    expect(boton(w, 'Añadir').attributes('aria-pressed')).toBe('true');
    const inputs = w.findAll('input[inputmode="decimal"]');
    expect(inputs).toHaveLength(2);
    expect(inputs[1].element.value).toBe('10');
    expect(resumen(w)).toBe('Es el mismo valor: no hay nada que corregir');
    await inputs[1].setValue('12');
    expect(resumen(w)).toBe('Entran 5 a $12 cada uno');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar.mock.calls[0][0]).toMatchObject({ valor: 5, costoUnitario: 12 });
    w.unmount();
  });
});

describe('CorregirRegistroModal: PIN y doble toque', () => {
  it('PIN inactivo guarda directo sin pedir nada', async () => {
    useConfigStore().cfg.pinActivo = false;
    const { w, guardar } = montar();
    await flushPromises();
    await inputValor(w).setValue('100');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(useUIStore().prompt.activo).toBe(false);
    expect(guardar).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('PIN activo: no pide al abrir ni al cancelar; pide al guardar y un fallo no escribe ni cierra', async () => {
    const cfg = useConfigStore().cfg;
    cfg.pinActivo = true;
    cfg.pin = '1234';
    const { w, guardar } = montar();
    await flushPromises();
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(false);

    await inputValor(w).setValue('100');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    expect(guardar).not.toHaveBeenCalled();

    // PIN incorrecto: no guarda, el diálogo sigue con lo tecleado.
    ui.prompt.value = '9999';
    ui.okPrompt();
    await flushPromises();
    expect(guardar).not.toHaveBeenCalled();
    expect(inputValor(w).element.value).toBe('100');
    expect(w.emitted('update:abierto')).toBeUndefined();

    // Cancelar el PIN tampoco guarda ni cierra.
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    ui.cancelPrompt();
    await flushPromises();
    expect(guardar).not.toHaveBeenCalled();
    expect(inputValor(w).element.value).toBe('100');

    // PIN correcto: guarda una sola vez.
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    ui.prompt.value = '1234';
    ui.okPrompt();
    await flushPromises();
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(w.emitted('update:abierto')).toEqual([[false]]);
    w.unmount();
  });

  it('cancelar con PIN activo no pide PIN ni guarda', async () => {
    const cfg = useConfigStore().cfg;
    cfg.pinActivo = true;
    cfg.pin = '1234';
    const { w, guardar } = montar();
    await flushPromises();
    await inputValor(w).setValue('100');
    await boton(w, 'Cancelar').trigger('click');
    await flushPromises();
    expect(useUIStore().prompt.activo).toBe(false);
    expect(guardar).not.toHaveBeenCalled();
    expect(w.emitted('update:abierto')).toEqual([[false]]);
    expect(w.emitted('cerrar')).toHaveLength(1);
    w.unmount();
  });

  it('doble toque en Guardar guarda una sola vez y el botón se desactiva mientras guarda', async () => {
    let resolver;
    const guardar = vi.fn(() => new Promise((r) => (resolver = r)));
    const { w } = montar({}, guardar);
    await flushPromises();
    await inputValor(w).setValue('100');
    const btn = boton(w, 'Guardar corrección');
    await btn.trigger('click');
    await flushPromises();
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(boton(w, 'Guardando…').attributes('disabled')).toBeDefined();
    await boton(w, 'Guardando…').trigger('click');
    await flushPromises();
    expect(guardar).toHaveBeenCalledTimes(1);
    resolver();
    await flushPromises();
    expect(w.emitted('guardado')).toHaveLength(1);
    w.unmount();
  });

  it('si guardar falla, el diálogo sigue abierto con lo tecleado y se puede reintentar', async () => {
    const guardar = vi
      .fn()
      .mockRejectedValueOnce(new Error('La existencia cambió mientras corregías'))
      .mockResolvedValueOnce(undefined);
    const { w } = montar({}, guardar);
    await flushPromises();
    await inputValor(w).setValue('100');
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(w.emitted('update:abierto')).toBeUndefined();
    expect(inputValor(w).element.value).toBe('100');
    expect(boton(w, 'Guardar corrección').attributes('disabled')).toBeUndefined();
    await boton(w, 'Guardar corrección').trigger('click');
    await flushPromises();
    expect(guardar).toHaveBeenCalledTimes(2);
    expect(w.emitted('update:abierto')).toEqual([[false]]);
    w.unmount();
  });

  it('textos sin jerga contable en superficie', async () => {
    const { w } = montar();
    await flushPromises();
    await inputValor(w).setValue('100');
    const texto = w.text().toLowerCase();
    for (const jerga of ['asiento', 'compensatorio', 'período contable', 'saldo pendiente', 'reversión']) {
      expect(texto).not.toContain(jerga);
    }
    w.unmount();
  });
});
