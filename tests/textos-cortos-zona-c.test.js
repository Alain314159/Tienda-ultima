/**
 * Zona C (oleada restantes 2026-12-24): pantallas diarias con icono +
 * palabra corta, sin perder información ni acción.
 * - Compras/Ventas/Caja/Fiados/Inventario/Ajustes frecuentes: frases
 *   largas fuera, rótulos cortos dentro.
 * - El texto completo vive en aria-label/title donde el visible se
 *   acorta (WhatsApp, billetes, PIN, buscador de historial).
 * - Los avisos de dinero/decisión NO se acortan: respaldo, borrar,
 *   conflicto de cierres y confirmaciones conservan su explicación.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const leer = (p) => readFileSync(join(process.cwd(), p), 'utf8');
const compras = leer('src/views/ComprasView.vue');
const ventas = leer('src/views/VentasView.vue');
const caja = leer('src/views/CajaView.vue');
const fiados = leer('src/views/FiadosView.vue');
const inventario = leer('src/views/InventarioView.vue');
const ajustes = leer('src/components/AjustesModal.vue');
const pantalla = leer('src/components/ajustes/AjustesTiendaPantalla.vue');

describe('zona C: rótulos cortos en pantallas diarias', () => {
  it('Compras registrar: efectivo, precio y total en corto', () => {
    expect(compras).toContain('Solo efectivo · sale de caja');
    expect(compras).toContain('aria-label="Modificar precio de venta"');
    expect(compras).toContain('Costo total (todo)');
    expect(compras).toContain('Cantidad cambia · total fijo');
    expect(compras).not.toContain('Si cambias la cantidad, el total se queda igual');
    expect(compras).not.toContain('Aún no hay compras. Registra la primera');
  });

  it('Ventas/cobro: espera, limpiar y confirmar en corto', () => {
    expect(ventas).toContain('Máx. 5 · sin apartar stock');
    expect(ventas).toContain('Dinero recibido: cobra o devuelve antes de esperar.');
    expect(ventas).not.toContain('> Poner en espera');
    expect(ventas).toContain('> En espera');
    expect(ventas).not.toContain('Limpiar carrito');
    expect(ventas).not.toContain('Crear producto en Inventario');
    expect(ventas).not.toContain('Toca el buscador para agregar productos');
  });

  it('Caja: arqueo, cierre e historial en corto', () => {
    expect(caja).toContain('Merma · Gasto ·');
    expect(caja).toContain('Hoy · <b>no cierra el período</b>');
    expect(caja).toContain('aria-label="Buscar en el historial (nombre, fecha, monto)"');
    expect(caja).not.toContain('Cerrar período y empezar nuevo');
    expect(caja).not.toContain('Aún no pediste los cambios');
  });

  it('Fiados: WhatsApp y copiar en corto, aria completo', () => {
    // Oleada 7.11: icono con la palabra corta en title.
    expect(fiados).toContain('title="WhatsApp"');
    expect(fiados).toContain(':aria-label="\'Recordar por WhatsApp a \' + f.cliente"');
    expect(fiados).toContain('Sin pendientes. Nacen al cobrar como fiado.');
    expect(fiados).not.toContain('Sin fiados pendientes. Los fiados se crean');
  });

  it('Inventario: productos, precios y vacíos en corto', () => {
    expect(inventario).toContain('Pulsación larga o ⋯: editar/archivar');
    expect(inventario).toContain('En bloque · vista previa · no mueve caja');
    expect(inventario).not.toContain('Mantén pulsado un producto para editarlo o archivarlo');
    expect(inventario).not.toContain('Sin productos que coincidan con la búsqueda o el filtro');
  });

  it('Ajustes frecuentes: menú, pantalla y ventas en corto', () => {
    expect(ajustes).toContain('<b>Avisos</b>');
    expect(ajustes).toContain('Billetes al cobrar');
    expect(ajustes).toContain('aria-label="Calculadora de billetes al cobrar"');
    expect(ajustes).toContain('aria-label="Recibo digital por venta"');
    expect(ajustes).toContain('Al crear producto.');
    expect(pantalla).toContain('Toda la app · 1× a 2×');
    expect(pantalla).not.toContain('Muestra u oculta el buscador global');
  });

  it('avisos de dinero/decisión conservan su explicación', () => {
    // Respaldo y borrado: la frase completa es la información.
    expect(ajustes).toContain('No se\n                puede deshacer.');
    expect(caja).toContain('Sin elegir, ninguno cuenta en ganancia.');
    expect(ventas).toContain('Sin tocar: se cobra');
  });
});
