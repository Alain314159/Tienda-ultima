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
        autocomplete="off"
      />
      <details
        class="u-4d1411da"
        :open="masDatosAbierto"
        @toggle="masDatosAbierto = ($event.target as HTMLDetailsElement).open"
      >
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
        <!-- Sin interruptor «Sale de caja» ni texto de transferencia
             (recorte 2026-12-22, QUITAR 2): solo efectivo y un gasto
             nuevo siempre sale de caja. Al editar un gasto viejo se
             conserva su saleDeCaja guardado (ver editarGasto), así un
             gasto histórico pagado fuera de caja no pasa a descontar
             la caja por editarle el concepto. -->
      </details>
      <!-- Gasto de bolsillo (oleada 2, frente 18): modo explícito por
           gasto, con banda visible; no es un interruptor que se queda
           encendido. Se apaga al registrar o cancelar. -->
      <div v-if="deBolsillo" class="info-box">
        Se pagará con fondos personales, no desde la caja. Se registrará como inversión aportada y como gasto.
        <button v-if="!gastoForm.editId" class="link-btn" @click="deBolsillo = false">Pagar desde caja</button>
      </div>
      <div v-if="gastoForm.editId" class="texto-08">
        Si cambias el monto o el concepto, quedará registrado el cambio (antes y después) en el gasto.
        <label class="fld-label" for="gasto-motivo-correccion">Motivo de la corrección</label>
        <input
          id="gasto-motivo-correccion"
          v-model="motivoCorreccion"
          type="text"
          maxlength="200"
          autocorrect="on"
          autocapitalize="sentences"
        />
      </div>
      <!-- Caja insuficiente: salida guiada sin perder lo tecleado. -->
      <div v-if="panelSinCaja" class="info-box" role="alert">
        El efectivo en caja es {{ fmt(panelSinCaja.disponible) }} y el gasto es {{ fmt(panelSinCaja.monto) }}.
        <div class="grid2">
          <button class="btn warn" @click="guardarGasto('bolsillo')" :disabled="guardandoGasto">
            Pagado con fondos personales
          </button>
          <button class="btn ghost" @click="pedirMeterDinero">Añadir inversión en caja</button>
        </div>
      </div>
      <button class="btn warn" @click="guardarGasto()" :disabled="guardandoGasto">
        {{ guardandoGasto ? 'Guardando…' : gastoForm.editId ? 'Actualizar' : 'Registrar gasto' }}
      </button>
      <button v-if="!gastoForm.editId && !deBolsillo && !panelSinCaja" class="link-btn" @click="deBolsillo = true">
        Pagado con fondos personales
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
import { mostrarError } from '../utils/errorClaro';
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
import { gastoSchema, validar } from '../schemas/index';
import { toastMsg } from '../utils/toast';
import { saldoCajaFresco } from '../services/saldoCaja';
import {
  claveIntencion,
  huellaDe,
  leerIntencion,
  limpiarIntencion,
  prepararIntencion,
  idMovDeGasto,
  verificarEspejo,
} from '../services/diarioIntencion';
import { n, m } from '../utils/numero';
import {
  assertGastoNoVinculadoPasivo,
  esGastoDeDeuda,
  esGastoHuerfanoPasivo,
  pasivoDeGasto,
  ERROR_GASTO_PASIVO,
} from '../services/gastoPasivo';

defineOptions({ name: 'GastoForm' });

const configStore = useConfigStore();
const ui = useUIStore();
const gastosStore = useGastosStore();

/** Caja insuficiente: CajaView abre «Añadir inversión» con el faltante. */
const emit = defineEmits<{ meterDinero: [faltante: number] }>();

/** Modo bolsillo de ESTE gasto (frente 18): aporte vinculado + gasto. */
const deBolsillo = ref(false);
/** Panel de caja insuficiente con lo tecleado intacto. */
const panelSinCaja = ref<{ disponible: number; monto: number } | null>(null);
/** Motivo preseleccionado de la corrección al editar. */
const motivoCorreccion = ref('Error al teclear');

function pedirMeterDinero() {
  if (!panelSinCaja.value) return;
  emit('meterDinero', m(panelSinCaja.value.monto - panelSinCaja.value.disponible));
}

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

// «Más datos» con estado propio (ver InventarioView): ligado a editId
// se cerraba solo al re-renderizar tras abrirlo a mano.
const masDatosAbierto = ref(false);
watch(
  () => gastoForm.value.editId,
  (id) => {
    masDatosAbierto.value = !!id;
  }
);

function resetGasto() {
  deBolsillo.value = false;
  panelSinCaja.value = null;
  motivoCorreccion.value = 'Error al teclear';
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
// E7 (FIX-A): un gasto por transferencia/tarjeta/otro NO sale de caja.
// Sin interruptor en la plantilla (recorte 2026-12-22), el estado
// `saleDeCaja` solo se conserva al editar un gasto viejo; si el método
// no es efectivo, se fuerza a false como antes.
watch(
  () => gastoForm.value.metodoPago,
  (mp) => {
    if (mp !== 'efectivo') gastoForm.value.saleDeCaja = false;
  }
);

const guardandoGasto = ref(false);

async function guardarGasto(modo?: 'bolsillo') {
  if (modo === 'bolsillo') deBolsillo.value = true;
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
  // E7 (FIX-A): defensa en profundidad — aunque `saleDeCaja` llegara
  // encendido con un método que no es efectivo (dato viejo editado), el
  // gasto no crea espejo en caja ni se guarda con saleDeCaja true. Un
  // gasto NUEVO en efectivo siempre sale de caja (sin interruptor).
  const saleDeCaja = f.metodoPago === 'efectivo' && (f.editId ? f.saleDeCaja : true);
  // Ids del gasto y de su movCaja espejo (si lo tiene): los necesita la
  // regeneración incremental del libro (P2-B, 4.4). Se rellenan en ambas
  // ramas (editar/crear) antes de recargar.
  let gastoId: string | null = null;
  let intencionGastoId: string | null = null;
  let movIdAntes: string | null = null;
  let movIdDespues: string | null = null;
  let aporteIdDespues: string | null = null;
  let creadoFoto: { id: string; monto: number; concepto: string; fecha: string } | null = null;
  let habiaDuplicadoHoy = false;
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
    // Idempotencia fuerte (tanda 4, patrón del cobro): huella del
    // alta. Si un intento anterior con la misma huella ya guardó el
    // gasto (apagón tras confirmar), se dice y no se registra otro,
    // antes del panel de caja insuficiente que daría un bloqueo
    // engañoso. Aquí solo se lee el diario; la intención se
    // persiste en la rama de alta.
    const huellaGasto = huellaDe([
      categoria,
      concepto,
      monto,
      fechaLocal(fechaISO),
      f.metodoPago,
      saleDeCaja,
      deBolsillo.value,
      f.nota || '',
    ]);
    if (!f.editId) {
      const previa = leerIntencion(claveIntencion('gasto'));
      if (previa && previa.huella === huellaGasto && (await db.gastos.get(previa.id))) {
        limpiarIntencion(claveIntencion('gasto'), previa.id);
        resetGasto();
        toastMsg('Ese gasto ya estaba registrado: no se duplicó');
        return;
      }
    }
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
        [
          db.gastos,
          db.movCaja,
          db.cambios,
          db.ventas,
          db.compras,
          db.capital,
          db.socios,
          db.retiros,
          db.config,
          db.pasivos,
        ],
        async () => {
          const oFresco = await db.gastos.get(o.id);
          if (!oFresco) throw new Error('Ese gasto ya no existe: pudo borrarse en otro teléfono.');
          // Devengado de una deuda a proveedor viva: no editable
          // desde Caja. Si la deuda ya no existe, el gasto es
          // huérfano y editarlo es su salida: se le quita la marca.
          await assertGastoNoVinculadoPasivo(o.id);
          const esHuerfano = await esGastoHuerfanoPasivo(oFresco);
          const aporteId = oFresco.aporteId || null;
          aporteIdDespues = aporteId;
          // Bolsillo: el aporte cubre el gasto, no hay saldo que
          // validar; el aporte se ajusta al nuevo monto/concepto en
          // la misma transacción.
          if (aporteId) {
            // P2-6: spread de la fila fresca — escribir un objeto
            // nuevo borraba correcciones y cualquier campo que el
            // aporte ya trajera de otro teléfono.
            const aporteFresco = await db.capital.get(aporteId);
            await P(db.capital, {
              ...aporteFresco,
              id: aporteId,
              fecha: fechaISO,
              monto,
              nota: 'Pagado con fondos personales: ' + concepto,
              socioId: null,
              gastoId: o.id,
            });
          } else if (saleDeCaja) {
            const oTx = await db.gastos.get(o.id);
            const viejo = oTx?.movId ? n((await db.movCaja.get(oTx.movId))?.monto) : 0;
            const disponible = m((await saldoCajaFresco(n(configStore.capitalInicial))) + viejo);
            if (monto > disponible + 0.01)
              throw new Error('Efectivo en caja insuficiente: el gasto es ' + fmt(monto) + ' y hay ' + fmt(disponible));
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
            movId = idMovDeGasto(o.id);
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
          // Rastro de corrección (frente 18): antes/después si cambió
          // monto, concepto, categoría o fecha. El efecto ya va en la
          // fila y su espejo; esto dice qué cambió y por qué.
          const correcciones = [...(oFresco.correcciones || [])];
          if (
            n(oFresco.monto) !== monto ||
            (oFresco.concepto || '') !== concepto ||
            (oFresco.categoria || '') !== categoria ||
            oFresco.fecha !== fechaISO
          ) {
            correcciones.push({
              id: genId('corr'),
              fecha: new Date().toISOString(),
              motivo: (motivoCorreccion.value || '').trim() || 'Error al teclear',
              antesMonto: n(oFresco.monto),
              despuesMonto: monto,
              antesConcepto: oFresco.concepto || '',
              despuesConcepto: concepto,
              antesCategoria: oFresco.categoria || '',
              despuesCategoria: categoria,
              antesFecha: oFresco.fecha,
              despuesFecha: fechaISO,
            });
          }
          const gastoActualizado = {
            ...oFresco,
            id: o.id,
            fecha: fechaISO,
            categoria,
            concepto,
            monto,
            nota: f.nota || '',
            metodoPago: f.metodoPago,
            saleDeCaja,
            movId,
            correcciones,
          };
          if (esHuerfano) {
            delete gastoActualizado.pasivoId;
            delete gastoActualizado.origenPasivo;
            delete gastoActualizado.cicloPasivo;
          }
          await P(db.gastos, gastoActualizado);
        }
      );
    } else {
      // E3 (lote C2): un gasto con fecha en período cerrado se rechaza.
      gastosStore.assertFechaEnPeriodo(fechaISO);
      // Intención persistida antes de tocar la BD (tanda 4): el id
      // del gasto y su espejo derivado salen de aquí; un reintento
      // con la misma huella reutiliza el id.
      const intencionGasto = prepararIntencion({
        clave: claveIntencion('gasto'),
        tipo: 'gasto',
        huella: huellaGasto,
        resumen: 'el gasto de ' + fmt(monto) + ' (' + concepto + ')',
        prefijoId: 'g',
      });
      intencionGastoId = intencionGasto.id;
      if (intencionGasto.reutilizada && (await db.gastos.get(intencionGasto.id))) {
        limpiarIntencion(claveIntencion('gasto'), intencionGasto.id);
        intencionGastoId = null;
        resetGasto();
        toastMsg('Ese gasto ya estaba registrado: no se duplicó');
        return;
      }
      // Caja insuficiente sin bolsillo: panel guiado, sin perder lo
      // tecleado y sin toast muerto (frente 18 paquete B).
      if (saleDeCaja && !deBolsillo.value) {
        const disponiblePre = await saldoCajaFresco(n(configStore.capitalInicial));
        if (monto > disponiblePre + 0.01) {
          panelSinCaja.value = { disponible: disponiblePre, monto };
          // El gasto no se registró: la intención se limpia ya, no al
          // abandonar el panel. Si el usuario se va sin elegir salida,
          // no queda una intención huérfana que el arranque anuncie
          // como «quedó sin terminar»; si elige bolsillo o mete
          // dinero y reintenta, nace una intención nueva (nada se
          // guardó, no hay duplicado que evitar con el id viejo).
          limpiarIntencion(claveIntencion('gasto'), intencionGasto.id);
          intencionGastoId = null;
          return;
        }
      }
      panelSinCaja.value = null;
      // Aviso de duplicado del mismo día (no bloquea: ida y vuelta
      // en transporte es legítimo).
      const normalizar = (t: string) =>
        t
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
      habiaDuplicadoHoy = gastosStore.gastos.some(
        (g) =>
          fechaLocal(g.fecha) === fechaLocal(fechaISO) &&
          n(g.monto) === monto &&
          normalizar(g.concepto || '') === normalizar(concepto)
      );
      const id = intencionGasto.id;
      gastoId = id;
      let movId: string | null = null;
      await db.transaction(
        'rw',
        [db.gastos, db.movCaja, db.cambios, db.ventas, db.compras, db.capital, db.socios, db.retiros, db.config],
        async () => {
          if (saleDeCaja && !deBolsillo.value) {
            const disponible = await saldoCajaFresco(n(configStore.capitalInicial));
            if (monto > disponible + 0.01)
              throw new Error('Efectivo en caja insuficiente: el gasto es ' + fmt(monto) + ' y hay ' + fmt(disponible));
          }
          // Bolsillo: aporte vinculado en la misma transacción. Id
          // determinista desde el gasto: editar/borrar/deshacer lo
          // encuentran siempre y dos teléfonos no lo duplican.
          if (deBolsillo.value) {
            aporteIdDespues = 'k-gasto-' + id;
            await P(db.capital, {
              id: aporteIdDespues,
              fecha: fechaISO,
              monto,
              nota: 'Pagado con fondos personales: ' + concepto,
              socioId: null,
              gastoId: id,
            });
          }
          if (saleDeCaja) {
            // Espejo derivado del gasto (tanda 4): re-ejecutar el
            // alta escribe el mismo movimiento, nunca uno gemelo.
            movId = idMovDeGasto(id);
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
            aporteId: aporteIdDespues,
          });
        }
      );
      movIdDespues = movId;
      creadoFoto = { id, monto, concepto, fecha: fechaISO };
    }
    const eraEdicion = !!f.editId;
    resetGasto();
    // Solo los asientos del gasto y de su espejo (P2-B, 4.4): si el espejo
    // cambió (se creó o se borró al editar), van los dos movIds. El
    // aporte de bolsillo también regenera su asiento.
    await recargarStoresRefs(
      [
        ...(gastoId ? [{ tabla: 'gastos' as const, id: gastoId, movId: movIdAntes ?? undefined }] : []),
        ...(movIdAntes ? [{ tabla: 'movCaja' as const, id: movIdAntes }] : []),
        ...(movIdDespues && movIdDespues !== movIdAntes ? [{ tabla: 'movCaja' as const, id: movIdDespues }] : []),
        ...(aporteIdDespues ? [{ tabla: 'capital' as const, id: aporteIdDespues }] : []),
      ],
      'gastos',
      'movCaja',
      'capital',
      'asientos'
    );
    if (intencionGastoId) {
      // Invariante barato, sin bloquear: el espejo lleva el monto.
      if (movIdDespues) void verificarEspejo('movCaja', movIdDespues, monto);
      limpiarIntencion(claveIntencion('gasto'), intencionGastoId);
      intencionGastoId = null;
    }
    if (eraEdicion) {
      toastMsg('Gasto actualizado');
    } else if (creadoFoto) {
      const foto = creadoFoto;
      toastMsg(
        'Gasto registrado: ' + fmt(foto.monto) + (habiaDuplicadoHoy ? '. Hoy ya había otro igual.' : ''),
        TOAST.OK,
        'Deshacer',
        () => void deshacerGastoCreado(foto)
      );
    }
  } catch (e) {
    // Si el gasto no quedó guardado, la intención no sobrevive a
    // avisar al arrancar; si sí quedó (falló un paso posterior), se
    // conserva para que el reintento caiga en «ya estaba registrado».
    if (intencionGastoId && !(await db.gastos.get(intencionGastoId).catch(() => undefined))) {
      limpiarIntencion(claveIntencion('gasto'), intencionGastoId);
    }
    // E3 (lote C2): el guard del store rechaza fechas de períodos
    // cerrados; antes no había catch y el error se perdía sin avisar.
    mostrarError(e, { contexto: 'No se pudo guardar el gasto' });
  } finally {
    guardandoGasto.value = false;
  }
}

/**
 * Deshacer el gasto recién creado (frente 18): solo actúa si la fila
 * sigue intacta tal como se registró; si ya cambió en otra pestaña o
 * teléfono, no borra nada y avisa. Borra gasto + espejo + aporte de
 * bolsillo en una transacción, sin PIN (lo acaba de crear él).
 */
async function deshacerGastoCreado(foto: { id: string; monto: number; concepto: string; fecha: string }) {
  try {
    let movId: string | null = null;
    let aporteId: string | null = null;
    let intacto = false;
    await db.transaction('rw', [db.gastos, db.movCaja, db.capital, db.cambios], async () => {
      const g = await db.gastos.get(foto.id);
      if (!g) return;
      if (n(g.monto) !== foto.monto || (g.concepto || '') !== foto.concepto || g.fecha !== foto.fecha) return;
      intacto = true;
      movId = g.movId || null;
      aporteId = g.aporteId || null;
      await db.gastos.delete(g.id);
      if (movId) await db.movCaja.delete(movId);
      if (aporteId) await db.capital.delete(aporteId);
    });
    if (!intacto) {
      toastMsg('Ese gasto ya cambió; revísalo en el historial', TOAST.WARN);
      return;
    }
    await recargarStoresRefs(
      [
        { tabla: 'gastos' as const, id: foto.id, movId: movId ?? undefined },
        ...(movId ? [{ tabla: 'movCaja' as const, id: movId }] : []),
        ...(aporteId ? [{ tabla: 'capital' as const, id: aporteId }] : []),
      ],
      'gastos',
      'movCaja',
      'capital',
      'asientos'
    );
    toastMsg('Gasto deshecho');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo deshacer el gasto' });
  }
}

/**
 * Gasto con marca de deuda: solo bloquea si la cuenta por pagar
 * sigue existiendo. Si ya no existe es huérfano y la acción sigue
 * (segunda revisión: antes mandaba a Proveedores sin salida).
 * Devuelve true si la acción queda en espera de la comprobación.
 */
function bloqueadoHastaComprobarDeuda(
  g: { id: string; origenPasivo?: 'deuda' | 'recurrente' },
  reintentar: () => void
): boolean {
  if (!esGastoDeDeuda(g)) return false;
  void pasivoDeGasto(g.id)
    .then((pasivo) => {
      if (pasivo) toastMsg(ERROR_GASTO_PASIVO, TOAST.WARN);
      else reintentar();
    })
    .catch(() => reintentar());
  return true;
}

function editarGasto(id: string, vinculoComprobado = false) {
  const g = gastosStore.gastos.find((x) => x.id === id);
  if (!g) return;
  if (!vinculoComprobado && bloqueadoHastaComprobarDeuda(g, () => editarGasto(id, true))) return;
  gastoForm.value = {
    editId: g.id,
    fecha: g.fecha ? fechaLocal(g.fecha) : hoyLocal(),
    categoria: g.categoria || '',
    concepto: g.concepto || '',
    monto: String(g.monto || ''),
    nota: g.nota || '',
    metodoPago: g.metodoPago || 'efectivo',
    // E7 (FIX-A): un gasto viejo con método no efectivo y saleDeCaja true
    // (dato inconsistente anterior al arreglo) se edita con saleDeCaja
    // apagado. Un gasto viejo en efectivo pagado fuera de caja
    // (saleDeCaja false) lo conserva: editarlo no lo mete en caja.
    saleDeCaja: g.saleDeCaja !== false && (g.metodoPago || 'efectivo') === 'efectivo',
  };
  deBolsillo.value = !!g.aporteId;
  panelSinCaja.value = null;
  motivoCorreccion.value = 'Error al teclear';
  window.scrollTo(0, 0);
}

/** Repetir gasto (2026-12-22): precarga el formulario editable con los
 *  datos del gasto elegido, fecha de hoy y sin editId: al registrar se
 *  crea un gasto nuevo por la misma escritura de siempre. */
function repetirGasto(id: string, vinculoComprobado = false) {
  const g = gastosStore.gastos.find((x) => x.id === id);
  if (!g) return;
  if (!vinculoComprobado && bloqueadoHastaComprobarDeuda(g, () => repetirGasto(id, true))) return;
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
  // Conversión silenciosa antes: un gasto viejo no efectivo (o pagado
  // fuera de caja) al repetirlo pasa a efectivo y sale de caja, porque
  // los gastos nuevos son solo en efectivo. Se avisa para que no
  // descuadre la caja sin que el usuario lo sepa.
  deBolsillo.value = false;
  panelSinCaja.value = null;
  if (g.aporteId) {
    toastMsg(
      'El gasto original se pagó con fondos personales; al repetirlo se pagará desde la caja. Si también se pagará con fondos personales, selecciona «Pagado con fondos personales» antes de registrar.',
      TOAST.WARN
    );
  } else if ((g.metodoPago || 'efectivo') !== 'efectivo' || g.saleDeCaja === false) {
    toastMsg(
      'El gasto original no salió de caja en efectivo; al repetirlo quedará en efectivo y sí saldrá de caja. Revísalo antes de registrar.',
      TOAST.WARN
    );
  }
  window.scrollTo(0, 0);
}

function eliminarGasto(id: string, vinculoComprobado = false) {
  const g = gastosStore.gastos.find((x) => x.id === id);
  if (!g) return;
  if (!vinculoComprobado && bloqueadoHastaComprobarDeuda(g, () => eliminarGasto(id, true))) return;
  // E3 (lote C2): borrar un gasto de un período cerrado también es
  // reescribir historia cerrada (los grupos cerrados ni ofrecen el botón).
  try {
    gastosStore.assertFechaEnPeriodo(g.fecha);
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo borrar el gasto' });
    return;
  }
  // Destructiva (borra el gasto y su movimiento de caja): requiere PIN
  ui.pedirPin(() => {
    ui.confirmar({
      titulo: 'Eliminar gasto',
      tono: 'bad',
      msg: 'Eliminar "' + g.concepto + '" por ' + fmt(g.monto) + '?',
      onOk: async () => {
        await db.transaction('rw', [db.gastos, db.movCaja, db.capital, db.cambios, db.pasivos], async () => {
          await assertGastoNoVinculadoPasivo(id);
          const fresco = await db.gastos.get(id);
          await db.gastos.delete(id);
          const movId = fresco?.movId || g.movId;
          if (movId) await db.movCaja.delete(movId);
          // Bolsillo: el aporte vinculado muere con el gasto, sin
          // dejar capital huérfano.
          if (fresco?.aporteId) await db.capital.delete(fresco.aporteId);
        });
        // Solo los asientos del gasto y de su espejo (P2-B, 4.4). El movId
        // va como pista: el gasto ya no existe y sin él la incremental no
        // sabría qué espejo deja de serlo.
        await recargarStoresRefs(
          [
            { tabla: 'gastos' as const, id, movId: g.movId ?? undefined },
            ...(g.movId ? [{ tabla: 'movCaja' as const, id: g.movId }] : []),
            ...(g.aporteId ? [{ tabla: 'capital' as const, id: g.aporteId }] : []),
          ],
          'gastos',
          'movCaja',
          'capital',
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
