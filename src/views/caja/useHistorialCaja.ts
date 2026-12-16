/**
 * Historial único de CajaView (oleada 4: extraído de la vista, sin
 * cambio de comportamiento): socios, capital, retiros, distribuciones
 * y gastos en una sola línea cronológica buscable.
 */
import { ref, computed } from 'vue';
import { n } from '../../utils/numero';
import { fmt, fmtFH } from '../../utils/formato';
import { ordenarPorFecha } from '../../utils/fecha';
import { useCapitalStore } from '../../stores/useCapitalStore';
import { useSociosStore } from '../../stores/useSociosStore';
import { useGastosStore } from '../../stores/useGastosStore';
import { useHistorial } from '../../composables/useHistorial';

export function useHistorialCaja() {
  const capitalStore = useCapitalStore();
  const sociosStore = useSociosStore();
  const gastosStore = useGastosStore();

  // ===== HISTORIAL ÚNICO (HITO 3, P17/P18/E12) =====
  type TipoHistorial = 'Socio' | 'Aporte' | 'Retiro' | 'Reparto' | 'Gasto';
  interface ItemHistorial {
    id: string;
    tipo: TipoHistorial;
    fecha: string;
    titulo: string;
    detalle: string;
    monto: number;
    signo: '+' | '-';
    gastoId?: string;
    refId: string;
  }

  const busqHistorial = ref('');
  const filtroTipo = ref('Todos');

  const historialUnico = computed<ItemHistorial[]>(() => {
    const items: ItemHistorial[] = [];
    for (const s of sociosStore.socios) {
      items.push({
        id: 'socio-' + s.id,
        tipo: 'Socio',
        fecha: s.fecha || '',
        titulo: s.nombre || 'Socio',
        detalle: 'Socio agregado · aporte inicial',
        monto: n(s.aporte),
        signo: '+',
        refId: s.id,
      });
    }
    for (const x of capitalStore.capital) {
      const socio = x.socioId ? sociosStore.socios.find((s) => s.id === x.socioId) : undefined;
      items.push({
        id: 'aporte-' + x.id,
        tipo: 'Aporte',
        fecha: x.fecha,
        titulo: 'Aporte' + (socio ? ' · ' + socio.nombre : ''),
        detalle: x.nota || 'Aporte de capital',
        monto: n(x.monto),
        signo: '+',
        refId: x.id,
      });
    }
    for (const r of capitalStore.retiros) {
      items.push({
        id: 'retiro-' + r.id,
        tipo: 'Retiro',
        fecha: r.fecha,
        titulo: 'Retiro' + (r.tipoRetiro === 'capital' ? ' (capital)' : ' (ganancia)'),
        detalle: r.concepto || '',
        monto: n(r.monto),
        // E12: el retiro es una salida: signo negativo, no ingreso positivo.
        signo: '-',
        refId: r.id,
      });
    }
    for (const d of sociosStore.distribuciones) {
      items.push({
        id: 'reparto-' + d.id,
        tipo: 'Reparto',
        fecha: d.fecha,
        titulo: d.socioNombre || 'Socio',
        detalle: 'Reparto · ' + (d.concepto || ''),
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
        detalle: (g.saleDeCaja ? 'Caja' : 'Fuera de caja') + (g.nota ? ' · ' + g.nota : ''),
        monto: n(g.monto),
        signo: '-',
        gastoId: g.id,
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
