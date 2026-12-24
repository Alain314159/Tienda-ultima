/**
 * Composable de cuadre por período: estado del formulario de
 * fechas y generación del cuadre (ventas/compras/stock por producto
 * y lote). Sin exportación PDF (decisión por delegación, 2026-12-22;
 * el CSV de productos se queda en Inventario).
 */
import { ref, reactive, computed } from 'vue';
import { n, m, q, EPSILON_STOCK } from '../utils/numero';
import {
  hoyLocal,
  diaLocal,
  fechaLocal,
  crearEnPeriodo,
  fechaLocalHaceDias,
  inicioMesActual,
  inicioAnioActual,
  mesAnteriorRango,
  ahoraISO,
} from '../utils/fecha';
import type { Cierre, ResultadoCuadre, SubfilaCuadre, Turno } from '../types';
import { esVentaRapidaId, itemsVenta, diferenciaCobroDeVenta, devolucionesVenta, sumaDevoluciones } from '../types';
import { useConfigStore } from '../stores/useConfigStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useComprasStore } from '../stores/useComprasStore';
import { useAjustesStore } from '../stores/useAjustesStore';
import { useGastosStore } from '../stores/useGastosStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useCierresStore } from '../stores/useCierresStore';
import { sumaAporteAjustes } from '../services/aporteAjustes';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { esVentaTardiaSinContar } from '../services/conflictos';

export function useCuadre() {
  const configStore = useConfigStore();
  const ventasStore = useVentasStore();
  const comprasStore = useComprasStore();
  const ajustesStore = useAjustesStore();
  const gastosStore = useGastosStore();
  const lotesStore = useLotesStore();
  const productosStore = useProductosStore();
  const cajaStore = useCajaStore();
  const cierresStore = useCierresStore();

  const rep = reactive<{
    fechaInicio: string;
    fechaFin: string;
    isoInicio: string | null;
    isoFin: string | null;
    resultado: ResultadoCuadre | null;
    periodoActivo: string | null;
  }>({
    // hoyLocal(): toISOString() da la fecha UTC ("mañana" por la noche en Cuba)
    fechaInicio: hoyLocal(),
    fechaFin: hoyLocal(),
    isoInicio: null,
    isoFin: null,
    resultado: null,
    periodoActivo: null,
  });
  const cuadreExpandido = ref<Record<string, boolean>>({});

  // ===== SELECTORE DE PERIODO =====
  // Las fechas de los selectores se calculan con los helpers de
  // utils/fecha (calendario local, P2-B 4.2): sin `new Date()` crudos
  // en cada selector. Solo fecha: el parse local de generarReporte hace
  // el resto (día completo).
  function setSemana() {
    rep.fechaInicio = fechaLocalHaceDias(7);
    rep.fechaFin = hoyLocal();
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = 'semana';
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  function setMesAnterior() {
    const rango = mesAnteriorRango();
    rep.fechaInicio = rango.inicio;
    rep.fechaFin = rango.fin;
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = 'mes-ant';
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  function setAnio() {
    rep.fechaInicio = inicioAnioActual();
    rep.fechaFin = hoyLocal();
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = 'anio';
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  function setHoy() {
    rep.fechaInicio = rep.fechaFin = hoyLocal();
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = 'hoy';
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  function setPeriodoCierre(c: Cierre) {
    // Los ISO se preservan tal cual (son instantes exactos); fechaLocal
    // los muestra en calendario local. Sin `new Date()` crudos (P2-B, 4.2).
    const iniIso = c.periodoInicio || c.fechaCierre || '';
    const finIso = c.periodoFin || c.fechaCierre || '';
    rep.fechaInicio = fechaLocal(iniIso);
    rep.fechaFin = fechaLocal(finIso);
    rep.isoInicio = iniIso;
    rep.isoFin = finIso;
    rep.periodoActivo = c.id;
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  /**
   * Pone el cuadre en el rango de un turno (apertura → cierre; si el turno
   * sigue abierto, hasta ahora). Es la integración del cuadre por turno con
   * el cuadre por período: desde el historial de turnos, "Ver cuadre"
   * genera el reporte de ese turno con las mismas reglas (ventas no
   * anuladas, COGS FIFO, gastos y mermas del rango).
   */
  function setPeriodoTurno(t: Turno) {
    const iniIso = t.fechaApertura;
    const finIso = t.fechaCierre || ahoraISO();
    rep.fechaInicio = fechaLocal(iniIso);
    rep.fechaFin = fechaLocal(finIso);
    rep.isoInicio = iniIso;
    rep.isoFin = finIso;
    rep.periodoActivo = 'turno-' + t.id;
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  function setMesActual() {
    rep.fechaInicio = inicioMesActual();
    rep.fechaFin = hoyLocal();
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = 'mes';
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  function setPeriodoActual() {
    // Momento EXACTO del período (contrato del ciclo 9); el display en fecha
    // local del mismo momento (split('T') daría la fecha UTC)
    const iniIso = configStore.cfg.periodoInicio;
    rep.fechaInicio = fechaLocal(iniIso);
    rep.fechaFin = hoyLocal();
    rep.isoInicio = iniIso;
    rep.isoFin = ahoraISO();
    rep.periodoActivo = 'actual';
    // P1-C: cambiar de período regenera el cuadre (antes había que
    // pulsar «Actualizar cuadre» a mano). generarReporte() es local y
    // barato; sin botón manual (R8 revisión final: el cuadre se regenera solo).
    generarReporte();
  }

  /**
   * Límites del rango elegido (instantes exactos): los selectores de
   * período y los inputs de fecha comparten este parseo con
   * generarReporte() (días locales; los ISO de período actual/cierre
   * son momentos exactos). null si faltan fechas.
   */
  function limitesRango(): { i: Date; f: Date } | null {
    if (!rep.fechaInicio || !rep.fechaFin) return null;
    const i = rep.isoInicio ? new Date(rep.isoInicio) : diaLocal(rep.fechaInicio);
    const f = rep.isoFin ? new Date(rep.isoFin) : diaLocal(rep.fechaFin, true);
    return { i, f };
  }

  /**
   * Ventas no anuladas dentro del rango elegido (HITO 2, Resúmenes):
   * el desglose «Por ventas» de costo y ganancia. Mismo rango que
   * generarReporte(), así ambas vistas del mismo período coinciden.
   */
  const ventasEnRango = computed(() => {
    const lim = limitesRango();
    if (!lim || lim.i > lim.f) return [];
    const enRango = crearEnPeriodo(lim.i, lim.f);
    // Lote A8: en el período actual, las ventas tardías también cuentan
    // (ver generarReporte); en otros rangos solo lo que cae dentro.
    const esActual = rep.periodoActivo === 'actual';
    const iniPeriodo = configStore.cfg.periodoInicio;
    return ventasStore.ventas.filter(
      (v) => !v.anulada && (enRango(v.fecha) || (esActual && esVentaTardiaSinContar(v, iniPeriodo)))
    );
  });
  /**
   * P1-C: regenera el cuadre si ya hay uno en pantalla (lo usan los
   * inputs de fecha de ResumenesView al confirmarse el cambio). Sin
   * cuadre previo no hace nada: el usuario genera el primero con el
   * botón «Actualizar cuadre».
   */
  function regenerarCuadre() {
    if (rep.resultado) generarReporte();
  }

  function toggleCuadreProducto(id: string) {
    cuadreExpandido.value[id] = !cuadreExpandido.value[id];
  }

  /**
   * Cabecera del cuadre para un rango (ingresos, costo, ganancia,
   * gastos, mermas): LA MISMA fórmula que usa generarReporte, para
   * que la comparación de dos períodos (oleada 2) no tenga una
   * segunda definición de ganancia que se desincronice.
   * `esActual` solo vale para el período actual del cuadre (ventas
   * tardías); los rangos de la comparación van por fecha, sin eso.
   */
  function cabeceraEnRango(i: Date, f: Date, esActual = false) {
    const enRango = crearEnPeriodo(i, f);

    // Lote A8: en el período ACTUAL, las ventas tardías (llegaron cuando
    // su período ya estaba cerrado) cuentan aquí: su dinero aún no se
    // contó en ningún período. En cualquier otro rango (hoy, mes, cierre
    // viejo, turno) solo cuenta lo que cae dentro del rango.
    const iniPeriodo = configStore.cfg.periodoInicio;
    const vp = ventasStore.ventas.filter(
      (v) => !v.anulada && (enRango(v.fecha) || (esActual && esVentaTardiaSinContar(v, iniPeriodo)))
    );
    // Las compras anuladas revierten su lote: no deben contar como compras del período
    const cp = comprasStore.compras.filter((c) => !c.anulada && enRango(c.fecha));
    const gp = ajustesStore.ajustes.filter((a) => a.cantidad < 0 && enRango(a.fecha));

    const gastosTotal = m(gastosStore.gastos.filter((g) => enRango(g.fecha)).reduce((s, g) => s + n(g.monto), 0));

    // Devoluciones: el ingreso neto resta lo devuelto EN EL RANGO
    // (fecha de la corrección) y el COGS es el original de las ventas
    // del rango (ítems que quedan + costo devuelto) menos el costo
    // devuelto en el rango. Misma regla que la foto del cierre.
    const devRango = sumaDevoluciones(ventasStore.ventas, enRango);
    const ing = m(vp.reduce((s, v) => s + n(v.total), 0) - devRango.total);
    const cogs = m(
      vp.reduce(
        (s, v) =>
          s +
          itemsVenta(v).reduce((ss, it) => ss + (it.anulado ? 0 : n(it.costo)), 0) +
          devolucionesVenta(v).reduce((ss, d) => ss + n(d.costoDevuelto), 0),
        0
      ) - devRango.costo
    );
    const bruta = m(ing - cogs);
    const mermas = m(gp.reduce((s, a) => s + n(a.costoPerdida), 0));
    // La neta es LA MISMA fórmula que gananciaNetaPeriodo
    // (useCierresStore): bruta − mermas − gastos + ajustes de arqueo −
    // diferencias de cobro. Los sobrantes de inventario se valoran
    // igual que en el cierre (lote origen 'aj-<idAjuste>') pero solo
    // como dato informativo: desde el frente 44 no suman ganancia
    // hasta venderse, así que un rango de un cierre anterior a ese
    // cambio da una neta menor que la ganancia fijada en ese cierre
    // (la diferencia es justo la fila de sobrantes que se muestra).
    // El arqueo es el movCaja 'Ajuste por arqueo' del rango (ingreso
    // +, egreso −). La diferencia de cobro (falta confirmada) resta
    // igual que en la neta del período y en la foto del cierre: es
    // dinero vendido que no entró.
    const totSobrantes = m(
      ajustesStore.ajustes
        .filter((a) => n(a.cantidad) > 0 && enRango(a.fecha))
        .reduce((s, a) => {
          const lote = lotesStore.lotes.find((l) => l.compraId === 'aj-' + a.id);
          return s + (lote ? n(lote.cantidadInicial) * n(lote.costo) : 0);
        }, 0)
    );
    const totAjustesArqueo = m(
      cajaStore.movCaja
        .filter((x) => enRango(x.fecha) && (x.concepto || '').startsWith('Ajuste por arqueo'))
        .reduce((s, x) => s + (x.tipo === 'ingreso' ? n(x.monto) : -n(x.monto)), 0)
    );
    const totDiferenciasCobro = m(
      vp.reduce((s, v) => s + diferenciaCobroDeVenta(v), 0) - devRango.diferenciaExtinguida
    );
    const aporteAjustes = sumaAporteAjustes(ajustesStore.ajustes, lotesStore.lotes, enRango);
    const neta = m(bruta + aporteAjustes - gastosTotal + totAjustesArqueo - totDiferenciasCobro);

    return {
      vp,
      cp,
      gp,
      ing,
      cogs,
      bruta,
      mermas,
      gastosTotal,
      totSobrantes,
      totAjustesArqueo,
      totDiferenciasCobro,
      neta,
    };
  }

  /**
   * Totales de un rango de días locales (YYYY-MM-DD) para comparar
   * dos períodos lado a lado. null si faltan fechas o inicio > fin.
   */
  function totalesRango(fechaInicio: string, fechaFin: string) {
    if (!fechaInicio || !fechaFin) return null;
    const i = diaLocal(fechaInicio);
    const f = diaLocal(fechaFin, true);
    if (i > f) return null;
    const c = cabeceraEnRango(i, f);
    return {
      ventas: c.ing,
      numVentas: c.vp.length,
      costo: c.cogs,
      bruta: c.bruta,
      gastos: c.gastosTotal,
      mermas: c.mermas,
      sobrantes: c.totSobrantes,
      ajustesArqueo: c.totAjustesArqueo,
      diferenciasCobro: c.totDiferenciasCobro,
      ganancia: c.neta,
    };
  }

  // ===== GENERACIÓN DEL CUADRE =====
  function generarReporte() {
    if (!rep.fechaInicio || !rep.fechaFin) return toastMsg('Selecciona fechas', TOAST.BAD);
    // isoInicio/isoFin (período actual, períodos de cierre) son momentos EXACTOS
    // (contrato del ciclo 9). Las fechas del input se parsean como días LOCALES:
    // new Date('YYYY-MM-DD') es medianoche UTC y en Cuba desplazaba el rango
    // 4-5 horas (el último día quedaba entero fuera del cuadre).
    const i = rep.isoInicio ? new Date(rep.isoInicio) : diaLocal(rep.fechaInicio);
    const f = rep.isoFin ? new Date(rep.isoFin) : diaLocal(rep.fechaFin, true);
    if (i > f) return toastMsg('Fecha inicio > fin', TOAST.BAD);

    // Límites pre-parseados una sola vez: antes cada filtro parseaba la
    // fecha de cada registro (2 veces por filtro) y el inicio/fin por
    // registro. El rango es arbitrario (no el período actual), así que no
    // puede reutilizar los totales de período de los stores.
    const { vp, cp, ing, cogs, bruta, mermas, gastosTotal, totSobrantes, totAjustesArqueo, totDiferenciasCobro, neta } =
      cabeceraEnRango(i, f, rep.periodoActivo === 'actual');

    // Agrupar ventas por (producto, costo, precio)
    const ventasPorClave: Record<
      string,
      {
        productoId: string;
        costo: number;
        precio: number;
        cantVend: number;
        ingresos: number;
        costoTotal: number;
        sinDesglose: boolean;
      }
    > = {};
    vp.forEach((v) => {
      itemsVenta(v).forEach((it) => {
        if (it.anulado) return; // ítem anulado: ni cantidad ni ingreso ni costo
        const usos = it.lotesUsados || [];
        // Comparar con m() en ambos lados: la suma de cantidades FIFO
        // acumula polvo flotante (0.1 + 0.2) y un !== crudo marcaría
        // "sin desglose" ventas con el desglose correcto.
        const sumaUsos = m(usos.reduce((s, u) => s + n(u.cantidad), 0));
        if (usos.length === 0 || sumaUsos !== m(n(it.cantidad))) {
          // E5 (lote C2): el ítem no trae lotesUsados (venta vieja, o
          // ítem sin FIFO) o sus cantidades no suman it.cantidad: antes
          // la venta DESAPARECÍA de las filas por producto (pero seguía
          // en la cabecera del P&G). Se usa el ítem mismo — it.costo es
          // el costo TOTAL de la línea e it.precio el unitario — y la
          // subfila queda marcada "sin desglose FIFO".
          const costoUnit = n(it.cantidad) > 0 ? m(n(it.costo) / n(it.cantidad)) : 0;
          // La clave distingue la fuente (E5): un ítem sin desglose y uno
          // con FIFO del mismo (costo, precio) son DOS subfilas — si se
          // fusionaran, la marca "sin desglose" mentiría sobre la parte FIFO.
          const key = it.productoId + '|' + costoUnit + '|' + n(it.precio) + '|sin';
          if (!ventasPorClave[key])
            ventasPorClave[key] = {
              productoId: it.productoId,
              costo: costoUnit,
              precio: n(it.precio),
              cantVend: 0,
              ingresos: 0,
              costoTotal: 0,
              sinDesglose: true,
            };
          ventasPorClave[key].cantVend += n(it.cantidad);
          ventasPorClave[key].ingresos += n(it.precio) * n(it.cantidad);
          ventasPorClave[key].costoTotal += n(it.costo);
          return;
        }
        // Aquí usos.length > 0 (el guard de arriba devolvió si estaba
        // vacío): usar la copia local, que TypeScript sí estrecha.
        usos.forEach((u) => {
          const costo = n(u.costo);
          const precio = n(it.precio);
          const key = it.productoId + '|' + costo + '|' + precio + '|fifo';
          if (!ventasPorClave[key])
            ventasPorClave[key] = {
              productoId: it.productoId,
              costo,
              precio,
              cantVend: 0,
              ingresos: 0,
              costoTotal: 0,
              sinDesglose: false,
            };
          ventasPorClave[key].cantVend += n(u.cantidad);
          ventasPorClave[key].ingresos += n(it.precio) * n(u.cantidad);
          ventasPorClave[key].costoTotal += n(u.costo) * n(u.cantidad);
        });
      });
    });

    // Compras por (producto, costo)
    const comprasPorProdCosto: Record<string, { cant: number; total: number }> = {};
    cp.forEach((c) => {
      const key = c.productoId + '|' + n(c.costo);
      if (!comprasPorProdCosto[key]) comprasPorProdCosto[key] = { cant: 0, total: 0 };
      comprasPorProdCosto[key].cant += n(c.cantidad);
      comprasPorProdCosto[key].total += n(c.total);
    });

    // Stock actual por (producto, costo)
    const stockPorProdCosto: Record<string, number> = {};
    lotesStore.lotes.forEach((l) => {
      const key = l.productoId + '|' + n(l.costo);
      const disp = n(l.cantidadInicial) - n(l.cantidadVendida);
      if (!stockPorProdCosto[key]) stockPorProdCosto[key] = 0;
      stockPorProdCosto[key] += disp;
    });

    // REN-P4: las claves se indexan por productoId UNA sola vez antes del
    // `.map()` de productos. Antes cada producto re-barría TODAS las claves
    // de ventas/stock/compras con Object.keys + split (O(P·K) con parseo
    // de strings en cada cambio de período): ahora cada mapa se recorre
    // una vez y el ensamblaje por producto solo toca sus propias claves.
    // La clave de ventas es la misma cadena de antes
    // ('costo|precio|sin|fifo'); la de stock, el (costo, stock) del lote.
    const clavesVentasPorProd = new Map<string, string[]>();
    for (const k of Object.keys(ventasPorClave)) {
      const v = ventasPorClave[k];
      const ck = v.costo + '|' + v.precio + '|' + (v.sinDesglose ? 'sin' : 'fifo');
      const arr = clavesVentasPorProd.get(v.productoId);
      if (arr) arr.push(ck);
      else clavesVentasPorProd.set(v.productoId, [ck]);
    }
    const stockPorProd = new Map<string, Array<{ costo: number; stock: number }>>();
    for (const k of Object.keys(stockPorProdCosto)) {
      const sep = k.indexOf('|');
      const prodId = k.slice(0, sep);
      const entrada = { costo: n(k.slice(sep + 1)), stock: stockPorProdCosto[k] };
      const arr = stockPorProd.get(prodId);
      if (arr) arr.push(entrada);
      else stockPorProd.set(prodId, [entrada]);
    }
    const comprasTotalesPorProd = new Map<string, { cant: number; total: number }>();
    for (const k of Object.keys(comprasPorProdCosto)) {
      const sep = k.indexOf('|');
      const prodId = k.slice(0, sep);
      const acc = comprasTotalesPorProd.get(prodId) ?? { cant: 0, total: 0 };
      acc.cant += comprasPorProdCosto[k].cant;
      acc.total += comprasPorProdCosto[k].total;
      comprasTotalesPorProd.set(prodId, acc);
    }

    const cuadre = productosStore.productos
      // REN-P3: `stockMap[p.id]` en vez de `stock(p.id)`: el filtro corría
      // por producto y `stock()` escanea todos los lotes. El épsilon es la
      // regla única de «casi cero» (M3): polvo ≤ 0,001 no es existencia.
      // Frente 22 (139): el archivado vendido en el rango no desaparece
      // del desglose (la cabecera sí lo cuenta): entra si tuvo venta o
      // compra en el rango, marcado «(archivado)». Sin movimiento, fuera.
      .filter(
        (p) =>
          !p.archivado ||
          (lotesStore.stockMap[p.id] ?? 0) > EPSILON_STOCK ||
          clavesVentasPorProd.has(p.id) ||
          comprasTotalesPorProd.has(p.id)
      )
      .map((p) => {
        const prodId = p.id;
        const claves = new Set<string>(clavesVentasPorProd.get(prodId) ?? []);
        for (const { costo, stock } of stockPorProd.get(prodId) ?? []) {
          let tieneFila = false;
          claves.forEach((ck) => {
            if (n(ck.split('|')[0]) === costo) tieneFila = true;
          });
          if (!tieneFila && stock > 0) claves.add(costo + '|stock');
        }

        const subfilas: SubfilaCuadre[] = [];
        claves.forEach((ck) => {
          const partes = ck.split('|');
          const costo = n(partes[0]);
          const esStock = partes[1] === 'stock';
          const precio = esStock ? null : n(partes[1]);
          const sinDesglose = !esStock && partes[2] === 'sin';
          const v = esStock
            ? { cantVend: 0, ingresos: 0, costoTotal: 0, sinDesglose: false }
            : ventasPorClave[prodId + '|' + costo + '|' + precio + '|' + (sinDesglose ? 'sin' : 'fifo')] || {
                cantVend: 0,
                ingresos: 0,
                costoTotal: 0,
                sinDesglose: false,
              };
          const c = comprasPorProdCosto[prodId + '|' + costo] || { cant: 0, total: 0 };
          const stock = stockPorProdCosto[prodId + '|' + costo] || 0;
          subfilas.push({
            costo,
            precio,
            comprasCant: m(c.cant),
            cantVend: m(v.cantVend),
            ingresos: m(v.ingresos),
            costoVend: m(v.costoTotal),
            ganancia: m(v.ingresos - v.costoTotal),
            stockActual: q(stock),
            valorActual: m(stock * costo),
            sinDesglose: v.sinDesglose,
          });
        });
        subfilas.sort((a, b) => {
          if (a.costo !== b.costo) return a.costo - b.costo;
          if (a.precio === null && b.precio !== null) return 1;
          if (a.precio !== null && b.precio === null) return -1;
          if ((a.precio || 0) !== (b.precio || 0)) return (a.precio || 0) - (b.precio || 0);
          // Mismo (costo, precio): la subfila con desglose FIFO primero.
          return (a.sinDesglose ? 1 : 0) - (b.sinDesglose ? 1 : 0);
        });
        // El stock pertenece al (producto, costo), no a cada subfila: un
        // mismo costo vendido a dos precios —o con y sin desglose FIFO
        // (E5)— generaba dos subfilas con el mismo stock y el total del
        // producto lo contaba dos veces. Solo la primera subfila de cada
        // costo lleva el stock; las demás, 0.
        {
          const visto = new Set<number>();
          subfilas.forEach((sf) => {
            if (visto.has(sf.costo)) {
              sf.stockActual = 0;
              sf.valorActual = 0;
            } else {
              visto.add(sf.costo);
            }
          });
        }

        // REN-P4: totales de compras del producto, del índice (ver arriba).
        const comprasProd = comprasTotalesPorProd.get(prodId) ?? { cant: 0, total: 0 };
        const comprasProdCant = m(comprasProd.cant);
        const comprasProdTotal = m(comprasProd.total);
        const ventasProdCant = m(subfilas.reduce((s, x) => s + x.cantVend, 0));
        const ingresosProd = m(subfilas.reduce((s, x) => s + x.ingresos, 0));
        const costoProdVend = m(subfilas.reduce((s, x) => s + x.costoVend, 0));
        const stockProd = q(subfilas.reduce((s, x) => s + x.stockActual, 0));
        const valorProd = m(subfilas.reduce((s, x) => s + x.valorActual, 0));

        return {
          id: p.id,
          nombre: p.nombre,
          archivado: !!p.archivado,
          compras: comprasProdCant,
          costoCompra: comprasProdCant > 0 ? m(comprasProdTotal / comprasProdCant) : 0,
          ventas: ventasProdCant,
          precioVenta: ventasProdCant > 0 ? m(ingresosProd / ventasProdCant) : 0,
          ingresos: ingresosProd,
          costo: costoProdVend,
          ganancia: m(ingresosProd - costoProdVend),
          stockFinal: stockProd,
          valorInv: valorProd,
          subfilas,
        };
      });

    // Venta rápida (#9): las líneas sin producto no pertenecen a ninguna
    // fila de producto, pero la cabecera (ingresos/bruta) sí las cuenta:
    // sin esta fila los totales por producto quedarían por debajo de la
    // cabecera. Se agrupan en una fila «Venta rápida» (sin compras ni
    // stock: no hay producto que comprar ni descontar).
    {
      const clavesRapidas = Object.keys(ventasPorClave).filter((k) => esVentaRapidaId(ventasPorClave[k].productoId));
      if (clavesRapidas.length > 0) {
        const grupos = new Map<
          string,
          {
            costo: number;
            precio: number;
            cantVend: number;
            ingresos: number;
            costoTotal: number;
            sinDesglose: boolean;
          }
        >();
        for (const k of clavesRapidas) {
          const v = ventasPorClave[k];
          const gk = v.costo + '|' + v.precio + '|' + (v.sinDesglose ? 'sin' : 'fifo');
          const g = grupos.get(gk) || {
            costo: v.costo,
            precio: v.precio,
            cantVend: 0,
            ingresos: 0,
            costoTotal: 0,
            sinDesglose: v.sinDesglose,
          };
          g.cantVend += v.cantVend;
          g.ingresos += v.ingresos;
          g.costoTotal += v.costoTotal;
          grupos.set(gk, g);
        }
        const subfilas: SubfilaCuadre[] = [...grupos.values()].map((g) => ({
          costo: g.costo,
          precio: g.precio,
          comprasCant: 0,
          cantVend: m(g.cantVend),
          ingresos: m(g.ingresos),
          costoVend: m(g.costoTotal),
          ganancia: m(g.ingresos - g.costoTotal),
          stockActual: 0,
          valorActual: 0,
          sinDesglose: g.sinDesglose,
        }));
        const ingresosRapida = m(subfilas.reduce((s, x) => s + x.ingresos, 0));
        const costoRapida = m(subfilas.reduce((s, x) => s + x.costoVend, 0));
        const cantRapida = m(subfilas.reduce((s, x) => s + x.cantVend, 0));
        cuadre.push({
          id: 'venta-rapida',
          nombre: 'Venta rápida (sin catalogar)',
          archivado: false,
          compras: 0,
          costoCompra: 0,
          ventas: cantRapida,
          precioVenta: cantRapida > 0 ? m(ingresosRapida / cantRapida) : 0,
          ingresos: ingresosRapida,
          costo: costoRapida,
          ganancia: m(ingresosRapida - costoRapida),
          stockFinal: 0,
          valorInv: 0,
          subfilas,
        });
      }
    }

    const totales = cuadre.reduce(
      (acc, r) => {
        acc.compras += r.compras;
        acc.ventas += r.ventas;
        acc.ingresos += r.ingresos;
        acc.costo += r.costo;
        acc.ganancia += r.ganancia;
        acc.stockFinal += r.stockFinal;
        acc.valorInv += r.valorInv;
        return acc;
      },
      { compras: 0, ventas: 0, ingresos: 0, costo: 0, ganancia: 0, stockFinal: 0, valorInv: 0 }
    );
    Object.keys(totales).forEach((k) => {
      const key = k as keyof typeof totales;
      totales[key] = m(totales[key]);
    });

    // E6 (lote C2): el stock por producto es el ACTUAL (se calcula de los
    // lotes de hoy), no el del período. En un cuadre histórico (el rango
    // ya terminó) ese stock no pertenece al período: se excluye de los
    // totales. Si el rango es un período cerrado, el cierre guardó su
    // valorInventario y ese es el que vale (los inputs manuales ponen
    // periodoActivo a null, así que un rango editado a mano no hereda el
    // valor de ningún cierre).
    // FIX-A (R1 E6 residual): un período cerrado HOY no terminaba antes
    // de hoy (fechaFin == hoyLocal) y no se marcaba histórico: el stock
    // actual —que ya cambió tras el cierre— se colaba en sus totales.
    // Histórico es «el rango ya terminó O es un período cerrado».
    const cierre = rep.periodoActivo ? cierresStore.cierres.find((c) => c.id === rep.periodoActivo) : undefined;
    const esHistorico = rep.fechaFin < hoyLocal() || cierre !== undefined;
    const valorInventarioCierre = cierre?.valorInventario ?? null;
    if (esHistorico) {
      totales.stockFinal = 0;
      totales.valorInv = valorInventarioCierre != null ? m(valorInventarioCierre) : 0;
    }

    rep.resultado = {
      ingresos: ing,
      cogs,
      bruta,
      mermas,
      gastos: gastosTotal,
      sobrantes: totSobrantes,
      ajustesArqueo: totAjustesArqueo,
      diferenciasCobro: totDiferenciasCobro,
      neta,
      numVentas: vp.length,
      margenB: ing > 0 ? ((bruta / ing) * 100).toFixed(2) : '0.00',
      margenN: ing > 0 ? ((neta / ing) * 100).toFixed(2) : '0.00',
      cuadre,
      totales,
      esHistorico,
      valorInventarioCierre,
      _fechaI: rep.fechaInicio,
      _fechaF: rep.fechaFin,
    };
  }

  return {
    rep,
    cuadreExpandido,
    ventasEnRango,
    setSemana,
    setMesAnterior,
    setAnio,
    setHoy,
    setPeriodoCierre,
    setPeriodoTurno,
    setMesActual,
    setPeriodoActual,
    toggleCuadreProducto,
    generarReporte,
    regenerarCuadre,
    totalesRango,
  };
}
