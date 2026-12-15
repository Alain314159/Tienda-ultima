<template>
  <section v-if="sec === 'caja'" class="fade-up">
    <h1 class="view-title">Caja</h1>
    <!-- C-P7 (lote r15): SkeletonLoader cableado aquí: antes era un
         «Cargando repartos…» de texto; el componente ya existía y solo
         lo montaban sus tests. -->
    <SkeletonLoader v-if="cargandoDistribuciones" :rows="3" />
    <div class="balance morado">
      <div class="lbl"><icon name="users" :size="14" color="#fff"></icon> Socios activos</div>
      <div class="val">{{ sociosActivos.length }}</div>
      <div class="sub">Repartido: {{ fmt(totalDistribuido) }} · {{ sumaPorcentajes }}% en total</div>
    </div>
    <!-- MERMA, GASTOS Y ARQUEO (HITO 3): los tres formularios se abren
         con su botón; Gastos ya no tiene vista propia y la merma vive
         aquí con su historial "Últimos ajustes". -->
    <div class="card">
      <h2 class="card-title">
        <icon name="wallet" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Merma, gastos y
        arqueo
      </h2>
      <div class="grid2">
        <button class="btn warn" style="margin: 0" @click="mermaAbierta = !mermaAbierta">
          <icon name="package" :size="16" color="#fff"></icon> Registrar merma
        </button>
        <button class="btn warn" style="margin: 0" @click="gastoAbierto = !gastoAbierto">
          <icon name="dollar" :size="16" color="#fff"></icon> Registrar gasto
        </button>
      </div>
      <!-- R8: un solo botón que abre el formulario directo (antes el
           botón solo plegaba/desplegaba la sección y el formulario
           quedaba abajo, con otro botón «Registrar arqueo» dentro). -->
      <button class="btn pri" style="margin-top: 0.5rem" @click="irAArqueo">
        <icon name="wallet" :size="16" color="#fff"></icon> Registrar arqueo
      </button>
    </div>

    <div v-show="mermaAbierta" id="ref-merma">
      <MermaAjuste />
    </div>

    <GastoForm v-show="gastoAbierto" ref="gastoFormRef" />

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
      <div class="grid2" style="margin-top: 0.4rem">
        <div>
          <label class="fld-label" for="arqueo-fisico">Contado físico en caja</label>
          <input
            id="arqueo-fisico"
            v-model="arqueoForm.fisico"
            type="text"
            inputmode="decimal"
            placeholder="Contado físico en caja"
            @input="alEscribirFisico"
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
      <button
        class="btn ghost"
        style="margin-top: 0.5rem; font-size: 0.8rem"
        @click="conteoBilletesAbierto = !conteoBilletesAbierto"
      >
        <icon name="dollar" :size="14" :color="'var(--mut)'"></icon>
        {{ conteoBilletesAbierto ? 'Ocultar' : 'Mostrar' }} conteo por billetes
      </button>
      <CalculadoraBilletes
        v-if="conteoBilletesAbierto"
        v-model="billetesArqueo"
        style="margin-top: 0.5rem"
        @cambio="alContarBilletes"
      />
      <div v-if="arqueoDiff !== null" class="row" style="margin-top: 0.4rem">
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
        class="btn pri"
        style="margin-top: 0.5rem"
        @click="hacerArqueoUI"
        :disabled="guardandoArqueo || errorCargaInicio.length > 0"
      >
        {{ guardandoArqueo ? 'Registrando…' : 'Registrar arqueo' }}
      </button>
      <!-- H-E2 (lote r3): con la carga de inicio fallida el saldo del
           sistema es 0 o parcial y el arqueo queda bloqueado (el store
           también lo rechaza). -->
      <div v-if="errorCargaInicio.length > 0" class="texto-08" style="color: var(--bad-txt); margin-top: 0.4rem">
        La carga de datos falló: reintenta desde el aviso de arriba antes de arquear.
      </div>
      <div v-if="cajaStore.arqueosOrdenados.length" style="margin-top: 0.6rem">
        <h3 class="card-title" style="margin-top: 0"><icon name="list" :size="16"></icon> Últimos arqueos</h3>
        <div v-for="a in cajaStore.arqueosOrdenados.slice(0, 5)" :key="a.id" class="item">
          <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
            <div>
              <div class="det">{{ fmtFH(a.fecha) }} · sistema {{ fmt(a.cajaSistema) }}</div>
              <div class="det" style="font-size: 0.75rem">
                físico {{ fmt(a.cajaFisica) }}<span v-if="a.nota"> · {{ a.nota }}</span>
                <span v-if="a.billetes"> · contado por billetes</span>
              </div>
            </div>
            <b :class="Math.abs(n(a.faltanteSobrante)) < 0.01 ? 'pos' : 'neg'">{{
              Math.abs(n(a.faltanteSobrante)) < 0.01 ? '✓' : fmt(a.faltanteSobrante)
            }}</b>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title">
        <icon name="plus" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
        {{ socioForm.editId ? 'Editar' : 'Agregar' }} socio
      </h2>
      <!-- Oleada 2: con socios ya creados el formulario arranca
           colapsado (lo diario de Caja va primero); sin socios se
           muestra desplegado para crear el primero. -->
      <button
        v-if="socios.length && !socioForm.editId"
        class="btn ghost"
        :aria-expanded="socioFormAbierto"
        @click="socioFormAbierto = !socioFormAbierto"
      >
        {{ socioFormAbierto ? 'Ocultar formulario de socio' : 'Mostrar formulario de socio' }}
      </button>
      <template v-if="socioFormVisible">
        <label class="fld-label" for="socio-nombre">Nombre del socio</label>
        <input
          id="socio-nombre"
          v-model="socioForm.nombre"
          type="text"
          maxlength="80"
          placeholder="Nombre del socio"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <div class="grid2">
          <div>
            <label class="fld-label" for="socio-porcentaje">% de participación</label>
            <input
              id="socio-porcentaje"
              v-model="socioForm.porcentaje"
              type="number"
              inputmode="decimal"
              step="0.01"
              placeholder="% participación"
            />
          </div>
          <div>
            <label class="fld-label" for="socio-aporte">Aporte inicial</label>
            <input
              id="socio-aporte"
              v-model="socioForm.aporte"
              type="number"
              inputmode="decimal"
              step="0.01"
              placeholder="Aporte inicial"
              :disabled="!!socioForm.editId"
            />
          </div>
        </div>
        <!-- P19 (HITO 3): en edición el aporte inicial no se toca (es un
           hecho contable); el guard de guardarSocio sigue como red de
           seguridad por si el valor cambia por otro camino. -->
        <div v-if="socioForm.editId" class="info-box" style="margin-bottom: 0.5rem">
          El aporte inicial no se cambia; registra un aporte adicional
        </div>
        <div class="info-box" style="margin-bottom: 0.5rem">
          Suma actual: <b>{{ sumaPorcentajes }}%</b>
          <span v-if="Math.abs(sumaPorcentajes - 100) < 0.01"> ✓ Correcto</span>
          <span v-else style="color: var(--warn-txt)"> (debe sumar 100%)</span>
        </div>
        <button class="btn pri" @click="guardarSocio()">
          {{ socioForm.editId ? 'Actualizar' : 'Agregar socio' }}
        </button>
        <button v-if="socioForm.editId" class="btn ghost" @click="resetSocio()">Cancelar</button>
      </template>
    </div>
    <div class="card">
      <h2 class="card-title">
        <icon name="users" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Socios
      </h2>
      <!-- P18 (HITO 3): búsqueda de socios por nombre. -->
      <input
        v-model="busqSocios"
        type="search"
        placeholder="Buscar socio por nombre"
        aria-label="Buscar socio por nombre"
        autocorrect="off"
        autocapitalize="off"
        style="margin-bottom: 0.6rem"
      />
      <div v-if="socios.length === 0" class="empty">
        Sin socios registrados. Agrega el primero con el formulario de socio.
      </div>
      <div v-else-if="sociosFiltrados.length === 0" class="empty">Sin socios que coincidan con la búsqueda</div>
      <div v-for="s in sociosMostrados" :key="s.id" class="item" :id="'ref-' + s.id">
        <div class="info">
          <div class="nm">{{ s.nombre }}</div>
          <div class="det">
            {{ n(s.porcentaje).toFixed(2) }}% · Aporte inicial {{ fmt(s.aporte) }} · Aportes extra
            {{ fmt(totalAportesSocio(s.id)) }} · Recibido {{ fmt(totalPorSocio(s.id)) }}
          </div>
        </div>
        <div class="act-btns">
          <button class="icon-btn" @click="editarSocio(s.id)" :aria-label="'Editar socio ' + s.nombre">
            <icon name="edit" :size="15" :color="'var(--txt)'"></icon>
          </button>
          <button class="icon-btn bad" @click="eliminarSocio(s.id)" :aria-label="'Eliminar socio ' + s.nombre">
            <icon name="trash" :size="15" color="var(--bad-d)"></icon>
          </button>
        </div>
      </div>
      <div v-if="sociosHayMas" class="hist-mas">
        <button class="link-btn" @click="pagSocios.mostrarMas()">
          {{ pagSocios.etiquetaMostrarMas(sociosRestantes) }}
        </button>
      </div>
    </div>
    <div class="card">
      <h2 class="card-title">
        <icon name="dollar" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Movimientos de
        dinero
      </h2>
      <div class="texto-08" style="color: var(--mut); margin-bottom: 0.7rem">
        Disponible para retiro: <b class="pos">{{ fmt(capitalStore.gananciaDisponible) }}</b>
        <!-- P1 (HITO 3): desglose cobrada vs. por cobrar. Para períodos
             cerrados vale el `porCobrar` guardado en el cierre; para el
             período actual, el total vivo de fiados del período. -->
        <span style="display: block; font-size: 0.75rem; margin-top: 0.15rem">
          Cobrada {{ fmt(gananciaCobrada) }} · Por cobrar {{ fmt(porCobrarDisponible) }}
        </span>
      </div>

      <div class="sheet-group" style="margin-top: 0">Repartir ganancia entre socios</div>
      <label class="fld-label" for="reparto-monto">Monto a repartir</label>
      <input
        id="reparto-monto"
        v-model="repartoForm.monto"
        type="number"
        inputmode="decimal"
        step="0.01"
        placeholder="Monto a repartir"
      />
      <label class="fld-label" for="reparto-concepto">Concepto</label>
      <input
        id="reparto-concepto"
        v-model="repartoForm.concepto"
        type="text"
        maxlength="120"
        placeholder="Concepto (ej: Reparto mensual)"
        autocorrect="on"
        autocapitalize="sentences"
      />
      <div v-if="repartoPreview.length" class="info-box" style="margin-bottom: 0.5rem">
        <div
          v-for="p in repartoPreview"
          :key="p.socio.id"
          style="display: flex; justify-content: space-between; padding: 0.15rem 0"
        >
          <span>{{ p.socio.nombre }} ({{ n(p.socio.porcentaje).toFixed(2) }}%)</span>
          <b>{{ fmt(p.monto) }}</b>
        </div>
        <div
          style="
            display: flex;
            justify-content: space-between;
            padding: 0.15rem 0;
            border-top: 1px solid var(--brd);
            margin-top: 0.2rem;
          "
        >
          <span>Total a repartir</span>
          <b>{{ fmt(repartoPreviewTotal) }}</b>
        </div>
      </div>
      <button class="btn ok" @click="repartirGanancia()">Repartir</button>

      <div class="sheet-group" style="margin-top: 1rem">Otros movimientos</div>
      <div class="grid2">
        <button class="btn bad" style="margin: 0" @click="ui.retiroAbierto = true">
          <icon name="dollar" :size="16" color="#fff"></icon> Retirar
        </button>
        <button class="btn ok" style="margin: 0" @click="ui.aporteAbierto = true">
          <icon name="plus" :size="16" color="#fff"></icon> Aportar
        </button>
      </div>

      <div class="info-box" style="margin-top: 0.75rem; margin-bottom: 0; font-size: 0.75rem; line-height: 1.6">
        <b>Repartir:</b> divide la ganancia entre socios según su %.<br />
        <b>Retirar:</b> saca dinero para ti sin repartir.<br />
        <b>Aportar:</b> mete dinero extra a la tienda.
      </div>
    </div>

    <div v-if="aportesSinSocio.length" class="card" style="border: 2px solid var(--warn)">
      <h2 class="card-title"><icon name="alert" :size="18" :color="'var(--warn-txt)'"></icon> Aportes sin asignar</h2>
      <div class="info-box" style="background: rgb(217 119 6 / 10%); color: var(--warn-txt)">
        Tienes <b>{{ aportesSinSocio.length }}</b> {{ plural(aportesSinSocio.length, 'aporte') }} por
        <b>{{ fmt(aportesSinSocioTotal) }}</b> que no están asignados a ningún socio (son de antes de crear el módulo de
        socios).
      </div>
      <!-- W5 (2026-12-09): sin socios el desplegable «Elegir socio…» era
           un control muerto (solo tenía esa opción y el botón siempre
           fallaba con «Elige un socio primero»). Sin socios no se muestra
           el desplegable: el aporte queda como capital general (sin socio)
           y la asignación aparece sola cuando se cree el primer socio. -->
      <template v-if="sociosActivos.length">
        <label class="fld-label" for="migrar-socio">Socio al que se asignan los aportes</label>
        <select id="migrar-socio" v-model="migrarSocioId">
          <option value="">Elegir socio...</option>
          <option v-for="s in sociosActivos" :key="s.id" :value="s.id">{{ s.nombre }}</option>
        </select>
        <button class="btn warn" @click="asignarAportesViejos()">Asignar a este socio</button>
      </template>
      <p v-else class="muted" style="font-size: 0.8rem; margin-top: 0.4rem">
        No hay socios todavía: estos aportes quedan como capital general (sin socio). Cuando crees el primer socio en
        esta misma pantalla, podrás asignarlos desde aquí.
      </p>
    </div>

    <!-- Cerrar día (Lote A10, diseño §7.4 + R8 revisión final): UN solo
         asistente «Cerrar el día» (pedir → revisar → arquear → cerrar)
         en vez de dos tarjetas separadas. Las reglas NO cambian: se
         piden los cambios pendientes, se decide con lo que hay (las
         ventas tardías caen en el período siguiente) y el cierre del
         período sigue pidiendo su confirmación. W5: sin empleados
         activos los pasos de pedir/revisar se saltan (no hay a quién
         pedir nada) y quedan solo arquear → cerrar. -->
    <div class="card">
      <h2 class="card-title">
        <icon name="calendar" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Cerrar el día
      </h2>
      <p v-if="sinEmpleadosActivos" class="muted" style="font-size: 0.8rem">
        <template v-if="CUENTAS_EMPLEADOS_ACTIVO">
          No hay empleados: no hay cambios pendientes que pedir a nadie. Arquea la caja y cierra el período
          directamente.
        </template>
        <template v-else>Arquea la caja y cierra el período directamente.</template>
      </p>
      <p v-else class="muted" style="font-size: 0.8rem">
        Antes de cerrar el período: pide a cada teléfono de empleado sus cambios pendientes y revisa lo que vendió hoy
        cada uno. Si a alguien le falta algo, decides si esperar o cerrar con lo que hay (lo que llegue tarde cae en el
        período siguiente).
      </p>

      <!-- Paso 1: pedir (solo con empleados: sin ellos no hay a quién pedir nada, W5). -->
      <template v-if="!sinEmpleadosActivos">
        <h3 class="card-title" style="font-size: 0.9rem; margin-top: 0.6rem">1 · Pedir cambios pendientes</h3>
        <button class="btn pri" @click="pedirPendientesCierre()" :disabled="pidiendoPendientes">
          {{ pidiendoPendientes ? 'Pidiendo…' : 'Pedir cambios pendientes' }}
        </button>
      </template>

      <!-- Paso 2: revisar (solo con empleados: el encabezado siempre se
           ve: el resumen aparece al pedir los cambios pendientes). -->
      <template v-if="!sinEmpleadosActivos">
        <h3 class="card-title" style="font-size: 0.9rem; margin-top: 0.6rem">2 · Revisar lo de hoy</h3>
        <div v-if="resumenCierre" style="margin-top: 0.6rem">
          <div class="det" style="margin-bottom: 0.4rem">
            Hoy: {{ resumenCierre.totalVentasHoy }} {{ plural(resumenCierre.totalVentasHoy, 'venta') }} de empleados por
            {{ fmt(resumenCierre.totalEfectivoHoy) }} en efectivo.
          </div>
          <div v-if="resumenCierre.filas.length === 0" class="empty">No hay empleados activos.</div>
          <div v-for="f in resumenCierre.filas" :key="f.empleadoId" class="item">
            <div class="info" style="flex: 1">
              <div class="nm">{{ f.nombre }}</div>
              <div class="det">
                {{ f.ventasHoy }} {{ plural(f.ventasHoy, 'venta') }} hoy · efectivo {{ fmt(f.efectivoHoy) }} ·
                {{ f.conectadoLocal ? 'en red local' : 'sin contacto local' }}
                <span v-if="f.pendientes !== null"> · {{ f.pendientes }} sin sincronizar</span>
              </div>
              <div v-if="f.estado !== 'al-dia'" class="det" style="color: var(--warn-txt)">
                {{ textoFaltaEmpleado(f) }}
              </div>
            </div>
            <span v-if="f.estado === 'al-dia'" class="badge badge-ok">Al día</span>
            <span v-else-if="f.estado === 'pendiente'" class="badge badge-warn">Pendiente</span>
            <span v-else class="badge badge-warn">Sin contacto</span>
          </div>
          <div v-if="resumenCierre.faltan.length > 0" style="margin-top: 0.5rem">
            <p class="muted" style="font-size: 0.8rem">
              Falta algo: puedes esperar a que llegue (vuelve a pedir) o cerrar con lo que hay. Las ventas que lleguen
              tarde caen en el período siguiente.
            </p>
          </div>
          <div v-else style="margin-top: 0.5rem">
            <p class="muted" style="font-size: 0.8rem">Todos al día: haz el arqueo y cierra el período.</p>
          </div>
        </div>
        <p v-else class="muted" style="font-size: 0.8rem; margin-top: 0.6rem">
          Aún no pediste los cambios: pulsa «Pedir cambios pendientes» arriba para ver lo que vendió hoy cada empleado.
        </p>
      </template>

      <!-- Paso 3 (2 sin empleados): arquear -->
      <h3 class="card-title" style="font-size: 0.9rem; margin-top: 0.6rem">
        {{ sinEmpleadosActivos ? '1' : '3' }} · Arquear la caja
      </h3>
      <div style="display: flex; gap: 0.4rem; flex-wrap: wrap">
        <button
          v-if="resumenCierre && resumenCierre.faltan.length > 0"
          class="btn ghost btn-inline"
          @click="pedirPendientesCierre()"
          :disabled="pidiendoPendientes"
        >
          Volver a pedir
        </button>
        <button class="btn pri btn-inline" @click="irAArqueo">
          {{ resumenCierre && resumenCierre.faltan.length > 0 ? 'Arqueo y cierre con lo que hay' : 'Ir al arqueo' }}
        </button>
      </div>

      <!-- Paso 4 (3 sin empleados): cerrar el período -->
      <h3 class="card-title" style="font-size: 0.9rem; margin-top: 0.8rem">
        {{ sinEmpleadosActivos ? '2' : '4' }} · Cerrar el período
      </h3>
      <div
        v-if="cfg.turnosActivos && turnosStore.turnoAbierto"
        class="info-box"
        style="margin-bottom: 0.6rem; background: rgb(245 158 11 / 12%); border-color: var(--warn)"
      >
        Hay un turno abierto ({{ turnosStore.turnoAbierto.vendedor || 'sin nombre' }}): ciérralo antes para que su
        cuadre quede en el historial del período.
      </div>
      <div class="info-box" style="margin-bottom: 0.6rem">
        Al cerrar, los contadores del inicio se reinician. El historial se conserva y la ganancia se acumula.
      </div>
      <div class="texto-08" style="color: var(--mut); margin-bottom: 0.5rem">
        Período actual: desde {{ fmtFecha(cfg.periodoInicio) }}
      </div>
      <div class="grid2" style="margin-bottom: 0.5rem">
        <div>
          <span class="det">Ventas</span>
          <div style="font-weight: 800">{{ fmt(ventasStore.ventasPeriodo) }}</div>
        </div>
        <div>
          <span class="det">Compras</span>
          <div style="font-weight: 800" class="neg">{{ fmt(cierresStore.comprasPeriodo) }}</div>
        </div>
      </div>
      <div style="font-size: 0.9rem; font-weight: 800; margin-bottom: 0.6rem">
        Ganancia:
        <span :class="gananciaNetaPeriodo >= 0 ? 'pos' : 'neg'">{{ fmt(cierresStore.gananciaNetaPeriodo) }}</span>
      </div>
      <button class="btn warn" @click="cerrarPeriodo()" :disabled="cerrandoPeriodo">
        <icon name="calendar" :size="16" color="#fff"></icon>
        {{ cerrandoPeriodo ? 'Cerrando…' : 'Cerrar período y empezar nuevo' }}
      </button>
    </div>

    <!-- Historial de Cierres (movido de Reportes en el HITO 3) -->
    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Historial de
        cierres
      </h2>
      <div v-if="cierres.length === 0" class="empty">Aún no hay cierres de período.</div>
      <div
        v-for="c in cierresStore.cierresOrdenados"
        :key="c.id"
        class="item"
        style="flex-direction: column; align-items: stretch; gap: 0.3rem"
      >
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem">
          <div class="nm">{{ c.periodo }}</div>
          <b :class="c.ganancia >= 0 ? 'pos' : 'neg'">{{ fmt(c.ganancia) }}</b>
        </div>
        <div class="det" style="font-size: 0.75rem">
          Cerrado {{ fmtFecha(c.fechaCierre || c.fecha || '') }}
          <span v-if="c.numVentas !== undefined">
            · {{ c.numVentas }} {{ plural(c.numVentas, 'venta') }} (sin anuladas)</span
          >
          <!-- M6 (HITO 3): la caja con la que se cerró el período. -->
          <span v-if="c.cajaFinal !== undefined"> · caja al cerrar: {{ fmt(c.cajaFinal) }}</span>
        </div>
        <div
          v-if="c.cogs !== undefined"
          style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.2rem; font-size: 0.75rem; margin-top: 0.2rem"
        >
          <div style="color: var(--mut)">
            Ventas: <b class="pos">{{ fmt(c.ventas) }}</b>
          </div>
          <div style="color: var(--mut)">
            COGS: <b class="neg">-{{ fmt(c.cogs) }}</b>
          </div>
          <div style="color: var(--mut)">
            Gastos: <b class="neg">-{{ fmt(c.gastos) }}</b>
          </div>
          <div style="color: var(--mut)">
            Mermas: <b class="neg">-{{ fmt(c.mermas) }}</b>
          </div>
        </div>
      </div>
    </div>

    <!-- HISTORIAL ÚNICO (HITO 3, P17): un solo historial cronológico
         con socios, aportes, retiros, repartos y gastos, con insignia
         de tipo, filtro por tipo y búsqueda (P18, patrón de Ventas:
         nombre + fecha + monto). Los retiros van con signo negativo
         (E12), como salida de caja. -->
    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'caja' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Historial de
        movimientos
      </h2>
      <input
        v-model="busqHistorial"
        type="search"
        placeholder="Buscar en el historial (nombre, fecha, monto)"
        aria-label="Buscar en el historial"
        autocorrect="off"
        autocapitalize="off"
        style="margin-bottom: 0.5rem"
      />
      <label class="fld-label" for="hist-tipo">Filtrar por tipo</label>
      <select id="hist-tipo" v-model="filtroTipo" style="margin-bottom: 0.6rem">
        <option>Todos</option>
        <option>Socio</option>
        <option>Aporte</option>
        <option>Retiro</option>
        <option>Reparto</option>
        <option>Gasto</option>
      </select>
      <div v-if="historialFiltrado.length === 0" class="empty">
        {{
          busqHistorial.trim() || filtroTipo !== 'Todos'
            ? 'Sin movimientos que coincidan con la búsqueda o el filtro.'
            : 'Aún no hay movimientos en caja.'
        }}
      </div>
      <div v-for="it in historialMostrado" :key="it.id" class="item" :id="'ref-' + it.refId">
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
          <b :class="it.signo === '-' ? 'neg' : 'pos'">{{ it.signo }}{{ fmt(it.monto) }}</b>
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
        </div>
      </div>
      <div v-if="histUnico.hayMas(historialFiltrado)" class="hist-mas">
        <button class="link-btn" @click="histUnico.mostrarMas()">
          {{ histUnico.etiquetaMostrarMas(histUnico.restantes(historialFiltrado)) }}
        </button>
      </div>
    </div>

    <!-- ==================== RETIRO MODAL ==================== -->
    <div v-if="ui.retiroAbierto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title"><icon name="dollar" :size="20"></icon> Retirar</div>
        <div class="grid2" style="margin-bottom: 0.5rem">
          <button
            class="btn"
            :class="retiroForm.tipo === 'ganancia' ? 'pri' : 'ghost'"
            style="margin: 0"
            @click="retiroForm.tipo = 'ganancia'"
          >
            Ganancia
          </button>
          <button
            class="btn"
            :class="retiroForm.tipo === 'capital' ? 'pri' : 'ghost'"
            style="margin: 0"
            @click="retiroForm.tipo = 'capital'"
          >
            Capital
          </button>
        </div>
        <div class="texto-08" style="color: var(--mut); margin-bottom: 0.5rem">
          <template v-if="retiroForm.tipo === 'capital'">
            Capital disponible: <b class="pos">{{ fmt(capitalStore.capitalDisponible) }}</b>
          </template>
          <template v-else>
            Ganancia disponible: <b class="pos">{{ fmt(capitalStore.gananciaDisponible) }}</b>
          </template>
        </div>
        <label class="fld-label" for="retiro-monto">Monto a retirar</label>
        <input
          id="retiro-monto"
          v-model="retiroForm.monto"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="Monto a retirar"
        />
        <label class="fld-label" for="retiro-concepto">Concepto (obligatorio)</label>
        <input
          id="retiro-concepto"
          v-model="retiroForm.concepto"
          type="text"
          placeholder="Concepto (obligatorio)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <label class="fld-label" for="retiro-socio">Socio (opcional)</label>
        <select id="retiro-socio" v-model="retiroForm.socioId">
          <option value="">Sin socio (no se atribuye a nadie)</option>
          <option v-for="s in sociosActivos" :key="s.id" :value="s.id">{{ s.nombre }}</option>
        </select>
        <div class="grid2">
          <button class="btn bad" @click="registrarRetiro">Retirar</button>
          <button class="btn ghost" @click="ui.retiroAbierto = false">Cancelar</button>
        </div>
      </div>
    </div>

    <!-- ==================== APORTE MODAL ==================== -->
    <div v-if="ui.aporteAbierto" class="modal no-print">
      <div class="modal-box">
        <div class="modal-title"><icon name="plus" :size="20"></icon> Aportar capital</div>
        <label class="fld-label" for="aporte-monto">Monto del aporte</label>
        <input
          id="aporte-monto"
          v-model="aporteForm.monto"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="Monto del aporte"
        />
        <label class="fld-label" for="aporte-nota">Nota (opcional)</label>
        <input
          id="aporte-nota"
          v-model="aporteForm.nota"
          type="text"
          placeholder="Nota (opcional)"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <label class="fld-label" for="aporte-socio">Socio</label>
        <select id="aporte-socio" v-model="aporteForm.socioId">
          <option value="">Sin asignar (capital general)</option>
          <option v-for="s in sociosActivos" :key="s.id" :value="s.id">{{ s.nombre }}</option>
        </select>
        <div class="grid2">
          <button class="btn ok" @click="registrarAporte">Registrar aporte</button>
          <button class="btn ghost" @click="ui.aporteAbierto = false">Cancelar</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useRoute } from 'vue-router';
import { n, m } from '../utils/numero';
import { fmt, fmtFH, fmtFecha } from '../utils/formato';
import { ordenarPorFecha } from '../utils/fecha';
import { genId } from '../utils/id';
import { P, clean } from '../utils/persistencia';
import { db } from '../db';
import { useCapitalStore, esAporteSinAsignar } from '../stores/useCapitalStore';
import { useSociosStore, calcularMontosReparto } from '../stores/useSociosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useCierresStore } from '../stores/useCierresStore';
import { useEquipoStore } from '../stores/useEquipoStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useTurnosStore } from '../stores/useTurnosStore';
import { useGastosStore } from '../stores/useGastosStore';
import { useFiadosStore } from '../stores/useFiadosStore';
import { recargarStores, recargarStoresRefs } from '../stores/recarga';
import { errorCargaInicio } from '../stores/cargaInicio';
import { useHistorial } from '../composables/useHistorial';
import { usePaginacion } from '../composables/usePaginacion';
import { textoFaltaEmpleado, type ResumenCierreDia } from '../services/cierreDia';
import { socioSchema, validar } from '../schemas/index';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { comportamientoScroll } from '../utils/navegacion';
import { plural } from '../utils/texto';
import MermaAjuste from '../components/MermaAjuste.vue';
import GastoForm from '../components/GastoForm.vue';
import SkeletonLoader from '../components/SkeletonLoader.vue';
import CalculadoraBilletes from '../components/CalculadoraBilletes.vue';
import { conteoVacio, limpiarConteo, type ConteoBilletes } from '../utils/billetes';

const configStore = useConfigStore();
const ui = useUIStore();
const capitalStore = useCapitalStore();
const sociosStore = useSociosStore();
const cajaStore = useCajaStore();
const cierresStore = useCierresStore();
const equipoStore = useEquipoStore();
const ventasStore = useVentasStore();
const turnosStore = useTurnosStore();
const gastosStore = useGastosStore();
const fiadosStore = useFiadosStore();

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
// Oleada 2: formulario de socio colapsable (ver FORMULARIO DE SOCIO).
const socioForm = ref({ editId: '', nombre: '', porcentaje: '', aporte: '' });
const socioFormAbierto = ref(true);
const mermaAbierta = ref(false);
const gastoAbierto = ref(false);
const arqueoAbierto = ref(false);
const gastoFormRef = ref<InstanceType<typeof GastoForm> | null>(null);

// Carga perezosa (4.8): `distribuciones` no se carga al arrancar (solo esta
// vista la usa); el resto de tablas de capital sí vienen del arranque, pero
// se aseguran igual para que la vista no dependa del orden de carga.
const cargandoDistribuciones = ref(false);
onMounted(async () => {
  cargandoDistribuciones.value = true;
  try {
    await Promise.all([
      capitalStore.cargas.capital.asegurar(),
      capitalStore.cargas.retiros.asegurar(),
      sociosStore.cargas.socios.asegurar(),
      sociosStore.cargas.distribuciones.asegurar(),
      gastosStore.asegurarGastos(),
      cierresStore.asegurarCierres(),
      fiadosStore.asegurarFiados(),
      cajaStore.asegurarArqueos(),
      cajaStore.asegurarMovCaja(),
      ventasStore.asegurarVentas(),
      turnosStore.asegurarTurnos(),
      // W5: el asistente de cierre necesita saber si hay empleados
      // activos (sin ellos, los pasos 1-2 no tienen a quién pedir nada).
      equipoStore.cargaEquipo.asegurar(),
    ]);
  } finally {
    cargandoDistribuciones.value = false;
  }
  // Oleada 2: con socios ya creados, su formulario arranca colapsado.
  if (sociosStore.socios.length > 0 && !socioForm.value.editId) socioFormAbierto.value = false;
  if (abrirQuery === 'gasto') gastoAbierto.value = true;
  else if (abrirQuery === 'arqueo') arqueoAbierto.value = true;
  else if (abrirQuery === 'merma') mermaAbierta.value = true;
  if (abrirQuery) {
    await nextTick();
    document.getElementById('ref-' + abrirQuery)?.scrollIntoView({ behavior: comportamientoScroll(), block: 'center' });
  }
});

// ===== GETTERS =====
const socios = computed(() => sociosStore.socios);
const sociosActivos = computed(() => sociosStore.sociosActivos);
const sumaPorcentajes = computed(() => sociosStore.sumaPorcentajes);
const totalDistribuido = computed(() => sociosStore.totalDistribuido);

// P18 (HITO 3): búsqueda de socios por nombre.
const busqSocios = ref('');
const sociosFiltrados = computed(() => {
  const q = busqSocios.value.toLowerCase().trim();
  if (!q) return socios.value;
  return socios.value.filter((s) => (s.nombre || '').toLowerCase().includes(q));
});

// REN-P6: los socios también se paginan 20/pág + "Mostrar más" (mismo
// patrón que los historiales). Hoy son pocos, pero la lista crece con el
// negocio y antes no tenía límite. Las listas largas que citaba la
// revisión (`movPatrimonio`, `distribucionesOrdenadas` de la vieja
// SociosView) ya no existen como tales: el rediseño las fundió en el
// historial único de caja, que YA pagina con `histUnico` (20/pág +
// "Mostrar más" en `historialMostrado`).
const pagSocios = usePaginacion();
const sociosMostrados = computed(() => pagSocios.itemsMostrados(sociosFiltrados.value));
const sociosHayMas = computed(() => pagSocios.hayMas(sociosFiltrados.value));
const sociosRestantes = computed(() => pagSocios.restantes(sociosFiltrados.value));

// P1 (HITO 3): lo que aún deben los clientes, desglosado de la ganancia
// disponible. FIX-A (R1 E-NUEVO-3): es el total VIVO de fiados
// pendientes (totalPorCobrar), no la foto guardada en los cierres más
// los fiados del período actual. La foto quedaba obsoleta: un abono a
// un fiado de un período cerrado no bajaba la foto del cierre y el «por
// cobrar» no bajaba nunca. Los fiados saldados ya no son pendientes,
// así que el total vivo es exactamente lo que deben los clientes hoy.
const porCobrarDisponible = computed(() => fiadosStore.totalPorCobrar);
const gananciaCobrada = computed(() => m(Math.max(0, capitalStore.gananciaDisponible - porCobrarDisponible.value)));

function totalAportesSocio(sid: string) {
  return m(capitalStore.capital.filter((x) => x.socioId === sid).reduce((s, x) => s + n(x.monto), 0));
}

function totalPorSocio(sid: string) {
  // FIX-A (R1 P2): lo recibido por un socio son sus distribuciones MÁS
  // sus retiros individuales con socioId (antes los retiros no se
  // atribuían a nadie y no aparecían aquí).
  return m(
    sociosStore.distribuciones.filter((d) => d.socioId === sid).reduce((s, x) => s + n(x.monto), 0) +
      capitalStore.totalRetiradoPorSocio(sid)
  );
}

// Aportes sin socio (previos al modulo de socios). Los aportes
// conservados de socios eliminados NO entran aquí (lote C1/P4: ver
// esAporteSinAsignar en useCapitalStore).
const aportesSinSocio = computed(() => capitalStore.capital.filter((x) => esAporteSinAsignar(x)));
const aportesSinSocioTotal = computed(() => m(aportesSinSocio.value.reduce((s, x) => s + n(x.monto), 0)));
const migrarSocioId = ref('');

function asignarAportesViejos() {
  const sid = migrarSocioId.value;
  if (!sid) return toastMsg('Elige un socio primero', TOAST.BAD);
  const sinAsignar = aportesSinSocio.value;
  if (!sinAsignar.length) return toastMsg('No hay aportes sin asignar', TOAST.WARN);
  const socio = sociosStore.socios.find((x) => x.id === sid);
  if (!socio) return;
  const total = aportesSinSocioTotal.value;
  ui.confirmar({
    titulo: 'Asignar aportes',
    msg:
      'Asignar ' +
      sinAsignar.length +
      ' ' +
      plural(sinAsignar.length, 'aporte') +
      ' por ' +
      fmt(total) +
      ' a ' +
      socio.nombre +
      '?',
    onOk: async () => {
      try {
        const actualizados = sinAsignar.map((x) => ({ ...x, socioId: sid }));
        // Las entradas en `cambios` nacen en la misma transacción que las
        // filas (P1-1): sin `cambios` en el alcance, la asignación no viajaría.
        await db.transaction('rw', db.capital, db.cambios, () => db.capital.bulkPut(actualizados.map((x) => clean(x))));
        await recargarStores('capital');
        migrarSocioId.value = '';
        toastMsg(`Asignados ${actualizados.length} aportes`);
      } catch (e) {
        toastMsg('Error: ' + (e instanceof Error ? e.message : String(e)), TOAST.BAD);
      }
    },
  });
}

// ===== FORMULARIO DE SOCIO (local a la vista) =====
// Oleada 2: el formulario de socio es ocasional; si ya hay socios
// arranca colapsado (se decide tras la carga de onMounted) y lo
// diario (merma/gastos/arqueo) va primero en la pantalla. Sin socios
// se muestra para crear el primero; al editar un socio se abre solo.
// (socioForm/socioFormAbierto se declaran arriba, junto a los demás
// formularios plegables, porque onMounted los lee.)
const socioFormVisible = computed(() => socioFormAbierto.value || !!socioForm.value.editId);

function resetSocio() {
  socioForm.value = { editId: '', nombre: '', porcentaje: '', aporte: '' };
}

async function guardarSocio() {
  const f = socioForm.value;
  // C-P4 (lote r15): la validación de campos vive en socioSchema: la
  // vista ya no valida a mano (nombre, porcentaje 0-100, aporte finito
  // >= 0). Quedan aquí las reglas de negocio: duplicado, suma <= 100%
  // y aporte inicial inmutable en edición.
  const v = validar(socioSchema, { nombre: f.nombre, porcentaje: f.porcentaje, aporte: f.aporte });
  if (!v.ok) return toastMsg(v.error, TOAST.BAD);
  const nombre = v.data.nombre;
  const pct = v.data.porcentaje;
  const aporte = v.data.aporte;
  const dup = sociosStore.socios.find(
    (x) => (x.nombre || '').toLowerCase() === nombre.toLowerCase() && x.id !== f.editId
  );
  if (dup) return toastMsg('Ya existe ese socio', TOAST.BAD);
  // P19 (HITO 3): la suma de porcentajes no puede superar 100% — ni al
  // crear ni al editar (el reparto ya exige exactamente 100% para
  // ejecutar; aquí se frena antes, al guardar el socio).
  const sumaTras = m(
    sociosStore.sociosActivos.filter((x) => x.id !== f.editId).reduce((s, x) => s + n(x.porcentaje), 0) + pct
  );
  if (sumaTras > 100.01)
    return toastMsg('Los porcentajes no pueden superar 100% (quedaría ' + sumaTras + '%)', TOAST.BAD);
  if (f.editId) {
    const o = sociosStore.socios.find((x) => x.id === f.editId);
    // El aporte inicial es un hecho contable (Caja↔Capital): editarlo movería
    // el saldo de caja sin que entre o salga un peso. Para ajustar capital
    // existe "Aporte adicional" (o un retiro de capital). El input está
    // deshabilitado en edición; esto es la red de seguridad.
    if (o && Math.abs(n(o.aporte) - aporte) > 0.009)
      return toastMsg(
        'El aporte inicial no se puede editar (afecta la caja). Registra un aporte adicional o elimina y crea el socio de nuevo.',
        TOAST.BAD
      );
    await P(db.socios, { ...o, nombre, porcentaje: pct, aporte });
    // El asiento del aporte inicial lleva el nombre del socio: al
    // renombrarlo hay que regenerarlo (mismo mecanismo que el alta).
    await recargarStoresRefs([{ tabla: 'socios', id: f.editId }], 'socios', 'asientos');
    toastMsg('Socio actualizado');
  } else {
    const nuevoId = genId('so');
    await P(db.socios, {
      id: nuevoId,
      nombre,
      porcentaje: pct,
      aporte,
      fecha: new Date().toISOString(),
      activo: true,
    });
    // E9 (parte 1): el aporte inicial es un asiento del libro diario
    // (Caja↔Capital); sin regenerar, el libro no lo veía hasta la
    // próxima regeneración completa.
    await recargarStoresRefs([{ tabla: 'socios', id: nuevoId }], 'socios', 'asientos');
    toastMsg('Socio agregado');
  }
  resetSocio();
}

function editarSocio(id: string) {
  const s = sociosStore.socios.find((x) => x.id === id);
  if (!s) return;
  socioForm.value = {
    editId: id,
    nombre: s.nombre,
    porcentaje: String(s.porcentaje || ''),
    aporte: String(s.aporte || ''),
  };
  socioFormAbierto.value = true;
  window.scrollTo(0, 0);
}

function eliminarSocio(id: string) {
  const s = sociosStore.socios.find((x) => x.id === id);
  if (!s) return;
  const aporte = n(s.aporte);
  ui.confirmar({
    titulo: 'Eliminar socio',
    msg:
      aporte > 0
        ? 'Eliminar a "' +
          s.nombre +
          '"? Su aporte de ' +
          fmt(aporte) +
          ' queda en el negocio como capital (la caja NO cambia). Las distribuciones previas se conservan.'
        : 'Eliminar a "' + s.nombre + '"? Las distribuciones previas se conservan.',
    onOk: async () => {
      try {
        // El store conserva el aporte como movimiento de capital (caja intacta)
        await sociosStore.eliminarSocio(id);
        toastMsg('Socio eliminado');
      } catch (e) {
        toastMsg('Error: ' + (e instanceof Error ? e.message : String(e)), TOAST.BAD);
      }
    },
  });
}

// ===== REPARTO DE GANANCIA =====
const repartoForm = ref({ monto: '', concepto: '' });

// P3 (HITO 3): el preview usa la misma regla que registrarReparto
// (calcularMontosReparto): el residuo del redondeo va al socio de
// mayor porcentaje y la suma del preview es exactamente el monto.
const repartoPreview = computed(() => {
  const monto = n(repartoForm.value.monto);
  if (!(monto > 0) || !sociosActivos.value.length) return [];
  return calcularMontosReparto(monto, sociosActivos.value).map((r) => ({
    socio: sociosActivos.value.find((s) => s.id === r.socioId) || sociosActivos.value[0],
    monto: r.monto,
  }));
});
const repartoPreviewTotal = computed(() => m(repartoPreview.value.reduce((s, p) => s + n(p.monto), 0)));

function repartirGanancia() {
  const monto = n(repartoForm.value.monto);
  const concepto = (repartoForm.value.concepto || '').trim() || 'Reparto de ganancia';
  // Pre-checks de UX contra el snapshot (feedback inmediato); la validación
  // autoritativa con datos FRESCOS vive en sociosStore.registrarReparto
  // DENTRO de la transacción (#16 red-team: otra pestaña podía editar
  // socios/retirar entre este check y la escritura)
  if (monto <= 0) return toastMsg('Monto inválido', TOAST.BAD);
  if (!sociosActivos.value.length) return toastMsg('Sin socios activos', TOAST.BAD);
  if (monto > capitalStore.gananciaDisponible + 0.01)
    return toastMsg('Máximo ' + fmt(capitalStore.gananciaDisponible), TOAST.BAD);
  if (Math.abs(sumaPorcentajes.value - 100) > 0.01)
    return toastMsg('Los porcentajes deben sumar 100% (actual: ' + sumaPorcentajes.value + '%)', TOAST.BAD);
  ui.pedirPin(async () => {
    try {
      await sociosStore.registrarReparto(monto, concepto);
      repartoForm.value = { monto: '', concepto: '' };
      toastMsg(`Repartido ${fmt(monto)}`);
    } catch (e) {
      toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
    }
  });
}

// ===== RETIRO / APORTE (formularios locales a la vista, C-P6 lote r15:
// antes vivían en useCapitalStore y los tests de stores arrastraban
// estado de UI; el store ahora recibe los valores como parámetros) =====
const retiroForm = ref({ monto: '', concepto: '', tipo: 'ganancia', socioId: '' });
const aporteForm = ref({ monto: '', nota: '', socioId: '' });

function registrarRetiro() {
  // Sacar dinero de la caja: mismo PIN que el reparto (antes el reparto lo
  // pedía y el retiro no — inconsistencia)
  ui.pedirPin(async () => {
    try {
      await capitalStore.registrarRetiro({ ...retiroForm.value, socioId: retiroForm.value.socioId || null });
      retiroForm.value = { monto: '', concepto: '', tipo: 'ganancia', socioId: '' };
      ui.retiroAbierto = false;
      toastMsg('Retiro registrado');
    } catch (e) {
      toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
    }
  });
}

async function registrarAporte() {
  try {
    await capitalStore.registrarAporte({ ...aporteForm.value });
    aporteForm.value = { monto: '', nota: '', socioId: '' };
    ui.aporteAbierto = false;
    toastMsg('Aporte registrado');
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  }
}

/** Editar un gasto desde el historial único: abre el formulario y lo precarga. */
async function editarGastoHistorial(id: string) {
  gastoAbierto.value = true;
  await nextTick();
  gastoFormRef.value?.editarGasto(id);
  document.getElementById('ref-gasto')?.scrollIntoView({ behavior: comportamientoScroll(), block: 'center' });
}

function eliminarGastoHistorial(id: string) {
  gastoFormRef.value?.eliminarGasto(id);
}

// ===== CIERRES (movido de Reportes en el HITO 3) =====
const cierres = computed(() => cierresStore.cierres);
const gananciaNetaPeriodo = computed(() => cierresStore.gananciaNetaPeriodo);

/**
 * Cierre de día (Lote A10, diseño §7.4 + R8 revisión final): pide a cada
 * empleado sus cambios pendientes y muestra el resumen por empleado. El
 * jefe decide si esperar o cerrar con lo que hay (las ventas tardías
 * caen en el período siguiente); el arqueo y el cierre del período son
 * los pasos 3 y 4 del mismo asistente «Cerrar el día» (1 y 2 sin
 * empleados activos, W5: los pasos de pedir/revisar se saltan).
 */
const resumenCierre = ref<ResumenCierreDia | null>(null);
const pidiendoPendientes = ref(false);

/**
 * W5 (2026-12-09): en modo local SIN empleados activos no hay a quién
 * pedirle cambios pendientes: los pasos 1-2 del asistente eran teatro
 * (el botón quedaba en «Pidiendo…» ~9 s y volvía sin decir nada, aunque
 * el paso 2 ya dijera «No hay empleados activos»). Con este flag la
 * vista salta esos pasos y va directo al arqueo y al cierre; con
 * empleados, el flujo no cambia. Solo presentación: la lógica de cierre
 * con empleados (`pedirPendientesCierre`) no se toca.
 */
// ADR-0015: con las cuentas desactivadas el cierre es siempre el de
// usuario único (arquear → cerrar), haya o no empleados creados antes.
const sinEmpleadosActivos = computed(() => !CUENTAS_EMPLEADOS_ACTIVO || equipoStore.empleadosActivos.length === 0);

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
    toastMsg(e instanceof Error ? e.message : 'No se pudo pedir los cambios pendientes', TOAST.BAD);
  } finally {
    pidiendoPendientes.value = false;
  }
}

/** Abre el arqueo y baja hasta él (paso 3 del cierre de día). */
function irAArqueo(): void {
  arqueoAbierto.value = true;
  void nextTick(() => {
    document.getElementById('ref-arqueo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

const cerrandoPeriodo = ref(false);

function cerrarPeriodo() {
  // Acción irreversible (reinicia contadores del período): confirmar como
  // el resto de operaciones destructivas de la app. M7 (lote C2): con un
  // turno abierto el diálogo lo dice explícito —ese «sí» ES la
  // confirmación que el store exige (turnoAbiertoConfirmado)— y sin
  // turno no se pasa el flag.
  const turnoAbierto = turnosStore.turnoAbierto;
  const msgTurno = turnoAbierto
    ? '\n\n⚠ Hay un turno abierto (' +
      (turnoAbierto.vendedor || 'sin nombre') +
      '): su cuadre quedará fuera del historial de este período. Ciérralo primero si quieres que entre.'
    : '';
  ui.confirmar({
    titulo: 'Cerrar período',
    msg:
      'Se acumulará la ganancia del período y los contadores empezarán de cero. El historial se conserva. ¿Continuar?' +
      msgTurno,
    onOk: async () => {
      if (cerrandoPeriodo.value) return;
      cerrandoPeriodo.value = true;
      try {
        await cierresStore.cerrarPeriodo({ turnoAbiertoConfirmado: !!turnoAbierto });
      } catch (e) {
        toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
      } finally {
        cerrandoPeriodo.value = false;
      }
    },
  });
}

// ===== ARQUEO DE CAJA (movido de Reportes en el HITO 3) =====
const arqueoForm = ref({ fisico: '', nota: '' });
const guardandoArqueo = ref(false);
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
  const f = n(arqueoForm.value.fisico);
  if (arqueoForm.value.fisico.trim() === '' || isNaN(f)) return null;
  return m(f - cajaStore.saldoCaja);
});

function hacerArqueoUI() {
  const f = n(arqueoForm.value.fisico);
  if (arqueoForm.value.fisico.trim() === '' || isNaN(f) || !isFinite(f) || f < 0) {
    return toastMsg('Ingresa el efectivo contado', TOAST.BAD);
  }
  const diff = m(f - cajaStore.saldoCaja);
  const msg =
    Math.abs(diff) < 0.01
      ? 'El conteo cuadra con el saldo del sistema (' + fmt(cajaStore.saldoCaja) + ').'
      : diff > 0
        ? 'El conteo SOBRA ' + fmt(diff) + ' respecto al sistema. Se registrará como ingreso.'
        : 'El conteo FALTA ' + fmt(Math.abs(diff)) + ' respecto al sistema. Se registrará como egreso.';
  ui.confirmar({
    titulo: 'Registrar arqueo',
    msg: msg + '\n\n¿Confirmar?',
    onOk: async () => {
      if (guardandoArqueo.value) return;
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
        toastMsg('Arqueo registrado');
      } catch (e) {
        toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
      } finally {
        guardandoArqueo.value = false;
      }
    },
  });
}

// ===== HISTORIAL ÚNICO (HITO 3, P17/P18/E12) =====
type TipoHistorial = 'Socio' | 'Aporte' | 'Retiro' | 'Reparto' | 'Gasto';
interface ItemHistorial {
  id: string;
  tipo: TipoHistorial;
  fecha: string;
  titulo: string;
  detalle: string;
  monto: number;
  signo: '+' | '-';
  gastoId?: string;
  refId: string;
}

const busqHistorial = ref('');
const filtroTipo = ref('Todos');

const historialUnico = computed<ItemHistorial[]>(() => {
  const items: ItemHistorial[] = [];
  for (const s of sociosStore.socios) {
    items.push({
      id: 'socio-' + s.id,
      tipo: 'Socio',
      fecha: s.fecha || '',
      titulo: s.nombre || 'Socio',
      detalle: 'Socio agregado · aporte inicial',
      monto: n(s.aporte),
      signo: '+',
      refId: s.id,
    });
  }
  for (const x of capitalStore.capital) {
    const socio = x.socioId ? sociosStore.socios.find((s) => s.id === x.socioId) : undefined;
    items.push({
      id: 'aporte-' + x.id,
      tipo: 'Aporte',
      fecha: x.fecha,
      titulo: 'Aporte' + (socio ? ' · ' + socio.nombre : ''),
      detalle: x.nota || 'Aporte de capital',
      monto: n(x.monto),
      signo: '+',
      refId: x.id,
    });
  }
  for (const r of capitalStore.retiros) {
    items.push({
      id: 'retiro-' + r.id,
      tipo: 'Retiro',
      fecha: r.fecha,
      titulo: 'Retiro' + (r.tipoRetiro === 'capital' ? ' (capital)' : ' (ganancia)'),
      detalle: r.concepto || '',
      monto: n(r.monto),
      // E12: el retiro es una salida: signo negativo, no ingreso positivo.
      signo: '-',
      refId: r.id,
    });
  }
  for (const d of sociosStore.distribuciones) {
    items.push({
      id: 'reparto-' + d.id,
      tipo: 'Reparto',
      fecha: d.fecha,
      titulo: d.socioNombre || 'Socio',
      detalle: 'Reparto · ' + (d.concepto || ''),
      monto: n(d.monto),
      signo: '+',
      refId: d.id,
    });
  }
  for (const g of gastosStore.gastos) {
    items.push({
      id: 'gasto-' + g.id,
      tipo: 'Gasto',
      fecha: g.fecha,
      titulo: (g.categoria || 'Gasto') + ' · ' + (g.concepto || ''),
      detalle: (g.saleDeCaja ? 'Caja' : 'Fuera de caja') + (g.nota ? ' · ' + g.nota : ''),
      monto: n(g.monto),
      signo: '-',
      gastoId: g.id,
      refId: g.id,
    });
  }
  return ordenarPorFecha(items, (a) => a.fecha);
});

const historialFiltrado = computed(() => {
  const q = busqHistorial.value.toLowerCase().trim();
  return historialUnico.value.filter((it) => {
    if (filtroTipo.value !== 'Todos' && it.tipo !== filtroTipo.value) return false;
    if (!q) return true;
    // Patrón de Ventas: nombre + fecha + monto.
    const texto = (
      it.titulo +
      ' ' +
      it.detalle +
      ' ' +
      (it.fecha ? fmtFH(it.fecha) : '') +
      ' ' +
      fmt(it.monto) +
      ' ' +
      String(it.monto)
    ).toLowerCase();
    return texto.includes(q);
  });
});

const histUnico = useHistorial(() => historialFiltrado.value);
const historialMostrado = computed(() => histUnico.itemsMostrados(historialFiltrado.value));
</script>
