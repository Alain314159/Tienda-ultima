/**
 * Historial único de CajaView: movimientos del dueño y gastos en una
 * sola línea cronológica buscable.
 *
 * ADR-0016 (sin socios, 2026-12-22): la superficie muestra UN solo
 * concepto, «movimiento del dueño». Por dentro las filas viejas siguen
 * en sus tablas (socios, capital, retiros, distribuciones) y aquí se
 * leen TODAS, con el mismo monto y el mismo signo que antes: ningún
 * movimiento viejo desaparece ni cambia el total del historial. El
 * nombre guardado en una fila vieja se conserva en el detalle (es el
 * registro histórico, no un selector ni un bloque de socios).
 */
import { ref, computed } from 'vue';
import { n } from '../../utils/numero';
import { fmt, fmtFH } from '../../utils/formato';
import { ordenarPorFecha } from '../../utils/fecha';
import { useCapitalStore } from '../../stores/useCapitalStore';
import { useSociosStore } from '../../stores/useSociosStore';
import { useGastosStore } from '../../stores/useGastosStore';
import { useHistorial } from '../../composables/useHistorial';
import { useConfigStore } from '../../stores/useConfigStore';
import { fechaEnPeriodoCerrado } from '../../utils/periodo';

export function useHistorialCaja() {
  const capitalStore = useCapitalStore();
  const sociosStore = useSociosStore();
  const gastosStore = useGastosStore();
  const configStore = useConfigStore();

  // ===== HISTORIAL ÚNICO (HITO 3, P17/P18/E12) =====
  type TipoHistorial = 'Movimiento del dueño' | 'Gasto';
  interface ItemHistorial {
    id: string;
    tipo: TipoHistorial;
    fecha: string;
    titulo: string;
    detalle: string;
    monto: number;
    signo: '+' | '-';
    gastoId?: string;
    /** Gasto del período abierto: se puede corregir / «No era gasto». */
    gastoCorregible?: boolean;
    refId: string;
  }

  const busqHistorial = ref('');
  const filtroTipo = ref('Todos');

  const historialUnico = computed<ItemHistorial[]>(() => {
    const items: ItemHistorial[] = [];
    for (const s of sociosStore.socios) {
      items.push({
        id: 'socio-' + s.id,
        tipo: 'Movimiento del dueño',
        fecha: s.fecha || '',
        titulo: 'Metió dinero',
        detalle: (s.nombre ? s.nombre + ' · ' : '') + 'dinero inicial',
        monto: n(s.aporte),
        signo: '+',
        refId: s.id,
      });
    }
    for (const x of capitalStore.capital) {
      const socio = x.socioId ? sociosStore.socios.find((s) => s.id === x.socioId) : undefined;
      items.push({
        id: 'aporte-' + x.id,
        tipo: 'Movimiento del dueño',
        fecha: x.fecha,
        titulo: 'Metió dinero',
        detalle: x.nota || (socio ? socio.nombre : 'Dinero metido en la tienda'),
        monto: n(x.monto),
        signo: '+',
        refId: x.id,
      });
    }
    for (const r of capitalStore.retiros) {
      items.push({
        id: 'retiro-' + r.id,
        tipo: 'Movimiento del dueño',
        fecha: r.fecha,
        titulo: 'Sacó dinero',
        detalle: r.concepto || '',
        monto: n(r.monto),
        // E12: sacar dinero es una salida: signo negativo, no ingreso positivo.
        signo: '-',
        refId: r.id,
      });
    }
    for (const d of sociosStore.distribuciones) {
      items.push({
        id: 'reparto-' + d.id,
        tipo: 'Movimiento del dueño',
        fecha: d.fecha,
        // Fila histórica de un reparto viejo: se conserva tal cual
        // (monto y signo + de siempre; la salida de caja es su retiro
        // espejo, que también está en este historial).
        titulo: 'Dinero repartido antes',
        detalle: [d.socioNombre, d.concepto].filter(Boolean).join(' · '),
        monto: n(d.monto),
        signo: '+',
        refId: d.id,
      });
    }
    for (const g of gastosStore.gastos) {
      items.push({
        id: 'gasto-' + g.id,
        tipo: 'Gasto',
        fecha: g.fecha,
        titulo: (g.categoria || 'Gasto') + ' · ' + (g.concepto || ''),
        detalle:
          (g.aporteId ? 'De tu bolsillo' : g.saleDeCaja ? 'Caja' : 'Fuera de caja') +
          (g.correcciones?.length ? ' · corregido' : '') +
          (g.nota ? ' · ' + g.nota : ''),
        monto: n(g.monto),
        signo: '-',
        gastoId: g.id,
        gastoCorregible: !fechaEnPeriodoCerrado(g.fecha, configStore.periodoInicio),
        refId: g.id,
      });
    }
    return ordenarPorFecha(items, (a) => a.fecha);
  });

  const historialFiltrado = computed(() => {
    const q = busqHistorial.value.toLowerCase().trim();
    return historialUnico.value.filter((it) => {
      if (filtroTipo.value !== 'Todos' && it.tipo !== filtroTipo.value) return false;
      if (!q) return true;
      // Patrón de Ventas: nombre + fecha + monto.
      const texto = (
        it.titulo +
        ' ' +
        it.detalle +
        ' ' +
        (it.fecha ? fmtFH(it.fecha) : '') +
        ' ' +
        fmt(it.monto) +
        ' ' +
        String(it.monto)
      ).toLowerCase();
      return texto.includes(q);
    });
  });

  const histUnico = useHistorial(() => historialFiltrado.value);
  const historialMostrado = computed(() => histUnico.itemsMostrados(historialFiltrado.value));

  return { busqHistorial, filtroTipo, historialUnico, historialFiltrado, histUnico, historialMostrado };
}
