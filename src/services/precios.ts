/**
 * Precios (oleada calma): ajuste en bloque con vista previa,
 * historial del precio de venta, aviso de margen al comprar y
 * comparador de costo por proveedor.
 *
 * Todo es cálculo puro sobre datos ya registrados: ninguna función
 * de aquí escribe ni mueve dinero. Ajustar un precio solo cambia el
 * precio de venta futuro; la caja, las ventas ya registradas, los
 * lotes y el libro diario no se tocan (la escritura vive en
 * useProductosStore y solo escribe en `productos`).
 *
 * Redondeo del ajuste en bloque: el precio nuevo se redondea a
 * centavos (2 decimales), que es como se anuncia y se cobra un
 * precio. Un ajuste que dejaría el precio en 0 o negativo no se
 * aplica a ese producto: se omite con su motivo, nunca se recorta
 * a un mínimo inventado.
 */
import type { CambioPrecio, Compra, OrigenCambioPrecio, Producto } from '../types';
import { n, m, redondearA } from '../utils/numero';
import { fmt, fmtFecha } from '../utils/formato';
import { plegarAcentos } from '../utils/texto';
import { genId } from '../utils/id';

export type ModoAjustePrecio = 'porcentaje' | 'importe';

/**
 * Tope del historial guardado por producto. Muy por debajo del tope
 * de la frontera de sync/respaldo (1000 detalles por fila): sin
 * tope, un producto con miles de cambios dejaría de sincronizar.
 * Se conservan los cambios más recientes.
 */
export const MAX_HISTORIAL_PRECIOS = 200;

/** Precio a centavos: la precisión con la que se anuncia un precio. */
export function redondearPrecio(v: number): number {
  return redondearA(v, 2);
}

/**
 * Precio resultante de un ajuste, o null si no se puede aplicar
 * (precio actual sin valor, ajuste vacío o resultado ≤ 0).
 * `valor` negativo baja el precio: −10 % o −5 de importe.
 */
export function precioAjustado(antes: number, modo: ModoAjustePrecio, valor: number): number | null {
  if (!Number.isFinite(antes) || antes <= 0) return null;
  if (!Number.isFinite(valor) || valor === 0) return null;
  const bruto = modo === 'porcentaje' ? antes * (1 + valor / 100) : antes + valor;
  if (!Number.isFinite(bruto)) return null;
  const despues = redondearPrecio(bruto);
  return despues > 0 ? despues : null;
}

export interface FilaVistaPreviaPrecio {
  id: string;
  nombre: string;
  antes: number;
  /** Precio nuevo; null si el ajuste no se puede aplicar. */
  despues: number | null;
  diferencia: number;
  aplicable: boolean;
  /** Por qué no se aplica, cuando no se aplica. */
  motivo?: string;
}

/**
 * Vista previa del ajuste en bloque sobre los productos dados.
 * Los archivados no entran: su precio no se vende y ajustarlo
 * solo ensuciaría su historial. Nada se escribe aquí.
 */
export function vistaPreviaAjustePrecios(
  productos: readonly Producto[],
  modo: ModoAjustePrecio,
  valor: number
): FilaVistaPreviaPrecio[] {
  const filas: FilaVistaPreviaPrecio[] = [];
  for (const p of productos) {
    if (p.archivado) continue;
    const antes = n(p.precio);
    if (!(antes > 0)) {
      filas.push({
        id: p.id,
        nombre: p.nombre,
        antes,
        despues: null,
        diferencia: 0,
        aplicable: false,
        motivo: 'Sin precio de venta',
      });
      continue;
    }
    const despues = precioAjustado(antes, modo, valor);
    if (despues === null) {
      filas.push({
        id: p.id,
        nombre: p.nombre,
        antes,
        despues: null,
        diferencia: 0,
        aplicable: false,
        motivo: 'El precio quedaría en cero o negativo',
      });
      continue;
    }
    if (despues === redondearPrecio(antes)) {
      filas.push({
        id: p.id,
        nombre: p.nombre,
        antes,
        despues,
        diferencia: 0,
        aplicable: false,
        motivo: 'El precio no cambia con este ajuste',
      });
      continue;
    }
    filas.push({
      id: p.id,
      nombre: p.nombre,
      antes,
      despues,
      diferencia: m(despues - antes),
      aplicable: true,
    });
  }
  return filas;
}

/** Historial válido de un producto, del más viejo al más nuevo. */
function historialSano(producto: Pick<Producto, 'historialPrecios'>): CambioPrecio[] {
  const lista = Array.isArray(producto.historialPrecios) ? producto.historialPrecios : [];
  return lista.filter(
    (c) =>
      c &&
      typeof c.fecha === 'string' &&
      typeof c.despues === 'number' &&
      Number.isFinite(c.despues) &&
      (c.antes === null || (typeof c.antes === 'number' && Number.isFinite(c.antes)))
  );
}

/**
 * Historial para mostrar: del cambio más reciente al más viejo.
 * Un producto anterior a esta función devuelve lista vacía hasta
 * su primer cambio registrado; no se inventa un pasado.
 */
export function historialPrecioDe(producto: Pick<Producto, 'historialPrecios'>): CambioPrecio[] {
  return historialSano(producto).slice().reverse();
}

export function etiquetaOrigenPrecio(origen: OrigenCambioPrecio | string | undefined): string {
  switch (origen) {
    case 'alta':
      return 'Precio inicial';
    case 'bloque':
      return 'Ajuste en bloque';
    case 'deshacer':
      return 'Deshacer ajuste en bloque';
    default:
      return 'Cambio manual';
  }
}

/**
 * Copia del producto con el precio nuevo y el cambio anotado en su
 * historial (con tope). Si el precio no cambia de verdad, devuelve
 * el producto tal cual: guardar sin tocar el precio no genera
 * historial. El alta (`antes: null`) siempre se anota.
 */
export function conPrecioNuevo(
  producto: Producto,
  despues: number,
  origen: OrigenCambioPrecio,
  opciones: { fecha?: string; loteId?: string; modo?: ModoAjustePrecio | undefined; valor?: number | undefined } = {}
): Producto {
  const antes = origen === 'alta' ? null : n(producto.precio);
  // Sin cambio no se anota, pero el precio queda normalizado a
  // número (un respaldo viejo pudo traerlo como texto).
  if (antes !== null && m(antes) === m(despues)) return { ...producto, precio: despues };
  const cambio: CambioPrecio = {
    id: genId('precio'),
    fecha: opciones.fecha || new Date().toISOString(),
    antes,
    despues: m(despues),
    origen,
    ...(opciones.loteId ? { loteId: opciones.loteId } : {}),
    ...(opciones.modo ? { modo: opciones.modo } : {}),
    ...(opciones.valor !== undefined ? { valor: opciones.valor } : {}),
  };
  const historial = [...historialSano(producto), cambio].slice(-MAX_HISTORIAL_PRECIOS);
  return { ...producto, precio: despues, historialPrecios: historial };
}

export interface AjusteEnBloquePendiente {
  loteId: string;
  /** Fecha del ajuste (ISO). */
  fecha: string;
  /** Productos que ese ajuste cambió y aún no se han deshecho. */
  cantidad: number;
  modo?: ModoAjustePrecio;
  valor?: number;
}

/**
 * Último ajuste en bloque que todavía se puede deshacer, deducido
 * del historial guardado en los productos: así el botón de
 * deshacer sigue disponible aunque la aplicación se haya cerrado
 * después de aplicar. Un lote ya deshecho no se vuelve a ofrecer.
 */
export function ultimoAjusteEnBloque(
  productos: readonly Pick<Producto, 'historialPrecios'>[]
): AjusteEnBloquePendiente | null {
  const lotes = new Map<string, AjusteEnBloquePendiente>();
  const deshechos = new Set<string>();
  for (const p of productos) {
    for (const c of historialSano(p)) {
      if (!c.loteId) continue;
      if (c.origen === 'deshacer') {
        deshechos.add(c.loteId);
        continue;
      }
      if (c.origen !== 'bloque') continue;
      const previo = lotes.get(c.loteId);
      if (previo) {
        previo.cantidad += 1;
        if (c.fecha > previo.fecha) previo.fecha = c.fecha;
      } else {
        lotes.set(c.loteId, {
          loteId: c.loteId,
          fecha: c.fecha,
          cantidad: 1,
          ...(c.modo ? { modo: c.modo } : {}),
          ...(c.valor !== undefined ? { valor: c.valor } : {}),
        });
      }
    }
  }
  let ultimo: AjusteEnBloquePendiente | null = null;
  for (const lote of lotes.values()) {
    if (deshechos.has(lote.loteId)) continue;
    if (!ultimo || lote.fecha > ultimo.fecha) ultimo = lote;
  }
  return ultimo;
}

/** Texto serio del ajuste aplicado, para confirmar y para deshacer. */
export function textoAjusteEnBloque(modo: ModoAjustePrecio | undefined, valor: number | undefined): string {
  if (modo === undefined || valor === undefined) return 'ajuste en bloque';
  if (modo === 'porcentaje') return (valor > 0 ? 'subida del ' : 'bajada del ') + Math.abs(valor) + ' %';
  return (valor > 0 ? 'subida de ' : 'bajada de ') + fmt(Math.abs(valor)) + ' por producto';
}

// ===== Proveedor y comparador de costo =====

/** Proveedor tal como se guarda: sin espacios de más, con tope. */
export function normalizarProveedor(v: unknown): string {
  return String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** Clave de agrupación: «Distribuidora López» y «distribuidora lopez» son el mismo. */
function claveProveedor(proveedor: string): string {
  return plegarAcentos(proveedor).toLowerCase();
}

/** Proveedores ya usados en compras registradas, para sugerirlos. */
export function proveedoresConocidos(compras: readonly Compra[]): string[] {
  const porClave = new Map<string, string>();
  for (const c of compras) {
    const proveedor = normalizarProveedor(c.proveedor);
    if (proveedor) porClave.set(claveProveedor(proveedor), proveedor);
  }
  return [...porClave.values()].sort((a, b) => a.localeCompare(b, 'es'));
}

export interface FilaComparadorProveedor {
  /** Nombre a mostrar («Sin proveedor» para las compras sin anotar). */
  proveedor: string;
  sinProveedor: boolean;
  compras: number;
  cantidadTotal: number;
  /** Costo por unidad de la compra más reciente a este proveedor. */
  ultimoCosto: number;
  ultimaFecha: string;
  /** Costo medio ponderado por cantidad (total ÷ cantidad). */
  costoPromedio: number;
  /** Cuánto más caro es su último costo que el menor último costo. */
  diferenciaUltimo: number;
}

/**
 * Comparador de costo por proveedor de un producto, solo con
 * compras registradas y no anuladas. Ordenado por el costo más
 * reciente, de menor a mayor: es el precio al que hoy se le puede
 * volver a comprar a cada uno. El promedio ponderado va como
 * contexto, no manda en el orden.
 */
export function comparadorCostoProveedor(compras: readonly Compra[], productoId: string): FilaComparadorProveedor[] {
  const grupos = new Map<
    string,
    {
      proveedor: string;
      sinProveedor: boolean;
      compras: number;
      cantidadTotal: number;
      total: number;
      ultimoCosto: number;
      ultimaFecha: string;
    }
  >();
  for (const c of compras) {
    if (c.productoId !== productoId || c.anulada) continue;
    const cantidad = n(c.cantidad);
    const costo = n(c.costo);
    if (!(cantidad > 0) || !(costo > 0)) continue;
    const proveedor = normalizarProveedor(c.proveedor);
    const clave = proveedor ? claveProveedor(proveedor) : '';
    const grupo = grupos.get(clave) || {
      proveedor: proveedor || 'Sin proveedor',
      sinProveedor: !proveedor,
      compras: 0,
      cantidadTotal: 0,
      total: 0,
      ultimoCosto: 0,
      ultimaFecha: '',
    };
    grupo.compras += 1;
    grupo.cantidadTotal = m(grupo.cantidadTotal + cantidad);
    grupo.total = m(grupo.total + (n(c.total) > 0 ? n(c.total) : cantidad * costo));
    if (!grupo.ultimaFecha || c.fecha >= grupo.ultimaFecha) {
      grupo.ultimaFecha = c.fecha;
      grupo.ultimoCosto = costo;
      if (proveedor) grupo.proveedor = proveedor;
    }
    grupos.set(clave, grupo);
  }
  const filas = [...grupos.values()].map((g) => ({
    proveedor: g.proveedor,
    sinProveedor: g.sinProveedor,
    compras: g.compras,
    cantidadTotal: g.cantidadTotal,
    ultimoCosto: g.ultimoCosto,
    ultimaFecha: g.ultimaFecha,
    costoPromedio: g.cantidadTotal > 0 ? g.total / g.cantidadTotal : 0,
    diferenciaUltimo: 0,
  }));
  const menorUltimo = filas.length ? Math.min(...filas.map((f) => f.ultimoCosto)) : 0;
  for (const f of filas) f.diferenciaUltimo = m(f.ultimoCosto - menorUltimo);
  return filas.sort((a, b) => a.ultimoCosto - b.ultimoCosto || a.proveedor.localeCompare(b.proveedor, 'es'));
}

// ===== Aviso de margen al registrar una compra =====

export interface AvisoMargenCompra {
  nivel: 'perdida' | 'sin-ganancia' | 'sin-precio' | 'ganancia';
  texto: string;
  /** Se pinta como aviso (no como dato tranquilo). */
  ojo: boolean;
  /** Hay que confirmar antes de registrar; nunca se bloquea. */
  confirmar: boolean;
}

/**
 * Margen de la compra que se está registrando, con el costo
 * exacto por unidad (nunca el redondeado de la vista previa) y,
 * si se conoce, el costo de la compra anterior del mismo
 * producto: si el costo nuevo subió, se dice cuánto baja la
 * ganancia por unidad aunque todavía se gane. Confirmar solo se
 * pide cuando no se gana nada o no hay precio de venta.
 */
export function avisoMargenCompra(datos: {
  precioVenta: number;
  costoUnitario: number;
  costoAnterior?: number | undefined;
  fechaAnterior?: string | undefined;
}): AvisoMargenCompra | null {
  const precio = n(datos.precioVenta);
  const costo = n(datos.costoUnitario);
  if (!(costo > 0)) return null;
  const anterior = datos.costoAnterior !== undefined ? n(datos.costoAnterior) : 0;
  const hayAnterior = anterior > 0 && m(anterior) !== m(costo);
  const cuandoAnterior = datos.fechaAnterior ? ' del ' + fmtFecha(datos.fechaAnterior) : '';
  if (!(precio > 0)) {
    return {
      nivel: 'sin-precio',
      texto:
        'Este producto todavía no tiene precio de venta: no se puede saber si esta compra deja ganancia. ' +
        'Cuesta ' +
        fmt(costo) +
        ' por unidad.',
      ojo: true,
      confirmar: true,
    };
  }
  if (costo > precio) {
    return {
      nivel: 'perdida',
      texto:
        'Ojo: cuesta ' +
        fmt(costo) +
        ' y se vende a ' +
        fmt(precio) +
        '. Pierdes ' +
        fmt(costo - precio) +
        ' por unidad.' +
        (hayAnterior ? ' El costo anterior' + cuandoAnterior + ' era ' + fmt(anterior) + ' por unidad.' : ''),
      ojo: true,
      confirmar: true,
    };
  }
  if (costo === precio) {
    return {
      nivel: 'sin-ganancia',
      texto:
        'Ojo: cuesta lo mismo que se vende (' +
        fmt(precio) +
        '). No ganas nada.' +
        (hayAnterior ? ' El costo anterior' + cuandoAnterior + ' era ' + fmt(anterior) + ' por unidad.' : ''),
      ojo: true,
      confirmar: true,
    };
  }
  let texto = 'Ganas ' + fmt(precio - costo) + ' por unidad';
  if (hayAnterior) {
    const antes =
      precio - anterior > 0
        ? 'antes ganabas ' + fmt(precio - anterior) + ' por unidad'
        : 'antes ese costo no dejaba ganancia';
    texto +=
      '. El costo ' +
      (costo > anterior ? 'subió' : 'bajó') +
      ' desde ' +
      fmt(anterior) +
      cuandoAnterior +
      ': ' +
      antes +
      '.';
  }
  return { nivel: 'ganancia', texto, ojo: false, confirmar: false };
}
