<template>
  <section v-if="sec === 'ventas'" class="fade-up">
    <h1 class="view-title">Ventas</h1>
    <!-- Lote A10: acceso revocado — el teléfono se bloquea solo al recibir
         la revocación y borra los datos del negocio. ADR-0015: con las
         cuentas desactivadas ninguna de estas tarjetas se muestra. -->
    <div v-if="CUENTAS_EMPLEADOS_ACTIVO && empleadoStore.revocado" class="card u-53663b8b" role="alert">
      <h2 class="card-title">Tu acceso fue revocado</h2>
      <p class="muted u-ae1d0eae">
        El jefe te quitó el acceso a la tienda. Este teléfono ya no tiene los datos del negocio: se borraron al recibir
        la revocación. Si crees que es un error, habla con el jefe: tiene que crearte de nuevo.
      </p>
    </div>
    <!-- Lote A10: terminal bloqueado por el jefe — temporal, no borra nada. -->
    <div
      v-else-if="CUENTAS_EMPLEADOS_ACTIVO && empleadoStore.bloqueado && empleadoStore.haySesionEmpleado"
      class="card u-41415797"
      role="alert"
    >
      <h2 class="card-title">Terminal bloqueado por el jefe</h2>
      <p class="muted u-ae1d0eae">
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
      <div v-for="a in avisosSinLeer" :key="a.id" class="card u-fb493ebf">
        <div class="u-01eb660c">
          <div class="u-634a28be">
            <b>Aviso del jefe</b>
            <div class="u-98bfe37e">{{ a.texto }}</div>
          </div>
          <button class="btn pri btn-inline" @click="marcarAvisoLeido(a.id)">Entendido</button>
        </div>
      </div>
    </template>
    <!-- TURNO (modo empleado + cuadre por turno activo): el empleado abre y
         cierra su turno desde aquí; en modo dueño el turno vive en Reportes. -->
    <PanelTurno v-if="CUENTAS_EMPLEADOS_ACTIVO && cfg.modoEmpleado && cfg.turnosActivos" compact />
    <div v-if="!empleadoStore.bloqueado && !empleadoStore.revocado" class="card">
      <div class="espera-cabecera">
        <h2 class="card-title">
          <icon name="cart" :size="18" :color="sec === 'ventas' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Nueva venta
        </h2>
        <!-- Ventas en espera (frente 45): local, máx. 5, sin reserva. -->
        <button
          v-if="esperas.length"
          type="button"
          class="btn ghost espera-contador"
          @click="listaEsperaAbierta = true"
        >
          <icon name="clock" :size="15" :color="'var(--warn-txt)'"></icon>
          En espera ({{ esperas.length }})
        </button>
      </div>

      <!-- FAVORITOS (#7, lote N1): los marca el jefe en Inventario
           (formulario o pulsación larga). Un toque los mete al carrito. -->
      <div class="u-88ed4cc0" v-if="favoritosConStock.length || favoritosAgotados.length">
        <div class="det u-a0f84cf6">★ Favoritos</div>
        <!-- R3 P11: data-sin-swipe: la fila desplaza en horizontal; el
             swipe de cambio de sección no debe robarle el gesto.
             La máscara desvanece el borde derecho: pista visual de que
             hay más favoritos a la derecha (revisión final, FIX-F). -->
        <div class="u-b94a8680" data-sin-swipe>
          <button
            v-for="p in favoritosConStock"
            :key="'fav-' + p.id"
            class="btn ghost u-64426b6f"
            @click="agregarAlCarrito(p)"
          >
            ★ {{ p.nombre }} · {{ fmt(p.precio) }}<span v-if="p.unidad">/{{ p.unidad }}</span>
          </button>
          <!-- Favorito agotado (Z01-52): visible y nombrado, no
               desaparece; tocarlo registra su compra. -->
          <button
            v-for="p in favoritosAgotados"
            :key="'fav-agotado-' + p.id"
            class="btn ghost u-64426b6f"
            :aria-label="p.nombre + ' agotado: registrar compra'"
            @click="registrarCompraAgotado(p)"
          >
            ★ {{ p.nombre }} · <span class="neg">Agotado</span>
          </button>
        </div>
      </div>
      <!-- Más vendidos (Z01-55): acceso de un toque a lo que más
           sale, sin repetir favoritos. -->
      <div class="u-88ed4cc0" v-if="masVendidosVenta.length">
        <div class="det u-a0f84cf6"><icon name="trend" :size="13"></icon> Más vendidos</div>
        <div class="u-b94a8680" data-sin-swipe>
          <button
            v-for="mv in masVendidosVenta"
            :key="'mv-' + mv.producto.id"
            class="btn ghost u-64426b6f"
            @click="agregarAlCarrito(mv.producto)"
          >
            {{ mv.producto.nombre }} · {{ fmt(mv.producto.precio)
            }}<span v-if="mv.producto.unidad">/{{ mv.producto.unidad }}</span>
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
      <div v-if="focusVenta" class="drop-static">
        <div class="drop-head">
          <span>{{ textoContadorVenta }}</span>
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
        <!-- Integración oleada 1: UNA sola sección Agotados. Mecánica de
             búsqueda (busquedaVenta: exacto, total real, orden por
             exactitud) con la superficie de ventas (fila tocable con
             precio, «Y N más», crear debajo). Si lo buscado ya existe
             exacto, crear queda cerrado: sería un duplicado. Con el
             exacto agotado se ofrece registrar su compra para
             reponerlo; crear solo queda para un nombre distinto. -->
        <div v-if="listaVenta.length === 0 && sinStockMostrados.length === 0" class="empty">
          Sin coincidencias
          <!-- Errata (Z01-01): parecido tocable que solo rellena la
               búsqueda; no añade nada al carrito. -->
          <div v-if="sugerenciasErrataVenta.length" class="det">
            ¿Quisiste decir…?
            <button
              v-for="p in sugerenciasErrataVenta"
              :key="'errata-' + p.id"
              type="button"
              class="btn ghost btn-inline"
              @click="usarSugerenciaErrata(p)"
            >
              {{ p.nombre }}
            </button>
          </div>
          <div class="u-7f03210f">
            <button class="btn ok u-65dfb412" @click="irAInventarioCrear">
              <icon name="tag" :size="14" color="#fff"></icon> Crear producto en Inventario
            </button>
          </div>
        </div>
        <div v-if="avisoEnterAmbiguo" class="det" role="status">Hay varios parecidos: toca el que quieres</div>
        <div
          v-for="p in ventasStore.listaVenta"
          :key="p.id"
          class="drop-item"
          :class="{ seleccionado: p.id === resaltadoEnterId }"
          role="button"
          tabindex="0"
          :aria-label="'Agregar ' + p.nombre + ' al carrito'"
          @click.stop="agregarAlCarrito(p)"
          @keydown="teclaActiva($event, () => agregarAlCarrito(p))"
        >
          <span>{{ p.nombre }}</span>
          <span class="u-4c6d2f62"
            >Stock {{ fmtCant(stock(p.id)) }} {{ p.unidad || '' }} · {{ fmt(p.precio)
            }}{{ p.unidad ? '/' + p.unidad : '' }}</span
          >
        </div>
        <template v-if="sinStockMostrados.length">
          <div class="drop-head"><span>Agotados</span></div>
          <div v-if="listaVenta.length === 0 && busquedaVenta.exactoAgotado" class="det sin-stock-mas">
            «{{ busquedaVenta.exactoAgotado.nombre }}» está agotado
          </div>
          <div
            v-for="p in sinStockMostrados"
            :key="'agotado-' + p.id"
            class="drop-item sin-stock-item"
            role="button"
            tabindex="0"
            :aria-label="'Registrar compra de ' + p.nombre"
            @click.stop="registrarCompraAgotado(p)"
            @keydown="teclaActiva($event, () => registrarCompraAgotado(p))"
          >
            <span>{{ p.nombre }} · Sin stock</span>
            <span class="u-4c6d2f62">{{ fmt(p.precio) }}</span>
            <button class="btn pri btn-inline" @click.stop="registrarCompraAgotado(p)">
              <icon name="bag" :size="14" color="#fff"></icon> Registrar compra
            </button>
          </div>
          <div v-if="sinStockRestantes > 0" class="det sin-stock-mas">
            Y {{ sinStockRestantes }} más. Sigue escribiendo para afinar.
          </div>
          <div v-if="busquedaVenta.exactoAgotado" class="det sin-stock-mas">
            <div class="u-7f03210f">
              <button class="btn pri" @click="registrarCompraAgotado(busquedaVenta.exactoAgotado)">
                <icon name="bag" :size="16" color="#fff"></icon> Registrar compra de «{{
                  busquedaVenta.exactoAgotado.nombre
                }}»
              </button>
            </div>
          </div>
          <div v-else-if="!busquedaVenta.exactoExistente" class="u-7f03210f sin-stock-crear">
            <button class="btn ok u-65dfb412" @click="irAInventarioCrear">
              <icon name="tag" :size="14" color="#fff"></icon> Crear «{{ busqVenta.trim() }}»
            </button>
          </div>
        </template>
      </div>

      <!-- VENTA RÁPIDA (#9): algo no catalogado, sin crear el producto.
           No toca stock ni lotes; sí entra al total y a la ganancia. -->
      <div class="u-7f03210f">
        <button class="btn warn" @click="ventaRapidaAbierta = !ventaRapidaAbierta" :aria-expanded="ventaRapidaAbierta">
          <icon name="zap" :size="16" color="#fff"></icon>
          {{ ventaRapidaAbierta ? 'Ocultar venta rápida' : 'Venta rápida' }}
        </button>
        <div class="u-3860e58b" v-if="ventaRapidaAbierta">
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
                autocomplete="off"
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
                autocomplete="off"
              />
            </div>
            <div class="u-0874e721">
              <button class="btn pri u-2a0ca835" @click="agregarVentaRapida()">Agregar al carrito</button>
            </div>
          </div>
        </div>
      </div>

      <div class="u-98bfe37e" v-if="ventasStore.carrito.length">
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
                  :inputmode="it.ventaRapida || ventasStore.esPorPeso(it.productoId) ? 'decimal' : 'numeric'"
                  :placeholder="ventasStore.esPorPeso(it.productoId) ? 'Ej. 0.5' : ''"
                  @input="ventasStore.actualizarCantidadInput(it, ($event.target as HTMLInputElement).value)"
                  @blur="ventasStore.validarCant(it)"
                  autocomplete="off"
                />
                <button
                  type="button"
                  :disabled="todoElStock(it)"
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
              <div v-if="ventasStore.esPorPeso(it.productoId)" class="det u-79610eb9">
                Se vende por peso: el precio es por {{ it.unidad || 'lb' }}. Escribe la cantidad en
                {{ it.unidad || 'lb' }} con decimales (0.25, 0.5, 1.5); los botones van de 0.5 en 0.5.
              </div>
              <div v-else-if="it.ventaRapida" class="det u-79610eb9">Precio por unidad. Cantidad: 0.5, 1.5…</div>
              <div v-if="todoElStock(it)" class="det todo-el-stock">Todo el stock</div>
            </div>
            <div class="cart-field">
              <label :for="'precio-' + i">Precio{{ it.unidad ? ' por ' + it.unidad : '' }}</label>
              <input
                :id="'precio-' + i"
                class="price-input"
                :value="it.precio"
                type="text"
                inputmode="decimal"
                @input="it.precio = ($event.target as HTMLInputElement).value"
                @focus="enfocarPrecio(it, $event)"
                @blur="validarPrecio(it, precioPrevio)"
                autocomplete="off"
              />
            </div>
          </div>
          <div class="cart-total-line">
            <span
              >{{ fmt(estadosLineas[i].cobrado) }} × {{ fmtCant(it.cant) }} =
              <b class="u-39c5da7c">{{ fmt(ventasStore.subTotalItem(it)) }}</b></span
            >
            <span :class="estadosLineas[i].ganancia < 0 ? 'neg' : 'pos'">{{
              estadosLineas[i].ganancia < 0 ? fmt(estadosLineas[i].ganancia) : '+' + fmt(estadosLineas[i].ganancia)
            }}</span>
          </div>
          <!-- Oleada 1, ventas 5: precio cambiado visible con vuelta
               en 1 toque; aviso de rebaja grande o bajo costo en la
               misma línea, sin diálogo ni bloqueo. -->
          <div v-if="estadosLineas[i].tipo !== 'normal'" class="precio-cambiado">
            <span>
              Normal {{ fmt(estadosLineas[i].normal) }} · cobras {{ fmt(estadosLineas[i].cobrado) }}
              <template v-if="estadosLineas[i].tipo === 'rebaja'">(−{{ fmtPct(estadosLineas[i].pct) }} %)</template>
              <template v-else>(+{{ fmt(estadosLineas[i].cobrado - estadosLineas[i].normal) }})</template>
            </span>
            <button type="button" class="link-btn" @click="ventasStore.volverAPrecioNormal(it)">
              Volver a {{ fmt(estadosLineas[i].normal) }}
            </button>
          </div>
          <div v-if="estadosLineas[i].bajoCosto" class="det aviso-bajo-costo">
            Bajo costo: pierdes {{ fmt(-estadosLineas[i].ganancia) }} en esta línea.
          </div>
          <div v-else-if="estadosLineas[i].rebajaGrande" class="det aviso-rebaja-grande">
            Rebaja grande: −{{ fmtPct(estadosLineas[i].pct) }} %. Revisa el precio.
          </div>
          <!-- Oleada repetir: qué cambió al precargar esta línea desde
               el historial (precio actual / stock), visible en la
               propia línea hasta cobrar o quitarla. -->
          <div v-if="it.avisoRepeticion" class="det aviso-repeticion" role="status">{{ it.avisoRepeticion }}</div>
        </div>
        <!-- Frente 45: precio de catálogo cambiado desde que se
             pactó. Sin diálogo: no tocar nada cobra lo pactado. -->
        <div v-if="diferenciaPrecio" class="espera-aviso-precio" role="status">
          <span>
            El precio de hoy es otro: pactado {{ fmt(diferenciaPrecio.pactado) }}, hoy {{ fmt(diferenciaPrecio.hoy) }}.
            Si no tocas nada, se cobra lo pactado.
          </span>
          <button type="button" class="btn ghost btn-inline" @click="usarPrecioDeHoy">Usar precio de hoy</button>
        </div>
        <!-- Oleada 1, ventas 3: total + Cobrar fijos sobre la barra
             inferior, sin scroll aunque el carrito sea largo. -->
        <div class="cobrar-fijo">
          <div class="total-box">
            <span>TOTAL {{ fmt(ventasStore.totalCarrito) }}</span>
            <span>Gan. {{ fmt(ventasStore.gananciaCarrito) }}</span>
          </div>
          <!-- H-E2 (lote r3): con la carga de inicio fallida el cobro queda
               bloqueado (el composable también lo rechaza). -->
          <button class="btn ok" @click="iniciarCobro()" :disabled="procesandoVenta || errorCargaInicio.length > 0">
            {{ procesandoVenta ? 'Procesando...' : 'Cobrar venta' }}
          </button>
        </div>
        <div class="grid2 espera-acciones-carrito">
          <button type="button" class="btn warn" :disabled="procesandoEspera" @click="aparcar()">
            <icon name="clock" :size="16" color="#fff"></icon> Poner en espera
          </button>
          <button type="button" class="btn bad" @click="limpiarCarritoConfirmado()">
            <icon name="trash" :size="16" color="#fff"></icon> Limpiar carrito
          </button>
        </div>
        <p class="det espera-nota">En espera: máximo 5, sin apartar stock.</p>
      </div>
      <div v-if="!carrito.length && !focusVenta" class="det u-c15c7a5e">Toca el buscador para agregar productos</div>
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
      <div class="det u-4d1411da">
        Vendiste {{ misVentasHoy.length }} {{ plural(misVentasHoy.length, 'venta') }} hoy por {{ fmt(miTotalHoy) }}.
      </div>
      <div v-if="misVentasHoy.length === 0" class="empty">Aún no vendiste nada hoy.</div>
      <div v-for="v in misVentasHoy" :key="v.id" class="item">
        <div class="info u-634a28be">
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
      <button class="btn ghost u-50435ff2" @click="router.push({ name: 'ventas-abonos' })">Cobrar abonos</button>
    </div>

    <!-- H-E4 (lote r2): ventas sin `items` en cuarentena — filas viejas o
         corruptas saneadas en memoria por cargarVentas. Aviso visible: la
         venta cuenta en totales y ganancia, pero sin desglose por
         producto. El aviso se oculta solo para esta sesión. -->
    <div
      v-if="ventasStore.ventasEnCuarentena.length && !avisoCuarentenaOculto && !modoEmpleadoActivo"
      class="card u-41415797"
      role="alert"
    >
      <div class="u-01eb660c">
        <div class="u-634a28be">
          <b class="u-b3864f5b"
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
      <p v-if="ventasPrecioAnterior > 0" class="muted u-c104c68c">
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
      <p v-if="busqHist.trim() && busquedaHistCompleta && ventasFiltradas.length" class="det" role="status">
        {{ ventasFiltradas.length }} {{ plural(ventasFiltradas.length, 'venta encontrada', 'ventas encontradas') }} en
        todo el historial.
      </p>
      <div v-if="buscandoHist" class="empty" role="status">Buscando en todo el historial…</div>
      <div v-else-if="errorHist" class="empty" role="alert">
        {{ errorHist }} Inténtalo de nuevo.
        <div class="u-7f03210f">
          <button class="btn ghost u-65dfb412" @click="reintentarBusquedaHist">Reintentar la búsqueda</button>
        </div>
      </div>
      <div v-else-if="ventasFiltradas.length === 0" class="empty">
        {{
          busqHist.trim()
            ? 'Sin coincidencias en todo el historial.'
            : 'Aún no hay ventas. Registra la primera desde el buscador de arriba.'
        }}
      </div>

      <div v-if="ventasPorPeriodo.actual.length" class="hist-grupo">
        <div class="hist-head">
          <span class="badge ok">ACTUAL</span>
          <span class="hist-titulo">Período actual</span>
          <span class="hist-count">{{ ventasPorPeriodo.actual.length }}</span>
        </div>
        <HistorialVentaItem
          v-for="v in histVentasMostrados"
          :key="v.id"
          v-memo="[
            v.id,
            v.anulada,
            v.total,
            v.ganancia,
            ventaExpandida === v.id,
            itemsVenta(v).filter((i) => i.anulado).length,
            v.motivoAnulacion,
            v.recibido,
            v.vuelto,
            (v.devoluciones || []).length,
          ]"
          :venta="v"
          :expandida="ventaExpandida === v.id"
          :editable="ventaEditable(v)"
          mostrar-anular
          @toggle="toggleExpandirVenta(v.id)"
          @anular="anularVenta(v.id)"
          @quitar="anularProductoEnVenta(v.id, $event)"
          @repetir="repetirVenta(v)"
          @devolver="devolverProductoEnVenta(v.id, $event)"
          @cambiar="cambiarProductoEnVenta(v.id, $event)"
        />
        <div v-if="histVentasHayMas" class="hist-mas">
          <button class="link-btn" @click="histMostrarMas()">
            {{ hist.etiquetaMostrarMas(histVentasRestantes) }}
          </button>
        </div>
      </div>

      <div v-if="ventasStore.hayMasVentasVentana && !busqHist.trim()" class="hist-mas">
        <button class="link-btn" @click="ventasStore.cargarMasVentasVentana()">
          Mostrar ventas anteriores ({{ ventasStore.ventasVentana.length }} de {{ ventasStore.totalVentasBD }})
        </button>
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
          <HistorialVentaItem
            v-for="v in histItemsMostradosGrupo(g.items, g.cierre.id)"
            :key="v.id"
            :venta="v"
            :expandida="ventaExpandida === v.id"
            :editable="ventaEditable(v)"
            @toggle="toggleExpandirVenta(v.id)"
            @quitar="anularProductoEnVenta(v.id, $event)"
            @repetir="repetirVenta(v)"
            @devolver="devolverProductoEnVenta(v.id, $event)"
            @cambiar="cambiarProductoEnVenta(v.id, $event)"
          />
          <div v-if="histHayMasGrupo(g.items, g.cierre.id)" class="hist-mas">
            <button class="link-btn" @click="histMostrarMasGrupo(g.cierre.id)">
              {{ hist.etiquetaMostrarMas(histRestantesGrupo(g.items, g.cierre.id)) }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== VENTAS EN ESPERA ==================== -->
    <div v-if="listaEsperaAbierta" class="modal no-print">
      <div class="modal-box espera-box" role="dialog" aria-modal="true" aria-label="Ventas en espera">
        <div class="modal-title"><icon name="clock" :size="20"></icon> Ventas en espera ({{ esperas.length }})</div>
        <p class="det espera-nota">Sin apartar stock. Se revisa al recuperar.</p>
        <div v-if="esperas.length === 0" class="empty">No hay ventas en espera.</div>
        <div v-for="e in esperas" :key="e.id" class="espera-fila">
          <button
            type="button"
            class="espera-fila-principal"
            :disabled="procesandoEspera"
            :aria-label="'Recuperar la venta en espera de ' + tituloEspera(e) + ', ' + detalleEspera(e)"
            @click="recuperarConCliente(e.id)"
          >
            <span class="espera-fila-titulo">{{ tituloEspera(e) }}</span>
            <span class="espera-fila-detalle">{{ detalleEspera(e) }}</span>
            <span class="espera-fila-resumen">{{ resumenEspera(e) }}</span>
            <span v-if="ventasStore.carrito.length" class="espera-fila-intercambio">
              Al recuperarla, la venta actual pasa a espera.
            </span>
          </button>
          <div class="espera-fila-acciones">
            <button type="button" class="link-btn" @click="etiquetar(e)">Nombre</button>
            <button type="button" class="link-btn espera-quitar" @click="descartar(e)">Quitar</button>
          </div>
        </div>
        <button type="button" class="btn ghost u-50435ff2" @click="listaEsperaAbierta = false">Cerrar</button>
      </div>
    </div>

    <!-- Hoja de reconciliación (frente 45): nada se recorta ni se
         quita en silencio; cada línea afectada se decide aquí. -->
    <div v-if="reconciliacionAbierta && problemas.length" class="modal no-print">
      <div class="modal-box espera-box" role="dialog" aria-modal="true" aria-label="Revisar la venta recuperada">
        <div class="modal-title"><icon name="alert" :size="20"></icon> Revisar antes de cobrar</div>
        <p class="det espera-nota">Algo cambió. Tú decides.</p>
        <div v-for="(l, i) in problemas" :key="l.item.productoId + '-' + i" class="espera-problema">
          <p v-if="l.estado === 'falta-stock'">
            De «{{ l.item.nombre }}» quedan {{ fmtCant(l.hay ?? 0) }} y la venta lleva {{ fmtCant(l.cant) }}.
          </p>
          <p v-else>«{{ l.item.nombre }}» ya no está en el catálogo.</p>
          <div class="grid2">
            <button
              v-if="l.estado === 'falta-stock' && (l.hay ?? 0) > 0"
              type="button"
              class="btn pri"
              @click="decidirDejar(l)"
            >
              Dejar {{ fmtCant(l.hay ?? 0) }}
            </button>
            <button type="button" class="btn bad" @click="decidirQuitar(l)">
              <icon name="trash" :size="14" color="#fff"></icon> Quitar de la venta
            </button>
          </div>
        </div>
        <button type="button" class="btn ghost u-50435ff2" @click="reconciliacionAbierta = false">
          Revisar después
        </button>
      </div>
    </div>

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
        tabindex="-1"
        @keydown="atraparTabCobro"
      >
        <!-- P2-2: procesando, todo el contenido queda deshabilitado
             (fieldset: inputs, botones de método/chips, cliente,
             calculadora); antes solo el pie se deshabilitaba. Lo que
             se confirmó no se puede editar a mitad de proceso. -->
        <fieldset class="cobro-scroll" :disabled="procesandoVenta">
          <div class="modal-title"><icon name="check" :size="20"></icon> Cobrar venta</div>
          <div class="cobro-modal">Total a pagar: {{ fmt(cobroModal.total) }}</div>
          <!-- Frente 45: aviso suave, sin reserva ni bloqueo. -->
          <p v-if="avisoEsperaAlCobrar" class="espera-aviso-cobro" role="status">
            Ojo: hay una venta en espera con esto y no quedaría para ella.
          </p>

          <!-- Método de pago (solo efectivo, ADR-0014, 2026-12-09):
             el cobro solo ofrece efectivo y fiado. El fiado tampoco
             entra a caja: crea el por cobrar con el cliente y el
             vencimiento de abajo. Las ventas viejas por
             transferencia/tarjeta se siguen mostrando con su método,
             pero ya no se pueden crear. -->
          <!-- Fiado segmentado (2026-12-22): dos botones en vez de un
               desplegable de dos opciones. -->
          <div class="u-4d1411da">
            <span class="u-4f571e53" id="cobro-metodo-label">Método de pago</span>
            <div class="grid2" role="group" aria-labelledby="cobro-metodo-label">
              <button
                v-for="mp in METODOS_PAGO_VENTA_UI"
                :key="mp.value"
                type="button"
                class="btn u-2a0ca835"
                :class="cobroModal.metodoPago === mp.value ? 'pri' : 'ghost'"
                :aria-pressed="cobroModal.metodoPago === mp.value"
                :data-metodo="mp.value"
                @click="elegirMetodoPago(mp.value as 'efectivo' | 'fiado')"
              >
                {{ mp.label }}
              </button>
            </div>
          </div>
          <!-- Parcial: la frase fija sustituye al banner «No entra a
               caja», que aquí sería falso (el pago inicial sí entra). -->
          <div v-if="cobroModal.metodoPago === 'fiado' && cobroModal.fiarLoQueFalta" class="calc-total u-4d1411da">
            <div class="row">
              <span>Pagó {{ fmt(nDinero(cobroModal.recibido)) }} ahora · fía {{ fmt(cobroModal.falta) }}</span>
              <button type="button" class="link-btn" @click="fiarTodoElTotal">Fiar todo el total</button>
            </div>
          </div>
          <div v-else-if="cobroModal.metodoPago !== 'efectivo'" class="calc-total u-4d1411da">
            <div class="row">
              <span>Pago por {{ etiquetaMetodoPago(cobroModal.metodoPago) }}</span
              ><b>No entra a caja</b>
            </div>
          </div>

          <!-- Fiado: el cliente es obligatorio (un fiado sin cliente no
             tiene sentido) y el vencimiento es opcional. El cliente se
             elige del directorio de deudores (lista con buscador) o se
             escribe su nombre nuevo: el deudor se crea AL CONFIRMAR la
             venta (W5, 2026-12-09; el botón «+ Crear deudor» salió en
             el recorte 2026-12-22 por redundante). Sin cliente elegido
             ni nombre escrito, Confirmar no procesa (lo valida
             confirmarPago). -->
          <template v-if="cobroModal.metodoPago === 'fiado'">
            <div class="u-4d1411da">
              <label class="u-4f571e53" for="cobro-cliente">Cliente (obligatorio)</label>
              <div v-if="cobroModal.clienteId" class="calc-total u-4d1411da">
                <div class="row">
                  <span
                    >{{ cobroModal.clienteNombre }}
                    <span class="u-42a53c7d" v-if="clientesStore.saldoDe(cobroModal.clienteId) > 0">
                      · debe {{ fmt(clientesStore.saldoDe(cobroModal.clienteId)) }}
                    </span></span
                  >
                  <button class="link-btn" type="button" @click="quitarClienteFiado">Cambiar</button>
                </div>
              </div>
              <template v-else>
                <input
                  class="u-16000cc0"
                  id="cobro-cliente"
                  v-model="busqCliente"
                  type="text"
                  maxlength="80"
                  placeholder="Buscar deudor por nombre..."
                  autocorrect="on"
                  autocapitalize="words"
                />
                <div class="u-7c9f4eec" v-if="clientesCoincidentes.length">
                  <button
                    v-for="c in clientesCoincidentes"
                    :key="c.id"
                    type="button"
                    class="link-btn u-9e8a34cb"
                    @click="elegirClienteFiado(c.id)"
                  >
                    {{ c.nombre }}
                    <span class="u-42a53c7d" v-if="clientesStore.saldoDe(c.id) > 0">
                      · debe {{ fmt(clientesStore.saldoDe(c.id)) }}
                    </span>
                  </button>
                </div>
                <!-- Sin botón «+ Crear deudor» (recorte 2026-12-22,
                     QUITAR 2): el deudor nuevo se crea al confirmar el
                     pago (confirmarPagoConClienteNuevo), así que el
                     botón era un paso redundante. Solo queda el aviso. -->
                <p v-if="deudorNuevoAlConfirmar" class="texto-08 u-0d42f2bf">
                  Sin deudores con ese nombre: «{{ nombreClienteFiadoNormalizado }}» se creará al confirmar el pago.
                </p>
              </template>
            </div>
            <details
              class="u-4d1411da"
              :open="vencimientoAbierto"
              @toggle="vencimientoAbierto = ($event.target as HTMLDetailsElement).open"
            >
              <summary>Fecha de vencimiento (opcional)</summary>
              <label class="u-4f571e53" for="cobro-vencimiento">Vence el</label>
              <input class="u-16000cc0" id="cobro-vencimiento" v-model="cobroModal.fechaVencimiento" type="date" />
            </details>
          </template>

          <!-- Dinero recibido y calculadora: solo tienen sentido en efectivo.
             En transferencia/tarjeta no hay billetes que contar ni vuelto.
             El recibido sigue siendo OPCIONAL (2026-12-01): vacío = pago
             exacto, sin vuelto. Si se escribe un monto, se valida contra
             el total como antes. -->
          <template v-if="cobroModal.metodoPago === 'efectivo'">
            <div class="u-4d1411da">
              <label class="u-4f571e53" for="cobro-recibido">Dinero recibido (opcional)</label>
              <input
                class="u-8b4ab7f0"
                id="cobro-recibido"
                v-model="cobroModal.recibido"
                type="text"
                inputmode="decimal"
                placeholder="Vacío = monto exacto"
                autocomplete="off"
                @input="teclearRecibido"
              />
              <!-- Oleada 1, ventas 3: chips de «con cuánto paga» en 1
                   toque (nunca autoconfirman; re-tocar desmarca). -->
              <div class="chips-recibido" role="group" aria-label="Con cuánto paga">
                <button
                  type="button"
                  class="btn chip-recibido"
                  :class="cobroModal.chipRecibido === 'exacto' ? 'pri' : 'ghost'"
                  :aria-pressed="cobroModal.chipRecibido === 'exacto'"
                  @click="elegirChipRecibido('exacto')"
                >
                  Exacto
                </button>
                <button
                  v-for="chip in chipsRecibido"
                  :key="chip"
                  type="button"
                  class="btn chip-recibido"
                  :class="cobroModal.chipRecibido === chip ? 'pri' : 'ghost'"
                  :aria-pressed="cobroModal.chipRecibido === chip"
                  @click="elegirChipRecibido(chip)"
                >
                  ${{ fmtCant(chip) }}
                </button>
              </div>
            </div>
            <div class="calc-total u-4d1411da">
              <div v-if="cobroModal.falta > 0.01" class="row">
                <span>Falta</span><b class="neg">{{ fmt(cobroModal.falta) }}</b>
              </div>
              <div v-else-if="cobroModal.sobra > 0.01" class="row">
                <span>Vuelto</span><b class="pos">{{ fmt(cobroModal.sobra) }}</b>
              </div>
              <div v-else-if="nDinero(cobroModal.recibido) > 0" class="row">
                <span>Estado</span><b class="pos">Exacto ✓</b>
              </div>
              <div v-else class="row"><span>Pago</span><b class="pos">Exacto ✓</b></div>
            </div>
            <!-- Fiar solo lo que falta (frente 46): un toque pasa a
                 elegir cliente; el pago inicial entra a caja como abono
                 enlazado y la deuda nace solo por la falta. -->
            <button
              v-if="cobroModal.falta > 0.01 && nDinero(cobroModal.recibido) > 0"
              type="button"
              class="btn ghost u-4d1411da"
              @click="fiarLoQueFalta"
            >
              Fiar los {{ fmt(cobroModal.falta) }} que faltan
            </button>

            <button
              v-if="cfg.calcBilletesActiva"
              class="btn ghost texto-08 u-4d1411da"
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
        </fieldset>

        <div class="cobro-pie">
          <button class="btn ok" @click="confirmarPagoConClienteNuevo" :disabled="procesandoVenta">
            {{ procesandoVenta ? 'Procesando...' : 'Confirmar pago' }}
          </button>
          <!-- Frente 45: aparcar desde el cobro solo sin dinero
               recibido; con dinero se bloquea y se dice por qué. -->
          <button
            type="button"
            class="btn ghost u-50435ff2"
            :disabled="
              procesandoVenta || procesandoEspera || nDinero(cobroModal.recibido) > 0 || cobroModal.totalContado > 0
            "
            @click="ponerEnEsperaDesdeCobro"
          >
            <icon name="clock" :size="14" :color="'var(--warn-txt)'"></icon> Poner en espera
          </button>
          <p v-if="nDinero(cobroModal.recibido) > 0 || cobroModal.totalContado > 0" class="det espera-nota">
            Ya recibiste dinero de esta venta. Cóbrala o devuelve el dinero antes de ponerla en espera.
          </p>
          <button class="btn ghost u-50435ff2" :disabled="procesandoVenta" @click="cerrarCobro">Cancelar</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, defineAsyncComponent, nextTick, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { n, m, nDinero } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { itemsVenta, METODOS_PAGO_VENTA_UI, etiquetaMetodoPago, estadoPrecioLinea } from '../types';
import type { ItemCarrito } from '../types';
import { sugerenciasRecibido } from '../utils/billetes';
import { useVentasStore } from '../stores/useVentasStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { cargarStoresEmpleados, useAvisosDormido, useEmpleadoDormido } from '../stores/empleadosDormidos';
import { esModoEmpleadoActivo } from '../services/modoEmpleado';
import { useUIStore } from '../stores/useUIStore';
import { useCobro } from '../composables/useCobro';
import { errorCargaInicio } from '../stores/cargaInicio';
import { useClientesStore, normalizarNombreCliente } from '../stores/useClientesStore';
// Dormir de verdad (ADR-0015): PanelTurno solo existe con la llave
// encendida en modo empleado; su chunk no va en el precache.
const PanelTurno = defineAsyncComponent(() => import('../components/PanelTurno.vue'));
import HistorialVentaItem from '../components/HistorialVentaItem.vue';
import { useHistorialVentas } from './ventas/useHistorialVentas';
import { useCarritoVentas } from './ventas/useCarritoVentas';
import { useEsperaVentas } from './ventas/useEsperaVentas';
import { useAnulacionesVentas } from './ventas/useAnulacionesVentas';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import CalculadoraBilletes from '../components/CalculadoraBilletes.vue';
import { mostrarError } from '../utils/errorClaro';
import { teclaActiva } from '../utils/teclado';
import { plural } from '../utils/texto';

const router = useRouter();
const configStore = useConfigStore();
const ui = useUIStore();
const ventasStore = useVentasStore();
const productosStore = useProductosStore();
const clientesStore = useClientesStore();
const avisosStore = useAvisosDormido();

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
    ventasStore.cargarVentanaVentas(),
    productosStore.asegurarProductos(),
    clientesStore.asegurarClientes(),
    // Lote A10: los avisos del jefe para este empleado.
    // Dormir de verdad: los avisos del jefe solo existen con la llave
    // encendida; se espera a que el store dormido cargue para asegurarlos.
    CUENTAS_EMPLEADOS_ACTIVO
      ? cargarStoresEmpleados()
          .then(() => avisosStore.value.cargaAvisos.asegurar())
          .catch((e) => console.warn('ventas: no cargó el chunk de empleados', e))
      : Promise.resolve(),
  ]);
});
const cfg = configStore.cfg;

// ===== LÍNEAS DEL CARRITO (oleada 1, ventas 5/#5) =====
/** Estado de precio + ganancia secuencial de cada línea, en orden. */
const estadosLineas = computed(() =>
  ventasStore.carrito.map((it, i) => {
    const ganancia = gananciaItem(it, i);
    return { ...estadoPrecioLinea(it, cfg.umbralDescuentoPct, ganancia), ganancia };
  })
);
/** % sin decimales si es entero (10 %), con uno si no (12.5 %). */
function fmtPct(pct: number): string {
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
}
/** ¿Ya está todo el stock en el carrito? El + se apaga y se dice. */
function todoElStock(it: ItemCarrito): boolean {
  if (it.ventaRapida) return false;
  const disponible = stock(it.productoId);
  return disponible > 0 && ventasStore.sumaEnCarrito(it.productoId) >= disponible;
}
/** Precio antes de tocar el campo: vacío/inválido al salir lo restaura. */
const precioPrevio = ref('');
function enfocarPrecio(it: ItemCarrito, e: FocusEvent) {
  precioPrevio.value = String(it.precio);
  (e.target as HTMLInputElement).select();
}

// ===== MODO EMPLEADO V2 (Lote A6, Corrección 3) =====
// El modo efectivo es el legado (sin identidad) o la sesión de un
// empleado identificado. El empleado solo ve SUS ventas de hoy (sin
// ventas de otros ni totales de la tienda) y cobra abonos desde aquí
// (sub-ruta `ventas/abonos`, D6). En modo legado no hay identidad: no
// hay «mis ventas» que mostrar (como antes, sin historial).
// Dormir de verdad (ADR-0015): sin import estático del store de
// empleados; con la llave encendida llega por import() dinámico.
const empleadoStore = useEmpleadoDormido();
if (CUENTAS_EMPLEADOS_ACTIVO)
  void cargarStoresEmpleados().catch((e) => console.warn('no cargó el chunk de empleados', e));
// ADR-0015: con las cuentas desactivadas el modo empleado nunca está
// activo (el interruptor legado guardado se ignora).
const modoEmpleadoActivo = computed(
  () => CUENTAS_EMPLEADOS_ACTIVO && esModoEmpleadoActivo(cfg.modoEmpleado, empleadoStore.value.haySesionEmpleado)
);
const misVentasHoy = computed(() => {
  const e = empleadoStore.value.empleadoActivo;
  if (!empleadoStore.value.haySesionEmpleado || !e) return [];
  return ventasStore.ventasDelDiaDeEmpleado(e.id);
});
/** Total de MIS ventas de hoy (no de la tienda): lo único que el empleado ve sumado. */
const miTotalHoy = computed(() => m(misVentasHoy.value.reduce((s, v) => s + n(v.total), 0)));

/**
 * Avisos del jefe sin leer para el empleado activo (Lote A10): la
 * tarjeta en Ventas hasta marcarlos como leídos.
 */
const avisosSinLeer = computed(() => {
  const e = empleadoStore.value.empleadoActivo;
  if (!empleadoStore.value.haySesionEmpleado || !e) return [];
  return avisosStore.value.avisosSinLeerDe(e.id);
});

/** Marca un aviso como leído (acuse para el jefe: lo ve como «visto»). */
async function marcarAvisoLeido(avisoId: string): Promise<void> {
  try {
    await avisosStore.value.marcarLeido(avisoId);
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo marcar el aviso como leído' });
  }
}

const {
  busqHist,
  buscandoHist,
  busquedaHistCompleta,
  errorHist,
  reintentarBusquedaHist,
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
  favoritosAgotados,
  masVendidosVenta,
  sugerenciasErrataVenta,
  usarSugerenciaErrata,
  ventaRapidaAbierta,
  ventaRapidaForm,
  buscadorVentaRef,
  sinStockMostrados,
  sinStockRestantes,
  busquedaVenta,
  avisoEnterAmbiguo,
  resaltadoEnterId,
  registrarCompraAgotado,
  agregarVentaRapida,
  irAInventarioCrear,
  agregarAlCarrito,
  agregarPrimero,
  quitarDelCarrito,
  limpiarCarritoConfirmado,
  repetirVenta,
} = useCarritoVentas();
const { anularProductoEnVenta, anularVenta, devolverProductoEnVenta, cambiarProductoEnVenta } = useAnulacionesVentas();
const {
  esperas,
  listaEsperaAbierta,
  reconciliacionAbierta,
  procesandoEspera,
  problemas,
  diferenciaPrecio,
  avisoEsperaAlCobrar,
  revisarAntesDeCobrar,
  decidirDejar,
  decidirQuitar,
  usarPrecioDeHoy,
  aparcar,
  aparcarDesdeCobro,
  recuperar,
  descartar,
  etiquetar,
  tituloEspera,
  detalleEspera,
  resumenEspera,
} = useEsperaVentas();
/** Contador real (frente 14): «20 de 37 resultados» si hay más de los que caben. */
const textoContadorVenta = computed(() => {
  const total = busquedaVenta.value.total;
  const mostrados = listaVenta.value.length;
  return total > mostrados
    ? mostrados + ' de ' + total + ' ' + plural(total, 'resultado')
    : total + ' ' + plural(total, 'resultado');
});
// ===== COBRO =====
// `denominaciones` y `sumarBillete` ya no se usan en esta vista (la
// calculadora de billetes es el componente CalculadoraBilletes y suma
// por dentro), pero se mantienen en useCobro por compatibilidad con
// sus tests; aquí solo se desestructura lo que la vista usa.
const {
  cobroModal,
  procesandoVenta,
  iniciarCobro: iniciarCobroSinRevisar,
  calcBilletes,
  teclearRecibido,
  elegirChipRecibido,
  elegirMetodoPago,
  fiarLoQueFalta,
  fiarTodoElTotal,
  confirmarPago,
  cerrarCobro,
} = useCobro();
/**
 * Cobrar pasa primero por la reconciliación (frente 45): si falta
 * stock o algo salió del catálogo, se decide en la hoja y no explota
 * el FIFO delante del cliente.
 */
function iniciarCobro() {
  if (revisarAntesDeCobrar()) return;
  iniciarCobroSinRevisar();
}

/** Recuperar trayendo también el cliente de fiado si venía con él. */
function recuperarConCliente(id: string) {
  const espera = recuperar(id);
  if (espera?.clienteId) {
    cobroModal.clienteId = espera.clienteId;
    cobroModal.clienteNombre = espera.clienteNombre || '';
    cobroModal.clienteNuevoNombre = '';
  }
}

/** Poner en espera desde el modal de cobro (sin dinero recibido). */
function ponerEnEsperaDesdeCobro() {
  aparcarDesdeCobro(
    cobroModal.recibido,
    cobroModal.totalContado,
    {
      ...(cobroModal.clienteId ? { clienteId: cobroModal.clienteId } : {}),
      ...(cobroModal.clienteNombre ? { clienteNombre: cobroModal.clienteNombre } : {}),
    },
    () => {
      ui.cobroAbierto = false;
    }
  );
}

/** Chips de «con cuánto paga» según el total vivo de la hoja. */
const chipsRecibido = computed(() => sugerenciasRecibido(cobroModal.total));

/**
 * Modal de cobro como diálogo accesible (oleada 1, ventas 3): el
 * teclado solo sale cuando hace falta. Al abrir en efectivo y al
 * volver a efectivo el foco va al contenedor del diálogo
 * (tabindex="-1": el trap y Escape siguen funcionando), NO a
 * «recibido» ni a «Confirmar pago» (Enter confirmaría por
 * accidente). Con los chips, teclear es el caso raro: el teclado
 * aparece al tocar «recibido». En fiado se enfoca el cliente.
 */
const cobroModalRef = ref<HTMLElement | null>(null);
// Vencimiento plegado con estado propio (ver InventarioView).
const vencimientoAbierto = ref(false);
watch(
  () => cobroModal.fechaVencimiento,
  (fecha) => {
    if (fecha) vencimientoAbierto.value = true;
  }
);
function enfocarDialogoCobro() {
  void nextTick(() => {
    cobroModalRef.value?.focus();
  });
}
watch(
  () => ui.cobroAbierto,
  (abierto) => {
    if (abierto && cobroModal.metodoPago === 'efectivo') enfocarDialogoCobro();
  }
);
watch(
  () => cobroModal.metodoPago,
  (metodo) => {
    if (metodo === 'efectivo' && ui.cobroAbierto) enfocarDialogoCobro();
    // Al elegir fiado, el foco va al cliente (obligatorio): es el primer
    // campo que hay que llenar antes de confirmar.
    if (metodo === 'fiado' && ui.cobroAbierto) {
      // Saldos cargados al fiar (arranque frío: sin esto el picker no
      // sugiere deudores ni dice «debe X»).
      void clientesStore
        .asegurarClientes()
        .then(() => clientesStore.actualizarSaldos())
        .catch((e) => console.warn('saldos de clientes al fiar', e));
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
  if (activo === box) {
    e.preventDefault();
    (e.shiftKey ? ultimo : primero).focus();
    return;
  }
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
/** ¿Lo escrito es un deudor nuevo? Solo si no existe ya uno con ese
 * nombre; en ese caso se crea al confirmar el pago (sin botón previo). */
const deudorNuevoAlConfirmar = computed(
  () =>
    nombreClienteFiadoNormalizado.value !== '' && !clientesStore.clientePorNombre(nombreClienteFiadoNormalizado.value)
);

function elegirClienteFiado(id: string) {
  const c = clientesStore.clientePorId(id);
  if (!c) return;
  cobroModal.clienteId = c.id;
  cobroModal.clienteNombre = c.nombre;
  cobroModal.clienteNuevoNombre = '';
  busqCliente.value = '';
}

/**
 * Confirmar el pago con deudor nuevo (oleada 2): el cliente NO se crea
 * aquí. Si lo escrito ya existe (también con otra tilde: «Maria» con
 * «María» en el directorio) se elige ese, con su límite; si es nuevo,
 * el nombre viaja en el modal y el cliente nace dentro de la
 * transacción de la venta. Abandonar el modal o cancelar el límite ya
 * no deja clientes huérfanos.
 */
function confirmarPagoConClienteNuevo() {
  // Frente 45: si el stock cambió con el modal abierto, decidir antes.
  if (problemas.value.length > 0) {
    ui.cobroAbierto = false;
    reconciliacionAbierta.value = true;
    return;
  }
  if (cobroModal.metodoPago === 'fiado' && !cobroModal.clienteId) {
    const nombre = nombreClienteFiadoNormalizado.value;
    if (nombre) {
      const existente = clientesStore.clientePorNombre(nombre);
      if (existente) {
        elegirClienteFiado(existente.id);
      } else {
        cobroModal.clienteNuevoNombre = nombre;
        cobroModal.clienteNombre = nombre;
      }
    }
  }
  confirmarPago();
}

function quitarClienteFiado() {
  cobroModal.clienteId = '';
  cobroModal.clienteNombre = '';
  cobroModal.clienteNuevoNombre = '';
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
