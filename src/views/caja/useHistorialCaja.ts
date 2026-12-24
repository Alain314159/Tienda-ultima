/**
 * Historial único de CajaView: movimientos del dueño y gastos en una
 * sola línea cronológica buscable.
 *
 * ADR-0016 (sin socios, 2026-12-22): la superficie muestra UN solo
 * concepto, «movimiento del dueño». Por dentro las filas viejas siguen
 * en sus tablas (socios, capital, retiros, distribuciones) y aquí se
 * leen TODAS: ningún movimiento viejo desaparece.
 *
 * Oleada 2 (capital, frentes 05/19): cada movimiento es UNA fila —
 * la salida que cruza ganancia→capital se agrupa por `grupoId` (las
 * viejas sin grupo solo se emparejan con fecha exacta al milisegundo
 * + concepto idéntico + tipos complementarios y sin ambigüedad) y el
 * par de capitalización de ganancias es una línea neutra. Cada
 * movimiento del dueño sin socio ofrece «Corregir» con su rastro
 * antes/después en el detalle. Etiquetas anteriores precisas: reparto
 * con signo neutro (ya registrado como retiro), dinero inicial con
 * su nombre y socio ya no activo marcado. Solo textos: no se filtra
 * ni se recalcula nada.
 */
import { ref, computed } from 'vue';
import { n, m } from '../../utils/numero';
import { EPSILON_DINERO } from '../../utils/dinero';
import { fmt, fmtFH } from '../../utils/formato';
import { ordenarPorFecha } from '../../utils/fecha';
import { useCapitalStore } from '../../stores/useCapitalStore';
import { useSociosStore } from '../../stores/useSociosStore';
import { useGastosStore } from '../../stores/useGastosStore';
import { usePasivosStore } from '../../stores/usePasivosStore';
import { useHistorial } from '../../composables/useHistorial';
import { esCapitalInicial, type MovCapital, type Retiro } from '../../types';

export type TipoCorregibleDueno = 'meter' | 'sacar' | 'dejar-ganancia';

export interface CorregibleDueno {
  tipo: TipoCorregibleDueno;
  /** Filas que forman el movimiento (1 aporte, 1-2 retiros, par). */
  ids: string[];
  traspasoId?: string;
  monto: number;
  titulo: string;
  detalle: string;
  fecha: string;
}

function textoRastro(
  filas: {
    correcciones?: {
      antesTotal?: number;
      despuesTotal?: number;
      antesMonto: number;
      despuesMonto: number;
      motivo: string;
    }[];
  }[]
): string {
  const vistos = new Set<string>();
  const partes: string[] = [];
  for (const f of filas) {
    for (const c of f.correcciones || []) {
      const antes = c.antesTotal ?? c.antesMonto;
      const despues = c.despuesTotal ?? c.despuesMonto;
      const clave = antes + '>' + despues + '|' + c.motivo;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      partes.push('Corregido: antes ' + fmt(antes) + ', ahora ' + fmt(despues) + ' · ' + c.motivo);
    }
  }
  return partes.join(' · ');
}

/** Notas de versiones anteriores con el tono anterior: se muestran con
 * la terminología vigente sin reescribir la fila guardada. */
function textoNotaAporte(nota?: string): string {
  if (!nota) return '';
  return nota
    .replace(/^Puso de su bolsillo para gasto: /, 'Pagado con fondos personales: ')
    .replace(/^Dinero metido por el dueño$/, 'Inversión añadida por el propietario')
    .replace(/^Ganancia dejada en la tienda/, 'Ganancias capitalizadas');
}

import { useConfigStore } from '../../stores/useConfigStore';
import { fechaEnPeriodoCerrado } from '../../utils/periodo';

export function useHistorialCaja() {
  const capitalStore = useCapitalStore();
  const sociosStore = useSociosStore();
  const gastosStore = useGastosStore();
  const pasivosStore = usePasivosStore();
  const configStore = useConfigStore();

  type TipoHistorial = 'Movimiento del dueño' | 'Gasto';
  interface ItemHistorial {
    id: string;
    tipo: TipoHistorial;
    fecha: string;
    titulo: string;
    detalle: string;
    monto: number;
    signo: '+' | '-' | '=';
    gastoId?: string;
    /** Gasto del período abierto: se puede corregir / «No era gasto». */
    gastoCorregible?: boolean;
    /**
     * Devengado de una cuenta por pagar: en Caja solo se ve y se
     * redirige a Proveedores (no editar/eliminar/reclasificar).
     */
    gastoPasivoId?: string;
    refId: string;
    corregible?: CorregibleDueno | undefined;
    avisoViejo?: string | undefined;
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
        titulo: 'Añadió inversión',
        detalle:
          (s.nombre ? s.nombre + ' · ' : '') + 'dinero inicial' + (s.activo === false ? ' (socio ya no activo)' : ''),
        monto: n(s.aporte),
        signo: '+',
        refId: s.id,
      });
    }

    // Pares de capitalización: una línea neutra por traspasoId.
    const traspasos = new Map<string, { capital: MovCapital[]; retiros: Retiro[] }>();
    for (const x of capitalStore.capital) {
      if (!x.traspasoId) continue;
      const p = traspasos.get(x.traspasoId) ?? { capital: [], retiros: [] };
      p.capital.push(x);
      traspasos.set(x.traspasoId, p);
    }
    for (const r of capitalStore.retiros) {
      if (!r.traspasoId) continue;
      const p = traspasos.get(r.traspasoId) ?? { capital: [], retiros: [] };
      p.retiros.push(r);
      traspasos.set(r.traspasoId, p);
    }
    for (const [traspasoId, p] of traspasos) {
      const enCapital = m(p.capital.reduce((s, x) => s + n(x.monto), 0));
      const enRetiros = m(p.retiros.reduce((s, x) => s + n(x.monto), 0));
      const monto = Math.max(enCapital, enRetiros);
      const fecha = p.retiros[0]?.fecha || p.capital[0]?.fecha || '';
      const aMedias = Math.abs(enCapital - enRetiros) > EPSILON_DINERO;
      const rastro = textoRastro([...p.capital, ...p.retiros]);
      items.push({
        id: 'traspaso-' + traspasoId,
        tipo: 'Movimiento del dueño',
        fecha,
        titulo: monto === 0 ? 'Capitalizó ganancias (anulado)' : 'Capitalizó ganancias',
        detalle: ['Sin movimiento de efectivo', aMedias ? 'registro incompleto tras sincronizar' : '', rastro]
          .filter(Boolean)
          .join(' · '),
        monto,
        signo: '=',
        refId: p.retiros[0]?.id || p.capital[0]?.id || traspasoId,
        corregible: {
          tipo: 'dejar-ganancia',
          ids: [...p.capital.map((x) => x.id), ...p.retiros.map((x) => x.id)],
          traspasoId,
          monto,
          titulo: 'Corregir capitalización de ganancias',
          detalle: 'Capitalización de ganancias',
          fecha,
        },
      });
    }

    for (const x of capitalStore.capital) {
      if (x.traspasoId) continue;
      const socio = x.socioId ? sociosStore.socios.find((s) => s.id === x.socioId) : undefined;
      const inicial = esCapitalInicial(x);
      const rastro = textoRastro([x]);
      items.push({
        id: 'aporte-' + x.id,
        tipo: 'Movimiento del dueño',
        fecha: x.fecha,
        titulo: inicial
          ? 'Dinero inicial de la tienda'
          : x.anulado || n(x.monto) === 0
            ? 'Añadió inversión (anulado)'
            : 'Añadió inversión',
        detalle: [
          textoNotaAporte(x.nota) || (socio ? socio.nombre : 'Inversión añadida'),
          socio && socio.activo === false ? '(socio ya no activo)' : '',
          // Aporte de bolsillo (P1-4): no se corrige como «meter»;
          // la salida es editar el gasto o la compra que lo creó.
          x.gastoId ? 'Para cambiarlo, edita el gasto o la compra que lo creó' : '',
          rastro,
        ]
          .filter(Boolean)
          .join(' · '),
        monto: n(x.monto),
        signo: x.anulado ? '=' : '+',
        refId: x.id,
        corregible:
          !inicial && !x.socioId && !x.socioEliminado && !x.gastoId
            ? {
                tipo: 'meter',
                ids: [x.id],
                monto: n(x.monto),
                titulo: 'Corregir inversión añadida',
                detalle: textoNotaAporte(x.nota) || 'Inversión añadida',
                fecha: x.fecha,
              }
            : undefined,
      });
    }

    // Salidas: agrupadas por grupoId; viejas sin grupo, emparejado
    // seguro (fecha exacta + concepto + tipos complementarios, sin
    // ambigüedad) o fila suelta con aviso.
    const retirosDueno = capitalStore.retiros.filter((r) => !r.traspasoId);
    const consumidos = new Set<string>();
    const grupos = new Map<string, Retiro[]>();
    for (const r of retirosDueno) {
      if (!r.grupoId) continue;
      const g = grupos.get(r.grupoId) ?? [];
      g.push(r);
      grupos.set(r.grupoId, g);
      consumidos.add(r.id);
    }
    const sueltos = retirosDueno.filter((r) => !consumidos.has(r.id));
    const claveVieja = (r: Retiro) => r.fecha + '|' + (r.concepto || '');
    const porClave = new Map<string, Retiro[]>();
    for (const r of sueltos) {
      if (r.socioId) continue;
      const arr = porClave.get(claveVieja(r)) ?? [];
      arr.push(r);
      porClave.set(claveVieja(r), arr);
    }
    const parejasViejas: Retiro[][] = [];
    const ambiguos = new Set<string>();
    for (const arr of porClave.values()) {
      const ganancia = arr.filter((r) => (r.tipoRetiro || 'ganancia') === 'ganancia');
      const capital = arr.filter((r) => r.tipoRetiro === 'capital');
      if (ganancia.length === 1 && capital.length === 1 && arr.length === 2) {
        parejasViejas.push(arr);
        arr.forEach((r) => consumidos.add(r.id));
      } else if (ganancia.length > 0 && capital.length > 0) {
        arr.forEach((r) => ambiguos.add(r.id));
      }
    }
    const pintarSalida = (filas: Retiro[], avisoViejo?: string) => {
      const primera = filas[0];
      if (!primera) return;
      const monto = m(filas.reduce((s, r) => s + n(r.monto), 0));
      const socio = primera.socioId ? sociosStore.socios.find((s) => s.id === primera.socioId) : undefined;
      const rastro = textoRastro(filas);
      items.push({
        id: 'retiro-' + filas.map((r) => r.id).join('-'),
        tipo: 'Movimiento del dueño',
        fecha: primera.fecha,
        titulo:
          monto === 0
            ? 'Retiro anulado'
            : filas.every((r) => (r.tipoRetiro || 'ganancia') === 'ganancia')
              ? 'Retiró ganancias'
              : filas.every((r) => r.tipoRetiro === 'capital')
                ? 'Retiró inversión'
                : 'Retiró ganancias e inversión (registro anterior)',
        detalle: [
          primera.concepto || '',
          socio && socio.activo === false ? '(socio ya no activo)' : '',
          avisoViejo || '',
          rastro,
        ]
          .filter(Boolean)
          .join(' · '),
        monto,
        signo: monto === 0 ? '=' : '-',
        refId: primera.id,
        avisoViejo,
        corregible: filas.every((r) => !r.socioId)
          ? {
              tipo: 'sacar',
              ids: filas.map((r) => r.id),
              monto,
              titulo: 'Corregir retiro',
              detalle: primera.concepto || 'Retiro',
              fecha: primera.fecha,
            }
          : undefined,
      });
    };
    for (const filas of grupos.values()) pintarSalida(filas);
    for (const filas of parejasViejas) pintarSalida(filas);
    for (const r of sueltos) {
      if (consumidos.has(r.id)) continue;
      pintarSalida(
        [r],
        ambiguos.has(r.id) ? 'Este movimiento viejo se guardó en dos partes; corrige cada parte' : undefined
      );
    }

    for (const d of sociosStore.distribuciones) {
      items.push({
        id: 'reparto-' + d.id,
        tipo: 'Movimiento del dueño',
        fecha: d.fecha,
        // Reparto viejo: la salida de caja es su retiro espejo (también
        // en este historial); signo neutro para no sumar dos veces a ojo.
        titulo: 'Reparto anterior (ya registrado como retiro)',
        detalle: [d.socioNombre, d.concepto].filter(Boolean).join(' · '),
        monto: n(d.monto),
        signo: '=',
        refId: d.id,
      });
    }
    const deudaPorGasto = new Map(
      pasivosStore.pasivos.filter((x) => x.tipo !== 'recurrente' && x.gastoId).map((x) => [x.gastoId as string, x])
    );
    const deudaPorId = new Map(pasivosStore.pasivos.filter((x) => x.tipo !== 'recurrente').map((x) => [x.id, x]));
    for (const g of gastosStore.gastos) {
      const deuda = deudaPorGasto.get(g.id) || (g.pasivoId ? deudaPorId.get(g.pasivoId) : undefined);
      // Huérfano (segunda revisión): trae la marca de una cuenta por
      // pagar que ya no existe. No se manda a Proveedores — allí no
      // hay nada que gestionar —: se trata como gasto normal y se
      // puede editar, eliminar o reclasificar desde aquí. Hasta que
      // pasivos termina de cargar se asume que la deuda vive, para
      // no ofrecer botones que la guarda de escritura rechazaría.
      const esHuerfano = !deuda && g.origenPasivo === 'deuda' && pasivosStore.cargado;
      const esDevengado = !!deuda || (g.origenPasivo === 'deuda' && !esHuerfano);
      items.push({
        id: 'gasto-' + g.id,
        tipo: 'Gasto',
        fecha: g.fecha,
        titulo: (g.categoria || 'Gasto') + ' · ' + (g.concepto || ''),
        detalle:
          (esDevengado
            ? 'Cuenta por pagar' +
              (deuda ? ' a ' + deuda.acreedor : '') +
              ' · aún no sale de caja · se gestiona en Proveedores'
            : esHuerfano
              ? 'Era de una cuenta por pagar, pero la cuenta por pagar ya no existe · puedes editarlo o eliminarlo'
              : g.aporteId
                ? 'Pagado con fondos personales'
                : g.saleDeCaja
                  ? 'Pagado desde caja'
                  : 'Pagado fuera de caja') +
          (g.correcciones?.length ? ' · corregido' : '') +
          (g.nota && !esDevengado ? ' · ' + g.nota : ''),
        monto: n(g.monto),
        signo: '-',
        gastoId: g.id,
        gastoCorregible: !esDevengado && !fechaEnPeriodoCerrado(g.fecha, configStore.periodoInicio),
        ...(esDevengado ? { gastoPasivoId: deuda?.id || g.pasivoId || g.id } : {}),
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
