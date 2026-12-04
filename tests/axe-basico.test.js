/**
 * Test básico con axe-core (P1-D, 6.2).
 *
 * Hasta ahora la accesibilidad se comprobaba a mano sobre el DOM montado
 * (tests/accesibilidad.test.js, 15 tests). Este archivo añade axe-core
 * como devDependency y lo corre sobre un componente real montado
 * (ModalPrompt, el prompt del PIN).
 *
 * Límites de happy-dom (sin navegador real): no hay layout, así que
 * `color-contrast` se desactiva (en happy-dom queda incompleto, no es un
 * veredicto) y `region` también (es una regla de página completa, no de
 * un componente aislado). El contraste se sigue verificando con el
 * cálculo WCAG de tests/accesibilidad.test.js.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { mount } from '@vue/test-utils';
import axe from 'axe-core';
import ModalPrompt from '../src/components/ModalPrompt.vue';

vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('axe-core en un componente real', () => {
  it('ModalPrompt (PIN de seguridad) sin violaciones de accesibilidad', async () => {
    const w = mount(ModalPrompt, {
      attachTo: document.body,
      props: { activo: true, titulo: 'PIN de seguridad', msg: 'Escribe tu PIN', type: 'password', value: '' },
    });
    const resultado = await axe.run(document.body, {
      rules: {
        'color-contrast': { enabled: false },
        region: { enabled: false },
      },
    });
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });

  it('ModalPrompt genérico (texto) sin violaciones de accesibilidad', async () => {
    const w = mount(ModalPrompt, {
      attachTo: document.body,
      props: { activo: true, titulo: 'Nombre', msg: 'Escribe un nombre', type: 'text', value: '' },
    });
    const resultado = await axe.run(document.body, {
      rules: {
        'color-contrast': { enabled: false },
        region: { enabled: false },
      },
    });
    expect(resultado.violations).toEqual([]);
    w.unmount();
  });
});
