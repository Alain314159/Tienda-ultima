<script setup lang="ts">
/**
 * Compartir datos entre dos teléfonos por la WiFi, sin internet ni cuenta.
 *
 * Un teléfono crea el enlace y muestra un código de 6 dígitos; el otro lo
 * escribe y el intercambio de oferta/respuesta WebRTC viaja por Supabase
 * Realtime Broadcast (solo la señalización; los datos siguen yendo directos
 * entre los teléfonos por WebRTC). Sin internet, el intercambio se hace con
 * el código QR, como antes. El código de texto (SDP) solo queda como último
 * recurso para copiar y pegar, nunca para dictar.
 *
 * Variante «emparejar como empleado» (Lote A5, D9 nuevo; ver ADR-0013):
 * el teléfono del empleado se une con «Me uno como empleado» y recibe su
 * acceso —el registro del empleado, que viaja por la sync como cualquier
 * fila— para poder entrar después con su usuario y contraseña. El
 * emparejamiento YA NO entrega ningún QR para crear la cuenta: la cuenta
 * se crea sola al entrar, con internet. El flujo de sync es el mismo;
 * solo cambian los textos y lo que se muestra al terminar.
 *
 * Oleada 1, punto 4: el código de 6 dígitos ya no nombra la sala (la
 * sala tiene un id largo y aleatorio que viaja cifrado por el canal de
 * encuentro, ver `salaWifi.ts`). Aun así el código es el secreto de
 * emparejamiento: si se compartió por un canal inseguro hay que
 * preferir el QR. La app lo avisa en las fases 'sala' y 'unirse'.
 */
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import SyncQrCodigo from './syncWifi/SyncQrCodigo.vue';
import SyncProgreso from './syncWifi/SyncProgreso.vue';
import SyncDescartes from './syncWifi/SyncDescartes.vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useSyncWifi } from './syncWifi/useSyncWifi';

defineOptions({ name: 'SyncWifi' });

const props = defineProps({ abierto: Boolean });
const emit = defineEmits(['cerrar']);

const {
  nube,
  red,
  fase,
  rol,
  modoEmpleado,
  codigoPropio,
  textoVisible,
  problemasAbierto,
  pegado,
  error,
  codigoCreador,
  codigoEmparejamiento,
  codigoSala,
  avisoSala,
  accionError,
  camaraFallida,
  progreso,
  resultado,
  video,
  lienzo,
  qrCodigo,
  reiniciar,
  cerrar,
  onOpenChange,
  iniciarCreador,
  iniciarUnion,
  iniciarUnionEmpleado,
  conectarPorCodigo,
  iniciarCamara,
  conectarUnion,
  abrirPegar,
  conectarPegado,
  reanudarSyncWifi,
  activarCanalPersistente,
  copiar,
  seleccionar,
  descartes,
  hayMasDescartes,
  invalidosDescartes,
  rechazadosServidorDescartes,
  fusionadosDescartes,
  cargarDescartes,
  cargarMasDescartes,
  linterna,
  linternaDisponible,
  alternarLinterna,
} = useSyncWifi(props, emit);
</script>

<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes tenia role="dialog" pero sin trampa ni Escape. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="sync-mascara" />
      <DialogContent class="sync-panel">
        <header class="sync-cab">
          <DialogTitle>Compartir por WiFi</DialogTitle>
          <button class="sync-cerrar" type="button" aria-label="Cerrar" @click="cerrar">×</button>
        </header>
        <!-- R3 M1: descripción del diálogo. -->
        <DialogDescription class="sr-only">
          Une este teléfono con otro que tenga la misma app en la misma red WiFi.
        </DialogDescription>

        <p v-if="fase !== 'listo'" class="sync-ayuda">
          Une este teléfono con otro que tenga la misma app en la misma red WiFi. El teléfono que crea el enlace muestra
          un código de 6 dígitos y el otro solo tiene que escribirlo; sin internet, se usa el código QR.
        </p>
        <p v-if="CUENTAS_EMPLEADOS_ACTIVO && fase !== 'listo' && modoEmpleado" class="sync-ayuda">
          Te unes como empleado: este teléfono recibe tu acceso del jefe. Al terminar, entra con tu usuario y tu
          contraseña en «Nube y cuenta» → «Entrar como empleado». Con internet, tu cuenta se crea sola al entrar.
        </p>

        <!-- W-P2: la pausa tras restaurar un respaldo vale también para WiFi
           (mismo aviso + botón de reanudar que en nube). -->
        <template v-if="nube.syncPausada">
          <p class="sync-aviso">
            La sincronización está en pausa desde que restauraste un respaldo: nada se sube ni se baja. Revisa los datos
            y reanúdala cuando estés seguro.
          </p>
          <button class="sync-boton" type="button" @click="reanudarSyncWifi">Reanudar sincronización</button>
        </template>

        <template v-if="fase === 'inicio'">
          <button class="sync-boton" type="button" @click="iniciarCreador">Este teléfono crea el enlace</button>
          <button class="sync-boton sync-secundario" type="button" @click="iniciarUnion">
            Este teléfono se une (escribe un código)
          </button>
          <!-- ADR-0015: oculto con las cuentas desactivadas; unir dos
               teléfonos del dueño sigue en los dos botones de arriba. -->
          <button
            v-if="CUENTAS_EMPLEADOS_ACTIVO"
            class="sync-boton sync-secundario"
            type="button"
            @click="iniciarUnionEmpleado"
          >
            Me uno como empleado (recibir mi acceso)
          </button>
        </template>

        <p v-else-if="fase === 'creando'" class="sync-estado">Creando el enlace…</p>

        <template v-else-if="fase === 'sala'">
          <p class="sync-paso">
            En el otro teléfono elige «Este teléfono se une» y escribe este código. No hace falta escanear nada.
          </p>
          <!-- SEG-P1: el código es también el nombre de la sala pública; si
             se compartió por un canal inseguro (chat, mensaje), cualquiera
             que lo conozca puede interceptar la conexión. El QR es la vía
             segura: no pasa por el canal público. -->
          <p class="sync-aviso">
            Comparte este código solo en persona o por un canal de confianza. Si lo enviaste por chat o mensaje, mejor
            usa el código QR de abajo: es la vía segura.
          </p>
          <div class="sync-codigo">
            <span class="sync-codigo-titulo">Código de la sala</span>
            <span class="sync-codigo-numero">{{ codigoCreador }}</span>
            <span class="sync-codigo-ayuda">
              El otro teléfono debe escribir este código para conectar. Sin él, el enlace no se acepta.
            </span>
          </div>
          <p class="sync-estado">Esperando a que el otro teléfono se una…</p>
          <p v-if="avisoSala" class="sync-aviso">{{ avisoSala }}</p>
          <p class="sync-paso">Sin internet, el otro teléfono puede escanear este código en su lugar:</p>
          <SyncQrCodigo :codigo="codigoPropio" />
          <button class="sync-boton" type="button" @click="iniciarCamara">Escanear la respuesta</button>
          <button class="sync-boton sync-secundario" type="button" @click="copiar">Copiar código</button>
          <!-- R8: el último recurso (ver el código como texto / pegar la
               respuesta) vive tras «¿Problemas para conectar?». -->
          <button
            class="sync-boton sync-secundario"
            type="button"
            :aria-expanded="problemasAbierto"
            @click="problemasAbierto = !problemasAbierto"
          >
            ¿Problemas para conectar?
          </button>
          <template v-if="problemasAbierto">
            <button class="sync-boton sync-secundario" type="button" @click="textoVisible = !textoVisible">
              {{ textoVisible ? 'Ocultar texto' : 'Ver código como texto (último recurso)' }}
            </button>
            <textarea
              v-if="textoVisible"
              class="sync-texto"
              :value="codigoPropio"
              rows="4"
              readonly
              aria-label="Código de este teléfono para compartir por WiFi"
              @focus="seleccionar"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
            />
            <button class="sync-boton sync-secundario" type="button" @click="abrirPegar">Pegar la respuesta</button>
          </template>
        </template>

        <template v-else-if="fase === 'codigo'">
          <p class="sync-paso">
            En el teléfono que creó el enlace elige «Escanear la respuesta» y escanea este código.
          </p>
          <SyncQrCodigo ref="qrCodigo" :codigo="codigoPropio" />
          <p v-if="qrCodigo?.codigoDibujado" class="sync-estado">
            Esperando a que el otro teléfono escanee este código…
          </p>
          <button class="sync-boton sync-secundario" type="button" @click="copiar">Copiar código</button>
          <!-- R8: ver el código como texto, tras «¿Problemas para conectar?» (igual que en 'sala'). -->
          <button
            class="sync-boton sync-secundario"
            type="button"
            :aria-expanded="problemasAbierto"
            @click="problemasAbierto = !problemasAbierto"
          >
            ¿Problemas para conectar?
          </button>
          <template v-if="problemasAbierto">
            <button class="sync-boton sync-secundario" type="button" @click="textoVisible = !textoVisible">
              {{ textoVisible ? 'Ocultar texto' : 'Ver código como texto (último recurso)' }}
            </button>
            <textarea
              v-if="textoVisible"
              class="sync-texto"
              :value="codigoPropio"
              rows="4"
              readonly
              aria-label="Código de este teléfono para compartir por WiFi"
              @focus="seleccionar"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
            />
          </template>
        </template>

        <template v-else-if="fase === 'escaneando'">
          <div class="sync-escaner">
            <video ref="video" class="sync-escaner-video" autoplay playsinline muted />
            <div class="sync-escaner-marco" aria-hidden="true"><i /><i /><i /><i /></div>
            <p class="sync-escaner-texto">
              {{
                rol === 'creador'
                  ? 'Apunta al código que muestra el otro teléfono después de unirse.'
                  : 'Apunta al código que creó el otro teléfono.'
              }}
            </p>
            <div class="sync-escaner-acciones">
              <button v-if="linternaDisponible" class="sync-escaner-boton" type="button" @click="alternarLinterna">
                {{ linterna ? 'Apagar linterna' : 'Encender linterna' }}
              </button>
              <button class="sync-escaner-boton" type="button" @click="abrirPegar">
                Pegar el código en vez de escanear
              </button>
              <button class="sync-escaner-boton" type="button" @click="reiniciar">Cancelar</button>
            </div>
          </div>
        </template>

        <template v-else-if="fase === 'unirse'">
          <p class="sync-paso">
            Escribe el código de 6 dígitos que muestra el teléfono que creó el enlace. Los dos teléfonos necesitan
            internet para conectar así; sin internet, escanea el código QR.
          </p>
          <!-- SEG-P1: ver el aviso de la fase 'sala'. -->
          <p class="sync-aviso">
            Si el código te llegó por chat o mensaje, mejor escanea el código QR del otro teléfono: es la vía segura.
          </p>
          <input
            v-model="codigoSala"
            class="sync-codigo-input"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            placeholder="123456"
            aria-label="Código de la sala"
            @keyup.enter="conectarPorCodigo"
          />
          <button class="sync-boton" type="button" @click="conectarPorCodigo">Conectar con el código</button>
          <button class="sync-boton sync-secundario" type="button" @click="iniciarCamara">Escanear el código QR</button>
          <button class="sync-boton sync-secundario" type="button" @click="abrirPegar">Pegar el código</button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Cancelar</button>
        </template>

        <template v-else-if="fase === 'emparejar'">
          <p class="sync-paso">
            Escribe el código de 6 dígitos que muestra el teléfono que creó el enlace. Sin ese código no se puede
            conectar.
          </p>
          <input
            v-model="codigoEmparejamiento"
            class="sync-codigo-input"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            placeholder="123456"
            aria-label="Código de emparejamiento"
            @keyup.enter="conectarUnion"
          />
          <button class="sync-boton" type="button" @click="conectarUnion">Conectar</button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Cancelar</button>
        </template>

        <template v-else-if="fase === 'pegar'">
          <p class="sync-paso">Pega aquí el código del otro teléfono.</p>
          <textarea
            v-model="pegado"
            class="sync-texto"
            rows="5"
            placeholder="TP1…"
            aria-label="Pega aquí el código del otro teléfono"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
          />
          <button class="sync-boton" type="button" @click="conectarPegado">Conectar</button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Cancelar</button>
        </template>

        <template v-else-if="fase === 'sincronizando'">
          <SyncProgreso :progreso="progreso" />
        </template>

        <template v-else-if="fase === 'listo'">
          <p class="sync-titulo">Teléfonos sincronizados</p>
          <p v-if="CUENTAS_EMPLEADOS_ACTIVO && modoEmpleado" class="sync-paso">
            Tu acceso llegó a este teléfono. Ahora entra con tu usuario y tu contraseña en «Nube y cuenta» → «Entrar
            como empleado». Sin internet puedes vender igual; con internet, tu cuenta se crea sola al entrar.
          </p>
          <ul class="sync-lista">
            <li>{{ resultado.aplicados }} cambios recibidos del otro teléfono.</li>
            <li>{{ resultado.enviado }} cambios enviados.</li>
          </ul>
          <ul v-if="resultado.avisos.length" class="sync-lista">
            <li v-for="(a, i) in resultado.avisos" :key="i" class="sync-aviso">{{ a }}</li>
          </ul>
          <SyncDescartes
            :descartes="descartes"
            :hay-mas="hayMasDescartes"
            :invalidos="invalidosDescartes"
            :rechazados-servidor="rechazadosServidorDescartes"
            :fusionados="fusionadosDescartes"
            @restaurado="cargarDescartes"
            @mas="cargarMasDescartes"
          />
          <!-- Canal persistente (Lote A7): de puntual a persistente. Ya no
               hace falta abrir este panel en cada venta: con el canal
               abierto, al cobrar los cambios se empujan solos por WiFi.
               Sin internet, la reapertura es con el QR («Volver a
               conectar»): una PWA no puede descubrir al otro teléfono en
               la red sin señalización. -->
          <div class="sync-persistente">
            <p class="sync-paso">
              Canal persistente:
              {{
                red.estado === 'conectado'
                  ? 'abierto — los cambios se pasan solos por WiFi.'
                  : red.estado === 'reconectando'
                    ? 'reconectando solo…'
                    : red.estado === 'sin-red'
                      ? 'sin red local — se reabrirá solo al volver a la red, o con el QR.'
                      : 'activado — se abre solo al ver la red de la tienda.'
              }}
            </p>
            <button
              v-if="red.estado === 'conectado'"
              class="sync-boton sync-secundario"
              type="button"
              @click="red.detener()"
            >
              Cerrar canal persistente
            </button>
            <button v-else class="sync-boton" type="button" @click="activarCanalPersistente">
              Mantener canal abierto
            </button>
          </div>
          <button class="sync-boton" type="button" @click="cerrar">Listo</button>
        </template>

        <template v-else-if="fase === 'error'">
          <p class="sync-aviso">{{ error }}</p>
          <button v-if="camaraFallida" class="sync-boton" type="button" @click="abrirPegar">
            {{ rol === 'creador' ? 'Pegar la respuesta' : 'Pegar el código' }}
          </button>
          <button v-if="accionError === 'escanear'" class="sync-boton" type="button" @click="iniciarCamara">
            Escanear el código QR
          </button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Empezar de nuevo</button>
        </template>

        <canvas ref="lienzo" class="sync-oculto" />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.sync-mascara {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(0 0 0 / 55%);
}

.sync-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(100%, 520px);
  max-height: 92vh;
  padding: 16px 16px 24px;
  overflow-y: auto;
  color: var(--txt);
  background: var(--card);
  border-radius: var(--r-md) var(--r-md) 0 0;
}

.sync-cab {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sync-cab h2 {
  margin: 0;
  font-size: 1.15rem;
}

.sync-cerrar {
  padding: 4px 10px;
  font-size: 1.6rem;
  line-height: 1;
  color: var(--mut);
  cursor: pointer;
  background: none;
  border: 0;
}

.sync-ayuda,
.sync-paso,
.sync-estado,
.sync-aviso,
.sync-titulo,
.sync-lista {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
}

.sync-titulo {
  font-size: 1.05rem;
  font-weight: 600;
}

.sync-aviso {
  color: var(--bad-txt);
}

.sync-lista {
  padding-left: 20px;
}

/* Canal persistente (Lote A7): bloque separado en la pantalla de «listo». */
.sync-persistente {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.sync-boton {
  padding: 12px 14px;
  font-size: 1rem;
  font-weight: 600;

  /* A-P4 (hallazgo de la verificación E2E): color: var(--bg) sobre
     var(--pri) no llega a 4,5:1 en tema claro (axe color-contrast).
     Mismo tratamiento que .btn.pri: degradado oscuro + texto blanco. */
  color: #fff;
  text-align: center;
  cursor: pointer;
  background: linear-gradient(135deg, #2563eb 0%, #1e40af 100%);
  border: 1px solid #1e40af;
  border-radius: var(--r-sm);
}

.sync-secundario {
  font-weight: 500;
  color: var(--txt);
  background: transparent;
  border-color: var(--brd);
}

.sync-oculto {
  display: none;
}

.sync-texto {
  width: 100%;
  padding: 8px;
  font-family: monospace;
  font-size: 0.8rem;
  color: var(--txt);
  word-break: break-all;
  background: var(--bg);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.sync-codigo {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 12px;
  background: var(--bg-2);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.sync-codigo-titulo {
  font-size: 0.85rem;
  font-weight: 600;
}

.sync-codigo-numero {
  font-family: monospace;
  font-size: 2rem;
  font-weight: 700;
  letter-spacing: 0.35em;
}

.sync-codigo-ayuda {
  font-size: 0.85rem;
  line-height: 1.4;
  color: var(--mut);
  text-align: center;
}

.sync-codigo-input {
  width: 100%;
  padding: 12px;
  font-family: monospace;
  font-size: 1.5rem;
  font-weight: 700;
  letter-spacing: 0.35em;
  text-align: center;
  color: var(--txt);
  background: var(--bg);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

/* Escáner a pantalla completa: la cámara ocupa toda la pantalla, con una
   guía en el centro y los botones abajo, como en otras apps. */
.sync-escaner {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: #000;
}

.sync-escaner-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.sync-escaner-marco {
  position: relative;
  width: min(72vw, 340px);
  aspect-ratio: 1;
}

.sync-escaner-marco i {
  position: absolute;
  width: 36px;
  height: 36px;
  border: 4px solid #fff;
}

.sync-escaner-marco i:nth-child(1) {
  top: 0;
  left: 0;
  border-right: 0;
  border-bottom: 0;
  border-radius: 8px 0 0;
}

.sync-escaner-marco i:nth-child(2) {
  top: 0;
  right: 0;
  border-bottom: 0;
  border-left: 0;
  border-radius: 0 8px 0 0;
}

.sync-escaner-marco i:nth-child(3) {
  bottom: 0;
  left: 0;
  border-top: 0;
  border-right: 0;
  border-radius: 0 0 0 8px;
}

.sync-escaner-marco i:nth-child(4) {
  right: 0;
  bottom: 0;
  border-top: 0;
  border-left: 0;
  border-radius: 0 0 8px;
}

.sync-escaner-texto {
  position: relative;
  max-width: min(88vw, 420px);
  margin: 24px 16px 0;
  font-size: 1rem;
  line-height: 1.5;
  color: #fff;
  text-align: center;
  text-shadow: 0 1px 4px rgb(0 0 0 / 80%);
}

.sync-escaner-acciones {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 16px calc(16px + env(safe-area-inset-bottom));
}

.sync-escaner-boton {
  padding: 12px 14px;
  font-size: 1rem;
  font-weight: 600;
  color: #fff;
  cursor: pointer;
  background: rgb(255 255 255 / 16%);
  border: 1px solid rgb(255 255 255 / 40%);
  border-radius: var(--r-sm);
}

@media (width >= 640px) {
  .sync-mascara {
    align-items: center;
  }

  .sync-panel {
    border-radius: var(--r-md);
  }
}

/* A-E3: DialogContent se teleporta a <body> (fuera de .sync-mascara):
   el panel necesita su propio posicionamiento fijo. */
body > .sync-panel {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 91;
  margin: 0 auto;
}

@media (width >= 640px) {
  body > .sync-panel {
    top: 50%;
    bottom: auto;
    transform: translateY(-50%);
  }
}
</style>
