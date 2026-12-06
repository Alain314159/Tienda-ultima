<template>
  <section v-if="sec === 'gastos'" class="fade-up">
    <div class="balance gastos-bal">
      <div class="lbl"><icon name="dollar" :size="14" color="#fff"></icon> Gastos del periodo</div>
      <div class="val">{{ fmt(gastosStore.gastosOpPeriodo) }}</div>
      <div class="sub">Acumulado: {{ fmt(gastosStore.gastosTotalAcumulado) }} · {{ gastos.length }} registro(s)</div>
    </div>

    <div class="card">
      <h2 class="card-title">
        <icon name="plus" :size="18" :color="sec === 'gastos' ? '#2196F3' : mutColor"></icon>
        {{ gastoForm.editId ? 'Editar' : 'Registrar' }} Gasto
      </h2>
      <div class="grid2">
        <div>
          <label class="fld-label" for="gasto-fecha">Fecha</label>
          <input id="gasto-fecha" v-model="gastoForm.fecha" type="date" :min="fechaMinGasto" />
        </div>
        <div>
          <label class="fld-label" for="gasto-categoria">Categoría</label>
          <select id="gasto-categoria" v-model="gastoForm.categoria">
            <option value="">Categoria...</option>
            <option v-for="c in CATEGORIAS_GASTO" :key="c" :value="c">{{ c }}</option>
          </select>
        </div>
      </div>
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
      <div class="grid2">
        <div>
          <label class="fld-label" for="gasto-monto">Monto</label>
          <input
            id="gasto-monto"
            v-model="gastoForm.monto"
            type="number"
            inputmode="decimal"
            step="0.01"
            placeholder="Monto"
          />
        </div>
        <div>
          <label class="fld-label" for="gasto-metodo">Método de pago</label>
          <select id="gasto-metodo" v-model="gastoForm.metodoPago">
            <option v-for="mp in METODOS_PAGO" :key="mp.value" :value="mp.value">{{ mp.label }}</option>
          </select>
        </div>
      </div>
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
      <div class="set-row">
        <span class="lbl"><icon name="wallet" :size="18"></icon> Sale de caja</span>
        <label class="switch">
          <input type="checkbox" v-model="gastoForm.saleDeCaja" aria-label="Sale de caja" />
          <span class="slider"></span>
        </label>
      </div>
      <button class="btn warn" @click="guardarGasto()" :disabled="guardandoGasto">
        {{ guardandoGasto ? 'Guardando…' : gastoForm.editId ? 'Actualizar' : 'Registrar Gasto' }}
      </button>
      <button v-if="gastoForm.editId" class="btn ghost" @click="resetGasto()">Cancelar</button>
    </div>

    <div class="card" v-if="gastosPorCategoria.length">
      <h2 class="card-title">
        <icon name="chart" :size="18" :color="sec === 'gastos' ? '#2196F3' : mutColor"></icon> Por categoria (acumulado)
      </h2>
      <div v-for="g in gastosPorCategoria" :key="g.cat" class="row">
        <span>{{ g.cat }}</span>
        <b class="neg">{{ fmt(g.monto) }}</b>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'gastos' ? '#2196F3' : mutColor"></icon> Historial
      </h2>
      <div v-if="gastosOrdenados.length === 0" class="empty">Sin gastos registrados</div>

      <div v-if="gastosPorPeriodo.actual.length" class="hist-grupo">
        <div class="hist-head">
          <span class="badge ok">ACTUAL</span>
          <span class="hist-titulo">Periodo actual</span>
          <span class="hist-count">{{ gastosPorPeriodo.actual.length }}</span>
        </div>
        <div v-for="g in histGastosMostrados" :key="g.id" class="item">
          <div class="info">
            <div class="nm">{{ g.categoria }} · {{ g.concepto }}</div>
            <div class="det">{{ fmtFH(g.fecha) }} · {{ g.saleDeCaja ? 'Caja' : 'Sin caja' }}</div>
          </div>
          <div class="act-btns">
            <b class="neg">-{{ fmt(g.monto) }}</b>
            <button class="icon-btn" @click="editarGasto(g.id)" aria-label="Editar">
              <icon name="edit" :size="15" :color="txtColor"></icon>
            </button>
            <button class="icon-btn bad" @click="eliminarGasto(g.id)" aria-label="Eliminar">
              <icon name="trash" :size="15" color="#dc2626"></icon>
            </button>
          </div>
        </div>
        <div v-if="histGastosHayMas" class="hist-mas">
          <button class="link-btn" @click="hist.mostrarMas()">
            Mostrar 20 mas ({{ histGastosRestantes }} restantes)
          </button>
        </div>
      </div>

      <div v-for="g in gastosPorPeriodo.cerrados" :key="g.cierre.id" class="hist-grupo hist-cerrado">
        <div
          class="hist-head hist-head-click"
          role="button"
          tabindex="0"
          :aria-expanded="hist.abierto(g.cierre.id)"
          :aria-label="'Ver registros del período ' + g.cierre.periodo"
          @click="hist.toggle(g.cierre.id)"
          @keydown="teclaActiva($event, () => hist.toggle(g.cierre.id))"
        >
          <span class="badge arch">CERRADO</span>
          <span class="hist-titulo">{{ g.cierre.periodo }}</span>
          <span class="hist-count">{{ g.items.length }}</span>
          <span class="chev" :class="{ open: hist.abierto(g.cierre.id) }">
            <icon name="chevron" :size="14" :color="mutColor"></icon>
          </span>
        </div>
        <div v-if="hist.abierto(g.cierre.id)">
          <div v-for="it in hist.itemsMostrados(g.items)" :key="it.id" class="item">
            <div class="info">
              <div class="nm">{{ it.categoria }} · {{ it.concepto }}</div>
              <div class="det">{{ fmtFH(it.fecha) }}</div>
            </div>
            <b class="neg">-{{ fmt(it.monto) }}</b>
          </div>
          <div v-if="hist.hayMas(g.items)" class="hist-mas">
            <button class="link-btn" @click="hist.mostrarMas()">Mostrar 20 mas</button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { n } from '../utils/numero';
import { hoyLocal, fechaLocal } from '../utils/fecha';
import { fmt, fmtFH } from '../utils/formato';
import { P, genId } from '../utils/id';
import { db } from '../db';
import { useGastosStore } from '../stores/useGastosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useHistorial } from '../composables/useHistorial';
import { recargarStores, recargarStoresRefs } from '../stores/recarga';
import { TOAST, CATEGORIAS_GASTO, METODOS_PAGO } from '../constants';
import { toastMsg } from '../utils/toast';
import { teclaActiva } from '../utils/teclado';

const configStore = useConfigStore();
const ui = useUIStore();
const gastosStore = useGastosStore();

const sec = 'gastos';
// Carga perezosa (4.8): estas tablas ya vienen del arranque, así que esto
// es un no-op; existe para que la vista no dependa del orden de carga.
onMounted(() => {
  void gastosStore.asegurarGastos();
});
const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));
const txtColor = computed(() => (configStore.tema === 'dark' ? '#f1f5f9' : '#111827'));

/** E3 (lote C2): el selector de fecha no ofrece días de períodos cerrados
 *  (el guard del store es la barrera; esto es solo no ofrecerlo). */
const fechaMinGasto = computed(() => fechaLocal(configStore.cfg.periodoInicio));

// ===== FORMULARIO DE GASTO (local a la vista) =====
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

const guardandoGasto = ref(false);

async function guardarGasto() {
  const f = gastoForm.value;
  const categoria = (f.categoria || '').trim();
  const concepto = (f.concepto || '').trim();
  const monto = n(f.monto);
  const fechaISO = f.fecha ? new Date(f.fecha + 'T12:00:00').toISOString() : new Date().toISOString();
  if (!categoria) return toastMsg('Categoria obligatoria', TOAST.BAD);
  if (!concepto) return toastMsg('Concepto obligatorio', TOAST.BAD);
  // isFinite: "1e999" colaba por "<= 0" (Infinity <= 0 es false) — el mismo
  // agujero que cerramos en el store, pero por el camino REAL de la vista.
  if (!isFinite(monto) || monto <= 0) return toastMsg('Monto debe ser > 0', TOAST.BAD);
  if (guardandoGasto.value) return;
  guardandoGasto.value = true;
  // Ids del gasto y de su movCaja espejo (si lo tiene): los necesita la
  // regeneración incremental del libro (P2-B, 4.4). Se rellenan en ambas
  // ramas (editar/crear) antes de recargar.
  let gastoId: string | null = null;
  let movIdAntes: string | null = null;
  let movIdDespues: string | null = null;
  try {
    if (f.editId) {
      const o = gastosStore.gastos.find((x) => x.id === f.editId);
      if (!o) return;
      // E3 (lote C2): ni editar un gasto cerrado ni moverlo a una fecha cerrada.
      gastosStore.assertFechaEnPeriodo(o.fecha);
      gastosStore.assertFechaEnPeriodo(fechaISO);
      gastoId = o.id;
      movIdAntes = o.movId || null;
      movIdDespues = o.movId || null;
      await db.transaction('rw', db.gastos, db.movCaja, db.cambios, async () => {
        let movId: string | null = o.movId || null;
        if (f.saleDeCaja && movId) {
          await P(db.movCaja, {
            id: movId,
            fecha: fechaISO,
            tipo: 'egreso',
            monto,
            concepto: 'Gasto: ' + categoria + ' - ' + concepto,
            nota: f.nota || '',
          });
        } else if (f.saleDeCaja && !movId) {
          movId = genId('mc');
          await P(db.movCaja, {
            id: movId,
            fecha: fechaISO,
            tipo: 'egreso',
            monto,
            concepto: 'Gasto: ' + categoria + ' - ' + concepto,
            nota: f.nota || '',
          });
        } else if (!f.saleDeCaja && movId) {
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
          saleDeCaja: !!f.saleDeCaja,
          movId,
        });
      });
      toastMsg('Gasto actualizado');
    } else {
      // E3 (lote C2): un gasto con fecha en período cerrado se rechaza.
      gastosStore.assertFechaEnPeriodo(fechaISO);
      const id = genId('g');
      gastoId = id;
      let movId: string | null = null;
      await db.transaction('rw', db.gastos, db.movCaja, db.cambios, async () => {
        if (f.saleDeCaja) {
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
          saleDeCaja: !!f.saleDeCaja,
          movId,
        });
      });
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
    saleDeCaja: g.saleDeCaja !== false,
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

// ===== HISTORIAL =====
const gastos = computed(() => gastosStore.gastos);
const gastosOrdenados = computed(() => gastosStore.gastosOrdenados);
const gastosPorCategoria = computed(() => gastosStore.gastosPorCategoria);

const hist = useHistorial(() => gastosOrdenados.value);
const gastosPorPeriodo = computed(() => hist.agruparActual());
const histGastosMostrados = computed(() => hist.itemsMostrados(gastosPorPeriodo.value.actual));
const histGastosHayMas = computed(() => hist.hayMas(gastosPorPeriodo.value.actual));
const histGastosRestantes = computed(() => hist.restantes(gastosPorPeriodo.value.actual));
</script>
