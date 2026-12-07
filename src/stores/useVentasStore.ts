/**
 * Store de Ventas y Carrito
 * Gestiona ventas, carrito y cálculos de ganancia
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Venta, ItemCarrito, Producto } from '../types';
import { metodoPagoDeVenta, PREFIJO_VENTA_RAPIDA } from '../types';
import { n, m } from '../utils/numero';
import { P, genId } from '../utils/id';
import { db } from '../db';
import { crearEnPeriodo } from '../utils/fecha';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { programarRegeneracionAsientos } from '../services/libroDiario';
import { aplicarLotesEnBD, gananciaItem as gananciaItemFIFO } from '../services/fifo';
import { recargarStores } from './recarga';
import { useLotesStore } from './useLotesStore';
import { useProductosStore } from './useProductosStore';
import { useConfigStore } from './useConfigStore';
import { crearCargaPerezosa } from './cargaPerezosa';

export const useVentasStore = defineStore('ventas', () => {
  // ===== ESTORES DEPENDIENTES =====
  const lotesStore = useLotesStore();
  const productosStore = useProductosStore();
  const configStore = useConfigStore();

  // ===== ESTADO =====
  const ventas = ref<Venta[]>([]);
  const carrito = ref<ItemCarrito[]>([]);
  const busqVenta = ref('');
  const focusVenta = ref(false);
  const ventaExpandida = ref<string | null>(null);

  // ===== GETTERS =====

  /**
   * Lista de productos para venta (con stock)
   */
  const listaVenta = computed(() => {
    const busq = busqVenta.value.toLowerCase().trim();
    const stockMap = lotesStore.stockMap;

    return productosStore.prodsActivos.filter((p) => {
      if ((stockMap[p.id] || 0) <= 0) return false;
      // Render defensivo: nombre/codigo corruptos (inyeccion BD) no deben
      // matar la vista — se comparan como cadena vacia
      if (
        busq &&
        !(
          (p.nombre || '').toLowerCase().includes(busq) ||
          String(p.codigo ?? '')
            .toLowerCase()
            .includes(busq)
        )
      )
        return false;
      return true;
    });
  });

  /**
   * Total del carrito
   */
  const totalCarrito = computed(() => {
    return m(carrito.value.reduce((s, it) => s + n(it.precio) * n(it.cant), 0));
  });

  /**
   * Ganancia por item del carrito.
   * M5 (lote C2): el store DELEGA en el servicio FIFO (una sola fuente de
   * verdad). Antes había dos definiciones idénticas —esta y la de
   * services/fifo.ts— que podían divergir en silencio.
   */
  function gananciaItem(it: ItemCarrito) {
    return gananciaItemFIFO(it, lotesStore.lotes);
  }

  /**
   * Ganancia total del carrito
   */
  const gananciaCarrito = computed(() => {
    return m(carrito.value.reduce((s, it) => s + gananciaItem(it), 0));
  });

  /**
   * Subtotal de un item del carrito
   */
  function subTotalItem(it: ItemCarrito) {
    return m(n(it.precio) * n(it.cant));
  }

  /**
   * Ventas no anuladas del período actual (lista única).
   * ventasPeriodo y gananciaBrutaPeriodo derivan de aquí: antes cada uno
   * filtraba y parseaba las fechas por su cuenta (mismo total 2 veces).
   */
  const ventasPeriodoLista = computed(() => {
    const enPeriodoActual = crearEnPeriodo(configStore.periodoInicio);
    return ventas.value.filter((v) => !v.anulada && enPeriodoActual(v.fecha));
  });

  /**
   * Ventas del período actual
   */
  const ventasPeriodo = computed(() => {
    return m(ventasPeriodoLista.value.reduce((s, v) => s + n(v.total), 0));
  });

  /**
   * Ventas históricas totales (no anuladas).
   * Es el total de INGRESOS por ventas (todos los métodos de pago):
   * la ganancia y los reportes de ventas lo usan tal cual.
   * NO es la base del saldo de caja: para eso está ventasEfectivoTotal.
   */
  const ventasTotal = computed(() => {
    return m(ventas.value.filter((v) => !v.anulada).reduce((s, v) => s + n(v.total), 0));
  });

  /**
   * Ventas históricas en EFECTIVO (no anuladas). Base del saldo de caja:
   * solo el efectivo entra al cajón; transferencia/tarjeta/fiado no
   * suman a caja. Las ventas viejas sin `metodoPago` cuentan como
   * efectivo (ver metodoPagoDeVenta).
   */
  const ventasEfectivoTotal = computed(() => {
    return m(
      ventas.value.filter((v) => !v.anulada && metodoPagoDeVenta(v) === 'efectivo').reduce((s, v) => s + n(v.total), 0)
    );
  });

  /**
   * Ganancia bruta del período
   */
  const gananciaBrutaPeriodo = computed(() => {
    return m(ventasPeriodoLista.value.reduce((s, v) => s + n(v.ganancia), 0));
  });

  /**
   * Ventas filtradas por búsqueda
   */
  const ventasFiltradas = computed(() => {
    let list = ventas.value.slice().sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
    const busq = busqVenta.value.toLowerCase().trim();
    if (busq) list = list.filter((v) => v.items.some((i) => (i.nombre || '').toLowerCase().includes(busq)));
    return list;
  });

  // ===== ACCIONES DE CARRITO =====

  /**
   * Venta rápida (#9): vende algo no catalogado con nombre y precio
   * libres, sin crear el producto. No toca stock ni lotes (no hay
   * producto que descontar); el costo es opcional y manual (0 por
   * defecto). Sí entra al total y a la ganancia de la venta.
   */
  function agregarVentaRapida(nombre: string, precio: number | string, costo?: number | string) {
    const nombreLimpio = (nombre || '').trim();
    if (!nombreLimpio) throw new Error('Escribe el nombre de lo que vendes');
    if (nombreLimpio.length > 120) throw new Error('El nombre es demasiado largo (máx. 120 caracteres)');
    const pr = n(precio);
    if (!isFinite(pr) || pr <= 0) throw new Error('El precio debe ser mayor que 0');
    const co = costo === undefined || costo === '' ? 0 : n(costo);
    if (!isFinite(co) || co < 0) throw new Error('El costo debe ser mayor o igual que 0');
    carrito.value.push({
      productoId: PREFIJO_VENTA_RAPIDA + genId('r'),
      nombre: nombreLimpio,
      precio: String(m(pr)),
      cant: '1',
      ventaRapida: true,
      costo: String(m(co)),
    });
  }

  /**
   * Agrega un producto al carrito
   */
  function agregarCarrito(p: Producto) {
    const s = productosStore.stock(p.id);
    if (s <= 0) {
      throw new Error('Sin stock');
    }

    const ex = carrito.value.find((i) => i.productoId === p.id);
    if (ex) {
      if (n(ex.cant) < s) {
        ex.cant = String(n(ex.cant) + 1);
      } else {
        throw new Error('Stock máximo');
      }
    } else {
      // Precio único por producto (sin escalones por cantidad)
      carrito.value.push({
        productoId: p.id,
        nombre: p.nombre,
        precio: String(n(p.precio)),
        cant: '1',
      });
    }

    // Al añadir, el buscador se CIERRA y se limpia el texto (petición del
    // usuario 2026-12-01): antes se quedaba abierto (MEJORAS 2.1) para
    // vender varios productos seguidos, pero él quiere que al seleccionar
    // un producto la búsqueda desaparezca y la venta quede lista.
    // Para añadir otro producto, toca el buscador de nuevo.
    busqVenta.value = '';
    focusVenta.value = false;
  }

  /**
   * Cambia la cantidad de un item en el carrito.
   * Venta rápida: sin stock que respetar (no hay producto).
   */
  function cambiarCant(it: ItemCarrito, dir: number) {
    let val = n(it.cant) + dir;
    if (val < 1) val = 1;

    if (!it.ventaRapida) {
      const stock = productosStore.stock(it.productoId);
      if (val > stock) {
        val = stock;
      }
    }

    it.cant = String(val);
  }

  /**
   * Actualiza la cantidad desde input
   */
  function actualizarCantidadInput(it: ItemCarrito, value: string) {
    it.cant = value;
  }

  /**
   * Valida la cantidad de un item.
   * Venta rápida: sin stock que respetar (no hay producto).
   */
  function validarCant(it: ItemCarrito) {
    let val = n(it.cant);
    // "1e999" parsea a Infinity: no es NaN ni < 1 y colaba el check
    // (el clamp por stock lo detenía, pero mejor ser explícito)
    if (isNaN(val) || !isFinite(val) || val < 1) {
      it.cant = '1';
      val = 1;
    }

    if (it.ventaRapida) return;
    const stock = productosStore.stock(it.productoId);
    if (val > stock) {
      it.cant = String(stock);
    }
  }
  function validarPrecio(it: ItemCarrito) {
    const val = n(it.precio);
    // Infinity pasaba los dos checks (no es NaN, no es ≤ 0) y la venta se
    // guardaba con precio ∞ crudo + total $0 (m() satura a 0): mercancía
    // saliendo sin registrar el dinero
    if (isNaN(val) || !isFinite(val) || val <= 0) {
      // Venta rápida: no hay producto base al que volver; se deja en 0 y
      // el cobro lo rechaza con mensaje claro antes de procesar.
      if (it.ventaRapida) {
        it.precio = '0';
        return;
      }
      // Precio único por producto: vuelve al precio base del producto
      const prod = productosStore.productos.find((x) => x.id === it.productoId);
      it.precio = String(prod ? n(prod.precio) : 0);
    }
  }

  /**
   * Limpia el carrito
   */
  function limpiarCarrito() {
    carrito.value = [];
  }

  // ===== ACCIONES DE VENTAS =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).
  const cargaVentas = crearCargaPerezosa(cargarVentas);

  /**
   * Carga las ventas desde IndexedDB
   */
  async function cargarVentas() {
    try {
      ventas.value = await db.ventas.toArray();
      cargaVentas.marcarCargado();
    } catch (e) {
      console.error('Error cargando ventas:', e);
    }
  }

  /**
   * Anula una venta completa
   */
  async function anularVenta(id: string) {
    const v = ventas.value.find((x) => x.id === id);
    if (!v || v.anulada) return;
    // E3 (lote C2): una venta de un período cerrado no se puede anular:
    // el guard va ANTES del flag optimista para no dejar la UI marcada.
    assertFechaEnPeriodoActual(v.fecha, configStore.periodoInicio);

    // Guard anti doble-tap: se marca ANTES de la transacción para que una
    // segunda llamada (dedo rápido en Android lento, antes de que cargueVentas
    // refresque la UI) salga por el check de arriba. Si la transacción falla,
    // el catch recarga desde la BD y el flag optimista se revierte.
    v.anulada = true;

    try {
      await db.transaction('rw', db.ventas, db.lotes, db.fiados, db.cambios, async () => {
        // Lectura FRESCA de la BD: la venta pudo cambiar en otra pestaña
        // (ítem anulado, anulación total) y escribir el objeto obsoleto
        // pisaba esos cambios (last-writer-wins)
        const vDB = await db.ventas.get(id);
        if (!vDB || vDB.anulada) throw new Error('La venta ya está anulada');
        // E3 (lote C2): re-chequeo con el registro FRESCO — el período
        // pudo avanzar (otro cierre) entre el guard de arriba y la
        // transacción; el check reactivo no basta.
        assertFechaEnPeriodoActual(vDB.fecha, configStore.periodoInicio);
        // Venta fiada: su fiado muere con ella — si no, el cliente
        // seguiría debiendo una venta que ya no existe. Con abonos ya
        // cobrados (dinero en caja) no se puede anular: habría que
        // devolver el dinero primero, y eso no es una anulación.
        const fiado = await db.fiados.where('ventaId').equals(id).first();
        if (fiado) {
          if (n(fiado.abonado) > 0) {
            throw new Error('No se puede anular una venta fiada con abonos: ya se cobró parte');
          }
          await db.fiados.delete(fiado.id);
        }
        // Solo restauran los ítems ACTIVOS: los anulados por ítem ya tienen
        // su stock restituido en su momento — restaurarlos otra vez inflaba
        // el inventario en silencio (doble restauración)
        const usos = vDB.items.flatMap((it) => (it.anulado || !it.lotesUsados ? [] : it.lotesUsados));
        await P(db.ventas, { ...vDB, anulada: true, fechaAnulacion: new Date().toISOString() });
        await aplicarLotesEnBD(usos, -1);
      });

      await cargarVentas();
      await lotesStore.cargarLotes();
      // Si la venta era fiada sin abonos, su fiado se borró en la
      // transacción: dejar el store de fiados al día.
      await recargarStores('fiados').catch((e) => console.warn('recargar fiados', e));
      // El libro diario excluye ventas anuladas: regenerar solo sus asientos (P2-B, 4.4)
      programarRegeneracionAsientos(250, [{ tabla: 'ventas', id }]).catch((e) => console.warn('regenerar asientos', e));
    } catch (e) {
      // La transacción revirtió la BD, pero el flag optimista del guard
      // anti doble-tap quedó puesto: resincronizar desde la BD
      await Promise.allSettled([cargarVentas(), lotesStore.cargarLotes()]);
      console.error('Error anulando venta:', e);
      throw e;
    }
  }

  /**
   * Anula un producto individual en una venta
   */
  async function anularProductoEnVenta(ventaId: string, itemIndex: number) {
    const v = ventas.value.find((x) => x.id === ventaId);
    if (!v || v.anulada) return;
    const item = v.items[itemIndex];
    if (!item) return;
    // E3 (lote C2): ídem anularVenta — el guard va antes del flag optimista.
    assertFechaEnPeriodoActual(v.fecha, configStore.periodoInicio);
    // Guard anti doble-tap (ídem anularVenta): sin esto, dos toques seguidos
    // restaban cantidadVendida DOS veces → stock fantasma
    if (item.anulado) return;
    item.anulado = true;

    try {
      await db.transaction('rw', db.ventas, db.lotes, db.fiados, db.cambios, async () => {
        // Lectura FRESCA: el objeto reactivo pudo quedar obsoleto (otra
        // pestaña anuló el ítem o la venta completa) y escribirlo tal cual
        // reviviría ítems ya anulados → stock restaurado dos veces
        const vDB = await db.ventas.get(ventaId);
        if (!vDB || vDB.anulada) throw new Error('La venta está anulada');
        // E3 (lote C2): ídem anularVenta, con el registro fresco.
        assertFechaEnPeriodoActual(vDB.fecha, configStore.periodoInicio);
        const itemDB = vDB.items[itemIndex];
        if (!itemDB) throw new Error('El ítem ya no existe en la venta');
        if (itemDB.anulado) throw new Error('El ítem ya está anulado');

        const itemsActualizados = vDB.items.map((it, idx) => (idx === itemIndex ? { ...it, anulado: true } : it));

        const nuevoTotal = itemsActualizados.reduce((s, it) => s + (it.anulado ? 0 : n(it.precio) * n(it.cantidad)), 0);
        const nuevaGanancia = itemsActualizados.reduce((s, it) => s + (it.anulado ? 0 : n(it.ganancia)), 0);

        await P(db.ventas, {
          ...vDB,
          items: itemsActualizados,
          total: m(nuevoTotal),
          ganancia: m(nuevaGanancia),
        });

        // Venta fiada: el fiado debe seguir al total nuevo — si no, el
        // cliente debería más de lo que la venta ya vale. Con abonos que
        // superan el total nuevo no se puede anular el ítem: habría que
        // devolver dinero, y eso no es una anulación.
        const fiado = await db.fiados.where('ventaId').equals(ventaId).first();
        if (fiado) {
          if (n(fiado.abonado) > m(nuevoTotal) + 0.01) {
            throw new Error('No se puede anular el producto: lo abonado supera el total que quedaría');
          }
          // P8 (lote C2b): si el saldo llega a 0 el fiado queda PAGADO —
          // antes seguía 'pendiente' y aparecía en "por cobrar" con saldo
          // 0. Misma regla de saldado que registrarAbono (resto ≤ 0,01
          // se salda: evita saldos fantasma de $0,001 por redondeo).
          const resto = m(nuevoTotal - n(fiado.abonado));
          const saldado = resto <= 0.01;
          await db.fiados.put({
            ...fiado,
            total: m(nuevoTotal),
            abonado: saldado ? m(nuevoTotal) : m(n(fiado.abonado)),
            saldoPendiente: saldado ? 0 : resto,
            estado: saldado ? 'pagado' : 'pendiente',
            actualizadoEn: Date.now(),
          });
        }

        if (itemDB.lotesUsados) {
          await aplicarLotesEnBD(itemDB.lotesUsados, -1);
        }
      });

      await cargarVentas();
      await lotesStore.cargarLotes();
      await recargarStores('fiados').catch((e) => console.warn('recargar fiados', e));
      // La anulación parcial cambia totales y COGS: regenerar solo sus asientos (P2-B, 4.4)
      programarRegeneracionAsientos(250, [{ tabla: 'ventas', id: ventaId }]).catch((e) =>
        console.warn('regenerar asientos', e)
      );
    } catch (e) {
      // Ídem anularVenta: resync si la transacción revirtió
      await Promise.allSettled([cargarVentas(), lotesStore.cargarLotes()]);
      console.error('Error anulando producto:', e);
      throw e;
    }
  }

  /**
   * Toggle para expandir/colapsar una venta
   */
  function toggleExpandirVenta(id: string) {
    ventaExpandida.value = ventaExpandida.value === id ? null : id;
  }

  /**
   * Actualiza la búsqueda de productos para venta
   */
  function setBusqVenta(termino: string) {
    busqVenta.value = termino;
  }

  // ===== EXPORTS =====
  return {
    ventas,
    carrito,
    busqVenta,
    focusVenta,
    ventaExpandida,
    listaVenta,
    ventasFiltradas,
    totalCarrito,
    gananciaCarrito,
    gananciaItem,
    subTotalItem,
    ventasPeriodo,
    ventasPeriodoLista,
    ventasTotal,
    ventasEfectivoTotal,
    gananciaBrutaPeriodo,
    agregarCarrito,
    agregarVentaRapida,
    cambiarCant,
    actualizarCantidadInput,
    validarCant,
    validarPrecio,
    limpiarCarrito,
    cargarVentas,
    cargado: cargaVentas.cargado,
    asegurarVentas: cargaVentas.asegurar,
    anularVenta,
    anularProductoEnVenta,
    toggleExpandirVenta,
    setBusqVenta,
  };
});

export default useVentasStore;
