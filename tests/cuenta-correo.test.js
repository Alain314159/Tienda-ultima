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

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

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
    nube.setSesion('jefe@correo.com', 'google');
    await nube.elegirTienda('crear');
    expect(nube.eleccionTienda).toBe('crear');
    expect((await db.config.get('eleccionTienda'))?.value).toBe('crear');

    nube.eleccionTienda = null;
    await nube.cargarUltimaSync();
    expect(nube.eleccionTienda).toBe('crear');
  });

  it('cerrar sesión borra la elección y el método (pertenecen a la cuenta, no al teléfono)', async () => {
    const nube = useNubeStore();
    nube.setSesion('jefe@correo.com', 'google');
    await nube.elegirTienda('unirme');
    nube.setSesion(null);
    expect(nube.eleccionTienda).toBeNull();
    expect(nube.sesionMetodo).toBeNull();
    await flushPromises();
    expect(await db.config.get('eleccionTienda')).toBeUndefined();
    expect(await db.config.get('metodoSesionNube')).toBeUndefined();
  });

  it('elegirTienda(null) quita la elección', async () => {
    const nube = useNubeStore();
    nube.setSesion('jefe@correo.com', 'google');
    await nube.elegirTienda('crear');
    await nube.elegirTienda(null);
    expect(nube.eleccionTienda).toBeNull();
    expect(await db.config.get('eleccionTienda')).toBeUndefined();
  });

  it('con sesión por correo no se puede elegir crear, solo unirse (primer jefe es Google)', async () => {
    const nube = useNubeStore();
    nube.setSesion('empleado@empleados.tienda', 'correo');
    expect(nube.puedeCrearTienda).toBe(false);
    await expect(nube.elegirTienda('crear')).rejects.toThrow(/Solo quien entró con Google/);
    expect(nube.eleccionTienda).toBeNull();
    await nube.elegirTienda('unirme');
    expect(nube.eleccionTienda).toBe('unirme');
  });

  it('entrarConCorreo marca el método correo y no puede crear tienda', async () => {
    const nube = useNubeStore();
    const cliente = clienteFalso(sesionOk());
    await nube.entrarConCorreo(CORREO, CLAVE, cliente);
    expect(nube.sesionMetodo).toBe('correo');
    expect(nube.puedeCrearTienda).toBe(false);
    await flushPromises();
    expect((await db.config.get('metodoSesionNube'))?.value).toBe('correo');
    await expect(nube.elegirTienda('crear')).rejects.toThrow(/Solo quien entró con Google/);
  });

  it('el método sobrevive a recargar el store (restaurar sesión)', async () => {
    const nube = useNubeStore();
    nube.setSesion('jefe@correo.com', 'google');
    expect(nube.puedeCrearTienda).toBe(true);
    await flushPromises();
    nube.sesionMetodo = null;
    await nube.cargarUltimaSync();
    expect(nube.sesionMetodo).toBe('google');
    expect(nube.puedeCrearTienda).toBe(true);
  });

  it('cargarUltimaSync invalida una elección crear guardada con método correo', async () => {
    const nube = useNubeStore();
    await db.config.put({ key: 'eleccionTienda', value: 'crear' });
    await db.config.put({ key: 'metodoSesionNube', value: 'correo' });
    await nube.cargarUltimaSync();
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
    await w.find('section[aria-label="Entrar con correo y clave"] input[type="password"]').setValue(CLAVE);
    await clickBoton('Entrar con correo');

    await esperar(() => useNubeStore().sesionCorreo === CORREO);
    expect(useNubeStore().sesionCorreo).toBe(CORREO);
    // Al entrar, el formulario de nube (y con él la clave) desaparece de
    // la vista. El de empleado sigue visible (rediseño 2026-12-07: siempre
    // visible para que un empleado pueda entrar directo en este teléfono).
    expect(w.find('section[aria-label="Entrar con correo y clave"]').exists()).toBe(false);
    expect(w.find('section[aria-label="Entrar como empleado"]').exists()).toBe(true);
    expect(w.text()).toContain('Sesión iniciada como');
  });

  it('credenciales malas muestran el error en español y no inician sesión', async () => {
    entrarConCorreo.mockRejectedValue(new Error('Correo o clave incorrectos. Revisa el correo y la clave.'));
    await montarSinSesion();

    await w.find('input[type="email"]').setValue(CORREO);
    await w.find('section[aria-label="Entrar con correo y clave"] input[type="password"]').setValue('mala');
    await clickBoton('Entrar con correo');

    await esperar(() => w.text().includes('correo o clave incorrectos'));
    expect(w.text()).toContain('No se pudo entrar: correo o clave incorrectos.');
    expect(useNubeStore().sesionCorreo).toBeNull();
  });

  it('sin internet muestra el error de conexión', async () => {
    entrarConCorreo.mockRejectedValue(new Error('Sin conexión a internet. Revisa la conexión.'));
    await montarSinSesion();

    await w.find('input[type="email"]').setValue(CORREO);
    await w.find('section[aria-label="Entrar con correo y clave"] input[type="password"]').setValue(CLAVE);
    await clickBoton('Entrar con correo');

    await esperar(() => w.text().includes('Sin conexión a internet'));
    expect(useNubeStore().sesionCorreo).toBeNull();
  });
});

// ===========================================================
// Componente: entrar como empleado (Lote A5, D9 nuevo)
// ===========================================================
describe('CuentaNube: entrar como empleado', () => {
  async function crearAna() {
    const { useEquipoStore } = await import('../src/stores/useEquipoStore');
    const equipo = useEquipoStore();
    await equipo.cargarTodo();
    return equipo.crearEmpleado({ nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' });
  }

  it('muestra el formulario de empleado con su propio usuario y contraseña', async () => {
    await crearAna();
    await montarSinSesion();
    // El formulario aparece cuando hay empleados (lectura async de Dexie).
    await esperar(() => w.find('section[aria-label="Entrar como empleado"]').exists());
    const seccion = w.find('section[aria-label="Entrar como empleado"]');
    expect(seccion.exists()).toBe(true);
    expect(seccion.text()).toContain('¿Eres empleado de una tienda?');
    expect(seccion.find('input[type="text"]').exists()).toBe(true);
    expect(seccion.find('input[type="password"]').exists()).toBe(true);
    expect(seccion.findAll('button').filter((b) => b.text().includes('Entrar como empleado')).length).toBe(1);
  });

  it('usuario o contraseña incorrectos muestran el error en español y no abren sesión', async () => {
    const { useEmpleadoStore } = await import('../src/stores/useEmpleadoStore');
    await crearAna();
    await montarSinSesion();
    await esperar(() => w.find('section[aria-label="Entrar como empleado"]').exists());

    const seccion = w.find('section[aria-label="Entrar como empleado"]');
    await seccion.find('input[type="text"]').setValue('ana');
    await seccion.find('input[type="password"]').setValue('mala99');
    await clickBoton('Entrar como empleado');

    await esperar(() => w.text().includes('quedan 4 intentos'));
    expect(w.text()).toContain('quedan 4 intentos');
    expect(useEmpleadoStore().haySesionEmpleado).toBe(false);
  });

  it('sin internet entra igual: sesión local del día y vínculo pendiente', async () => {
    const { useEmpleadoStore } = await import('../src/stores/useEmpleadoStore');
    await crearAna();
    // Sin internet: la vinculación no se intenta (el empleado vende igual).
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    try {
      await montarSinSesion();
      await esperar(() => w.find('section[aria-label="Entrar como empleado"]').exists());
      const seccion = w.find('section[aria-label="Entrar como empleado"]');
      await seccion.find('input[type="text"]').setValue('ana');
      await seccion.find('input[type="password"]').setValue('secreta1');
      await clickBoton('Entrar como empleado');
      // El vínculo se recalcula tras abrir la sesión local: esperar a
      // los dos, no solo a la sesión (bajo carga llegaba después).
      await esperar(() => useEmpleadoStore().haySesionEmpleado && useEmpleadoStore().vinculo === 'pendiente');
      expect(useEmpleadoStore().haySesionEmpleado).toBe(true);
      expect(useEmpleadoStore().vinculo).toBe('pendiente');
      expect(w.text()).toContain('Sesión de empleado');
      expect(w.text()).toContain('Cuenta pendiente de vincular');
    } finally {
      Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    }
  });

  it('con ventas en cola la sesión del empleado lo dice claro: se pasarán solas', async () => {
    const { useEmpleadoStore } = await import('../src/stores/useEmpleadoStore');
    await crearAna();
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    try {
      await montarSinSesion();
      await esperar(() => w.find('section[aria-label="Entrar como empleado"]').exists());
      const seccion = w.find('section[aria-label="Entrar como empleado"]');
      await seccion.find('input[type="text"]').setValue('ana');
      await seccion.find('input[type="password"]').setValue('secreta1');
      await clickBoton('Entrar como empleado');
      await esperar(() => useEmpleadoStore().haySesionEmpleado);
      useNubeStore().ventasEnCola = 3;
      await flushPromises();
      const sesionEmpleado = w.find('section[aria-label="Sesión de empleado"]');
      expect(sesionEmpleado.exists()).toBe(true);
      expect(sesionEmpleado.text()).toContain('Tienes 3 ventas en cola');
      expect(sesionEmpleado.text()).toContain('se pasarán solas');
      useNubeStore().ventasEnCola = 0;
      await flushPromises();
      expect(w.find('section[aria-label="Sesión de empleado"]').text()).not.toContain('en cola');
    } finally {
      Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    }
  });
});

// ===========================================================
// Modo solo (requisito duro 2026-12-07): una sola persona, sin
// empleados ni equipo, usa la app como siempre. Desde el rediseño
// del login directo (2026-12-07) el formulario de empleado es siempre
// visible —para que un empleado pueda entrar directo en este
// teléfono— pero entrar con correo no pide equipo ni invitaciones.
// Si un cambio futuro rompe el modo solo, estos tests lo cazan.
// ===========================================================
describe('CuentaNube: modo solo (sin empleados)', () => {
  it('sin empleados el login de empleado está visible pero no se pide equipo', async () => {
    await montarSinSesion();
    // Rediseño 2026-12-07: el login de empleado es siempre visible; el
    // modo solo significa que nada obliga a tener equipo ni invitaciones.
    await new Promise((r) => setTimeout(r, 100));
    await flushPromises();
    expect(w.find('section[aria-label="Entrar como empleado"]').exists()).toBe(true);
    expect(w.findAll('button').filter((b) => b.text().includes('Entrar como empleado')).length).toBe(1);
    expect(w.text()).not.toContain('Equipo');
    expect(w.text()).not.toContain('invitación');
    // La pantalla es la de antes: correo + Google, sin pasos extra.
    expect(w.find('input[type="email"]').exists()).toBe(true);
    expect(w.findAll('button').filter((b) => b.text().includes('Entrar con correo')).length).toBe(1);
    expect(w.findAll('button').filter((b) => b.text().includes('Entrar con Google')).length).toBe(1);
  });

  it('el usuario solo entra con correo y nada le pide equipo ni empleados', async () => {
    entrarConCorreo.mockResolvedValue({ correo: CORREO });
    await montarSinSesion();
    await w.find('input[type="email"]').setValue(CORREO);
    await w.find('section[aria-label="Entrar con correo y clave"] input[type="password"]').setValue(CLAVE);
    await clickBoton('Entrar con correo');
    await esperar(() => useNubeStore().sesionCorreo === CORREO);
    expect(useNubeStore().sesionCorreo).toBe(CORREO);
    // Rediseño 2026-12-07: el login de empleado sigue visible tras entrar
    // con correo; lo que no aparece es una sesión de empleado.
    expect(w.find('section[aria-label="Entrar como empleado"]').exists()).toBe(true);
    expect(w.find('section[aria-label="Sesión de empleado"]').exists()).toBe(false);
    // Con correo no se puede crear tienda (primer jefe es Google): solo
    // se ofrece unirse. El camino solo no se rompe: la cuenta existe y
    // la app se usa igual; «Crear mi tienda» es para quien entró con Google.
    expect(w.findAll('button').filter((b) => b.text().includes('Crear mi tienda')).length).toBe(0);
    expect(w.findAll('button').filter((b) => b.text().includes('Unirme a una tienda')).length).toBe(1);
    expect(w.text()).toContain('Sesión iniciada como');
  });
});

describe('CuentaNube: elección «Crear mi tienda / Unirme a una tienda» (D11)', () => {
  async function montarConSesionGoogle() {
    await montarSinSesion();
    useNubeStore().setSesion(CORREO, 'google');
    await flushPromises();
    return w;
  }

  async function montarConSesionCorreo() {
    await montarSinSesion();
    useNubeStore().setSesion(CORREO, 'correo');
    await flushPromises();
    return w;
  }

  it('con sesión de Google y sin elección muestra los dos botones', async () => {
    await montarConSesionGoogle();
    expect(w.findAll('button').filter((b) => b.text().includes('Crear mi tienda')).length).toBe(1);
    expect(w.findAll('button').filter((b) => b.text().includes('Unirme a una tienda')).length).toBe(1);
  });

  it('con sesión por correo solo se ofrece Unirme a una tienda (primer jefe es Google)', async () => {
    await montarConSesionCorreo();
    expect(w.findAll('button').filter((b) => b.text().includes('Crear mi tienda')).length).toBe(0);
    expect(w.findAll('button').filter((b) => b.text().includes('Unirme a una tienda')).length).toBe(1);
    expect(w.text()).toContain('para crear una tienda entra con Google');
  });

  it('elegir «Crear mi tienda» guarda la elección y muestra el estado (ya eres jefe)', async () => {
    await montarConSesionGoogle();
    await clickBoton('Crear mi tienda');

    await esperar(() => useNubeStore().eleccionTienda === 'crear');
    expect(useNubeStore().eleccionTienda).toBe('crear');
    expect(w.text()).toContain('Ya eres jefe de tu tienda');
    expect(w.text()).toContain('Ir a Equipo');
    expect((await db.config.get('eleccionTienda'))?.value).toBe('crear');

    await clickBoton('Cambiar elección');
    await esperar(() => useNubeStore().eleccionTienda === null);
    expect(w.findAll('button').filter((b) => b.text().includes('Unirme a una tienda')).length).toBe(1);
  });

  it('elegir «Unirme a una tienda» guarda la elección', async () => {
    await montarConSesionGoogle();
    await clickBoton('Unirme a una tienda');

    await esperar(() => useNubeStore().eleccionTienda === 'unirme');
    expect(w.text()).toContain('Para unirte, tu jefe te crea la cuenta en persona en Equipo');
    expect((await db.config.get('eleccionTienda'))?.value).toBe('unirme');
  });
});
