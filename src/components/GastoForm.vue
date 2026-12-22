<template>
  <div>
    <div class="card" id="ref-gasto">
      <h2 class="card-title">
        <icon name="plus" :size="18" color="var(--pri-txt)"></icon>
        {{ gastoForm.editId ? 'Editar' : 'Registrar' }} gasto
      </h2>
      <!-- Gasto corto (2026-12-22): concepto + monto + Registrar. La
           categoría es opcional (sin elegir se guarda «Otros»), la fecha
           y la nota quedan plegadas en «Más datos» y el método/sale de
           caja solo se muestran al editar un gasto viejo no efectivo,
           para conservar su dato sin ofrecerlo en gastos nuevos. -->
      <label class="fld-label" for="gasto-concepto">Concepto</label>
      <input
        id="gasto-concepto"
        v-model="gastoForm.concepto"
        type="text"
        maxlength="120"
        placeholder="Concepto (ej: Recibo de luz agosto)"
        autocorrect="on"
        autocapitalize="sentences"
      />
      <label class="fld-label" for="gasto-monto">Monto</label>
      <input
        id="gasto-monto"
        v-model="gastoForm.monto"
        type="number"
        inputmode="decimal"
        step="0.01"
        placeholder="Monto"
      />
      <details class="u-4d1411da" :open="!!gastoForm.editId">
        <summary>Más datos (opcional)</summary>
        <label class="fld-label" for="gasto-categoria">Categoría (opcional)</label>
        <select id="gasto-categoria" v-model="gastoForm.categoria">
          <option value="">Sin categoría (se guarda como Otros)</option>
          <option v-for="c in CATEGORIAS_GASTO" :key="c" :value="c">{{ c }}</option>
        </select>
        <label class="fld-label" for="gasto-fecha">Fecha</label>
        <input id="gasto-fecha" v-model="gastoForm.fecha" type="date" :min="fechaMinGasto" />
        <label class="fld-label" for="gasto-nota">Nota (opcional)</label>
        <input
          id="gasto-nota"
          v-model="gastoForm.nota"
          type="text"
          maxlength="300"
          placeholder="Nota (opcional)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <template v-if="gastoForm.editId && gastoForm.metodoPago !== 'efectivo'">
          <label class="fld-label" for="gasto-metodo">Método de pago</label>
          <select id="gasto-metodo" v-model="gastoForm.metodoPago">
            <option v-for="mp in opcionesMetodoGasto" :key="mp.value" :value="mp.value">{{ mp.label }}</option>
          </select>
          <div class="det u-cad27741">
            Se paga por
            {{
              gastoForm.metodoPago === 'transferencia'
                ? 'transferencia'
                : gastoForm.metodoPago === 'tarjeta'
                  ? 'tarjeta'
                  : 'otra vía'
            }}: no sale de la caja.
          </div>
        </template>
        <div v-else-if="gastoForm.editId" class="set-row">
          <span class="lbl"><icon name="wallet" :size="18"></icon> Sale de caja</span>
          <label class="switch">
            <input type="checkbox" v-model="gastoForm.saleDeCaja" aria-label="Sale de caja" />
            <span class="slider"></span>
          </label>
        </div>
      </details>
      <button class="btn warn" @click="guardarGasto()" :disabled="guardandoGasto">
        {{ guardandoGasto ? 'Guardando…' : gastoForm.editId ? 'Actualizar' : 'Registrar gasto' }}
      </button>
      <button v-if="gastoForm.editId" class="btn ghost" @click="resetGasto()">Cancelar</button>
    </div>

    <div class="card" v-if="gastosPorCategoria.length">
      <h2 class="card-title"><icon name="chart" :size="18" color="var(--pri-txt)"></icon> Por categoría (acumulado)</h2>
      <div v-for="g in gastosPorCategoria" :key="g.cat" class="row">
        <span>{{ g.cat }}</span>
        <b class="neg">{{ fmt(g.monto) }}</b>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Formulario de gasto (HITO 3).
 *
 * La vista independiente de Gastos (/gastos) desapareció: el formulario
 * vive solo aquí, montado en Caja (CajaView) tras el botón "Registrar
 * gasto". El historial de gastos ya no es una tarjeta propia: los
 * gastos aparecen en el historial único de Caja, desde donde se editan
 * y eliminan (editarGasto/eliminarGasto expuestos abajo).
 *
 * La implementación es la de la vieja GastosView, sin tocar: espejo
 * contable en movCaja, guard E3 de período cerrado y regeneración
 * incremental del libro diario.
 */
import { ref, computed, watch, onMounted } from 'vue';
import { hoyLocal, fechaLocal } from '../utils/fecha';
import { fmt } from '../utils/formato';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { useGastosStore } from '../stores/useGastosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { recargarStoresRefs } from '../stores/recarga';
import { TOAST, CATEGORIAS_GASTO } from '../constants';
import { METODOS_PAGO_GASTO_UI, ETIQUETAS_METODO_PAGO } from '../types';
import type { MetodoPago } from '../types';
import { gastoSchema, validar } from '../schemas/index';
import { toastMsg } from '../utils/toast';
import { saldoCajaFresco } from '../services/saldoCaja';
import { n, m } from '../utils/numero';

defineOptions({ name: 'GastoForm' });

const configStore = useConfigStore();
const ui = useUIStore();
const gastosStore = useGastosStore();

// Carga perezosa (4.8): estas tablas ya vienen del arranque, así que esto
// es un no-op; existe para que el componente no dependa del orden de carga.
onMounted(() => {
  void gastosStore.asegurarGastos();
});

/** E3 (lote C2): el selector de fecha no ofrece días de períodos cerrados
 *  (el guard del store es la barrera; esto es solo no ofrecerlo). */
const fechaMinGasto = computed(() => fechaLocal(configStore.cfg.periodoInicio));

// ===== FORMULARIO DE GASTO (local al componente) =====
const gastoForm = ref<{
  editId: string;
  fecha: string;
  categoria: string;
  concepto: string;
  monto: string;
  nota: string;
  metodoPago: string;
  saleDeCaja: boolean;
}>({
  editId: '',
  fecha: hoyLocal(),
  categoria: '',
  concepto: '',
  monto: '',
  nota: '',
  metodoPago: 'efectivo',
  saleDeCaja: true,
});

function resetGasto() {
  gastoForm.value = {
    editId: '',
    fecha: hoyLocal(),
    categoria: '',
    concepto: '',
    monto: '',
    nota: '',
    metodoPago: 'efectivo',
    saleDeCaja: true,
  };
}

// Solo efectivo (ADR-0014, 2026-12-09): el selector ofrece solo
// efectivo para gastos nuevos. Al editar un gasto VIEJO con método
// transferencia/tarjeta/otro, ese método se sigue mostrando (si no,
// el selector quedaría en blanco) y se conserva al guardar, pero no
// se puede elegir otro método distinto de efectivo.
const opcionesMetodoGasto = computed(() => {
  const actual = gastoForm.value.metodoPago;
  if (actual === 'efectivo' || !(actual in ETIQUETAS_METODO_PAGO)) return METODOS_PAGO_GASTO_UI;
  return [
    ...METODOS_PAGO_GASTO_UI,
    { value: actual as MetodoPago, label: ETIQUETAS_METODO_PAGO[actual as MetodoPago] },
  ];
});

// E7 (FIX-A): un gasto por transferencia/tarjeta/otro NO sale de caja:
// al elegir otro método que no sea efectivo, el interruptor se apaga
// solo (y queda deshabilitado en la plantilla). Sin esto, el gasto
// descontaba la caja aunque el dinero saliera del banco o la tarjeta.
watch(
  () => gastoForm.value.metodoPago,
  (mp) => {
    if (mp !== 'efectivo') gastoForm.value.saleDeCaja = false;
  }
);

const guardandoGasto = ref(false);

async function guardarGasto() {
  const f = gastoForm.value;
  // C-P4 (lote r15): la validación de campos vive en gastoSchema: la
  // vista ya no valida a mano. Los mensajes del schema son los mismos
  // que mostraba la vista (salvo el monto no finito, que ahora dice
  // 'Monto inválido' en vez de 'Monto debe ser > 0'; el rechazo es el
  // mismo). El trim sigue aquí: es normalización del input, no
  // validación (el schema no recorta categoría/concepto).
  const v = validar(gastoSchema, {
    categoria: (f.categoria || '').trim() || 'Otros',
    concepto: (f.concepto || '').trim(),
    monto: f.monto,
  });
  if (!v.ok) return toastMsg(v.error, TOAST.BAD);
  const categoria = v.data.categoria;
  const concepto = v.data.concepto;
  const monto = v.data.monto;
  // H-P1: un gasto con fecha futura se rechaza (un año tecleado mal,
  // 2027 en vez de 2026, inflaba el período actual hasta que pasara esa
  // fecha). Comparación de texto: 'YYYY-MM-DD' ordena cronológicamente.
  if (f.fecha && f.fecha > hoyLocal()) return toastMsg('La fecha no puede ser futura', TOAST.BAD);
  if (guardandoGasto.value) return;
  guardandoGasto.value = true;
  // E7 (FIX-A): defensa en profundidad — aunque el interruptor llegara
  // encendido con un método que no es efectivo (dato viejo editado), el
  // gasto no crea espejo en caja ni se guarda con saleDeCaja true.
  const saleDeCaja = f.metodoPago === 'efectivo' && f.saleDeCaja;
  // Ids del gasto y de su movCaja espejo (si lo tiene): los necesita la
  // regeneración incremental del libro (P2-B, 4.4). Se rellenan en ambas
  // ramas (editar/crear) antes de recargar.
  let gastoId: string | null = null;
  let movIdAntes: string | null = null;
  let movIdDespues: string | null = null;
  try {
    // H-P1: `fechaISO` se calcula DENTRO del try: una fecha inválida
    // hacía `toISOString()` lanzar `RangeError` sin toast (antes del
    // try, fuera del camino de error con aviso).
    // W5 (2026-12-09, §11): el gasto se guardaba siempre a las 12:00
    // (mediodía) mientras mermas y ventas muestran la hora real. El
    // formulario solo pide la FECHA, así que para HOY se guarda la hora
    // real de ahora; para un día pasado se conserva el mediodía (no hay
    // hora real que poner y el mediodía evita que la zona horaria mueva
    // el gasto al día anterior).
    const fechaISO = f.fecha
      ? f.fecha === hoyLocal()
        ? new Date().toISOString()
        : new Date(f.fecha + 'T12:00:00').toISOString()
      : new Date().toISOString();
    if (f.editId) {
      const o = gastosStore.gastos.find((x) => x.id === f.editId);
      if (!o) return;
      // E3 (lote C2): ni editar un gasto cerrado ni moverlo a una fecha cerrada.
      gastosStore.assertFechaEnPeriodo(o.fecha);
      gastosStore.assertFechaEnPeriodo(fechaISO);
      gastoId = o.id;
      movIdAntes = o.movId || null;
      movIdDespues = o.movId || null;
      await db.transaction(
        'rw',
        [db.gastos, db.movCaja, db.cambios, db.ventas, db.compras, db.capital, db.socios, db.retiros, db.config],
        async () => {
          // Auditoría 26: gasto de caja no puede dejarla negativa
          // (mismo criterio que compra/retiro), saldo fresco en tx.
          if (saleDeCaja) {
            const oTx = await db.gastos.get(o.id);
            const viejo = oTx?.movId ? n((await db.movCaja.get(oTx.movId))?.monto) : 0;
            const disponible = m((await saldoCajaFresco(n(configStore.capitalInicial))) + viejo);
            if (monto > disponible + 0.01)
              throw new Error('No hay suficiente en caja: el gasto es ' + fmt(monto) + ' y hay ' + fmt(disponible));
          }
          let movId: string | null = o.movId || null;
          if (saleDeCaja && movId) {
            await P(db.movCaja, {
              id: movId,
              fecha: fechaISO,
              tipo: 'egreso',
              monto,
              concepto: 'Gasto: ' + categoria + ' - ' + concepto,
              nota: f.nota || '',
            });
          } else if (saleDeCaja && !movId) {
            movId = genId('mc');
            await P(db.movCaja, {
              id: movId,
              fecha: fechaISO,
              tipo: 'egreso',
              monto,
              concepto: 'Gasto: ' + categoria + ' - ' + concepto,
              nota: f.nota || '',
            });
          } else if (!saleDeCaja && movId) {
            await db.movCaja.delete(movId);
            movId = null;
          }
          movIdDespues = movId;
          await P(db.gastos, {
            id: o.id,
            fecha: fechaISO,
            categoria,
            concepto,
            monto,
            nota: f.nota || '',
            metodoPago: f.metodoPago,
            saleDeCaja,
            movId,
          });
        }
      );
      toastMsg('Gasto actualizado');
    } else {
      // E3 (lote C2): un gasto con fecha en período cerrado se rechaza.
      gastosStore.assertFechaEnPeriodo(fechaISO);
      const id = genId('g');
      gastoId = id;
      let movId: string | null = null;
      await db.transaction(
        'rw',
        [db.gastos, db.movCaja, db.cambios, db.ventas, db.compras, db.capital, db.socios, db.retiros, db.config],
        async () => {
          if (saleDeCaja) {
            const disponible = await saldoCajaFresco(n(configStore.capitalInicial));
            if (monto > disponible + 0.01)
              throw new Error('No hay suficiente en caja: el gasto es ' + fmt(monto) + ' y hay ' + fmt(disponible));
          }
          if (saleDeCaja) {
            movId = genId('mc');
            await P(db.movCaja, {
              id: movId,
              fecha: fechaISO,
              tipo: 'egreso',
              monto,
              concepto: 'Gasto: ' + categoria + ' - ' + concepto,
              nota: f.nota || '',
            });
          }
          await P(db.gastos, {
            id,
            fecha: fechaISO,
            categoria,
            concepto,
            monto,
            nota: f.nota || '',
            metodoPago: f.metodoPago,
            saleDeCaja,
            movId,
          });
        }
      );
      movIdDespues = movId;
      toastMsg(`Gasto registrado: ${fmt(monto)}`);
    }
    resetGasto();
    // Solo los asientos del gasto y de su espejo (P2-B, 4.4): si el espejo
    // cambió (se creó o se borró al editar), van los dos movIds.
    await recargarStoresRefs(
      [
        ...(gastoId ? [{ tabla: 'gastos' as const, id: gastoId, movId: movIdAntes ?? undefined }] : []),
        ...(movIdAntes ? [{ tabla: 'movCaja' as const, id: movIdAntes }] : []),
        ...(movIdDespues && movIdDespues !== movIdAntes ? [{ tabla: 'movCaja' as const, id: movIdDespues }] : []),
      ],
      'gastos',
      'movCaja',
      'asientos'
    );
  } catch (e) {
    // E3 (lote C2): el guard del store rechaza fechas de períodos
    // cerrados; antes no había catch y el error se perdía sin avisar.
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  } finally {
    guardandoGasto.value = false;
  }
}

function editarGasto(id: string) {
  const g = gastosStore.gastos.find((x) => x.id === id);
  if (!g) return;
  gastoForm.value = {
    editId: g.id,
    fecha: g.fecha ? fechaLocal(g.fecha) : hoyLocal(),
    categoria: g.categoria || '',
    concepto: g.concepto || '',
    monto: String(g.monto || ''),
    nota: g.nota || '',
    metodoPago: g.metodoPago || 'efectivo',
    // E7 (FIX-A): un gasto viejo con método no efectivo y saleDeCaja true
    // (dato inconsistente anterior al arreglo) se edita con el
    // interruptor apagado, como un gasto nuevo del mismo método.
    saleDeCaja: g.saleDeCaja !== false && (g.metodoPago || 'efectivo') === 'efectivo',
  };
  window.scrollTo(0, 0);
}

/** Repetir gasto (2026-12-22): precarga el formulario editable con los
 *  datos del gasto elegido, fecha de hoy y sin editId: al registrar se
 *  crea un gasto nuevo por la misma escritura de siempre. */
function repetirGasto(id: string) {
  const g = gastosStore.gastos.find((x) => x.id === id);
  if (!g) return;
  gastoForm.value = {
    editId: '',
    fecha: hoyLocal(),
    categoria: g.categoria || '',
    concepto: g.concepto || '',
    monto: String(g.monto || ''),
    nota: g.nota || '',
    metodoPago: 'efectivo',
    saleDeCaja: true,
  };
  window.scrollTo(0, 0);
}

function eliminarGasto(id: string) {
  const g = gastosStore.gastos.find((x) => x.id === id);
  if (!g) return;
  // E3 (lote C2): borrar un gasto de un período cerrado también es
  // reescribir historia cerrada (los grupos cerrados ni ofrecen el botón).
  try {
    gastosStore.assertFechaEnPeriodo(g.fecha);
  } catch (e) {
    return toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  }
  // Destructiva (borra el gasto y su movimiento de caja): requiere PIN
  ui.pedirPin(() => {
    ui.confirmar({
      titulo: 'Eliminar gasto',
      msg: 'Eliminar "' + g.concepto + '" por ' + fmt(g.monto) + '?',
      onOk: async () => {
        await db.transaction('rw', db.gastos, db.movCaja, db.cambios, async () => {
          await db.gastos.delete(id);
          if (g.movId) await db.movCaja.delete(g.movId);
        });
        // Solo los asientos del gasto y de su espejo (P2-B, 4.4). El movId
        // va como pista: el gasto ya no existe y sin él la incremental no
        // sabría qué espejo deja de serlo.
        await recargarStoresRefs(
          [
            { tabla: 'gastos' as const, id, movId: g.movId ?? undefined },
            ...(g.movId ? [{ tabla: 'movCaja' as const, id: g.movId }] : []),
          ],
          'gastos',
          'movCaja',
          'asientos'
        );
        toastMsg('Gasto eliminado');
      },
    });
  });
}

// ===== RESUMEN POR CATEGORÍA =====
const gastosPorCategoria = computed(() => gastosStore.gastosPorCategoria);

/** Editar/eliminar se disparan desde el historial único de Caja. */
defineExpose({ editarGasto, eliminarGasto, repetirGasto });
</script>
