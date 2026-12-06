<template>
  <section v-if="sec === 'socios'" class="fade-up">
    <div v-if="cargandoDistribuciones" class="info-box">Cargando repartos…</div>
    <div class="balance morado">
      <div class="lbl"><icon name="users" :size="14" color="#fff"></icon> Socios activos</div>
      <div class="val">{{ sociosActivos.length }}</div>
      <div class="sub">Repartido: {{ fmt(totalDistribuido) }} · {{ sumaPorcentajes }}% en total</div>
    </div>
    <div class="card">
      <h2 class="card-title">
        <icon name="plus" :size="18" :color="sec === 'socios' ? '#2196F3' : mutColor"></icon>
        {{ socioForm.editId ? 'Editar' : 'Agregar' }} Socio
      </h2>
      <label class="fld-label" for="socio-nombre">Nombre del socio</label>
      <input
        id="socio-nombre"
        v-model="socioForm.nombre"
        type="text"
        maxlength="80"
        placeholder="Nombre del socio"
        autocorrect="on"
        autocapitalize="sentences"
      />
      <div class="grid2">
        <div>
          <label class="fld-label" for="socio-porcentaje">% de participación</label>
          <input
            id="socio-porcentaje"
            v-model="socioForm.porcentaje"
            type="number"
            inputmode="decimal"
            step="0.01"
            placeholder="% participacion"
          />
        </div>
        <div>
          <label class="fld-label" for="socio-aporte">Aporte inicial</label>
          <input
            id="socio-aporte"
            v-model="socioForm.aporte"
            type="number"
            inputmode="decimal"
            step="0.01"
            placeholder="Aporte inicial"
          />
        </div>
      </div>
      <div class="info-box" style="margin-bottom: 0.5rem">
        Suma actual: <b>{{ sumaPorcentajes }}%</b>
        <span v-if="Math.abs(sumaPorcentajes - 100) < 0.01"> OK</span>
        <span v-else style="color: var(--warn-txt)"> (debe sumar 100%)</span>
      </div>
      <button class="btn pri" @click="guardarSocio()">
        {{ socioForm.editId ? 'Actualizar' : 'Agregar Socio' }}
      </button>
      <button v-if="socioForm.editId" class="btn ghost" @click="resetSocio()">Cancelar</button>
    </div>
    <div class="card">
      <h2 class="card-title">
        <icon name="users" :size="18" :color="sec === 'socios' ? '#2196F3' : mutColor"></icon> Socios
      </h2>
      <div v-if="socios.length === 0" class="empty">Sin socios registrados</div>
      <div v-for="s in socios" :key="s.id" class="item">
        <div class="info">
          <div class="nm">{{ s.nombre }}</div>
          <div class="det">
            {{ n(s.porcentaje).toFixed(2) }}% · Aporte inicial {{ fmt(s.aporte) }} · Aportes extra
            {{ fmt(totalAportesSocio(s.id)) }} · Recibido {{ fmt(totalPorSocio(s.id)) }}
          </div>
        </div>
        <div class="act-btns">
          <button class="icon-btn" @click="editarSocio(s.id)" aria-label="Editar">
            <icon name="edit" :size="15" :color="txtColor"></icon>
          </button>
          <button class="icon-btn bad" @click="eliminarSocio(s.id)" aria-label="Eliminar">
            <icon name="trash" :size="15" color="#dc2626"></icon>
          </button>
        </div>
      </div>
    </div>
    <div class="card">
      <h2 class="card-title">
        <icon name="dollar" :size="18" :color="sec === 'socios' ? '#2196F3' : mutColor"></icon> Movimientos de dinero
      </h2>
      <div style="font-size: 0.82rem; color: var(--mut); margin-bottom: 0.7rem">
        Disponible para retiro: <b class="pos">{{ fmt(capitalStore.gananciaDisponible) }}</b>
      </div>

      <div class="sheet-group" style="margin-top: 0">Repartir ganancia entre socios</div>
      <label class="fld-label" for="reparto-monto">Monto a repartir</label>
      <input
        id="reparto-monto"
        v-model="repartoForm.monto"
        type="number"
        inputmode="decimal"
        step="0.01"
        placeholder="Monto a repartir"
      />
      <label class="fld-label" for="reparto-concepto">Concepto</label>
      <input
        id="reparto-concepto"
        v-model="repartoForm.concepto"
        type="text"
        maxlength="120"
        placeholder="Concepto (ej: Reparto mensual)"
        autocorrect="on"
        autocapitalize="sentences"
      />
      <div v-if="n(repartoForm.monto) > 0 && sociosActivos.length" class="info-box" style="margin-bottom: 0.5rem">
        <div
          v-for="s in sociosActivos"
          :key="s.id"
          style="display: flex; justify-content: space-between; padding: 0.15rem 0"
        >
          <span>{{ s.nombre }} ({{ n(s.porcentaje).toFixed(2) }}%)</span>
          <b>{{ fmt((n(repartoForm.monto) * n(s.porcentaje)) / 100) }}</b>
        </div>
      </div>
      <button class="btn ok" @click="repartirGanancia()">Repartir</button>

      <div class="sheet-group" style="margin-top: 1rem">Otros movimientos</div>
      <div class="grid2">
        <button class="btn bad" style="margin: 0" @click="ui.retiroAbierto = true">
          <icon name="dollar" :size="16" color="#fff"></icon> Retirar
        </button>
        <button class="btn ok" style="margin: 0" @click="ui.aporteAbierto = true">
          <icon name="plus" :size="16" color="#fff"></icon> Aportar
        </button>
      </div>

      <div class="info-box" style="margin-top: 0.75rem; margin-bottom: 0; font-size: 0.72rem; line-height: 1.6">
        <b>Repartir:</b> divide la ganancia entre socios según su %.<br />
        <b>Retirar:</b> saca dinero para ti sin repartir.<br />
        <b>Aportar:</b> mete dinero extra a la tienda.
      </div>
    </div>

    <div v-if="aportesSinSocio.length" class="card" style="border: 2px solid var(--warn)">
      <h2 class="card-title"><icon name="alert" :size="18" :color="'#d97706'"></icon> Aportes sin asignar</h2>
      <div class="info-box" style="background: rgb(217 119 6 / 10%); color: var(--warn-txt)">
        Tienes <b>{{ aportesSinSocio.length }}</b> aporte(s) por <b>{{ fmt(aportesSinSocioTotal) }}</b> que no estan
        asignados a ningun socio (son de antes de crear el modulo de socios).
      </div>
      <label class="fld-label" for="migrar-socio">Socio al que se asignan los aportes</label>
      <select id="migrar-socio" v-model="migrarSocioId">
        <option value="">Elegir socio...</option>
        <option v-for="s in sociosActivos" :key="s.id" :value="s.id">{{ s.nombre }}</option>
      </select>
      <button class="btn warn" @click="asignarAportesViejos()">Asignar a este socio</button>
    </div>

    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'socios' ? '#2196F3' : mutColor"></icon> Historial de capital
      </h2>
      <div v-if="movPatrimonio.length === 0" class="empty">Sin movimientos</div>
      <div v-for="mv in movPatrimonio" :key="mv.id" class="item">
        <div class="info">
          <div class="nm">{{ mv.tipo }}</div>
          <div class="det">{{ fmtFH(mv.fecha) }}{{ mv.nota ? ' · ' + mv.nota : '' }}</div>
        </div>
        <b :class="mv.tipo === 'Retiro' ? 'neg' : 'pos'">{{ mv.tipo === 'Retiro' ? '-' : '+' }}{{ fmt(mv.monto) }}</b>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'socios' ? '#2196F3' : mutColor"></icon> Historial de
        Distribuciones
      </h2>
      <div v-if="distribucionesOrdenadas.length === 0" class="empty">Sin distribuciones</div>
      <div v-for="d in distribucionesOrdenadas" :key="d.id" class="item">
        <div class="info">
          <div class="nm">{{ d.socioNombre }}</div>
          <div class="det">{{ fmtFH(d.fecha) }} · {{ d.concepto }}</div>
        </div>
        <b class="pos">+{{ fmt(d.monto) }}</b>
      </div>
    </div>

    <!-- ==================== RETIRO MODAL ==================== -->
    <div v-if="ui.retiroAbierto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title"><icon name="dollar" :size="20"></icon> Retirar</div>
        <div class="grid2" style="margin-bottom: 0.5rem">
          <button
            class="btn"
            :class="capitalStore.retiroForm.tipo === 'ganancia' ? 'pri' : 'ghost'"
            style="margin: 0"
            @click="capitalStore.retiroForm.tipo = 'ganancia'"
          >
            Ganancia
          </button>
          <button
            class="btn"
            :class="capitalStore.retiroForm.tipo === 'capital' ? 'pri' : 'ghost'"
            style="margin: 0"
            @click="capitalStore.retiroForm.tipo = 'capital'"
          >
            Capital
          </button>
        </div>
        <div style="font-size: 0.82rem; color: var(--mut); margin-bottom: 0.5rem">
          <template v-if="capitalStore.retiroForm.tipo === 'capital'">
            Capital disponible: <b class="pos">{{ fmt(capitalStore.capitalDisponible) }}</b>
          </template>
          <template v-else>
            Ganancia disponible: <b class="pos">{{ fmt(capitalStore.gananciaDisponible) }}</b>
          </template>
        </div>
        <label class="fld-label" for="retiro-monto">Monto a retirar</label>
        <input
          id="retiro-monto"
          v-model="capitalStore.retiroForm.monto"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="Monto a retirar"
        />
        <label class="fld-label" for="retiro-concepto">Concepto (obligatorio)</label>
        <input
          id="retiro-concepto"
          v-model="capitalStore.retiroForm.concepto"
          type="text"
          placeholder="Concepto (obligatorio)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <div class="grid2">
          <button class="btn bad" @click="registrarRetiro">Retirar</button>
          <button class="btn ghost" @click="ui.retiroAbierto = false">Cancelar</button>
        </div>
      </div>
    </div>

    <!-- ==================== APORTE MODAL ==================== -->
    <div v-if="ui.aporteAbierto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title"><icon name="plus" :size="20"></icon> Aportar Capital</div>
        <label class="fld-label" for="aporte-monto">Monto del aporte</label>
        <input
          id="aporte-monto"
          v-model="capitalStore.aporteForm.monto"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="Monto del aporte"
        />
        <label class="fld-label" for="aporte-nota">Nota (opcional)</label>
        <input
          id="aporte-nota"
          v-model="capitalStore.aporteForm.nota"
          type="text"
          placeholder="Nota (opcional)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <label class="fld-label" for="aporte-socio">Socio</label>
        <select id="aporte-socio" v-model="capitalStore.aporteForm.socioId">
          <option value="">Sin asignar (capital general)</option>
          <option v-for="s in sociosActivos" :key="s.id" :value="s.id">{{ s.nombre }}</option>
        </select>
        <div class="grid2">
          <button class="btn ok" @click="registrarAporte">Registrar Aporte</button>
          <button class="btn ghost" @click="ui.aporteAbierto = false">Cancelar</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { n, m } from '../utils/numero';
import { fmt, fmtFH } from '../utils/formato';
import { P, genId, clean } from '../utils/id';
import { db } from '../db';
import { useCapitalStore, esAporteSinAsignar } from '../stores/useCapitalStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { recargarStores, recargarStoresRefs } from '../stores/recarga';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';

const configStore = useConfigStore();
const ui = useUIStore();
const capitalStore = useCapitalStore();

const sec = 'socios';
const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));
const txtColor = computed(() => (configStore.tema === 'dark' ? '#f1f5f9' : '#111827'));

// Carga perezosa (4.8): `distribuciones` no se carga al arrancar (solo esta
// vista la usa); el resto de tablas de capital sí vienen del arranque, pero
// se aseguran igual para que la vista no dependa del orden de carga.
const cargandoDistribuciones = ref(false);
onMounted(async () => {
  cargandoDistribuciones.value = true;
  try {
    await Promise.all([
      capitalStore.asegurarCapital(),
      capitalStore.asegurarRetiros(),
      capitalStore.asegurarSocios(),
      capitalStore.asegurarDistribuciones(),
    ]);
  } finally {
    cargandoDistribuciones.value = false;
  }
});

// ===== GETTERS =====
const socios = computed(() => capitalStore.socios);
const sociosActivos = computed(() => capitalStore.sociosActivos);
const sumaPorcentajes = computed(() => capitalStore.sumaPorcentajes);
const totalDistribuido = computed(() => capitalStore.totalDistribuido);
const distribucionesOrdenadas = computed(() =>
  capitalStore.distribuciones.slice().sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime())
);
const movPatrimonio = computed(() => capitalStore.movPatrimonio);

function totalAportesSocio(sid: string) {
  return m(capitalStore.capital.filter((x) => x.socioId === sid).reduce((s, x) => s + n(x.monto), 0));
}

function totalPorSocio(sid: string) {
  return m(capitalStore.distribuciones.filter((d) => d.socioId === sid).reduce((s, x) => s + n(x.monto), 0));
}

// Aportes sin socio (previos al modulo de socios). Los aportes
// conservados de socios eliminados NO entran aquí (lote C1/P4: ver
// esAporteSinAsignar en useCapitalStore).
const aportesSinSocio = computed(() => capitalStore.capital.filter((x) => esAporteSinAsignar(x)));
const aportesSinSocioTotal = computed(() => m(aportesSinSocio.value.reduce((s, x) => s + n(x.monto), 0)));
const migrarSocioId = ref('');

function asignarAportesViejos() {
  const sid = migrarSocioId.value;
  if (!sid) return toastMsg('Elige un socio primero', TOAST.BAD);
  const sinAsignar = aportesSinSocio.value;
  if (!sinAsignar.length) return toastMsg('No hay aportes sin asignar', TOAST.WARN);
  const socio = capitalStore.socios.find((x) => x.id === sid);
  if (!socio) return;
  const total = aportesSinSocioTotal.value;
  ui.confirmar({
    titulo: 'Asignar aportes',
    msg: 'Asignar ' + sinAsignar.length + ' aporte(s) por ' + fmt(total) + ' a ' + socio.nombre + '?',
    onOk: async () => {
      try {
        const actualizados = sinAsignar.map((x) => ({ ...x, socioId: sid }));
        // Las entradas en `cambios` nacen en la misma transacción que las
        // filas (P1-1): sin `cambios` en el alcance, la asignación no viajaría.
        await db.transaction('rw', db.capital, db.cambios, () => db.capital.bulkPut(actualizados.map((x) => clean(x))));
        await recargarStores('capital');
        migrarSocioId.value = '';
        toastMsg(`Asignados ${actualizados.length} aportes`);
      } catch (e) {
        toastMsg('Error: ' + (e instanceof Error ? e.message : String(e)), TOAST.BAD);
      }
    },
  });
}

// ===== FORMULARIO DE SOCIO (local a la vista) =====
const socioForm = ref({ editId: '', nombre: '', porcentaje: '', aporte: '' });

function resetSocio() {
  socioForm.value = { editId: '', nombre: '', porcentaje: '', aporte: '' };
}

async function guardarSocio() {
  const f = socioForm.value;
  const nombre = (f.nombre || '').trim();
  const pct = n(f.porcentaje);
  const aporte = n(f.aporte);
  if (!nombre) return toastMsg('Nombre obligatorio', TOAST.BAD);
  if (pct < 0 || pct > 100) return toastMsg('Porcentaje entre 0 y 100', TOAST.BAD);
  // isFinite: "1e999" colaba por "aporte < 0" (Infinity < 0 es false) y el
  // socio nacía con aporte ∞ → aportesTotal ∞ → caja en ∞ (misma familia
  // cazada en gastos/productos: checks de signo sin finitud)
  if (!isFinite(aporte) || aporte < 0) return toastMsg('Aporte invalido', TOAST.BAD);
  const dup = capitalStore.socios.find(
    (x) => (x.nombre || '').toLowerCase() === nombre.toLowerCase() && x.id !== f.editId
  );
  if (dup) return toastMsg('Ya existe ese socio', TOAST.BAD);
  if (f.editId) {
    const o = capitalStore.socios.find((x) => x.id === f.editId);
    // El aporte inicial es un hecho contable (Caja↔Capital): editarlo movería
    // el saldo de caja sin que entre o salga un peso. Para ajustar capital
    // existe "Aporte adicional" (o un retiro de capital).
    if (o && Math.abs(n(o.aporte) - aporte) > 0.009)
      return toastMsg(
        'El aporte inicial no se puede editar (afecta la caja). Registra un aporte adicional o elimina y crea el socio de nuevo.',
        TOAST.BAD
      );
    await P(db.socios, { ...o, nombre, porcentaje: pct, aporte });
    // El asiento del aporte inicial lleva el nombre del socio: al
    // renombrarlo hay que regenerarlo (mismo mecanismo que el alta).
    await recargarStoresRefs([{ tabla: 'socios', id: f.editId }], 'socios', 'asientos');
    toastMsg('Socio actualizado');
  } else {
    const nuevoId = genId('so');
    await P(db.socios, {
      id: nuevoId,
      nombre,
      porcentaje: pct,
      aporte,
      fecha: new Date().toISOString(),
      activo: true,
    });
    // E9 (parte 1): el aporte inicial es un asiento del libro diario
    // (Caja↔Capital); sin regenerar, el libro no lo veía hasta la
    // próxima regeneración completa.
    await recargarStoresRefs([{ tabla: 'socios', id: nuevoId }], 'socios', 'asientos');
    toastMsg('Socio agregado');
  }
  resetSocio();
}

function editarSocio(id: string) {
  const s = capitalStore.socios.find((x) => x.id === id);
  if (!s) return;
  socioForm.value = {
    editId: id,
    nombre: s.nombre,
    porcentaje: String(s.porcentaje || ''),
    aporte: String(s.aporte || ''),
  };
  window.scrollTo(0, 0);
}

function eliminarSocio(id: string) {
  const s = capitalStore.socios.find((x) => x.id === id);
  if (!s) return;
  const aporte = n(s.aporte);
  ui.confirmar({
    titulo: 'Eliminar socio',
    msg:
      aporte > 0
        ? 'Eliminar a "' +
          s.nombre +
          '"? Su aporte de ' +
          fmt(aporte) +
          ' queda en el negocio como capital (la caja NO cambia). Las distribuciones previas se conservan.'
        : 'Eliminar a "' + s.nombre + '"? Las distribuciones previas se conservan.',
    onOk: async () => {
      try {
        // El store conserva el aporte como movimiento de capital (caja intacta)
        await capitalStore.eliminarSocio(id);
        toastMsg('Socio eliminado');
      } catch (e) {
        toastMsg('Error: ' + (e instanceof Error ? e.message : String(e)), TOAST.BAD);
      }
    },
  });
}

// ===== REPARTO DE GANANCIA =====
const repartoForm = ref({ monto: '', concepto: '' });

function repartirGanancia() {
  const monto = n(repartoForm.value.monto);
  const concepto = (repartoForm.value.concepto || '').trim() || 'Reparto de ganancia';
  // Pre-checks de UX contra el snapshot (feedback inmediato); la validación
  // autoritativa con datos FRESCOS vive en capitalStore.registrarReparto
  // DENTRO de la transacción (#16 red-team: otra pestaña podía editar
  // socios/retirar entre este check y la escritura)
  if (monto <= 0) return toastMsg('Monto invalido', TOAST.BAD);
  if (!sociosActivos.value.length) return toastMsg('Sin socios activos', TOAST.BAD);
  if (monto > capitalStore.gananciaDisponible + 0.01)
    return toastMsg('Maximo ' + fmt(capitalStore.gananciaDisponible), TOAST.BAD);
  if (Math.abs(sumaPorcentajes.value - 100) > 0.01)
    return toastMsg('Los porcentajes deben sumar 100% (actual: ' + sumaPorcentajes.value + '%)', TOAST.BAD);
  ui.pedirPin(async () => {
    try {
      await capitalStore.registrarReparto(monto, concepto);
      repartoForm.value = { monto: '', concepto: '' };
      toastMsg(`Repartido ${fmt(monto)}`);
    } catch (e) {
      toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
    }
  });
}

// ===== RETIRO / APORTE (modales locales, estado en capitalStore) =====
function registrarRetiro() {
  // Sacar dinero de la caja: mismo PIN que el reparto (antes el reparto lo
  // pedía y el retiro no — inconsistencia)
  ui.pedirPin(async () => {
    try {
      await capitalStore.registrarRetiro();
      ui.retiroAbierto = false;
      toastMsg('Retiro registrado');
    } catch (e) {
      toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
    }
  });
}

async function registrarAporte() {
  try {
    await capitalStore.registrarAporte();
    ui.aporteAbierto = false;
    toastMsg('Aporte registrado');
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  }
}
</script>
