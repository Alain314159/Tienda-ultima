/**
 * Oleada 7.11 zona G (orden de Alain 2026-12-24): en las tarjetas de
 * historiales había dos botones grandísimos apilados; ahora son
 * iconos uno al lado del otro, con la palabra corta en `title`, el
 * nombre completo en `aria-label` y icono pequeño de 36×36 px (Alain 2026-12-27).
 * Superficie: DOM montado de la venta + reglas CSS + que ningún
 * historial (ventas, compras, gastos/caja, fiados/abonos, ajustes,
 * arqueos, cierres, turnos) conserve la pastilla con texto.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mount } from '@vue/test-utils';
import AppIcon from '../src/components/AppIcon.vue';
import HistorialVentaItem from '../src/components/HistorialVentaItem.vue';

const leer = (...partes) => readFileSync(resolve(__dirname, '..', ...partes), 'utf8');

describe('historiales: acciones como iconos en fila (7.11 zona G)', () => {
  it('venta expandida: Quitar/Devolver/Cambiar y Repetir/Anular son iconos con title y aria-label, sin texto', async () => {
    const venta = {
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [{ productoId: 'a', nombre: 'Arroz', cantidad: 1, precio: 100, costo: 40, ganancia: 60 }],
      total: 100,
      ganancia: 60,
      metodoPago: 'efectivo',
    };
    const w = mount(HistorialVentaItem, {
      props: { venta, expandida: true, editable: true, mostrarAnular: true },
      global: { components: { Icon: AppIcon } },
    });
    const botones = w.findAll('button.hist-icon-btn');
    expect(botones.map((b) => b.attributes('title'))).toEqual(['Quitar', 'Devolver', 'Cambiar', 'Repetir', 'Anular']);
    for (const b of botones) {
      expect(b.text().trim()).toBe('');
      expect(b.find('svg').exists()).toBe(true);
      expect(b.attributes('aria-label')).toContain(b.attributes('title'));
    }
    // La lógica no cambia: los iconos emiten lo mismo que las pastillas.
    await botones[3].trigger('click');
    await botones[4].trigger('click');
    expect(w.emitted('repetir')).toHaveLength(1);
    expect(w.emitted('anular')).toHaveLength(1);
    // Uno al lado del otro: el contenedor es la fila compartida.
    expect(w.find('.hist-venta-acciones').classes()).toContain('hist-acciones');
  });

  it('CSS: fila, 36×36 px en px (la fuente pequeña no lo encoge) y envoltura sin aplastar el texto', () => {
    const css = leer('src', 'styles', 'historial-stock.css');
    const regla = (selector) => {
      const m = css.match(new RegExp('\\.' + selector + '\\s*\\{([^}]*)\\}'));
      expect(m, 'falta la regla .' + selector).toBeTruthy();
      return m[1];
    };
    expect(regla('hist-acciones')).toContain('flex-direction: row');
    expect(regla('hist-icon-btn')).toContain('width: 36px');
    expect(regla('hist-icon-btn')).toContain('height: 36px');
    expect(regla('hist-icon-btn')).toContain('min-width: 36px');
    expect(regla('hist-icon-btn')).toContain('min-height: 36px');
    // Detalle de venta: una línea por producto, sin envolver.
    expect(regla('hist-item-fila')).toContain('flex-wrap: nowrap');
    expect(regla('hist-item-nombre')).toContain('text-overflow: ellipsis');
    expect(regla('item-fiado-hist')).toContain('flex-wrap: wrap');
    expect(regla('item-hist-envuelve')).toContain('flex-wrap: wrap');
  });

  it('todos los historiales usan iconos y ninguno conserva la pastilla grande con texto', () => {
    const historiales = {
      'src/components/HistorialVentaItem.vue': ['Repetir', 'Anular', 'Quitar', 'Devolver', 'Cambiar'],
      'src/views/ComprasView.vue': ['Repetir', 'Editar', 'Anular', 'Corregir'],
      'src/views/CajaView.vue': [
        'Corregir',
        'Proveedores',
        'No era gasto',
        'Repetir',
        'Editar',
        'Eliminar',
        'Elegir',
        'Deshacer',
      ],
      'src/views/FiadosView.vue': ['Abonar', 'Saldar', 'Prorrogar', 'WhatsApp', 'Copiar'],
      'src/views/ClientesView.vue': ['Abonar', 'Saldar'],
      'src/components/ListaAbonosFiado.vue': ['Recibo', 'Corregir'],
      'src/components/MermaAjuste.vue': ['Corregir'],
      'src/components/PanelTurno.vue': ['Ver cuadre'],
    };
    for (const [archivo, titulos] of Object.entries(historiales)) {
      const src = leer(...archivo.split('/'));
      expect(src, archivo).toContain('hist-icon-btn');
      for (const titulo of titulos) {
        expect(src, archivo + ' title=' + titulo).toContain('title="' + titulo + '"');
        // La palabra ya no va como texto visible del botón de historial.
        // (En Caja queda un «Deshacer» con texto: es el aviso de
        // reparación de un traspaso huérfano, una decisión, no una
        // tarjeta de historial.)
        if (!(archivo === 'src/views/CajaView.vue' && titulo === 'Deshacer')) {
          expect(src, archivo + ' texto ' + titulo).not.toMatch(new RegExp('>\\s*' + titulo + '\\s*</button>'));
        }
      }
    }
    // La columna de pastillas (u-3c03a7ed) ya no se usa en fiados ni ventas.
    expect(leer('src', 'views', 'FiadosView.vue')).not.toContain('u-3c03a7ed');
    expect(leer('src', 'components', 'HistorialVentaItem.vue')).not.toContain('u-3c03a7ed');
  });
});
