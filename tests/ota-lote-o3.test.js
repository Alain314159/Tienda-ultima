/**
 * Lote O3 (OTA): UI en Ajustes → panel «Actualizaciones de la app».
 *
 * El panel (StatusPanel.vue) muestra la versión instalada, la última
 * comprobación, el rollback y el último error; busca actualizaciones,
 * descarga con progreso + pausa/reanudación, pregunta por datos móviles
 * en el propio panel (Sí/No, el No queda guardado), y permite volver a
 * la versión del APK (con confirmación).
 *
 * El módulo '../sync/ota' se mockea parcialmente (las funciones
 * asíncronas son vi.fn; `estadoOta` es un ref controlable desde aquí).
 * La plataforma se mockea (nativo/web) y el toast también.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

const mocks = vi.hoisted(() => ({
  nativo: true,
  estadoOta: null,
  cargarEstadoOta: vi.fn(),
  comprobarActualizacion: vi.fn(),
  descargarActualizacion: vi.fn(),
  volverVersionAnterior: vi.fn(),
  versionInstalada: vi.fn(),
  manifiestoGuardado: vi.fn(),
  descargaGuardada: vi.fn(),
  pausarDescarga: vi.fn(),
  rechazarDescargaDatos: vi.fn(),
  toastMsg: vi.fn(),
}));

// R3 P1 (revisión final): StatusPanel migró a reka-ui Dialog; el Dialog
// real no renderiza su contenido en happy-dom, así que se usa el mismo stub
// passthrough que en tests/accesibilidad-r11.test.js.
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

vi.mock('../src/sync/ota', async (importOriginal) => {
  const real = await importOriginal();
  const { ref } = await import('vue');
  const estadoOta = ref({
    listo: true,
    bundleActual: null,
    bundleAnterior: null,
    huboRollback: false,
    ultimaComprobacion: null,
    disponible: false,
    versionDisponible: null,
    descargando: false,
    progreso: null,
    ultimoError: null,
  });
  mocks.estadoOta = estadoOta;
  return {
    ...real,
    estadoOta,
    cargarEstadoOta: mocks.cargarEstadoOta,
    comprobarActualizacion: mocks.comprobarActualizacion,
    descargarActualizacion: mocks.descargarActualizacion,
    volverVersionAnterior: mocks.volverVersionAnterior,
    versionInstalada: mocks.versionInstalada,
    manifiestoGuardado: mocks.manifiestoGuardado,
    descargaGuardada: mocks.descargaGuardada,
    pausarDescarga: mocks.pausarDescarga,
    rechazarDescargaDatos: mocks.rechazarDescargaDatos,
  };
});

vi.mock('../src/services/platform', () => ({
  esNativo: () => mocks.nativo,
  plataforma: () => (mocks.nativo ? 'android' : 'web'),
}));

vi.mock('../src/utils/toast', () => ({
  toastMsg: mocks.toastMsg,
}));

import FilaActualizaciones from '../src/components/FilaActualizaciones.vue';
import AppIcon from '../src/components/AppIcon.vue';
import { useUIStore } from '../src/stores/useUIStore';

const MANIFIESTO = {
  version: '6.1.0',
  bundleId: '6.1.0',
  url: 'https://tienda-pro-ota.pages.dev/bundle-6.1.0.zip',
  sha256: 'a'.repeat(64),
  signature: 'ZmlybWE=',
  size: 1234567,
  minNativeVersion: '6.0.0',
  minNativeVersionCode: 60000,
  dexieSchemaVersion: 16,
  publishedAt: '2026-12-07T12:00:00.000Z',
  manifestSignature: 'firma-manifiesto',
  notes: 'Correcciones',
};

function estadoInicial() {
  return {
    listo: true,
    bundleActual: null,
    bundleAnterior: null,
    huboRollback: false,
    ultimaComprobacion: null,
    disponible: false,
    versionDisponible: null,
    descargando: false,
    progreso: null,
    ultimoError: null,
  };
}

function montar() {
  return mount(FilaActualizaciones, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

/** Busca un botón por su texto (o null si no está). */
function boton(w, texto) {
  const b = w.findAll('button').find((x) => x.text().includes(texto));
  return b ?? null;
}

beforeEach(async () => {
  setActivePinia(createPinia());
  mocks.nativo = true;
  mocks.estadoOta.value = estadoInicial();
  vi.clearAllMocks();
  mocks.cargarEstadoOta.mockResolvedValue(mocks.estadoOta.value);
  // En web no hay versión nativa (la real devuelve null).
  mocks.versionInstalada.mockImplementation(async () =>
    mocks.nativo ? { version: '6.0.0', versionCode: 60000 } : null
  );
  mocks.manifiestoGuardado.mockResolvedValue(null);
  mocks.descargaGuardada.mockResolvedValue(null);
  mocks.comprobarActualizacion.mockResolvedValue({ disponible: false, motivo: 'actualizado' });
  mocks.descargarActualizacion.mockResolvedValue({ ok: true, bundleId: '6.1.0' });
  mocks.volverVersionAnterior.mockResolvedValue({ destino: 'anterior', version: '6.0.1' });
  mocks.rechazarDescargaDatos.mockResolvedValue(undefined);
  await flushPromises();
});

describe('O3: el panel muestra el estado OTA', () => {
  it('muestra la versión del APK y «nunca» si no se ha comprobado', async () => {
    const w = montar();
    await flushPromises();
    expect(w.text()).toContain('6.0.0 (APK)');
    expect(w.text()).toContain('nunca');
    w.unmount();
  });

  it('muestra el bundle OTA en uso y la última comprobación', async () => {
    mocks.estadoOta.value.bundleActual = '6.1.0';
    mocks.estadoOta.value.ultimaComprobacion = '2026-12-07T12:00:00.000Z';
    const w = montar();
    await flushPromises();
    expect(w.text()).toContain('Instalada: 6.0.0 (actualización 6.1.0)');
    expect(w.text()).not.toContain('nunca');
    w.unmount();
  });

  it('avisa si hubo rollback y muestra el último error', async () => {
    mocks.estadoOta.value.huboRollback = true;
    mocks.estadoOta.value.ultimoError = {
      mensaje: 'La actualización no pasó la verificación',
      fecha: '2026-12-07T12:00:00.000Z',
      version: '6.1.0',
    };
    const w = montar();
    await flushPromises();
    expect(w.text()).toContain('no arrancó');
    expect(w.text()).toContain('no pasó la verificación');
    w.unmount();
  });

  it('en web avisa que OTA solo funciona en la app instalada', async () => {
    mocks.nativo = false;
    const w = montar();
    await flushPromises();
    expect(w.text()).toContain('en el navegador se actualiza sola al recargar');
    w.unmount();
  });

  it('en web no hay botones OTA: ni «Buscar actualizaciones» ni descargar (W5, 2026-12-09)', async () => {
    mocks.nativo = false;
    const w = montar();
    await flushPromises();
    expect(boton(w, 'Buscar actualizaciones')).toBeNull();
    expect(boton(w, 'Descargar actualización')).toBeNull();
    expect(boton(w, 'Volver a la versión anterior')).toBeNull();
    // La explicación sí queda: en web la app se actualiza al recargar.
    expect(w.text()).toContain('en el navegador se actualiza sola');
    w.unmount();
  });
});

describe('O3: buscar actualizaciones', () => {
  it('encuentra la 6.1.0 y la descarga en el mismo flujo, sin Ver detalles', async () => {
    // El mock replica el efecto real: al haber actualización, el estado
    // queda como disponible (la real lo hace dentro de comprobarActualizacion).
    mocks.comprobarActualizacion.mockImplementation(async () => {
      mocks.estadoOta.value.disponible = true;
      mocks.estadoOta.value.versionDisponible = '6.1.0';
      return { disponible: true, manifiesto: MANIFIESTO };
    });
    const w = montar();
    await flushPromises();
    await boton(w, 'Buscar actualizaciones')?.trigger('click');
    await flushPromises();
    expect(mocks.comprobarActualizacion).toHaveBeenCalledWith({ forzar: true });
    expect(mocks.descargarActualizacion).toHaveBeenCalledWith(MANIFIESTO, { permitirDatos: false });
    expect(w.text()).toContain('Actualización lista');
    expect(boton(w, 'Descargar actualización')).toBeNull();
    expect(boton(w, 'Ver detalles')).toBeNull();
    w.unmount();
  });

  it('si ya está actualizada, lo dice y no ofrece descargar', async () => {
    const w = montar();
    await flushPromises();
    await boton(w, 'Buscar actualizaciones')?.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Ya tienes la última versión');
    expect(boton(w, 'Descargar actualización')).toBeNull();
    w.unmount();
  });

  it('si hace falta APK, lo dice claro (no promete OTA)', async () => {
    mocks.comprobarActualizacion.mockResolvedValue({ disponible: false, motivo: 'esquema-nuevo' });
    const w = montar();
    await flushPromises();
    await boton(w, 'Buscar actualizaciones')?.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('exige reinstalar la app');
    w.unmount();
  });
});

describe('O3: descargar, pausar y reanudar', () => {
  it('descarga OK: avisa que se aplicará al reiniciar', async () => {
    mocks.manifiestoGuardado.mockResolvedValue(MANIFIESTO);
    mocks.estadoOta.value.disponible = true;
    mocks.comprobarActualizacion.mockResolvedValue({ disponible: true, manifiesto: MANIFIESTO });
    const w = montar();
    await flushPromises();
    await boton(w, 'Buscar actualizaciones')?.trigger('click');
    await flushPromises();
    expect(mocks.descargarActualizacion).toHaveBeenCalledWith(MANIFIESTO, { permitirDatos: false });
    expect(w.text()).toContain('se aplicará al cerrar y abrir');
    expect(mocks.toastMsg).toHaveBeenCalled();
    w.unmount();
  });

  it('muestra el progreso y el botón Pausar mientras descarga', async () => {
    mocks.estadoOta.value.descargando = true;
    mocks.estadoOta.value.progreso = { descargado: 600000, total: 1200000 };
    const w = montar();
    await flushPromises();
    expect(w.text()).toContain('Descargando');
    expect(w.text()).toContain('50%');
    expect(boton(w, 'Pausar')).not.toBeNull();
    await boton(w, 'Pausar')?.trigger('click');
    expect(mocks.pausarDescarga).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('descarga a medias al abrir: ofrece reanudarla', async () => {
    mocks.manifiestoGuardado.mockResolvedValue(MANIFIESTO);
    mocks.descargaGuardada.mockResolvedValue({
      bundleId: '6.1.0',
      version: '6.1.0',
      url: MANIFIESTO.url,
      sha256: MANIFIESTO.sha256,
      signature: MANIFIESTO.signature,
      descargado: 300000,
      total: MANIFIESTO.size,
    });
    const w = montar();
    await flushPromises();
    expect(w.text()).toContain('descarga a medias');
    expect(boton(w, 'Reanudar descarga')).not.toBeNull();
    await boton(w, 'Reanudar descarga')?.trigger('click');
    await flushPromises();
    expect(mocks.descargarActualizacion).toHaveBeenCalledWith(MANIFIESTO, { permitirDatos: false });
    w.unmount();
  });

  it('si se corta la red, avisa que quedó guardada para reanudar', async () => {
    mocks.manifiestoGuardado.mockResolvedValue(MANIFIESTO);
    mocks.estadoOta.value.disponible = true;
    mocks.comprobarActualizacion.mockResolvedValue({ disponible: true, manifiesto: MANIFIESTO });
    mocks.descargarActualizacion.mockResolvedValue({ ok: false, motivo: 'red' });
    const w = montar();
    await flushPromises();
    await boton(w, 'Buscar actualizaciones')?.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('quedó guardada para reanudar');
    w.unmount();
  });
});

describe('O3: datos móviles (pregunta solo con el ajuste activo)', () => {
  it('pregunta en el panel; Sí descarga con datos, No lo rechaza y queda guardado', async () => {
    mocks.manifiestoGuardado.mockResolvedValue(MANIFIESTO);
    mocks.estadoOta.value.disponible = true;
    mocks.comprobarActualizacion.mockResolvedValue({ disponible: true, manifiesto: MANIFIESTO });
    mocks.descargarActualizacion
      .mockResolvedValueOnce({ ok: false, motivo: 'necesita-permiso-datos' })
      .mockResolvedValueOnce({ ok: true, bundleId: '6.1.0' });
    const w = montar();
    await flushPromises();
    await boton(w, 'Buscar actualizaciones')?.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('se descargaría con datos móviles');
    expect(w.text()).toContain('1,2 MB');
    // Sí: descarga con datos.
    await boton(w, 'Sí, descargar')?.trigger('click');
    await flushPromises();
    expect(mocks.descargarActualizacion).toHaveBeenCalledWith(MANIFIESTO, { permitirDatos: true });
    expect(w.text()).toContain('se aplicará al cerrar y abrir');
    w.unmount();
  });

  it('No: guarda el rechazo y no vuelve a ofrecer descargar con datos', async () => {
    mocks.manifiestoGuardado.mockResolvedValue(MANIFIESTO);
    mocks.estadoOta.value.disponible = true;
    mocks.comprobarActualizacion.mockResolvedValue({ disponible: true, manifiesto: MANIFIESTO });
    mocks.descargarActualizacion.mockResolvedValue({ ok: false, motivo: 'necesita-permiso-datos' });
    const w = montar();
    await flushPromises();
    await boton(w, 'Buscar actualizaciones')?.trigger('click');
    await flushPromises();
    await boton(w, 'No, ahora no')?.trigger('click');
    await flushPromises();
    expect(mocks.rechazarDescargaDatos).toHaveBeenCalledWith('6.1.0');
    expect(w.text()).toContain('No se descargará con datos móviles');
    expect(w.text()).toContain('cuando haya conexión WiFi');
    expect(w.text()).not.toContain('¿Desea');
    w.unmount();
  });
});

describe('O3: volver a la versión anterior', () => {
  it('solo aparece si se usa un bundle OTA; pide confirmación y vuelve', async () => {
    mocks.estadoOta.value.bundleActual = '6.1.0';
    const w = montar();
    await flushPromises();
    expect(boton(w, 'Volver a la versión anterior')).not.toBeNull();
    await boton(w, 'Volver a la versión anterior')?.trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toContain('Volver a la versión anterior');
    ui.okConfirm();
    await flushPromises();
    expect(mocks.volverVersionAnterior).toHaveBeenCalledTimes(1);
    expect(w.text()).toContain('Se volverá a la versión 6.0.1 al reiniciar');
    w.unmount();
  });

  it('no aparece si se usa el bundle del APK', async () => {
    const w = montar();
    await flushPromises();
    expect(boton(w, 'Volver a la versión anterior')).toBeNull();
    w.unmount();
  });
});
