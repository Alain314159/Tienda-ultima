/**
 * Ventas en espera (frente 45): mecanismo local, sin sync.
 *
 * Clave separada `esperaPro` (nunca una envoltura única con el
 * carrito activo: un JSON roto perdería activo + esperas de golpe y
 * dos pestañas se pisarían). Máximo 5, sin reserva de stock, precio
 * pactado por defecto, reconciliación visible al recuperar y sin
 * anticipos: con dinero recibido no se aparca.
 *
 * Este módulo es el mecanismo puro + la persistencia de la clave.
 * Las acciones que mueven el carrito activo viven en el store de
 * ventas (orden seguro de escrituras) y la superficie en VentasView.
 */
import type { ItemCarrito, Producto, VentaEnEspera } from '../../types';
import { esVentaRapidaId, precioConDescuento } from '../../types';
import { n, m, q, nDinero } from '../../utils/numero';
import { genId } from '../../utils/id';
import { claveLocal } from '../../services/registroTiendas';

/** Clave local de las esperas de ESTA tienda (histórica en la principal, con sufijo en las demás). Separada del carrito a propósito. */
export const CLAVE_ESPERA = claveLocal('esperaPro');
/** Marca de «ya se ofreció quitar las viejas hoy» (cerrar el día). */
export const CLAVE_ESPERA_AVISO_CIERRE = claveLocal('esperaProAvisoCierre');
/** Máximo de ventas en espera: la sexta se bloquea, nunca reemplaza. */
export const MAX_ESPERAS = 5;

/** Lo mínimo que se necesita de localStorage (inyectable en tests). */
export interface AlmacenLocal {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}

function almacenPorDefecto(): AlmacenLocal | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Línea saneada de una espera leída: sin id/nombre no es línea. */
function sanearItem(crudo: unknown): ItemCarrito | null {
  if (!crudo || typeof crudo !== 'object') return null;
  const it = crudo as Record<string, unknown>;
  if (typeof it.productoId !== 'string' || !it.productoId) return null;
  if (typeof it.nombre !== 'string' || !it.nombre) return null;
  const cant = n(it.cant as number | string);
  const precio = nDinero(it.precio as number | string);
  if (!isFinite(cant) || cant <= 0 || !isFinite(precio) || precio < 0) return null;
  const linea: ItemCarrito = {
    productoId: it.productoId,
    nombre: it.nombre,
    cant: it.cant as number | string,
    precio: it.precio as number | string,
  };
  if (typeof it.unidad === 'string') linea.unidad = it.unidad;
  if (it.ventaRapida === true) linea.ventaRapida = true;
  if (typeof it.costo === 'number' || typeof it.costo === 'string') linea.costo = it.costo;
  if (typeof it.descuento === 'number' || typeof it.descuento === 'string') linea.descuento = it.descuento;
  if (typeof it.precioNormal === 'number' || typeof it.precioNormal === 'string') linea.precioNormal = it.precioNormal;
  if (it.precioTocado === true) linea.precioTocado = true;
  if (typeof it.precioCatalogoAlAparcar === 'number' || typeof it.precioCatalogoAlAparcar === 'string') {
    linea.precioCatalogoAlAparcar = it.precioCatalogoAlAparcar;
  }
  return linea;
}

function sanearEspera(crudo: unknown): VentaEnEspera | null {
  if (!crudo || typeof crudo !== 'object') return null;
  const e = crudo as Record<string, unknown>;
  if (typeof e.id !== 'string' || !e.id) return null;
  if (!Array.isArray(e.items)) return null;
  const items = e.items.map(sanearItem).filter((i): i is ItemCarrito => i !== null);
  if (items.length === 0) return null;
  const creadaEn =
    typeof e.creadaEn === 'string' && !isNaN(new Date(e.creadaEn).getTime()) ? e.creadaEn : new Date(0).toISOString();
  return {
    id: e.id,
    creadaEn,
    ...(typeof e.etiqueta === 'string' && e.etiqueta.trim() ? { etiqueta: e.etiqueta.trim() } : {}),
    ...(typeof e.clienteId === 'string' && e.clienteId ? { clienteId: e.clienteId } : {}),
    ...(typeof e.clienteNombre === 'string' && e.clienteNombre ? { clienteNombre: e.clienteNombre } : {}),
    ...(typeof e.cuentaId === 'string' && e.cuentaId ? { cuentaId: e.cuentaId } : {}),
    items,
  };
}

/**
 * Lee las esperas de la clave. JSON roto o forma desconocida = lista
 * vacía (el daño queda aislado en esta clave; el carrito activo vive
 * en otra). Nunca se recorta en silencio: si hubiera más de 5 por un
 * intercambio interrumpido, se leen todas y la superficie bloquea
 * aparcar hasta bajar del máximo.
 */
export function leerEsperas(almacen: AlmacenLocal | null = almacenPorDefecto()): VentaEnEspera[] {
  if (!almacen) return [];
  try {
    const crudo = almacen.getItem(CLAVE_ESPERA);
    if (!crudo) return [];
    const parsed: unknown = JSON.parse(crudo);
    const lista =
      parsed && typeof parsed === 'object' && Array.isArray((parsed as { esperas?: unknown }).esperas)
        ? ((parsed as { esperas: unknown[] }).esperas as unknown[])
        : Array.isArray(parsed)
          ? parsed
          : [];
    return lista.map(sanearEspera).filter((e): e is VentaEnEspera => e !== null);
  } catch {
    return [];
  }
}

/** Escribe la envoltura `{ v: 1, esperas }`. Lanza si no se pudo. */
export function guardarEsperas(esperas: VentaEnEspera[], almacen: AlmacenLocal | null = almacenPorDefecto()): void {
  if (!almacen) throw new Error('Sin almacenamiento local');
  almacen.setItem(CLAVE_ESPERA, JSON.stringify({ v: 1, esperas }));
}

/** Total pactado de una espera (lo que pagaría el cliente). */
export function totalEspera(espera: VentaEnEspera): number {
  return m(espera.items.reduce((s, it) => s + precioConDescuento(it.precio, it.descuento) * n(it.cant), 0));
}

/**
 * Copia de líneas lista para aparcar: foto del precio de catálogo de
 * hoy y bandera de negociado derivada también de la foto normal (un
 * precio distinto del normal fue tocado, aunque la bandera no se
 * hubiera puesto por venir de un carrito viejo restaurado).
 */
export function prepararItemsParaEspera(items: ItemCarrito[], catalogo: readonly Producto[]): ItemCarrito[] {
  const porId = new Map(catalogo.map((p) => [p.id, p]));
  return items.map((it) => {
    const copia: ItemCarrito = { ...it };
    if (copia.ventaRapida || esVentaRapidaId(copia.productoId)) return copia;
    const prod = porId.get(copia.productoId);
    if (prod) copia.precioCatalogoAlAparcar = String(m(nDinero(prod.precio)));
    else if (copia.precioNormal != null) copia.precioCatalogoAlAparcar = String(m(nDinero(copia.precioNormal)));
    const cobrado = precioConDescuento(copia.precio, copia.descuento);
    if (
      copia.precioTocado ||
      nDinero(copia.descuento ?? 0) > 0 ||
      (copia.precioNormal != null && Math.abs(cobrado - m(nDinero(copia.precioNormal))) > 0.001)
    ) {
      copia.precioTocado = true;
    }
    return copia;
  });
}

export interface OpcionesAparcar {
  etiqueta?: string;
  clienteId?: string;
  clienteNombre?: string;
  cuentaId?: string;
  ahora?: Date;
}

/** Arma la espera (sin persistir): id y hora solos, sin pedir nombre. */
export function crearEspera(items: ItemCarrito[], opciones: OpcionesAparcar = {}): VentaEnEspera {
  return {
    id: genId('espera'),
    creadaEn: (opciones.ahora ?? new Date()).toISOString(),
    ...(opciones.etiqueta?.trim() ? { etiqueta: opciones.etiqueta.trim() } : {}),
    ...(opciones.clienteId ? { clienteId: opciones.clienteId } : {}),
    ...(opciones.clienteNombre ? { clienteNombre: opciones.clienteNombre } : {}),
    ...(opciones.cuentaId ? { cuentaId: opciones.cuentaId } : {}),
    items,
  };
}

// ===== RECONCILIACIÓN (compartida: recuperar espera y restaurar) =====

export type EstadoLineaReconciliada = 'ok' | 'falta-stock' | 'sin-catalogo' | 'precio-cambio';

export interface LineaReconciliada {
  item: ItemCarrito;
  estado: EstadoLineaReconciliada;
  /** Cantidad que lleva la línea. */
  cant: number;
  /** Stock que queda para esta línea (solo en falta-stock). */
  hay?: number;
  /** Precio pactado por unidad (solo en precio-cambio). */
  pactado?: number;
  /** Precio de catálogo de hoy por unidad (solo en precio-cambio). */
  hoy?: number;
}

/** ¿El precio de la línea fue negociado (no avisar de cambio)? */
export function precioEsNegociado(it: ItemCarrito): boolean {
  if (it.precioTocado) return true;
  if (nDinero(it.descuento ?? 0) > 0) return true;
  if (it.precioNormal != null && it.precioNormal !== '') {
    const cobrado = precioConDescuento(it.precio, it.descuento);
    if (Math.abs(cobrado - m(nDinero(it.precioNormal))) > 0.001) return true;
  }
  return false;
}

/**
 * Reconcilia líneas contra catálogo y stock frescos, sin tocar nada:
 * - venta rápida pasa siempre, sin aviso;
 * - producto archivado o borrado: `sin-catalogo` (no se cobra a ciegas);
 * - cantidad mayor que el stock que queda para la línea (descontando
 *   lo que ya llevan las líneas anteriores del mismo producto):
 *   `falta-stock`, sin recorte silencioso — decide la persona;
 * - precio de catálogo distinto del de al aparcar y no negociado:
 *   `precio-cambio`; el defecto es cobrar lo pactado.
 * Una línea con falta de stock y precio cambiado se señala por el
 * stock (lo que bloquea el cobro); el precio se vuelve a mirar cuando
 * el stock se resuelva.
 */
export function reconciliar(
  items: readonly ItemCarrito[],
  catalogo: readonly Producto[],
  stockDe: (productoId: string) => number
): LineaReconciliada[] {
  const porId = new Map(catalogo.map((p) => [p.id, p]));
  const restante = new Map<string, number>();
  return items.map((item) => {
    const cant = q(n(item.cant));
    if (item.ventaRapida || esVentaRapidaId(item.productoId)) return { item, estado: 'ok' as const, cant };
    const prod = porId.get(item.productoId);
    if (!prod || prod.archivado) return { item, estado: 'sin-catalogo' as const, cant };
    if (!restante.has(item.productoId)) restante.set(item.productoId, q(Math.max(0, stockDe(item.productoId))));
    const hay = restante.get(item.productoId) ?? 0;
    if (cant > hay) return { item, estado: 'falta-stock' as const, cant, hay };
    restante.set(item.productoId, q(hay - cant));
    if (!precioEsNegociado(item)) {
      const alAparcar =
        item.precioCatalogoAlAparcar != null && item.precioCatalogoAlAparcar !== ''
          ? m(nDinero(item.precioCatalogoAlAparcar))
          : item.precioNormal != null && item.precioNormal !== ''
            ? m(nDinero(item.precioNormal))
            : null;
      const hoy = m(nDinero(prod.precio));
      if (alAparcar !== null && Math.abs(hoy - alAparcar) > 0.001) {
        return {
          item,
          estado: 'precio-cambio' as const,
          cant,
          pactado: precioConDescuento(item.precio, item.descuento),
          hoy,
        };
      }
    }
    return { item, estado: 'ok' as const, cant };
  });
}

/** Líneas que impiden cobrar hasta que la persona decida. */
export function problemasReconciliacion(lineas: LineaReconciliada[]): LineaReconciliada[] {
  return lineas.filter((l) => l.estado === 'falta-stock' || l.estado === 'sin-catalogo');
}

/** Diferencia de precio en dinero total (pactado contra hoy). */
export function diferenciaPrecioReconciliada(lineas: LineaReconciliada[]): { pactado: number; hoy: number } | null {
  const cambios = lineas.filter((l) => l.estado === 'precio-cambio');
  if (cambios.length === 0) return null;
  return {
    pactado: m(cambios.reduce((s, l) => s + (l.pactado ?? 0) * l.cant, 0)),
    hoy: m(cambios.reduce((s, l) => s + (l.hoy ?? 0) * l.cant, 0)),
  };
}

/**
 * Aviso suave al cobrar (sin reservar): solo si esta venta se lleva
 * todo el stock de algo que una espera necesita. Agregar nunca avisa
 * y cobrar nunca se bloquea por esto.
 */
export function cobroDejaSinStockAEspera(
  carrito: readonly ItemCarrito[],
  esperas: readonly VentaEnEspera[],
  stockDe: (productoId: string) => number
): boolean {
  if (esperas.length === 0) return false;
  const enCarrito = new Map<string, number>();
  for (const it of carrito) {
    if (it.ventaRapida || esVentaRapidaId(it.productoId)) continue;
    enCarrito.set(it.productoId, q((enCarrito.get(it.productoId) ?? 0) + n(it.cant)));
  }
  for (const [productoId, cant] of enCarrito) {
    const stock = stockDe(productoId);
    if (cant < stock) continue;
    const necesita = esperas.some((e) =>
      e.items.some((it) => !it.ventaRapida && it.productoId === productoId && n(it.cant) > 0)
    );
    if (necesita) return true;
  }
  return false;
}

/**
 * Aparcar desde el modal de cobro solo sin dinero recibido: con
 * dinero en la mano y sin registro, el arqueo descuadra. Sin
 * anticipos en esta versión.
 */
export function puedeAparcarDesdeCobro(recibido: number | string, totalContado = 0): boolean {
  return !(nDinero(recibido) > 0) && !(n(totalContado) > 0);
}

// ===== EDAD Y CADUCIDAD (nunca borrado automático) =====

function inicioDelDia(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** ¿La espera es de ayer o de antes (día local)? */
export function esEsperaVieja(espera: VentaEnEspera, ahora: Date = new Date()): boolean {
  const creada = new Date(espera.creadaEn);
  if (isNaN(creada.getTime())) return false;
  return inicioDelDia(creada) < inicioDelDia(ahora);
}

/** Edad en lenguaje llano: «hace 20 min», «hace 2 h», «de ayer». */
export function edadEsperaTexto(espera: VentaEnEspera, ahora: Date = new Date()): string {
  const creada = new Date(espera.creadaEn);
  if (isNaN(creada.getTime())) return 'de antes';
  const dias = Math.round((inicioDelDia(ahora) - inicioDelDia(creada)) / 86400000);
  if (dias === 1) return 'de ayer';
  if (dias > 1) return 'de hace ' + dias + ' días';
  const minutos = Math.max(0, Math.floor((ahora.getTime() - creada.getTime()) / 60000));
  if (minutos < 1) return 'ahora mismo';
  if (minutos < 60) return 'hace ' + minutos + ' min';
  const horas = Math.floor(minutos / 60);
  return 'hace ' + horas + ' h';
}

/** Esperas de ayer o antes que se ofrecen quitar al cerrar el día. */
export function esperasViejas(esperas: readonly VentaEnEspera[], ahora: Date = new Date()): VentaEnEspera[] {
  return esperas.filter((e) => esEsperaVieja(e, ahora));
}

/**
 * ¿Toca ofrecer quitar las viejas al cerrar el día? Solo si hay y no
 * se ofreció ya hoy («Dejarlas» no vuelve a preguntar ese día).
 */
export function debeOfrecerQuitarViejas(
  esperas: readonly VentaEnEspera[],
  ultimoAviso: string | null,
  ahora: Date = new Date()
): boolean {
  if (esperasViejas(esperas, ahora).length === 0) return false;
  const hoy = ahora.getFullYear() + '-' + (ahora.getMonth() + 1) + '-' + ahora.getDate();
  return ultimoAviso !== hoy;
}

export function marcaAvisoCierre(ahora: Date = new Date()): string {
  return ahora.getFullYear() + '-' + (ahora.getMonth() + 1) + '-' + ahora.getDate();
}
