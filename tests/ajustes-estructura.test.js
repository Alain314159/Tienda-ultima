/**
 * Regresión de la estructura de AjustesModal tras la reorganización
 * (2026-12-06, corregido W5 2026-12-09): Ajustes es un menú corto de 6 secciones — Mi tienda,
 * Pantalla, Datos y seguridad, Ventas e inventario, Notificaciones y
 * avisos, Acerca de Tienda Pro — más Borrar todos los datos al final,
 * separado y en rojo. Cada fila abre su propia pantalla con Volver.
 *
 * Los grupos viejos (Tienda / Apariencia / Seguridad / Ventas /
 * Notificaciones y alertas / Datos y respaldos / Sistema / Zona
 * peligrosa / Información) ya no existen como lista larga.
 *
 * Cada test navega con el helper `irA(w, seccion)`: pincha la fila del
 * menú `[data-menu]` y la sección queda en `[data-seccion]`.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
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

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  // happy-dom no trae Notification: sin esto la fila "Activar notificaciones"
  // no se renderiza (v-if="soportaNotif") y el aviso de no soportado sí.
  window.Notification = Object.assign(vi.fn(), {
    permission: 'granted',
    requestPermission: vi.fn().mockResolvedValue('granted'),
  });
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.cierres.clear(),
    db.movCaja.clear(),
    db.config.clear(),
  ]);
  const config = useConfigStore();
  config.cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

function montarAjustes(props = {}) {
  const ui = useUIStore();
  ui.ajustesAbierto = true;
  return mount(AjustesModal, {
    props: { otraPestana: false, ...props },
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

/** Pincha la fila del menú y espera a que se abra la sección. */
async function irA(w, seccion) {
  const fila = w.find(`[data-menu="${seccion}"]`);
  expect(fila.exists(), `no existe la fila del menú "${seccion}"`).toBe(true);
  await fila.trigger('click');
  await flushPromises();
  expect(w.find(`[data-seccion="${seccion}"]`).exists(), `no se abrió la sección "${seccion}"`).toBe(true);
  return w.find(`[data-seccion="${seccion}"]`);
}

const AVISOS = [
  ['Cierre pendiente', 'Avisar si un período lleva más de 30 días sin cerrar.'],
  ['Mermas por semana', 'Avisar si hay más de 3 mermas en una semana.'],
  ['Faltantes por mes', 'Avisar si hay más de 2 faltantes en un mes.'],
  ['Sobrantes por mes', 'Avisar si hay más de 2 sobrantes en un mes.'],
  [
    'Días sin copia fuera',
    'Avisar si llevas más de 7 días sin copia fuera del teléfono (sync reciente o respaldo compartido).',
  ],
  ['Días sin movimiento', 'Avisar por productos que llevan más de 60 días sin venderse.'],
  ['Descuento que avisa', 'Avisar si en una venta el descuento pasa de 20 %.'],
];

describe('AjustesModal: menú de 6 secciones, Mantenimiento al fondo', () => {
  it('el menú muestra las 6 filas en orden, con su línea de qué hay dentro', () => {
    const w = montarAjustes();
    // 6 filas de sección + Borrar todos los datos al final (fila aparte)
    const filas = w.findAll('.ajustes-menu-row').map((f) => f.text());
    expect(filas).toHaveLength(6);
    expect(filas[0]).toContain('Mi tienda');
    expect(filas[0]).toContain('Nombre, dirección, teléfonos y grupo de WhatsApp');
    expect(filas[1]).toContain('Pantalla');
    expect(filas[1]).toContain('Tamaño de letra, tema claro, oscuro o automático y búsqueda global');
    expect(filas[2]).toContain('Datos y seguridad');
    expect(filas[2]).toContain('Exportar, importar, respaldo automático y PIN');
    expect(filas[3]).toContain('Ventas e inventario');
    expect(filas[3]).toContain('Calculadora de billetes, recibo y stock mínimo');
    expect(filas[4]).toContain('Notificaciones y avisos');
    expect(filas[4]).toContain('Avisos de stock, arqueo, cierre y respaldo');
    expect(filas[5]).toContain('Mantenimiento');
    expect(filas[5]).toContain('Acerca de, almacenamiento, actualizaciones y borrar datos');
    // Borrar ya no vive en el menú principal: está dentro de Mantenimiento
    expect(w.find('[data-accion="borrar-todo"]').exists()).toBe(false);
    // Sin abrir ninguna sección no se ve ningún control de dentro
    expect(w.text()).not.toContain('Nombre de tienda');
    expect(w.text()).not.toContain('Así se ve el texto con este tamaño');
    expect(w.text()).not.toContain('PIN operaciones sensibles');
    w.unmount();
  });

  it('cada fila abre su sección y Volver regresa al menú', async () => {
    const w = montarAjustes();
    for (const sec of ['tienda', 'pantalla', 'datos', 'ventas', 'notificaciones', 'mantenimiento']) {
      await irA(w, sec);
      expect(w.findAll('.ajustes-menu-row').length).toBe(0);
      const volver = w.find('.ajustes-volver');
      expect(volver.exists()).toBe(true);
      await volver.trigger('click');
      await flushPromises();
      expect(w.findAll('.ajustes-menu-row')).toHaveLength(6);
    }
    w.unmount();
  });

  it('al cerrar y reabrir, Ajustes arranca en el menú (no en la última sección)', async () => {
    const w = montarAjustes();
    const ui = useUIStore();
    await irA(w, 'datos');
    ui.ajustesAbierto = false;
    await flushPromises();
    ui.ajustesAbierto = true;
    await flushPromises();
    expect(w.findAll('.ajustes-menu-row')).toHaveLength(6);
    expect(w.find('[data-seccion="datos"]').exists()).toBe(false);
    w.unmount();
  });

  it('Mi tienda contiene nombre, dirección, teléfonos y grupo de WhatsApp', async () => {
    const w = montarAjustes();
    const t = (await irA(w, 'tienda')).text();
    expect(t).toContain('Nombre de tienda');
    expect(t).toContain('Dirección (lista de precios)');
    expect(t).toContain('Teléfonos');
    expect(t).toContain('Grupo de WhatsApp');
    w.unmount();
  });

  it('Pantalla contiene tamaño de letra con frase de ejemplo (sin número), tema y búsqueda global', async () => {
    const w = montarAjustes();
    const sec = await irA(w, 'pantalla');
    expect(sec.text()).toContain('Tamaño de letra');
    expect(sec.text()).toContain('Así se ve el texto con este tamaño');
    // Ya no hay número «1,25×» junto a los botones: el tamaño se ve en la frase
    expect(sec.find('.font-scale-val').exists()).toBe(false);
    expect(sec.find('.font-preview').exists()).toBe(true);
    expect(sec.text()).toContain('Tema');
    expect(sec.text()).toContain('Claro');
    expect(sec.text()).toContain('Oscuro');
    expect(sec.text()).toContain('Automático');
    expect(sec.text()).toContain('Búsqueda global');
    expect(sec.text()).toContain('Muestra u oculta el buscador global');
    w.unmount();
  });

  it('el tema en Pantalla cambia cfg.tema (el botón del encabezado cambia lo mismo)', async () => {
    const w = montarAjustes();
    const config = useConfigStore();
    config.cfg.tema = 'light';
    await irA(w, 'pantalla');
    const btnOscuro = w.findAll('button').filter((b) => b.text().trim() === 'Oscuro');
    expect(btnOscuro.length).toBe(1);
    await btnOscuro[0].trigger('click');
    await flushPromises();
    expect(config.cfg.tema).toBe('dark');
    const btnClaro = w.findAll('button').filter((b) => b.text().trim() === 'Claro');
    await btnClaro[0].trigger('click');
    await flushPromises();
    expect(config.cfg.tema).toBe('light');
    w.unmount();
  });

  it('Datos y seguridad contiene el PIN (sin modo empleado) y un solo Exportar respaldo', async () => {
    const w = montarAjustes();
    const sec = await irA(w, 'datos');
    expect(sec.text()).toContain('PIN operaciones sensibles');
    // HITO 3: el interruptor de Modo empleado vive en la sección
    // "Turnos y empleados" (Menú Más), no en Ajustes.
    expect(sec.text()).not.toContain('Modo empleado');
    expect(sec.text()).toContain('Sacar una copia fuera del teléfono');
    expect(sec.text()).not.toContain('Exportar respaldo (JSON)');
    expect(sec.text()).not.toContain('Exportar respaldo cifrado');
    expect(sec.text()).toContain('Importar datos');
    expect(sec.text()).toContain('Respaldo automático');
    expect(sec.text()).toContain('Ver respaldos');
    w.unmount();
  });

  it('Exportar respaldo pregunta cómo: cifrado (recomendado) o sin cifrar', async () => {
    const w = montarAjustes();
    await irA(w, 'datos');
    const btn = w.findAll('button').filter((b) => b.text().includes('Sacar una copia fuera del teléfono'));
    expect(btn).toHaveLength(1);
    // Antes de tocarlo no se ven las opciones
    expect(w.text()).not.toContain('Cifrado (recomendado)');
    expect(w.text()).not.toContain('Sin cifrar');
    await btn[0].trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Cifrado (recomendado)');
    expect(w.text()).toContain('Sin cifrar');
    w.unmount();
  });

  it('el respaldo automático es una sola fila: último respaldo + Ver respaldos (sin restaurar duplicado)', async () => {
    const w = montarAjustes();
    const sec = await irA(w, 'datos');
    expect(sec.text()).toContain('Copia en este teléfono:');
    expect(sec.text()).toContain('Copia fuera:');
    expect(sec.text()).toContain('Comprobar una copia');
    expect(sec.text()).not.toContain('Restaurar backup automático');
    expect(sec.text()).not.toContain('Último backup auto');
    expect(w.text().match(/Respaldo automático/g)).toHaveLength(1);
    w.unmount();
  });

  it('Ventas e inventario contiene la calculadora y el stock mínimo por defecto', async () => {
    const w = montarAjustes();
    const sec = await irA(w, 'ventas');
    expect(sec.text()).toContain('Calculadora de billetes al cobrar');
    expect(sec.text()).toContain('Muestra un panel de denominaciones');
    expect(sec.text()).toContain('Stock mínimo por defecto');
    expect(sec.text()).toContain('El número que se pone solo al crear un producto nuevo.');
    // HITO 3: el Cuadre por turno vive en "Turnos y empleados", no aquí.
    expect(sec.text()).not.toContain('Cuadre por turno');
    w.unmount();
  });

  it('Notificaciones y avisos contiene activar, hora, probar y el desplegable Cuándo avisarme', async () => {
    const w = montarAjustes();
    const sec = await irA(w, 'notificaciones');
    expect(sec.text()).toContain('Activar notificaciones');
    expect(sec.text()).toContain('Hora de arqueo');
    expect(sec.text()).toContain('Probar notificación');
    expect(sec.text()).toContain('Cuándo avisarme');
    expect(sec.text()).not.toContain('Alertas y umbrales avanzados');
    w.unmount();
  });

  it('los 7 avisos están plegados por defecto, cada uno con su explicación', async () => {
    const w = montarAjustes();
    const ui = useUIStore();
    await irA(w, 'notificaciones');
    for (const [titulo] of AVISOS) expect(w.text()).not.toContain(titulo);
    // Abrir el desplegable
    const fila = w.findAll('.set-row').filter((r) => r.text().includes('Cuándo avisarme'));
    expect(fila.length).toBe(1);
    await fila[0].trigger('click');
    await flushPromises();
    expect(ui.umbralesAbierto).toBe(true);
    for (const [titulo, explicacion] of AVISOS) {
      expect(w.text()).toContain(titulo);
      expect(w.text()).toContain(explicacion);
    }
    // Etiqueta corregida: avisa, no limita
    expect(w.text()).toContain('Descuento que avisa');
    expect(w.text()).not.toContain('Descuento máximo');
    w.unmount();
  });

  it('Mantenimiento contiene conteos, almacenamiento, actualizaciones y Borrar', async () => {
    const w = montarAjustes();
    const sec = await irA(w, 'mantenimiento');
    // Versión real desde package.json (antes «Versión 6.0» a mano, falsa).
    const { version } = await import('../package.json');
    expect(sec.text()).toContain('Versión ' + version);
    expect(sec.text()).not.toContain('Versión 6.0');
    expect(sec.text()).toContain('Datos locales');
    expect(sec.text()).toContain('productos');
    expect(sec.text()).toContain('ventas');
    expect(sec.text()).toContain('compras');
    expect(sec.text()).toContain('Almacenamiento local');
    expect(sec.text()).toContain('Uso de disco');
    expect(sec.text()).toContain('Actualizaciones');
    w.unmount();
  });

  it('AjustesModal deja constancia en código de que los interruptores de turnos y modo empleado se mudaron', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
    const src = readFileSync(join(raiz, 'src/components/AjustesModal.vue'), 'utf8');
    expect(src).toContain('se mudaron a la sección "Turnos y empleados"');
    expect(src).not.toContain('cambiarModoEmpleado');
    expect(src).not.toContain('cfg.turnosActivos');
    expect(src).not.toContain('cfg.modoEmpleado');
  });

  it('Borrar todos los datos vive dentro de Mantenimiento, no en el menú', async () => {
    const w = montarAjustes();
    expect(w.find('[data-accion="borrar-todo"]').exists()).toBe(false);
    const sec = await irA(w, 'mantenimiento');
    const btn = sec.find('[data-accion="borrar-todo"]');
    expect(btn.exists()).toBe(true);
    expect(btn.text()).toContain('Borrar todo de este teléfono');
    expect(w.text()).not.toContain('Borrar TODOS los datos');
    expect(w.text()).not.toContain('Zona peligrosa');
    w.unmount();
  });

  it('el aviso de otra pestaña es un banner arriba del menú (y solo si hay otra)', () => {
    const w = montarAjustes({ otraPestana: true });
    const t = w.text();
    expect(t).toContain('Otra pestaña de Tienda Pro');
    expect(t.indexOf('Otra pestaña de Tienda Pro')).toBeLessThan(t.indexOf('Mi tienda'));
    w.unmount();

    const w2 = montarAjustes({ otraPestana: false });
    expect(w2.text()).not.toContain('Otra pestaña de Tienda Pro');
    w2.unmount();
  });

  it('el botón Cerrar sigue al final del menú', () => {
    const w = montarAjustes();
    const botones = w.findAll('button').map((b) => b.text().trim());
    expect(botones[botones.length - 1]).toBe('Cerrar');
    w.unmount();
  });
});
