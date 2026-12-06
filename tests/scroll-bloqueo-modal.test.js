/**
 * Bloqueo de scroll al abrir/cerrar modales (bug 2026-12-06: el scroll
 * quedaba pegado tras cerrar un modal de confirmación).
 *
 * Causa raíz: los diálogos reka-ui (ModalConfirm, ModalPrompt) tienen su
 * propio bloqueo de body y al cerrarse restauran el `overflow` que
 * capturaron al abrir — que ya era 'hidden' por el bloqueo del store.
 * El watcher corría en pre-flush y limpiaba ANTES de esa restauración,
 * así que el body quedaba con `overflow: hidden` y la página no se
 * podía desplazar. El arreglo: watcher en post-flush (la limpieza corre
 * después del desmontaje del diálogo), guardar/restaurar la posición
 * del scroll, y red de seguridad en `actualizarScrollLock` (la corre el
 * router tras cada cambio de ruta).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';

import { useUIStore } from '../src/stores/useUIStore';

/** Pone la página "desplazada" a `y` (happy-dom no tiene layout). */
function ponerScrollY(y) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
}

let scrollToSpy;

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  document.body.style.overflow = '';
  document.body.style.position = '';
  document.body.style.width = '';
  document.body.style.top = '';
  ponerScrollY(0);
  scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  scrollToSpy.mockRestore();
  ponerScrollY(0);
  document.body.style.overflow = '';
  document.body.style.position = '';
  document.body.style.width = '';
  document.body.style.top = '';
});

async function abrirConfirm(ui) {
  ui.confirmar({ titulo: 'Archivar', msg: '¿Archivar?', onOk: () => {} });
  await nextTick();
}

describe('bloqueo de scroll del modal', () => {
  it('abrir el confirm bloquea el body y guarda la posición', async () => {
    const ui = useUIStore();
    ponerScrollY(800);
    await abrirConfirm(ui);
    expect(ui.hayModalAbierto).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.position).toBe('fixed');
    expect(document.body.style.width).toBe('100%');
    expect(document.body.style.top).toBe('-800px');
  });

  it('cerrar el confirm con OK restaura el body y la posición del scroll', async () => {
    const ui = useUIStore();
    ponerScrollY(800);
    await abrirConfirm(ui);
    ui.okConfirm();
    await nextTick();
    expect(ui.hayModalAbierto).toBe(false);
    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.position).toBe('');
    expect(document.body.style.width).toBe('');
    expect(document.body.style.top).toBe('');
    expect(scrollToSpy).toHaveBeenCalledWith(0, 800);
  });

  it('cerrar el confirm con Cancelar también restaura el body', async () => {
    const ui = useUIStore();
    ponerScrollY(500);
    await abrirConfirm(ui);
    ui.confirm.activo = false;
    await nextTick();
    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.position).toBe('');
    expect(scrollToSpy).toHaveBeenCalledWith(0, 500);
  });

  it('un segundo modal encima no re-guarda la posición (scrollY es 0 con el body fijo)', async () => {
    const ui = useUIStore();
    ponerScrollY(800);
    ui.ajustesAbierto = true;
    await nextTick();
    expect(document.body.style.top).toBe('-800px');
    // Con el body fijo el navegador pone scrollY en 0: simularlo.
    ponerScrollY(0);
    await abrirConfirm(ui);
    expect(document.body.style.top).toBe('-800px');
    // Cerrar el confirm: sigue bloqueado por Ajustes.
    ui.confirm.activo = false;
    await nextTick();
    expect(ui.hayModalAbierto).toBe(true);
    expect(document.body.style.position).toBe('fixed');
    expect(scrollToSpy).not.toHaveBeenCalled();
    // Cerrar Ajustes: se restaura la posición ORIGINAL (800, no 0).
    ui.ajustesAbierto = false;
    await nextTick();
    expect(document.body.style.position).toBe('');
    expect(scrollToSpy).toHaveBeenCalledWith(0, 800);
  });

  it('red de seguridad: un overflow residual se limpia sin mover el scroll', async () => {
    const ui = useUIStore();
    // Simula la restauración de reka-ui tras cerrar el diálogo: el body
    // queda con overflow hidden sin ningún modal abierto.
    document.body.style.overflow = 'hidden';
    ui.actualizarScrollLock();
    expect(document.body.style.overflow).toBe('');
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('actualizarScrollLock sin modales ni estilos es un no-op seguro', () => {
    const ui = useUIStore();
    expect(() => ui.actualizarScrollLock()).not.toThrow();
    expect(document.body.style.overflow).toBe('');
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('cambiar de sección limpia un bloqueo residual (red de seguridad del router)', async () => {
    const router = (await import('../src/router/index')).default;
    document.body.style.overflow = 'hidden';
    await router.push({ name: 'gastos' });
    await nextTick();
    expect(document.body.style.overflow).toBe('');
    // La red de seguridad no restaura una posición vieja: el único
    // scrollTo es el del propio router (volver arriba al navegar).
    expect(scrollToSpy).not.toHaveBeenCalledWith(0, 800);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0 });
  });
});
