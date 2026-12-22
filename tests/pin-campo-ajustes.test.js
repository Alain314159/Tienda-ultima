/**
 * Regresión del bug del campo PIN en Ajustes (hallado con navegador real):
 *
 * El input bindeaba v-model="cfg.pin" — pero cfg.pin guarda el HASH pbkdf2
 * (83 chars) tras el primer guardado:
 *   1. El hash colaba al campo: 83 puntos en un input maxlength=6.
 *   2. Editar el PIN era imposible (maxlength bloqueaba el teclado).
 *   3. PEOR: borrar el hash A MEDIAS y guardar corrompía el PIN para
 *      siempre (esPinHasheado daba true → se persistía el hash mutilado
 *      → ni el PIN viejo ni el nuevo verificaban).
 *
 * Contrato nuevo del campo:
 *   - El input SIEMPRE está vacío al abrir Ajustes (nunca muestra el hash).
 *   - Escribir y cambiar → guarda el nuevo PIN (hasheado) y limpia el campo.
 *   - Vacío + change → NO toca el PIN guardado.
 *   - El hint "PIN configurado ✓" aparece solo cuando hay PIN.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { esPinHasheado, verificarPin } from '../src/services/pin';
import AppIcon from '../src/components/AppIcon.vue';
import AjustesModal from '../src/components/AjustesModal.vue';

// A-E3 (lote r11): los modales migraron a reka-ui Dialog; el Dialog real
// no renderiza su contenido en happy-dom (ver tests/accesibilidad.test.js),
// asi que se usa el mismo stub passthrough que alli.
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

async function limpiarDB() {
  await Promise.all(db.tables.map((t) => t.clear()));
}

function montar() {
  useUIStore().ajustesAbierto = true;
  const w = mount(AjustesModal, {
    props: { otraPestana: false },
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  // El PIN vive en Datos y seguridad: abrir esa sección (el menú no
  // muestra ningún control). El click es asíncrono; los tests esperan
  // con flushPromises antes de buscar el input.
  void w.find('[data-menu="datos"]').trigger('click');
  return w;
}

/** El input de PIN (solo existe con pinActivo) */
function inputPin(w) {
  return w.findAll('input').find((i) => i.attributes('type') === 'password');
}

/**
 * PBKDF2 (600k iteraciones) es async real: flushPromises no alcanza.
 * R4 P10: el tope sube a 30 s y si no se cumple LANZA (antes esperaba
 * 3 s en silencio y el test seguía con el PIN sin hashear, fallando
 * lejos de la causa o, peor, pasando de milagro). Los tests que lo usan
 * llevan timeout de test de 60 s para que el lanzamiento llegue a verse.
 */
async function esperarHash(cfgStore, ms = 30000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (esPinHasheado(cfgStore.cfg.pin)) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('esperarHash: el PIN no se hasheó en ' + ms + ' ms');
}

describe('AjustesModal: campo PIN nunca expone ni corrompe el hash', () => {
  beforeEach(async () => {
    limpiarDB();
    setActivePinia(createPinia());
    await flushPromises();
  });

  it('el campo arranca VACÍO aunque haya un PIN (hash) guardado', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    cfgStore.cfg.pin = '1234';
    await cfgStore.guardarCfg(); // hashea
    expect(esPinHasheado(cfgStore.cfg.pin)).toBe(true);

    const w = montar();
    await flushPromises();

    const inp = inputPin(w);
    expect(inp).toBeDefined();
    // EL BUG: el campo mostraba el hash de 83 chars
    expect(inp.element.value).toBe('');
    // el hash sigue intacto en el store
    expect(esPinHasheado(cfgStore.cfg.pin)).toBe(true);
    w.unmount();
  });

  it('escribir un PIN nuevo lo guarda hasheado y limpia el campo', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    await cfgStore.guardarCfg();

    const w = montar();
    await flushPromises();

    const inp = inputPin(w);
    await inp.setValue('5678');
    await inp.trigger('change');
    await esperarHash(cfgStore);

    // guardado hasheado, no en claro
    expect(esPinHasheado(cfgStore.cfg.pin)).toBe(true);
    expect(cfgStore.cfg.pin).not.toContain('5678');
    // el campo se limpia tras guardar
    expect(inp.element.value).toBe('');
    // y el PIN NUEVO verifica contra el hash guardado
    expect(await verificarPin('5678', cfgStore.cfg.pin)).toBe(true);
    w.unmount();
  }, 60000);

  it('change con campo VACÍO conserva el PIN existente', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    cfgStore.cfg.pin = '1234';
    await cfgStore.guardarCfg();
    const hashAntes = cfgStore.cfg.pin;

    const w = montar();
    await flushPromises();

    const inp = inputPin(w);
    await inp.setValue('');
    await inp.trigger('change');
    await flushPromises();

    expect(cfgStore.cfg.pin).toBe(hashAntes);
    expect(await verificarPin('1234', cfgStore.cfg.pin)).toBe(true);
    w.unmount();
  });

  it('cambiar el PIN dos veces: el segundo reemplaza al primero', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    await cfgStore.guardarCfg();

    const w = montar();
    await flushPromises();

    let inp = inputPin(w);
    await inp.setValue('1111');
    await inp.trigger('change');
    await esperarHash(cfgStore);

    inp = inputPin(w);
    await inp.setValue('2222');
    await inp.trigger('change');
    await flushPromises();
    // Cambiar un PIN ya configurado pide el PIN actual (1111)
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(true);
    ui.prompt.value = '1111';
    ui.okPrompt();
    // esperarHash no basta: el PIN anterior ya era hash. Esperar a que
    // el guardado sea el del PIN nuevo (verificación + hash, PBKDF2).
    const fin = Date.now() + 30000;
    while (Date.now() < fin && !(await verificarPin('2222', cfgStore.cfg.pin))) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(await verificarPin('2222', cfgStore.cfg.pin)).toBe(true);
    expect(await verificarPin('1111', cfgStore.cfg.pin)).toBe(false);
    w.unmount();
  }, 60000);

  it('desactivar el toggle pide el PIN actual y no corrompe el PIN', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    cfgStore.cfg.pin = '1234';
    await cfgStore.guardarCfg();
    const hash = cfgStore.cfg.pin;

    const w = montar();
    await flushPromises();

    // apagar el switch
    const sw = w
      .findAll('input[type=checkbox]')
      .find((c) => c.element.closest('.set-row')?.textContent?.includes('PIN'));
    await sw.setValue(false);
    await flushPromises();

    // Desactivar pide el PIN actual: sin verificarlo sigue activo
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(true);
    expect(cfgStore.cfg.pinActivo).toBe(true);
    ui.prompt.value = '1234';
    ui.okPrompt();
    // La verificación es PBKDF2: esperar a que el PIN se desactive
    const fin = Date.now() + 30000;
    while (Date.now() < fin && cfgStore.cfg.pinActivo) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(cfgStore.cfg.pinActivo).toBe(false);
    // el hash se conserva: reactivar debe revivir el mismo PIN
    expect(cfgStore.cfg.pin).toBe(hash);
    w.unmount();
  });

  it('hint "PIN configurado" visible solo cuando existe PIN', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    await cfgStore.guardarCfg();

    const w = montar();
    await flushPromises();
    expect(w.text()).not.toContain('PIN configurado');

    const inp = inputPin(w);
    await inp.setValue('9999');
    await inp.trigger('change');
    await flushPromises();

    expect(w.text()).toContain('PIN configurado');
    w.unmount();
  });
});
