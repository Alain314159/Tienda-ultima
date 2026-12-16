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
          Ajustes de la tienda: mi tienda, pantalla, datos y seguridad, ventas e inventario y más.
        </DialogDescription>
        <!-- ==================== MENÚ (6 secciones + Borrar todos los datos, que es una acción aparte, no una sección: W5 2026-12-09) ==================== -->
        <template v-if="!ui.ajustesSeccion">
          <DialogTitle as="div" class="modal-title"><icon name="settings" :size="20"></icon> Ajustes</DialogTitle>

          <div
            v-if="otraPestana"
            style="
              background: rgb(245 158 11 / 12%);
              border: 1px solid var(--warn);
              border-radius: 8px;
              padding: 0.6rem;
              margin: 0.5rem 0;
              font-size: 0.78rem;
              color: var(--warn-txt);
            "
          >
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

          <button class="ajustes-menu-row" data-menu="pantalla" @click="ui.ajustesSeccion = 'pantalla'">
            <icon name="sun" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Pantalla</b>
              <small>Tamaño de letra, tema claro u oscuro y búsqueda global</small>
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
              <small>Calculadora de billetes, escáner de código y stock mínimo</small>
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

          <button class="ajustes-menu-row" data-menu="acerca" @click="ui.ajustesSeccion = 'acerca'">
            <icon name="info" :size="20"></icon>
            <span class="ajustes-menu-txt">
              <b>Acerca de Tienda Pro</b>
              <small>Versión, datos y almacenamiento</small>
            </span>
            <span class="ajustes-menu-flecha">›</span>
          </button>

          <div class="ajustes-borrar">
            <button class="btn bad" data-accion="borrar-todo" @click="backup.borrarTodo()">
              <icon name="trash" :size="16" color="#fff"></icon> Borrar todos los datos
            </button>
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem">
              Elimina permanentemente productos, ventas, compras, gastos, socios, asientos, pasivos, etc. No se puede
              deshacer.
            </div>
          </div>

          <button class="btn ghost" style="margin-top: 0.8rem" @click="cerrar">Cerrar</button>
        </template>

        <!-- ==================== SECCIÓN ABIERTA ==================== -->
        <template v-else>
          <button class="link-btn ajustes-volver" @click="ui.ajustesSeccion = null">‹ Volver</button>
          <DialogTitle as="div" class="modal-title">{{ tituloSeccion }}</DialogTitle>

          <!-- 1. MI TIENDA -->
          <div v-if="ui.ajustesSeccion === 'tienda'" data-seccion="tienda">
            <div class="set-row">
              <label class="lbl" for="aj-nombre"><icon name="store" :size="18"></icon> Nombre de tienda</label>
              <input
                id="aj-nombre"
                v-model="cfg.nombre"
                type="text"
                autocorrect="on"
                autocapitalize="sentences"
                style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
                @change="guardarCfg"
              />
            </div>
            <div class="set-row">
              <label class="lbl" for="aj-direccion"
                ><icon name="map-pin" :size="18"></icon> Dirección (lista de precios)</label
              >
              <input
                id="aj-direccion"
                v-model="cfg.contactoDireccion"
                type="text"
                placeholder="Calle y número"
                autocorrect="on"
                autocapitalize="sentences"
                style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
                @change="guardarCfg"
              />
            </div>
            <div class="set-row">
              <label class="lbl" for="aj-telefonos"><icon name="phone" :size="18"></icon> Teléfonos</label>
              <input
                id="aj-telefonos"
                v-model="cfg.contactoTelefonos"
                type="text"
                placeholder="Ej.: 00000000 · 00000000"
                style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
                @change="guardarCfg"
              />
            </div>
            <div class="set-row">
              <label class="lbl" for="aj-grupo-wa"
                ><icon name="message-circle" :size="18"></icon> Grupo de WhatsApp</label
              >
              <input
                id="aj-grupo-wa"
                v-model="cfg.contactoGrupoWa"
                type="text"
                placeholder="https://chat.whatsapp.com/..."
                style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
                @change="guardarCfg"
              />
            </div>
          </div>

          <!-- 2. PANTALLA -->
          <div v-if="ui.ajustesSeccion === 'pantalla'" data-seccion="pantalla">
            <div class="set-row">
              <span class="lbl"><icon name="list" :size="18"></icon> Tamaño de letra</span>
              <div style="display: flex; align-items: center; gap: 0.4rem">
                <button
                  class="font-scale-btn"
                  :disabled="cfg.fontScale <= 1"
                  :aria-label="'Reducir tamaño de letra, actual ' + etiquetaEscala + '×'"
                  @click="cambiarEscalaFont(-1)"
                >
                  A−
                </button>
                <button
                  class="font-scale-btn"
                  :disabled="cfg.fontScale >= 2"
                  :aria-label="'Aumentar tamaño de letra, actual ' + etiquetaEscala + '×'"
                  @click="cambiarEscalaFont(1)"
                >
                  A+
                </button>
              </div>
            </div>
            <div class="font-preview" :style="{ fontSize: 'calc(0.9rem * ' + Number(cfg.fontScale) + ')' }">
              Así se ve el texto con este tamaño
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.6rem">
              Aumenta o reduce el tamaño de todas las letras de la app (1× a 2×).
            </div>

            <div class="set-row">
              <span class="lbl"><icon name="sun" :size="18"></icon> Tema</span>
              <div class="tema-seg">
                <button :class="{ activo: cfg.tema !== 'dark' }" @click="cambiarTema('light')">Claro</button>
                <button :class="{ activo: cfg.tema === 'dark' }" @click="cambiarTema('dark')">Oscuro</button>
              </div>
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.6rem">
              El botón del encabezado cambia lo mismo.
            </div>

            <div class="set-row">
              <span class="lbl"><icon name="search" :size="18"></icon> Búsqueda global</span>
              <label class="switch">
                <input
                  type="checkbox"
                  :checked="configStore.busquedaGlobalActiva !== false"
                  aria-label="Búsqueda global"
                  @change="
                    cfg.busquedaGlobalActiva = ($event.target as HTMLInputElement).checked;
                    guardarCfg();
                  "
                />
                <span class="slider"></span>
              </label>
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
              Muestra u oculta el buscador global en la barra superior.
            </div>
          </div>

          <!-- 3. DATOS Y SEGURIDAD -->
          <div v-if="ui.ajustesSeccion === 'datos'" data-seccion="datos">
            <div class="set-row">
              <span class="lbl"><icon name="lock" :size="18"></icon> PIN operaciones sensibles</span>
              <label class="switch">
                <input
                  type="checkbox"
                  v-model="cfg.pinActivo"
                  aria-label="PIN operaciones sensibles"
                  @change="cambiarPinActivo"
                />
                <span class="slider"></span>
              </label>
            </div>
            <div v-if="cfg.pinActivo" style="margin-top: 0.3rem; margin-bottom: 0.6rem">
              <!-- Nunca bindear cfg.pin directo: ahí vive el HASH pbkdf2 (83 chars).
                 El campo es solo para escribir un PIN NUEVO; vacío = conservar el
                 actual. Antes: el hash colaba al input (maxlength=6 lo hacía
                 ineditable y editarlo a medias corrompía el PIN guardado). -->
              <label
                for="aj-pin-nuevo"
                style="display: block; font-size: 0.88rem; font-weight: 600; color: var(--txt-2); margin-bottom: 0.3rem"
                >PIN nuevo</label
              >
              <input
                id="aj-pin-nuevo"
                v-model="pinNuevo"
                type="password"
                :placeholder="pinGuardado ? 'Nuevo PIN (vacío = sin cambio)' : 'PIN (4 a 6 dígitos)'"
                maxlength="6"
                inputmode="numeric"
                @change="guardarPinNuevo"
              />
              <div v-if="pinGuardado" style="font-size: 0.75rem; opacity: 0.65; margin-top: 0.15rem">
                PIN configurado ✓
              </div>
            </div>

            <button
              class="btn pri"
              :disabled="backup.exportando || backup.importando"
              @click="elegirExportar = !elegirExportar"
            >
              <icon name="download" :size="16" color="#fff"></icon>
              {{ backup.exportando ? 'Exportando…' : 'Exportar respaldo' }}
            </button>
            <div v-if="elegirExportar" style="display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.4rem">
              <button
                class="btn pri"
                style="background: linear-gradient(135deg, #7c3aed 0%, #5b21b6 100%)"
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
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem">
              El respaldo sin cifrar lo puede leer cualquiera con el archivo. El cifrado pide una contraseña y es el
              recomendado si el archivo va a salir del teléfono.
            </div>
            <button class="btn ghost" @click="backup.triggerImport" :disabled="backup.exportando || backup.importando">
              <icon name="upload" :size="16" :color="'var(--mut)'"></icon>
              {{ backup.importando ? 'Importando…' : 'Importar datos' }}
            </button>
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
              type="file"
              id="impFile"
              accept=".json,.gz,application/json,application/gzip"
              aria-label="Elegir archivo de respaldo para importar"
              tabindex="-1"
              style="position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; pointer-events: none"
              @change="backup.onImportFile"
            />

            <div class="set-row" style="padding-top: 0.6rem; border-top: 1px solid var(--brd); margin-top: 0.6rem">
              <span class="lbl"><icon name="package" :size="18"></icon> Respaldo automático</span>
              <!-- A-P3 (regresión de B11): el panel casero NO puede vivir
                   sobre el Dialog (su capa desactiva los clics y atrapa el
                   foco fuera de él): se cierra Ajustes al abrirlo y se
                   vuelve al cerrarlo (ver App.vue). -->
              <button
                class="btn ghost"
                style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
                @click="
                  ui.ajustesAbierto = false;
                  ui.backupPanelAbierto = true;
                "
              >
                Ver respaldos
              </button>
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem">
              Último respaldo:
              {{ backup.ultimoRespaldo ? fmtFH(backup.ultimoRespaldo.fecha) : 'ninguno todavía' }}. El respaldo
              automático se guarda <b>cifrado</b>: con tu PIN cuando lo has introducido en esta sesión, y si no, con una
              clave guardada solo en este teléfono. Los respaldos viejos sin cifrar se siguen pudiendo restaurar.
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
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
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
            <div class="set-row">
              <span class="lbl"><icon name="barcode" :size="18"></icon> Escanear código de barras al vender</span>
              <label class="switch">
                <input
                  type="checkbox"
                  v-model="cfg.escanerCodigoActivo"
                  aria-label="Escanear código de barras al vender"
                  @change="guardarCfg"
                />
                <span class="slider"></span>
              </label>
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
              Al terminar una venta, ofrece un recibo con los productos, el total, el método de pago y el vuelto, para
              compartirlo por WhatsApp o guardarlo en PDF. Viene apagado por defecto.
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
              Muestra el botón <b>Escanear código</b> en Ventas: apunta la cámara al código de barras del producto
              (EAN-13, UPC o Code128) y entra directo al carrito. Viene apagado por defecto; cada producto necesita su
              código guardado (Inventario → Editar producto → Código de barras).
            </div>

            <div class="set-row">
              <label class="lbl" for="aj-stock-min">Stock mínimo por defecto</label>
              <input
                id="aj-stock-min"
                v-model.number="cfg.stockMinDefault"
                type="number"
                inputmode="numeric"
                min="0"
                style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                @change="guardarCfg"
              />
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
              El número que se pone solo al crear un producto nuevo.
            </div>
          </div>

          <!-- 5. NOTIFICACIONES Y AVISOS -->
          <div v-if="ui.ajustesSeccion === 'notificaciones'" data-seccion="notificaciones">
            <div
              v-if="!soportaNotif"
              class="info-box"
              style="
                background: rgb(220 38 38 / 10%);
                color: var(--bad-txt);
                border-color: var(--bad);
                font-size: 0.75rem;
              "
            >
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
              <input
                id="aj-hora-arqueo"
                v-model="cfg.horaArqueo"
                type="time"
                style="width: auto; margin: 0; padding: 0.3rem 0.5rem"
                @change="guardarCfg"
              />
            </div>
            <button class="btn ghost" style="margin-top: 0.3rem; font-size: 0.78rem" @click="probarNotif">
              Probar notificación
            </button>

            <!-- A-P5: mismo patrón que los grupos del historial
                 (role="button" + aria-expanded + teclaActiva): antes era
                 un div con solo @click, inoperable por teclado. El
                 aria-label contiene el texto visible (WCAG 2.5.3). -->
            <div
              class="set-row"
              style="cursor: pointer; padding-top: 0.6rem; border-top: 1px solid var(--brd); margin-top: 0.6rem"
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
                :style="ui.umbralesAbierto ? 'transform:rotate(180deg)' : ''"
              ></icon>
            </div>
            <div v-if="ui.umbralesAbierto">
              <div class="set-row">
                <label class="lbl" for="aj-umbral-cierre">Cierre pendiente</label>
                <input
                  id="aj-umbral-cierre"
                  v-model.number="cfg.umbralDiasCierre"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                  @change="guardarCfg"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar si un período lleva más de {{ cfg.umbralDiasCierre }} días sin cerrar.
              </div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-mermas">Mermas por semana</label>
                <input
                  id="aj-umbral-mermas"
                  v-model.number="cfg.umbralMermasSemana"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                  @change="guardarCfg"
                />
              </div>
              <div class="aviso-ayuda">Avisar si hay más de {{ cfg.umbralMermasSemana }} mermas en una semana.</div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-faltantes">Faltantes por mes</label>
                <input
                  id="aj-umbral-faltantes"
                  v-model.number="cfg.umbralFaltantesMes"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                  @change="guardarCfg"
                />
              </div>
              <div class="aviso-ayuda">Avisar si hay más de {{ cfg.umbralFaltantesMes }} faltantes en un mes.</div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-sobrantes">Sobrantes por mes</label>
                <input
                  id="aj-umbral-sobrantes"
                  v-model.number="cfg.umbralSobrantesMes"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                  @change="guardarCfg"
                />
              </div>
              <div class="aviso-ayuda">Avisar si hay más de {{ cfg.umbralSobrantesMes }} sobrantes en un mes.</div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-backup">Días sin respaldo</label>
                <input
                  id="aj-umbral-backup"
                  v-model.number="cfg.umbralBackupDias"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                  @change="guardarCfg"
                />
              </div>
              <div class="aviso-ayuda">Avisar si llevas más de {{ cfg.umbralBackupDias }} días sin respaldo.</div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-sin-mov">Días sin movimiento</label>
                <input
                  id="aj-umbral-sin-mov"
                  v-model.number="cfg.umbralSinMovimientoDias"
                  type="number"
                  inputmode="numeric"
                  min="7"
                  style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                  @change="guardarCfg"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar por productos que llevan más de {{ cfg.umbralSinMovimientoDias }} días sin venderse.
              </div>
              <div class="set-row">
                <label class="lbl" for="aj-umbral-descuento">Descuento que avisa</label>
                <input
                  id="aj-umbral-descuento"
                  v-model.number="cfg.umbralDescuentoPct"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  max="100"
                  style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
                  @change="guardarCfg"
                />
              </div>
              <div class="aviso-ayuda">
                Avisar si en una venta el descuento pasa de {{ cfg.umbralDescuentoPct }} %. La app no bloquea el
                descuento, solo avisa.
              </div>
            </div>
          </div>

          <!-- 6. ACERCA DE TIENDA PRO -->
          <div v-if="ui.ajustesSeccion === 'acerca'" data-seccion="acerca">
            <div style="font-size: 0.78rem; color: var(--mut); margin-bottom: 0.6rem">
              Versión 6.0 · Datos locales<br />
              {{ productosStore.productos.length }} productos · {{ conteoVentas }} ventas · {{ conteoCompras }} compras
            </div>

            <div class="set-row" style="padding-top: 0.6rem; border-top: 1px solid var(--brd); margin-top: 0.6rem">
              <span class="lbl"><icon name="package" :size="18"></icon> Almacenamiento local</span>
            </div>
            <div
              style="
                background: var(--bg);
                border-radius: var(--r-sm);
                padding: 0.7rem;
                margin-bottom: 0.6rem;
                font-size: 0.78rem;
              "
            >
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.3rem">
                <span style="color: var(--mut); font-weight: 700">Uso de disco</span>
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
              <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 0.35rem">
                <span style="color: var(--mut); font-size: 0.75rem"> {{ storageInfo.porcentaje }}% usado </span>
                <span :class="'storage-badge ' + (storagePersistente ? 'ok' : 'warn')">
                  {{ storagePersistente ? '✓ Persistente' : '⚠ Best-effort' }}
                </span>
              </div>
              <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.5rem; line-height: 1.5">
                <span v-if="esNativoApp">
                  Almacenamiento persistente por defecto. Android no borra los datos de apps instaladas.
                </span>
                <span v-else-if="storagePersistente">
                  El navegador no borrara tus datos automaticamente. La sincronización en la nube y el backup local
                  siguen siendo tu red de seguridad.
                </span>
                <span v-else>
                  ⚠ El navegador puede borrar los datos si el dispositivo se queda sin espacio o no abres la app por
                  mucho tiempo. <b>Activa la sincronización en la nube</b> para tener un respaldo fuera del dispositivo.
                </span>
              </div>
              <button
                v-if="!esNativoApp && !storagePersistente"
                class="btn ghost"
                style="width: auto; margin: 0.5rem 0 0; padding: 0.4rem 0.8rem; font-size: 0.75rem"
                @click="pedirPersistenciaStorage"
              >
                <icon name="lock" :size="12" :color="'var(--mut)'"></icon> Solicitar almacenamiento persistente
              </button>
            </div>

            <div class="set-row">
              <span class="lbl"><icon name="file" :size="18"></icon> Actualizaciones de la app</span>
              <!-- A-P3: igual que Ver respaldos (ver arriba). -->
              <button
                class="btn ghost"
                style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
                @click="
                  ui.ajustesAbierto = false;
                  ui.statusPanelAbierto = true;
                "
              >
                Abrir
              </button>
            </div>

            <!-- W-P6: instalar la app (solo cuando el navegador ofrece el
               prompt; en la app nativa o ya instalada no hay nada que hacer). -->
            <div v-if="puedeInstalar && !correInstalada()" class="set-row">
              <span class="lbl"><icon name="download" :size="18"></icon> Instalar app</span>
              <button
                class="btn ghost"
                style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
                @click="instalar"
              >
                Instalar
              </button>
            </div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem">
              Último cambio y workflows de GitHub.
            </div>
          </div>
        </template>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { esNativo } from '../services/platform';
import { fmtFH } from '../utils/formato';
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
import { TOAST } from '../constants';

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
  pantalla: 'Pantalla',
  datos: 'Datos y seguridad',
  ventas: 'Ventas e inventario',
  notificaciones: 'Notificaciones y avisos',
  acerca: 'Acerca de Tienda Pro',
};
const tituloSeccion = computed(() => TITULOS_SECCION[ui.ajustesSeccion ?? ''] ?? 'Ajustes');

// Un solo botón «Exportar respaldo» que pregunta cómo: al tocarlo se
// muestran las dos opciones (cifrado recomendado / sin cifrar).
const elegirExportar = ref(false);

function cerrar() {
  ui.ajustesSeccion = null;
  elegirExportar.value = false;
  ui.ajustesAbierto = false;
}

/** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) cerrar();
}

/** W-P6: muestra el diálogo de instalación del navegador. */
async function instalar(): Promise<void> {
  const aceptado = await instalarApp();
  toastMsg(aceptado ? 'Instalando Tienda Pro…' : 'Puedes instalarla cuando quieras desde Ajustes → Acerca');
}

function exportarElegido(cifrado: boolean) {
  elegirExportar.value = false;
  if (cifrado) void backup.exportarCifrado();
  else void backup.exportar();
}

// ===== PIN: el input escribe un PIN NUEVO, nunca el hash guardado =====
const pinNuevo = ref('');
const pinGuardado = computed(() => Boolean(cfg.pin));
async function guardarPinNuevo() {
  const v = pinNuevo.value.trim();
  // vacío = conservar el PIN actual (no tocar cfg.pin)
  if (!v) return;
  // Longitud mínima (4 dígitos, solo números): antes se aceptaba cualquier
  // cadena de hasta 6 caracteres aunque el placeholder dijera «4 dígitos».
  const valido = validarPinNuevo(v);
  if (!valido.ok) {
    pinNuevo.value = '';
    return toastMsg(valido.error, TOAST.BAD);
  }
  cfg.pin = v;
  pinNuevo.value = '';
  // P2-C (1.11): el PIN está en claro solo en este momento: derivar la
  // clave de sesión del autosave ahora (solo en memoria). Los autosaves
  // que se escriban a partir de aquí salen cifrados con el PIN; los
  // anteriores siguen abriéndose con el PIN que tenían.
  void establecerClaveSesionPin(v);
  await configStore.guardarCfg(); // hashea antes de persistir
}

// Al desactivar el PIN, la clave de sesión derivada de él deja de usarse
// para los autosaves nuevos (pasan a la clave del dispositivo). Los
// autosaves viejos cifrados con el PIN se siguen abriendo con ese PIN.
function cambiarPinActivo() {
  guardarCfg();
  if (!cfg.pinActivo) olvidarClaveSesionPin();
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
onMounted(() => backup.actualizarUltimoRespaldo());
watch(
  () => ui.ajustesSeccion,
  (s) => {
    if (s === 'datos') backup.actualizarUltimoRespaldo();
  }
);
watch(
  () => ui.ajustesAbierto,
  (v) => {
    if (v) actualizarInfoStorage();
    else {
      // Al cerrar, la próxima apertura arranca en el menú, no en la
      // última sección visitada.
      ui.ajustesSeccion = null;
      elegirExportar.value = false;
    }
  }
);

// ===== CONFIG =====
function guardarCfg() {
  return configStore.guardarCfg();
}

function cambiarTema(t: 'light' | 'dark') {
  // El watcher de App.vue aplica el data-theme al cambiar cfg.tema, así
  // que este ajuste y el botón del encabezado cambian lo mismo.
  cfg.tema = t;
  guardarCfg();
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
  padding: 0.4rem 0.9rem;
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
