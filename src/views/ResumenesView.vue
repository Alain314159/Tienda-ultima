<template>
  <section v-if="sec === 'resumenes'" class="fade-up">
    <h1 class="view-title">Resúmenes</h1>
    <!-- SELECTOR DE PERÍODO + CUADRE POR PERÍODO -->
    <div class="card" id="ref-cuadre">
      <h2 class="card-title">
        <icon name="file" :size="18" :color="sec === 'resumenes' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Cuadre por
        período
      </h2>
      <div class="grid2">
        <div>
          <label class="fld-label" for="res-inicio">Desde</label>
          <input
            id="res-inicio"
            v-model="rep.fechaInicio"
            type="date"
            @input="
              rep.isoInicio = null;
              rep.isoFin = null;
              rep.periodoActivo = null;
            "
            @change="regenerarCuadre()"
          />
        </div>
        <div>
          <label class="fld-label" for="res-fin">Hasta</label>
          <input
            id="res-fin"
            v-model="rep.fechaFin"
            type="date"
            @input="
              rep.isoInicio = null;
              rep.isoFin = null;
              rep.periodoActivo = null;
            "
            @change="regenerarCuadre()"
          />
        </div>
      </div>
      <div style="display: grid; grid-template-columns: repeat(5, 1fr); gap: 0.35rem; margin-bottom: 0.5rem">
        <button
          class="btn"
          :class="rep.periodoActivo === 'hoy' ? 'pri' : 'ghost'"
          style="margin: 0; min-height: 2.75rem; padding: 0.8rem 0.2rem; font-size: 0.75rem"
          @click="setHoy()"
        >
          Hoy
        </button>
        <button
          class="btn"
          :class="rep.periodoActivo === 'semana' ? 'pri' : 'ghost'"
          style="margin: 0; min-height: 2.75rem; padding: 0.8rem 0.2rem; font-size: 0.75rem"
          @click="setSemana()"
        >
          7d
        </button>
        <button
          class="btn"
          :class="rep.periodoActivo === 'mes' ? 'pri' : 'ghost'"
          style="margin: 0; min-height: 2.75rem; padding: 0.8rem 0.2rem; font-size: 0.75rem"
          @click="setMesActual()"
        >
          Mes
        </button>
        <button
          class="btn"
          :class="rep.periodoActivo === 'mes-ant' ? 'pri' : 'ghost'"
          style="margin: 0; min-height: 2.75rem; padding: 0.8rem 0.2rem; font-size: 0.75rem"
          @click="setMesAnterior()"
        >
          Mes ant
        </button>
        <button
          class="btn"
          :class="rep.periodoActivo === 'anio' ? 'pri' : 'ghost'"
          style="margin: 0; min-height: 2.75rem; padding: 0.8rem 0.2rem; font-size: 0.75rem"
          @click="setAnio()"
        >
          Año
        </button>
      </div>
      <button
        class="btn"
        :class="rep.periodoActivo === 'actual' ? 'pri' : 'ghost'"
        style="margin-bottom: 0.5rem; min-height: 2.75rem; font-size: 0.78rem"
        @click="setPeriodoActual()"
      >
        Período actual desde {{ fmtFecha(cfg.periodoInicio) }}
      </button>
      <div v-if="cierresOrdenados.length" style="margin-bottom: 0.7rem">
        <div class="det" style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.35rem">
          Periodos cerrados anteriores:
        </div>
        <div style="display: flex; flex-wrap: wrap; gap: 0.4rem">
          <button
            v-for="c in cierresOrdenados.slice(0, 6)"
            :key="c.id"
            class="btn"
            :class="rep.periodoActivo === c.id ? 'pri' : 'ghost'"
            style="width: auto; min-height: 2.75rem; padding: 0.65rem 0.8rem; font-size: 0.75rem; margin: 0"
            @click="setPeriodoCierre(c)"
          >
            {{ c.periodo }}
          </button>
        </div>
      </div>
      <!-- R8 (revisión final): el botón manual era redundante: el cuadre
           se regenera solo al entrar y al cambiar de período (useCuadre).
           Sin botón manual. -->

      <!-- COSTO DE LO VENDIDO / GANANCIA, CON DESGLOSE -->
      <div v-if="rep.resultado" style="margin-top: 1rem">
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem">
          <button
            class="btn"
            :class="costoAbierto ? 'pri' : 'ghost'"
            style="min-height: 3.5rem; flex-direction: column; gap: 0.1rem"
            :aria-expanded="costoAbierto"
            @click="costoAbierto = !costoAbierto"
          >
            <span style="font-size: 0.75rem">Costo de lo vendido</span>
            <b style="font-size: 1rem">-{{ fmt(rep.resultado.cogs) }}</b>
          </button>
          <button
            class="btn"
            :class="gananciaAbierta ? 'pri' : 'ghost'"
            style="min-height: 3.5rem; flex-direction: column; gap: 0.1rem"
            :aria-expanded="gananciaAbierta"
            @click="gananciaAbierta = !gananciaAbierta"
          >
            <span style="font-size: 0.75rem">Ganancia</span>
            <b style="font-size: 1rem" :class="rep.resultado.neta >= 0 ? 'pos' : 'neg'">{{
              fmt(rep.resultado.neta)
            }}</b>
          </button>
        </div>
        <div
          v-if="porCobrarDelPeriodo !== null"
          class="det"
          style="font-size: 0.78rem; color: var(--mut); margin-top: 0.4rem"
        >
          De esta ganancia, {{ fmt(porCobrarDelPeriodo) }} aún por cobrar.
        </div>

        <!-- Selector del desglose: vale para el costo Y para la ganancia -->
        <div
          v-if="costoAbierto || gananciaAbierta"
          style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem; margin-top: 0.7rem"
          role="group"
          aria-label="Desglose por"
        >
          <button
            class="btn"
            :class="modoDesglose === 'ventas' ? 'pri' : 'ghost'"
            style="margin: 0; min-height: 2.75rem; font-size: 0.78rem"
            @click="modoDesglose = 'ventas'"
          >
            Por ventas
          </button>
          <button
            class="btn"
            :class="modoDesglose === 'productos' ? 'pri' : 'ghost'"
            style="margin: 0; min-height: 2.75rem; font-size: 0.78rem"
            @click="modoDesglose = 'productos'"
          >
            Por productos
          </button>
        </div>

        <!-- Desglose del COSTO -->
        <div v-if="costoAbierto" style="margin-top: 0.6rem">
          <h3 class="card-title" style="margin-top: 0">Costo de lo vendido</h3>
          <template v-if="modoDesglose === 'productos'">
            <div v-for="r in rep.resultado.cuadre" :key="'c-' + r.id" class="row">
              <span>{{ r.nombre }}</span>
              <b class="neg">-{{ fmt(r.costo) }}</b>
            </div>
            <div v-if="!rep.resultado.cuadre.length" class="empty">Sin ventas en el período</div>
          </template>
          <template v-else>
            <div v-for="v in ventasEnRango" :key="'cv-' + v.id" class="row">
              <span
                >{{ fmtFecha(v.fecha) }} · {{ v.items.filter((i) => !i.anulado).length }}
                {{ plural(v.items.filter((i) => !i.anulado).length, 'artículo') }}</span
              >
              <b class="neg">-{{ fmt(costoVenta(v)) }}</b>
            </div>
            <div v-if="!ventasEnRango.length" class="empty">Sin ventas en el período</div>
          </template>
        </div>

        <!-- Desglose de la GANANCIA -->
        <div v-if="gananciaAbierta" style="margin-top: 0.6rem">
          <h3 class="card-title" style="margin-top: 0">Ganancia</h3>
          <template v-if="modoDesglose === 'productos'">
            <div v-for="r in rep.resultado.cuadre" :key="'g-' + r.id" class="row">
              <span>{{ r.nombre }}</span>
              <b :class="r.ganancia >= 0 ? 'pos' : 'neg'">{{ fmt(r.ganancia) }}</b>
            </div>
            <div v-if="!rep.resultado.cuadre.length" class="empty">Sin ventas en el período</div>
          </template>
          <template v-else>
            <div v-for="v in ventasEnRango" :key="'gv-' + v.id" class="row">
              <span>{{ fmtFecha(v.fecha) }} · {{ fmt(v.total) }}</span>
              <b :class="gananciaVenta(v) >= 0 ? 'pos' : 'neg'">{{ fmt(gananciaVenta(v)) }}</b>
            </div>
            <div v-if="!ventasEnRango.length" class="empty">Sin ventas en el período</div>
          </template>
        </div>
      </div>

      <!-- Resumen del cuadre -->
      <div v-if="rep.resultado" style="margin-top: 0.8rem">
        <h3 class="card-title" style="margin-top: 0"><icon name="chart" :size="18"></icon> Resumen</h3>
        <div class="row">
          <span>Ingresos</span><b class="pos">{{ fmt(rep.resultado.ingresos) }}</b>
        </div>
        <div class="row">
          <span>Costos (COGS)</span><b class="neg">-{{ fmt(rep.resultado.cogs) }}</b>
        </div>
        <div class="row">
          <span>Ganancia bruta</span><b>{{ fmt(rep.resultado.bruta) }} ({{ rep.resultado.margenB }}%)</b>
        </div>
        <div class="row">
          <span>Mermas</span><b class="neg">-{{ fmt(rep.resultado.mermas) }}</b>
        </div>
        <div class="row">
          <span>Gastos operativos</span><b class="neg">-{{ fmt(rep.resultado.gastos) }}</b>
        </div>
        <div class="row" v-if="rep.resultado.sobrantes !== 0">
          <span>Sobrantes de inventario</span><b class="pos">+{{ fmt(rep.resultado.sobrantes) }}</b>
        </div>
        <div class="row" v-if="rep.resultado.ajustesArqueo !== 0">
          <span>Ajustes de arqueo</span
          ><b :class="rep.resultado.ajustesArqueo >= 0 ? 'pos' : 'neg'">{{
            (rep.resultado.ajustesArqueo >= 0 ? '+' : '-') + fmt(Math.abs(rep.resultado.ajustesArqueo))
          }}</b>
        </div>
        <div class="row total">
          <span>Ganancia neta</span>
          <span :class="rep.resultado.neta >= 0 ? 'pos' : 'neg'"
            >{{ fmt(rep.resultado.neta) }} ({{ rep.resultado.margenN }}%)</span
          >
        </div>
        <div class="det" style="font-size: 0.75rem; color: var(--mut); margin-top: 0.3rem">
          Ventas realizadas: {{ rep.resultado.numVentas }} (sin anuladas)
        </div>
      </div>

      <!-- Cuadre por producto: cerrado por defecto, se expande al tocarlo
           (orden de Alain 2026-12-07); filtro solo con movimiento -->
      <div v-if="rep.resultado && rep.resultado.cuadre" style="margin-top: 1rem">
        <button
          class="btn"
          :class="cuadreProductoAbierto ? 'pri' : 'ghost'"
          :aria-expanded="cuadreProductoAbierto"
          @click="cuadreProductoAbierto = !cuadreProductoAbierto"
        >
          <icon name="package" :size="16"></icon>
          {{ cuadreProductoAbierto ? 'Ocultar cuadre por producto' : 'Ver cuadre por producto' }}
        </button>
        <template v-if="cuadreProductoAbierto">
          <button
            class="btn"
            :class="soloConMovimiento ? 'pri' : 'ghost'"
            style="margin-top: 0.6rem; min-height: 2.5rem; font-size: 0.78rem"
            :aria-pressed="soloConMovimiento"
            @click="soloConMovimiento = !soloConMovimiento"
          >
            {{ soloConMovimiento ? '✓ Solo con movimiento' : 'Mostrar todos los productos' }}
          </button>
          <div v-if="!cuadreVisible.length" class="empty" style="margin-top: 0.6rem">
            {{ soloConMovimiento ? 'Sin productos con movimiento en el período.' : 'Sin productos en el período.' }}
          </div>
          <div
            v-for="r in cuadreVisible"
            :key="r.id"
            class="item"
            style="flex-direction: column; align-items: stretch; gap: 0.25rem"
          >
            <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
              <b>{{ r.nombre }}</b>
              <b :class="r.ganancia >= 0 ? 'pos' : 'neg'">{{ fmt(r.ganancia) }}</b>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.15rem 0.6rem; font-size: 0.78rem">
              <div style="color: var(--mut)">
                Compras: <b>{{ fmtCant(r.compras) }}</b> · costo c/u {{ fmt(r.costoCompra) }}
              </div>
              <div style="color: var(--mut)">
                Ventas: <b>{{ fmtCant(r.ventas) }}</b> · precio c/u {{ fmt(r.precioVenta) }}
              </div>
              <div style="color: var(--mut)">
                Ingresos: <b class="pos">{{ fmt(r.ingresos) }}</b>
              </div>
              <div style="color: var(--mut)">
                Costo: <b class="neg">{{ fmt(r.costo) }}</b>
              </div>
              <div style="color: var(--mut)">
                Stock actual: <b>{{ fmtCant(r.stockFinal) }}</b>
              </div>
              <div style="color: var(--mut)">
                Valor actual: <b>{{ fmt(r.valorInv) }}</b>
              </div>
            </div>
            <!-- Subfila de lote: línea larga con muchos datos; en un
                 contenedor flex no debe recortarse (2026-12-09, hallazgo
                 11: «stock 8 ($800.00» sin cerrar). min-width: 0 deja que
                 el ítem flex se estreche y overflow-wrap parte la línea
                 en vez de desbordarla. -->
            <div
              v-for="(sf, i) in r.subfilas"
              :key="r.id + '_' + i"
              class="det"
              style="font-size: 0.75rem; min-width: 0; overflow-wrap: anywhere; white-space: normal"
            >
              └ {{ sf.sinDesglose ? 'Sin desglose FIFO' : 'Lote ' + (i + 1) }} · {{ fmt(sf.costo)
              }}<span v-if="sf.precio !== null"> → {{ fmt(sf.precio) }}</span
              ><span v-else> · sin ventas</span>
              <span v-if="sf.cantVend"> · {{ fmtCant(sf.cantVend) }} vendidas</span>
              <span v-if="sf.ingresos"> · ingresos {{ fmt(sf.ingresos) }}</span>
              <span v-if="sf.costoVend"> · costo {{ fmt(sf.costoVend) }}</span>
              <span v-if="sf.ganancia"> · ganancia {{ fmt(sf.ganancia) }}</span>
              <span> · stock {{ fmtCant(sf.stockActual) }} ({{ fmt(sf.valorActual) }})</span>
            </div>
          </div>
          <div class="row total" style="margin-top: 0.4rem">
            <span>TOTAL</span>
            <span :class="rep.resultado.totales.ganancia >= 0 ? 'pos' : 'neg'">{{
              fmt(rep.resultado.totales.ganancia)
            }}</span>
          </div>
          <div class="det" style="font-size: 0.75rem; color: var(--mut)">
            Ingresos {{ fmt(rep.resultado.totales.ingresos) }} · Costo {{ fmt(rep.resultado.totales.costo) }} · Compras
            {{ fmtCant(rep.resultado.totales.compras) }} · Ventas
            {{ fmtCant(rep.resultado.totales.ventas) }}
            <span v-if="!rep.resultado.esHistorico">
              · Stock {{ fmtCant(rep.resultado.totales.stockFinal) }} · Valor
              {{ fmt(rep.resultado.totales.valorInv) }}</span
            >
          </div>
          <div v-if="rep.resultado.esHistorico" class="det" style="font-size: 0.75rem; margin-top: 0.4rem">
            Stock actual (no del período): el stock y el valor por producto son los de hoy, no los del período.
            <span v-if="rep.resultado.valorInventarioCierre !== null">
              El valor del inventario del total es el guardado en el cierre ({{
                fmt(rep.resultado.valorInventarioCierre)
              }}).
            </span>
            <span v-else>En los totales no se incluyen.</span>
          </div>

          <!-- Botón PDF -->
          <button class="btn ok" style="margin-top: 0.8rem" @click="generarPDFCuadre()" :disabled="generandoPDF">
            <icon name="file" :size="16" color="#fff"></icon>
            {{ generandoPDF ? 'Generando PDF…' : 'Exportar PDF' }}
          </button>
        </template>

        <!-- Reparto entre socios -->
        <div v-if="sociosActivos.length" style="margin-top: 1.2rem">
          <h3 class="card-title"><icon name="users" :size="18"></icon> Reparto entre socios (del período elegido)</h3>
          <div class="info-box" style="margin-bottom: 0.5rem">
            Si se repartiera toda la ganancia neta… Ganancia neta del período elegido:
            <b>{{ fmt(rep.resultado.neta) }}</b>
          </div>
          <div v-for="s in sociosActivos" :key="s.id" class="row">
            <span>{{ s.nombre }} ({{ n(s.porcentaje).toFixed(2) }}%)</span>
            <b :class="(rep.resultado.neta * n(s.porcentaje)) / 100 >= 0 ? 'pos' : 'neg'">
              {{ fmt((rep.resultado.neta * n(s.porcentaje)) / 100) }}
            </b>
          </div>
        </div>
      </div>
    </div>

    <!-- COMPARAR DOS PERÍODOS LADO A LADO (oleada 2): dos rangos
         elegidos a mano o con los atajos; mismas definiciones que el
         cuadre (totalesRango de useCuadre). -->
    <div class="card">
      <h2 class="card-title">
        <icon name="chart" :size="18" :color="sec === 'resumenes' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Comparar
        dos períodos
      </h2>
      <div class="det" style="font-size: 0.78rem; color: var(--mut); margin-bottom: 0.6rem">
        Elige el período A y el período B (atajo o fechas a mano) y mira ventas, costo, ganancia y gastos uno junto al
        otro, con la diferencia de A contra B.
      </div>
      <div class="grid2">
        <div>
          <label class="fld-label" for="cmp-a-atajo">Período A</label>
          <select id="cmp-a-atajo" v-model="cmpA.atajo" @change="aplicarAtajoComparacion(cmpA)">
            <option value="hoy">Hoy</option>
            <option value="semana">Últimos 7 días</option>
            <option value="mes">Mes actual</option>
            <option value="mes-ant">Mes anterior</option>
            <option value="anio">Año actual</option>
            <option value="manual">Fechas a mano</option>
          </select>
          <label class="fld-label" for="cmp-a-inicio">A desde</label>
          <input id="cmp-a-inicio" v-model="cmpA.inicio" type="date" @input="cmpA.atajo = 'manual'" />
          <label class="fld-label" for="cmp-a-fin">A hasta</label>
          <input id="cmp-a-fin" v-model="cmpA.fin" type="date" @input="cmpA.atajo = 'manual'" />
        </div>
        <div>
          <label class="fld-label" for="cmp-b-atajo">Período B</label>
          <select id="cmp-b-atajo" v-model="cmpB.atajo" @change="aplicarAtajoComparacion(cmpB)">
            <option value="hoy">Hoy</option>
            <option value="semana">Últimos 7 días</option>
            <option value="mes">Mes actual</option>
            <option value="mes-ant">Mes anterior</option>
            <option value="anio">Año actual</option>
            <option value="manual">Fechas a mano</option>
          </select>
          <label class="fld-label" for="cmp-b-inicio">B desde</label>
          <input id="cmp-b-inicio" v-model="cmpB.inicio" type="date" @input="cmpB.atajo = 'manual'" />
          <label class="fld-label" for="cmp-b-fin">B hasta</label>
          <input id="cmp-b-fin" v-model="cmpB.fin" type="date" @input="cmpB.atajo = 'manual'" />
        </div>
      </div>
      <div v-if="!comparacion" class="empty" style="margin-top: 0.6rem">
        Elige fechas válidas en los dos períodos (desde no puede ser después de hasta).
      </div>
      <div v-else style="overflow-x: auto; margin-top: 0.6rem">
        <table class="cuadre-table">
          <thead>
            <tr>
              <th>Concepto</th>
              <th>A: {{ fmtFechaDia(cmpA.inicio) }} – {{ fmtFechaDia(cmpA.fin) }}</th>
              <th>B: {{ fmtFechaDia(cmpB.inicio) }} – {{ fmtFechaDia(cmpB.fin) }}</th>
              <th>Diferencia A − B</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="fila in comparacion" :key="fila.concepto">
              <td>
                <b>{{ fila.concepto }}</b>
              </td>
              <td>{{ fila.esCantidad ? fila.a : fmt(fila.a) }}</td>
              <td>{{ fila.esCantidad ? fila.b : fmt(fila.b) }}</td>
              <td :class="fila.diferencia >= 0 ? 'pos' : 'neg'">
                {{ fila.esCantidad ? (fila.diferencia > 0 ? '+' : '') + fila.diferencia : fmt(fila.diferencia) }}
                <span v-if="fila.pct !== null">({{ fmtVariacion(fila.pct) }})</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- REPORTE DE ANULACIONES (#6, lote N1): ventas anuladas en el
         mismo período elegido arriba (Desde/Hasta), con el desglose por
         motivo. El desglose por empleado no existe aún: la venta no
         guarda quién vendió (los turnos están desactivados). -->
    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'resumenes' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Anulaciones
        del período
      </h2>
      <div class="det" style="font-size: 0.78rem; color: var(--mut); margin-bottom: 0.5rem">
        Ventas anuladas del {{ fmtFechaDia(rep.fechaInicio) }} al {{ fmtFechaDia(rep.fechaFin) }} (las fechas del cuadre
        de arriba).
      </div>
      <button
        class="btn"
        :class="anulacionesAbierto ? 'pri' : 'ghost'"
        :aria-expanded="anulacionesAbierto"
        @click="anulacionesAbierto = !anulacionesAbierto"
      >
        {{ anulacionesAbierto ? 'Ocultar anulaciones' : 'Ver anulaciones' }}
      </button>
      <template v-if="anulacionesAbierto">
        <div
          v-if="reporteAnulaciones.cantidad === 0 && reporteAnulaciones.parciales.cantidad === 0"
          class="empty"
          style="margin-top: 0.6rem"
        >
          Sin anulaciones en este período.
        </div>
        <template v-else>
          <div class="row" style="margin-top: 0.6rem">
            <span>Ventas anuladas</span><b>{{ reporteAnulaciones.cantidad }}</b>
          </div>
          <div class="row">
            <span>Total revertido</span><b class="neg">-{{ fmt(reporteAnulaciones.total) }}</b>
          </div>
          <h3 class="card-title" style="margin-top: 0.8rem">Por motivo</h3>
          <div v-for="pm in reporteAnulaciones.porMotivo" :key="pm.motivo" class="row">
            <span>{{ pm.motivo }} ({{ pm.cantidad }})</span>
            <b class="neg">-{{ fmt(pm.total) }}</b>
          </div>
          <template v-if="reporteAnulaciones.parciales.cantidad > 0">
            <h3 class="card-title" style="margin-top: 0.8rem">Anulaciones parciales (ítems)</h3>
            <div class="row">
              <span>Ítems anulados</span><b>{{ reporteAnulaciones.parciales.cantidad }}</b>
            </div>
            <div class="row">
              <span>Total revertido</span><b class="neg">-{{ fmt(reporteAnulaciones.parciales.total) }}</b>
            </div>
            <div v-for="pm in reporteAnulaciones.parciales.porMotivo" :key="'parcial-' + pm.motivo" class="row">
              <span>{{ pm.motivo }} ({{ pm.cantidad }})</span>
              <b class="neg">-{{ fmt(pm.total) }}</b>
            </div>
          </template>
          <div class="det" style="font-size: 0.75rem; color: var(--mut); margin-top: 0.4rem">
            El motivo se pide al anular cada venta y queda guardado en su historial. Las anuladas antes de esta versión
            no tienen motivo y se agrupan como «Sin motivo».
          </div>
        </template>
      </template>
    </div>

    <!-- LIBRO DIARIO (PARTIDA DOBLE), EXPANDIBLE -->
    <div class="card">
      <h2 class="card-title">
        <icon name="book" :size="18" :color="sec === 'resumenes' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Libro diario
      </h2>
      <div class="info-box" style="margin-bottom: 0.6rem">
        Contabilidad de partida doble generada automáticamente: cada operación produce un cargo y un abono por el mismo
        monto. El libro arranca en el período del cuadre de arriba y lo sigue mientras no toques sus fechas; si las
        cambias aquí, su filtro queda independiente del cuadre.
      </div>
      <button
        class="btn"
        :class="libroAbierto ? 'pri' : 'ghost'"
        :aria-expanded="libroAbierto"
        @click="libroAbierto = !libroAbierto"
      >
        {{ libroAbierto ? 'Ocultar libro diario' : 'Ver libro diario' }}
      </button>

      <template v-if="libroAbierto">
        <div class="grid2" style="margin-top: 0.7rem; margin-bottom: 0.5rem">
          <div>
            <label class="fld-label" for="libro-desde">Desde</label>
            <input id="libro-desde" v-model="libro.filtroDesde" type="date" @change="alCambiarFiltroLibro" />
          </div>
          <div>
            <label class="fld-label" for="libro-hasta">Hasta</label>
            <input id="libro-hasta" v-model="libro.filtroHasta" type="date" @change="alCambiarFiltroLibro" />
          </div>
        </div>
        <div class="det" style="margin-bottom: 0.5rem">
          <template v-if="libro.filtroDesde || libro.filtroHasta">
            Mostrando del {{ fmtFechaDia(libro.filtroDesde) || 'inicio' }} al
            {{ fmtFechaDia(libro.filtroHasta) || 'hoy' }} en la balanza y los últimos asientos
            <template v-if="libroSigueCuadre"
              >(el mismo período que el cuadre de arriba; lo sigue al cambiarlo)</template
            >
            <template v-else>(período propio del libro, independiente del cuadre de arriba)</template>.
          </template>
          <template v-else>Mostrando todo el historial en la balanza y los últimos asientos.</template>
          <button v-if="libro.filtroDesde || libro.filtroHasta" class="link-btn" @click="limpiarFiltroLibro">
            Ver todo el historial
          </button>
          <button v-if="!libroSigueCuadre" class="link-btn" @click="seguirCuadreLibro">
            Usar el período del cuadre
          </button>
        </div>

        <div v-if="libro.asientos.length === 0" class="empty">
          Sin movimientos aún. Registra una venta, una compra o un gasto para ver el primer asiento.
        </div>

        <template v-else>
          <div v-if="libro.asientosFiltrados.length === 0" class="empty">Sin movimientos en ese período</div>
          <!-- Balanza de comprobación -->
          <div v-if="libro.asientosFiltrados.length > 0">
            <h3 class="card-title" style="margin-top: 0">
              <icon name="chart" :size="16"></icon> Balanza de comprobación
            </h3>
            <div style="overflow-x: auto">
              <table class="cuadre-table">
                <thead>
                  <tr>
                    <th>Cuenta</th>
                    <th>Debe</th>
                    <th>Haber</th>
                    <th>Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="f in libro.balanza" :key="f.cuenta">
                    <td>
                      <b>{{ f.cuenta }}</b>
                    </td>
                    <td>{{ fmt(f.debe) }}</td>
                    <td>{{ fmt(f.haber) }}</td>
                    <td :class="f.saldo >= 0 ? 'pos' : 'neg'">
                      <b>{{ fmt(f.saldo) }}</b>
                    </td>
                  </tr>
                  <tr class="total-row">
                    <td>TOTAL</td>
                    <td>{{ fmt(libro.totalDebe) }}</td>
                    <td>{{ fmt(libro.totalHaber) }}</td>
                    <td :class="libro.balanceado ? 'pos' : 'neg'">
                      {{ libro.balanceado ? '✓ Balanceado' : '✗ Descuadre' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- Balance general (estado de situación) -->
          <h3 class="card-title" style="margin-top: 0.8rem">
            <icon name="book" :size="16"></icon>
            Balance general (estado de situación){{ libro.filtroActivo ? ' — período filtrado' : '' }}
          </h3>
          <div v-if="libro.filtroActivo" class="det" style="font-size: 0.75rem; margin-bottom: 0.4rem">
            Balance acotado al filtro (M8): solo los asientos entre las fechas elegidas; sin filtro es de todo el
            historial.
          </div>
          <div style="overflow-x: auto">
            <table class="cuadre-table">
              <thead>
                <tr>
                  <th>Activo</th>
                  <th>Monto</th>
                  <th>Pasivo y patrimonio</th>
                  <th>Monto</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Caja</td>
                  <td>{{ fmt(libro.bgMostrado.caja) }}</td>
                  <td>Capital aportado</td>
                  <td>{{ fmt(libro.bgMostrado.capital) }}</td>
                </tr>
                <tr v-if="libro.bgMostrado.banco !== 0">
                  <td>Banco (transferencias)</td>
                  <td>{{ fmt(libro.bgMostrado.banco) }}</td>
                  <td></td>
                  <td></td>
                </tr>
                <tr v-if="libro.bgMostrado.tarjeta !== 0">
                  <td>Tarjeta</td>
                  <td>{{ fmt(libro.bgMostrado.tarjeta) }}</td>
                  <td></td>
                  <td></td>
                </tr>
                <tr>
                  <td>Inventario (FIFO)</td>
                  <td>{{ fmt(libro.bgMostrado.inventario) }}</td>
                  <td>Resultado histórico integral</td>
                  <td>{{ fmt(libro.bgMostrado.resultado) }}</td>
                </tr>
                <tr v-if="libro.bgMostrado.porCobrar !== 0">
                  <td>Cuentas por cobrar</td>
                  <td>{{ fmt(libro.bgMostrado.porCobrar) }}</td>
                  <td></td>
                  <td></td>
                </tr>
                <tr>
                  <td></td>
                  <td></td>
                  <td>Retiros de ganancia</td>
                  <td>-{{ fmt(libro.bgMostrado.retirosGanancia) }}</td>
                </tr>
                <tr v-if="libro.bgMostrado.fueraCaja !== 0">
                  <td></td>
                  <td></td>
                  <td><b>Pasivo</b></td>
                  <td></td>
                </tr>
                <tr v-if="libro.bgMostrado.fueraCaja !== 0">
                  <td></td>
                  <td></td>
                  <td>Pagos por fuera de caja</td>
                  <td>{{ fmt(libro.bgMostrado.fueraCaja) }}</td>
                </tr>
                <tr>
                  <td></td>
                  <td></td>
                  <td>TOTAL PATRIMONIO</td>
                  <td>{{ fmt(libro.bgMostrado.totalPatrimonio) }}</td>
                </tr>
                <tr class="total-row">
                  <td>TOTAL ACTIVO</td>
                  <td>{{ fmt(libro.bgMostrado.totalActivo) }}</td>
                  <td>TOTAL PASIVO + PATRIMONIO</td>
                  <td :class="libro.bgMostrado.cuadra ? 'pos' : 'neg'">
                    {{ fmt(libro.bgMostrado.totalPasivo + libro.bgMostrado.totalPatrimonio) }}
                    {{ libro.bgMostrado.cuadra ? '✓' : '✗' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="info-box" style="margin-top: 0.4rem">
            Ecuación contable: Activo = Pasivo + Patrimonio. El pasivo son los pagos por fuera de caja (gastos que
            alguien pagó por fuera de la caja: la tienda se lo debe a quien los pagó). El resultado integral incluye
            sobrantes de inventario y ajustes de arqueo.
          </div>

          <!-- Diagnóstico contable: el libro contra los saldos del sistema -->
          <h3 class="card-title" style="margin-top: 0.8rem"><icon name="check" :size="16"></icon> Diagnóstico</h3>
          <div class="row">
            <span>Caja según libro vs sistema</span>
            <b :class="libro.cajaOk ? 'pos' : 'neg'"
              >{{ fmt(libro.cajaLibro) }} {{ libro.cajaOk ? '✓' : '≠ ' + fmt(libro.cajaSistema) }}</b
            >
          </div>
          <div class="row">
            <span>Inventario según libro vs lotes</span>
            <b :class="libro.invOk ? 'pos' : 'neg'"
              >{{ fmt(libro.invLibro) }} {{ libro.invOk ? '✓' : '≠ ' + fmt(libro.invSistema) }}</b
            >
          </div>
          <div class="row">
            <span>Resultado neto histórico vs acumulado</span>
            <b :class="libro.resOk ? 'pos' : 'neg'"
              >{{ fmt(libro.resultado) }} {{ libro.resOk ? '✓' : '≠ ' + fmt(libro.acumuladas) }}</b
            >
          </div>
          <div class="row">
            <span>Por cobrar (libro) vs suma de saldoPendiente de fiados</span>
            <b :class="libro.porCobrarOk ? 'pos' : 'neg'"
              >{{ fmt(libro.porCobrarLibro) }} {{ libro.porCobrarOk ? '✓' : '≠ ' + fmt(libro.porCobrarFiados) }}</b
            >
          </div>

          <!-- Últimos asientos -->
          <div v-if="libro.ultimos.length > 0">
            <h3 class="card-title" style="margin-top: 0.8rem"><icon name="list" :size="16"></icon> Últimos asientos</h3>
            <div v-for="a in libro.ultimos" :key="a.id" class="item">
              <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
                <div>
                  <div class="nm">{{ a.concepto }}</div>
                  <div class="det" style="font-size: 0.75rem">
                    {{ fmtFecha(a.fecha) }} · {{ a.cuentaDebe }} ← {{ a.cuentaHaber }}
                  </div>
                </div>
                <b>{{ fmt(a.monto) }}</b>
              </div>
            </div>
          </div>
        </template>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFecha } from '../utils/formato';
import { plural } from '../utils/texto';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { useConfigStore } from '../stores/useConfigStore';
import { useCierresStore } from '../stores/useCierresStore';
import { useTurnosStore } from '../stores/useTurnosStore';
import type { Turno, Venta } from '../types';
import { useCapitalStore } from '../stores/useCapitalStore';
import { useSociosStore } from '../stores/useSociosStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useFiadosStore } from '../stores/useFiadosStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useCuadre } from '../composables/useCuadre';
import { hoyLocal, fechaLocalHaceDias, inicioMesActual, inicioAnioActual, mesAnteriorRango } from '../utils/fecha';
import { variacionPct, fmtVariacion } from '../services/comparacion';
import { db } from '../db';
import {
  balanzaDeComprobacion,
  balanceGeneral,
  asientosEnPeriodo,
  regenerarAsientos,
  CUENTAS,
  type Asiento,
  type BalanceGeneral,
} from '../services/libroDiario';

const configStore = useConfigStore();
const cierresStore = useCierresStore();
const turnosStore = useTurnosStore();
const capitalStore = useCapitalStore();
const sociosStore = useSociosStore();
const cajaStore = useCajaStore();
const lotesStore = useLotesStore();
const fiadosStore = useFiadosStore();
const ventasStore = useVentasStore();
const route = useRoute();

const sec = 'resumenes';
const cfg = configStore.cfg;

// ===== CIERRES (selector de período) =====
const cierresOrdenados = computed(() => cierresStore.cierresOrdenados);

// ===== SOCIOS (para el reparto) =====
const sociosActivos = computed(() => sociosStore.sociosActivos);

// ===== CUADRE POR PERÍODO =====
const {
  rep,
  ventasEnRango,
  setSemana,
  setMesAnterior,
  setAnio,
  setHoy,
  setPeriodoCierre,
  setPeriodoTurno,
  setMesActual,
  setPeriodoActual,
  generarReporte,
  regenerarCuadre,
  totalesRango,
  generarPDFCuadre: generarPDFCuadreBase,
} = useCuadre();

// ===== COSTO / GANANCIA CON DESGLOSE =====
// Un solo selector «Por ventas / Por productos» cambia el desglose de
// AMBOS botones (costo y ganancia).
const costoAbierto = ref(false);
const gananciaAbierta = ref(false);
const modoDesglose = ref<'ventas' | 'productos'>('productos');

// Cuadre por producto: cerrado por defecto, solo se expande al tocarlo
// (orden de Alain 2026-12-07). Filtro «solo con movimiento»: muestra
// únicamente los productos con compras o ventas en el período; por
// defecto activo.
const cuadreProductoAbierto = ref(false);
const soloConMovimiento = ref(true);
const cuadreVisible = computed(() => {
  const c = rep.resultado?.cuadre ?? [];
  if (!soloConMovimiento.value) return c;
  return c.filter((r) => n(r.compras) > 0 || n(r.ventas) > 0);
});

/** Costo total (FIFO) de una venta: suma de it.costo, sin anulados. */
function costoVenta(v: Venta): number {
  return m(v.items.reduce((s, it) => s + (it.anulado ? 0 : n(it.costo)), 0));
}

function gananciaVenta(v: Venta): number {
  return m(n(v.total) - costoVenta(v));
}

// P1 (parte de vista): lo que aún deben los clientes, junto a la
// ganancia. En un período cerrado es el `porCobrar` guardado en el
// cierre; en el período actual, el total por cobrar vivo de fiados.
const porCobrarDelPeriodo = computed<number | null>(() => {
  if (!rep.resultado) return null;
  const cierre = rep.periodoActivo ? cierresStore.cierres.find((c) => c.id === rep.periodoActivo) : undefined;
  if (cierre) return m(n(cierre.porCobrar ?? 0));
  return fiadosStore.totalPorCobrar;
});

/** Estado de carga del PDF: el botón muestra «Generando PDF…» y se
 * deshabilita mientras jsPDF trabaja. */
const generandoPDF = ref(false);

/**
 * Fecha 'YYYY-MM-DD' en formato dd/mm/aa SIN pasar por `new Date()`
 * (2026-12-09, hallazgo 5 de la prueba en dos pestañas): `fmtFecha`
 * parsea el día como medianoche UTC y en Cuba (UTC-4/-5) muestra el día
 * anterior (el cuadre del 09/12 salía «08/12/26», y «Mes ant.» 01/11–
 * 30/11 salía 31/10–29/11). Un día sin hora es un día del calendario
 * local: se formatea por partes. Para ISO completos u otros valores se
 * usa `fmtFecha` tal cual (ahí el instante sí tiene hora y la zona local
 * es la correcta).
 */
function fmtFechaDia(dia: string, estilo: 'corto' | 'largo' = 'corto'): string {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dia || '').trim());
  if (!partes) return fmtFecha(dia, estilo);
  const anio = partes[1];
  return estilo === 'largo' ? `${partes[3]}/${partes[2]}/${anio}` : `${partes[3]}/${partes[2]}/${anio.slice(2)}`;
}
async function generarPDFCuadre() {
  if (generandoPDF.value) return;
  generandoPDF.value = true;
  try {
    await generarPDFCuadreBase();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    toastMsg(
      /failed to fetch|dynamically imported|loading chunk|networkerror|failed to load/i.test(msg)
        ? 'No se pudo cargar el generador de PDF: revisa la conexión y reintenta (la primera vez necesita internet)'
        : msg,
      TOAST.BAD
    );
  } finally {
    generandoPDF.value = false;
  }
}

// ===== REPORTE DE ANULACIONES (#6, lote N1) =====
// Mismo período que el cuadre (rep.fechaInicio / rep.fechaFin): al
// cambiar las fechas el reporte se recalcula solo (computed).
const anulacionesAbierto = ref(false);
const reporteAnulaciones = computed(() => ventasStore.reporteAnulaciones(rep.fechaInicio || '', rep.fechaFin || ''));

// ===== COMPARAR DOS PERÍODOS (oleada 2) =====
interface PeriodoComparacion {
  atajo: string;
  inicio: string;
  fin: string;
}
// Por defecto: mes actual contra mes anterior (la comparación más pedida).
const cmpA = reactive<PeriodoComparacion>({ atajo: 'mes', inicio: inicioMesActual(), fin: hoyLocal() });
const cmpB = reactive<PeriodoComparacion>({
  atajo: 'mes-ant',
  inicio: mesAnteriorRango().inicio,
  fin: mesAnteriorRango().fin,
});

function aplicarAtajoComparacion(p: PeriodoComparacion) {
  if (p.atajo === 'hoy') {
    p.inicio = p.fin = hoyLocal();
  } else if (p.atajo === 'semana') {
    p.inicio = fechaLocalHaceDias(7);
    p.fin = hoyLocal();
  } else if (p.atajo === 'mes') {
    p.inicio = inicioMesActual();
    p.fin = hoyLocal();
  } else if (p.atajo === 'mes-ant') {
    const rango = mesAnteriorRango();
    p.inicio = rango.inicio;
    p.fin = rango.fin;
  } else if (p.atajo === 'anio') {
    p.inicio = inicioAnioActual();
    p.fin = hoyLocal();
  }
  // 'manual': las fechas quedan como están y se editan a mano.
}

const comparacion = computed(() => {
  const a = totalesRango(cmpA.inicio, cmpA.fin);
  const b = totalesRango(cmpB.inicio, cmpB.fin);
  if (!a || !b) return null;
  const fila = (concepto: string, va: number, vb: number, esCantidad = false) => ({
    concepto,
    a: va,
    b: vb,
    diferencia: m(va - vb),
    pct: variacionPct(va, vb),
    esCantidad,
  });
  return [
    fila('Ventas', a.ventas, b.ventas),
    fila('Nº de ventas', a.numVentas, b.numVentas, true),
    fila('Costo de lo vendido', a.costo, b.costo),
    fila('Ganancia bruta', a.bruta, b.bruta),
    fila('Gastos', a.gastos, b.gastos),
    fila('Mermas', a.mermas, b.mermas),
    fila('Ganancia neta', a.ganancia, b.ganancia),
  ];
});

// ===== LIBRO DIARIO =====
const libroAbierto = ref(false);
const cargandoLibro = ref(false);
// El Libro Diario arranca en el período del cuadre y lo sigue
// (2026-12-09, hallazgo 6) MIENTRAS no se toquen sus fechas: tocarlas
// (o «Ver todo el historial») lo desengancha y su filtro queda
// independiente, como dice el texto de la tarjeta y el Manual
// (oleada 2: antes el texto decía «mismo período que el cuadre»
// aunque el filtro ya fuera otro, y el watcher pisaba el filtro
// manual al cambiar el cuadre). «Usar el período del cuadre» lo
// vuelve a enganchar. `libroListo` evita que el watcher corra antes
// de que los asientos estén cargados (el primer sync lo hace onMounted).
const libroListo = ref(false);
const libroSigueCuadre = ref(true);
const libro = reactive({
  asientos: [] as Asiento[],
  filtroDesde: '',
  filtroHasta: '',
  asientosFiltrados: [] as Asiento[],
  balanza: [] as ReturnType<typeof balanzaDeComprobacion>,
  balanzaTotal: [] as ReturnType<typeof balanzaDeComprobacion>,
  // Balance general de TODO el historial (foto del momento) y su
  // versión acotada al filtro (M8): con filtro, el que se muestra es
  // el acotado; el diagnóstico siempre usa el del historial completo.
  bg: {
    caja: 0,
    inventario: 0,
    porCobrar: 0,
    totalActivo: 0,
    capital: 0,
    resultado: 0,
    retirosGanancia: 0,
    fueraCaja: 0,
    totalPasivo: 0,
    totalPatrimonio: 0,
    cuadra: true,
  } as BalanceGeneral,
  bgFiltrado: {
    caja: 0,
    inventario: 0,
    porCobrar: 0,
    totalActivo: 0,
    capital: 0,
    resultado: 0,
    retirosGanancia: 0,
    fueraCaja: 0,
    totalPasivo: 0,
    totalPatrimonio: 0,
    cuadra: true,
  } as BalanceGeneral,
  bgMostrado: {
    caja: 0,
    inventario: 0,
    porCobrar: 0,
    totalActivo: 0,
    capital: 0,
    resultado: 0,
    retirosGanancia: 0,
    fueraCaja: 0,
    totalPasivo: 0,
    totalPatrimonio: 0,
    cuadra: true,
  } as BalanceGeneral,
  filtroActivo: false,
  totalDebe: 0,
  totalHaber: 0,
  balanceado: true,
  cajaLibro: 0,
  cajaSistema: 0,
  cajaOk: true,
  invLibro: 0,
  invSistema: 0,
  invOk: true,
  resultado: 0,
  acumuladas: 0,
  resOk: true,
  porCobrarLibro: 0,
  porCobrarFiados: 0,
  porCobrarOk: true,
  ultimos: [] as Asiento[],
});

function saldoDe(cuenta: string): number {
  const f = libro.balanzaTotal.find((x) => x.cuenta === cuenta);
  return f ? f.saldo : 0;
}

/** Asientos dentro del filtro por período (o todos si no hay filtro). */
function asientosEnFiltro(): Asiento[] {
  return asientosEnPeriodo(libro.asientos, libro.filtroDesde || '', libro.filtroHasta || '');
}

function limpiarFiltroLibro() {
  libroSigueCuadre.value = false;
  libro.filtroDesde = '';
  libro.filtroHasta = '';
  refrescarLibro();
}

/** Tocar las fechas del libro lo desengancha del cuadre. */
function alCambiarFiltroLibro() {
  libroSigueCuadre.value = false;
  refrescarLibro();
}

/** Volver a enganchar el libro al período del cuadre. */
function seguirCuadreLibro() {
  libroSigueCuadre.value = true;
  libro.filtroDesde = rep.fechaInicio;
  libro.filtroHasta = rep.fechaFin;
  refrescarLibro();
}

// El Libro Diario sigue el período del cuadre (2026-12-09, hallazgo 6):
// el filtro del libro se pone en el mismo rango que el cuadre al cambiar
// de período, para que la balanza no siga mostrando todo el historial.
// El filtro propio del libro sigue editable a mano (sus inputs solo
// llaman a refrescarLibro) y «Ver todo el historial» lo vacía.
watch(
  () => [rep.fechaInicio, rep.fechaFin],
  () => {
    if (!libroListo.value || !libroSigueCuadre.value) return;
    if (libro.filtroDesde !== rep.fechaInicio || libro.filtroHasta !== rep.fechaFin) {
      libro.filtroDesde = rep.fechaInicio;
      libro.filtroHasta = rep.fechaFin;
      refrescarLibro();
    }
  }
);

function refrescarLibro() {
  // La balanza y los últimos asientos siguen el filtro por período; el
  // balance general y el diagnóstico son de todo el historial (foto
  // del momento, no flujo del período) — salvo que el filtro esté
  // activo, en cuyo caso el balance que se MUESTRA es el acotado (M8).
  libro.asientosFiltrados = asientosEnFiltro();
  libro.filtroActivo = Boolean(libro.filtroDesde || libro.filtroHasta);
  libro.balanza = balanzaDeComprobacion(libro.asientosFiltrados);
  libro.balanzaTotal = balanzaDeComprobacion(libro.asientos);
  const bal = libro.balanza;
  libro.totalDebe = m(bal.reduce((s, f) => s + f.debe, 0));
  libro.totalHaber = m(bal.reduce((s, f) => s + f.haber, 0));
  libro.balanceado = Math.abs(libro.totalDebe - libro.totalHaber) < 0.01;

  // Balance general (estado de situación): identidad Σdeudores = Σacreedores
  libro.bg = balanceGeneral(libro.asientos);
  libro.bgFiltrado = balanceGeneral(libro.asientosFiltrados);
  libro.bgMostrado = libro.filtroActivo ? libro.bgFiltrado : libro.bg;

  // Diagnóstico: saldos del libro contra los cálculos del sistema
  libro.cajaLibro = saldoDe(CUENTAS.CAJA);
  libro.cajaSistema = cajaStore.saldoCaja;
  libro.cajaOk = Math.abs(libro.cajaLibro - libro.cajaSistema) < 0.01;

  libro.invLibro = saldoDe(CUENTAS.INVENTARIO);
  libro.invSistema = lotesStore.valorInventario;
  libro.invOk = Math.abs(libro.invLibro - libro.invSistema) < 0.01;

  // Resultado neto histórico según el libro: la MISMA regla que
  // balanceGeneral().resultado (ingresos + sobrantes − costo − gastos
  // − mermas − ajustes de caja). Antes se calculaba a mano sin
  // SOBRANTES ni AJUSTES_CAJA y tras E10 mostraba ≠ frente a
  // gananciasAcumuladas: la referencia correcta es el BG.
  libro.resultado = libro.bg.resultado;
  libro.acumuladas = capitalStore.gananciasAcumuladas;
  libro.resOk = Math.abs(libro.resultado - libro.acumuladas) < 0.01;

  // M9: por cobrar del libro contra la suma de saldoPendiente de los
  // fiados pendientes (misma definición que totalPorCobrar).
  libro.porCobrarLibro = saldoDe(CUENTAS.POR_COBRAR);
  libro.porCobrarFiados = fiadosStore.totalPorCobrar;
  libro.porCobrarOk = Math.abs(libro.porCobrarLibro - libro.porCobrarFiados) < 0.01;

  libro.ultimos = libro.asientosFiltrados.slice(-30).reverse();
}

onMounted(async () => {
  cargandoLibro.value = true;
  try {
    // E9 (red de seguridad): regenerar los asientos ANTES de leerlos:
    // si algún flujo dejó el libro desactualizado, aquí se repara solo.
    await regenerarAsientos();
    const filas = await db.asientos.toArray();
    await Promise.all([
      fiadosStore.asegurarFiados(),
      cierresStore.asegurarCierres(),
      turnosStore.asegurarTurnos(),
      ventasStore.asegurarVentas(),
    ]);
    libro.asientos = filas.sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    refrescarLibro();
    // ?turno=<id>: cuadre de un turno cerrado, pedido desde Turnos y
    // empleados (PanelTurno → «Ver cuadre del turno»).
    const turnoId = route.query.turno;
    const turno: Turno | undefined =
      typeof turnoId === 'string' ? turnosStore.turnos.find((t) => t.id === turnoId) : undefined;
    if (turno) {
      setPeriodoTurno(turno);
      generarReporte();
      toastMsg('Cuadre del turno generado');
    } else {
      // Al entrar, el cuadre de hoy ya generado (el selector de período
      // lo regenera solo al cambiar).
      generarReporte();
    }
    // El Libro Diario arranca en el mismo período que el cuadre (2026-12-09,
    // hallazgo 6): sin esto mostraba todo el historial aunque el cuadre
    // fuera de otro período. A partir de aquí el watcher lo mantiene.
    if (libroSigueCuadre.value) {
      libro.filtroDesde = rep.fechaInicio;
      libro.filtroHasta = rep.fechaFin;
    }
    refrescarLibro();
    libroListo.value = true;
  } catch (e) {
    console.warn('resúmenes: libro diario', e);
  } finally {
    cargandoLibro.value = false;
  }
});
</script>
