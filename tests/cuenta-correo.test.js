/**
 * Login por correo y contraseña (Lote A2, Hito 4) + elección de tienda (D11).
 *
 * Sin auto-registro (Corrección 1): el jefe crea las cuentas; aquí solo se
 * entra con una cuenta que ya existe. La sesión es la misma `sesionCorreo`
 * que usa Google (una sola sesión, no dos) y `salirDeNube` cierra también
 * la sesión de correo (mismo `signOut`, misma sesión persistida).
 *
 * El cliente Supabase es falso (mock): ninguna prueba toca la red ni el
 * proyecto real. El mock de `../src/sync/nube` delega en la implementación
 * real por defecto, así que las pruebas de `entrarConCorreo`/`salirDeNube`
 * ejercen el código real con el cliente falso; solo las pruebas del
 * componente sustituyen `entrarConCorreo` por un resultado prefijado.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db, seguimiento } from '../src/db';
import { useNubeStore } from '../src/stores/useNubeStore';
import CuentaNube from '../src/components/CuentaNube.vue';
import { CLAVE_ENVIADO, CLAVE_TIRADO, entrarConCorreo, mensajeErrorEntrarCorreo, salirDeNube } from '../src/sync/nube';

vi.mock('../src/sync/nube', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    // Delega en la real: las pruebas de nube/store pasan su cliente falso.
    entrarConCorreo: vi.fn(async (...args) => real.entrarConCorreo(...args)),
    sesionNube: vi.fn(async () => null),
    entrarConGoogle: vi.fn(async () => {}),
    googleListo: vi.fn(async () => true),
    alVolverDeGoogle: vi.fn(() => () => {}),
  };
});
vi.mock('../src/stores/recarga', () => ({ recargarTodoStores: vi.fn(async () => {}) }));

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

const CORREO = 'dueño@example.com';
const CLAVE = 'clave-temporal-123';

/** Cliente Supabase falso: solo auth, con el resultado que se le pida. */
function clienteFalso(resultado) {
  return {
    auth: {
      signInWithPassword: vi.fn(async () => resultado),
      signOut: vi.fn(async () => ({ error: null })),
    },
  };
}

function sesionOk(correo = CORREO) {
  return {
    data: { user: { email: correo }, session: { user: { email: correo } } },
    error: null,
  };
}

function errorCredenciales() {
  return {
    data: { user: null, session: null },
    error: { message: 'Invalid login credentials', code: 'invalid_credentials', status: 400 },
  };
}

let w;

async function esperar(cond, ms = 3000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function clickBoton(texto) {
  const btn = w.findAll('button').filter((b) => b.text().includes(texto));
  expect(btn.length, `falta el botón «${texto}»`).toBeGreaterThan(0);
  await btn[0].trigger('click');
  await flushPromises();
}

async function montarSinSesion() {
  w = mount(CuentaNube, { props: { abierto: true }, global: { stubs: { teleport: true } } });
  await flushPromises();
  // La vuelta manual tras entrar no toca la red en estas pruebas.
  useNubeStore().sincronizarAhora = vi.fn(async () => true);
  return w;
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  entrarConCorreo.mockClear();
  localStorage.clear();
  await Promise.all([db.config.clear(), db.syncMeta.clear()]);
});

afterEach(() => {
  w?.unmount();
  w = undefined;
});

// ============================================================
// entrarConCorreo: el login por correo (nube, cliente falso)
// ============================================================
describe('entrarConCorreo: login con correo y contraseña', () => {
  it('login correcto devuelve la sesión con el correo', async () => {
    const cliente = clienteFalso(sesionOk());
    const sesion = await entrarConCorreo(CORREO, CLAVE, cliente);
    expect(sesion).toEqual({ correo: CORREO });
    expect(cliente.auth.signInWithPassword).toHaveBeenCalledWith({ email: CORREO, password: CLAVE });
  });

  it('credenciales malas: error claro en español, sin reintentos', async () => {
    const cliente = clienteFalso(errorCredenciales());
    await expect(entrarConCorreo(CORREO, 'clave-mala', cliente)).rejects.toThrow(
      'Correo o clave incorrectos. Revisa el correo y la clave e inténtalo de nuevo.'
    );
    expect(cliente.auth.signInWithPassword).toHaveBeenCalledTimes(1);
  });

  it('sin internet: error de red en español', async () => {
    const cliente = clienteFalso(null);
    cliente.auth.signInWithPassword.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(entrarConCorreo(CORREO, CLAVE, cliente)).rejects.toThrow(
      'Sin conexión a internet. Revisa la conexión e inténtalo de nuevo.'
    );
  });

  it('correo o clave vacíos no llaman a Supabase', async () => {
    const cliente = clienteFalso(sesionOk());
    await expect(entrarConCorreo('', CLAVE, cliente)).rejects.toThrow('Escribe el correo y la clave.');
    await expect(entrarConCorreo('  ', CLAVE, cliente)).rejects.toThrow('Escribe el correo y la clave.');
    await expect(entrarConCorreo(CORREO, '', cliente)).rejects.toThrow('Escribe el correo y la clave.');
    expect(cliente.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('el correo se limpia de espacios antes de entrar', async () => {
    const cliente = clienteFalso(sesionOk());
    await entrarConCorreo('  ' + CORREO + ' ', CLAVE, cliente);
    expect(cliente.auth.signInWithPassword).toHaveBeenCalledWith({ email: CORREO, password: CLAVE });
  });
});

describe('mensajeErrorEntrarCorreo: clasificación', () => {
  it('invalid_credentials es correo/clave incorrectos', () => {
    expect(mensajeErrorEntrarCorreo({ code: 'invalid_credentials', message: 'x' })).toContain(
      'Correo o clave incorrectos'
    );
    expect(mensajeErrorEntrarCorreo(new Error('Invalid login credentials'))).toContain('Correo o clave incorrectos');
  });

  it('fallo de red es «sin internet»', () => {
    expect(mensajeErrorEntrarCorreo(new TypeError('Failed to fetch'))).toContain('Sin conexión a internet');
    expect(mensajeErrorEntrarCorreo({ status: 503, message: 'Service Unavailable' })).toContain(
      'Sin conexión a internet'
    );
  });

  it('el AuthRetryableFetchError de supabase-js (status 0, red caída) es «sin internet»', () => {
    // Así llega el fallo de red real: auth-js envuelve el TypeError en
    // AuthRetryableFetchError con status 0; sin tratar el 0, el login
    // decía el genérico «No se pudo entrar» (cazado en Chromium real).
    expect(
      mensajeErrorEntrarCorreo({ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 })
    ).toContain('Sin conexión a internet');
  });

  it('otro error es genérico, sin detalles técnicos', () => {
    expect(mensajeErrorEntrarCorreo(new Error('algo raro del servidor'))).toBe(
      'No se pudo entrar. Inténtalo de nuevo.'
    );
  });
});

// ============================================================
// salirDeNube: salir cierra también la sesión de correo
// ============================================================
describe('salirDeNube: salir cierra la sesión de correo', () => {
  it('llama a signOut (la misma sesión que Google) y borra los cursores', async () => {
    await db.syncMeta.put({ clave: CLAVE_ENVIADO, value: 12 });
    await db.syncMeta.put({ clave: CLAVE_TIRADO, value: 34 });
    const cliente = clienteFalso(sesionOk());

    await salirDeNube({ db, seg: seguimiento }, {}, cliente);

    expect(cliente.auth.signOut).toHaveBeenCalledTimes(1);
    expect(await db.syncMeta.get(CLAVE_ENVIADO)).toBeUndefined();
    expect(await db.syncMeta.get(CLAVE_TIRADO)).toBeUndefined();
  });

  it('si signOut falla, salir lanza el error (no finge haber salido)', async () => {
    const cliente = clienteFalso(sesionOk());
    cliente.auth.signOut.mockResolvedValue({ error: new Error('Network Error') });
    await expect(salirDeNube({ db, seg: seguimiento }, {}, cliente)).rejects.toThrow('Network Error');
  });
});

// ============================================================
// Store: la misma sesionCorreo para correo y Google
// ============================================================
describe('useNubeStore: sesión por correo en la misma sesionCorreo', () => {
  it('entrarConCorreo pone sesionCorreo (la que ya usa Google)', async () => {
    const nube = useNubeStore();
    const cliente = clienteFalso(sesionOk());
    const sesion = await nube.entrarConCorreo(CORREO, CLAVE, cliente);
    expect(sesion).toEqual({ correo: CORREO });
    expect(nube.sesionCorreo).toBe(CORREO);
    expect(nube.estado).toBe('sin-sincronizar');
  });

  it('credenciales malas no ponen sesión', async () => {
    const nube = useNubeStore();
    await expect(nube.entrarConCorreo(CORREO, 'mala', clienteFalso(errorCredenciales()))).rejects.toThrow(
      'Correo o clave incorrectos'
    );
    expect(nube.sesionCorreo).toBeNull();
  });
});

describe('useNubeStore: elección de tienda (D11)', () => {
  it('elegirTienda guarda la elección y sobrevive a recargar el store', async () => {
    const nube = useNubeStore();
    await nube.elegirTienda('crear');
    expect(nube.eleccionTienda).toBe('crear');
    expect((await db.config.get('eleccionTienda'))?.value).toBe('crear');

    nube.eleccionTienda = null;
    await nube.cargarUltimaSync();
    expect(nube.eleccionTienda).toBe('crear');
  });

  it('cerrar sesión borra la elección (pertenece a la cuenta, no al teléfono)', async () => {
    const nube = useNubeStore();
    await nube.elegirTienda('unirme');
    nube.setSesion(null);
    expect(nube.eleccionTienda).toBeNull();
    await flushPromises();
    expect(await db.config.get('eleccionTienda')).toBeUndefined();
  });

  it('elegirTienda(null) quita la elección', async () => {
    const nube = useNubeStore();
    await nube.elegirTienda('crear');
    await nube.elegirTienda(null);
    expect(nube.eleccionTienda).toBeNull();
    expect(await db.config.get('eleccionTienda')).toBeUndefined();
  });
});

// ============================================================
// Componente: formulario de correo, sin registro, elección D11
// ============================================================
describe('CuentaNube: entrar con correo', () => {
  it('muestra el formulario de correo y clave, sin ninguna vía de registro', async () => {
    await montarSinSesion();

    expect(w.find('input[type="email"]').exists()).toBe(true);
    expect(w.find('input[type="password"]').exists()).toBe(true);
    expect(w.findAll('button').filter((b) => b.text().includes('Entrar con correo')).length).toBe(1);
    // Sin auto-registro (Corrección 1): ni botón ni ruta ni texto de registrarse.
    expect(w.text()).not.toContain('Registrarse');
    expect(w.text()).not.toContain('Crear cuenta');
    expect(w.text()).not.toMatch(/reg[ií]strate/i);
    // Y explica quién crea las cuentas.
    expect(w.text()).toContain('La crea el jefe de tu tienda');
    // Google sigue ahí como segunda vía.
    expect(w.findAll('button').filter((b) => b.text().includes('Entrar con Google')).length).toBe(1);
  });

  it('entrar con correo correcto inicia la sesión y borra la clave del formulario', async () => {
    entrarConCorreo.mockResolvedValue({ correo: CORREO });
    await montarSinSesion();

    await w.find('input[type="email"]').setValue(CORREO);
    await w.find('input[type="password"]').setValue(CLAVE);
    await clickBoton('Entrar con correo');

    await esperar(() => useNubeStore().sesionCorreo === CORREO);
    expect(useNubeStore().sesionCorreo).toBe(CORREO);
    // Al entrar, el formulario (y con él la clave) desaparece de la vista.
    expect(w.find('input[type="password"]').exists()).toBe(false);
    expect(w.text()).toContain('Sesión iniciada como');
  });

  it('credenciales malas muestran el error en español y no inician sesión', async () => {
    entrarConCorreo.mockRejectedValue(new Error('Correo o clave incorrectos. Revisa el correo y la clave.'));
    await montarSinSesion();

    await w.find('input[type="email"]').setValue(CORREO);
    await w.find('input[type="password"]').setValue('mala');
    await clickBoton('Entrar con correo');

    await esperar(() => w.text().includes('Correo o clave incorrectos'));
    expect(w.text()).toContain('Correo o clave incorrectos');
    expect(useNubeStore().sesionCorreo).toBeNull();
  });

  it('sin internet muestra el error de conexión', async () => {
    entrarConCorreo.mockRejectedValue(new Error('Sin conexión a internet. Revisa la conexión.'));
    await montarSinSesion();

    await w.find('input[type="email"]').setValue(CORREO);
    await w.find('input[type="password"]').setValue(CLAVE);
    await clickBoton('Entrar con correo');

    await esperar(() => w.text().includes('Sin conexión a internet'));
    expect(useNubeStore().sesionCorreo).toBeNull();
  });
});

describe('CuentaNube: elección «Crear mi tienda / Unirme a una tienda» (D11)', () => {
  async function montarConSesion() {
    await montarSinSesion();
    useNubeStore().setSesion(CORREO);
    await flushPromises();
    return w;
  }

  it('con sesión y sin elección muestra los dos botones', async () => {
    await montarConSesion();
    expect(w.findAll('button').filter((b) => b.text().includes('Crear mi tienda')).length).toBe(1);
    expect(w.findAll('button').filter((b) => b.text().includes('Unirme a una tienda')).length).toBe(1);
  });

  it('elegir «Crear mi tienda» guarda la elección y se puede cambiar', async () => {
    await montarConSesion();
    await clickBoton('Crear mi tienda');

    await esperar(() => useNubeStore().eleccionTienda === 'crear');
    expect(useNubeStore().eleccionTienda).toBe('crear');
    expect(w.text()).toContain('Elegiste:');
    expect(w.text()).toContain('Crear mi tienda');
    expect((await db.config.get('eleccionTienda'))?.value).toBe('crear');

    await clickBoton('Cambiar elección');
    await esperar(() => useNubeStore().eleccionTienda === null);
    expect(w.findAll('button').filter((b) => b.text().includes('Unirme a una tienda')).length).toBe(1);
  });

  it('elegir «Unirme a una tienda» guarda la elección', async () => {
    await montarConSesion();
    await clickBoton('Unirme a una tienda');

    await esperar(() => useNubeStore().eleccionTienda === 'unirme');
    expect(w.text()).toContain('Unirme a una tienda');
    expect((await db.config.get('eleccionTienda'))?.value).toBe('unirme');
  });
});
