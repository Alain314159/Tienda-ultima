<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco
       incluidos, como ModalPrompt): antes era un div casero sin nada. -->
  <DialogRoot :open="ui.ajustesAbierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box">
        <!-- R3 M1: descripción del diálogo (vale para el menú y para
             cada sección: el título cambia, la descripción no). -->
        <DialogDescription class="sr-only">
          Ajustes de la tienda: mi tienda, tiendas, pantalla, datos y seguridad, ventas e inventario y más.
        </DialogDescription>
        <!-- ==================== MENÚ (2026-12-22: lo de la tienda delante; Mantenimiento al fondo con Acerca de, almacenamiento, actualizaciones y Borrar datos, que ya no vive en el menú principal) ==================== -->
        <template v-if="!ui.ajustesSeccion">
          <DialogTitle as="div" class="modal-title"><icon name="settings" :size="20"></icon> Ajustes</DialogTitle>

          <div class="u-d990c8fa" v-if="otraPestana">
            <icon name="alert" :size="18"></icon> Otra pestaña de Tienda Pro está abierta. Ciérrala para evitar
            conflictos de datos.
            <template v-if="CUENTAS_EMPLEADOS_ACTIVO">
              Jefe y empleado no pueden trabajar en dos pestañas del mismo navegador: la sesión es compartida; el
              empleado necesita otro navegador o otro teléfono.
            </template>
            <template v-else>La sesión es compartida entre pestañas: cierra una de las dos.</template>
          </div>

          <button class="ajustes-menu-row" data-menu="tienda" @click="ui.ajustesSeccion = 'tienda'">
            <icon name="store" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Mi tienda</b>
              <small>Nombre, dirección, teléfonos y grupo de WhatsApp</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <!-- Multi-tienda: con más de una tienda el selector va
               destacado junto a «Mi tienda», con la activa nombrada;
               con una sola, la entrada es discreta al final del menú. -->
          <button
            v-if="hayVariasTiendas"
            class="ajustes-menu-row"
            data-menu="tiendas"
            @click="ui.ajustesSeccion = 'tiendas'"
          >
            <icon name="store" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Tiendas</b>
              <small>Activa: {{ nombreTiendaActiva }} · {{ totalTiendas }} tiendas en este teléfono</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <button class="ajustes-menu-row" data-menu="pantalla" @click="ui.ajustesSeccion = 'pantalla'">
            <icon name="sun" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Pantalla</b>
              <small>Tamaño de letra, tema claro, oscuro o automático y búsqueda global</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <button class="ajustes-menu-row" data-menu="datos" @click="ui.ajustesSeccion = 'datos'">
            <icon name="lock" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Datos y seguridad</b>
              <small>Exportar, importar, respaldo automático y PIN</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <button class="ajustes-menu-row" data-menu="ventas" @click="ui.ajustesSeccion = 'ventas'">
            <icon name="dollar" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Ventas e inventario</b>
              <small>Calculadora de billetes, recibo y stock mínimo</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <button class="ajustes-menu-row" data-menu="notificaciones" @click="ui.ajustesSeccion = 'notificaciones'">
            <icon name="alert" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Notificaciones y avisos</b>
              <small>Avisos de stock, arqueo, cierre y respaldo</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <button class="ajustes-menu-row" data-menu="mantenimiento" @click="ui.ajustesSeccion = 'mantenimiento'">
            <icon name="info" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Mantenimiento</b>
              <small>Acerca de, almacenamiento, actualizaciones y borrar datos</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <button
            v-if="!hayVariasTiendas"
            class="ajustes-menu-discreta"
            data-menu="tiendas"
            @click="ui.ajustesSeccion = 'tiendas'"
          >
            <icon name="store" :size="16"></icon>
            <span>Tiendas · Crear otra tienda en este teléfono</span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <button class="btn ghost u-f7513b63" @click="cerrar">Cerrar</button>
        </template>

        <!-- ==================== SECCIÓN ABIERTA ==================== -->
        <template v-else>
          <button class="link-btn ajustes-volver" @click="ui.ajustesSeccion = null">‹ Volver</button>
          <DialogTitle as="div" class="modal-title">{{ tituloSeccion }}</DialogTitle>

          <AjustesTiendaPantalla
            :guardar-cfg="guardarCfg"
            :cambiar-tema="cambiarTema"
            :cambiar-escala-font="cambiarEscalaFont"
            :etiqueta-escala="etiquetaEscala"
          />
          <AjustesTiendas v-if="ui.ajustesSeccion === 'tiendas'" @cambio="refrescarRegistroTiendas" />
          <!-- 3. DATOS Y SEGURIDAD -->
          <div v-if="ui.ajustesSeccion === 'datos'" data-seccion="datos">
            <div class="set-row">
              <span class="lbl"><icon name="lock" :size="18"></icon> PIN operaciones sensibles</span>
              <label class="switch">
                <!-- #44: el interruptor NO se enciende antes de teclear:
                     refleja solo un PIN guardado y activo. Encenderlo sin
                     PIN abre el formulario; se enciende al guardar. -->
                <input
                  type="checkbox"
                  :checked="interruptorPin"
                  aria-label="PIN operaciones sensibles"
                  @change="cambiarPinActivo"
                />
                <span class="slider"></span>
              </label>
            </div>
            <div class="u-55ef62a4" v-if="formularioPinVisible">
              <!-- Nunca bindear cfg.pin directo: ahí vive el HASH pbkdf2 (83 chars).
                 Los campos son solo para escribir un PIN NUEVO dos veces;
                 nada se guarda al perder el foco (#44: un error de dedo
                 dejaba un PIN desconocido). -->
              <label class="u-afb8544d" for="aj-pin-nuevo">PIN nuevo (4 a 6 dígitos)</label>
              <input
                id="aj-pin-nuevo"
                v-model="pinNuevo"
                type="password"
                :placeholder="pinGuardado ? 'Nuevo PIN' : 'PIN (4 a 6 dígitos)'"
                maxlength="6"
                inputmode="numeric"
                autocomplete="new-password"
                autocapitalize="off"
                autocorrect="off"
                spellcheck="false"
              />
              <label class="u-afb8544d" for="aj-pin-repite">Repite el PIN</label>
              <input
                id="aj-pin-repite"
                v-model="pinRepite"
                type="password"
                placeholder="Repite el PIN"
                maxlength="6"
                inputmode="numeric"
                autocomplete="new-password"
                autocapitalize="off"
                autocorrect="off"
                spellcheck="false"
              />
              <div class="u-385e992d" v-if="errorPin" role="alert">{{ errorPin }}</div>
              <button class="btn pri" type="button" data-accion="guardar-pin" @click="guardarPinNuevo">
                Guardar PIN
              </button>
              <button
                v-if="!pinGuardado"
                class="btn ghost"
                type="button"
                data-accion="cancelar-pin"
                @click="cancelarCrearPin"
              >
                Cancelar
              </button>
              <div class="u-385e992d" v-if="pinGuardado">PIN configurado ✓</div>
              <div class="u-a633f5e7">
                Este PIN protege exportar, restaurar y borrar. Anótalo en un papel guardado fuera del teléfono.
              </div>
            </div>

            <CambioTelefonoGuia
              :ocupado="backup.exportando || backup.importando || backup.comprobando"
              @accion="accionGuiaCambioTelefono"
            />
            <button
              class="btn pri"
              :disabled="backup.exportando || backup.importando"
              @click="elegirExportar = !elegirExportar"
            >
              <icon name="download" :size="16" color="#fff"></icon>
              {{ backup.exportando ? 'Exportando…' : 'Sacar una copia fuera del teléfono' }}
            </button>
            <div class="u-d15c969e" v-if="elegirExportar">
              <button
                class="btn pri u-774be83b"
                :disabled="backup.exportando || backup.importando"
                @click="exportarElegido(true)"
              >
                <icon name="lock" :size="16" color="#fff"></icon> Cifrado (recomendado)
              </button>
              <button
                class="btn ghost"
                :disabled="backup.exportando || backup.importando"
                @click="exportarElegido(false)"
              >
                <icon name="download" :size="16" :color="'var(--mut)'"></icon> Sin cifrar
              </button>
            </div>
            <div class="u-a633f5e7">
              Al exportar se guarda el archivo y se abre la hoja de compartir para sacarlo del teléfono (WhatsApp,
              correo o Drive a ti mismo). Compartirlo no basta: la app te pedirá confirmar que quedó guardado fuera, y
              solo entonces cuenta como <b>copia fuera</b>. El respaldo sin cifrar lo puede leer cualquiera con el
              archivo; ambos piden tu PIN si lo tienes activo, y el cifrado pide además una contraseña dos veces: es el
              recomendado si el archivo va a salir del teléfono.
            </div>
            <!-- Multi-tienda: la copia de arriba es solo de la tienda
                 activa; esta mete todas en un solo archivo y al
                 importarla cada tienda vuelve a su base. Solo con
                 varias tiendas: con una sería la misma copia. -->
            <template v-if="hayVariasTiendas">
              <button
                class="btn ghost"
                data-accion="exportar-todas"
                :disabled="backup.exportando || backup.importando"
                @click="elegirExportarTodas = !elegirExportarTodas"
              >
                <icon name="package" :size="16" :color="'var(--mut)'"></icon>
                {{ backup.exportando ? 'Exportando…' : 'Sacar una copia de todas las tiendas' }}
              </button>
              <div class="u-d15c969e" v-if="elegirExportarTodas">
                <button
                  class="btn pri u-774be83b"
                  data-accion="exportar-todas-cifrado"
                  :disabled="backup.exportando || backup.importando"
                  @click="exportarTodasElegido(true)"
                >
                  <icon name="lock" :size="16" color="#fff"></icon> Todas, cifrado (recomendado)
                </button>
                <button
                  class="btn ghost"
                  data-accion="exportar-todas-plano"
                  :disabled="backup.exportando || backup.importando"
                  @click="exportarTodasElegido(false)"
                >
                  <icon name="download" :size="16" :color="'var(--mut)'"></icon> Todas, sin cifrar
                </button>
              </div>
              <div class="u-a633f5e7">
                La copia de arriba es solo de la tienda abierta ({{ nombreTiendaActiva }}). Esta guarda las
                {{ totalTiendas }} tiendas de este teléfono en un solo archivo: al importarla, cada tienda vuelve a su
                sitio. Para cambiar de teléfono sin perder ninguna, usa esta.
              </div>
            </template>
            <button class="btn ghost" @click="backup.triggerImport" :disabled="backup.exportando || backup.importando">
              <icon name="upload" :size="16" :color="'var(--mut)'"></icon>
              {{ backup.importando ? 'Importando…' : 'Importar datos' }}
            </button>
            <button
              class="btn ghost"
              data-accion="comprobar-respaldo"
              @click="backup.triggerComprobar"
              :disabled="backup.exportando || backup.importando || backup.comprobando"
            >
              <icon name="check" :size="16" :color="'var(--mut)'"></icon>
              {{ backup.comprobando ? 'Comprobando…' : 'Comprobar una copia' }}
            </button>
            <div class="u-a633f5e7">
              Comprueba que un archivo de respaldo abre con su contraseña y dice qué contiene y de cuándo es, sin
              restaurar ni tocar tus datos.
              <template v-if="cfg.ultimaComprobacionRespaldo">
                Última comprobación válida: {{ fmtFH(cfg.ultimaComprobacionRespaldo) }}.
              </template>
            </div>
            <div class="info-box u-a91504ef" v-if="backup.comprobacion" data-comprobacion>
              <div>
                <b>Respaldo válido</b> · {{ backup.comprobacion.nombreArchivo }}
                {{ backup.comprobacion.cifrado ? '(cifrado, abrió con su contraseña)' : '(sin cifrar)' }}
              </div>
              <div>
                Tienda: {{ backup.comprobacion.tiendaArchivo }} · Fecha del respaldo:
                {{ backup.comprobacion.fechaArchivo ? fmtFH(backup.comprobacion.fechaArchivo) : 'sin fecha' }}
              </div>
              <div>
                {{
                  backup.comprobacion.conteos
                    .filter((c) => c.cantidad > 0)
                    .map((c) => c.cantidad + ' ' + c.etiqueta.toLowerCase())
                    .join(' · ') || 'Sin registros'
                }}
              </div>
              <div>No se restauró nada: tus datos siguen como estaban.</div>
            </div>
            <!-- Deshacer la última importación: la copia previa
                 (preImportBackup) existía en código sin pantalla; el
                 «Deshacer» del aviso tras importar abría Ajustes y no
                 había botón. Solo se muestra si hay copia guardada. -->
            <template v-if="backup.preImportDisponible">
              <button
                class="btn warn"
                data-accion="deshacer-importacion"
                @click="backup.restaurarPreImport"
                :disabled="backup.exportando || backup.importando"
              >
                <icon name="refresh" :size="16" color="#fff"></icon>
                {{ backup.importando ? 'Restaurando…' : 'Deshacer la última importación' }}
              </button>
              <div class="u-a633f5e7" data-deshacer-importacion>
                Antes de la última importación se guardó una copia de tus datos
                {{ backup.preImportFecha ? 'del ' + fmtFH(backup.preImportFecha) : '' }} en este teléfono. Deshacerla
                <b>reemplaza todos los datos actuales</b> por esa copia: todo lo hecho desde la importación se pierde, y
                lo que la copia no trae se borraría también en la nube y en el otro teléfono al reanudar la
                sincronización, que quedará en pausa hasta que la reanudes desde «Nube y cuenta». Solo se guarda la
                copia de la última importación: importar otra vez la sustituye. Pide tu PIN si lo tienes activo y una
                confirmación antes de tocar nada.
              </div>
            </template>
            <!-- Input oculto VISUALMENTE pero renderizado (no `display:
               none`): algunos navegadores/entornos no abren el selector
               de archivos desde un input sin renderizar aunque el clic
               sea programático (`triggerImport` hace `el.click()`). Con
               1px + opacidad 0 sigue invisible y el clic lo abre.
               Hallazgo 4 de la prueba en dos pestañas 2026-12-09: al
               pulsar «Importar datos» no apareció ningún selector.
               `accept` ampliado: los respaldos históricos incluyen
               .json.gz (carpeta de backups automáticos) y .json con gzip
               por dentro (pre-migración). -->
            <input
              class="u-a7f56f7b"
              type="file"
              id="impFile"
              accept=".json,.gz,application/json,application/gzip"
              aria-label="Elegir archivo de respaldo para importar"
              tabindex="-1"
              @change="backup.onImportFile"
            />
            <input
              class="u-a7f56f7b"
              type="file"
              id="compFile"
              accept=".json,.gz,application/json,application/gzip"
              aria-label="Elegir archivo de respaldo para comprobar"
              tabindex="-1"
              @change="backup.onComprobarFile"
            />

            <div class="set-row u-1d001e37">
              <span class="lbl"><icon name="package" :size="18"></icon> Respaldo automático</span>
              <!-- A-P3 (regresión de B11): el panel casero NO puede vivir
                   sobre el Dialog (su capa desactiva los clics y atrapa el
                   foco fuera de él): se cierra Ajustes al abrirlo y se
                   vuelve al cerrarlo (ver App.vue). -->
              <button
                class="btn ghost u-3dcdb356"
                @click="
                  ui.ajustesAbierto = false;
                  ui.backupPanelAbierto = true;
                "
              >
                Ver respaldos
              </button>
            </div>
            <div class="u-a633f5e7" data-copia-en-telefono>
              <b>Copia en este teléfono:</b>
              {{ backup.ultimoRespaldo ? fmtFH(backup.ultimoRespaldo.fecha) : 'ninguna todavía' }}. Es el respaldo
              automático, cifrado con tu PIN cuando lo has introducido en esta sesión y si no con una clave guardada
              solo en este teléfono. Te protege de un error de datos, pero <b>no</b> si pierdes, rompes o te roban el
              teléfono.
            </div>
            <div class="u-a633f5e7" data-copia-fuera>
              <b>Copia fuera:</b>
              <template v-if="backup.estadoCopiaFuera?.ultimaCopiaFuera">
                {{ fmtUltimaSync(backup.estadoCopiaFuera.ultimaCopiaFuera) }}
                {{ backup.estadoCopiaFuera.via === 'sync' ? '(sincronización con la nube)' : '(respaldo compartido)' }}.
                Es la que te salva si el teléfono desaparece.
              </template>
              <template v-else>
                ninguna todavía. Exporta un respaldo y compártelo fuera del teléfono, o sincroniza con la nube: sin
                copia fuera, perder el teléfono es perder la tienda.
              </template>
              <template v-if="backup.estadoCopiaFuera?.exportCompartidoPendiente">
                <br />
                <b>Compartido, pendiente de guardar fuera</b>
                ({{ fmtUltimaSync(backup.estadoCopiaFuera.exportCompartidoPendiente) }}): todavía no cuenta como copia
                fuera. Si el archivo quedó guardado fuera del teléfono, confírmalo; si no, descártalo y vuelve a
                exportar.
                <br />
                <button class="btn ghost" data-confirmar-copia-fuera @click="backup.confirmarCopiaFueraPendiente">
                  Sí, quedó guardado fuera
                </button>
                <button class="btn ghost" data-descartar-copia-fuera @click="backup.descartarCopiaFueraPendiente">
                  No quedó fuera
                </button>
              </template>
            </div>
            <div class="u-a633f5e7">
              La nube es un <b>espejo</b>, no un respaldo con historial: si borras o cambias algo aquí, en la siguiente
              sincronización también se borra o cambia allí. El respaldo con fecha es el archivo exportado.
            </div>
          </div>

          <!-- 4. VENTAS E INVENTARIO -->
          <div v-if="ui.ajustesSeccion === 'ventas'" data-seccion="ventas">
            <div class="set-row">
              <span class="lbl"><icon name="dollar" :size="18"></icon> Calculadora de billetes al cobrar</span>
              <label class="switch">
                <input
                  type="checkbox"
                  v-model="cfg.calcBilletesActiva"
                  aria-label="Calculadora de billetes al cobrar"
                  @change="guardarCfg"
                />
                <span class="slider"></span>
              </label>
            </div>
            <div class="u-bdfb3808">
              Muestra un panel de denominaciones (10, 20, 50...) para contar el efectivo al cobrar.
            </div>

            <div class="set-row">
              <span class="lbl"><icon name="receipt" :size="18"></icon> Recibo digital por venta</span>
              <label class="switch">
                <input
                  type="checkbox"
                  v-model="cfg.reciboActivo"
                  aria-label="Recibo digital por venta"
                  @change="guardarCfg"
                />
                <span class="slider"></span>
              </label>
            </div>
            <div class="u-bdfb3808">
              Al terminar una venta, ofrece un recibo con los productos, el total, el método de pago y el vuelto, para
              compartirlo por WhatsApp o copiarlo como texto. Viene apagado por defecto.
            </div>

            <div class="set-row">
              <label class="lbl" for="aj-stock-min">Stock mínimo por defecto</label>
              <input
                class="u-a08fa415"
                id="aj-stock-min"
                v-model.number="cfg.stockMinDefault"
                type="number"
                inputmode="numeric"
                min="0"
                @change="guardarCfg"
                autocomplete="off"
              />
            </div>
            <div class="u-bdfb3808">El número que se pone solo al crear un producto nuevo.</div>
          </div>

          <!-- 5. NOTIFICACIONES Y AVISOS -->
          <div v-if="ui.ajustesSeccion === 'notificaciones'" data-seccion="notificaciones">
            <div v-if="!soportaNotif" class="info-box u-83ced8e6">
              Este dispositivo no soporta notificaciones del sistema. En iPhone necesitas instalar la app como PWA
              (Compartir > Agregar a pantalla de inicio).
            </div>
            <div class="set-row" v-if="soportaNotif">
              <span class="lbl"><icon name="alert" :size="18"></icon> Activar notificaciones</span>
              <label class="switch">
                <input
                  type="checkbox"
                  :checked="cfg.notifActivo"
                  aria-label="Activar notificaciones"
                  @change="cfg.notifActivo ? desactivarNotif() : pedirPermisoNotif()"
                />
                <span class="slider"></span>
              </label>
            </div>
            <div class="set-row">
              <label class="lbl" for="aj-hora-arqueo"><icon name="calendar" :size="18"></icon> Hora de arqueo</label>
              <input class="u-fd1c4d79" id="aj-hora-arqueo" v-model="cfg.horaArqueo" type="time" @change="guardarCfg" />
            </div>
            <button class="btn ghost u-e13e944e" @click="probarNotif">Probar notificación</button>

            <!-- A-P5: mismo patrón que los grupos del historial
                 (role="button" + aria-expanded + teclaActiva): antes era
                 un div con solo @click, inoperable por teclado. El
                 aria-label contiene el texto visible (WCAG 2.5.3). -->
            <div
              class="set-row u-c2426acb"
              role="button"
              tabindex="0"
              :aria-expanded="ui.umbralesAbierto"
              aria-label="Cuándo avisarme"
              @click="ui.umbralesAbierto = !ui.umbralesAbierto"
              @keydown="teclaActiva($event, () => (ui.umbralesAbierto = !ui.umbralesAbierto))"
            >
              <span class="lbl"><icon name="alert" :size="18"></icon> Cuándo avisarme</span>
              <icon
                name="chevron"
                :size="14"
                :color="'var(--mut)'"
                :class="{ 'girado-180': ui.umbralesAbierto }"
              ></icon>
            </div>
            <div v-if="ui.umbralesAbierto">
              <div class="set-row">
                <label class="lbl" for="aj-umbral-cierre">Cierre pendiente</label>
                <input
                  class="u-a08fa415"
                  id="aj-umbral-cierre"
                  v-model.number="cfg.umbralDiasCierre"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar si un período lleva más de {{ cfg.umbralDiasCierre }} días sin cerrar.
              </div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-mermas">Mermas por semana</label>
                <input
                  class="u-a08fa415"
                  id="aj-umbral-mermas"
                  v-model.number="cfg.umbralMermasSemana"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">Avisar si hay más de {{ cfg.umbralMermasSemana }} mermas en una semana.</div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-faltantes">Faltantes por mes</label>
                <input
                  class="u-a08fa415"
                  id="aj-umbral-faltantes"
                  v-model.number="cfg.umbralFaltantesMes"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">Avisar si hay más de {{ cfg.umbralFaltantesMes }} faltantes en un mes.</div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-sobrantes">Sobrantes por mes</label>
                <input
                  class="u-a08fa415"
                  id="aj-umbral-sobrantes"
                  v-model.number="cfg.umbralSobrantesMes"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">Avisar si hay más de {{ cfg.umbralSobrantesMes }} sobrantes en un mes.</div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-backup">Días sin copia fuera</label>
                <input
                  class="u-a08fa415"
                  id="aj-umbral-backup"
                  v-model.number="cfg.umbralBackupDias"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar si llevas más de {{ cfg.umbralBackupDias }} días sin copia fuera del teléfono (sync reciente o
                respaldo compartido).
              </div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-sin-mov">Días sin movimiento</label>
                <input
                  class="u-a08fa415"
                  id="aj-umbral-sin-mov"
                  v-model.number="cfg.umbralSinMovimientoDias"
                  type="number"
                  inputmode="numeric"
                  min="7"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar por productos que llevan más de {{ cfg.umbralSinMovimientoDias }} días sin venderse.
              </div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-descuento">Descuento que avisa</label>
                <input
                  class="u-a08fa415"
                  id="aj-umbral-descuento"
                  v-model.number="cfg.umbralDescuentoPct"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  max="100"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar si en una venta el descuento pasa de {{ cfg.umbralDescuentoPct }} %. La app no bloquea el
                descuento, solo avisa en la línea del carrito. Con 0 avisa siempre que haya rebaja.
              </div>
              <div class="set-row">
                <label class="lbl" for="aj-fiado-sin-vencimiento">Fiado sin vencimiento</label>
                <input
                  class="u-a08fa415"
                  id="aj-fiado-sin-vencimiento"
                  v-model.number="cfg.diasAvisoFiadoSinVencimiento"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  @change="guardarCfg"
                  autocomplete="off"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar por los fiados pendientes sin fecha de vencimiento que llevan
                {{ cfg.diasAvisoFiadoSinVencimiento }} días o más desde la venta. Con 0 no avisa por esto.
              </div>
            </div>
          </div>

          <!-- 6. MANTENIMIENTO (antes Acerca de; Borrar datos vive aquí al fondo) -->
          <div v-if="ui.ajustesSeccion === 'mantenimiento'" data-seccion="mantenimiento">
            <div class="u-4193ac45">
              Versión {{ versionApp }} · Datos locales<br />
              {{ productosStore.productos.length }} productos · {{ conteoVentas }} ventas · {{ conteoCompras }} compras
            </div>

            <div class="set-row u-1d001e37">
              <span class="lbl"><icon name="package" :size="18"></icon> Almacenamiento local</span>
            </div>
            <div class="u-913d5027">
              <div class="u-9fe32ef9">
                <span class="u-a42fb3df">Uso de disco</span>
                <span :class="'storage-badge ' + storageClase">
                  {{ fmtBytes(storageInfo.uso) }} / {{ fmtBytes(storageInfo.cuota) }}
                </span>
              </div>
              <div class="storage-bar">
                <div
                  class="storage-bar-fill"
                  :class="storageClase"
                  :style="{ width: Math.min(storageInfo.porcentaje, 100) + '%' }"
                ></div>
              </div>
              <div class="u-b372d39f">
                <span class="u-54235c19"> {{ storageInfo.porcentaje }}% usado </span>
                <span :class="'storage-badge ' + (storagePersistente ? 'ok' : 'warn')">
                  {{ storagePersistente ? '✓ Persistente' : '⚠ Sin garantía' }}
                </span>
              </div>
              <div class="u-ad88f8d7">
                <span v-if="esNativoApp">
                  Almacenamiento persistente por defecto. Android no borra los datos de apps instaladas.
                </span>
                <span v-else-if="storagePersistente">
                  El navegador no borrará tus datos automáticamente. La sincronización en la nube y la copia en este
                  teléfono siguen siendo tu red de seguridad.
                </span>
                <span v-else>
                  ⚠ El navegador puede borrar los datos si el dispositivo se queda sin espacio o no abres la app por
                  mucho tiempo. <b>Activa la sincronización en la nube</b> para tener una copia fuera de este teléfono.
                </span>
              </div>
              <button
                v-if="!esNativoApp && !storagePersistente"
                class="btn ghost u-243faaff"
                @click="pedirPersistenciaStorage"
              >
                <icon name="lock" :size="12" :color="'var(--mut)'"></icon> Solicitar almacenamiento persistente
              </button>
            </div>

            <!-- Añadido oleada 2: versión puesta, última comprobación
                 y Buscar sin saltar de panel. -->
            <FilaActualizaciones
              @detalles="
                ui.ajustesAbierto = false;
                ui.statusPanelAbierto = true;
              "
            />

            <!-- W-P6: instalar la app (solo cuando el navegador ofrece el
               prompt; en la app nativa o ya instalada no hay nada que hacer). -->
            <div v-if="puedeInstalar && !correInstalada()" class="set-row">
              <span class="lbl"><icon name="download" :size="18"></icon> Instalar app</span>
              <button class="btn ghost u-3dcdb356" @click="instalar">Instalar</button>
            </div>
            <div class="u-a633f5e7">Último cambio y workflows de GitHub.</div>

            <div class="ajustes-borrar">
              <div class="set-row">
                <span class="lbl"><icon name="trash" :size="18"></icon> Borrar</span>
              </div>
              <button class="btn bad" data-accion="borrar-todo" @click="backup.borrarTodo()">
                <icon name="trash" :size="16" color="#fff"></icon> Borrar todo de este teléfono
              </button>
              <div class="u-a633f5e7">
                Borra los datos de este teléfono y cierra la sesión de la nube aquí. Si hay varias tiendas, eliges si
                borrar solo la abierta o todas. Te diremos qué pasa con la nube y con las copias antes de borrar. No se
                puede deshacer.
              </div>
            </div>
          </div>
        </template>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, nextTick } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { esNativo } from '../services/platform';
import { fmtFH, fmtUltimaSync } from '../utils/formato';
import { useConfigStore } from '../stores/useConfigStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useComprasStore } from '../stores/useComprasStore';
import { agregadosArranque } from '../stores/agregadosArranque';
import { useUIStore } from '../stores/useUIStore';
import { useBackupStore } from '../stores/useBackupStore';
import { useNotificacionesStore } from '../stores/useNotificacionesStore';
import { useStorageInfo } from '../composables/useStorageInfo';
import { validarPinNuevo } from '../services/pin';
import { establecerClaveSesionPin, olvidarClaveSesionPin } from '../services/claveRespaldo';
import { puedeInstalar, instalarApp, correInstalada } from '../services/instalacion';
import { toastMsg } from '../utils/toast';
import { teclaActiva } from '../utils/teclado';
import AjustesTiendaPantalla from './ajustes/AjustesTiendaPantalla.vue';
import AjustesTiendas from './ajustes/AjustesTiendas.vue';
import { leerRegistro, tiendaCargada } from '../services/registroTiendas';
import FilaActualizaciones from './FilaActualizaciones.vue';
import CambioTelefonoGuia from './CambioTelefonoGuia.vue';
import { TOAST } from '../constants';
// Versión real desde package.json (recorte 2026-12-22): antes Acerca de
// decía «Versión 6.0» a mano y quedó falsa al subir a 7.2.0.
import { version as versionApp } from '../../package.json';

defineOptions({ name: 'AjustesModal' });

defineProps({
  otraPestana: { type: Boolean, default: false },
});

const configStore = useConfigStore();
const ui = useUIStore();
const backup = useBackupStore();
const notificaciones = useNotificacionesStore();
const productosStore = useProductosStore();
const ventasStore = useVentasStore();
const comprasStore = useComprasStore();
// Oleada 4: conteos del agregado de arranque mientras el historial no
// esté en memoria (abrir Ajustes no debe cargar miles de ventas).
const conteoVentas = computed(() =>
  ventasStore.cargado
    ? ventasStore.ventas.length
    : (agregadosArranque.value?.conteos.ventas ?? ventasStore.ventas.length)
);
const conteoCompras = computed(() =>
  comprasStore.cargado
    ? comprasStore.compras.length
    : (agregadosArranque.value?.conteos.compras ?? comprasStore.compras.length)
);

const cfg = configStore.cfg;

// HITO 3: los interruptores de turnos y de modo empleado se mudaron a la sección "Turnos y empleados" (Menú Más) para no duplicarlos. La reorganización completa de Ajustes es otro hito.

// ===== MENÚ DE SECCIONES (2026-12-06) =====
// La sección abierta vive en el store (ui.ajustesSeccion) para que el
// botón atrás de Android vuelva al menú sin cerrar Ajustes (main.ts).
const TITULOS_SECCION: Record<string, string> = {
  tienda: 'Mi tienda',
  tiendas: 'Tiendas',
  pantalla: 'Pantalla',
  datos: 'Datos y seguridad',
  ventas: 'Ventas e inventario',
  notificaciones: 'Notificaciones y avisos',
  mantenimiento: 'Mantenimiento',
};
const tituloSeccion = computed(() => TITULOS_SECCION[ui.ajustesSeccion ?? ''] ?? 'Ajustes');

// ===== MULTI-TIENDA (entrada del menú) =====
// El registro vive en localStorage (services/registroTiendas): se
// relee al abrir Ajustes y cuando la sección Tiendas avisa de un
// cambio (crear/renombrar/eliminar), para que el menú pase de entrada
// discreta a selector destacado sin recargar.
const registroTiendas = ref(leerRegistro());
const totalTiendas = computed(() => registroTiendas.value.tiendas.length);
const hayVariasTiendas = computed(() => totalTiendas.value > 1);
const nombreTiendaActiva = computed(() => {
  // La cargada en esta pestaña, no la activa del registro (otra
  // pestaña pudo cambiarla): la copia de arriba es de la abierta.
  const activa = registroTiendas.value.tiendas.find((t) => t.id === tiendaCargada().id) ?? tiendaCargada();
  const cfgNombre = String(cfg.nombre ?? '').trim();
  if (activa?.id === 'principal' && cfgNombre && cfgNombre !== 'Tienda Pro') return cfgNombre;
  return activa?.nombre ?? 'Tienda Pro';
});
function refrescarRegistroTiendas() {
  registroTiendas.value = leerRegistro();
}

// Un solo botón «Exportar respaldo» que pregunta cómo: al tocarlo se
// muestran las dos opciones (cifrado recomendado / sin cifrar).
const elegirExportar = ref(false);
const elegirExportarTodas = ref(false);

function cerrar() {
  ui.ajustesSeccion = null;
  elegirExportar.value = false;
  elegirExportarTodas.value = false;
  ui.ajustesAbierto = false;
}

/** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) cerrar();
}

/** W-P6: muestra el diálogo de instalación del navegador. */
async function instalar(): Promise<void> {
  const aceptado = await instalarApp();
  toastMsg(aceptado ? 'Instalando Tienda Pro…' : 'Puedes instalarla cuando quieras desde Ajustes → Mantenimiento');
}

function accionGuiaCambioTelefono(accion: 'exportar' | 'comprobar' | 'importar') {
  if (accion === 'exportar') elegirExportar.value = true;
  else if (accion === 'comprobar') backup.triggerComprobar();
  else backup.triggerImport();
}

function exportarElegido(cifrado: boolean) {
  elegirExportar.value = false;
  if (cifrado) void backup.exportarCifrado();
  else void backup.exportar();
}

function exportarTodasElegido(cifrado: boolean) {
  elegirExportarTodas.value = false;
  if (cifrado) void backup.exportarTodasCifrado();
  else void backup.exportarTodas();
}

// ===== PIN: nuevo + repetición + botón (#44) =====
// Antes: un solo campo que guardaba al perder el foco y un interruptor
// que se encendía (y se persistía) antes de teclear nada: un error de
// dedo dejaba un PIN desconocido, o pinActivo sin PIN, y exportar /
// restaurar / borrar quedaban bloqueados sin salida. Ahora:
// - Sin PIN guardado, encender el interruptor solo abre el formulario;
//   el interruptor sigue apagado y nada se persiste hasta «Guardar PIN»
//   con los dos campos iguales. Cancelar cierra sin tocar nada.
// - Cambiar un PIN guardado pide el actual (como antes) y también
//   exige repetir el nuevo.
// - Desactivar pide el actual (como antes).
// - Reactivar un PIN desactivado también pide el anterior (zona D):
//   antes el interruptor lo revivía sin demostrarlo y quien tuviera el
//   teléfono desbloqueado dejaba al dueño fuera de las operaciones
//   sensibles con un PIN que solo el dueño conoce.
const pinNuevo = ref('');
const pinRepite = ref('');
const errorPin = ref('');
const creandoPin = ref(false);
const pinGuardado = computed(() => Boolean(cfg.pin));
/** El interruptor solo refleja un PIN guardado Y activo. */
const interruptorPin = computed(() => Boolean(cfg.pinActivo && cfg.pin));
const formularioPinVisible = computed(
  () => creandoPin.value || interruptorPin.value || Boolean(cfg.pinActivo && !cfg.pin)
);

function limpiarFormularioPin() {
  pinNuevo.value = '';
  pinRepite.value = '';
  errorPin.value = '';
}

function cancelarCrearPin() {
  creandoPin.value = false;
  limpiarFormularioPin();
  // Estado heredado pinActivo sin PIN: apagarlo de verdad al cancelar,
  // para que no quede un candado sin llave persistido.
  if (cfg.pinActivo && !cfg.pin) {
    cfg.pinActivo = false;
    guardarCfg();
  }
}

async function guardarPinNuevo() {
  const v = pinNuevo.value.trim();
  const valido = validarPinNuevo(v);
  if (!valido.ok) {
    errorPin.value = valido.error;
    return toastMsg(valido.error, TOAST.BAD);
  }
  if (v !== pinRepite.value.trim()) {
    // No se guarda nada: el PIN anterior (si lo hay) sigue valiendo y
    // el interruptor no se mueve. Se limpia la repetición para teclearla
    // otra vez mirando el primer campo.
    pinRepite.value = '';
    errorPin.value = 'Los dos PIN no coinciden. Escríbelo otra vez.';
    return toastMsg(errorPin.value, TOAST.BAD);
  }
  const aplicar = async () => {
    cfg.pin = v;
    cfg.pinActivo = true;
    creandoPin.value = false;
    limpiarFormularioPin();
    // P2-C (1.11): el PIN está en claro solo en este momento: derivar la
    // clave de sesión del autosave ahora (solo en memoria). Los autosaves
    // que se escriban a partir de aquí salen cifrados con el PIN; los
    // anteriores siguen abriéndose con el PIN que tenían.
    void establecerClaveSesionPin(v);
    await configStore.guardarCfg(); // hashea antes de persistir
    toastMsg('PIN guardado');
  };
  // Cambiar un PIN ya configurado pide el PIN ACTUAL aunque esté
  // desactivado (zona D: si no, quien tenga el teléfono desbloqueado
  // podría poner el suyo y quedarse con las operaciones sensibles).
  // Crear el primero no: aún no hay PIN que pedir. Cancelar el prompt
  // no cambia nada (los campos quedan).
  if (cfg.pin)
    ui.pedirPin(() => void aplicar(), {
      aunqueDesactivado: true,
      msg: cfg.pinActivo ? 'Ingresa tu PIN actual' : 'Ingresa tu PIN anterior para cambiarlo',
    });
  else await aplicar();
}

// Al desactivar el PIN, la clave de sesión derivada de él deja de usarse
// para los autosaves nuevos (pasan a la clave del dispositivo). Los
// autosaves viejos cifrados con el PIN se siguen abriendo con ese PIN.
function cambiarPinActivo(evento: Event) {
  const interruptor = evento.target as HTMLInputElement;
  const quiereEncender = interruptor.checked;
  // El DOM ya cambió su checked al tocarlo y Vue no lo repinta si el
  // valor atado no cambió entre renders (apagado -> apagado al abrir el
  // formulario, encendido -> encendido al pedir el PIN para apagar):
  // se fuerza al valor real en el siguiente tick.
  void nextTick(() => {
    interruptor.checked = interruptorPin.value;
  });
  if (quiereEncender) {
    if (cfg.pin) {
      // Reactivar un PIN ya guardado exige demostrar el anterior
      // (zona D): revive el mismo, pero solo tras verificarlo. El
      // interruptor sigue apagado hasta entonces (está atado a
      // interruptorPin) y cancelar o fallar lo deja desactivado.
      void nextTick(() => {
        ui.pedirPin(
          () => {
            cfg.pinActivo = true;
            guardarCfg();
          },
          { aunqueDesactivado: true, msg: 'Ingresa tu PIN anterior para reactivarlo' }
        );
      });
    } else if (creandoPin.value) {
      // Segundo toque con el formulario abierto y el interruptor aún
      // apagado = cancelar la creación sin guardar nada.
      cancelarCrearPin();
    } else {
      // Solo abrir el formulario: ni pinActivo ni persistencia todavía.
      creandoPin.value = true;
      limpiarFormularioPin();
    }
    return;
  }
  // Apagar: con PIN guardado y activo pide el actual; el interruptor
  // está atado a interruptorPin, así que sin verificar sigue encendido
  // en el siguiente repintado. Cancelar lo deja activo.
  if (cfg.pin && cfg.pinActivo) {
    void nextTick(() => {
      ui.pedirPin(() => {
        cfg.pinActivo = false;
        olvidarClaveSesionPin();
        limpiarFormularioPin();
        guardarCfg();
      });
    });
    return;
  }
  cfg.pinActivo = false;
  olvidarClaveSesionPin();
  guardarCfg();
}

const esNativoApp = computed(() => esNativo());
const soportaNotif = computed(() => notificaciones.soportaNotif);

// ===== ALMACENAMIENTO =====
const { storagePersistente, storageInfo, pedirPersistenciaStorage, actualizarInfoStorage, fmtBytes, storageClase } =
  useStorageInfo();

onMounted(actualizarInfoStorage);
// «Último respaldo» es el más reciente entre el snapshot automático y
// la carpeta: se refresca al abrir Ajustes y al entrar en la sección
// (la carpeta solo se lee bajo demanda).
onMounted(() => {
  backup.actualizarUltimoRespaldo();
  // La copia previa a la última importación puede existir de una
  // sesión anterior: sin releerla, el botón de deshacer no saldría.
  void backup.cargarPreImportInfo();
});
watch(
  () => ui.ajustesSeccion,
  (s) => {
    if (s === 'datos') {
      backup.actualizarUltimoRespaldo();
      void backup.cargarPreImportInfo();
    }
  }
);
watch(
  () => ui.ajustesAbierto,
  (v) => {
    if (v) {
      actualizarInfoStorage();
      refrescarRegistroTiendas();
    } else {
      // Al cerrar, la próxima apertura arranca en el menú, no en la
      // última sección visitada.
      ui.ajustesSeccion = null;
      elegirExportar.value = false;
      elegirExportarTodas.value = false;
      // #44: cerrar a mitad de crear el PIN no guarda nada ni deja el
      // formulario (con el PIN tecleado) esperando a la próxima vez.
      creandoPin.value = false;
      limpiarFormularioPin();
    }
  }
);

// ===== CONFIG =====
function guardarCfg() {
  return configStore.guardarCfg();
}

function cambiarTema(t: 'light' | 'dark' | 'auto') {
  // El watcher de App.vue aplica el tema efectivo al cambiar la
  // preferencia (con «auto» manda el sistema), así que este ajuste y
  // el botón del encabezado cambian lo mismo.
  configStore.cambiarTema(t);
}

// A-M6: valor actual de la escala para el aria-label dinámico de los
// botones A−/A+ («Aumentar tamaño de letra, actual 1,25×»). Con coma
// decimal, como se escribe en español.
const etiquetaEscala = computed(() => String(Number(cfg.fontScale) || 1).replace('.', ','));

function cambiarEscalaFont(delta: number) {
  const opciones = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2];
  let idx = opciones.indexOf(Number(cfg.fontScale));
  if (idx < 0) {
    idx = opciones.reduce(
      (best, v, i) =>
        Math.abs(v - Number(cfg.fontScale)) < Math.abs(opciones[best] - Number(cfg.fontScale)) ? i : best,
      0
    );
  }
  idx += delta;
  if (idx < 0) idx = 0;
  if (idx >= opciones.length) idx = opciones.length - 1;
  cfg.fontScale = opciones[idx];
  aplicarEscalaFont();
  guardarCfg();
}

function aplicarEscalaFont() {
  const val = Number(cfg.fontScale) || 1;
  try {
    document.documentElement.style.setProperty('--font-scale', String(val));
  } catch {
    // Best-effort (P2-B, 4.6): la escala de fuente es cosmética; si el DOM
    // no deja aplicarla, la app sigue con la escala anterior.
  }
}

// ===== NOTIFICACIONES =====
const { pedirPermisoNotif, desactivarNotif, probarNotif } = notificaciones;
</script>

<style scoped>
.ajustes-menu-row {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  width: 100%;
  text-align: left;
  background: none;
  border: none;
  border-bottom: 1px solid var(--brd);
  padding: 0.75rem 0.2rem;
  cursor: pointer;
  color: var(--txt);
  font-size: 0.9rem;
}

.ajustes-menu-row:active {
  background: var(--bg);
}

.ajustes-menu-txt {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  min-width: 0;
}

.ajustes-menu-txt small {
  font-size: 0.75rem;
  color: var(--mut);
  font-weight: 400;
}

.ajustes-menu-flecha {
  color: var(--mut);
  font-size: 1.2rem;
  line-height: 1;
}

/* Entrada discreta a Tiendas cuando solo hay una: texto menor y
   atenuado, sin competir con las secciones del menú. */
.ajustes-menu-discreta {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  text-align: left;
  background: none;
  border: none;
  padding: 0.65rem 0.2rem 0.2rem;
  cursor: pointer;
  color: var(--mut);
  font-size: 0.8rem;
}

.ajustes-menu-discreta span:nth-child(2) {
  flex: 1;
}

.ajustes-borrar {
  margin-top: 1rem;
  padding-top: 0.8rem;
  border-top: 1px solid var(--brd);
}

.ajustes-volver {
  font-size: 0.85rem;
  padding: 0;
  margin-bottom: 0.2rem;
}

.font-preview {
  background: var(--bg);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
  padding: 0.6rem 0.7rem;
  margin: 0.4rem 0;
  line-height: 1.4;
}

.tema-seg {
  display: flex;
  border: 1px solid var(--brd);
  border-radius: 8px;
  overflow: hidden;
}

.tema-seg button {
  background: none;
  border: none;
  padding: 0.45rem 0.65rem;
  min-height: 2.5rem;
  font-size: 0.8rem;
  color: var(--mut);
  cursor: pointer;
}

.tema-seg button.activo {
  background: var(--pri);
  color: #fff;
  font-weight: 700;
}

.aviso-ayuda {
  font-size: 0.75rem;
  color: var(--mut);
  margin: -0.3rem 0 0.5rem;
}
</style>
