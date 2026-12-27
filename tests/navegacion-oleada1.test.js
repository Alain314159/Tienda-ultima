/**
 * Navegación oleada 1 (frente 25, 2026-12-23): comportamiento del
 * contrato cerrado en la pizarra (seq 4).
 *
 * - Barra Inicio · Ventas · Fiados (badge de vencidos, tope 9+) ·
 *   Inventario · Más (badge de conflictos); Compras y Clientes son las
 *   primeras de la hoja Más (orden cubierto en dormir-superficie).
 * - Atrás: prompt > confirm > capas > pila de secciones (máx. 5) >
 *   minimizar en Inicio. El confirm «Descartar cobro» ya no se reabre
 *   en bucle al pulsar atrás.
 * - Arranque: mismo día donde estabas, día nuevo Inicio y carrito a
 *   medias Ventas (la ruta explícita la respeta App.vue).
 * - Swipe en el orden de la barra, con replace (sin crecer historial).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';

import { useUIStore } from '../src/stores/useUIStore';
import {
  seccionPrimerNivel,
  guardarUltimaSeccion,
  guardarUltimaSeccionTrasArranque,
  marcarArranqueNavegacionAplicado,
  restablecerArranqueNavegacion,
  leerUltimaSeccion,
  seccionDeArranque,
  rutaHashDuranteArranque,
  ir,
} from '../src/utils/navegacion';
import { SECCIONES_SWIPE, useGestos } from '../src/composables/useGestos';
import AppIcon from '../src/components/AppIcon.vue';
import BottomNav from '../src/components/BottomNav.vue';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

describe('arranque: donde estabas / día nuevo / carrito', () => {
  it('mismo día abre donde estabas; día nuevo abre en Inicio', () => {
    const ultima = { seccion: 'fiados', dia: '2026-12-23' };
    expect(seccionDeArranque({ hayCarrito: false, ultima, dia: '2026-12-23' })).toBe('fiados');
    expect(seccionDeArranque({ hayCarrito: false, ultima, dia: '2026-12-24' })).toBe('dashboard');
    expect(seccionDeArranque({ hayCarrito: false, ultima: null, dia: '2026-12-23' })).toBe('dashboard');
  });

  it('carrito a medias manda Ventas, también en día nuevo', () => {
    const ultima = { seccion: 'inventario', dia: '2026-12-22' };
    expect(seccionDeArranque({ hayCarrito: true, ultima, dia: '2026-12-23' })).toBe('ventas');
    expect(seccionDeArranque({ hayCarrito: true, ultima: null, dia: '2026-12-23' })).toBe('ventas');
  });

  it('guardar/leer última sección: solo primer nivel y corrupto es null', () => {
    guardarUltimaSeccion('compras', '2026-12-23');
    expect(leerUltimaSeccion()).toEqual({ seccion: 'compras', dia: '2026-12-23' });
    // El detalle de cliente no se guarda como «donde estabas».
    guardarUltimaSeccion('clientes-detalle', '2026-12-23');
    expect(leerUltimaSeccion()).toEqual({ seccion: 'compras', dia: '2026-12-23' });
    localStorage.setItem('tienda:ultima-seccion:v1', '{roto');
    expect(leerUltimaSeccion()).toBeNull();
  });

  it('P2-4: arranque en frío APK (hash vacío) no pisa la sección guardada antes de decidir', () => {
    // Secuencia real en frío: hash vacío -> redirect '/' -> dashboard
    // -> afterEach intenta guardar «dashboard hoy» -> App decide con
    // seccionDeArranque. Antes ese guardado pisaba «fiados hoy» y
    // abría en Inicio; ahora no guarda hasta aplicar el arranque.
    const arranqueFrio = (dia, hayCarrito) => {
      restablecerArranqueNavegacion();
      guardarUltimaSeccionTrasArranque('dashboard', dia); // afterEach del redirect inicial
      const destino = seccionDeArranque({ hayCarrito, dia });
      marcarArranqueNavegacionAplicado();
      guardarUltimaSeccion(destino, dia);
      return destino;
    };

    // Mismo día: abre donde estabas.
    guardarUltimaSeccion('fiados', '2026-12-23');
    expect(arranqueFrio('2026-12-23', false)).toBe('fiados');
    expect(leerUltimaSeccion()).toEqual({ seccion: 'fiados', dia: '2026-12-23' });

    // Día nuevo: abre en Inicio (y queda guardado como hoy).
    expect(arranqueFrio('2026-12-24', false)).toBe('dashboard');
    expect(leerUltimaSeccion()).toEqual({ seccion: 'dashboard', dia: '2026-12-24' });

    // Carrito a medias: Ventas, también en día nuevo.
    guardarUltimaSeccion('inventario', '2026-12-24');
    expect(arranqueFrio('2026-12-25', true)).toBe('ventas');
    expect(leerUltimaSeccion()).toEqual({ seccion: 'ventas', dia: '2026-12-25' });

    // Tras aplicar el arranque, el router vuelve a guardar con normalidad.
    guardarUltimaSeccionTrasArranque('compras', '2026-12-25');
    expect(leerUltimaSeccion()).toEqual({ seccion: 'compras', dia: '2026-12-25' });
    restablecerArranqueNavegacion();
  });

  it('P2-4: el router guarda tras el arranque y App marca el arranque aplicado', () => {
    const router = readFileSync(join(RAIZ, 'src/router/index.ts'), 'utf8');
    expect(router).toContain('guardarUltimaSeccionTrasArranque(to.name');
    expect(router).not.toContain('guardarUltimaSeccion(to.name');
    const app = readFileSync(join(RAIZ, 'src/App.vue'), 'utf8');
    expect(app).toContain('marcarArranqueNavegacionAplicado()');
  });

  it('hash durante la navegación inicial: se repone solo si pedía otra ruta', () => {
    // Flake E2E lote r4 (CI 51488619829): goto #/caja tras reload,
    // antes de que la navegación inicial confirmara, acababa en
    // #/dashboard porque el hashchange se perdía.
    expect(rutaHashDuranteArranque('#/caja', '/dashboard')).toBe('/caja');
    expect(rutaHashDuranteArranque('#/caja?abrir=gasto', '/dashboard')).toBe('/caja?abrir=gasto');
    expect(rutaHashDuranteArranque('#/dashboard', '/dashboard')).toBeNull();
    expect(rutaHashDuranteArranque('#/', '/dashboard')).toBeNull();
    expect(rutaHashDuranteArranque('', '/dashboard')).toBeNull();
    expect(rutaHashDuranteArranque(null, '/dashboard')).toBeNull();
    // El router registra el hash hasta isReady y repone con replace.
    const router = readFileSync(join(RAIZ, 'src/router/index.ts'), 'utf8');
    expect(router).toContain("window.addEventListener('hashchange', registrarHash)");
    expect(router).toContain('rutaHashDuranteArranque(hashDuranteArranque, router.currentRoute.value.fullPath)');
  });

  it('seccionPrimerNivel normaliza ventas-abonos y rechaza detalle/desconocida', () => {
    expect(seccionPrimerNivel('ventas-abonos')).toBe('ventas');
    expect(seccionPrimerNivel('clientes-detalle')).toBeNull();
    expect(seccionPrimerNivel('no-existe')).toBeNull();
    expect(seccionPrimerNivel(undefined)).toBeNull();
  });
});

describe('pila de secciones del botón atrás', () => {
  it('atrás desapila en orden inverso y en Inicio minimiza', () => {
    const ui = useUIStore();
    ui.registrarSeccion('ventas');
    ui.registrarSeccion('fiados');
    ui.registrarSeccion('inventario');
    expect(ui.pilaSecciones).toEqual(['dashboard', 'ventas', 'fiados', 'inventario']);
    expect(ui.manejarBotonAtras('inventario')).toBe('fiados');
    // La llegada que provoca el propio atrás no se re-apila.
    ui.registrarSeccion('fiados');
    expect(ui.pilaSecciones).toEqual(['dashboard', 'ventas', 'fiados']);
    expect(ui.manejarBotonAtras('fiados')).toBe('ventas');
    expect(ui.manejarBotonAtras('ventas')).toBe('dashboard');
    expect(ui.manejarBotonAtras('dashboard')).toBe('minimizar');
  });

  it('sin duplicados: volver a una sección la mueve arriba; tope 5 con Inicio al fondo', () => {
    const ui = useUIStore();
    for (const s of ['ventas', 'fiados', 'inventario', 'compras', 'caja', 'resumenes']) ui.registrarSeccion(s);
    expect(ui.pilaSecciones).toHaveLength(5);
    expect(ui.pilaSecciones[0]).toBe('dashboard');
    ui.registrarSeccion('fiados');
    expect(ui.pilaSecciones.filter((x) => x === 'fiados')).toHaveLength(1);
    expect(ui.pilaSecciones[ui.pilaSecciones.length - 1]).toBe('fiados');
    // Repetir la actual no apila nada.
    const antes = [...ui.pilaSecciones];
    ui.registrarSeccion('fiados');
    expect(ui.pilaSecciones).toEqual(antes);
  });

  it('inicializarPila fija Inicio debajo; modo empleado minimiza en Ventas', () => {
    const ui = useUIStore();
    ui.inicializarPila('fiados');
    expect(ui.pilaSecciones).toEqual(['dashboard', 'fiados']);
    expect(ui.manejarBotonAtras('fiados')).toBe('dashboard');
    ui.limpiarPilaModoEmpleado();
    expect(ui.pilaSecciones).toEqual(['ventas']);
    expect(ui.manejarBotonAtras('ventas')).toBe('minimizar');
  });

  it('sección fuera de la pila (enlace profundo) vuelve a Inicio y luego minimiza', () => {
    const ui = useUIStore();
    expect(ui.manejarBotonAtras('caja')).toBe('dashboard');
    expect(ui.pilaSecciones).toEqual(['dashboard']);
    expect(ui.manejarBotonAtras('dashboard')).toBe('minimizar');
  });
});

describe('atrás por capas: prompt > confirm > capas', () => {
  it('«Descartar cobro»: atrás cancela el aviso y el cobro sigue (sin bucle)', () => {
    const ui = useUIStore();
    ui.cobroAbierto = true;
    ui.cobroConDatos = true;
    // Atrás con el cobro abierto pide descartar…
    expect(ui.manejarBotonAtras('ventas')).toBe('cerrado');
    expect(ui.confirm.activo).toBe(true);
    expect(ui.cobroAbierto).toBe(true);
    // …y atrás otra vez cancela la pregunta, no la reabre.
    expect(ui.manejarBotonAtras('ventas')).toBe('cerrado');
    expect(ui.confirm.activo).toBe(false);
    expect(ui.cobroAbierto).toBe(true);
  });

  it('el prompt va antes que el confirm y que cualquier capa', async () => {
    const ui = useUIStore();
    ui.masAbierto = true;
    ui.confirmar({ titulo: 'Seguro', msg: '¿Seguro?', onOk: () => {} });
    const respuesta = ui.preguntar({ titulo: 'PIN', modo: 'pin' });
    expect(ui.manejarBotonAtras('dashboard')).toBe('cerrado');
    expect(ui.prompt.activo).toBe(false);
    await expect(respuesta).resolves.toBeNull();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.manejarBotonAtras('dashboard')).toBe('cerrado');
    expect(ui.confirm.activo).toBe(false);
    expect(ui.masAbierto).toBe(true);
    expect(ui.manejarBotonAtras('dashboard')).toBe('cerrado');
    expect(ui.masAbierto).toBe(false);
    // Sin capas, en Inicio minimiza: nunca minimiza con una capa abierta.
    expect(ui.manejarBotonAtras('dashboard')).toBe('minimizar');
  });
});

describe('barra inferior y badges', () => {
  function montarNav(props = {}) {
    return mount(BottomNav, {
      props: { sec: 'dashboard', ...props },
      global: { components: { Icon: AppIcon } },
    });
  }

  it('orden Inicio · Ventas · Fiados · Inventario · Más, sin Compras', () => {
    const w = montarNav();
    const textos = w.findAll('button').map((b) => b.text().trim());
    expect(textos).toEqual(['Inicio', 'Ventas', 'Fiados', 'Inventario', 'Más']);
    w.unmount();
  });

  it('badge de vencidos con tope 9+ y nombre accesible; sin vencidos, sin badge', () => {
    const w = montarNav({ fiadosVencidos: 12, conflictos: 3 });
    const fiados = w.findAll('button').find((b) => b.text().includes('Fiados'));
    expect(fiados.find('.nav-badge').text()).toBe('9+');
    expect(fiados.attributes('aria-label')).toBe('Fiados, 12 vencidos');
    const mas = w.findAll('button').find((b) => b.text().includes('Más'));
    expect(mas.find('.nav-badge').text()).toBe('3');
    expect(mas.attributes('aria-label')).toBe('Más opciones, 3 ventas en conflicto');
    w.unmount();

    const limpia = montarNav();
    expect(limpia.find('.nav-badge').exists()).toBe(false);
    limpia.unmount();
  });

  it('Más queda activo en destinos de la hoja (Compras, Clientes) y no en Fiados', () => {
    for (const sec of ['compras', 'clientes', 'caja']) {
      const w = montarNav({ sec });
      const mas = w.findAll('button').find((b) => b.text().includes('Más'));
      expect(mas.classes()).toContain('activo');
      w.unmount();
    }
    const w = montarNav({ sec: 'fiados' });
    const mas = w.findAll('button').find((b) => b.text().includes('Más'));
    expect(mas.classes()).not.toContain('activo');
    w.unmount();
  });

  it('modo empleado: solo Ventas', () => {
    const w = montarNav({ sec: 'ventas', modoEmpleado: true, fiadosVencidos: 5, conflictos: 2 });
    expect(w.findAll('button').map((b) => b.text().trim())).toEqual(['Ventas']);
    w.unmount();
  });
});

describe('swipe e ir() con replace entre secciones', () => {
  it('el swipe sigue el orden de la barra y navega con replace', () => {
    expect(SECCIONES_SWIPE).toEqual(['dashboard', 'ventas', 'fiados', 'inventario']);
    const replace = vi.fn(async () => {});
    const router = { replace, push: vi.fn(async () => {}) };
    let sec = 'ventas';
    const gestos = useGestos(router, () => sec, ref(null));
    gestos.irSeccionSiguiente();
    expect(replace).toHaveBeenCalledWith({ name: 'fiados' });
    sec = 'compras';
    gestos.irSeccionSiguiente();
    gestos.irSeccionAnterior();
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('ir() entre secciones usa replace; al detalle usa push', () => {
    const replace = vi.fn(async () => {});
    const push = vi.fn(async () => {});
    const router = { currentRoute: ref({ name: 'dashboard' }), replace, push };
    ir(router, 'fiados');
    expect(replace).toHaveBeenCalledWith({ name: 'fiados' });
    ir(router, 'clientes-detalle');
    expect(push).toHaveBeenCalledWith({ name: 'clientes-detalle' });
  });
});

describe('CSS global #13: nada bajo la barra', () => {
  it('scroll-padding inferior global y hueco de main con área segura; badge definido', () => {
    const base = readFileSync(join(RAIZ, 'src/styles/base.css'), 'utf8');
    // Densidad 2026-12-24: la barra bajó de 66 a ~58 px (botón 48),
    // así que el hueco que la libra baja en la misma medida; sigue
    // sobrando sitio sobre la barra (58 + 10 de margen = 68 < 80).
    // El tope en px de la escala global se queda: a fuente grande el
    // hueco no se duplica con rem.
    expect(base).toContain('scroll-padding-bottom: calc(min(5.25rem, 88px) + env(safe-area-inset-bottom))');
    expect(base).toContain('padding: 0.5rem 0.55rem calc(min(4.6rem, 76px) + env(safe-area-inset-bottom))');
    const nav = readFileSync(join(RAIZ, 'src/styles/listas-nav.css'), 'utf8');
    expect(nav).toContain('.nav button .nav-badge');
  });
});
