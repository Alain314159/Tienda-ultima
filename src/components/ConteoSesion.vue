<template>
  <div class="conteo">
    <!-- EMPEZAR / REANUDAR -->
    <div v-if="fase === 'inicio'" class="card">
      <h2 class="card-title"><icon name="package" :size="18" color="var(--pri-txt)"></icon> Contar mercancía</h2>
      <template v-if="!borrador">
        <p class="conteo-texto">
          <icon name="package" :size="15"></icon> {{ totalActivos }} con existencia, uno a uno. Pausa cuando quieras:
          queda guardado.
        </p>
        <button type="button" class="btn pri" :disabled="cargando || totalActivos === 0" @click="empezar">
          <icon name="check" :size="15"></icon> Contar
        </button>
        <p v-if="totalActivos === 0" class="det">Nada con existencia para contar.</p>
      </template>
      <template v-else>
        <p class="conteo-texto">Conteo a medias: {{ progreso.contados }}/{{ progreso.total }}.</p>
        <div class="conteo-barra" role="progressbar" :aria-valuenow="progreso.contados" :aria-valuemax="progreso.total">
          <div class="conteo-barra-relleno" :style="{ width: porcentaje + '%' }"></div>
        </div>
        <button type="button" class="btn pri" @click="seguir"><icon name="check" :size="15"></icon> Seguir</button>
        <button v-if="progreso.contados > 0" type="button" class="btn ghost" @click="irARevision">
          <icon name="check" :size="15"></icon> Revisar
        </button>
        <button type="button" class="btn ghost" @click="pedirDescartar">Descartar</button>
      </template>
      <button type="button" class="btn ghost" @click="emit('cerrar')">Cerrar</button>
    </div>

    <!-- CONTAR, CIEGO POR DEFECTO -->
    <template v-else-if="fase === 'contando' && borrador">
      <div class="card">
        <div class="conteo-cabecera">
          <h2 class="card-title"><icon name="package" :size="18" color="var(--pri-txt)"></icon> Contando</h2>
          <span class="badge ok">{{ progreso.contados }}/{{ progreso.total }}</span>
        </div>
        <div class="conteo-barra" role="progressbar" :aria-valuenow="progreso.contados" :aria-valuemax="progreso.total">
          <div class="conteo-barra-relleno" :style="{ width: porcentaje + '%' }"></div>
        </div>

        <template v-if="productoActual">
          <div class="conteo-tarjeta">
            <div class="conteo-posicion">{{ posicionActual }} de {{ progreso.total }}</div>
            <div class="conteo-nombre">{{ productoActual.nombre }}</div>
            <div class="conteo-chips">
              <span v-if="productoActual.unidad" class="badge">{{ productoActual.unidad }}</span>
              <span v-if="productoActual.porPeso" class="badge">por peso</span>
              <span v-if="sinExistenciaActual" class="badge low">Agotado en app</span>
              <span v-if="entradaActual" class="badge ok">✓ {{ fmtCant(entradaActual.contado) }}</span>
            </div>
            <label class="fld-label" for="conteo-contado">Físico</label>
            <input
              id="conteo-contado"
              v-model="textoContado"
              class="conteo-input"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              placeholder="0"
              @keyup.enter="siguiente"
            />
            <label class="conteo-ver-esperado">
              <input v-model="verEsperado" type="checkbox" />
              Ver esperado
            </label>
            <p v-if="verEsperado" class="det">Esperado: {{ fmtCant(esperadoActual) }}.</p>
            <div class="grid2">
              <button
                type="button"
                class="btn pri"
                :disabled="guardando || textoContado.trim() === ''"
                @click="siguiente"
              >
                {{ guardando ? 'Guardando…' : 'Siguiente →' }}
              </button>
              <button type="button" class="btn ghost" :disabled="guardando" @click="saltar">Saltar</button>
            </div>
          </div>
        </template>
        <p v-else class="conteo-texto">Lista terminada.</p>

        <div class="grid2">
          <button v-if="progreso.contados > 0" type="button" class="btn ok" @click="irARevision">
            <icon name="check" :size="15"></icon> Revisar
          </button>
          <button type="button" class="btn ghost" @click="emit('cerrar')">Pausar</button>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title"><icon name="list" :size="16"></icon> Lista</h3>
        <div class="search">
          <label class="sr-only" for="conteo-busq">Buscar un producto del conteo</label>
          <input
            id="conteo-busq"
            v-model="busq"
            type="text"
            placeholder="Buscar..."
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>

        <template v-for="fila in listaVisible" :key="fila.id">
          <div v-if="fila.primeroSinExistencia" class="conteo-grupo">Sin existencia según la app</div>
          <div class="item conteo-fila" :class="{ 'conteo-fila-actual': fila.id === actualId }">
            <button type="button" class="conteo-fila-nombre" @click="irA(fila.id)">
              <span>{{ fila.nombre }}</span>
              <span v-if="fila.entrada" class="badge ok">✓ {{ fmtCant(fila.entrada.contado) }}</span>
              <span v-else-if="fila.saltado" class="badge low">Saltado</span>
              <span v-else class="badge">Pendiente</span>
            </button>
            <span class="conteo-orden">
              <button
                type="button"
                class="btn ghost conteo-orden-btn"
                :aria-label="'Subir ' + fila.nombre + ' en el orden del conteo'"
                @click="mover(fila.id, -1)"
              >
                ↑
              </button>
              <button
                type="button"
                class="btn ghost conteo-orden-btn"
                :aria-label="'Bajar ' + fila.nombre + ' en el orden del conteo'"
                @click="mover(fila.id, 1)"
              >
                ↓
              </button>
            </span>
          </div>
        </template>
        <div v-if="listaVisible.length === 0" class="empty">Sin coincidencias</div>
      </div>
    </template>

    <!-- REVISIÓN -->
    <div v-else-if="fase === 'revision' && borrador && revision" class="card">
      <h2 class="card-title"><icon name="package" :size="18" color="var(--pri-txt)"></icon> Revisión del conteo</h2>
      <p class="conteo-titular">
        Faltan {{ fmtCant(revision.faltanUnidades) }} (vale {{ fmt(revision.valorFaltante) }}) · Sobran
        {{ fmtCant(revision.sobranUnidades) }} (vale {{ fmt(revision.valorSobrante) }})
      </p>
      <p v-if="revision.cuadrados > 0" class="det">
        {{ revision.cuadrados }} {{ revision.cuadrados === 1 ? 'producto cuadra' : 'productos cuadran' }}: no se les
        toca nada.
      </p>
      <p v-if="periodoCambiado" class="conteo-aviso">
        Empezaste este conteo en el período anterior. Si lo aplicas ahora, las diferencias caen en el período de ahora.
      </p>

      <div v-for="fila in filasRevision" :key="fila.productoId" class="conteo-revision-fila" :class="claseFila(fila)">
        <div class="conteo-revision-texto">
          <b>{{ fila.nombre }}:</b> la app esperaba {{ fmtCant(fila.esperado ?? 0) }}, contaste
          {{ fmtCant(fila.contado ?? 0) }},
          <template v-if="fila.diferencia < 0">faltan {{ fmtCant(Math.abs(fila.diferencia)) }}</template>
          <template v-else-if="fila.diferencia > 0">sobran {{ fmtCant(fila.diferencia) }}</template>
          <template v-else>cuadra</template>
          <span v-if="fila.unidad"> {{ fila.unidad }}</span>
        </div>
        <p v-if="fila.estado === 'cambiado'" class="conteo-aviso">
          Esto cambió desde que lo contaste. Ahora la app dice {{ fmtCant(fila.stockActual)
          }}<span v-if="fila.unidad"> {{ fila.unidad }}</span
          >: recontarlo antes de aplicar, para no descontar dos veces.
        </p>
        <p v-else-if="fila.estado === 'diferencia' && fila.stockActual !== fila.esperado" class="det">
          Ahora la app dice {{ fmtCant(fila.stockActual) }}<span v-if="fila.unidad"> {{ fila.unidad }}</span> (se vendió
          o entró mercancía después de contar): la diferencia se aplica sobre eso.
        </p>
        <p v-else-if="fila.desproporcionada" class="conteo-aviso">Revisa este: es mucha diferencia.</p>
        <p v-if="fila.diferencia < 0 && fila.estado === 'diferencia'" class="det">
          Pérdida de {{ fmt(fila.valorFaltante ?? 0) }}, valorado a lo que costó lo más viejo; es una cuenta aproximada.
        </p>
        <template v-if="fila.diferencia > 0 && fila.estado === 'diferencia'">
          <label class="fld-label" :for="'conteo-costo-' + fila.productoId"> Costo por unidad de lo que sobró </label>
          <div class="grid2">
            <input
              :id="'conteo-costo-' + fila.productoId"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              :value="fila.sinCosto ? '' : (fila.costoUnitario ?? '')"
              :disabled="fila.sinCosto"
              placeholder="Costo por unidad"
              @change="cambiarCosto(fila, $event)"
            />
            <button type="button" class="btn ghost" :aria-pressed="fila.sinCosto" @click="alternarSinCosto(fila)">
              {{ fila.sinCosto ? 'Con costo' : 'Sin costo' }}
            </button>
          </div>
          <p v-if="fila.sinCosto" class="det">Sin costo: al venderlo, todo contará como ganancia.</p>
          <p v-else-if="fila.costoUnitario === null" class="det">
            Escribe el costo por unidad, o toca «Sin costo». Vacío no vale cero.
          </p>
          <p class="det">Lo que sobra no cuenta como ganancia hasta que se vende.</p>
        </template>
        <div class="grid2">
          <div>
            <label class="fld-label" :for="'conteo-motivo-' + fila.productoId">Motivo</label>
            <select :id="'conteo-motivo-' + fila.productoId" :value="fila.motivo" @change="cambiarMotivo(fila, $event)">
              <option v-if="fila.diferencia < 0" value="faltante-conteo">Faltó al contar</option>
              <option v-if="fila.diferencia > 0" value="sobrante-conteo">Sobró al contar</option>
              <option v-if="fila.diferencia < 0" value="merma">Merma / Daño</option>
              <option v-if="fila.diferencia < 0" value="robo">Robo / Pérdida</option>
              <option value="error">Error de registro</option>
            </select>
          </div>
          <button type="button" class="btn ghost conteo-recontar" @click="irA(fila.productoId, true)">Recontar</button>
        </div>
        <p class="det">El motivo es solo para leerlo después; no cambia el dinero.</p>
      </div>

      <div v-if="filasYaAplicadas.length" class="conteo-aplicados">
        <h3 class="card-title">Ya aplicados en este conteo</h3>
        <div v-for="fila in filasYaAplicadas" :key="fila.productoId" class="item">
          <div class="info">
            <div class="nm">{{ fila.nombre }}</div>
            <div class="det">
              La app esperaba {{ fmtCant(fila.esperado ?? 0) }}, se contaron {{ fmtCant(fila.contado ?? 0) }}
            </div>
          </div>
          <button type="button" class="btn ghost conteo-corregir" @click="abrirCorregirDeFila(fila)">Corregir</button>
        </div>
      </div>

      <p v-if="revision.sinContar > 0" class="det">Sin contar: {{ revision.sinContar }}. No se les toca nada.</p>

      <!-- Buscar cualquier producto, también agotado (Alain
           2026-12-27): físico encima entra a diferencias. -->
      <button type="button" class="btn ghost" :aria-expanded="buscarAbierto" @click="buscarAbierto = !buscarAbierto">
        <icon name="search" :size="15"></icon> Buscar producto
      </button>
      <div v-if="buscarAbierto" class="conteo-buscar">
        <div class="search">
          <label class="sr-only" for="conteo-buscar-rev">Buscar producto</label>
          <input
            id="conteo-buscar-rev"
            v-model="busqRevision"
            type="text"
            placeholder="Buscar (también agotados)..."
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>
        <div v-for="p in resultadosRevision" :key="p.id" class="item conteo-fila">
          <span class="conteo-fila-nombre">
            <span>{{ p.nombre }}</span>
            <span v-if="(lotesStore.stockMap[p.id] ?? 0) <= EPSILON_STOCK" class="badge low">Agotado</span>
            <span v-else class="badge">{{ fmtCant(lotesStore.stockMap[p.id] ?? 0) }} en app</span>
          </span>
          <input
            v-model="fisicoRevision[p.id]"
            class="conteo-fisico"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            placeholder="Físico"
            :aria-label="'Cuánto hay físico de ' + p.nombre"
            @keyup.enter="anadirRevision(p.id)"
          />
          <button
            type="button"
            class="hist-icon-btn"
            title="Añadir"
            :aria-label="'Añadir ' + p.nombre + ' a diferencias'"
            :disabled="guardando || !(fisicoRevision[p.id] || '').trim()"
            @click="anadirRevision(p.id)"
          >
            <icon name="plus" :size="16"></icon>
          </button>
        </div>
        <div v-if="busqRevision.trim() && !resultadosRevision.length" class="empty">Sin coincidencias</div>
      </div>
      <button type="button" class="btn pri" :disabled="aplicando || revision.faltaCosto > 0" @click="pedirAplicar">
        {{ aplicando ? 'Aplicando…' : 'Aplicar el conteo' }}
      </button>
      <p v-if="revision.faltaCosto > 0" class="det">
        Falta decidir el costo de {{ revision.faltaCosto }}
        {{ revision.faltaCosto === 1 ? 'sobrante' : 'sobrantes' }} antes de aplicar.
      </p>
      <div class="grid2">
        <button type="button" class="btn ghost" @click="seguir"><icon name="check" :size="15"></icon> Seguir</button>
        <button type="button" class="btn ghost" @click="pedirDescartar">Descartar</button>
      </div>
    </div>

    <!-- RESUMEN TRAS APLICAR -->
    <div v-else-if="fase === 'resumen'" class="card">
      <h2 class="card-title"><icon name="check" :size="18" color="var(--ok-txt)"></icon> Conteo aplicado</h2>
      <p class="conteo-titular">
        Conteo aplicado: faltaron {{ fmtCant(resumenAplicado?.faltanUnidades ?? 0) }}, sobraron
        {{ fmtCant(resumenAplicado?.sobranUnidades ?? 0) }}.
      </p>
      <p class="det">
        Pérdida de lo que faltó: {{ fmt(resumenAplicado?.valorFaltante ?? 0) }} · Valor de lo que sobró:
        {{ fmt(resumenAplicado?.valorSobrante ?? 0) }} (no es ganancia hasta venderlo).
      </p>
      <div v-for="fila in resumenAplicado?.filas || []" :key="fila.ajuste.id" class="item">
        <div class="info">
          <div class="nm">{{ fila.ajuste.productoNombre }}</div>
          <div class="det">
            La app esperaba {{ fmtCant(fila.ajuste.esperado ?? 0) }}, se contaron
            {{ fmtCant(fila.ajuste.contado ?? 0) }} ·
            {{
              fila.cantidad < 0
                ? 'faltaron ' + fmtCant(Math.abs(fila.cantidad))
                : fila.cantidad > 0
                  ? 'sobraron ' + fmtCant(fila.cantidad)
                  : 'anulado'
            }}
            · {{ fmt(fila.valor) }}
          </div>
          <div v-for="c in fila.ajuste.correcciones || []" :key="c.id" class="det">
            Corregido el {{ fmtFecha(c.fecha) }} · {{ c.motivo }}
          </div>
        </div>
        <button type="button" class="btn ghost conteo-corregir" @click="abrirCorregir(fila.ajuste)">Corregir</button>
      </div>
      <template v-if="resultado && resultado.bloqueados.length">
        <h3 class="card-title">Quedan por resolver</h3>
        <div v-for="b in resultado.bloqueados" :key="b.productoId" class="item">
          <div class="info">
            <div class="nm">{{ b.nombre }}</div>
            <div class="det">{{ b.mensaje }}</div>
          </div>
          <button type="button" class="btn ghost conteo-corregir" @click="irA(b.productoId, true)">Recontar</button>
        </div>
      </template>
      <button v-if="borrador && borrador.orden.length" type="button" class="btn pri" @click="seguir">
        Seguir con los que quedan
      </button>
      <button type="button" class="btn ghost" @click="emit('cerrar')">Cerrar</button>
    </div>

    <CorregirRegistroModal
      v-model:abierto="modalCorregirAbierto"
      :clave="seleccionado?.id || ''"
      titulo="Corregir ajuste del conteo"
      :contexto="contextoCorregir"
      etiqueta-valor="Cantidad correcta"
      :valor-actual="efectivoSeleccionado.cantidad"
      con-signo
      etiqueta-quitar="Quitar (merma)"
      etiqueta-anadir="Añadir (sobrante)"
      :costo-unitario-actual="costoSeleccionado"
      etiqueta-costo="Costo por unidad"
      motivo-extra="Conteo equivocado"
      texto-anular="Anular este ajuste"
      :valor-anulado="0"
      texto-valor-invalido="Escribe la cantidad correcta, 0 o más."
      :resumen="resumenCorregir"
      :bloqueo="bloqueoCorregir"
      :guardar="guardarCorregir"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * Sesión de conteo físico guiado (frente 44): tarjeta ciega uno a
 * uno, marca de contados, orden de anaquel aprendido local, revisión
 * de diferencias con costo del sobrante visible por fila y aplicar
 * idempotente por producto. La lógica vive en services/conteo; aquí
 * solo la superficie. Aplicar pide confirmación en una frase y el
 * PIN si está activo; corregir un ajuste del conteo usa el diálogo
 * compartido (rastro + PIN al guardar), igual que en el historial.
 */
import { ref, computed, onMounted } from 'vue';
import { mostrarError } from '../utils/errorClaro';
import { q, parsearNumeroTexto, EPSILON_STOCK } from '../utils/numero';
import { fmt, fmtCant, fmtFecha } from '../utils/formato';
import { contienePlegado } from '../utils/texto';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useAjustesStore, efectivoAjuste, costoUnitarioAjuste } from '../stores/useAjustesStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import CorregirRegistroModal from './CorregirRegistroModal.vue';
import {
  aplicarConteo,
  actualizarEntradaRevision,
  crearBorradorConteo,
  descartarBorradorConteo,
  guardarBorradorConteo,
  idAjusteConteo,
  incorporarProductosNuevos,
  leerBorradorConteo,
  leerDatosConteo,
  leerOrdenAnaquel,
  marcarSaltado,
  moverEnOrdenConteo,
  progresoConteo,
  registrarContado,
  resumenConteoAplicado,
  revisarConteo,
  siguientePendiente,
  type BorradorConteo,
  type FilaRevisionConteo,
  type ResultadoAplicarConteo,
  type ResumenConteoAplicado,
  type RevisionConteo,
} from '../services/conteo';
import type { Ajuste, DatosCorreccionRegistro } from '../types';

defineOptions({ name: 'ConteoSesion' });

const props = defineProps<{ abrirContando?: boolean }>();
const emit = defineEmits<{ cerrar: []; actualizado: [] }>();

const ui = useUIStore();
const configStore = useConfigStore();
const productosStore = useProductosStore();
const lotesStore = useLotesStore();
const ajustesStore = useAjustesStore();

const cargando = ref(true);
const borrador = ref<BorradorConteo | null>(null);
const fase = ref<'inicio' | 'contando' | 'revision' | 'resumen'>('inicio');
const actualId = ref<string | null>(null);
const textoContado = ref('');
const verEsperado = ref(false);
const busq = ref('');
const buscarAbierto = ref(false);
const busqRevision = ref('');
const fisicoRevision = ref<Record<string, string>>({});
const resultadosRevision = computed(() => {
  const texto = busqRevision.value.trim();
  if (!texto) return [];
  return productosStore.productos.filter((p) => !p.archivado && contienePlegado(p.nombre, texto)).slice(0, 8);
});

const guardando = ref(false);
async function anadirRevision(productoId: string) {
  if (!borrador.value || guardando.value) return;
  const contado = parsearNumeroTexto(fisicoRevision.value[productoId] || '', false);
  if (!Number.isFinite(contado) || contado < 0) {
    toastMsg('Escribe cuánto hay físico, 0 o más.', TOAST.BAD);
    return;
  }
  guardando.value = true;
  try {
    await registrarContado(borrador.value, productoId, contado);
    fisicoRevision.value[productoId] = '';
    emit('actualizado');
    await cargarRevision();
    toastMsg('Añadido a diferencias');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo añadir al conteo' });
  } finally {
    guardando.value = false;
  }
}

const aplicando = ref(false);
const revision = ref<RevisionConteo | null>(null);
const resultado = ref<ResultadoAplicarConteo | null>(null);
const resumenAplicado = ref<ResumenConteoAplicado | null>(null);
const sesionAplicadaId = ref('');

const totalActivos = computed(
  () => productosStore.productos.filter((p) => !p.archivado && (lotesStore.stockMap[p.id] ?? 0) > EPSILON_STOCK).length
);
const progreso = computed(() =>
  borrador.value ? progresoConteo(borrador.value) : { total: 0, contados: 0, pendientes: 0 }
);
const porcentaje = computed(() =>
  progreso.value.total > 0 ? Math.round((progreso.value.contados / progreso.value.total) * 100) : 0
);
const productoActual = computed(() =>
  actualId.value ? productosStore.productos.find((p) => p.id === actualId.value) : undefined
);
const entradaActual = computed(() =>
  borrador.value && actualId.value ? borrador.value.entradas[actualId.value] : undefined
);
const posicionActual = computed(() =>
  borrador.value && actualId.value ? borrador.value.orden.indexOf(actualId.value) + 1 : 0
);
const esperadoActual = computed(() =>
  entradaActual.value ? entradaActual.value.esperado : actualId.value ? productosStore.stock(actualId.value) : 0
);
const sinExistenciaActual = computed(() => esperadoActual.value <= EPSILON_STOCK);
const periodoCambiado = computed(
  () =>
    !!borrador.value?.periodoInicioAlEmpezar &&
    !!configStore.periodoInicio &&
    borrador.value.periodoInicioAlEmpezar !== configStore.periodoInicio
);

const listaVisible = computed(() => {
  if (!borrador.value) return [];
  let yaGrupoSin = false;
  return borrador.value.orden
    .map((id) => {
      const producto = productosStore.productos.find((p) => p.id === id);
      const entrada = borrador.value?.entradas[id];
      const stock = entrada ? entrada.esperado : (lotesStore.stockMap[id] ?? 0);
      const sinExistencia = stock <= EPSILON_STOCK;
      const primeroSinExistencia = sinExistencia && !yaGrupoSin;
      if (sinExistencia) yaGrupoSin = true;
      return {
        id,
        nombre: producto?.nombre || entrada?.nombre || id,
        entrada,
        saltado: borrador.value?.saltados.includes(id) === true,
        primeroSinExistencia,
      };
    })
    .filter((fila) => fila.entrada || (lotesStore.stockMap[fila.id] ?? 0) > EPSILON_STOCK)
    .filter((fila) => !busq.value.trim() || contienePlegado(fila.nombre, busq.value));
});

const filasRevision = computed(() =>
  (revision.value?.filas || []).filter((f) => f.estado === 'diferencia' || f.estado === 'cambiado')
);
const filasYaAplicadas = computed(() => (revision.value?.filas || []).filter((f) => f.estado === 'ya-aplicado'));

function claseFila(fila: FilaRevisionConteo): string {
  if (fila.estado === 'cambiado') return 'conteo-fila-cambiado';
  return fila.diferencia < 0 ? 'conteo-fila-faltante' : 'conteo-fila-sobrante';
}

onMounted(async () => {
  try {
    await Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes(), ajustesStore.asegurarAjustes()]);
    borrador.value = await leerBorradorConteo();
    if (borrador.value) {
      await incorporarProductosNuevos(borrador.value, productosStore.productos, lotesStore.lotes);
      if (props.abrirContando) seguir();
    }
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo abrir el conteo' });
  } finally {
    cargando.value = false;
  }
});

async function empezar() {
  try {
    const ordenGuardado = await leerOrdenAnaquel();
    borrador.value = crearBorradorConteo({
      productos: productosStore.productos,
      lotes: lotesStore.lotes,
      periodoInicio: configStore.periodoInicio,
      ordenGuardado,
    });
    await guardarBorradorConteo(borrador.value);
    emit('actualizado');
    seguir();
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo empezar el conteo' });
  }
}

function seguir() {
  if (!borrador.value) return;
  const siguienteId = siguientePendiente(borrador.value) ?? borrador.value.orden[0] ?? null;
  if (siguienteId) irA(siguienteId);
  else void irARevision();
}

function irA(productoId: string, recontar = false) {
  actualId.value = productoId;
  const entrada = borrador.value?.entradas[productoId];
  textoContado.value = !recontar && entrada ? String(entrada.contado) : '';
  fase.value = 'contando';
}

async function siguiente() {
  if (!borrador.value || !actualId.value || guardando.value) return;
  const contado = parsearNumeroTexto(textoContado.value, false);
  if (!Number.isFinite(contado) || contado < 0) {
    toastMsg('Escribe cuántos hay de verdad, 0 o más.', TOAST.BAD);
    return;
  }
  guardando.value = true;
  try {
    await registrarContado(borrador.value, actualId.value, contado);
    emit('actualizado');
    const siguienteId = siguientePendiente(borrador.value);
    if (siguienteId) irA(siguienteId);
    else await irARevision();
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo guardar lo contado' });
  } finally {
    guardando.value = false;
  }
}

async function saltar() {
  if (!borrador.value || !actualId.value || guardando.value) return;
  guardando.value = true;
  try {
    await marcarSaltado(borrador.value, actualId.value);
    const siguienteId = siguientePendiente(borrador.value);
    if (siguienteId && siguienteId !== actualId.value) irA(siguienteId);
    else await irARevision();
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo saltar el producto' });
  } finally {
    guardando.value = false;
  }
}

async function mover(productoId: string, direccion: -1 | 1) {
  if (!borrador.value) return;
  try {
    await moverEnOrdenConteo(borrador.value, productoId, direccion);
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo guardar el orden' });
  }
}

async function cargarRevision() {
  if (!borrador.value) return;
  const datos = await leerDatosConteo();
  revision.value = revisarConteo(borrador.value, datos);
}

async function irARevision() {
  try {
    await cargarRevision();
    fase.value = 'revision';
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo revisar el conteo' });
  }
}

async function cambiarCosto(fila: FilaRevisionConteo, evento: Event) {
  if (!borrador.value) return;
  const texto = (evento.target as HTMLInputElement).value;
  const costo = texto.trim() === '' ? null : parsearNumeroTexto(texto, true);
  if (costo !== null && (!Number.isFinite(costo) || costo < 0)) {
    toastMsg('Costo inválido: escribe 0 o más, o toca «Sin costo».', TOAST.BAD);
    await cargarRevision();
    return;
  }
  await actualizarEntradaRevision(borrador.value, fila.productoId, { costoUnitario: costo, sinCosto: false });
  await cargarRevision();
}

async function alternarSinCosto(fila: FilaRevisionConteo) {
  if (!borrador.value) return;
  await actualizarEntradaRevision(borrador.value, fila.productoId, {
    sinCosto: !fila.sinCosto,
    costoUnitario: fila.sinCosto ? fila.costoUnitario : null,
  });
  await cargarRevision();
}

async function cambiarMotivo(fila: FilaRevisionConteo, evento: Event) {
  if (!borrador.value) return;
  await actualizarEntradaRevision(borrador.value, fila.productoId, {
    motivo: (evento.target as HTMLSelectElement).value,
  });
  await cargarRevision();
}

function pedirDescartar() {
  ui.confirmar({
    titulo: 'Descartar el conteo',
    tono: 'bad',
    msg: 'Se borra lo contado en esta sesión. Lo ya aplicado no se toca. ¿Descartar el conteo?',
    textoOk: 'Descartar',
    onOk: () => void descartar(),
  });
}

async function descartar() {
  try {
    await descartarBorradorConteo();
    borrador.value = null;
    revision.value = null;
    actualId.value = null;
    fase.value = 'inicio';
    emit('actualizado');
    toastMsg('Conteo descartado');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo descartar el conteo' });
  }
}

function pedirAplicar() {
  if (!borrador.value || !revision.value || aplicando.value) return;
  const r = revision.value;
  const frase =
    'Se aplicarán los ajustes de las diferencias: faltan ' +
    fmtCant(r.faltanUnidades) +
    ' (vale ' +
    fmt(r.valorFaltante) +
    ') y sobran ' +
    fmtCant(r.sobranUnidades) +
    ' (vale ' +
    fmt(r.valorSobrante) +
    ').' +
    (r.cambiados > 0 ? ' Los que cambiaron desde que los contaste quedan para recontar.' : '') +
    (r.sinContar > 0 ? ' Sin contar: ' + r.sinContar + ', no se les toca nada.' : '');
  if (periodoCambiado.value) {
    ui.confirmar({
      titulo: 'Aplicar en este período',
      tono: 'warn',
      msg:
        'Empezaste este conteo en el período anterior. Si lo aplicas ahora, las diferencias caen en el período de ahora. ' +
        frase,
      textoOk: 'Aplicar en este período',
      textoExtra: 'Descartar el conteo',
      onExtra: () => void descartar(),
      onOk: () => pedirPinAplicar(),
    });
    return;
  }
  ui.confirmar({
    titulo: 'Aplicar el conteo',
    tono: 'warn',
    msg: frase + ' ¿Aplicar el conteo?',
    textoOk: 'Aplicar el conteo',
    onOk: () => pedirPinAplicar(),
  });
}

function pedirPinAplicar() {
  ui.pedirPin(() => void ejecutarAplicar(), { msg: 'Ingresa tu PIN para aplicar el conteo' });
}

async function ejecutarAplicar() {
  if (!borrador.value || aplicando.value) return;
  aplicando.value = true;
  try {
    sesionAplicadaId.value = borrador.value.sesionId;
    resultado.value = await aplicarConteo(borrador.value, ajustesStore.registrarAjuste, {
      confirmadoPeriodoActual: periodoCambiado.value,
    });
    await Promise.all([ajustesStore.cargarAjustes(), lotesStore.cargarLotes()]);
    resumenAplicado.value = await resumenConteoAplicado(sesionAplicadaId.value);
    fase.value = 'resumen';
    emit('actualizado');
    toastMsg('Conteo aplicado');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo aplicar el conteo' });
    await cargarRevision().catch(() => undefined);
  } finally {
    aplicando.value = false;
  }
}

// ===== CORREGIR UN AJUSTE DEL CONTEO (rastro existente) =====
const seleccionado = ref<Ajuste | null>(null);
const modalCorregirAbierto = ref(false);

function abrirCorregir(ajuste: Ajuste) {
  seleccionado.value = ajuste;
  modalCorregirAbierto.value = true;
}

function abrirCorregirDeFila(fila: FilaRevisionConteo) {
  if (!borrador.value) return;
  const ajuste = ajustesStore.ajustes.find((a) => a.id === idAjusteConteo(borrador.value!.sesionId, fila.productoId));
  if (ajuste) abrirCorregir(ajuste);
  else toastMsg('Ese ajuste aún no está en el historial. Revisa de nuevo en un momento.', TOAST.BAD);
}

const efectivoSeleccionado = computed(() =>
  seleccionado.value
    ? efectivoAjuste(seleccionado.value, ajustesStore.ajustes, lotesStore.lotes)
    : { cantidad: 0, valor: 0 }
);
const costoSeleccionado = computed(() =>
  seleccionado.value ? costoUnitarioAjuste(seleccionado.value, ajustesStore.ajustes, lotesStore.lotes) : null
);
const contextoCorregir = computed(() => {
  const a = seleccionado.value;
  if (!a) return '';
  const ef = efectivoSeleccionado.value;
  const registrado =
    ef.cantidad < 0
      ? 'quitar ' + fmtCant(Math.abs(ef.cantidad))
      : ef.cantidad > 0
        ? 'añadir ' + fmtCant(ef.cantidad)
        : 'anulado';
  return (
    a.productoNombre +
    ' · conteo: la app esperaba ' +
    fmtCant(a.esperado ?? 0) +
    ', se contaron ' +
    fmtCant(a.contado ?? 0) +
    ' · registrado ' +
    registrado
  );
});

function resumenCorregir(valor: number, anulando: boolean): string {
  const a = seleccionado.value;
  if (!a) return '';
  const antes = efectivoSeleccionado.value;
  const stockAhora = productosStore.stock(a.productoId);
  const stockQuedara = q(stockAhora + (valor - antes.cantidad));
  const existencia =
    'la existencia de ' +
    a.productoNombre +
    ' quedará en ' +
    fmtCant(stockQuedara) +
    ' (ahora ' +
    fmtCant(stockAhora) +
    ')';
  if (anulando || valor === 0) return 'El ajuste quedará anulado: ' + existencia + '. Queda rastro de la corrección.';
  return (
    'La existencia de ' +
    a.productoNombre +
    ' quedará en ' +
    fmtCant(stockQuedara) +
    ' (ahora ' +
    fmtCant(stockAhora) +
    '). Queda rastro de la corrección.'
  );
}

function bloqueoCorregir(valor: number): string | null {
  const a = seleccionado.value;
  if (!a) return null;
  const antes = efectivoSeleccionado.value;
  const delta = q(valor - antes.cantidad);
  const quedan = productosStore.stock(a.productoId);
  if (delta < 0 && Math.abs(delta) > quedan + 1e-9) {
    return (
      'Solo quedan ' +
      fmtCant(Math.max(0, quedan)) +
      ' en existencia de ' +
      a.productoNombre +
      ' y esta corrección quitaría ' +
      fmtCant(Math.abs(delta)) +
      '. Si parte ya se vendió, corrige menos o revisa la existencia primero.'
    );
  }
  return null;
}

async function guardarCorregir(datos: DatosCorreccionRegistro): Promise<void> {
  const a = seleccionado.value;
  if (!a) throw new Error('Ese ajuste ya no existe. Revisa el historial e inténtalo de nuevo.');
  const r = await ajustesStore.corregirAjuste(a.id, datos.valor, datos.costoUnitario, datos.motivo);
  toastMsg(
    r.sinCambio
      ? 'Es el mismo valor: no hay nada que corregir'
      : 'Ajuste corregido: la existencia de ' + a.productoNombre + ' quedó en ' + fmtCant(r.stockDespues)
  );
  await Promise.all([ajustesStore.cargarAjustes(), lotesStore.cargarLotes()]);
  const fresco = ajustesStore.ajustes.find((x) => x.id === a.id);
  if (fresco) seleccionado.value = fresco;
  if (sesionAplicadaId.value) resumenAplicado.value = await resumenConteoAplicado(sesionAplicadaId.value);
  if (fase.value === 'revision') await cargarRevision();
  emit('actualizado');
}
</script>

<style scoped>
.conteo-texto {
  font-size: 0.92rem;
  line-height: 1.35;
  margin: 0.3rem 0 0.5rem;
}

.conteo-cabecera {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.conteo-barra {
  height: 0.45rem;
  border-radius: 999px;
  background: var(--bg-2);
  overflow: hidden;
  margin: 0.3rem 0 0.5rem;
}

.conteo-barra-relleno {
  height: 100%;
  background: var(--pri);
  border-radius: 999px;
  transition: width 0.2s ease;
}

.conteo-tarjeta {
  border: 1px solid var(--bg-2);
  border-left: 4px solid var(--pri);
  border-radius: 12px;
  padding: 0.6rem 0.7rem;
  margin-bottom: 0.5rem;
  background: var(--card-2);
}

.conteo-posicion {
  color: var(--mut);
  font-weight: 700;
  font-size: 0.85rem;
}

.conteo-nombre {
  font-size: 1.25rem;
  font-weight: 800;
  line-height: 1.2;
  margin: 0.15rem 0 0.3rem;
  overflow-wrap: anywhere;
}

.conteo-chips {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
  margin-bottom: 0.35rem;
}

.conteo-input {
  font-size: 1.4rem;
  font-weight: 700;
  text-align: center;
  padding: 0.45rem 0.5rem;
}

.conteo-ver-esperado {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0.35rem 0;
  font-weight: 600;
}

.conteo-grupo {
  font-weight: 800;
  color: var(--warn-txt);
  margin: 0.7rem 0 0.3rem;
}

.conteo-fila {
  align-items: center;
  gap: 0.5rem;
}

.conteo-fila-actual {
  border-left: 4px solid var(--pri);
  padding-left: 0.5rem;
}

.conteo-fila-nombre {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  background: none;
  border: none;
  color: var(--txt);
  font: inherit;
  font-weight: 600;
  text-align: left;
  padding: 0.3rem 0;
  cursor: pointer;
  overflow-wrap: anywhere;
}

.conteo-orden {
  display: flex;
  gap: 0.3rem;
}

.conteo-orden-btn {
  width: auto;
  margin-bottom: 0;
  padding: 0.25rem 0.55rem;
}

.conteo-titular {
  font-size: 1rem;
  font-weight: 800;
  line-height: 1.4;
  margin: 0.5rem 0;
}

.conteo-aviso {
  color: var(--warn-txt);
  font-weight: 700;
  line-height: 1.4;
}

.conteo-revision-fila {
  border: 1px solid var(--bg-2);
  border-left: 4px solid var(--mut-2);
  border-radius: 12px;
  padding: 0.5rem 0.6rem;
  margin-bottom: 0.45rem;
  background: var(--card-2);
}

.conteo-fila-faltante {
  border-left-color: var(--bad);
}

.conteo-fila-sobrante {
  border-left-color: var(--pri);
}

.conteo-fila-cambiado {
  border-left-color: var(--warn);
}

.conteo-revision-texto {
  font-size: 0.92rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.conteo-recontar,
.conteo-corregir {
  width: auto;
  margin-bottom: 0;
  align-self: end;
  padding: 0.3rem 0.7rem;
  min-height: 36px;
}

.conteo-aplicados {
  margin: 0.7rem 0;
}

.conteo-buscar {
  margin: 0.4rem 0 0.6rem;
}

.conteo-fisico {
  width: 5.5rem;
  flex-shrink: 0;
  text-align: center;
  padding: 0.4rem 0.3rem;
}
</style>
