<template>
  <section class="fade-up">
    <h1 class="view-title">Proveedores y gastos fijos</h1>

    <div class="card resumen">
      <div class="resumen-cifra">
        <span class="resumen-etiqueta">Total por pagar a proveedores</span>
        <b class="resumen-total">{{ fmt(store.totalPorPagar) }}</b>
      </div>
      <div class="resumen-fila">
        <span v-if="store.vencidas.length" class="badge out">
          {{ store.vencidas.length }} {{ store.vencidas.length === 1 ? 'vencida' : 'vencidas' }}
        </span>
        <span v-if="proximas.length" class="badge low"> {{ proximas.length }} por vencer </span>
        <span v-if="!store.porAvisar.length" class="badge ok">Sin pagos por atender</span>
      </div>
      <p class="det">
        Al registrar una deuda, el gasto ya cuenta en la ganancia y el dinero sale de caja cuando pagas. Los gastos
        fijos avisan antes de vencer y solo cuentan cuando se pagan.
      </p>
    </div>

    <!-- ===== CUENTAS POR PAGAR ===== -->
    <div class="card">
      <h2 class="card-title"><icon name="receipt" :size="18" :color="'var(--mut)'"></icon> Cuentas por pagar</h2>

      <button v-if="!mostrarFormDeuda" class="btn pri" @click="mostrarFormDeuda = true">
        Registrar deuda con un proveedor
      </button>
      <form v-else @submit.prevent="guardarDeuda">
        <label class="fld-label" for="deuda-acreedor">Proveedor</label>
        <input
          id="deuda-acreedor"
          v-model="formDeuda.acreedor"
          type="text"
          maxlength="120"
          placeholder="Nombre del proveedor"
          autocorrect="on"
          autocapitalize="words"
        />
        <label class="fld-label" for="deuda-concepto">Concepto</label>
        <input
          id="deuda-concepto"
          v-model="formDeuda.concepto"
          type="text"
          maxlength="200"
          placeholder="Factura, servicio o mercancía recibida"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <label class="fld-label" for="deuda-monto">Monto que se debe</label>
        <input
          id="deuda-monto"
          v-model="formDeuda.monto"
          type="text"
          inputmode="decimal"
          placeholder="0"
          autocomplete="off"
        />
        <label class="fld-label" for="deuda-categoria">Categoría del gasto</label>
        <select id="deuda-categoria" v-model="formDeuda.categoria">
          <option v-for="c in CATEGORIAS_GASTO" :key="c" :value="c">{{ c }}</option>
        </select>
        <label class="fld-label" for="deuda-vencimiento">Fecha de vencimiento (opcional)</label>
        <input id="deuda-vencimiento" v-model="formDeuda.vencimiento" type="date" />
        <p class="det">
          Si la mercancía ya la registraste en Compras pagada al contado, no registres también esta deuda: se contaría
          dos veces.
        </p>
        <button class="btn ok" type="submit" :disabled="guardando">Registrar deuda</button>
        <button class="btn ghost" type="button" @click="mostrarFormDeuda = false">Cancelar</button>
      </form>

      <div v-if="store.deudas.length === 0" class="empty">Sin deudas con proveedores registradas</div>
      <article v-for="d in store.deudas" :key="d.id" class="obligacion" :class="claseEstado(d)">
        <div class="obligacion-cab">
          <div>
            <div class="nm">{{ d.acreedor }}</div>
            <div class="det">{{ d.concepto || 'Cuenta por pagar' }}</div>
          </div>
          <span v-if="saldoDePasivo(d) > 0" class="badge" :class="badgeEstado(d)">{{ textoEstado(d) }}</span>
          <span v-else class="badge ok">Saldada</span>
        </div>
        <div class="det">
          Total {{ fmt(d.monto) }} · Pagado {{ fmt(pagadoDePasivo(d)) }} ·
          <b v-if="saldoDePasivo(d) > 0" class="neg">Debe {{ fmt(saldoDePasivo(d)) }}</b>
          <span v-else class="pos">Sin saldo pendiente</span>
          <template v-if="d.vencimiento"> · Vence el {{ fmtFecha(d.vencimiento + 'T12:00:00') }}</template>
        </div>
        <ul v-if="(d.pagos || []).length" class="pagos">
          <li v-for="p in d.pagos" :key="p.id">Pago de {{ fmt(p.monto) }} el {{ fmtFecha(p.fecha) }}</li>
        </ul>
        <div v-if="saldoDePasivo(d) > 0" class="acciones">
          <button v-if="pagandoId !== d.id" class="btn ok" @click="abrirPago(d)">Pagar</button>
          <form v-else @submit.prevent="confirmarPagoDeuda(d)">
            <label class="fld-label" :for="'pago-' + d.id">Monto del pago en efectivo</label>
            <input :id="'pago-' + d.id" v-model="montoPago" type="text" inputmode="decimal" autocomplete="off" />
            <button class="btn ok" type="submit" :disabled="guardando">Confirmar pago</button>
            <button class="btn ghost" type="button" @click="pagandoId = null">Cancelar</button>
          </form>
        </div>
        <button v-if="!(d.pagos || []).length" class="btn bad" :disabled="guardando" @click="confirmarEliminarDeuda(d)">
          Eliminar deuda
        </button>
      </article>
    </div>

    <!-- ===== GASTOS RECURRENTES ===== -->
    <div class="card">
      <h2 class="card-title">
        <icon name="calendar-clock" :size="18" :color="'var(--mut)'"></icon> Gastos fijos recurrentes
      </h2>

      <button v-if="!mostrarFormRecurrente" class="btn pri" @click="mostrarFormRecurrente = true">
        Añadir gasto fijo
      </button>
      <form v-else @submit.prevent="guardarRecurrente">
        <label class="fld-label" for="fijo-nombre">Nombre del gasto</label>
        <input
          id="fijo-nombre"
          v-model="formRecurrente.acreedor"
          type="text"
          maxlength="120"
          placeholder="Alquiler, luz, internet…"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <label class="fld-label" for="fijo-monto">Monto habitual</label>
        <input
          id="fijo-monto"
          v-model="formRecurrente.monto"
          type="text"
          inputmode="decimal"
          placeholder="0"
          autocomplete="off"
        />
        <label class="fld-label" for="fijo-categoria">Categoría del gasto</label>
        <select id="fijo-categoria" v-model="formRecurrente.categoria">
          <option v-for="c in CATEGORIAS_GASTO" :key="c" :value="c">{{ c }}</option>
        </select>
        <label class="fld-label" for="fijo-periodicidad">Se repite</label>
        <select id="fijo-periodicidad" v-model="formRecurrente.periodicidad">
          <option value="mensual">Cada mes</option>
          <option value="semanal">Cada semana</option>
        </select>
        <label class="fld-label" for="fijo-vencimiento">Fecha del próximo pago</label>
        <input id="fijo-vencimiento" v-model="formRecurrente.vencimiento" type="date" />
        <label class="fld-label" for="fijo-aviso">Avisar días antes</label>
        <input id="fijo-aviso" v-model="formRecurrente.avisoDias" type="text" inputmode="numeric" autocomplete="off" />
        <button class="btn ok" type="submit" :disabled="guardando">Guardar gasto fijo</button>
        <button class="btn ghost" type="button" @click="mostrarFormRecurrente = false">Cancelar</button>
      </form>

      <div v-if="store.recurrentes.length === 0" class="empty">Sin gastos fijos registrados</div>
      <article v-for="r in store.recurrentes" :key="r.id" class="obligacion" :class="claseEstado(r)">
        <div class="obligacion-cab">
          <div>
            <div class="nm">{{ r.acreedor }}</div>
            <div class="det">
              {{ r.categoria || 'Otros' }} · {{ r.periodicidad === 'semanal' ? 'Cada semana' : 'Cada mes' }}
            </div>
          </div>
          <span v-if="r.activo === false" class="badge arch">Pausado</span>
          <span v-else class="badge" :class="badgeEstado(r)">{{ textoEstado(r) }}</span>
        </div>
        <div class="det">
          Monto habitual {{ fmt(r.monto) }}
          <template v-if="r.vencimiento"> · Próximo pago el {{ fmtFecha(r.vencimiento + 'T12:00:00') }}</template>
          <template v-if="r.ultimoCiclo">
            · Último ciclo cubierto: {{ fmtFecha(r.ultimoCiclo + 'T12:00:00') }}</template
          >
        </div>
        <div v-if="r.avisoCicloDuplicado" class="info-box" role="alert">
          Ojo: {{ textoAvisoCicloDuplicado(r) }} en los dos teléfonos. Si fue el mismo pago registrado dos veces,
          elimina en Caja el gasto que sobre; si de verdad se pagó dos veces, déjalo así.
          <button class="btn ghost" :disabled="guardando" @click="marcarRevisado(r)">Ya lo revisé</button>
        </div>
        <div v-if="r.activo !== false" class="acciones">
          <button v-if="pagandoId !== r.id" class="btn ok" @click="abrirPago(r)">Pagar este ciclo</button>
          <form v-else @submit.prevent="confirmarPagoRecurrente(r)">
            <label class="fld-label" :for="'pago-' + r.id">Monto pagado en efectivo</label>
            <input :id="'pago-' + r.id" v-model="montoPago" type="text" inputmode="decimal" autocomplete="off" />
            <button class="btn ok" type="submit" :disabled="guardando">Confirmar pago</button>
            <button class="btn ghost" type="button" @click="pagandoId = null">Cancelar</button>
          </form>
          <button class="btn ghost" :disabled="guardando" @click="saltar(r)">Saltar este ciclo</button>
        </div>
        <div class="acciones-secundarias">
          <button class="btn ghost" :disabled="guardando" @click="alternarActivo(r)">
            {{ r.activo === false ? 'Reactivar aviso' : 'Pausar aviso' }}
          </button>
          <button class="btn bad" :disabled="guardando" @click="confirmarEliminarRecurrente(r)">
            Eliminar gasto fijo
          </button>
        </div>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { Pasivo, PeriodicidadPasivo } from '../types';
import { estadoAvisoPasivo, pagadoDePasivo, saldoDePasivo } from '../types/pasivos';
import { CATEGORIAS_GASTO, TOAST } from '../constants';
import { fmt, fmtFecha } from '../utils/formato';
import { hoyLocal } from '../utils/fecha';
import { n, nDinero } from '../utils/numero';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { usePasivosStore } from '../stores/usePasivosStore';
import { useUIStore } from '../stores/useUIStore';

const store = usePasivosStore();
const ui = useUIStore();
const guardando = ref(false);
const mostrarFormDeuda = ref(false);
const mostrarFormRecurrente = ref(false);
const pagandoId = ref<string | null>(null);
const montoPago = ref('');

const formDeuda = ref({ acreedor: '', concepto: '', monto: '', categoria: 'Otros', vencimiento: '' });
const formRecurrente = ref({
  acreedor: '',
  monto: '',
  categoria: 'Otros',
  periodicidad: 'mensual' as PeriodicidadPasivo,
  vencimiento: hoyLocal(),
  avisoDias: '3',
});

const proximas = computed(() => store.porAvisar.filter((p) => estadoAvisoPasivo(p, hoyLocal()) === 'proximo'));

onMounted(() => {
  store.asegurarPasivos().catch((e) => toastMsg(mensajeErrorClaro(e), TOAST.BAD));
});

function claseEstado(p: Pasivo): string {
  const e = estadoAvisoPasivo(p, hoyLocal());
  return e === 'vencido' ? 'es-vencida' : e === 'proximo' ? 'es-proxima' : '';
}
function badgeEstado(p: Pasivo): string {
  const e = estadoAvisoPasivo(p, hoyLocal());
  return e === 'vencido' ? 'out' : e === 'proximo' ? 'low' : 'arch';
}
function textoEstado(p: Pasivo): string {
  const e = estadoAvisoPasivo(p, hoyLocal());
  if (e === 'vencido') return 'Vencida';
  if (e === 'proximo') return 'Por vencer';
  return p.vencimiento ? 'Al día' : 'Sin vencimiento';
}

/** Nombra TODOS los ciclos duplicados sin revisar, no solo el último. */
function textoAvisoCicloDuplicado(p: Pasivo): string {
  const fechas = (p.avisoCicloDuplicado || '')
    .split(';')
    .map((clave) => clave.split('|')[0])
    .filter(Boolean)
    .map((ciclo) => fmtFecha(ciclo + 'T12:00:00'));
  if (fechas.length <= 1) return 'el ciclo del ' + (fechas[0] || '') + ' se cubrió';
  const lista = fechas.map((f) => 'del ' + f);
  return 'los ciclos ' + lista.slice(0, -1).join(', ') + ' y ' + lista[lista.length - 1] + ' se cubrieron';
}

async function ejecutar(accion: () => Promise<void>, mensaje: string) {
  if (guardando.value) return;
  guardando.value = true;
  try {
    await accion();
    toastMsg(mensaje);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardando.value = false;
  }
}

function guardarDeuda() {
  void ejecutar(async () => {
    await store.crearDeudaProveedor({
      acreedor: formDeuda.value.acreedor,
      concepto: formDeuda.value.concepto,
      monto: nDinero(formDeuda.value.monto),
      categoria: formDeuda.value.categoria,
      vencimiento: formDeuda.value.vencimiento || null,
    });
    formDeuda.value = { acreedor: '', concepto: '', monto: '', categoria: 'Otros', vencimiento: '' };
    mostrarFormDeuda.value = false;
  }, 'Deuda registrada: el gasto ya cuenta y la caja se moverá al pagar');
}

function guardarRecurrente() {
  void ejecutar(async () => {
    await store.crearRecurrente({
      acreedor: formRecurrente.value.acreedor,
      monto: nDinero(formRecurrente.value.monto),
      categoria: formRecurrente.value.categoria,
      periodicidad: formRecurrente.value.periodicidad,
      vencimiento: formRecurrente.value.vencimiento,
      avisoDias: n(formRecurrente.value.avisoDias),
    });
    formRecurrente.value = {
      acreedor: '',
      monto: '',
      categoria: 'Otros',
      periodicidad: 'mensual',
      vencimiento: hoyLocal(),
      avisoDias: '3',
    };
    mostrarFormRecurrente.value = false;
  }, 'Gasto fijo guardado: avisará antes de vencer');
}

function abrirPago(p: Pasivo) {
  pagandoId.value = p.id;
  montoPago.value = String(p.tipo === 'recurrente' ? p.monto : saldoDePasivo(p));
}

function confirmarPagoDeuda(d: Pasivo) {
  void ejecutar(async () => {
    const actualizada = await store.pagarDeuda(d.id, nDinero(montoPago.value));
    pagandoId.value = null;
    if (saldoDePasivo(actualizada) <= 0) toastMsg('Deuda con ' + d.acreedor + ' saldada');
  }, 'Pago registrado en caja');
}

function confirmarPagoRecurrente(r: Pasivo) {
  void ejecutar(async () => {
    await store.pagarRecurrente(r.id, nDinero(montoPago.value));
    pagandoId.value = null;
  }, 'Gasto fijo pagado y registrado en caja');
}

function marcarRevisado(r: Pasivo) {
  void ejecutar(() => store.marcarCicloDuplicadoRevisado(r.id).then(() => undefined), 'Aviso marcado como revisado');
}

function saltar(r: Pasivo) {
  ui.confirmar({
    titulo: 'Saltar este ciclo',
    msg:
      'Se marca cubierto el ciclo de ' +
      r.acreedor +
      ' sin registrar gasto ni mover caja, y el próximo vencimiento pasa al ciclo siguiente.',
    onOk: () => void ejecutar(() => store.saltarRecurrente(r.id).then(() => undefined), 'Ciclo saltado'),
  });
}

function alternarActivo(r: Pasivo) {
  void ejecutar(
    () => store.alternarActivoRecurrente(r.id).then(() => undefined),
    r.activo === false ? 'Aviso reactivado' : 'Aviso pausado'
  );
}

function confirmarEliminarDeuda(d: Pasivo) {
  ui.confirmar({
    titulo: 'Eliminar deuda',
    msg:
      'Se elimina la deuda con ' +
      d.acreedor +
      ' por ' +
      fmt(d.monto) +
      ' y su gasto registrado. La caja no se mueve porque aún no se ha pagado nada.',
    onOk: () => void ejecutar(() => store.eliminarDeuda(d.id), 'Deuda eliminada'),
  });
}

function confirmarEliminarRecurrente(r: Pasivo) {
  ui.confirmar({
    titulo: 'Eliminar gasto fijo',
    msg:
      'Se elimina la plantilla de ' + r.acreedor + ' y dejará de avisar. Los gastos ya pagados quedan en el historial.',
    onOk: () => void ejecutar(() => store.eliminarRecurrente(r.id), 'Gasto fijo eliminado'),
  });
}
</script>

<style scoped>
.resumen-cifra {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.resumen-etiqueta {
  color: var(--mut);
  font-size: 0.82rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.resumen-total {
  font-size: 1.9rem;
  letter-spacing: -0.03em;
}

.resumen-fila {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin: 0.55rem 0;
}

.obligacion {
  border: 1px solid var(--brd);
  border-left: 0.35rem solid var(--brd);
  border-radius: var(--r-sm);
  padding: 0.85rem;
  margin-top: 0.75rem;
  background: var(--card);
}

.obligacion.es-vencida {
  border-left-color: #b91c1c;
}

.obligacion.es-proxima {
  border-left-color: #b45309;
}

.obligacion-cab {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
}

.det {
  color: var(--mut);
  font-size: 0.9rem;
  margin-top: 0.25rem;
}

.nm {
  font-weight: 800;
  letter-spacing: -0.01em;
}

.pagos {
  margin: 0.45rem 0 0;
  padding-left: 1.1rem;
  color: var(--mut);
  font-size: 0.88rem;
}

.acciones,
.acciones-secundarias {
  margin-top: 0.65rem;
}
</style>
