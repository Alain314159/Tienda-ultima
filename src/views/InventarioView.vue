<template>
  <section v-if="sec === 'inventario'" class="fade-up">
    <h1 class="view-title">Inventario</h1>
    <div class="balance verde">
      <div class="lbl"><icon name="package" :size="14" color="#fff"></icon> Mercancía a costo</div>
      <div class="val">{{ fmt(valorInventario) }}</div>
      <div class="sub">
        {{ fmtCant(unidadesTotal) }} unidades · {{ lotesActivos.length }} lotes
        <span v-if="lotesSinCosto > 0"> · {{ lotesSinCosto }} sin costo cuentan como $0</span>
      </div>
    </div>

    <div class="u-18383994">
      <button class="btn pri u-83e2274a" @click="abrirCrearProducto()">
        <icon name="tag" :size="16" color="#fff"></icon> Crear producto
      </button>
      <!-- Conteo físico guiado (frente 44): sesión uno a uno tecleando
           lo contado; el ajuste suelto por producto se queda en la
           fila (⋯ → Ajustar stock) y en Caja. -->
      <button class="btn ok u-83e2274a" @click="abrirConteo(false)">
        <icon name="package" :size="16" color="#fff"></icon> Contar mercancía
      </button>
      <!-- Lo diario delante (2026-12-22): CSV y compartir precios son
           ocasionales y viven en este menú plegado, no junto a Crear. -->
      <details class="u-531f9f01">
        <summary>Más acciones</summary>
        <button class="btn ghost" @click="ajustePreciosAbierto = !ajustePreciosAbierto">
          Ajustar precios en bloque
        </button>
        <button class="btn ghost" @click="ui.shareSheetAbierto = true">Compartir precios</button>
        <button class="btn ghost" @click="exportarCSV">Exportar CSV</button>
        <button class="btn ghost" @click="csvInputRef?.click()">Importar CSV</button>
      </details>
      <input
        class="u-5790ffba"
        ref="csvInputRef"
        type="file"
        accept=".csv,text/csv"
        aria-label="Elegir archivo CSV para importar"
        @change="importarCSV"
      />
    </div>

    <!-- Ajuste de precios en bloque (oleada calma): porcentaje o
         importe, con vista previa producto a producto antes de
         aplicar y deshacer del lote entero. Solo cambia precios de
         venta futuros: no mueve dinero de caja. -->
    <div v-if="ajustePreciosAbierto" class="card">
      <h2 class="card-title"><icon name="tag" :size="18" color="var(--pri-txt)"></icon> Ajustar precios en bloque</h2>
      <p class="texto-08">
        Sube o baja el precio de venta de varios productos a la vez. Revisa la vista previa y desmarca los que no
        quieras ajustar. Esto no mueve dinero de caja ni cambia las ventas ya registradas.
      </p>
      <label class="fld-label" for="ajuste-precios-alcance">Productos a ajustar</label>
      <select id="ajuste-precios-alcance" v-model="ajustePreciosAlcance">
        <option value="todos">Todos los productos activos</option>
        <option value="lista">Solo los de la lista actual (búsqueda y filtro)</option>
      </select>
      <label class="fld-label" for="ajuste-precios-modo">Tipo de ajuste</label>
      <select id="ajuste-precios-modo" v-model="ajustePreciosModo">
        <option value="porcentaje">Porcentaje (%)</option>
        <option value="importe">Importe por producto</option>
      </select>
      <label class="fld-label" for="ajuste-precios-valor">
        {{ ajustePreciosModo === 'porcentaje' ? 'Porcentaje de ajuste' : 'Importe de ajuste por producto' }}
      </label>
      <input
        id="ajuste-precios-valor"
        v-model="ajustePreciosValor"
        type="number"
        inputmode="decimal"
        step="0.01"
        :placeholder="ajustePreciosModo === 'porcentaje' ? 'Ej. 10 para subir 10 %' : 'Ej. 5 para subir $5.00'"
        autocomplete="off"
      />
      <p class="texto-08">Para bajar precios, escribe un número negativo (ej. -10).</p>

      <template v-if="ajustePreciosValorNumero !== 0">
        <p class="texto-09">
          Vista previa: se ajustan {{ filasAjusteSeleccionadas.length }} de
          {{ vistaPreviaAjuste.length }} productos<span v-if="filasAjusteOmitidas.length">
            · {{ filasAjusteOmitidas.length }} se omiten (el motivo va en su fila)</span
          >.
        </p>
        <div v-for="f in vistaPreviaAjusteMostrada" :key="f.id" class="inv-lote">
          <label>
            <input
              type="checkbox"
              :checked="f.aplicable && !ajustePreciosExcluidos[f.id]"
              :disabled="!f.aplicable"
              :aria-label="'Incluir ' + f.nombre + ' en el ajuste'"
              @change="alternarExcluidoAjuste(f.id, $event)"
            />
            {{ f.nombre }}
          </label>
          <span v-if="f.aplicable">
            {{ fmt(f.antes) }} → <b>{{ fmt(f.despues) }}</b> ({{ f.diferencia > 0 ? '+' : '' }}{{ fmt(f.diferencia) }})
          </span>
          <span v-else>{{ fmt(f.antes) }} · {{ f.motivo }}</span>
        </div>
        <p v-if="vistaPreviaAjuste.length > vistaPreviaAjusteMostrada.length" class="texto-08">
          Se muestran los primeros {{ vistaPreviaAjusteMostrada.length }} de {{ vistaPreviaAjuste.length }} productos;
          el ajuste se aplica a los marcados de toda la lista.
        </p>
      </template>

      <button
        type="button"
        class="btn pri"
        :disabled="aplicandoAjustePrecios || filasAjusteSeleccionadas.length === 0"
        @click="pedirAplicarAjustePrecios"
      >
        {{
          aplicandoAjustePrecios ? 'Aplicando…' : 'Aplicar ajuste a ' + filasAjusteSeleccionadas.length + ' productos'
        }}
      </button>
      <button type="button" class="btn ghost" @click="ajustePreciosAbierto = false">Cerrar</button>

      <div v-if="ultimoLotePrecios" class="info-box">
        <p class="texto-09">
          Último ajuste en bloque: {{ textoAjusteEnBloque(ultimoLotePrecios.modo, ultimoLotePrecios.valor) }} el
          {{ fmtFH(ultimoLotePrecios.fecha) }}, en {{ ultimoLotePrecios.cantidad }}
          {{ ultimoLotePrecios.cantidad === 1 ? 'producto' : 'productos' }}. Puedes deshacerlo entero; si un precio
          cambió después del ajuste, ese producto no se toca.
        </p>
        <button
          type="button"
          class="btn ghost"
          :disabled="deshaciendoAjustePrecios"
          @click="pedirDeshacerAjustePrecios"
        >
          {{ deshaciendoAjustePrecios ? 'Deshaciendo…' : 'Deshacer último ajuste en bloque' }}
        </button>
      </div>
    </div>

    <!-- Dinero dormido: existencia que no rota. Se calcula solo al
         pedirlo (lee el historial de ventas una vez), no al entrar. -->
    <div class="card" data-dinero-dormido>
      <h2 class="card-title"><icon name="package" :size="18" color="var(--pri-txt)"></icon> Dinero dormido</h2>
      <p class="det">
        Mercancía con existencia que lleva {{ umbralDormido }} días o más sin venderse (umbral de Ajustes →
        Notificaciones). Es dinero parado en el estante: aquí ves cuánto es a costo y qué podrías hacer con cada
        producto. No se cambia ningún precio ni stock desde aquí.
      </p>
      <button type="button" class="btn ghost" :disabled="cargandoDormido" @click="verDineroDormido">
        {{
          cargandoDormido ? 'Revisando ventas…' : informeDormido ? 'Actualizar informe' : 'Ver productos sin rotación'
        }}
      </button>
      <template v-if="informeDormido">
        <p v-if="informeDormido.productos.length === 0" class="empty">
          Nada dormido: todo lo que tiene existencia se ha vendido dentro del umbral.
        </p>
        <template v-else>
          <div class="row total">
            <span>
              {{ informeDormido.productos.length }}
              {{ plural(informeDormido.productos.length, 'producto') }} sin rotación
            </span>
            <b>{{ fmt(informeDormido.totalValorCosto) }} a costo</b>
          </div>
          <div v-for="d in informeDormido.productos.slice(0, 20)" :key="d.productoId" class="item">
            <div class="info">
              <div class="nm">
                {{ d.nombre }} · {{ fmtCant(d.stock) }} {{ d.unidad || '' }} · {{ fmt(d.valorCosto) }} a costo
              </div>
              <div class="det">
                {{
                  d.nuncaVendido
                    ? 'Nunca se ha vendido; entró hace ' + d.diasSinVender + ' días'
                    : 'Última venta hace ' + d.diasSinVender + ' días'
                }}
                · precio {{ fmt(d.precio) }}
              </div>
              <div class="det">Sugerencia: {{ d.sugerencia }}</div>
            </div>
          </div>
          <p v-if="informeDormido.productos.length > 20" class="det">
            Se muestran los 20 de mayor valor a costo, de {{ informeDormido.productos.length }} en total.
          </p>
        </template>
      </template>
    </div>

    <!-- Conteo a medias (frente 44): el borrador vive solo en este
         teléfono; al volver a Inventario se ofrece seguir o descartar. -->
    <div v-if="conteoAMedias && !conteoAbierto" class="card">
      <p>Tienes un conteo a medias: {{ conteoAMedias.contados }} de {{ conteoAMedias.total }} contados.</p>
      <div class="grid2">
        <button type="button" class="btn pri" @click="abrirConteo(true)">Seguir contando</button>
        <button type="button" class="btn ghost" @click="pedirDescartarConteo">Descartar</button>
      </div>
    </div>
    <ConteoSesion
      v-if="conteoAbierto"
      :abrir-contando="conteoAbrirContando"
      @cerrar="cerrarConteo"
      @actualizado="cargarConteoAMedias"
    />

    <!-- Ajuste de stock desde Inventario (2026-12-22): el mismo
         formulario de Caja, con el producto de la fila ya elegido. -->
    <div v-if="ajusteProductoId">
      <MermaAjuste :producto-id-inicial="ajusteProductoId" />
      <button class="btn ghost" @click="ajusteProductoId = ''">Cerrar ajuste de stock</button>
    </div>

    <!-- FORMULARIO DE PRODUCTO (antes en ProductosView): modal centrado
         como los cuadros de confirmar (orden de Alain 2026-12-07).
         R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
         foco): antes era un div casero con role manual. -->
    <DialogRoot :open="formVisible" @update:open="onOpenChangeFormProducto">
      <DialogPortal>
        <DialogOverlay class="modal no-print" />
        <DialogContent class="modal-box">
          <DialogTitle as="div" class="modal-title">
            <icon name="tag" :size="20"></icon>
            {{ prodForm.editId ? 'Editar' : 'Agregar' }} producto
          </DialogTitle>
          <DialogDescription class="sr-only">
            Nombre, precio, stock mínimo, unidad y código del producto.
          </DialogDescription>
          <label class="fld-label" for="prod-nombre">Nombre del producto</label>
          <input
            id="prod-nombre"
            v-model="prodForm.nombre"
            type="text"
            placeholder="Nombre del producto"
            maxlength="120"
            autocorrect="on"
            autocapitalize="sentences"
            spellcheck="true"
          />
          <div v-if="sugerencias.length" class="sugerencias">
            <div class="sugerencias-titulo">¿Quisiste decir…?</div>
            <button v-for="s in sugerencias" :key="s" type="button" class="sugerencia" @click="prodForm.nombre = s">
              {{ s }}
            </button>
          </div>
          <label class="fld-label" for="prod-precio">Precio de venta</label>
          <input
            id="prod-precio"
            v-model="prodForm.precio"
            type="number"
            inputmode="decimal"
            step="0.01"
            placeholder="Precio de venta"
            autocomplete="off"
          />
          <!-- Favorito (#7, lote N1): aparece en la fila de favoritos de
               Ventas para venderlo con un toque. También se marca con la
               pulsación larga sobre el producto. -->
          <label class="u-23420132">
            <input id="prod-favorito" v-model="prodForm.favorito" type="checkbox" />
            ★ Favorito (acceso rápido en Ventas)
          </label>
          <!-- Crear corto (2026-12-22): nombre + precio + favorito; el
               resto queda plegado. Al editar se abre para verlo todo.
               Nace sin stock: no se pide stock ni coste. -->
          <details
            class="u-4d1411da"
            :open="masDatosAbierto"
            @toggle="masDatosAbierto = ($event.target as HTMLDetailsElement).open"
          >
            <summary>Más datos (opcional)</summary>
            <label class="fld-label" for="prod-stockmin">Stock mínimo</label>
            <input
              id="prod-stockmin"
              v-model="prodForm.stockMin"
              type="number"
              inputmode="decimal"
              step="0.1"
              placeholder="Stock mín."
              autocomplete="off"
            />
            <label class="fld-label" for="prod-unidad">Unidad (opcional)</label>
            <input
              class="u-4d1411da"
              id="prod-unidad"
              v-model="prodForm.unidad"
              type="text"
              placeholder="Unidad (opcional: und, kg, lt...)"
              maxlength="20"
              autocorrect="on"
              autocapitalize="sentences"
            />

            <!-- Venta por peso (#3, lote N1): cantidades fraccionarias (0.5 lb)
           a precio por unidad de peso. La unidad de arriba (lb/kg) es la
           unidad de peso y de stock. -->
            <label class="u-23420132">
              <input id="prod-porpeso" v-model="prodForm.porPeso" type="checkbox" />
              Se vende por peso (cantidades con decimales, ej. 0.5 lb)
            </label>

            <label class="fld-label" for="prod-codigo">Código de barras (opcional)</label>
            <input
              class="u-4d1411da"
              id="prod-codigo"
              v-model="prodForm.codigo"
              type="text"
              inputmode="text"
              placeholder="EAN-13, UPC o Code128 (opcional)"
              maxlength="50"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
              autocomplete="off"
            />

            <label class="fld-label" for="prod-nota">Nota interna (opcional)</label>
            <textarea
              id="prod-nota"
              v-model="prodForm.nota"
              placeholder="Nota interna (opcional)"
              rows="2"
              maxlength="500"
              autocorrect="on"
              autocapitalize="sentences"
              class="texto-09 u-1f3353c0"
            ></textarea>
          </details>

          <button class="btn pri" @click="guardarProducto()" :disabled="guardandoProducto">
            {{ guardandoProducto ? 'Guardando…' : prodForm.editId ? 'Actualizar' : 'Guardar' }}
          </button>
          <button class="btn ghost u-50435ff2" @click="pedirCerrarFormProducto()">Cancelar</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <div class="card">
      <h2 class="card-title"><icon name="package" :size="18" color="var(--pri-txt)"></icon> Inventario por producto</h2>
      <!-- E18: pista visible de la pulsación larga (abre Editar/Archivar). -->
      <div class="det u-4d1411da">Mantén pulsado un producto para editarlo o archivarlo, o pulsa ⋯ en su fila</div>
      <div class="search">
        <label class="sr-only" for="busq-prod">Buscar producto</label>
        <input
          id="busq-prod"
          v-model="busqProd"
          type="text"
          placeholder="Buscar..."
          autocorrect="on"
          autocapitalize="sentences"
        />
      </div>
      <div class="u-4c4f7400">
        <div class="chart-toggle u-8d25effd" role="group" aria-label="Filtrar por stock">
          <button :class="{ activo: filtroEfectivo === 'todos' }" @click="setFiltroStock('todos')">Todos</button>
          <button :class="{ activo: filtroEfectivo === 'con-existencia' }" @click="setFiltroStock('con-existencia')">
            Con existencia
          </button>
          <button :class="{ activo: filtroEfectivo === 'agotados' }" @click="setFiltroStock('agotados')">
            Agotados
          </button>
          <button :class="{ activo: filtroEfectivo === 'bajos' }" @click="setFiltroStock('bajos')">Stock bajo</button>
        </div>
        <button class="btn ghost u-80759808" @click="mostrarArchivados = !mostrarArchivados">
          {{ mostrarArchivados ? 'Ocultar archivados' : 'Ver archivados' }}
        </button>
      </div>
      <div v-if="busqProd.trim() && filtroEfectivo !== 'todos'" class="det">
        Buscando en todo el inventario, también los agotados.
      </div>
      <div v-if="invAgrupado.length === 0" class="empty">
        <!-- Vacío veraz (ronda 2): con todo agotado y «Con existencia»
             puesto no se dice «aún no hay productos» — sí hay, están
             agotados — y se ofrece verlos. «Aún no hay» solo cuando
             de verdad no hay ningún producto activo. -->
        <template v-if="busqProd.trim()">Sin productos que coincidan con la búsqueda o el filtro.</template>
        <template v-else-if="filtroEfectivo === 'con-existencia' && productosAgotados.length > 0">
          No hay productos con existencia: tienes {{ productosAgotados.length }}
          {{ productosAgotados.length === 1 ? 'producto agotado' : 'productos agotados' }}.
          <div class="u-7f03210f">
            <button class="btn ghost u-65dfb412" @click="setFiltroStock('agotados')">Ver los agotados</button>
          </div>
        </template>
        <template v-else-if="productosStore.prodsActivos.length === 0 && productosStore.productos.length > 0">
          Solo hay productos archivados.
          <div class="u-7f03210f">
            <button class="btn ghost u-65dfb412" @click="mostrarArchivados = true">Ver archivados</button>
          </div>
        </template>
        <template v-else-if="productosStore.prodsActivos.length === 0">
          Aún no hay productos. Crea el primero con el botón de arriba.
        </template>
        <template v-else>
          Sin productos que coincidan con la búsqueda o el filtro.
          <div class="u-7f03210f">
            <button class="btn ghost u-65dfb412" @click="setFiltroStock('todos')">Ver todos</button>
          </div>
        </template>
        <!-- W5 (2026-12-09): crear desde la búsqueda sin resultados,
             igual que en Ventas (E19): abre el formulario con el nombre
             ya escrito. Solo cuando hay texto buscado: con solo un
             filtro activo no hay nombre que prellenar. El producto nace
             sin stock (así se queda por orden de Alain) y se le da
             stock y coste en Compras. -->
        <div class="u-7f03210f" v-if="busqProd.trim()">
          <button class="btn ghost u-65dfb412" @click="crearDesdeBusqueda">
            Crear «{{ busqProd.trim().slice(0, 60) }}»
          </button>
        </div>
      </div>
      <div v-for="g in invMostrado" :key="g.id" class="inv-group" :id="'ref-' + g.id">
        <div class="inv-head-row">
          <div
            class="inv-head"
            role="button"
            tabindex="0"
            :aria-expanded="!!invExpandido[g.id]"
            @click="clickGrupo(g)"
            @keydown="teclaActiva($event, () => (invExpandido[g.id] = !invExpandido[g.id]))"
            @pointerdown="lpInicio($event, g)"
            @pointermove="lpMover"
            @pointerup="lpCancelar"
            @pointerleave="lpCancelar"
            @pointercancel="lpCancelar"
          >
            <div :class="{ 'atenuado-mitad': g.archivado }">
              <div class="nm">
                {{ g.nombre }}
                <span class="u-e5083745" v-if="g.favorito" aria-label="Favorito">★</span>
                <span v-if="g.porPeso" class="badge u-b3fd380d" aria-label="Se vende por peso">por peso</span>
              </div>
              <div v-if="g.codigo" class="det u-3be96231">Código: {{ g.codigo }}</div>
              <div v-if="g.nota" class="det u-9a415539">📝 {{ g.nota }}</div>
              <div class="stock-line">
                <span class="badge" :class="badgeStock(g)">{{ txtBadge(g) }}</span>
                <span class="stock-num">Stock: {{ formatStock(g.id, g.stockTotal) }}</span>
                <span class="u-54235c19">{{ fmt(g.precio) }}</span>
              </div>
              <div class="det">Valor: {{ fmt(g.valorTotal) }}</div>
            </div>
            <icon name="chevron" :size="18" :color="'var(--mut)'" :class="{ 'girado-180': invExpandido[g.id] }"></icon>
          </div>
          <!-- A-E4: boton por fila para abrir el sheet Editar/Archivar por
               teclado (y con un toque, sin pulsacion larga). Hermano del
               inv-head, no dentro: un boton dentro de un role="button"
               seria un interactivo anidado. -->
          <button
            type="button"
            class="inv-mas-btn"
            :aria-label="'Opciones de ' + g.nombre + ': editar o archivar'"
            @click="lpProducto = g"
          >
            ⋯
          </button>
        </div>
        <div v-if="invExpandido[g.id]" class="inv-lotes">
          <div v-if="g.lotes.length === 0" class="empty u-81324c5e">Sin mercancía comprada (stock 0)</div>
          <div v-for="l in g.lotes" :key="l.id" class="inv-lote">
            <span
              >{{ fmtFH(l.fecha) }} · {{ fmtCant(n(l.cantidadInicial) - n(l.cantidadVendida)) }}/{{
                fmtCant(l.cantidadInicial)
              }}
              {{ g.unidad || '' }}</span
            >
            <span
              >@{{ fmt(l.costo) }} = <b>{{ fmt((n(l.cantidadInicial) - n(l.cantidadVendida)) * l.costo) }}</b></span
            >
          </div>
          <div v-if="g.lotes.length" class="det u-acd7eba8">
            Valor total: <b class="pos">{{ fmt(g.valorTotal) }}</b>
          </div>
          <!-- Precio editable en un campo (2026-12-22), sin abrir el
               formulario completo: guarda por la misma vía que Editar. -->
          <label class="fld-label" :for="'precio-' + g.id">Precio de venta</label>
          <input
            :id="'precio-' + g.id"
            v-model="precioEditado[g.id]"
            type="number"
            inputmode="decimal"
            step="0.01"
            :placeholder="String(g.precio)"
            autocomplete="off"
          />
          <button type="button" class="btn ok" @click="guardarPrecioFila(g)">Guardar precio</button>
          <!-- Historial del precio de venta (oleada calma): cada
               cambio con su fecha y su origen. Los productos de
               antes de esta función no tienen pasado inventado:
               el historial empieza en su próximo cambio. -->
          <div class="det u-acd7eba8">Historial de precio</div>
          <div v-if="historialPrecioDe(g).length === 0" class="det">
            Sin cambios registrados todavía. El historial empieza en el próximo cambio de precio.
          </div>
          <div v-for="c in historialPrecioDe(g).slice(0, 10)" :key="c.id" class="inv-lote">
            <span>{{ fmtFH(c.fecha) }} · {{ etiquetaOrigenPrecio(c.origen) }}</span>
            <span
              >{{ c.antes === null ? '—' : fmt(c.antes) }} → <b>{{ fmt(c.despues) }}</b></span
            >
          </div>
          <div v-if="historialPrecioDe(g).length > 10" class="det">
            Se muestran los 10 cambios más recientes de {{ historialPrecioDe(g).length }}.
          </div>
          <HistorialCambiosRegistro tabla="productos" :registro-id="g.id" />
        </div>
      </div>
    </div>
    <div v-if="invHayMas" class="hist-mas">
      <button class="link-btn" @click="pagInv.mostrarMas()">
        {{ pagInv.etiquetaMostrarMas(invRestantes) }}
      </button>
    </div>

    <!-- SHEET DE PULSACIÓN LARGA: Editar / Archivar.
         R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
         foco): antes eran dos divs caseros sin role ni teclado. -->
    <DialogRoot :open="!!lpProducto" @update:open="onOpenChangeSheet">
      <DialogPortal>
        <DialogOverlay class="overlay no-print" />
        <DialogContent class="sheet no-print">
          <div class="handle"></div>
          <DialogTitle as="div" class="sheet-group">{{ lpProducto?.nombre }}</DialogTitle>
          <DialogDescription class="sr-only">
            Acciones del producto: editar, marcar favorito, ajustar stock, archivar o restaurar.
          </DialogDescription>
          <div class="sheet-grid u-d43ad9f2">
            <button
              class="sheet-btn"
              :aria-label="'Editar ' + (lpProducto?.nombre || 'producto')"
              @click="editarDesdeSheet()"
            >
              <icon name="edit" :size="22"></icon>Editar
            </button>
            <button
              class="sheet-btn"
              :aria-label="
                (lpProducto?.favorito ? 'Quitar favorito: ' : 'Marcar favorito: ') + (lpProducto?.nombre || 'producto')
              "
              @click="favoritoDesdeSheet()"
            >
              <icon name="star" :size="22" color="#f59e0b"></icon
              >{{ lpProducto?.favorito ? 'Quitar favorito' : 'Favorito' }}
            </button>
            <button
              class="sheet-btn"
              :aria-label="'Ajustar stock de ' + (lpProducto?.nombre || 'producto')"
              @click="ajustarDesdeSheet()"
            >
              <icon name="package" :size="22"></icon>Ajustar stock
            </button>
            <button
              v-if="lpProducto && !lpProducto.archivado"
              class="sheet-btn"
              :aria-label="'Archivar ' + (lpProducto?.nombre || 'producto')"
              @click="archivarDesdeSheet()"
            >
              <icon name="trash" :size="22" color="var(--bad-d)"></icon>Archivar
            </button>
            <button
              v-else
              class="sheet-btn"
              :aria-label="'Restaurar ' + (lpProducto?.nombre || 'producto')"
              @click="restaurarDesdeSheet()"
            >
              <icon name="refresh" :size="22" color="var(--ok-txt)"></icon>Restaurar
            </button>
          </div>
          <button class="btn ghost u-2b065528" @click="cerrarSheet()">Cerrar</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <!-- TRAS CREAR UN PRODUCTO (oleada 2): el producto nace SIN stock
         (orden de Alain, no se toca); se ofrece registrar su compra
         para darle stock y coste, y si se venía de Ventas (búsqueda
         sin resultados) volver a la venta con el carrito como estaba. -->
    <DialogRoot :open="!!productoCreado" @update:open="onOpenChangeProductoCreado">
      <DialogPortal>
        <DialogOverlay class="modal no-print" />
        <DialogContent class="modal-box">
          <DialogTitle as="div" class="modal-title">
            <icon name="check" :size="20"></icon> Producto guardado
          </DialogTitle>
          <DialogDescription as="p" class="texto-09 u-42a53c7d">
            «{{ productoCreado?.nombre }}» quedó creado sin stock. Registra una compra para darle stock y coste, o sigue
            en Inventario: ahí lo verás en la lista (filtro «Todos») aunque aún no tenga existencia.
          </DialogDescription>
          <button class="btn pri" @click="registrarCompraCreado()">Registrar compra de este producto</button>
          <button v-if="origenCreacion === 'ventas'" class="btn ok" @click="volverAVentas()">Volver a la venta</button>
          <button class="btn ghost u-50435ff2" @click="seguirEnInventario()">Seguir en Inventario</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <!-- Vista previa CSV: nada se crea hasta confirmar viendo qué
         entra, qué filas tienen error y que todo nace sin stock. -->
    <DialogRoot :open="!!vistaPreviaCsv" @update:open="onOpenChangeVistaPreviaCsv">
      <DialogPortal>
        <DialogOverlay class="modal no-print" />
        <DialogContent class="modal-box">
          <DialogTitle as="div" class="modal-title">Revisar importación CSV</DialogTitle>
          <DialogDescription as="p" class="texto-09">
            Se crearían {{ vistaPreviaCsv?.filas.length ?? 0 }}
            {{ plural(vistaPreviaCsv?.filas.length ?? 0, 'producto') }} sin stock y sin coste, como todo producto nuevo.
            La existencia y el coste entrarán después con una compra.
            <template v-if="(vistaPreviaCsv?.conCostoOStockIgnorado ?? 0) > 0">
              En {{ vistaPreviaCsv?.conCostoOStockIgnorado }}
              {{ plural(vistaPreviaCsv?.conCostoOStockIgnorado ?? 0, 'fila') }} el archivo trae costo o stock: se
              ignoran a propósito, no se crea existencia desde el CSV.
            </template>
          </DialogDescription>
          <div v-for="f in vistaPreviaCsv?.filas.slice(0, 20)" :key="f.linea" class="row">
            <span
              >Línea {{ f.linea }} · {{ f.nombre }}<span v-if="f.nota" class="det"> · Nota: {{ f.nota }}</span></span
            >
            <b>{{ fmt(f.precio) }}</b>
          </div>
          <p v-if="(vistaPreviaCsv?.filas.length ?? 0) > 20" class="det">
            …y {{ (vistaPreviaCsv?.filas.length ?? 0) - 20 }} productos más.
          </p>
          <template v-if="vistaPreviaCsv?.errores.length">
            <h3 class="card-title">Filas que no se importarán ({{ vistaPreviaCsv.errores.length }})</h3>
            <div v-for="e in vistaPreviaCsv.errores.slice(0, 20)" :key="e.linea" class="row">
              <span>Línea {{ e.linea }}</span
              ><span class="det">{{ e.mensaje }}</span>
            </div>
            <p v-if="vistaPreviaCsv.errores.length > 20" class="det">
              …y {{ vistaPreviaCsv.errores.length - 20 }} errores más. Corrige el archivo y vuelve a importarlo si
              quieres esas filas.
            </p>
          </template>
          <button
            type="button"
            class="btn pri"
            :disabled="!vistaPreviaCsv?.filas.length || importandoCsv"
            @click="confirmarImportarCSV"
          >
            {{
              importandoCsv ? 'Importando…' : 'Crear ' + (vistaPreviaCsv?.filas.length ?? 0) + ' productos sin stock'
            }}
          </button>
          <button type="button" class="btn ghost" :disabled="importandoCsv" @click="vistaPreviaCsv = null">
            Cancelar, no importar nada
          </button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <!-- SHARE SHEET -->
    <!-- R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
         foco): antes eran dos divs caseros sin role ni teclado. -->
    <DialogRoot :open="ui.shareSheetAbierto" @update:open="onOpenChangeShareSheet">
      <DialogPortal>
        <DialogOverlay class="overlay no-print" />
        <DialogContent class="sheet no-print">
          <div class="handle"></div>
          <DialogTitle as="div" class="sheet-group u-ec0f7ffa">Compartir precios</DialogTitle>
          <DialogDescription class="sr-only">
            Comparte la lista de precios, cópiala al portapapeles o comparte solo la existencia.
          </DialogDescription>
          <div class="sheet-grid u-d5ec177e">
            <button
              class="sheet-btn u-0a4f20d0"
              @click="
                ui.shareSheetAbierto = false;
                compartirPrecios();
              "
            >
              <icon name="tag" :size="22"></icon>
              <span class="u-de0c8012">Compartir lista de precios</span>
            </button>
            <button
              class="sheet-btn u-0a4f20d0"
              @click="
                ui.shareSheetAbierto = false;
                copiarPrecios();
              "
            >
              <icon name="file" :size="22"></icon>
              <span class="u-de0c8012">Copiar lista de precios</span>
            </button>
            <button
              class="sheet-btn u-0a4f20d0"
              @click="
                ui.shareSheetAbierto = false;
                compartirExistencia();
              "
            >
              <icon name="package" :size="22"></icon>
              <span class="u-de0c8012">Compartir existencia</span>
            </button>
          </div>
          <div class="u-a84fcda2">
            <b>Compartir lista de precios:</b> nombres, precio por unidad y agotados, con tu contacto si lo
            configuraste. Se abre el selector del teléfono (WhatsApp u otra app); si no puede compartir, se copia el
            texto.<br />
            <b>Copiar lista de precios:</b> lo mismo al portapapeles sin salir de la app<br />
            <b>Compartir existencia:</b> solo nombres y stock actual
          </div>
          <button class="btn ghost u-2b065528" @click="ui.shareSheetAbierto = false">Cerrar</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, defineAsyncComponent, onMounted, watch } from 'vue';
import { mostrarError } from '../utils/errorClaro';
import { useDialogoLocal } from '../composables/useDialogoLocal';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import {
  vistaPreviaAjustePrecios,
  historialPrecioDe,
  etiquetaOrigenPrecio,
  ultimoAjusteEnBloque,
  textoAjusteEnBloque,
  type ModoAjustePrecio,
} from '../services/precios';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore, loteConStock } from '../stores/useLotesStore';
import { usePaginacion } from '../composables/usePaginacion';
import { useUIStore } from '../stores/useUIStore';
import { useCompartir } from '../composables/useCompartir';
import { entregarArchivoTexto } from '../stores/backup/entregarArchivo';
import { recargarStores } from '../stores/recarga';
import { sugerirNombres } from '../utils/nombre';
import { plural } from '../utils/texto';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { teclaActiva } from '../utils/teclado';
import { useFormularioProducto } from './inventario/useFormularioProducto';
import MermaAjuste from '../components/MermaAjuste.vue';
import HistorialCambiosRegistro from '../components/HistorialCambiosRegistro.vue';
import { useConfigStore } from '../stores/useConfigStore';
import { informeDineroDormido, type InformeDineroDormido } from '../services/dineroDormido';
type VistaPreviaCSV = import('../services/csv').VistaPreviaCSV;
import { descartarBorradorConteo, leerBorradorConteo, progresoConteo } from '../services/conteo';

// Sesión de conteo en chunk perezoso: solo se descarga al abrirla.
const ConteoSesion = defineAsyncComponent(() => import('../components/ConteoSesion.vue'));

// Router capturado en setup: useRouter() dentro de un handler de
// click pierde el contexto de inyección y no navega (oleada 2).
let router: ReturnType<typeof useRouter> | null = null;
try {
  router = useRouter();
} catch {
  router = null;
}
const ui = useUIStore();
const productosStore = useProductosStore();
const lotesStore = useLotesStore();
const configStore = useConfigStore();

const { busqProd, mostrarArchivados, filtroStock } = storeToRefs(ui);
const { formatStock, badgeStock, txtBadge } = productosStore;
const { setFiltroStock } = ui;

const sec = 'inventario';
// Carga perezosa (4.8): estas tablas ya vienen del arranque, así que esto
// es un no-op; existe para que la vista no dependa del orden de carga.
onMounted(() => {
  // Al entrar, «Con existencia» por defecto (Alain 2026-12-23), salvo
  // que la alerta de Inicio haya puesto agotados/bajos para esta vez.
  if (ui.filtroStockDesdeFuera) ui.filtroStockDesdeFuera = false;
  else ui.setFiltroStock('con-existencia');
  void Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes()]);
  void cargarConteoAMedias();
});

// ===== CONTEO FÍSICO GUIADO (frente 44) =====
const conteoAbierto = ref(false);
const conteoAbrirContando = ref(false);
const conteoAMedias = ref<{ contados: number; total: number } | null>(null);

async function cargarConteoAMedias() {
  try {
    const borrador = await leerBorradorConteo();
    conteoAMedias.value = borrador ? progresoConteo(borrador) : null;
  } catch {
    conteoAMedias.value = null;
  }
}

function abrirConteo(contando: boolean) {
  conteoAbrirContando.value = contando;
  conteoAbierto.value = true;
}

function cerrarConteo() {
  conteoAbierto.value = false;
  void cargarConteoAMedias();
}

function pedirDescartarConteo() {
  ui.confirmar({
    titulo: 'Descartar el conteo',
    tono: 'bad',
    msg: 'Se borra lo contado en esta sesión. Lo ya aplicado no se toca. ¿Descartar el conteo?',
    textoOk: 'Descartar',
    onOk: async () => {
      await descartarBorradorConteo();
      conteoAMedias.value = null;
      toastMsg('Conteo descartado');
    },
  });
}

// ===== RESUMEN =====
const valorInventario = computed(() => lotesStore.valorInventario);
const lotesSinCosto = computed(() => lotesStore.lotesSinCosto);
const lotesActivos = computed(() => lotesStore.lotesActivos);
const unidadesTotal = computed(() => {
  let u = 0;
  for (const l of lotesStore.lotes) u += n(l.cantidadInicial) - n(l.cantidadVendida);
  return m(u);
});

// ===== COMPARTIR =====
const { compartirExistencia, compartirPrecios, copiarPrecios } = useCompartir();

const {
  formVisible,
  origenCreacion,
  prodForm,
  formInicial,
  resetProd,
  marcarFormInicial,
  abrirCrearProducto,
  crearDesdeBusqueda,
} = useFormularioProducto();
// «Más datos» con estado propio: un :open ligado a editId se cerraba
// solo al re-renderizar tras abrirlo a mano (fallo visto en CI).
const masDatosAbierto = ref(false);
watch(formVisible, (visible) => {
  if (visible) masDatosAbierto.value = !!prodForm.value.editId;
});
// ===== CSV (#7): EXPORTAR / IMPORTAR PRODUCTOS =====
// SIMPLIFICAR 16 (2026-12-22): `services/csv` (PapaParse) se importa
// dinámico al usarlo, no al abrir Inventario: es ocasional y su chunk
// va fuera del precache web (vite.config.ts). Primera vez con
// internet; después queda en la caché runtime y funciona offline.
// Mismo patrón y aviso que el PDF de Resúmenes.
const csvInputRef = ref<HTMLInputElement | null>(null);

const MSG_CSV_SIN_CARGAR =
  'No se pudo cargar el CSV: revisa la conexión y reintenta (la primera vez necesita internet)';

function esFalloCargaCsv(err: unknown): boolean {
  // Detección interna sobre el mensaje crudo (no es superficie): con el
  // texto ya traducido el patrón en inglés nunca casaría.
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|dynamically imported|loading chunk|networkerror|failed to load/i.test(msg);
}

async function exportarCSV() {
  try {
    const { generarCSVProductos } = await import('../services/csv');
    const csv = generarCSVProductos(productosStore.productos, lotesStore.lotes);
    const ruta = await entregarArchivoTexto(csv, 'productos-tienda-pro.csv', 'text/csv');
    toastMsg(ruta ? 'CSV guardado en ' + ruta : 'CSV descargado');
  } catch (err) {
    if (esFalloCargaCsv(err)) toastMsg(MSG_CSV_SIN_CARGAR, TOAST.BAD);
    else mostrarError(err);
  }
}

const informeDormido = ref<InformeDineroDormido | null>(null);
const cargandoDormido = ref(false);
const vistaPreviaCsv = ref<VistaPreviaCSV | null>(null);
const textoCsvPendiente = ref('');
const importandoCsv = ref(false);

async function importarCSV(e: Event) {
  const input = e.target as HTMLInputElement;
  const archivo = input.files && input.files[0];
  input.value = '';
  if (!archivo) return;
  try {
    const texto = await archivo.text();
    const { vistaPreviaImportacionCSV } = await import('../services/csv');
    vistaPreviaCsv.value = await vistaPreviaImportacionCSV(texto);
    textoCsvPendiente.value = texto;
  } catch (err) {
    if (esFalloCargaCsv(err)) toastMsg(MSG_CSV_SIN_CARGAR, TOAST.BAD);
    else mostrarError(err);
  }
}

function onOpenChangeVistaPreviaCsv(open: boolean) {
  if (!open && !importandoCsv.value) vistaPreviaCsv.value = null;
}

async function confirmarImportarCSV() {
  if (!vistaPreviaCsv.value?.filas.length || importandoCsv.value) return;
  importandoCsv.value = true;
  try {
    const { importarProductosCSV } = await import('../services/csv');
    const resultado = await importarProductosCSV(textoCsvPendiente.value);
    await recargarStores('productos', 'lotes');
    vistaPreviaCsv.value = null;
    textoCsvPendiente.value = '';
    informeDormido.value = null;
    toastMsg(
      'Creados ' +
        resultado.creados +
        ' ' +
        plural(resultado.creados, 'producto') +
        ' sin stock. Registra una compra para darles existencia y coste.',
      TOAST.OK
    );
  } catch (err) {
    if (esFalloCargaCsv(err)) toastMsg(MSG_CSV_SIN_CARGAR, TOAST.BAD);
    else mostrarError(err);
  } finally {
    importandoCsv.value = false;
  }
}

// ===== DINERO DORMIDO =====
const umbralDormido = computed(() => Math.max(1, Math.floor(Number(configStore.cfg.umbralSinMovimientoDias) || 60)));

async function verDineroDormido() {
  if (cargandoDormido.value) return;
  cargandoDormido.value = true;
  try {
    await Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes()]);
    const ventas = await db.ventas.toArray();
    informeDormido.value = informeDineroDormido(productosStore.productos, lotesStore.lotes, ventas, {
      umbralDias: umbralDormido.value,
    });
  } catch (err) {
    mostrarError(err, { contexto: 'No se pudo revisar qué productos no rotan' });
  } finally {
    cargandoDormido.value = false;
  }
}

function cerrarFormProducto() {
  formVisible.value = false;
  resetProd();
  marcarFormInicial();
}

/**
 * Cerrar el formulario sin guardar (atrás de Android, Cancelar o
 * Escape): si hay algo tecleado distinto de como se abrió, pide
 * confirmación antes de descartarlo (oleada 2, punto 9; mismo
 * criterio que el cobro). Sin cambios cierra directo.
 */
function pedirCerrarFormProducto() {
  if (JSON.stringify(prodForm.value) !== formInicial.value) {
    ui.confirmar({
      titulo: 'Descartar producto',
      tono: 'bad',
      msg: 'Ya escribiste datos del producto. Si sales ahora, se pierde lo tecleado. ¿Descartar el formulario?',
      onOk: cerrarFormProducto,
    });
    return;
  }
  cerrarFormProducto();
}

/** R3 P1: reka-ui cierra con Escape/click fuera -> mismo camino que Cancelar. */
function onOpenChangeFormProducto(open: boolean) {
  if (!open) pedirCerrarFormProducto();
}

// Botón atrás de Android (oleada 2, punto 9): el formulario y la hoja
// Editar/Archivar se registran en el UI store mientras están abiertos.
useDialogoLocal('formulario-producto', formVisible, pedirCerrarFormProducto);

// ===== TRAS CREAR UN PRODUCTO (oleada 2) =====
const productoCreado = ref<{ id: string; nombre: string } | null>(null);
const ofertaProductoAbierta = computed(() => !!productoCreado.value);
useDialogoLocal('producto-creado', ofertaProductoAbierta, () => {
  seguirEnInventario();
});

function onOpenChangeProductoCreado(open: boolean) {
  if (!open) seguirEnInventario();
}

/**
 * Seguir en Inventario tras crear (ronda 2): el producto nace sin
 * stock y con «Con existencia» puesto quedaba invisible, como si no
 * se hubiera creado. Al seguir, el filtro pasa a «Todos» y el recién
 * creado se ve en la lista.
 */
function seguirEnInventario() {
  productoCreado.value = null;
  ui.setFiltroStock('todos');
}

/** Ir a Compras con el producto recién creado ya seleccionado. */
function irACompraDeCreado(id: string) {
  try {
    void router?.push({
      name: 'compras',
      query: { producto: id, ...(origenCreacion.value === 'ventas' ? { volver: 'ventas' } : {}) },
    });
  } catch {
    // Sin router (tests): no se navega.
  }
}

function registrarCompraCreado() {
  const creado = productoCreado.value;
  productoCreado.value = null;
  if (!creado) return;
  irACompraDeCreado(creado.id);
}

/** Volver a Ventas: el carrito sigue como estaba (vive en su store). */
function volverAVentas() {
  productoCreado.value = null;
  try {
    void router?.push({ name: 'ventas' });
  } catch {
    // Sin router (tests): no se navega.
  }
}

/** R3 P1: reka-ui cierra el sheet de pulsación larga con Escape/click fuera. */
function onOpenChangeSheet(open: boolean) {
  if (!open) cerrarSheet();
}

/** R3 P1: reka-ui cierra el sheet de compartir con Escape/click fuera. */
function onOpenChangeShareSheet(open: boolean) {
  if (!open) ui.shareSheetAbierto = false;
}

// Sugerencias en vivo de productos existentes mientras se escribe el
// nombre: no bloqueante, estilo «¿quisiste decir…?»; el rechazo de
// duplicado exacto sigue en guardarProducto.
const sugerencias = computed(() =>
  sugerirNombres(
    prodForm.value.nombre,
    productosStore.prodsActivos.map((p) => p.nombre)
  )
);

const guardandoProducto = ref(false);

async function guardarProducto() {
  if (guardandoProducto.value) return;
  guardandoProducto.value = true;
  try {
    const esAlta = !prodForm.value.editId;
    const nombreGuardado = prodForm.value.nombre;
    const idGuardado = await productosStore.guardarProducto(prodForm.value);
    toastMsg(esAlta ? 'Producto guardado' : 'Producto actualizado');
    cerrarFormProducto();
    // 2026-12-22: si se venía de Compras o de Ventas (búsqueda sin
    // resultados), el flujo continúa solo a la compra del producto
    // recién creado, sin diálogo intermedio (desde Ventas, al guardar
    // la compra se vuelve a la venta con el producto en el carrito).
    // Sin router se cae a la oferta de abajo.
    if (esAlta && idGuardado && (origenCreacion.value === 'compras' || origenCreacion.value === 'ventas') && router) {
      irACompraDeCreado(idGuardado);
      origenCreacion.value = '';
      return;
    }
    // Oleada 2: tras crear (no al editar) se ofrece registrar la
    // compra del producto nuevo; nace sin stock y así se queda.
    if (esAlta && idGuardado) {
      const creado = productosStore.productos.find((x) => x.id === idGuardado);
      productoCreado.value = { id: idGuardado, nombre: creado?.nombre || nombreGuardado };
    }
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo guardar el producto' });
  } finally {
    guardandoProducto.value = false;
  }
}

function editarProducto(id: string) {
  const p = productosStore.productos.find((x) => x.id === id);
  if (!p) return;
  prodForm.value = {
    editId: id,
    nombre: p.nombre,
    precio: String(p.precio),
    stockMin: String(p.stockMinimo ?? 5),
    unidad: p.unidad || '',
    nota: p.nota || '',
    codigo: p.codigo || '',
    porPeso: p.porPeso === true,
    favorito: p.favorito === true,
  };
  marcarFormInicial();
  formVisible.value = true;
}

function archivarProducto(id: string) {
  const p = productosStore.productos.find((x) => x.id === id);
  if (!p) return;
  if (productosStore.stock(id) > 0) return toastMsg('No archivar con stock > 0', TOAST.BAD);
  ui.confirmar({
    titulo: 'Archivar producto',
    tono: 'warn',
    msg: '¿Archivar "' + p.nombre + '"?',
    onOk: async () => {
      await P(db.productos, { ...p, archivado: true });
      await recargarStores('productos');
      toastMsg('Archivado');
    },
  });
}

async function restaurarProducto(id: string) {
  const p = productosStore.productos.find((x) => x.id === id);
  if (!p) return;
  await P(db.productos, { ...p, archivado: false });
  await recargarStores('productos');
  toastMsg('Restaurado');
}

// ===== INVENTARIO AGRUPADO =====
// La lista es el catálogo filtrado (búsqueda + filtro de stock): los
// productos con stock 0 NO se ocultan por defecto (filtro 'todos'), así
// un recién creado no parece una creación fallida.
const invExpandido = ref<Record<string, boolean>>({});
const filtroEfectivo = computed(() => filtroStock.value ?? 'con-existencia');
const productosAgotados = computed(() => productosStore.productosAgotados);
const invAgrupado = computed(() => {
  // REN-P3: N+1 eliminado. Antes, por producto, 3 escaneos completos de
  // todos los lotes (`lotesDeProducto` + `stock` + `valorLotesProducto`,
  // cada uno con su propio filter/sort): O(P·L) por evaluación. Ahora
  // los mapas ya indexados (`lotesPorProducto`, `stockMap`, `valorMap`,
  // una pasada cada uno en el store) se leen en O(1) por producto y los
  // lotes del producto solo se filtran por stock sobre SU propio array
  // (ya ordenado FIFO por `lotesPorProducto`), no sobre todos los lotes.
  // `loteConStock` mantiene el contrato viejo de `lotesDeProducto` (solo
  // lotes con stock aprovechable; el «Sin lotes activos» del template
  // depende de ello). `m(stockMap)` iguala el redondeo de `stock()`.
  const porProducto = lotesStore.lotesPorProducto;
  const stocks = lotesStore.stockMap;
  const valores = lotesStore.valorMap;
  // Sin sort propio (frente 14): `productosFiltrados` ya viene en
  // orden de la regla única — alfabético sin texto, por exactitud
  // con texto. Reordenar aquí alfabéticamente enterraría el exacto.
  return productosStore.productosFiltrados.map((p) => {
    const lts = (porProducto[p.id] ?? []).filter(loteConStock);
    return {
      id: p.id,
      nombre: p.nombre,
      unidad: p.unidad,
      precio: p.precio,
      nota: p.nota,
      codigo: p.codigo,
      archivado: p.archivado,
      porPeso: p.porPeso === true,
      favorito: p.favorito === true,
      stockMinimo: p.stockMinimo,
      historialPrecios: p.historialPrecios,
      stockTotal: m(stocks[p.id] ?? 0),
      valorTotal: valores[p.id] ?? 0,
      lotes: lts,
    };
  });
});

// REN-P6: paginación 20/pág + "Mostrar más", mismo patrón que los
// historiales (`useHistorial`). Sin ella, cientos de productos
// renderizaban todos sus nodos a la vez.
const pagInv = usePaginacion();
// Frente 14: al cambiar el texto buscado la paginación vuelve a la
// primera página (si no, el exacto podía quedar en una página ya
// pasada y parecer que no existe).
watch(busqProd, () => pagInv.reset());
const invMostrado = computed(() => pagInv.itemsMostrados(invAgrupado.value));
const invHayMas = computed(() => pagInv.hayMas(invAgrupado.value));
const invRestantes = computed(() => pagInv.restantes(invAgrupado.value));

// ===== AJUSTE DE PRECIOS EN BLOQUE (oleada calma) =====
// Vista previa en vivo sobre el alcance elegido; aplicar pide
// confirmación con el resumen y escribe solo precios (store). El
// deshacer se deduce del historial guardado, así sigue disponible
// aunque la aplicación se cierre después de aplicar.
const ajustePreciosAbierto = ref(false);
const ajustePreciosAlcance = ref<'todos' | 'lista'>('todos');
const ajustePreciosModo = ref<ModoAjustePrecio>('porcentaje');
const ajustePreciosValor = ref('');
const ajustePreciosExcluidos = ref<Record<string, boolean>>({});
const aplicandoAjustePrecios = ref(false);
const deshaciendoAjustePrecios = ref(false);

const ajustePreciosValorNumero = computed(() => {
  const v = n(ajustePreciosValor.value);
  return Number.isFinite(v) ? v : 0;
});
const productosAlcanceAjuste = computed(() =>
  ajustePreciosAlcance.value === 'lista'
    ? productosStore.productosFiltrados.filter((p) => !p.archivado)
    : productosStore.prodsActivos
);
const vistaPreviaAjuste = computed(() =>
  ajustePreciosValorNumero.value === 0
    ? []
    : vistaPreviaAjustePrecios(productosAlcanceAjuste.value, ajustePreciosModo.value, ajustePreciosValorNumero.value)
);
const vistaPreviaAjusteMostrada = computed(() => vistaPreviaAjuste.value.slice(0, 50));
const filasAjusteSeleccionadas = computed(() =>
  vistaPreviaAjuste.value.filter((f) => f.aplicable && !ajustePreciosExcluidos.value[f.id])
);
const filasAjusteOmitidas = computed(() => vistaPreviaAjuste.value.filter((f) => !f.aplicable));
const ultimoLotePrecios = computed(() => ultimoAjusteEnBloque(productosStore.productos));

function alternarExcluidoAjuste(id: string, ev: Event) {
  const incluido = (ev.target as HTMLInputElement).checked;
  ajustePreciosExcluidos.value = { ...ajustePreciosExcluidos.value, [id]: !incluido };
}

function pedirAplicarAjustePrecios() {
  const filas = filasAjusteSeleccionadas.value;
  if (!filas.length || aplicandoAjustePrecios.value) return;
  const modo = ajustePreciosModo.value;
  const valor = ajustePreciosValorNumero.value;
  ui.confirmar({
    titulo: 'Aplicar ajuste de precios',
    tono: 'warn',
    msg:
      'Se aplica una ' +
      textoAjusteEnBloque(modo, valor) +
      ' a ' +
      filas.length +
      (filas.length === 1 ? ' producto' : ' productos') +
      ', como se ve en la vista previa. Solo cambian los precios de venta futuros: no se mueve dinero de caja ni ' +
      'se cambian las ventas ya registradas. Después puedes deshacer el ajuste entero desde este mismo panel.',
    textoOk: 'Aplicar ajuste',
    onOk: async () => {
      aplicandoAjustePrecios.value = true;
      try {
        const r = await productosStore.ajustarPreciosEnBloque(
          filas.map((f) => f.id),
          modo,
          valor
        );
        ajustePreciosExcluidos.value = {};
        toastMsg(
          'Precios ajustados en ' +
            r.aplicados.length +
            (r.aplicados.length === 1 ? ' producto' : ' productos') +
            (r.omitidos.length ? ' · ' + r.omitidos.length + ' omitidos' : '') +
            '. No se movió dinero de caja.'
        );
      } catch (e) {
        mostrarError(e, { contexto: 'No se pudo aplicar el ajuste de precios' });
      } finally {
        aplicandoAjustePrecios.value = false;
      }
    },
  });
}

function pedirDeshacerAjustePrecios() {
  const lote = ultimoLotePrecios.value;
  if (!lote || deshaciendoAjustePrecios.value) return;
  ui.confirmar({
    titulo: 'Deshacer ajuste de precios',
    tono: 'warn',
    msg:
      'Cada producto vuelve al precio que tenía antes de la ' +
      textoAjusteEnBloque(lote.modo, lote.valor) +
      ' del ' +
      fmtFH(lote.fecha) +
      '. Si un precio cambió después del ajuste, ese producto no se toca. No se mueve dinero de caja.',
    textoOk: 'Deshacer ajuste',
    onOk: async () => {
      deshaciendoAjustePrecios.value = true;
      try {
        const r = await productosStore.deshacerAjustePrecios(lote.loteId);
        toastMsg(
          'Ajuste deshecho en ' +
            r.revertidos.length +
            (r.revertidos.length === 1 ? ' producto' : ' productos') +
            (r.omitidos.length ? ' · ' + r.omitidos.length + ' sin tocar' : '') +
            '.'
        );
      } catch (e) {
        mostrarError(e, { contexto: 'No se pudo deshacer el ajuste de precios' });
      } finally {
        deshaciendoAjustePrecios.value = false;
      }
    },
  });
}

// ===== PULSACIÓN LARGA (long-press) =====
// Sin patrón previo en la app: pointerdown con temporizador (~500 ms),
// se cancela al mover el dedo (>10 px) o al soltar. El click que sigue
// a la pulsación larga NO expande el grupo (lpDisparado lo suprime).
const LONG_PRESS_MS = 500;
let lpTimer: ReturnType<typeof setTimeout> | null = null;
let lpX = 0;
let lpY = 0;
let lpDisparado = false;
const lpProducto = ref<(typeof invAgrupado.value)[number] | null>(null);

function lpInicio(e: PointerEvent, g: (typeof invAgrupado.value)[number]) {
  lpDisparado = false;
  lpX = e.clientX;
  lpY = e.clientY;
  lpCancelar();
  lpTimer = setTimeout(() => {
    lpDisparado = true;
    lpProducto.value = g;
  }, LONG_PRESS_MS);
}

function lpMover(e: PointerEvent) {
  if (lpTimer && (Math.abs(e.clientX - lpX) > 10 || Math.abs(e.clientY - lpY) > 10)) lpCancelar();
}

function lpCancelar() {
  if (lpTimer) {
    clearTimeout(lpTimer);
    lpTimer = null;
  }
}

function clickGrupo(g: (typeof invAgrupado.value)[number]) {
  // La pulsación larga ya abrió el sheet: que el click no expanda.
  if (lpDisparado) {
    lpDisparado = false;
    return;
  }
  invExpandido.value[g.id] = !invExpandido.value[g.id];
}

// Al cerrar el sheet se resetea lpDisparado: si no, el siguiente toque
// en la fila (después de cerrar por el overlay) se tragaría como si
// fuera el click que sigue a la pulsación larga.
function cerrarSheet() {
  lpProducto.value = null;
  lpDisparado = false;
}

const ajusteProductoId = ref('');
const precioEditado = ref<Record<string, string>>({});

function ajustarDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (p) ajusteProductoId.value = p.id;
}

/** Guarda el precio tecleado en la fila por la misma vía que el
 *  formulario completo (validación precio > 0 y sync). */
async function guardarPrecioFila(g: (typeof invAgrupado.value)[number]) {
  const nuevo = precioEditado.value[g.id];
  if (nuevo === undefined || nuevo === '') return toastMsg('Escribe el precio nuevo', TOAST.BAD);
  const p = productosStore.productos.find((x) => x.id === g.id);
  if (!p) return;
  try {
    await productosStore.guardarProducto({
      editId: p.id,
      nombre: p.nombre,
      precio: nuevo,
      stockMin: p.stockMinimo ?? 5,
      unidad: p.unidad || '',
      nota: p.nota || '',
      codigo: p.codigo || '',
      porPeso: p.porPeso === true,
      favorito: p.favorito === true,
    });
    delete precioEditado.value[g.id];
    toastMsg('Precio de venta actualizado');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo actualizar el precio de venta' });
  }
}

function editarDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (p) editarProducto(p.id);
}

/** Favorito desde la pulsación larga (#7, lote N1). */
async function favoritoDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (!p) return;
  try {
    await productosStore.toggleFavorito(p.id);
    toastMsg(p.favorito ? 'Quitado de favoritos' : 'Marcado como favorito');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo cambiar el favorito' });
  }
}

function archivarDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (p) archivarProducto(p.id);
}

function restaurarDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (p) void restaurarProducto(p.id);
}

// Botón atrás de Android (oleada 2, punto 9): la hoja Editar/Archivar
// también se registra (aquí, tras declarar lpProducto/cerrarSheet).
const hojaProductoAbierta = computed(() => !!lpProducto.value);
useDialogoLocal('hoja-producto', hojaProductoAbierta, cerrarSheet);
</script>
