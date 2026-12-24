<script setup lang="ts">
/**
 * Versiones descartadas tras sincronizar (SyncWifi, fase 'listo', y «Nube y
 * cuenta»): las versiones más antiguas que perdieron contra el otro
 * teléfono o la nube, con la opción de volver a ponerlas. Restaurar una
 * versión es una escritura local: su entrada en `cambios` nace en la misma
 * transacción que la fila (P1-1), para que viaje.
 *
 * W-P1: el listado es paginado (antes solo las 30 últimas) y se comparte
 * entre el panel WiFi y «Nube y cuenta»: el padre carga las páginas con
 * `listarDescartesPagina` y aquí solo se muestran, con «Mostrar más».
 */
import { recargarTodoStores } from '../../stores/recarga';
import { toastMsg } from '../../utils/toast';
import { fmtUltimaSync } from '../../utils/formato';
import { restaurarDescarte, NOMBRES_TABLAS_DESCARTES } from '../../sync/descartes';
import type { Descarte } from '../../sync/tipos';
import type { RegistroSinSubir } from '../../sync/cuarentenaAcciones';

defineProps<{
  descartes: Descarte[];
  /** Quedan más páginas por cargar. */
  hayMas?: boolean;
  /** Descartes 'remoto-invalido' (no restaurables): se cuentan, no se listan. */
  invalidos?: number;
  /** Filas rechazadas por el servidor al subir (oleada 1, punto 1). */
  rechazadosServidor?: number;
  /** Clientes duplicados fusionados (oleada 1, punto 2). */
  fusionados?: number;
  /**
   * Registros que la nube rechazó y siguen sin subir, ya descritos.
   * Solo los pasa «Nube y sincronización»: resolverlos es cosa de la
   * nube, no del WiFi. Sin esta lista se conserva el conteo de antes.
   */
  sinSubir?: RegistroSinSubir[];
  /** Una acción sobre un registro sin subir está en curso. */
  ocupadoSinSubir?: boolean;
}>();
const emit = defineEmits<{
  (e: 'restaurado'): void;
  (e: 'mas'): void;
  (e: 'reintentar-sin-subir', registro: RegistroSinSubir): void;
  (e: 'descartar-sin-subir', registro: RegistroSinSubir): void;
}>();

async function restaurar(d: Descarte): Promise<void> {
  // W-M4: restaurarDescarte conserva la versión reemplazada como
  // descarte nuevo, así que restaurar nunca pierde datos.
  const { conservado } = await restaurarDescarte(d);
  await recargarTodoStores();
  emit('restaurado');
  toastMsg(conservado ? 'Versión restaurada; la anterior quedó guardada como descarte' : 'Versión restaurada');
}
</script>

<template>
  <template v-if="descartes.length || invalidos || rechazadosServidor || fusionados || sinSubir?.length">
    <p v-if="descartes.length" class="sync-paso">Versiones más antiguas que perdieron. Puedes volver a ponerlas:</p>
    <div v-if="sinSubir?.length" class="sin-subir" data-sin-subir>
      <p class="sync-paso">
        <b>Sin subir a la nube.</b> La nube no aceptó
        {{ sinSubir.length === 1 ? 'este registro' : 'estos ' + sinSubir.length + ' registros' }}: sigue guardado en
        este teléfono, pero la copia fuera está incompleta hasta que suba. Puedes reintentarlo ahora o descartarlo de
        esta lista si aceptas que no suba; descartarlo no borra nada de este teléfono.
      </p>
      <article v-for="r in sinSubir" :key="r.tabla + r.id" class="sin-subir-item">
        <div class="sin-subir-txt">
          <b>{{ r.etiquetaTabla }} · {{ r.descripcion }}</b>
          <small>
            Sin subir desde {{ fmtUltimaSync(r.desde) }} ·
            {{
              r.agotado
                ? 'ya no se reintenta solo'
                : r.intentos === 1
                  ? '1 intento sin éxito; se seguirá reintentando'
                  : r.intentos + ' intentos sin éxito; se seguirá reintentando'
            }}
          </small>
        </div>
        <div class="sin-subir-acciones">
          <button
            type="button"
            class="sin-subir-reintentar"
            :disabled="ocupadoSinSubir"
            @click="emit('reintentar-sin-subir', r)"
          >
            Reintentar ahora
          </button>
          <button
            type="button"
            class="sin-subir-descartar"
            :disabled="ocupadoSinSubir"
            @click="emit('descartar-sin-subir', r)"
          >
            Descartar
          </button>
        </div>
      </article>
    </div>
    <p v-if="invalidos" class="sync-paso sync-aviso">
      Además hay {{ invalidos }} {{ invalidos === 1 ? 'versión descartada' : 'versiones descartadas' }} por inválida(s)
      que no se {{ invalidos === 1 ? 'puede' : 'pueden' }} restaurar (datos que nunca debieron aplicarse).
    </p>
    <p v-if="rechazadosServidor && !sinSubir?.length" class="sync-paso sync-aviso">
      La nube no aceptó {{ rechazadosServidor }} {{ rechazadosServidor === 1 ? 'cosa' : 'cosas' }} al subir: siguen
      guardadas en este teléfono y no cuentan como copia fuera hasta que suban.
    </p>
    <p v-if="fusionados" class="sync-paso">
      Se fusionaron {{ fusionados }} {{ fusionados === 1 ? 'cliente duplicado' : 'clientes duplicados' }} (el mismo
      nombre creado en los dos teléfonos): la deuda quedó en un solo cliente.
    </p>
    <div v-for="d in descartes" :key="d.id" class="sync-descarte">
      <span>
        {{ NOMBRES_TABLAS_DESCARTES[d.tabla] ?? d.tabla }} · {{ fmtUltimaSync(d.ts) }} ·
        {{
          d.motivo === 'borrado-remoto'
            ? 'se borró en el otro teléfono'
            : d.motivo === 'reemplazado-al-restaurar'
              ? 'versión que estaba puesta al restaurar un descarte'
              : 'fue reemplazada por una más nueva'
        }}
      </span>
      <button type="button" @click="restaurar(d)">Restaurar</button>
    </div>
    <button v-if="hayMas" type="button" class="sync-mas" @click="emit('mas')">Mostrar más</button>
  </template>
</template>

<style scoped>
.sync-paso {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
}

.sync-aviso {
  color: var(--bad-txt);
}

.sync-descarte {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  font-size: 0.9rem;
  border-top: 1px solid var(--brd);
}

.sync-descarte button {
  padding: 6px 10px;
  color: var(--txt);
  white-space: nowrap;
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

/* Botón propio (las clases .sync-boton viven en SyncWifi.vue y su scoped no llega aquí). */
.sync-mas {
  width: 100%;
  padding: 8px 10px;
  margin-top: 8px;
  color: var(--txt);
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

/* Sin subir a la nube: ámbar de aviso (no rojo: el dato sigue aquí),
   tarjetas con borde y botones planos, sin brillo. */
.sin-subir {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 10px;
}

.sin-subir-item {
  padding: 10px 12px;
  background: var(--card-2);
  border: 1px solid var(--brd);
  border-left: 4px solid var(--warn);
  border-radius: var(--r-sm);
}

.sin-subir-txt {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 0.92rem;
  line-height: 1.45;
}

.sin-subir-txt small {
  color: var(--warn-txt);
}

.sin-subir-acciones {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.sin-subir-acciones button {
  padding: 7px 12px;
  font-weight: 600;
  cursor: pointer;
  border-radius: var(--r-sm);
}

.sin-subir-acciones button:disabled {
  cursor: default;
  opacity: 0.55;
}

.sin-subir-reintentar {
  color: var(--pri-txt);
  background: transparent;
  border: 1px solid var(--pri);
}

.sin-subir-descartar {
  color: var(--bad-txt);
  background: transparent;
  border: 1px solid var(--brd);
}
</style>
