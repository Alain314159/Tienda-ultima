<template>
  <section v-if="sec === 'ventas'" class="fade-up">
    <h1 class="view-title">Ventas</h1>
    <!-- Lote A10: acceso revocado — el teléfono se bloquea solo al recibir
         la revocación y borra los datos del negocio. ADR-0015: con las
         cuentas desactivadas ninguna de estas tarjetas se muestra. -->
    <div
      v-if="CUENTAS_EMPLEADOS_ACTIVO && empleadoStore.revocado"
      class="card"
      role="alert"
      style="border-left: 4px solid var(--bad-d)"
    >
      <h2 class="card-title">Tu acceso fue revocado</h2>
      <p class="muted" style="font-size: 0.85rem">
        El jefe te quitó el acceso a la tienda. Este teléfono ya no tiene los datos del negocio: se borraron al recibir
        la revocación. Si crees que es un error, habla con el jefe: tiene que crearte de nuevo.
      </p>
    </div>
    <!-- Lote A10: terminal bloqueado por el jefe — temporal, no borra nada. -->
    <div
      v-else-if="CUENTAS_EMPLEADOS_ACTIVO && empleadoStore.bloqueado && empleadoStore.haySesionEmpleado"
      class="card"
      role="alert"
      style="border-left: 4px solid var(--warn)"
    >
      <h2 class="card-title">Terminal bloqueado por el jefe</h2>
      <p class="muted" style="font-size: 0.85rem">
        No puedes vender ni cobrar abonos hasta que el jefe te desbloquee. No se borró nada: al desbloquearlo sigues
        como estabas.
      </p>
    </div>
    <!-- Lote A10: avisos del jefe — tarjeta hasta marcarlos como leídos. -->
    <template
      v-if="
        CUENTAS_EMPLEADOS_ACTIVO &&
        empleadoStore.haySesionEmpleado &&
        !empleadoStore.bloqueado &&
        !empleadoStore.revocado
      "
    >
      <div v-for="a in avisosSinLeer" :key="a.id" class="card" style="border-left: 4px solid var(--pri)">
        <div style="display: flex; gap: 0.5rem; align-items: flex-start">
          <div style="flex: 1">
            <b>Aviso del jefe</b>
            <div style="margin-top: 0.2rem">{{ a.texto }}</div>
          </div>
          <button class="btn pri btn-inline" @click="marcarAvisoLeido(a.id)">Entendido</button>
        </div>
      </div>
    </template>
    <!-- TURNO (modo empleado + cuadre por turno activo): el empleado abre y
         cierra su turno desde aquí; en modo dueño el turno vive en Reportes. -->
    <PanelTurno v-if="CUENTAS_EMPLEADOS_ACTIVO && cfg.modoEmpleado && cfg.turnosActivos" compact />
    <div v-if="!empleadoStore.bloqueado && !empleadoStore.revocado" class="card">
      <h2 class="card-title">
        <icon name="cart" :size="18" :color="sec === 'ventas' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Nueva venta
      </h2>

      <!-- FAVORITOS (#7, lote N1): los marca el jefe en Inventario
           (formulario o pulsación larga). Un toque los mete al carrito. -->
      <div v-if="favoritosConStock.length" style="margin-bottom: 0.6rem">
        <div class="det" style="font-size: 0.72rem; color: var(--mut); margin-bottom: 0.3rem">★ Favoritos</div>
        <!-- R3 P11: data-sin-swipe: la fila desplaza en horizontal; el
             swipe de cambio de sección no debe robarle el gesto.
             La máscara desvanece el borde derecho: pista visual de que
             hay más favoritos a la derecha (revisión final, FIX-F). -->
        <div
          data-sin-swipe
          style="
            display: flex;
            gap: 0.4rem;
            overflow-x: auto;
            padding-bottom: 0.2rem;
            mask-image: linear-gradient(to right, #000 88%, transparent 100%);
          "
        >
          <button
            v-for="p in favoritosConStock"
            :key="'fav-' + p.id"
            class="btn ghost"
            style="
              width: auto;
              margin: 0;
              min-height: 2.75rem;
              padding: 0.6rem 0.8rem;
              font-size: 0.78rem;
              white-space: nowrap;
            "
            @click="agregarAlCarrito(p)"
          >
            ★ {{ p.nombre }} · {{ fmt(p.precio) }}<span v-if="p.unidad">/{{ p.unidad }}</span>
          </button>
        </div>
      </div>

      <div class="search">
        <label class="sr-only" for="busq-venta">Buscar producto por nombre o código</label>
        <input
          id="busq-venta"
          ref="buscadorVentaRef"
          v-model="busqVenta"
          @focus="focusVenta = true"
          type="text"
          placeholder="Buscar producto por nombre o código..."
          autocorrect="on"
          autocapitalize="sentences"
          @click="focusVenta = true"
          @keyup.enter="agregarPrimero"
        />
      </div>
      <button
        v-if="cfg.escanerCodigoActivo"
        class="btn ghost"
        data-accion="escanear-codigo"
        style="margin-bottom: 0.2rem"
        @click="abrirEscaner"
      >
        <icon name="barcode" :size="16" :color="'var(--mut)'"></icon> Escanear código
      </button>
      <div v-if="focusVenta" class="drop-static">
        <div class="drop-head">
          <span>{{ listaVenta.length }} {{ plural(listaVenta.length, 'resultado') }}</span>
          <button
            @click="
              focusVenta = false;
              busqVenta = '';
            "
            aria-label="Cerrar"
          >
            ×
          </button>
        </div>
        <!-- P20: «Sin coincidencias» (nada coincide con la búsqueda) no es
             lo mismo que «Sin stock» (el producto existe pero no hay
             existencias). E19: en ambos casos se puede crear el producto. -->
        <div v-if="listaVenta.length === 0" class="empty">
          {{ coincidenciasSinStock.length ? 'Sin stock' : 'Sin coincidencias' }}
          <div style="margin-top: 0.6rem">
            <button class="btn ghost" style="width: auto; margin: 0; padding: 0.6rem 1rem" @click="irAInventarioCrear">
              Crear producto en Inventario
            </button>
          </div>
        </div>
        <div
          v-for="p in ventasStore.listaVenta"
          :key="p.id"
          class="drop-item"
          role="button"
          tabindex="0"
          :aria-label="'Agregar ' + p.nombre + ' al carrito'"
          @click.stop="agregarAlCarrito(p)"
          @keydown="teclaActiva($event, () => agregarAlCarrito(p))"
        >
          <span>{{ p.nombre }}</span>
          <span style="color: var(--mut); white-space: nowrap"
            >Stock {{ fmtCant(stock(p.id)) }} {{ p.unidad || '' }} · {{ fmt(p.precio) }}</span
          >
        </div>
      </div>

      <!-- VENTA RÁPIDA (#9): algo no catalogado, sin crear el producto.
           No toca stock ni lotes; sí entra al total y a la ganancia. -->
      <div style="margin-top: 0.6rem">
        <button class="link-btn" @click="ventaRapidaAbierta = !ventaRapidaAbierta" :aria-expanded="ventaRapidaAbierta">
          <icon name="zap" :size="14"></icon>
          {{ ventaRapidaAbierta ? 'Ocultar venta rápida' : 'Venta rápida (sin catalogar)' }}
        </button>
        <div v-if="ventaRapidaAbierta" style="margin-top: 0.4rem">
          <div class="grid2">
            <div>
              <label class="fld-label" for="vr-nombre">Nombre</label>
              <input
                id="vr-nombre"
                v-model="ventaRapidaForm.nombre"
                type="text"
                placeholder="Ej. Servicio de entrega"
                maxlength="120"
                autocorrect="on"
                autocapitalize="sentences"
              />
            </div>
            <div>
              <label class="fld-label" for="vr-precio">Precio</label>
              <input
                id="vr-precio"
                v-model="ventaRapidaForm.precio"
                type="text"
                inputmode="decimal"
                placeholder="Precio"
              />
            </div>
            <div>
              <label class="fld-label" for="vr-costo">Costo (opcional)</label>
              <input
                id="vr-costo"
                v-model="ventaRapidaForm.costo"
                type="text"
                inputmode="decimal"
                placeholder="0 si no aplica"
              />
            </div>
            <div style="display: flex; align-items: flex-end">
              <button class="btn pri" style="margin: 0" @click="agregarVentaRapida()">Agregar al carrito</button>
            </div>
          </div>
        </div>
      </div>

      <div v-if="ventasStore.carrito.length" style="margin-top: 0.2rem">
        <div v-for="(it, i) in ventasStore.carrito" :key="i" class="cart-item">
          <div class="cart-top">
            <div class="nm">{{ it.nombre }} <span v-if="it.ventaRapida" class="badge arch">Rápida</span></div>
            <button
              class="del-btn"
              @click="quitarDelCarrito(i)"
              @click.stop
              :aria-label="'Quitar ' + it.nombre + ' del carrito'"
            >
              <icon name="x" :size="14" color="#fff"></icon>
            </button>
          </div>
          <div class="cart-controls">
            <div class="cart-field">
              <label :for="'cant-' + i"
                >Cantidad<span v-if="it.unidad"> ({{ it.unidad }})</span></label
              >
              <div class="qty-input">
                <button
                  type="button"
                  @click="ventasStore.cambiarCant(it, -1)"
                  @click.stop
                  :aria-label="
                    (ventasStore.esPorPeso(it.productoId) ? 'Quitar media unidad de ' : 'Quitar una unidad de ') +
                    it.nombre
                  "
                >
                  −
                </button>
                <input
                  :id="'cant-' + i"
                  :value="it.cant"
                  type="text"
                  inputmode="decimal"
                  :placeholder="ventasStore.esPorPeso(it.productoId) ? 'Ej. 0.5' : ''"
                  @input="ventasStore.actualizarCantidadInput(it, ($event.target as HTMLInputElement).value)"
                  @blur="ventasStore.validarCant(it)"
                />
                <button
                  type="button"
                  @click="ventasStore.cambiarCant(it, 1)"
                  @click.stop
                  :aria-label="
                    (ventasStore.esPorPeso(it.productoId) ? 'Agregar media unidad de ' : 'Agregar una unidad de ') +
                    it.nombre
                  "
                >
                  +
                </button>
              </div>
              <div
                v-if="ventasStore.esPorPeso(it.productoId)"
                class="det"
                style="font-size: 0.7rem; color: var(--mut); margin-top: 0.15rem"
              >
                Se vende por peso: escribe decimales (0.25, 0.5, 1.5). Los botones van de 0.5 en 0.5.
              </div>
            </div>
            <div class="cart-field">
              <label :for="'precio-' + i">Precio</label>
              <input
                :id="'precio-' + i"
                class="price-input"
                :value="it.precio"
                type="text"
                inputmode="decimal"
                @input="it.precio = ($event.target as HTMLInputElement).value"
                @blur="validarPrecio(it)"
              />
            </div>
          </div>
          <div class="cart-total-line">
            <span
              >{{ fmt(it.precio) }} × {{ fmtCant(it.cant) }} =
              <b style="color: var(--pri-txt)">{{ fmt(ventasStore.subTotalItem(it)) }}</b></span
            >
            <span class="pos">+{{ fmt(gananciaItem(it)) }}</span>
          </div>
        </div>
        <div class="total-box">
          <span>TOTAL {{ fmt(ventasStore.totalCarrito) }}</span>
          <span>Gan. {{ fmt(ventasStore.gananciaCarrito) }}</span>
        </div>
        <!-- H-E2 (lote r3): con la carga de inicio fallida el cobro queda
             bloqueado (el composable también lo rechaza). -->
        <button class="btn ok" @click="iniciarCobro()" :disabled="procesandoVenta || errorCargaInicio.length > 0">
          {{ procesandoVenta ? 'Procesando...' : 'Cobrar venta' }}
        </button>
        <button class="btn ghost" @click="limpiarCarritoConfirmado()">
          <icon name="trash" :size="14" :color="'var(--mut)'"></icon> Limpiar carrito
        </button>
      </div>
      <div
        v-if="!carrito.length && !focusVenta"
        class="det"
        style="text-align: center; font-size: 0.75rem; color: var(--mut); padding: 0.4rem 0"
      >
        Toca el buscador para agregar productos
      </div>
    </div>

    <!-- MIS VENTAS DEL DÍA (Lote A6, Corrección 3): solo el empleado
         identificado ve esto: SUS ventas de hoy, sin ventas de otros,
         sin totales de la tienda y sin anular. Desde aquí cobra abonos
         (sub-ruta `ventas/abonos`, D6). En modo legado no hay identidad
         y no se muestra nada (como antes, sin historial). -->
    <div
      v-if="
        CUENTAS_EMPLEADOS_ACTIVO &&
        empleadoStore.haySesionEmpleado &&
        !empleadoStore.bloqueado &&
        !empleadoStore.revocado
      "
      class="card"
    >
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'ventas' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Mis ventas de
        hoy ({{ misVentasHoy.length }})
      </h2>
      <div class="det" style="margin-bottom: 0.5rem">
        Vendiste {{ misVentasHoy.length }} {{ plural(misVentasHoy.length, 'venta') }} hoy por {{ fmt(miTotalHoy) }}.
      </div>
      <div v-if="misVentasHoy.length === 0" class="empty">Aún no vendiste nada hoy.</div>
      <div v-for="v in misVentasHoy" :key="v.id" class="item">
        <div class="info" style="flex: 1">
          <!-- W5 (2026-12-09, §11): la fecha NO va en `.nm` (una línea
               con ellipsis la cortaba: «09/12/26 13:1»): el total va en
               `.nm` y la fecha, entera, en `.det`. -->
          <div class="nm">{{ fmt(v.total) }}</div>
          <div class="det">
            {{ fmtFH(v.fecha) }} · {{ itemsVenta(v).length }} {{ plural(itemsVenta(v).length, 'producto') }} ·
            {{ etiquetaMetodoPago(v.metodoPago) }}
          </div>
        </div>
      </div>
      <button class="btn ghost" style="margin-bottom: 0" @click="router.push({ name: 'ventas-abonos' })">
        Cobrar abonos
      </button>
    </div>

    <!-- H-E4 (lote r2): ventas sin `items` en cuarentena — filas viejas o
         corruptas saneadas en memoria por cargarVentas. Aviso visible: la
         venta cuenta en totales y ganancia, pero sin desglose por
         producto. El aviso se oculta solo para esta sesión. -->
    <div
      v-if="ventasStore.ventasEnCuarentena.length && !avisoCuarentenaOculto && !modoEmpleadoActivo"
      class="card"
      role="alert"
      style="border-left: 4px solid var(--warn)"
    >
      <div style="display: flex; gap: 0.5rem; align-items: flex-start">
        <div style="flex: 1">
          <b style="color: var(--warn-txt)"
            >⚠ {{ ventasStore.ventasEnCuarentena.length }}
            {{ plural(ventasStore.ventasEnCuarentena.length, 'venta') }} sin detalle de productos</b
          >
          <div class="det">
            Datos viejos o dañados: se muestran solo con su total y siguen contando en caja y ganancia, pero sin
            desglose por producto.
          </div>
          <div v-for="v in ventasStore.ventasEnCuarentena" :key="v.id" class="det">
            · {{ fmtFH(v.fecha) }} — {{ fmt(v.total) }}
          </div>
        </div>
        <button class="link-btn" aria-label="Ocultar aviso" @click="avisoCuarentenaOculto = true">×</button>
      </div>
    </div>

    <!-- Historial: en modo empleado el empleado solo vende; sus ventas
         del día viven en la tarjeta «Mis ventas de hoy» de arriba. -->
    <div v-if="!modoEmpleadoActivo" class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'ventas' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Historial de
        ventas
      </h2>
      <!-- Lote A8, diseño §4.2: aviso discreto cuando alguna venta del
           período se cobró con un precio anterior al cambio de catálogo. -->
      <p v-if="ventasPrecioAnterior > 0" class="muted" style="margin: 0.2rem 0 0.6rem">
        {{ ventasPrecioAnterior }} venta{{ ventasPrecioAnterior === 1 ? '' : 's' }} cobrada{{
          ventasPrecioAnterior === 1 ? '' : 's'
        }}
        con precio anterior al cambio de catálogo.
      </p>
      <div class="search">
        <label class="sr-only" for="busq-hist-ventas">Buscar en el historial de ventas</label>
        <input
          id="busq-hist-ventas"
          v-model="busqHist"
          type="text"
          placeholder="Buscar en historial..."
          autocorrect="on"
          autocapitalize="sentences"
        />
      </div>
      <div v-if="ventasFiltradas.length === 0" class="empty">
        {{
          busqHist.trim()
            ? 'Sin coincidencias en el historial.'
            : 'Aún no hay ventas. Registra la primera desde el buscador de arriba.'
        }}
      </div>

      <div v-if="ventasPorPeriodo.actual.length" class="hist-grupo">
        <div class="hist-head">
          <span class="badge ok">ACTUAL</span>
          <span class="hist-titulo">Período actual</span>
          <span class="hist-count">{{ ventasPorPeriodo.actual.length }}</span>
        </div>
        <div
          v-for="v in histVentasMostrados"
          :key="v.id"
          v-memo="[
            v.id,
            v.anulada,
            v.total,
            v.ganancia,
            // sin esto v-memo congela la expansión: ventaExpandida cambia
            // pero el item no se re-renderiza y el detalle es inalcanzable
            ventaExpandida === v.id,
            itemsVenta(v).filter((i) => i.anulado).length,
            v.motivoAnulacion,
          ]"
          class="item"
          :class="{ anulada: v.anulada }"
          :id="'ref-' + v.id"
        >
          <div
            class="info"
            role="button"
            tabindex="0"
            :aria-expanded="ventaExpandida === v.id"
            :aria-label="'Ver detalle de la venta del ' + fmtFH(v.fecha)"
            @click="toggleExpandirVenta(v.id)"
            @keydown="teclaActiva($event, () => toggleExpandirVenta(v.id))"
            style="cursor: pointer; flex: 1"
          >
            <div class="nm">
              {{
                itemsVenta(v).length > 1
                  ? itemsVenta(v)[0].nombre + ' +' + (itemsVenta(v).length - 1) + ' más'
                  : itemsVenta(v)
                      .map((x) => x.nombre + ' ×' + fmtCant(x.cantidad))
                      .join(', ')
              }}
            </div>
            <div class="det">
              {{ fmtFH(v.fecha) }} · <b style="color: var(--pri-txt)">{{ fmt(v.total) }}</b> ·
              <span class="pos">+{{ fmt(v.ganancia) }}</span>
              <span v-if="metodoPagoDeVenta(v) !== 'efectivo'"> · {{ etiquetaMetodoPago(v.metodoPago) }}</span>
              <span v-if="v.anulada && v.motivoAnulacion"> · Motivo: {{ v.motivoAnulacion }}</span>
            </div>
            <div
              v-if="ventaExpandida === v.id"
              class="venta-items-expand"
              style="margin-top: 0.4rem; padding: 0.4rem; background: rgb(0 0 0 / 5%); border-radius: 0.4rem"
            >
              <div
                v-for="(it, idx) in itemsVenta(v)"
                :key="(it as unknown as Record<string, unknown>).id as PropertyKey"
                style="
                  display: flex;
                  justify-content: space-between;
                  padding: 0.2rem 0;
                  border-bottom: 1px solid rgb(0 0 0 / 10%);
                "
              >
                <span
                  >{{ it.nombre }} × {{ fmtCant(it.cantidad)
                  }}<span v-if="it.anulado && it.motivoAnulacion"> · Motivo: {{ it.motivoAnulacion }}</span></span
                >
                <div style="display: flex; gap: 0.4rem; align-items: center">
                  <span>{{ fmt(it.precio * it.cantidad) }}</span>
                  <button
                    v-if="ventaEditable(v) && !v.anulada && !it.anulado"
                    class="link-btn"
                    style="font-size: 0.75rem; padding: 0.2rem 0.3rem"
                    @click.stop="anularProductoEnVenta(v.id, idx)"
                    :aria-label="'Quitar ' + it.nombre + ' de esta venta'"
                  >
                    Quitar
                  </button>
                  <span v-if="it.anulado" class="badge arch" style="font-size: 0.75rem">ANULADO</span>
                </div>
              </div>
            </div>
          </div>
          <!-- W5 (2026-12-09, §9): UN solo botón «Anular» por venta, aquí
               en la fila (la venta completa). Anular UN producto del
               detalle se llama «Quitar», para no duplicar el botón. -->
          <div style="display: flex; flex-direction: column; gap: 0.4rem">
            <button v-if="ventaEditable(v) && !v.anulada" class="link-btn" @click="anularVenta(v.id)">Anular</button>
            <span v-else class="badge arch">ANULADA</span>
          </div>
        </div>
        <div v-if="histVentasHayMas" class="hist-mas">
          <button class="link-btn" @click="histMostrarMas()">
            {{ hist.etiquetaMostrarMas(histVentasRestantes) }}
          </button>
        </div>
      </div>

      <div v-for="g in ventasPorPeriodo.cerrados" :key="g.cierre.id" class="hist-grupo hist-cerrado">
        <div
          class="hist-head hist-head-click"
          role="button"
          tabindex="0"
          :aria-expanded="histAbierto(g.cierre.id)"
          :aria-label="'Ver ventas del período ' + g.cierre.periodo"
          @click="histToggle(g.cierre.id)"
          @keydown="teclaActiva($event, () => histToggle(g.cierre.id))"
        >
          <!-- P17 (LOTE UX-1): el grupo de registros sin cierre lleva su
               propio badge "Sin cierre", no "CERRADO". -->
          <!-- H-M4: el grupo de fechas inválidas lleva su propio badge
               «⚠ Revisar», no «CERRADO»: no es un período cerrado, son
               registros cuya fecha no se pudo leer. -->
          <span class="badge arch">{{
            g.cierre.id === '__antiguos__'
              ? 'Sin cierre'
              : g.cierre.id === '__fecha-invalida__'
                ? '⚠ Revisar'
                : 'CERRADO'
          }}</span>
          <span class="hist-titulo">{{ g.cierre.periodo }}</span>
          <span class="hist-count">{{ g.items.length }}</span>
          <span class="chev" :class="{ open: histAbierto(g.cierre.id) }">
            <icon name="chevron" :size="14" :color="'var(--mut)'"></icon>
          </span>
        </div>
        <div v-if="histAbierto(g.cierre.id)">
          <div
            v-for="v in histItemsMostradosGrupo(g.items, g.cierre.id)"
            :key="v.id"
            class="item"
            :class="{ anulada: v.anulada }"
            :id="'ref-' + v.id"
          >
            <div
              class="info"
              role="button"
              tabindex="0"
              :aria-expanded="ventaExpandida === v.id"
              :aria-label="'Ver detalle de la venta del ' + fmtFH(v.fecha)"
              @click="toggleExpandirVenta(v.id)"
              @keydown="teclaActiva($event, () => toggleExpandirVenta(v.id))"
              style="cursor: pointer; flex: 1"
            >
              <div class="nm">
                {{
                  itemsVenta(v).length > 1
                    ? itemsVenta(v)[0].nombre + ' +' + (itemsVenta(v).length - 1) + ' más'
                    : itemsVenta(v)
                        .map((x) => x.nombre + ' ×' + fmtCant(x.cantidad))
                        .join(', ')
                }}
              </div>
              <div class="det">
                {{ fmtFH(v.fecha) }} · <b style="color: var(--pri-txt)">{{ fmt(v.total) }}</b> ·
                <span class="pos">+{{ fmt(v.ganancia) }}</span>
                <span v-if="metodoPagoDeVenta(v) !== 'efectivo'"> · {{ etiquetaMetodoPago(v.metodoPago) }}</span>
                <span v-if="v.anulada && v.motivoAnulacion"> · Motivo: {{ v.motivoAnulacion }}</span>
              </div>
              <div
                v-if="ventaExpandida === v.id"
                class="venta-items-expand"
                style="margin-top: 0.4rem; padding: 0.4rem; background: rgb(0 0 0 / 5%); border-radius: 0.4rem"
              >
                <div
                  v-for="(it, idx) in itemsVenta(v)"
                  :key="(it as unknown as Record<string, unknown>).id as PropertyKey"
                  style="
                    display: flex;
                    justify-content: space-between;
                    padding: 0.2rem 0;
                    border-bottom: 1px solid rgb(0 0 0 / 10%);
                  "
                >
                  <span
                    >{{ it.nombre }} × {{ fmtCant(it.cantidad)
                    }}<span v-if="it.anulado && it.motivoAnulacion"> · Motivo: {{ it.motivoAnulacion }}</span></span
                  >
                  <div style="display: flex; gap: 0.4rem; align-items: center">
                    <span>{{ fmt(it.precio * it.cantidad) }}</span>
                    <button
                      v-if="ventaEditable(v) && !v.anulada && !it.anulado"
                      class="link-btn"
                      style="font-size: 0.75rem; padding: 0.2rem 0.3rem"
                      @click.stop="anularProductoEnVenta(v.id, idx)"
                      :aria-label="'Quitar ' + it.nombre + ' de esta venta'"
                    >
                      Quitar
                    </button>
                    <span v-if="it.anulado" class="badge arch" style="font-size: 0.75rem">ANULADO</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div v-if="histHayMasGrupo(g.items, g.cierre.id)" class="hist-mas">
            <button class="link-btn" @click="histMostrarMasGrupo(g.cierre.id)">
              {{ hist.etiquetaMostrarMas(histRestantesGrupo(g.items, g.cierre.id)) }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== ESCÁNER DE CÓDIGO DE BARRAS ==================== -->
    <!-- Solo si el ajuste está activado (Ajustes → Ventas e inventario).
         ZXing se carga al abrirlo (import dinámico en useEscanerCodigo):
         con el ajuste apagado la librería no pesa en el arranque.
         R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
         foco): antes era un div casero con role manual. -->
    <DialogRoot :open="escanerAbierto" @update:open="onOpenChangeEscaner">
      <DialogPortal>
        <DialogOverlay class="modal no-print" />
        <DialogContent class="modal-box">
          <DialogTitle as="div" class="modal-title"
            ><icon name="barcode" :size="20"></icon> Escanear código</DialogTitle
          >
          <DialogDescription class="sr-only"
            >Apunta la cámara al código de barras del producto para agregarlo a la venta.</DialogDescription
          >
          <div
            v-if="errorEscaner"
            style="
              background: rgb(220 38 38 / 10%);
              border: 1px solid var(--bad);
              color: var(--bad);
              border-radius: 8px;
              padding: 0.6rem;
              margin: 0.5rem 0;
              font-size: 0.78rem;
              line-height: 1.5;
            "
          >
            {{ errorEscaner }}
          </div>
          <template v-else>
            <video
              ref="videoEscaner"
              playsinline
              muted
              autoplay
              style="width: 100%; border-radius: 8px; background: #000; aspect-ratio: 16 / 9; object-fit: cover"
            ></video>
            <div class="det" style="text-align: center; font-size: 0.75rem; color: var(--mut); padding: 0.4rem 0">
              Apunta la cámara al código de barras del producto (EAN-13, UPC o Code128)
            </div>
            <div
              v-if="mensajeEscaner"
              style="
                background: rgb(245 158 11 / 12%);
                border: 1px solid var(--warn);
                border-radius: 8px;
                padding: 0.6rem;
                margin: 0.5rem 0;
                font-size: 0.78rem;
                line-height: 1.5;
                color: var(--warn-d);
              "
            >
              {{ mensajeEscaner }}
            </div>
          </template>
          <button v-if="mensajeEscaner && !errorEscaner" class="btn pri" @click="reintentarEscaner">
            Seguir escaneando
          </button>
          <button class="btn ghost" style="margin-bottom: 0" @click="cerrarEscaner">Cerrar</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <!-- ==================== COBRO MODAL ==================== -->
    <!-- P1-C: diálogo accesible (role="dialog", aria-modal) con pie fijo:
         el contenido hace scroll dentro (.cobro-scroll) y Confirmar Pago
         queda siempre visible, aunque la calculadora esté abierta. -->
    <div v-if="ui.cobroAbierto" class="modal no-print">
      <div
        ref="cobroModalRef"
        class="modal-box cobro-box"
        role="dialog"
        aria-modal="true"
        aria-label="Cobrar venta"
        @keydown="atraparTabCobro"
      >
        <div class="cobro-scroll">
          <div class="modal-title"><icon name="check" :size="20"></icon> Cobrar venta</div>
          <div class="cobro-modal">Total a pagar: {{ fmt(cobroModal.total) }}</div>

          <!-- Método de pago (solo efectivo, ADR-0014, 2026-12-09):
             el cobro solo ofrece efectivo y fiado. El fiado tampoco
             entra a caja: crea el por cobrar con el cliente y el
             vencimiento de abajo. Las ventas viejas por
             transferencia/tarjeta se siguen mostrando con su método,
             pero ya no se pueden crear. -->
          <div style="margin-bottom: 0.5rem">
            <label
              for="cobro-metodo"
              style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
              >Método de pago</label
            >
            <select id="cobro-metodo" v-model="cobroModal.metodoPago" style="width: 100%">
              <option v-for="mp in METODOS_PAGO_VENTA_UI" :key="mp.value" :value="mp.value">{{ mp.label }}</option>
            </select>
          </div>
          <div v-if="cobroModal.metodoPago !== 'efectivo'" class="calc-total" style="margin-bottom: 0.5rem">
            <div class="row">
              <span>Pago por {{ etiquetaMetodoPago(cobroModal.metodoPago) }}</span
              ><b>No entra a caja</b>
            </div>
          </div>

          <!-- Fiado: el cliente es obligatorio (un fiado sin cliente no
             tiene sentido) y el vencimiento es opcional. El cliente se
             elige del directorio de deudores (lista con buscador) o se
             escribe su nombre nuevo: el deudor se crea AL CONFIRMAR la
             venta (W5, 2026-12-09: antes había que crearlo antes con el
             botón «+ Crear deudor» y Confirmar rechazaba el nombre
             escrito sin más). Sin cliente elegido el botón Confirmar no
             procesa (lo valida confirmarPago). -->
          <template v-if="cobroModal.metodoPago === 'fiado'">
            <div style="margin-bottom: 0.5rem">
              <label
                for="cobro-cliente"
                style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
                >Cliente (obligatorio)</label
              >
              <div v-if="cobroModal.clienteId" class="calc-total" style="margin-bottom: 0.5rem">
                <div class="row">
                  <span
                    >{{ cobroModal.clienteNombre }}
                    <span v-if="clientesStore.saldoDe(cobroModal.clienteId) > 0" style="color: var(--mut)">
                      · debe {{ fmt(clientesStore.saldoDe(cobroModal.clienteId)) }}
                    </span></span
                  >
                  <button class="link-btn" type="button" @click="quitarClienteFiado">Cambiar</button>
                </div>
              </div>
              <template v-else>
                <input
                  id="cobro-cliente"
                  v-model="busqCliente"
                  type="text"
                  maxlength="80"
                  placeholder="Buscar deudor por nombre..."
                  autocorrect="on"
                  autocapitalize="words"
                  style="width: 100%"
                />
                <div v-if="clientesCoincidentes.length" style="margin-top: 0.25rem">
                  <button
                    v-for="c in clientesCoincidentes"
                    :key="c.id"
                    type="button"
                    class="link-btn"
                    style="display: block; text-align: left; padding: 0.35rem 0"
                    @click="elegirClienteFiado(c.id)"
                  >
                    {{ c.nombre }}
                    <span v-if="clientesStore.saldoDe(c.id) > 0" style="color: var(--mut)">
                      · debe {{ fmt(clientesStore.saldoDe(c.id)) }}
                    </span>
                  </button>
                </div>
                <button
                  v-if="puedeCrearClienteFiado"
                  type="button"
                  class="btn ghost"
                  style="margin-top: 0.4rem; margin-bottom: 0"
                  @click="crearClienteFiado"
                >
                  + Crear deudor «{{ nombreClienteFiadoNormalizado }}»
                </button>
                <p
                  v-else-if="busqCliente.trim() && !clientesCoincidentes.length"
                  class="texto-08"
                  style="color: var(--mut); margin: 0.3rem 0 0"
                >
                  Sin deudores con ese nombre: se creará al confirmar el pago.
                </p>
              </template>
            </div>
            <div style="margin-bottom: 0.5rem">
              <label
                for="cobro-vencimiento"
                style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
                >Fecha de vencimiento (opcional)</label
              >
              <input id="cobro-vencimiento" v-model="cobroModal.fechaVencimiento" type="date" style="width: 100%" />
            </div>
          </template>

          <!-- Dinero recibido y calculadora: solo tienen sentido en efectivo.
             En transferencia/tarjeta no hay billetes que contar ni vuelto.
             El recibido sigue siendo OPCIONAL (2026-12-01): vacío = pago
             exacto, sin vuelto. Si se escribe un monto, se valida contra
             el total como antes. -->
          <template v-if="cobroModal.metodoPago === 'efectivo'">
            <div style="margin-bottom: 0.5rem">
              <label
                for="cobro-recibido"
                style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
                >Dinero recibido (opcional)</label
              >
              <div style="display: flex; gap: 0.4rem">
                <input
                  id="cobro-recibido"
                  v-model="cobroModal.recibido"
                  type="text"
                  inputmode="decimal"
                  placeholder="Vacío = monto exacto"
                  autocomplete="off"
                  style="flex: 1; min-width: 0"
                  @input="actualizarRecibido"
                />
                <button
                  class="btn ghost"
                  type="button"
                  style="
                    width: auto;
                    margin: 0;
                    min-height: 2.75rem;
                    padding: 0.65rem 0.9rem;
                    font-size: 0.75rem;
                    white-space: nowrap;
                  "
                  @click="montoExacto"
                >
                  Monto exacto
                </button>
              </div>
            </div>
            <div class="calc-total" style="margin-bottom: 0.5rem">
              <div v-if="cobroModal.falta > 0.01" class="row">
                <span>Falta</span><b class="neg">{{ fmt(cobroModal.falta) }}</b>
              </div>
              <div v-else-if="cobroModal.sobra > 0.01" class="row">
                <span>Vuelto</span><b class="pos">{{ fmt(cobroModal.sobra) }}</b>
              </div>
              <div v-else-if="n(cobroModal.recibido) > 0" class="row">
                <span>Estado</span><b class="pos">Exacto ✓</b>
              </div>
              <div v-else class="row"><span>Pago</span><b class="pos">Exacto ✓</b></div>
            </div>

            <button
              v-if="cfg.calcBilletesActiva"
              class="btn ghost texto-08"
              style="margin-bottom: 0.5rem"
              @click="cobroModal.calcAbierta = !cobroModal.calcAbierta"
            >
              <icon name="dollar" :size="14" :color="'var(--mut)'"></icon>
              {{ cobroModal.calcAbierta ? 'Ocultar' : 'Mostrar' }} calculadora de billetes
            </button>

            <CalculadoraBilletes
              v-if="cfg.calcBilletesActiva && cobroModal.calcAbierta"
              v-model="cobroModal.billetes"
              @cambio="calcBilletes"
            />
          </template>
        </div>

        <div class="cobro-pie">
          <button class="btn ok" @click="confirmarPagoConClienteNuevo" :disabled="procesandoVenta">
            {{ procesandoVenta ? 'Procesando...' : 'Confirmar pago' }}
          </button>
          <button class="btn ghost" style="margin-bottom: 0" @click="cerrarCobro">Cancelar</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { metodoPagoDeVenta, itemsVenta, METODOS_PAGO_VENTA_UI, etiquetaMetodoPago } from '../types';
import { useVentasStore } from '../stores/useVentasStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useEmpleadoStore } from '../stores/useEmpleadoStore';
import { useAvisosStore } from '../stores/useAvisosStore';
import { esModoEmpleadoActivo } from '../services/modoEmpleado';
import { useUIStore } from '../stores/useUIStore';
import { useCobro } from '../composables/useCobro';
import { errorCargaInicio } from '../stores/cargaInicio';
import { useClientesStore, normalizarNombreCliente } from '../stores/useClientesStore';
import PanelTurno from '../components/PanelTurno.vue';
import { useHistorialVentas } from './ventas/useHistorialVentas';
import { useCarritoVentas } from './ventas/useCarritoVentas';
import { useAnulacionesVentas } from './ventas/useAnulacionesVentas';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import CalculadoraBilletes from '../components/CalculadoraBilletes.vue';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { teclaActiva } from '../utils/teclado';
import { plural } from '../utils/texto';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';

const router = useRouter();
const configStore = useConfigStore();
const ui = useUIStore();
const ventasStore = useVentasStore();
const productosStore = useProductosStore();
const clientesStore = useClientesStore();
const avisosStore = useAvisosStore();

const { carrito, listaVenta } = storeToRefs(ventasStore);
// C-P6 (lote r15): la búsqueda y la expansión viven en useUIStore
// (estado de pantalla), no en el store de datos.
const { busqVenta, focusVenta, ventaExpandida } = storeToRefs(ui);
const { toggleExpandirVenta } = ui;
const { gananciaItem, validarPrecio } = ventasStore;
const { stock } = productosStore;

const sec = 'ventas';
// Carga perezosa (4.8): estas tablas ya vienen del arranque, así que esto
// es un no-op; existe para que la vista no dependa del orden de carga.
onMounted(() => {
  void Promise.all([
    ventasStore.asegurarVentas(),
    productosStore.asegurarProductos(),
    clientesStore.asegurarClientes(),
    // Lote A10: los avisos del jefe para este empleado.
    avisosStore.cargaAvisos.asegurar(),
  ]);
});
const cfg = configStore.cfg;

// ===== MODO EMPLEADO V2 (Lote A6, Corrección 3) =====
// El modo efectivo es el legado (sin identidad) o la sesión de un
// empleado identificado. El empleado solo ve SUS ventas de hoy (sin
// ventas de otros ni totales de la tienda) y cobra abonos desde aquí
// (sub-ruta `ventas/abonos`, D6). En modo legado no hay identidad: no
// hay «mis ventas» que mostrar (como antes, sin historial).
const empleadoStore = useEmpleadoStore();
// ADR-0015: con las cuentas desactivadas el modo empleado nunca está
// activo (el interruptor legado guardado se ignora).
const modoEmpleadoActivo = computed(
  () => CUENTAS_EMPLEADOS_ACTIVO && esModoEmpleadoActivo(cfg.modoEmpleado, empleadoStore.haySesionEmpleado)
);
const misVentasHoy = computed(() => {
  const e = empleadoStore.empleadoActivo;
  if (!empleadoStore.haySesionEmpleado || !e) return [];
  return ventasStore.ventasDelDiaDeEmpleado(e.id);
});
/** Total de MIS ventas de hoy (no de la tienda): lo único que el empleado ve sumado. */
const miTotalHoy = computed(() => m(misVentasHoy.value.reduce((s, v) => s + n(v.total), 0)));

/**
 * Avisos del jefe sin leer para el empleado activo (Lote A10): la
 * tarjeta en Ventas hasta marcarlos como leídos.
 */
const avisosSinLeer = computed(() => {
  const e = empleadoStore.empleadoActivo;
  if (!empleadoStore.haySesionEmpleado || !e) return [];
  return avisosStore.avisosSinLeerDe(e.id);
});

/** Marca un aviso como leído (acuse para el jefe: lo ve como «visto»). */
async function marcarAvisoLeido(avisoId: string): Promise<void> {
  try {
    await avisosStore.marcarLeido(avisoId);
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : 'No se pudo marcar el aviso como leído', TOAST.WARN);
  }
}

const {
  busqHist,
  avisoCuarentenaOculto,
  ventasFiltradas,
  hist,
  ventasPorPeriodo,
  ventasPrecioAnterior,
  histVentasMostrados,
  histVentasHayMas,
  histVentasRestantes,
  histItemsMostradosGrupo,
  histHayMasGrupo,
  histRestantesGrupo,
  histMostrarMasGrupo,
  histMostrarMas,
  histToggle,
  histAbierto,
  ventaEditable,
} = useHistorialVentas();
const {
  favoritosConStock,
  ventaRapidaAbierta,
  ventaRapidaForm,
  buscadorVentaRef,
  coincidenciasSinStock,
  escanerAbierto,
  videoEscaner,
  errorEscaner,
  mensajeEscaner,
  agregarVentaRapida,
  irAInventarioCrear,
  agregarAlCarrito,
  agregarPrimero,
  quitarDelCarrito,
  limpiarCarritoConfirmado,
  abrirEscaner,
  cerrarEscaner,
  onOpenChangeEscaner,
  reintentarEscaner,
} = useCarritoVentas();
const { anularProductoEnVenta, anularVenta } = useAnulacionesVentas();
// ===== COBRO =====
// `denominaciones` y `sumarBillete` ya no se usan en esta vista (la
// calculadora de billetes es el componente CalculadoraBilletes y suma
// por dentro), pero se mantienen en useCobro por compatibilidad con
// sus tests; aquí solo se desestructura lo que la vista usa.
const {
  cobroModal,
  procesandoVenta,
  iniciarCobro,
  calcBilletes,
  actualizarRecibido,
  montoExacto,
  confirmarPago,
  cerrarCobro,
} = useCobro();

/**
 * P1-C: modal de cobro como diálogo accesible.
 * - Autofocus en «Dinero recibido» al abrir el cobro y al volver a
 *   efectivo (solo cuando el método es efectivo: en transferencia o
 *   tarjeta ese campo no existe).
 * - Focus trap: el Tab no se escapa del diálogo mientras está abierto.
 */
const cobroModalRef = ref<HTMLElement | null>(null);
function enfocarRecibido() {
  if (cobroModal.metodoPago !== 'efectivo') return;
  void nextTick(() => {
    (document.getElementById('cobro-recibido') as HTMLInputElement | null)?.focus();
  });
}
watch(
  () => ui.cobroAbierto,
  (abierto) => {
    if (abierto) enfocarRecibido();
  }
);
watch(
  () => cobroModal.metodoPago,
  (metodo) => {
    if (metodo === 'efectivo' && ui.cobroAbierto) enfocarRecibido();
    // Al elegir fiado, el foco va al cliente (obligatorio): es el primer
    // campo que hay que llenar antes de confirmar.
    if (metodo === 'fiado' && ui.cobroAbierto) {
      void nextTick(() => {
        (document.getElementById('cobro-cliente') as HTMLInputElement | null)?.focus();
      });
    }
  }
);
function atraparTabCobro(e: KeyboardEvent) {
  // A-E3: Escape cierra el cobro (mismo camino que Cancelar: con algo
  // tecleado pide confirmacion antes de descartar).
  if (e.key === 'Escape') {
    e.preventDefault();
    cerrarCobro();
    return;
  }
  if (e.key !== 'Tab') return;
  const box = cobroModalRef.value;
  if (!box) return;
  const focos = Array.from(
    box.querySelectorAll<HTMLElement>('button, input, select, [tabindex]:not([tabindex="-1"])')
  ).filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
  if (focos.length === 0) return;
  const primero = focos[0];
  const ultimo = focos[focos.length - 1];
  const activo = document.activeElement as HTMLElement | null;
  if (e.shiftKey && activo === primero) {
    e.preventDefault();
    ultimo.focus();
  } else if (!e.shiftKey && activo === ultimo) {
    e.preventDefault();
    primero.focus();
  }
}

// ===== CLIENTE DEL FIADO (directorio de deudores) =====
// El cliente del fiado se elige de la lista o se crea uno nuevo: ya no
// se escribe el nombre a mano. Al abrir el cobro se limpia la selección.
const busqCliente = ref('');
/** Deudores que coinciden con la búsqueda (máx. 5, del que más debe al que menos). */
const clientesCoincidentes = computed(() => {
  const q = busqCliente.value.trim();
  const lista = q ? clientesStore.buscarClientes(q) : clientesStore.deudores;
  return lista.slice(0, 5);
});
/** Nombre normalizado de lo escrito en el buscador (para crear el deudor). */
const nombreClienteFiadoNormalizado = computed(() => normalizarNombreCliente(busqCliente.value));
/** ¿Se puede crear un deudor nuevo con lo escrito? Solo si no existe ya uno con ese nombre. */
const puedeCrearClienteFiado = computed(
  () =>
    nombreClienteFiadoNormalizado.value !== '' && !clientesStore.clientePorNombre(nombreClienteFiadoNormalizado.value)
);

function elegirClienteFiado(id: string) {
  const c = clientesStore.clientePorId(id);
  if (!c) return;
  cobroModal.clienteId = c.id;
  cobroModal.clienteNombre = c.nombre;
  busqCliente.value = '';
}

async function crearClienteFiado() {
  const nombre = nombreClienteFiadoNormalizado.value;
  if (!nombre) return;
  try {
    const c = await clientesStore.obtenerOCrear(nombre);
    elegirClienteFiado(c.id);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  }
}

/**
 * Confirmar el pago creando el deudor si hace falta (W5, 2026-12-09):
 * en fiado, si no hay cliente elegido pero hay un nombre escrito, el
 * nombre se resuelve al confirmar — si ya existe un deudor con ese
 * nombre se elige (sin duplicar la deuda), si no, se crea — y luego se
 * sigue con `confirmarPago` como siempre. Sin nombre escrito, el
 * `confirmarPago` de siempre rechaza con su aviso.
 */
async function confirmarPagoConClienteNuevo() {
  if (cobroModal.metodoPago === 'fiado' && !cobroModal.clienteId) {
    const nombre = nombreClienteFiadoNormalizado.value;
    if (nombre) {
      try {
        const c = await clientesStore.obtenerOCrear(nombre);
        elegirClienteFiado(c.id);
      } catch (e) {
        toastMsg(mensajeErrorClaro(e), TOAST.BAD);
        return;
      }
    }
  }
  confirmarPago();
}

function quitarClienteFiado() {
  cobroModal.clienteId = '';
  cobroModal.clienteNombre = '';
  busqCliente.value = '';
  void nextTick(() => {
    (document.getElementById('cobro-cliente') as HTMLInputElement | null)?.focus();
  });
}

// Al abrir el cobro fiado, la búsqueda de cliente empieza vacía.
watch(
  () => ui.cobroAbierto,
  (abierto) => {
    if (abierto) busqCliente.value = '';
  }
);
</script>
