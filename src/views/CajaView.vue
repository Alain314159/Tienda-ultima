<template>
  <section v-if="sec === 'caja'" class="fade-up">
    <h1 class="view-title">Caja</h1>
    <SkeletonLoader v-if="cargandoCaja" :rows="3" />
    <!-- ADR-0016 (sin socios): la cabecera es el dinero de la tienda y
         la inversión y la ganancia disponible, sin bloque de socios. -->
    <div class="balance morado">
      <div class="lbl"><icon name="wallet" :size="14" color="#fff"></icon> Efectivo en caja</div>
      <div class="val">{{ fmt(cajaStore.saldoCaja) }}</div>
      <div class="sub">
        Inversión: {{ fmt(capitalStore.inversionDisponible) }} · Ganancia disponible:
        {{ fmt(capitalStore.gananciaSinRetirar) }}
      </div>
    </div>
    <!-- Oleada 2 (frente 06): cuánto vale la tienda, en lenguaje llano,
         junto a los movimientos del propietario. -->
    <TarjetaPatrimonio />
    <!-- MERMA, GASTOS Y ARQUEO (HITO 3): los tres formularios se abren
         con su botón; Gastos ya no tiene vista propia y la merma vive
         aquí con su historial "Últimos ajustes". -->
    <div class="card">
      <h2 class="card-title">
        <icon name="wallet" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Merma, gastos y
        arqueo
      </h2>
      <div class="grid2">
        <button class="btn warn u-2a0ca835" @click="mermaAbierta = !mermaAbierta">
          <icon name="package" :size="16" color="#fff"></icon> Registrar merma
        </button>
        <button class="btn warn u-2a0ca835" @click="gastoAbierto = !gastoAbierto">
          <icon name="dollar" :size="16" color="#fff"></icon> Registrar gasto
        </button>
      </div>
      <!-- R8: un solo botón que abre el formulario directo (antes el
           botón solo plegaba/desplegaba la sección y el formulario
           quedaba abajo, con otro botón «Registrar arqueo» dentro). -->
      <button class="btn pri u-fc215b96" @click="irAArqueo">
        <icon name="wallet" :size="16" color="#fff"></icon> Registrar arqueo
      </button>
    </div>

    <div v-show="mermaAbierta" id="ref-merma">
      <MermaAjuste />
    </div>

    <GastoForm v-show="gastoAbierto" ref="gastoFormRef" @meter-dinero="meterDineroParaGasto" />

    <!-- ARQUEO DE CAJA (movido de Reportes en el HITO 3: la notificación
         diaria existía pero la UI se perdió al eliminar la vista Caja) -->
    <div v-show="arqueoAbierto" class="card" id="ref-arqueo">
      <h2 class="card-title">
        <icon name="dollar" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Arqueo de caja
      </h2>
      <div class="row">
        <span>Caja según sistema</span>
        <b>{{ fmt(cajaStore.saldoCaja) }}</b>
      </div>
      <div class="grid2 u-3860e58b">
        <div>
          <label class="fld-label" for="arqueo-fisico">Contado físico en caja</label>
          <input
            id="arqueo-fisico"
            v-model="arqueoForm.fisico"
            type="text"
            inputmode="decimal"
            placeholder="Contado físico en caja"
            @input="alEscribirFisico"
            autocomplete="off"
          />
        </div>
        <div>
          <label class="fld-label" for="arqueo-nota">Nota (opcional)</label>
          <input
            id="arqueo-nota"
            v-model="arqueoForm.nota"
            type="text"
            placeholder="Nota (opcional)"
            maxlength="80"
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>
      </div>
      <!-- #9 (mercado 2): contar el efectivo por denominación con LA
           MISMA calculadora de billetes del cobro, en vez de escribir
           el total contado a mano. El total contado alimenta el campo
           de arriba; si se escribe el total a mano, el conteo se
           vacía (el desglose guardado tiene que sumar el total). -->
      <button class="btn ghost u-fdaa1e51" @click="conteoBilletesAbierto = !conteoBilletesAbierto">
        <icon name="dollar" :size="14" :color="'var(--mut)'"></icon>
        {{ conteoBilletesAbierto ? 'Ocultar' : 'Mostrar' }} conteo por billetes
      </button>
      <CalculadoraBilletes
        class="u-fc215b96"
        v-if="conteoBilletesAbierto"
        v-model="billetesArqueo"
        @cambio="alContarBilletes"
      />
      <div v-if="arqueoDiff !== null" class="row u-3860e58b">
        <span>Diferencia (físico − sistema)</span>
        <b :class="Math.abs(arqueoDiff) < 0.01 ? 'pos' : 'neg'">
          {{
            Math.abs(arqueoDiff) < 0.01
              ? 'Cuadra ✓'
              : (arqueoDiff > 0 ? 'Sobra ' : 'Falta ') + fmt(Math.abs(arqueoDiff))
          }}
        </b>
      </div>
      <button
        class="btn pri u-fc215b96"
        @click="hacerArqueoUI"
        :disabled="guardandoArqueo || errorCargaInicio.length > 0"
      >
        {{ guardandoArqueo ? 'Registrando…' : 'Registrar arqueo' }}
      </button>
      <!-- H-E2 (lote r3): con la carga de inicio fallida el saldo del
           sistema es 0 o parcial y el arqueo queda bloqueado (el store
           también lo rechaza). -->
      <div v-if="errorCargaInicio.length > 0" class="texto-08 u-e6ac76ee">
        La carga de datos falló: reintenta desde el aviso de arriba antes de arquear.
      </div>
      <div class="u-7f03210f" v-if="cajaStore.arqueosOrdenados.length">
        <h3 class="card-title u-ec0f7ffa"><icon name="list" :size="16"></icon> Últimos arqueos</h3>
        <!-- Salida a errores §3.3/§5.3: cada arqueo se puede corregir
             desde aquí y la lista ya no se corta en 5 sin salida:
             «Ver más» deja llegar a un arqueo viejo. -->
        <div v-for="a in cajaStore.arqueosOrdenados.slice(0, arqueosVisibles)" :key="a.id" class="item">
          <div class="u-bc650798">
            <div>
              <div class="det">
                {{ fmtFH(a.fecha) }} · sistema {{ fmt(a.cajaSistema) }}
                <span v-if="a.anulado" class="badge arch">Anulado</span>
              </div>
              <div class="det u-de0c8012">
                físico {{ fmt(fisicaArqueo(a)) }}<span v-if="a.nota"> · {{ a.nota }}</span>
                <span v-if="a.billetes"> · contado por billetes</span>
              </div>
              <div v-for="c in a.correcciones || []" :key="c.id" class="det u-de0c8012">
                {{ textoRastroArqueo(c) }}
              </div>
            </div>
            <div class="act-btns">
              <b :class="Math.abs(n(a.faltanteSobrante)) < 0.01 ? 'pos' : 'neg'">{{
                Math.abs(n(a.faltanteSobrante)) < 0.01 ? '✓' : fmt(a.faltanteSobrante)
              }}</b>
              <button
                class="link-btn"
                :aria-label="'Corregir arqueo del ' + fmtFH(a.fecha)"
                @click="abrirCorregirArqueo(a)"
              >
                Corregir
              </button>
            </div>
          </div>
        </div>
        <div v-if="cajaStore.arqueosOrdenados.length > arqueosVisibles" class="hist-mas">
          <button class="link-btn" @click="arqueosVisibles += 10">
            Ver más ({{ cajaStore.arqueosOrdenados.length - arqueosVisibles }} restantes)
          </button>
        </div>
      </div>
    </div>

    <!-- Corregir un arqueo (salida a errores §3.3): un solo diálogo
         compartido, contado precargado, «Error al teclear»
         preseleccionado, «Anular» secundario (vuelve a lo que el
         sistema esperaba) y PIN solo si está activo, al guardar. -->
    <CorregirRegistroModal
      v-if="arqueoCorrigiendo"
      v-model:abierto="corregirArqueoAbierto"
      :clave="arqueoCorrigiendo.id"
      titulo="Corregir arqueo"
      :contexto="contextoCorregirArqueo(arqueoCorrigiendo)"
      :aviso="avisoBilletesArqueo(arqueoCorrigiendo)"
      etiqueta-valor="Efectivo contado correcto"
      :valor-actual="fisicaArqueo(arqueoCorrigiendo)"
      :motivo-extra="motivosCorreccion('arqueo')[1]"
      texto-anular="Anular este arqueo"
      :valor-anulado="n(arqueoCorrigiendo.cajaSistema)"
      texto-valor-invalido="Escribe cuánto efectivo hay, 0 o más"
      :resumen="resumenArqueoEnDialogo"
      :guardar="guardarCorreccionArqueo"
    />

    <!-- ADR-0016 (sin socios): un solo concepto, «movimiento del
         dueño»: añadir inversión, retirar ganancias o inversión y
         capitalizar ganancias, sin reparto entre socios
         ni selectores. -->
    <div class="card">
      <h2 class="card-title">
        <icon name="dollar" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Movimiento del
        dueño
      </h2>
      <div class="row">
        <span>Inversión</span><b>{{ fmt(capitalStore.inversionDisponible) }}</b>
      </div>
      <div v-if="capitalStore.perdidaInversion > 0" class="texto-08 u-27d7299b">
        Pusiste {{ fmt(capitalStore.inversionPuesta) }} y hay {{ fmt(capitalStore.perdidaInversion) }} de pérdida: la
        inversión puesta de arriba ya es lo puesto menos esa pérdida.
      </div>
      <div class="row">
        <span>Ganancia disponible</span><b class="pos">{{ fmt(capitalStore.gananciaSinRetirar) }}</b>
      </div>
      <div class="texto-08 u-27d7299b">
        Efectivo en caja: {{ fmt(cajaStore.saldoCaja) }} · Por cobrar a clientes: {{ fmt(porCobrarDisponible) }}. Los
        retiros solo pueden realizarse con el efectivo disponible en caja; los importes en mercancía o cuentas por
        cobrar aún no son efectivo.
      </div>
      <!-- Medio par de ganancia dejada llegado por sync (frente 05):
           aviso llano + reparación de un toque, nunca en silencio. -->
      <div v-for="h in capitalStore.huerfanosTraspaso" :key="h.traspasoId" class="info-box u-f62c1740">
        Existe una capitalización de ganancias incompleta ({{ fmt(h.monto) }}). No realices retiros hasta resolverla.
        <div class="grid2">
          <button
            class="btn ok u-2a0ca835"
            :disabled="guardandoDueno"
            @click="repararHuerfano(h.traspasoId, 'completar')"
          >
            Completar registro
          </button>
          <button
            class="btn ghost u-2a0ca835"
            :disabled="guardandoDueno"
            @click="repararHuerfano(h.traspasoId, 'deshacer')"
          >
            Deshacer registro
          </button>
        </div>
      </div>
      <div class="grid2">
        <button class="btn bad u-2a0ca835" @click="abrirRetirar('ganancia')">
          <icon name="dollar" :size="16" color="#fff"></icon> Retirar ganancias
        </button>
        <button class="btn ghost u-2a0ca835" @click="abrirRetirar('inversion')">Retirar inversión</button>
      </div>
      <button class="btn ok u-fc215b96" @click="ui.aporteAbierto = true">
        <icon name="plus" :size="16" color="#fff"></icon> Añadir inversión
      </button>
      <button v-if="gananciaParaDejar > 0" class="btn pri u-fc215b96" @click="dejarAbierto = true">
        <icon name="wallet" :size="16" color="#fff"></icon> Capitalizar ganancias
      </button>
      <div v-else class="texto-08 u-27d7299b">No hay ganancia disponible para capitalizar.</div>
      <div class="info-box u-f62c1740">
        <b>Retirar ganancias:</b> retira efectivo con cargo a la ganancia disponible.<br />
        <b>Retirar inversión:</b> retira efectivo con cargo a la inversión registrada.<br />
        <b>Añadir inversión:</b> incorpora fondos personales a la tienda.<br />
        <b>Capitalizar ganancias:</b> transfiere ganancia disponible a inversión, sin mover efectivo.
      </div>
    </div>

    <!-- CERRAR EL DÍA (oleada 1, frentes 16/17): contar la caja, ver
         el resumen de hoy y el estado de la copia fuera. NO cierra el
         período ni congela la ganancia: eso es la tarjeta siguiente,
         con su propia guarda. Antes esta tarjeta decía «Cerrar el
         día» y cerraba el período. -->
    <div class="card" id="ref-cerrar-dia">
      <h2 class="card-title">
        <icon name="calendar" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Cerrar el día
      </h2>
      <p class="muted u-0fedcf94">
        Registra el conteo de efectivo y revisa el resumen del día. Esto <b>no cierra el período</b> ni modifica la
        ganancia acumulada.
      </p>
      <div v-if="arqueoHoy" class="info-box u-88ed4cc0">
        <b>Arqueo registrado ✓</b> — hoy a las {{ horaArqueoHoy }}: {{ fmt(fisicaArqueo(arqueoHoy)) }} ({{
          textoDiferenciaArqueoHoy
        }}). Si se realizan ventas después, repite el arqueo al finalizar el día.
      </div>
      <div v-else class="info-box u-88ed4cc0">
        Arqueo de hoy pendiente.<template v-if="ultimoArqueo">
          Último arqueo: {{ fmtFH(ultimoArqueo.fecha) }} ({{ textoDiferencia(ultimoArqueo) }}).</template
        >
      </div>
      <div class="row">
        <span>Ventas de hoy</span>
        <b>{{ fmt(resumenHoyCaja.ventasMonto) }} ({{ resumenHoyCaja.ventasNum }})</b>
      </div>
      <div class="row">
        <span>Gastos registrados hoy</span>
        <b class="neg">{{ fmt(resumenHoyCaja.gastosMonto) }}</b>
      </div>
      <div class="row">
        <span>Abonos cobrados hoy</span>
        <b class="pos">{{ fmt(resumenHoyCaja.abonosMonto) }}</b>
      </div>
      <div class="row">
        <span>Por cobrar a clientes (fiados)</span>
        <b>{{ fmt(porCobrarDisponible) }}</b>
      </div>
      <div class="row">
        <span>Por pagar a proveedores</span>
        <b class="neg">{{ fmt(pasivosStore.totalPorPagar) }}</b>
      </div>
      <div class="row">
        <span>Efectivo en caja</span>
        <b>{{ fmt(cajaStore.saldoCaja) }}</b>
      </div>
      <div class="row">
        <span>Copia fuera del teléfono</span>
        <b>{{ textoCopiaFuera }}</b>
      </div>
      <!-- Frente 45: al cerrar el día se ofrece una vez quitar las
           esperas de ayer o antes. Nunca se borran solas. -->
      <div v-if="ofrecerQuitarEsperasViejas" class="espera-aviso-precio" role="status">
        <span>
          Quedan {{ esperasViejasCount }} {{ plural(esperasViejasCount, 'venta') }} en espera de ayer o antes. ¿Las
          quitas?
        </span>
        <span class="espera-fila-acciones">
          <button type="button" class="btn ghost btn-inline" @click="quitarEsperasViejasCierre">Quitarlas</button>
          <button type="button" class="btn ghost btn-inline" @click="dejarEsperasViejasCierre">Dejarlas</button>
        </span>
      </div>
      <div class="grid2 u-fc215b96">
        <button class="btn pri u-2a0ca835" @click="irAArqueo">
          <icon name="wallet" :size="16" color="#fff"></icon> Registrar arqueo
        </button>
        <button v-if="arqueoHoy" class="btn ghost u-2a0ca835" @click="irAArqueo">Corregir arqueo</button>
      </div>
      <!-- Cierre del día compartible: el mismo resumen de esta tarjeta
           como texto, por el selector del teléfono o copiado. Solo lee:
           compartir no cierra el período ni toca el dinero. -->
      <div class="grid2 u-fc215b96">
        <button class="btn ghost u-2a0ca835" @click="compartirCierreDia">
          <icon name="share" :size="16"></icon> Compartir cierre del día
        </button>
        <button class="btn ghost u-2a0ca835" @click="copiarCierreDia">Copiar cierre del día</button>
      </div>
      <p class="muted u-0fedcf94">
        El texto lleva ventas, gastos registrados, abonos, lo por cobrar, lo por pagar a proveedores, el efectivo en
        caja, el arqueo y la copia fuera. Tú eliges a quién se lo envías.
      </p>
    </div>

    <!-- CERRAR EL PERÍODO: acción distinta de cerrar el día, con su
         guarda (PIN si está activo + confirmación con las cifras que
         se congelan). Los pasos de pedir/revisar cambios de empleados
         (dormidos, ADR-0015) preparan ESTE cierre, no el del día. -->
    <div class="card">
      <h2 class="card-title">
        <icon name="calendar" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Cerrar el
        período
      </h2>
      <p class="muted u-0fedcf94">
        Pone los contadores en cero y guarda la ganancia del período. El día se cierra arriba, sin tocar esto.
      </p>

      <template v-if="!sinEmpleadosActivos">
        <h3 class="card-title u-975b4a11">Pedir cambios pendientes</h3>
        <button class="btn pri" @click="pedirPendientesCierre()" :disabled="pidiendoPendientes">
          {{ pidiendoPendientes ? 'Pidiendo…' : 'Pedir cambios pendientes' }}
        </button>
        <h3 class="card-title u-975b4a11">Revisar lo de hoy</h3>
        <div class="u-7f03210f" v-if="resumenCierre">
          <div class="det u-5ffdc08a">
            Hoy: {{ resumenCierre.totalVentasHoy }} {{ plural(resumenCierre.totalVentasHoy, 'venta') }} de empleados por
            {{ fmt(resumenCierre.totalEfectivoHoy) }} en efectivo.
          </div>
          <div v-if="resumenCierre.filas.length === 0" class="empty">No hay empleados activos.</div>
          <div v-for="f in resumenCierre.filas" :key="f.empleadoId" class="item">
            <div class="info u-634a28be">
              <div class="nm">{{ f.nombre }}</div>
              <div class="det">
                {{ f.ventasHoy }} {{ plural(f.ventasHoy, 'venta') }} hoy · efectivo {{ fmt(f.efectivoHoy) }} ·
                {{ f.conectadoLocal ? 'en red local' : 'sin contacto local' }}
                <span v-if="f.pendientes !== null"> · {{ f.pendientes }} sin sincronizar</span>
              </div>
              <div v-if="f.estado !== 'al-dia'" class="det u-b3864f5b">
                {{ textoFaltaEmpleado(f) }}
              </div>
            </div>
            <span v-if="f.estado === 'al-dia'" class="badge badge-ok">Al día</span>
            <span v-else-if="f.estado === 'pendiente'" class="badge badge-warn">Pendiente</span>
            <span v-else class="badge badge-warn">Sin contacto</span>
          </div>
          <div class="u-fc215b96" v-if="resumenCierre.faltan.length > 0">
            <p class="muted u-0fedcf94">
              Falta algo: puedes esperar a que llegue (vuelve a pedir) o cerrar con lo que hay. Las ventas que lleguen
              tarde caen en el período siguiente.
            </p>
          </div>
          <div class="u-fc215b96" v-else>
            <p class="muted u-0fedcf94">Todos al día.</p>
          </div>
          <button
            v-if="resumenCierre.faltan.length > 0"
            class="btn ghost btn-inline"
            @click="pedirPendientesCierre()"
            :disabled="pidiendoPendientes"
          >
            Volver a pedir
          </button>
        </div>
        <p v-else class="muted u-879034fd">
          Aún no pediste los cambios: pulsa «Pedir cambios pendientes» arriba para ver lo que vendió hoy cada empleado.
        </p>
      </template>

      <div v-if="cfg.turnosActivos && turnosStore.turnoAbierto" class="info-box u-d9ba639b">
        Hay un turno abierto ({{ turnosStore.turnoAbierto.vendedor || 'sin nombre' }}): ciérralo antes para que su
        cuadre quede en el historial del período.
      </div>
      <div class="info-box u-88ed4cc0">
        Al cerrar, los contadores del inicio se reinician. El historial se conserva y la ganancia se acumula.
      </div>
      <div class="texto-08 u-c8c3ae78">Período actual: desde {{ fmtFecha(cfg.periodoInicio) }}</div>
      <div class="grid2 u-4d1411da">
        <div>
          <span class="det">Ventas</span>
          <div class="u-209732a3">{{ fmt(ventasStore.ventasPeriodo) }}</div>
        </div>
        <div>
          <span class="det">Compras</span>
          <div class="neg u-209732a3">{{ fmt(cierresStore.comprasPeriodo) }}</div>
        </div>
      </div>
      <div class="u-b194ff10">
        Ganancia:
        <span :class="gananciaNetaPeriodo >= 0 ? 'pos' : 'neg'">{{ fmt(cierresStore.gananciaNetaPeriodo) }}</span>
      </div>
      <div class="texto-08 u-c8c3ae78">
        Efectivo en caja: {{ fmt(cajaStore.saldoCaja) }} · Por cobrar a clientes: {{ fmt(porCobrarDisponible) }}
      </div>
      <button
        class="btn warn"
        @click="cerrarPeriodo()"
        :disabled="cerrandoPeriodo || cargandoCaja || errorCargaInicio.length > 0"
      >
        <icon name="calendar" :size="16" color="#fff"></icon>
        {{ cargandoCaja ? 'Cargando tus números…' : cerrandoPeriodo ? 'Cerrando…' : 'Cerrar período y empezar nuevo' }}
      </button>
      <div v-if="errorCargaInicio.length > 0" class="texto-08 u-e6ac76ee">
        No se pudo cargar todo. Reintenta la carga desde el aviso de arriba antes de cerrar el período, para no congelar
        números incompletos.
      </div>
    </div>

    <!-- Historial de Cierres (movido de Reportes en el HITO 3) -->
    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Historial de
        cierres
      </h2>
      <div v-if="cierres.length === 0" class="empty">Aún no hay cierres de período.</div>
      <div v-for="c in cierresMostrados" :key="c.id" class="item u-9bda1490">
        <div class="u-d630cb23">
          <div class="nm">{{ c.periodo }}</div>
          <b :class="c.ganancia >= 0 ? 'pos' : 'neg'">{{ fmt(c.ganancia) }}</b>
        </div>
        <div class="det u-de0c8012">
          Cerrado {{ fmtFecha(c.fechaCierre || c.fecha || '') }}
          <span v-if="c.numVentas !== undefined">
            · {{ c.numVentas }} {{ plural(c.numVentas, 'venta') }} (sin anuladas)</span
          >
          <!-- M6 (HITO 3): la caja con la que se cerró el período. -->
          <span v-if="c.cajaFinal !== undefined"> · caja al cerrar: {{ fmt(c.cajaFinal) }}</span>
        </div>
        <div v-if="c.deshechoEn" class="det">Deshecho el {{ fmtFecha(c.deshechoEn) }}: este cierre ya no cuenta.</div>
        <div v-else-if="c.descartadoPorSolape" class="det">
          Descartado: era el mismo período que el cierre elegido. No cuenta.
        </div>
        <div v-else-if="esCierreEnConflicto(c.id)" class="det">
          Hay dos cierres del mismo tiempo, uno de cada teléfono. Mientras no elijas, ninguno de los dos cuenta en tu
          ganancia disponible.
          <button class="link-btn" @click="elegirCierre(c)" :disabled="deshaciendoCierre">Quedarme con este</button>
        </div>
        <button v-if="puedeDeshacerCierre(c)" class="link-btn" @click="deshacerCierre(c)" :disabled="deshaciendoCierre">
          Deshacer este cierre
        </button>
        <div class="u-e9e7d219" v-if="c.cogs !== undefined">
          <div class="u-42a53c7d">
            Ventas: <b class="pos">{{ fmt(c.ventas) }}</b>
          </div>
          <div class="u-42a53c7d">
            Costo de lo vendido: <b class="neg">-{{ fmt(c.cogs) }}</b>
          </div>
          <div class="u-42a53c7d">
            Gastos: <b class="neg">-{{ fmt(c.gastos) }}</b>
          </div>
          <div class="u-42a53c7d">
            Mermas: <b class="neg">-{{ fmt(c.mermas) }}</b>
          </div>
        </div>
      </div>
      <div v-if="cierresHayMas" class="hist-mas">
        <button class="link-btn" @click="pagCierres.mostrarMas()">
          {{ pagCierres.etiquetaMostrarMas(cierresRestantes) }}
        </button>
      </div>
    </div>

    <!-- HISTORIAL ÚNICO: movimientos del dueño (incluidos los viejos
         de socios/repartos, con su monto y signo de siempre) y gastos,
         con filtro por tipo y búsqueda. Los retiros van con signo
         negativo, como salida de caja. -->
    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Historial de
        movimientos
      </h2>
      <input
        class="u-4d1411da"
        v-model="busqHistorial"
        type="search"
        placeholder="Buscar en el historial (nombre, fecha, monto)"
        aria-label="Buscar en el historial"
        autocorrect="on"
        autocapitalize="sentences"
      />
      <label class="fld-label" for="hist-tipo">Filtrar por tipo</label>
      <select class="u-88ed4cc0" id="hist-tipo" v-model="filtroTipo">
        <option>Todos</option>
        <option>Movimiento del dueño</option>
        <option>Gasto</option>
      </select>
      <div v-if="historialFiltrado.length === 0" class="empty">
        {{
          busqHistorial.trim() || filtroTipo !== 'Todos'
            ? 'Sin movimientos que coincidan con la búsqueda o el filtro.'
            : 'Aún no hay movimientos en caja.'
        }}
      </div>
      <div v-for="it in historialMostrado" :key="it.id" class="item item-historial-caja" :id="'ref-' + it.refId">
        <div class="info">
          <div class="nm">
            <span class="badge arch">{{ it.tipo }}</span> {{ it.titulo }}
          </div>
          <!-- H-M4: fecha inválida (fmtFH devuelve '') con marca visible
               en vez de un hueco en blanco: el registro existe pero su
               fecha no se pudo leer. -->
          <div class="det">
            {{ it.fecha ? fmtFH(it.fecha) || '⚠ fecha inválida' : '' }}{{ it.detalle ? ' · ' + it.detalle : '' }}
          </div>
        </div>
        <div class="act-btns">
          <b :class="it.signo === '-' ? 'neg' : it.signo === '+' ? 'pos' : ''"
            >{{ it.signo === '=' ? '' : it.signo }}{{ fmt(it.monto) }}</b
          >
          <button
            v-if="it.corregible"
            class="link-btn"
            :aria-label="'Corregir: ' + it.titulo"
            @click="abrirCorregirDueno(it.corregible)"
          >
            Corregir
          </button>
          <!-- Devengado de una deuda: en Caja no se edita, elimina ni
               reclasifica; se redirige a Proveedores. -->
          <button
            v-if="it.gastoPasivoId"
            class="link-btn"
            @click="irAProveedores"
            :aria-label="'Ver en Proveedores: ' + it.titulo"
          >
            Ver en Proveedores
          </button>
          <template v-else>
            <button
              v-if="it.gastoId && it.gastoCorregible"
              class="link-btn"
              @click="abrirNoEraGasto(it.gastoId)"
              :aria-label="'No era gasto: ' + it.titulo"
            >
              No era gasto
            </button>
            <button
              v-if="it.gastoId"
              class="link-btn"
              @click="repetirGastoHistorial(it.gastoId)"
              :aria-label="'Repetir gasto: ' + it.titulo"
            >
              Repetir
            </button>
            <button
              v-if="it.gastoId"
              class="icon-btn"
              @click="editarGastoHistorial(it.gastoId)"
              :aria-label="'Editar gasto: ' + it.titulo"
            >
              <icon name="edit" :size="15" :color="'var(--txt)'"></icon>
            </button>
            <button
              v-if="it.gastoId"
              class="icon-btn bad"
              @click="eliminarGastoHistorial(it.gastoId)"
              :aria-label="'Eliminar gasto: ' + it.titulo"
            >
              <icon name="trash" :size="15" color="var(--bad-d)"></icon>
            </button>
          </template>
        </div>
      </div>
      <div v-if="histUnico.hayMas(historialFiltrado)" class="hist-mas">
        <button class="link-btn" @click="histUnico.mostrarMas()">
          {{ histUnico.etiquetaMostrarMas(histUnico.restantes(historialFiltrado)) }}
        </button>
      </div>
    </div>

    <!-- ==================== NO ERA GASTO ==================== -->
    <div v-if="noEraGasto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title">No era gasto</div>
        <p class="texto-08">
          «{{ noEraGasto.gasto.concepto }}» · {{ fmt(noEraGasto.gasto.monto) }}. ¿Qué era en realidad?
        </p>
        <template v-if="noEraGasto.paso === 'opciones'">
          <button class="btn warn" @click="noEraGasto.paso = 'mercancia-pregunta'">Era mercancía para vender</button>
          <button class="btn warn" @click="noEraGasto.paso = 'retiro'">Fue un retiro personal</button>
        </template>
        <template v-else-if="noEraGasto.paso === 'retiro'">
          <p class="texto-08">{{ textoConfirmarRetiroGasto }}</p>
          <div class="grid2">
            <button class="btn warn" @click="confirmarNoEraGastoRetiro" :disabled="guardandoNoEraGasto">
              Sí, cambiar
            </button>
            <button class="btn ghost" @click="noEraGasto = null">Cancelar</button>
          </div>
        </template>
        <template v-else-if="noEraGasto.paso === 'mercancia-pregunta'">
          <p class="texto-08">¿Todavía tienes esa mercancía en la tienda?</p>
          <div class="grid2">
            <button class="btn warn" @click="noEraGasto.paso = 'mercancia'">Sí, está en la tienda</button>
            <button class="btn ghost" @click="noEraGasto.paso = 'vendida'">Ya se vendió</button>
          </div>
        </template>
        <template v-else-if="noEraGasto.paso === 'vendida'">
          <p class="texto-08">
            Si ya se vendió, no lo cambio aquí para no inventar mercancía que no tienes. El gasto queda anotado y tu
            ganancia ya restó ese dinero una vez.
          </p>
          <button class="btn ghost" @click="noEraGasto = null">Entendido</button>
        </template>
        <template v-else>
          <label class="fld-label" for="noera-buscar">Producto</label>
          <input
            id="noera-buscar"
            v-model="noEraGasto.busq"
            type="search"
            placeholder="Buscar producto"
            autocorrect="on"
            autocapitalize="sentences"
          />
          <label class="fld-label" for="noera-producto">Mercancía que entró</label>
          <select id="noera-producto" v-model="noEraGasto.productoId">
            <option value="">Elige el producto</option>
            <option v-for="prod in productosNoEraGasto" :key="prod.id" :value="prod.id">{{ prod.nombre }}</option>
          </select>
          <label class="fld-label" for="noera-cantidad">Cantidad que entró</label>
          <input
            id="noera-cantidad"
            v-model="noEraGasto.cantidad"
            type="number"
            inputmode="decimal"
            step="any"
            autocomplete="off"
          />
          <p class="texto-08" v-if="noEraGasto.productoId && Number(noEraGasto.cantidad) > 0">
            Se quita el gasto de {{ fmt(noEraGasto.gasto.monto) }} y entra como compra de {{ nombreProductoNoEra }}. El
            stock sube {{ noEraGasto.cantidad }}. La caja no cambia. Tu ganancia sube
            {{ fmt(noEraGasto.gasto.monto) }} ahora y ese costo se restará cuando vendas.
          </p>
          <div class="grid2">
            <button class="btn warn" @click="confirmarNoEraGastoCompra" :disabled="guardandoNoEraGasto">
              Sí, cambiar
            </button>
            <button class="btn ghost" @click="noEraGasto = null">Cancelar</button>
          </div>
        </template>
        <button v-if="noEraGasto.paso === 'opciones'" class="btn ghost" @click="noEraGasto = null">Cancelar</button>
      </div>
    </div>

    <!-- ==================== RETIRAR (GANANCIAS O INVERSIÓN) ==================== -->
    <div v-if="ui.retiroAbierto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title">
          <icon name="dollar" :size="20"></icon>
          {{ sacarSaco === 'ganancia' ? 'Retirar ganancias' : 'Retirar inversión' }}
        </div>
        <div class="grid2" role="group" aria-label="Qué retiras">
          <button
            class="btn"
            :class="sacarSaco === 'ganancia' ? 'pri' : 'ghost'"
            :aria-pressed="sacarSaco === 'ganancia'"
            @click="sacarSaco = 'ganancia'"
          >
            Ganancias
          </button>
          <button
            class="btn"
            :class="sacarSaco === 'inversion' ? 'pri' : 'ghost'"
            :aria-pressed="sacarSaco === 'inversion'"
            @click="sacarSaco = 'inversion'"
          >
            Inversión
          </button>
        </div>
        <div class="texto-08 u-c8c3ae78">
          {{
            sacarSaco === 'ganancia'
              ? 'Ganancia disponible: ' + fmt(capitalStore.gananciaSinRetirar)
              : 'Inversión: ' + fmt(capitalStore.inversionDisponible)
          }}
          · Efectivo en caja: {{ fmt(cajaStore.saldoCaja) }} · Retiro máximo hoy:
          <b class="pos">{{ fmt(maximoSacarSaco) }}</b>
        </div>
        <label class="fld-label" for="sacar-monto">Monto a retirar</label>
        <input
          id="sacar-monto"
          v-model="sacarForm.monto"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="Monto a retirar"
          autocomplete="off"
        />
        <button class="btn ghost" @click="sacarForm.monto = String(maximoSacarSaco)">
          Retirar el máximo ({{ fmt(maximoSacarSaco) }})
        </button>
        <label class="fld-label" for="sacar-concepto">Concepto (obligatorio)</label>
        <input
          id="sacar-concepto"
          v-model="sacarForm.concepto"
          type="text"
          placeholder="Concepto (obligatorio)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <p class="texto-08" aria-live="polite">{{ fraseSacar }}</p>
        <div class="grid2">
          <button class="btn bad" :disabled="guardandoDueno" @click="sacarDinero">
            {{ guardandoDueno ? 'Guardando…' : sacarSaco === 'ganancia' ? 'Retirar ganancias' : 'Retirar inversión' }}
          </button>
          <button class="btn ghost" :disabled="guardandoDueno" @click="ui.retiroAbierto = false">Cancelar</button>
        </div>
      </div>
    </div>

    <!-- ==================== AÑADIR INVERSIÓN ==================== -->
    <div v-if="ui.aporteAbierto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title"><icon name="plus" :size="20"></icon> Añadir inversión</div>
        <label class="fld-label" for="meter-monto">Monto a añadir</label>
        <input
          id="meter-monto"
          v-model="meterForm.monto"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="Monto a añadir"
          autocomplete="off"
        />
        <label class="fld-label" for="meter-nota">Nota (opcional)</label>
        <input
          id="meter-nota"
          v-model="meterForm.nota"
          type="text"
          placeholder="Nota (opcional)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <div class="grid2">
          <button class="btn ok" :disabled="guardandoDueno" @click="meterDinero">
            {{ guardandoDueno ? 'Guardando…' : 'Añadir inversión' }}
          </button>
          <button class="btn ghost" :disabled="guardandoDueno" @click="ui.aporteAbierto = false">Cancelar</button>
        </div>
      </div>
    </div>

    <!-- ==================== CAPITALIZAR GANANCIAS ====================
         Monto manual que decide Alain cada vez (sin porcentaje
         automático), un solo diálogo con frase de efecto. -->
    <div v-if="dejarAbierto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title"><icon name="wallet" :size="20"></icon> Capitalizar ganancias</div>
        <div class="texto-08 u-c8c3ae78">
          Ganancia disponible para capitalizar: <b class="pos">{{ fmt(gananciaParaDejar) }}</b>
        </div>
        <label class="fld-label" for="dejar-monto">Monto a capitalizar</label>
        <input
          id="dejar-monto"
          v-model="dejarForm.monto"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="Monto a capitalizar"
          autocomplete="off"
        />
        <div class="grid2">
          <button class="btn ghost" @click="atajoDejar('todo')">Todo</button>
          <button class="btn ghost" @click="atajoDejar('mitad')">Mitad</button>
        </div>
        <label class="fld-label" for="dejar-nota">Nota (opcional)</label>
        <input
          id="dejar-nota"
          v-model="dejarForm.nota"
          type="text"
          placeholder="Nota (opcional)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <p class="texto-08" aria-live="polite">{{ fraseDejar }}</p>
        <div class="grid2">
          <button class="btn pri" :disabled="guardandoDueno" @click="dejarGanancia">
            {{ guardandoDueno ? 'Guardando…' : 'Capitalizar ganancias' }}
          </button>
          <button class="btn ghost" :disabled="guardandoDueno" @click="dejarAbierto = false">Cancelar</button>
        </div>
      </div>
    </div>

    <!-- Corregir movimiento del dueño (oleada 2): mismo diálogo que
         abono/ajuste/arqueo, motivo preseleccionado, anular secundario
         y PIN solo si está activo, al guardar. -->
    <CorregirRegistroModal
      v-if="corrigiendoDueno"
      v-model:abierto="corregirDuenoAbierto"
      :clave="corrigiendoDueno.ids.join('-')"
      :titulo="corrigiendoDueno.titulo"
      :contexto="corrigiendoDueno.detalle + ' · registrado ' + fmt(corrigiendoDueno.monto)"
      etiqueta-valor="Monto correcto"
      :valor-actual="corrigiendoDueno.monto"
      :motivo-extra="motivosCorreccion('movimiento-dueno')[1]"
      texto-anular="Anular este movimiento"
      :valor-anulado="0"
      texto-valor-invalido="Escribe un monto de 0 o más"
      :resumen="resumenCorregirDueno"
      :bloqueo="bloqueoCorregirDueno"
      :guardar="guardarCorreccionDueno"
    />
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue';
import { mostrarError } from '../utils/errorClaro';
import { db } from '../db';
import { usePaginacion } from '../composables/usePaginacion';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useRoute, useRouter } from 'vue-router';
import { n, nDinero, m } from '../utils/numero';
import { fmt, fmtFH, fmtFecha } from '../utils/formato';
import { useCapitalStore } from '../stores/useCapitalStore';
import { useSociosStore } from '../stores/useSociosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useCierresStore } from '../stores/useCierresStore';
import {
  cargarStoresEmpleados,
  cargarTurnosDormido,
  useEquipoDormido,
  useTurnosDormido,
} from '../stores/empleadosDormidos';
import { useVentasStore } from '../stores/useVentasStore';
import { useGastosStore } from '../stores/useGastosStore';
import { useFiadosStore } from '../stores/useFiadosStore';
import { useProductosStore } from '../stores/useProductosStore';
import { usePasivosStore } from '../stores/usePasivosStore';
import { recargarStoresRefs } from '../stores/recarga';
import { reclasificarGastoACompra, reclasificarGastoARetiro } from '../services/reclasificarGasto';
import type { Cierre, Gasto } from '../types';
import { abonosDeFiado } from '../types';
import { errorCargaInicio } from '../stores/cargaInicio';
import { textoFaltaEmpleado, generarTextoCierreDia, type ResumenCierreDia } from '../services/cierreDia';
import { useCompartir } from '../composables/useCompartir';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { comportamientoScroll } from '../utils/navegacion';
import { plural } from '../utils/texto';
import MermaAjuste from '../components/MermaAjuste.vue';
import { useMovimientoDuenoCaja } from './caja/useMovimientoDuenoCaja';
import { useHistorialCaja } from './caja/useHistorialCaja';
import GastoForm from '../components/GastoForm.vue';
import CorregirRegistroModal from '../components/CorregirRegistroModal.vue';
import { motivosCorreccion, type DatosCorreccionRegistro } from '../types/correcciones';
import type { Arqueo } from '../types';
import {
  fisicaArqueo,
  contextoCorregirArqueo,
  avisoBilletesArqueo,
  resumenCorregirArqueo,
  textoRastroArqueo,
} from './caja/corregirArqueo';
import SkeletonLoader from '../components/SkeletonLoader.vue';
import TarjetaPatrimonio from '../components/TarjetaPatrimonio.vue';
import CalculadoraBilletes from '../components/CalculadoraBilletes.vue';
import { conteoVacio, limpiarConteo, type ConteoBilletes } from '../utils/billetes';
import { hoyLocal, fechaLocal } from '../utils/fecha';
import { leerEstadoCopiaFuera, type EstadoCopiaFuera } from '../services/copiaFuera';
import {
  CLAVE_ESPERA_AVISO_CIERRE,
  debeOfrecerQuitarViejas,
  esperasViejas,
  marcaAvisoCierre,
} from '../stores/ventas/espera';

const configStore = useConfigStore();
const ui = useUIStore();
const capitalStore = useCapitalStore();
// ADR-0016: sin superficie de socios; el store solo asegura las
// tablas viejas (socios/distribuciones) que el historial sigue leyendo.
const sociosStore = useSociosStore();
const cajaStore = useCajaStore();
const cierresStore = useCierresStore();
// Dormir de verdad (ADR-0015): equipo y turnos no se importan
// estáticamente; llegan por import() dinámico solo si hacen falta
// (llave encendida, o turnos activos para el aviso de turno abierto).
const equipoStore = useEquipoDormido();
const ventasStore = useVentasStore();
// Frente 45: oferta de quitar esperas viejas al cerrar el día (una
// vez al día; «Dejarlas» no vuelve a preguntar ese día).
const avisoEsperasCierre = ref<string | null>(null);
try {
  avisoEsperasCierre.value = localStorage.getItem(CLAVE_ESPERA_AVISO_CIERRE);
} catch {
  avisoEsperasCierre.value = null;
}
const esperasViejasCount = computed(() => esperasViejas(ventasStore.esperas).length);
const ofrecerQuitarEsperasViejas = computed(() =>
  debeOfrecerQuitarViejas(ventasStore.esperas, avisoEsperasCierre.value)
);
function marcarAvisoEsperasCierre() {
  avisoEsperasCierre.value = marcaAvisoCierre();
  try {
    localStorage.setItem(CLAVE_ESPERA_AVISO_CIERRE, avisoEsperasCierre.value);
  } catch {
    /* sin localStorage: se ofrece de nuevo, nunca se borra solo */
  }
}
function quitarEsperasViejasCierre() {
  const quitadas = ventasStore.quitarEsperasViejas();
  marcarAvisoEsperasCierre();
  toastMsg(quitadas === 1 ? 'Venta en espera de ayer quitada.' : quitadas + ' ventas en espera de ayer quitadas.');
}
function dejarEsperasViejasCierre() {
  marcarAvisoEsperasCierre();
}
const turnosStore = useTurnosDormido();
const gastosStore = useGastosStore();
const fiadosStore = useFiadosStore();
const productosStore = useProductosStore();
const pasivosStore = usePasivosStore();
let routerCaja: ReturnType<typeof useRouter> | null = null;
try {
  routerCaja = useRouter();
} catch {
  // Sin router (tests que montan la vista suelta).
}
function irAProveedores() {
  void routerCaja?.push({ name: 'proveedores' });
}

const sec = 'caja';
const cfg = configStore.cfg;

// Apertura profunda (?abrir=gasto|arqueo|merma): el Dashboard enlaza
// directo al formulario (antes cada uno tenía su propia vista).
let abrirQuery = '';
try {
  abrirQuery = String(useRoute().query.abrir || '');
} catch {
  // Sin router (tests que montan la vista suelta): sin auto-apertura.
}

// ===== MERMA / GASTO / ARQUEO (formularios plegables) =====
const mermaAbierta = ref(false);
const gastoAbierto = ref(false);
const arqueoAbierto = ref(false);
const gastoFormRef = ref<InstanceType<typeof GastoForm> | null>(null);

// Carga perezosa (4.8): las tablas viejas de socios/distribuciones no se
// cargan al arrancar (solo esta vista las lee, para el historial); el
// resto de tablas de capital sí vienen del arranque, pero se aseguran
// igual para que la vista no dependa del orden de carga.
const {
  sacarForm,
  sacarSaco,
  maximoSacarSaco,
  fraseSacar,
  abrirRetirar,
  meterForm,
  dejarForm,
  dejarAbierto,
  guardandoDueno,
  gananciaParaDejar,
  fraseDejar,
  atajoDejar,
  sacarDinero,
  meterDinero,
  dejarGanancia,
  corrigiendoDueno,
  corregirDuenoAbierto,
  abrirCorregirDueno,
  resumenCorregirDueno,
  bloqueoCorregirDueno,
  guardarCorreccionDueno,
  repararHuerfano,
  editarGastoHistorial,
  eliminarGastoHistorial,
} = useMovimientoDuenoCaja({ gastoAbierto, gastoFormRef });

const cargandoCaja = ref(false);
onMounted(async () => {
  cargandoCaja.value = true;
  try {
    await Promise.all([
      capitalStore.cargas.capital.asegurar(),
      capitalStore.cargas.retiros.asegurar(),
      sociosStore.cargas.socios.asegurar(),
      sociosStore.cargas.distribuciones.asegurar(),
      gastosStore.asegurarGastos(),
      pasivosStore.asegurarPasivos(),
      cierresStore.asegurarCierres(),
      fiadosStore.asegurarFiados(),
      cajaStore.asegurarArqueos(),
      cajaStore.asegurarMovCaja(),
      ventasStore.asegurarVentas(),
      // Dormir de verdad: los turnos solo se cargan si el aviso de
      // turno abierto puede verse (turnos activos o llave encendida).
      // Best-effort: si el chunk de turnos no carga (sin internet la
      // primera vez), el aviso de turno abierto no se muestra, pero
      // el resto de Caja carga igual; el rechazo no aborta el
      // Promise.all ni lo que sigue en onMounted.
      CUENTAS_EMPLEADOS_ACTIVO || cfg.turnosActivos
        ? cargarTurnosDormido()
            .then(() => turnosStore.value.asegurarTurnos())
            .catch((e) => console.warn('caja: no cargó el chunk de turnos', e))
        : Promise.resolve(),
      // W5: el asistente de cierre necesita saber si hay empleados
      // activos (sin ellos, los pasos 1-2 no tienen a quién pedir nada).
      // Con la llave apagada el cierre es de usuario único: no se carga.
      CUENTAS_EMPLEADOS_ACTIVO
        ? cargarStoresEmpleados()
            .then(() => equipoStore.value.cargaEquipo.asegurar())
            .catch((e) => console.warn('caja: no cargó el chunk de empleados', e))
        : Promise.resolve(),
    ]);
  } finally {
    cargandoCaja.value = false;
  }
  void cargarCopiaFuera();
  if (abrirQuery === 'gasto') gastoAbierto.value = true;
  else if (abrirQuery === 'arqueo') arqueoAbierto.value = true;
  else if (abrirQuery === 'merma') mermaAbierta.value = true;
  else if (abrirQuery === 'retirar-ganancias') abrirRetirar('ganancia');
  else if (abrirQuery === 'retirar-inversion') abrirRetirar('inversion');
  if (abrirQuery) {
    await nextTick();
    document.getElementById('ref-' + abrirQuery)?.scrollIntoView({ behavior: comportamientoScroll(), block: 'center' });
  }
});

// SIMPLIFICAR 16 (2026-12-22): el historial de cierres pagina con el
// mismo paginador (crece un cierre por período, sin tope, y
// renderizaba todos).
const pagCierres = usePaginacion();
const cierresMostrados = computed(() => pagCierres.itemsMostrados(cierresStore.cierresOrdenados));
const cierresHayMas = computed(() => pagCierres.hayMas(cierresStore.cierresOrdenados));
const cierresRestantes = computed(() => pagCierres.restantes(cierresStore.cierresOrdenados));

// P1 (HITO 3): lo que aún deben los clientes, desglosado de la ganancia
// disponible. FIX-A (R1 E-NUEVO-3): es el total VIVO de fiados
// pendientes (totalPorCobrar), no la foto guardada en los cierres más
// los fiados del período actual. La foto quedaba obsoleta: un abono a
// un fiado de un período cerrado no bajaba la foto del cierre y el «por
// cobrar» no bajaba nunca. Los fiados saldados ya no son pendientes,
// así que el total vivo es exactamente lo que deben los clientes hoy.
const porCobrarDisponible = computed(() => fiadosStore.totalPorCobrar);

// ADR-0016: lo que el dueño puede sacar AHORA es el menor entre su
// disponible total (ganancia + capital por dentro) y el efectivo que
// hay en caja: sacar no puede dejar la caja en negativo.

// ===== CERRAR EL DÍA (oleada 1): resumen de hoy, arqueo de hoy y copia
// fuera. Solo lee: cerrar el día no toca el período ni la ganancia. =====
const resumenHoyCaja = computed(() => {
  const hoy = hoyLocal();
  const esHoy = (fecha?: string) => !!fecha && fechaLocal(fecha) === hoy;
  const ventasHoy = ventasStore.ventas.filter((v) => !v.anulada && esHoy(v.fecha));
  return {
    ventasMonto: m(ventasHoy.reduce((sum, v) => sum + n(v.total), 0)),
    ventasNum: ventasHoy.length,
    gastosMonto: m(gastosStore.gastos.filter((g) => esHoy(g.fecha)).reduce((sum, g) => sum + n(g.monto), 0)),
    abonosMonto: m(
      fiadosStore.fiados.reduce(
        (sum, f) =>
          sum +
          abonosDeFiado(f)
            .filter((a) => esHoy(a.fecha))
            .reduce((s2, a) => s2 + n(a.monto), 0),
        0
      )
    ),
  };
});
const ultimoArqueo = computed(() => cajaStore.arqueosOrdenados.find((a) => !a.anulado) ?? null);
const arqueoHoy = computed(() => {
  const hoy = hoyLocal();
  return cajaStore.arqueosOrdenados.find((a) => !a.anulado && fechaLocal(a.fecha) === hoy) ?? null;
});
const horaArqueoHoy = computed(() =>
  arqueoHoy.value ? new Date(arqueoHoy.value.fecha).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
);
function textoDiferencia(a: Arqueo): string {
  const d = n(a.faltanteSobrante);
  if (Math.abs(d) < 0.01) return 'cuadraba ✓';
  return (d > 0 ? 'sobraron ' : 'faltaron ') + fmt(Math.abs(d));
}
const textoDiferenciaArqueoHoy = computed(() => (arqueoHoy.value ? textoDiferencia(arqueoHoy.value) : ''));

const estadoCopiaFuera = ref<EstadoCopiaFuera | null>(null);
async function cargarCopiaFuera(): Promise<void> {
  try {
    estadoCopiaFuera.value = await leerEstadoCopiaFuera({ umbralDias: cfg.umbralBackupDias || 7 });
  } catch {
    estadoCopiaFuera.value = null;
  }
}
const textoCopiaFuera = computed(() => {
  const e = estadoCopiaFuera.value;
  if (!e) return 'sin comprobar';
  if (e.exportCompartidoPendiente) return 'pendiente de confirmar que quedó fuera';
  if (!e.ultimaCopiaFuera) return 'pendiente: nunca salió una copia';
  if (e.recordatorioVencido) return 'pendiente: última hace ' + e.diasSinCopiaFuera + ' días';
  return 'al día (' + fmtFH(e.ultimaCopiaFuera) + ')';
});

/** Texto del cierre del día con las cifras de esta misma tarjeta. */
function textoCierreDia(): string {
  return generarTextoCierreDia({
    nombreTienda: cfg.nombre || 'Tienda Pro',
    ventasMonto: resumenHoyCaja.value.ventasMonto,
    ventasNum: resumenHoyCaja.value.ventasNum,
    gastosMonto: resumenHoyCaja.value.gastosMonto,
    abonosMonto: resumenHoyCaja.value.abonosMonto,
    porCobrar: porCobrarDisponible.value,
    porPagarProveedores: pasivosStore.totalPorPagar,
    efectivoCaja: cajaStore.saldoCaja,
    arqueo: arqueoHoy.value
      ? {
          fisico: fisicaArqueo(arqueoHoy.value),
          diferencia: n(arqueoHoy.value.faltanteSobrante),
          hora: horaArqueoHoy.value,
        }
      : null,
    copiaFuera: textoCopiaFuera.value,
  });
}

const { compartirTexto, copiarTexto } = useCompartir();

async function compartirCierreDia() {
  await compartirTexto({
    titulo: 'Cierre del día',
    texto: textoCierreDia(),
    mensajeCompartido: 'Cierre del día compartido',
    mensajeCopiado: 'Cierre del día copiado al portapapeles',
    mensajeError: 'No se pudo compartir el cierre del día',
  });
}

async function copiarCierreDia() {
  await copiarTexto(textoCierreDia(), 'Cierre del día copiado al portapapeles', 'No se pudo copiar el cierre del día');
}

// ===== CIERRES (movido de Reportes en el HITO 3) =====
const cierres = computed(() => cierresStore.cierres);
const gananciaNetaPeriodo = computed(() => cierresStore.gananciaNetaPeriodo);

/**
 * Preparación del cierre de PERÍODO con empleados (Lote A10): pide a
 * cada empleado sus cambios pendientes y muestra el resumen por
 * empleado. El jefe decide si esperar o cerrar con lo que hay (las
 * ventas tardías caen en el período siguiente). Cerrar el DÍA es otra
 * cosa (arqueo + resumen de hoy + copia fuera) y no pasa por aquí.
 */
const resumenCierre = ref<ResumenCierreDia | null>(null);
const pidiendoPendientes = ref(false);

/**
 * W5 (2026-12-09): en modo local SIN empleados activos no hay a quién
 * pedirle cambios pendientes: pedirlos era teatro. Con este flag la
 * tarjeta de período no muestra esos pasos; con empleados, el flujo
 * no cambia. Solo presentación.
 */
// ADR-0015: con las cuentas desactivadas no hay empleados que pedir.
const sinEmpleadosActivos = computed(
  () => !CUENTAS_EMPLEADOS_ACTIVO || equipoStore.value.empleadosActivos.length === 0
);

async function pedirPendientesCierre(): Promise<void> {
  if (pidiendoPendientes.value) return;
  pidiendoPendientes.value = true;
  try {
    resumenCierre.value = await cierresStore.pedirPendientesCierre();
    // Sin empleados activos el store resuelve de inmediato (sin espera):
    // decirlo en voz alta, además del «No hay empleados activos» del
    // paso 2, para que el botón no parezca no haber hecho nada.
    if (resumenCierre.value.filas.length === 0) toastMsg('No hay empleados activos', TOAST.OK);
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo pedir los cambios pendientes' });
  } finally {
    pidiendoPendientes.value = false;
  }
}

/** Abre el arqueo y baja hasta él (contar la caja al cerrar el día). */
function irAArqueo(): void {
  arqueoAbierto.value = true;
  void nextTick(() => {
    document.getElementById('ref-arqueo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

const cerrandoPeriodo = ref(false);

function cerrarPeriodo() {
  // Acción irreversible (reinicia contadores del período): PIN si está
  // activo (como el resto de operaciones sensibles; sin PIN activo
  // pedirPin ejecuta directo) y confirmar.
  ui.pedirPin(() => void confirmarCerrarPeriodo());
}

async function confirmarCerrarPeriodo() {
  // M7 (lote C2): con un turno abierto el diálogo lo dice explícito
  // —ese «sí» ES la confirmación que el store exige
  // (turnoAbiertoConfirmado)— y sin turno no se pasa el flag. El store
  // de turnos puede estar dormido sin cargar (llave apagada y turnos
  // inactivos): la guarda se lee de la tabla, que es la verdad y
  // además es fresca si otra pestaña abrió un turno.
  const turnoAbierto =
    turnosStore.value.turnoAbierto ?? (await db.turnos.where('estado').equals('abierto').first()) ?? null;
  const msgTurno = turnoAbierto
    ? '\n\n⚠ Hay un turno abierto (' +
      (turnoAbierto.vendedor || 'sin nombre') +
      '): su cuadre quedará fuera del historial de este período. Ciérralo primero si quieres que entre.'
    : '';
  const msgArqueo = arqueoHoy.value
    ? '\n\nCaja contada hoy a las ' +
      horaArqueoHoy.value +
      ': ' +
      fmt(fisicaArqueo(arqueoHoy.value)) +
      ' (' +
      textoDiferenciaArqueoHoy.value +
      ').'
    : '\n\nNo has contado la caja hoy. Si falta dinero y lo descubres después, la diferencia caerá en la ganancia del período nuevo. Puedes cancelar y contar la caja primero en «Cerrar el día».';
  // Foto fresca con datos releídos de la BD: las cifras del diálogo
  // son las que se congelan; si algo se mueve antes del toque final,
  // el store avisa y no cierra otra cifra en silencio.
  let foto;
  try {
    foto = await cierresStore.prepararCierre();
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo preparar el cierre' });
    return;
  }
  ui.confirmar({
    titulo: 'Cerrar período',
    tono: 'warn',
    msg:
      'Vas a cerrar el período desde el ' +
      fmtFecha(cfg.periodoInicio) +
      '. Ventas: ' +
      fmt(foto.ventas) +
      ' · Gastos: ' +
      fmt(foto.gastos) +
      ' · Ganancia: ' +
      fmt(foto.ganancia) +
      '. Después de cerrar, lo de este período ya no se puede cambiar (solo deshacer este último cierre). Si llega algo tarde de otro teléfono, cuenta en el período nuevo. Cerrar el día no hace esto. ¿Continuar?' +
      msgArqueo +
      msgTurno,
    textoOk: 'Cerrar período',
    onOk: async () => {
      if (cerrandoPeriodo.value) return;
      cerrandoPeriodo.value = true;
      try {
        await cierresStore.cerrarPeriodo({ turnoAbiertoConfirmado: !!turnoAbierto, fotoEsperada: foto });
        toastMsg('Período cerrado. Si te equivocaste, puedes deshacer este cierre en el historial.');
      } catch (e) {
        mostrarError(e, { contexto: 'No se pudo cerrar el período' });
      } finally {
        cerrandoPeriodo.value = false;
      }
    },
  });
}

// ===== ARQUEO DE CAJA (movido de Reportes en el HITO 3) =====
const arqueoForm = ref({ fisico: '', nota: '' });
const guardandoArqueo = ref(false);
// Últimos arqueos: 5 de entrada y «Ver más» de 10 en 10, para que un
// arqueo viejo también tenga superficie donde corregirlo (§5.3).
const arqueosVisibles = ref(5);
// Corregir arqueo: arqueo elegido y si el diálogo compartido se ve.
const arqueoCorrigiendo = ref<Arqueo | null>(null);
const corregirArqueoAbierto = ref(false);

function abrirCorregirArqueo(a: Arqueo) {
  arqueoCorrigiendo.value = a;
  corregirArqueoAbierto.value = true;
}

/** Resumen vivo del diálogo: una frase simple, con aviso si la caja
 * quedaría negativa o si el arqueo es de un período ya cerrado. */
function resumenArqueoEnDialogo(valor: number, anulando: boolean): string {
  if (!arqueoCorrigiendo.value) return '';
  return resumenCorregirArqueo(arqueoCorrigiendo.value, valor, anulando, cajaStore.saldoCaja, cfg.periodoInicio || '');
}

/**
 * Guarda la corrección (el PIN, si está activo, ya lo pidió el
 * diálogo al tocar Guardar). Sin confirmación extra: el resumen ya
 * dijo qué iba a pasar. Teclear a mano lo que el sistema esperaba
 * llega con `anulando: false` y el store lo trata como anulación
 * porque manda el valor.
 */
async function guardarCorreccionArqueo(datos: DatosCorreccionRegistro): Promise<void> {
  if (!arqueoCorrigiendo.value) return;
  const r = await cajaStore.corregirArqueo(arqueoCorrigiendo.value.id, datos.valor, datos.motivo);
  if (r.yaEstaba) {
    toastMsg('Ese arqueo ya estaba así: no hubo nada que corregir');
  } else if (r.arqueo.anulado) {
    toastMsg('Arqueo anulado: la caja quedó en ' + fmt(cajaStore.saldoCaja));
  } else {
    toastMsg('Arqueo corregido: la caja quedó en ' + fmt(cajaStore.saldoCaja));
  }
}
// #9 (mercado 2): conteo por denominación del efectivo físico, con la
// misma calculadora de billetes del cobro.
const conteoBilletesAbierto = ref(false);
const billetesArqueo = ref<ConteoBilletes>({});

/** El total contado por billetes alimenta el campo «contado físico». */
function alContarBilletes(total: number) {
  arqueoForm.value.fisico = String(total);
}

/**
 * Si el total se escribe a mano, el conteo se vacía: el desglose
 * guardado tiene que sumar el total contado (hacerArqueo lo valida y
 * rechazaría un arqueo con conteo y total distintos).
 */
function alEscribirFisico() {
  if (!conteoVacio(billetesArqueo.value)) billetesArqueo.value = {};
}

const arqueoDiff = computed(() => {
  const f = nDinero(arqueoForm.value.fisico);
  if (arqueoForm.value.fisico.trim() === '' || isNaN(f)) return null;
  return m(f - cajaStore.saldoCaja);
});

/**
 * Registrar el arqueo sin confirmación intermedia (recorte 2026-12-22,
 * QUITAR 2): la diferencia ya se muestra en vivo junto al formulario
 * («Cuadra ✓» / «Sobra …» / «Falta …», `arqueoDiff`) y el monto lo
 * teclea el propio usuario antes de tocar «Registrar arqueo»; el
 * diálogo solo repetía esa misma diferencia. `guardandoArqueo` sigue
 * bloqueando el doble toque mientras se guarda.
 */
async function hacerArqueoUI() {
  const f = nDinero(arqueoForm.value.fisico);
  if (arqueoForm.value.fisico.trim() === '' || isNaN(f) || !isFinite(f) || f < 0) {
    return toastMsg('Ingresa el efectivo contado', TOAST.BAD);
  }
  if (guardandoArqueo.value) return;
  const diff = m(f - cajaStore.saldoCaja);
  guardandoArqueo.value = true;
  try {
    await cajaStore.hacerArqueo(
      f,
      diff,
      arqueoForm.value.nota.trim(),
      conteoVacio(billetesArqueo.value) ? undefined : limpiarConteo(billetesArqueo.value)
    );
    arqueoForm.value = { fisico: '', nota: '' };
    billetesArqueo.value = {};
    conteoBilletesAbierto.value = false;
    void cargarCopiaFuera();
    toastMsg('Arqueo guardado. Cerrar el día no cierra el período.');
    void nextTick(() => {
      document.getElementById('ref-cerrar-dia')?.scrollIntoView({ behavior: comportamientoScroll(), block: 'start' });
    });
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo registrar el arqueo' });
  } finally {
    guardandoArqueo.value = false;
  }
}

/** Repetir gasto (2026-12-22): abre el formulario precargado editable. */
function repetirGastoHistorial(id: string) {
  gastoAbierto.value = true;
  void nextTick(() => gastoFormRef.value?.repetirGasto(id));
}

/** Gasto mayor que la caja: abrir «Añadir inversión» con el faltante. */
function meterDineroParaGasto(faltante: number) {
  meterForm.value.monto = String(faltante);
  ui.aporteAbierto = true;
}

// ===== DESHACER ÚLTIMO CIERRE / SOLAPE (oleada 2, frente 17) =====
const deshaciendoCierre = ref(false);
// P1-5 (revisión oleada 2): no hay señal fiable de la versión del
// otro teléfono (DispositivoEquipo.versionApp nunca se escribe y el
// sync no lleva versión), así que no se finge un gate automático.
// Lo que sí se hace: avisar antes de confirmar, en los dos diálogos,
// de que un teléfono con la versión anterior no entiende el cierre
// deshecho/descartado y puede seguir contándolo o resucitarlo al
// sincronizar. El reconciliador de medio par ya cubre el aporte
// huérfano que eso puede dejar.
const AVISO_OTA_CIERRE =
  ' Antes de hacerlo, actualiza la app en los dos teléfonos: uno con la versión anterior no entiende este cambio y puede seguir contando el cierre o traerlo de vuelta al sincronizar.';
function esCierreEnConflicto(id: string): boolean {
  return cierresStore.cierresEnConflictoSolape.some((c) => c.id === id);
}
function puedeDeshacerCierre(c: Cierre): boolean {
  return (
    !c.deshechoEn && !c.descartadoPorSolape && !esCierreEnConflicto(c.id) && cierresStore.ultimoCierre?.id === c.id
  );
}
function deshacerCierre(c: Cierre) {
  ui.pedirPin(async () => {
    const movimientos = await cierresStore.movimientosTrasUltimoCierre().catch(() => 0);
    const avisoMovimientos =
      movimientos > 0
        ? ' Ya hay ' +
          movimientos +
          (movimientos === 1 ? ' movimiento' : ' movimientos') +
          ' en el período nuevo: se quedan donde están y pasan a ser de este período reabierto, no se borra nada.'
        : '';
    ui.confirmar({
      titulo: 'Deshacer este cierre',
      tono: 'warn',
      msg:
        '¿Deshacer el cierre del ' +
        fmtFecha(c.fechaCierre || c.fecha || '') +
        '? El período se abre otra vez y podrás corregir y volver a cerrar. La ganancia de ese cierre (' +
        fmt(c.ganancia) +
        ') deja de contar como cerrada y vuelve al período abierto; lo que ya sacaste no cambia.' +
        avisoMovimientos +
        AVISO_OTA_CIERRE,
      textoOk: 'Sí, deshacer',
      onOk: async () => {
        if (deshaciendoCierre.value) return;
        deshaciendoCierre.value = true;
        try {
          await cierresStore.deshacerUltimoCierre(c.id);
          toastMsg('Cierre deshecho. El período está abierto otra vez.');
        } catch (e) {
          mostrarError(e, { contexto: 'No se pudo deshacer el cierre' });
        } finally {
          deshaciendoCierre.value = false;
        }
      },
    });
  });
}
function elegirCierre(c: Cierre) {
  ui.pedirPin(() => {
    ui.confirmar({
      titulo: 'Quedarme con este cierre',
      tono: 'ok',
      msg:
        'Te quedas con el cierre del ' +
        fmtFecha(c.fechaCierre || c.fecha || '') +
        ' (ventas ' +
        fmt(c.ventas) +
        ', ganancia ' +
        fmt(c.ganancia) +
        '). El otro queda guardado como descartado y no cuenta. Así la ganancia no se suma dos veces.' +
        AVISO_OTA_CIERRE,
      textoOk: 'Sí, este',
      onOk: async () => {
        if (deshaciendoCierre.value) return;
        deshaciendoCierre.value = true;
        try {
          await cierresStore.elegirCierreSolape(c.id);
          toastMsg('Listo: ese cierre es el que cuenta.');
        } catch (e) {
          mostrarError(e, { contexto: 'No se pudo elegir el cierre' });
        } finally {
          deshaciendoCierre.value = false;
        }
      },
    });
  });
}

// ===== NO ERA GASTO (oleada 2, frente 18) =====
interface EstadoNoEraGasto {
  gasto: Gasto;
  paso: 'opciones' | 'retiro' | 'mercancia-pregunta' | 'mercancia' | 'vendida';
  productoId: string;
  cantidad: string;
  busq: string;
}
const noEraGasto = ref<EstadoNoEraGasto | null>(null);
const guardandoNoEraGasto = ref(false);
const productosNoEraGasto = computed(() => {
  const q = (noEraGasto.value?.busq || '').toLowerCase().trim();
  return productosStore.productos
    .filter((prod) => !prod.archivado)
    .filter((prod) => !q || prod.nombre.toLowerCase().includes(q))
    .slice(0, 50);
});
const nombreProductoNoEra = computed(
  () => productosStore.productos.find((prod) => prod.id === noEraGasto.value?.productoId)?.nombre || ''
);
const textoConfirmarRetiroGasto = computed(() => {
  const g = noEraGasto.value?.gasto;
  if (!g) return '';
  if (g.aporteId || g.saleDeCaja === false)
    return (
      'Ese importe se pagó con fondos personales y no salió de la caja. Se elimina el gasto de ' +
      fmt(g.monto) +
      '; el efectivo en caja no cambia y la ganancia aumenta en ' +
      fmt(g.monto) +
      '.'
    );
  return (
    'Se elimina el gasto de ' +
    fmt(g.monto) +
    ' y se registra como retiro personal. El efectivo en caja no cambia y la ganancia aumenta en ' +
    fmt(g.monto) +
    '.'
  );
});
function abrirNoEraGasto(id: string) {
  const g = gastosStore.gastos.find((x) => x.id === id);
  if (!g) return;
  // PIN si está activo, igual que eliminar; la confirmación de la
  // hoja es la única otra barrera.
  ui.pedirPin(() => {
    void productosStore.asegurarProductos().catch(() => undefined);
    noEraGasto.value = { gasto: { ...g }, paso: 'opciones', productoId: '', cantidad: '', busq: '' };
  });
}
async function confirmarNoEraGastoRetiro() {
  const estado = noEraGasto.value;
  if (!estado || guardandoNoEraGasto.value) return;
  guardandoNoEraGasto.value = true;
  try {
    const g = estado.gasto;
    const r = await reclasificarGastoARetiro(g.id, { monto: g.monto, concepto: g.concepto, fecha: g.fecha });
    await recargarStoresRefs(
      [
        { tabla: 'gastos' as const, id: g.id, movId: r.movId ?? undefined },
        ...(r.movId ? [{ tabla: 'movCaja' as const, id: r.movId }] : []),
        ...r.retiroIds.map((id) => ({ tabla: 'retiros' as const, id })),
        ...(r.aporteId ? [{ tabla: 'capital' as const, id: r.aporteId }] : []),
      ],
      'gastos',
      'movCaja',
      'retiros',
      'capital',
      'asientos'
    );
    noEraGasto.value = null;
    toastMsg(r.sinRetiro ? 'Gasto quitado: ese dinero no tocó la tienda.' : 'Listo: quedó como dinero que sacaste.');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo cambiar el gasto' });
  } finally {
    guardandoNoEraGasto.value = false;
  }
}
async function confirmarNoEraGastoCompra() {
  const estado = noEraGasto.value;
  if (!estado || guardandoNoEraGasto.value) return;
  if (!estado.productoId) return toastMsg('Elige el producto que entró', TOAST.BAD);
  const cantidad = Number(estado.cantidad);
  if (!isFinite(cantidad) || cantidad <= 0) return toastMsg('Escribe cuánta mercancía entró', TOAST.BAD);
  guardandoNoEraGasto.value = true;
  try {
    const g = estado.gasto;
    const r = await reclasificarGastoACompra(
      g.id,
      { productoId: estado.productoId, cantidad },
      { monto: g.monto, concepto: g.concepto, fecha: g.fecha }
    );
    await recargarStoresRefs(
      [
        { tabla: 'gastos' as const, id: g.id, movId: r.movId ?? undefined },
        ...(r.movId ? [{ tabla: 'movCaja' as const, id: r.movId }] : []),
        { tabla: 'compras' as const, id: r.compraId },
        ...(r.aporteId ? [{ tabla: 'capital' as const, id: r.aporteId }] : []),
      ],
      'gastos',
      'movCaja',
      'compras',
      'lotes',
      'capital',
      'asientos'
    );
    noEraGasto.value = null;
    toastMsg('Listo: entró como compra de ' + r.productoNombre + '.');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo cambiar el gasto' });
  } finally {
    guardandoNoEraGasto.value = false;
  }
}

const { busqHistorial, filtroTipo, historialFiltrado, histUnico, historialMostrado } = useHistorialCaja();
</script>
