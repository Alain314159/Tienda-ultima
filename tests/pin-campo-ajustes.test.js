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
 *   - El hint "PIN configurado ✓" aparece solo cuando hay PIN.
 *
 * Oleada 1, extra #44 (pruebas web): PIN nuevo CON repetición y botón
 * explícito; el interruptor no se enciende (ni se persiste) antes de
 * teclear; si los dos campos no coinciden no se guarda nada, así un
 * error de dedo no deja un PIN desconocido.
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

/** El input de PIN nuevo (solo existe con el formulario visible) */
function inputPin(w) {
  return w.find('#aj-pin-nuevo');
}
function inputRepite(w) {
  return w.find('#aj-pin-repite');
}
function interruptorPin(w) {
  return w.findAll('input[type=checkbox]').find((c) => c.element.closest('.set-row')?.textContent?.includes('PIN'));
}
/** Teclea el PIN dos veces y pulsa «Guardar PIN». */
async function guardarPin(w, pin, repite = pin) {
  await inputPin(w).setValue(pin);
  await inputRepite(w).setValue(repite);
  await w.find('[data-accion="guardar-pin"]').trigger('click');
  await flushPromises();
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
    await limpiarDB();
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

  it('escribir el PIN dos veces y guardar lo guarda hasheado y limpia los campos', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    await cfgStore.guardarCfg();

    const w = montar();
    await flushPromises();

    const inp = inputPin(w);
    await guardarPin(w, '5678');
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

  it('guardar con los campos VACÍOS conserva el PIN existente', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pinActivo = true;
    cfgStore.cfg.pin = '1234';
    await cfgStore.guardarCfg();
    const hashAntes = cfgStore.cfg.pin;

    const w = montar();
    await flushPromises();

    await w.find('[data-accion="guardar-pin"]').trigger('click');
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

    await guardarPin(w, '1111');
    await esperarHash(cfgStore);

    await guardarPin(w, '2222');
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
    const sw = interruptorPin(w);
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

    await guardarPin(w, '9999');

    expect(w.text()).toContain('PIN configurado');
    w.unmount();
  });

  it('#44: el interruptor no se enciende ni se persiste antes de teclear; no coincidir no guarda nada', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    expect(cfgStore.cfg.pin).toBeFalsy();
    expect(cfgStore.cfg.pinActivo).toBe(false);

    const w = montar();
    await flushPromises();
    const sw = interruptorPin(w);
    expect(sw.element.checked).toBe(false);
    expect(inputPin(w).exists()).toBe(false);

    // Encender = abrir el formulario, nada más.
    await sw.setValue(true);
    await flushPromises();
    expect(inputPin(w).exists()).toBe(true);
    expect(inputRepite(w).exists()).toBe(true);
    expect(interruptorPin(w).element.checked).toBe(false);
    expect(cfgStore.cfg.pinActivo).toBe(false);
    expect((await db.config.get('cfg'))?.value?.pinActivo).not.toBe(true);

    // Error de dedo en la repetición: no se guarda nada.
    await guardarPin(w, '1234', '1235');
    expect(w.text()).toContain('Los dos PIN no coinciden');
    expect(cfgStore.cfg.pin).toBeFalsy();
    expect(cfgStore.cfg.pinActivo).toBe(false);
    expect(interruptorPin(w).element.checked).toBe(false);

    // Coincidiendo sí: se guarda hasheado y el interruptor se enciende.
    await guardarPin(w, '1234', '1234');
    await esperarHash(cfgStore);
    expect(cfgStore.cfg.pinActivo).toBe(true);
    expect(interruptorPin(w).element.checked).toBe(true);
    expect(await verificarPin('1234', cfgStore.cfg.pin)).toBe(true);
    w.unmount();
  }, 60000);

  it('#44: cancelar la creación no guarda nada y cierra el formulario', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    const w = montar();
    await flushPromises();
    await interruptorPin(w).setValue(true);
    await flushPromises();
    await inputPin(w).setValue('4321');
    await w.find('[data-accion="cancelar-pin"]').trigger('click');
    await flushPromises();
    expect(inputPin(w).exists()).toBe(false);
    expect(cfgStore.cfg.pin).toBeFalsy();
    expect(cfgStore.cfg.pinActivo).toBe(false);
    w.unmount();
  });

  it('#44: pinActivo heredado sin PIN se apaga al cargar y pedirPin no bloquea', async () => {
    await db.config.put({ key: 'cfg', value: { pinActivo: true, pin: '' } });
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    expect(cfgStore.cfg.pinActivo).toBe(false);
    let ejecutado = false;
    useUIStore().pedirPin(() => {
      ejecutado = true;
    });
    expect(ejecutado).toBe(true);
  });
});

describe('AjustesModal: reactivar un PIN desactivado exige demostrar el anterior', () => {
  beforeEach(async () => {
    await limpiarDB();
    localStorage.clear();
    setActivePinia(createPinia());
    await flushPromises();
  });

  /** PIN guardado (hash) pero desactivado, como queda tras apagarlo. */
  async function pinDesactivado() {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pin = '1234';
    cfgStore.cfg.pinActivo = false;
    await cfgStore.guardarCfg(); // hashea y persiste desactivado
    expect(esPinHasheado(cfgStore.cfg.pin)).toBe(true);
    expect(cfgStore.cfg.pinActivo).toBe(false);
    return cfgStore;
  }

  it('encender el interruptor pide el PIN anterior; sin demostrarlo sigue desactivado', async () => {
    const cfgStore = await pinDesactivado();
    const w = montar();
    await flushPromises();
    const sw = interruptorPin(w);
    expect(sw.element.checked).toBe(false);

    await sw.setValue(true);
    await flushPromises();
    const ui = useUIStore();
    // No revive solo: pide el PIN anterior y nada se persiste encendido.
    expect(ui.prompt.activo).toBe(true);
    expect(cfgStore.cfg.pinActivo).toBe(false);
    expect((await db.config.get('cfg'))?.value?.pinActivo).not.toBe(true);

    // PIN incorrecto: sigue desactivado.
    ui.prompt.value = '9999';
    ui.okPrompt();
    const finFallo = Date.now() + 30000;
    while (Date.now() < finFallo && !localStorage.getItem('tp_pin_bloqueo')) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(cfgStore.cfg.pinActivo).toBe(false);

    // PIN correcto: recién ahí se reactiva el mismo PIN guardado.
    await interruptorPin(w).setValue(true);
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    ui.prompt.value = '1234';
    ui.okPrompt();
    const fin = Date.now() + 30000;
    while (Date.now() < fin && !cfgStore.cfg.pinActivo) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(cfgStore.cfg.pinActivo).toBe(true);
    expect(await verificarPin('1234', cfgStore.cfg.pin)).toBe(true);
    w.unmount();
  }, 60000);

  it('cancelar la reactivación deja el PIN desactivado', async () => {
    const cfgStore = await pinDesactivado();
    const w = montar();
    await flushPromises();
    await interruptorPin(w).setValue(true);
    await flushPromises();
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(true);
    ui.cancelPrompt();
    await flushPromises();
    expect(cfgStore.cfg.pinActivo).toBe(false);
    expect((await db.config.get('cfg'))?.value?.pinActivo).not.toBe(true);
    w.unmount();
  }, 60000);

  it('pedirPin con aunqueDesactivado verifica aunque el PIN esté desactivado', async () => {
    const cfgStore = useConfigStore();
    await cfgStore.cargarCfg();
    cfgStore.cfg.pin = '1234'; // legacy en claro: verificación directa
    cfgStore.cfg.pinActivo = false;
    const ui = useUIStore();

    // Sin la opción, un PIN desactivado no bloquea las operaciones
    // sensibles (lo apagó el dueño a sabiendas): comportamiento de siempre.
    let directo = false;
    ui.pedirPin(() => {
      directo = true;
    });
    expect(directo).toBe(true);
    expect(ui.prompt.activo).toBe(false);

    // Con la opción (reactivar/cambiar), sí exige demostrar el anterior.
    let ejecutado = false;
    ui.pedirPin(
      () => {
        ejecutado = true;
      },
      { aunqueDesactivado: true }
    );
    expect(ui.prompt.activo).toBe(true);
    expect(ejecutado).toBe(false);
    ui.prompt.value = '9999';
    ui.okPrompt();
    await flushPromises();
    expect(ejecutado).toBe(false);

    ui.pedirPin(
      () => {
        ejecutado = true;
      },
      { aunqueDesactivado: true }
    );
    ui.prompt.value = '1234';
    ui.okPrompt();
    await flushPromises();
    expect(ejecutado).toBe(true);
  });
});
