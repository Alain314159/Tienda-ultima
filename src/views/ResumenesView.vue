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
      <div class="u-e86cd8a6">
        <button class="btn u-38cf420a" :class="rep.periodoActivo === 'hoy' ? 'pri' : 'ghost'" @click="setHoy()">
          Hoy
        </button>
        <button class="btn u-38cf420a" :class="rep.periodoActivo === 'semana' ? 'pri' : 'ghost'" @click="setSemana()">
          7d
        </button>
        <button class="btn u-38cf420a" :class="rep.periodoActivo === 'mes' ? 'pri' : 'ghost'" @click="setMesActual()">
          Mes
        </button>
        <button
          class="btn u-38cf420a"
          :class="rep.periodoActivo === 'mes-ant' ? 'pri' : 'ghost'"
          @click="setMesAnterior()"
        >
          Mes ant
        </button>
        <button class="btn u-38cf420a" :class="rep.periodoActivo === 'anio' ? 'pri' : 'ghost'" @click="setAnio()">
          Año
        </button>
      </div>
      <button
        class="btn u-be4d938f"
        :class="rep.periodoActivo === 'actual' ? 'pri' : 'ghost'"
        @click="setPeriodoActual()"
      >
        Período actual desde {{ fmtFecha(cfg.periodoInicio) }}
      </button>
      <div class="u-b9d16292" v-if="cierresOrdenados.length">
        <div class="det u-29432b4c">Períodos cerrados anteriores:</div>
        <div class="u-9c2ab64c">
          <button
            v-for="c in cierresOrdenados.slice(0, 6)"
            :key="c.id"
            class="btn u-3efeec98"
            :class="rep.periodoActivo === c.id ? 'pri' : 'ghost'"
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
      <div class="u-a6cb65cc" v-if="rep.resultado">
        <div class="u-b3dc342a">
          <button
            class="btn u-3e07073c"
            :class="costoAbierto ? 'pri' : 'ghost'"
            :aria-expanded="costoAbierto"
            @click="costoAbierto = !costoAbierto"
          >
            <span class="u-de0c8012">Costo de lo vendido</span>
            <b class="u-b407bc04">-{{ fmt(rep.resultado.cogs) }}</b>
          </button>
          <button
            class="btn u-3e07073c"
            :class="gananciaAbierta ? 'pri' : 'ghost'"
            :aria-expanded="gananciaAbierta"
            @click="gananciaAbierta = !gananciaAbierta"
          >
            <span class="u-de0c8012">Ganancia neta</span>
            <b class="u-b407bc04" :class="rep.resultado.neta >= 0 ? 'pos' : 'neg'">{{ fmt(rep.resultado.neta) }}</b>
          </button>
        </div>
        <button class="btn ghost" @click="router.push({ name: 'caja', query: { abrir: 'retirar-ganancias' } })">
          Retirar ganancias
        </button>
        <!-- Frente 22 (135): la deuda es total viva (o la foto al
             cerrar), no «de esta ganancia»: la frase dice qué es. -->
        <div v-if="deudaTotalMostrada && deudaTotalMostrada.monto > 0" class="det u-32446baf">
          {{
            deudaTotalMostrada.esCierre
              ? 'Al cerrar este período te debían ' + fmt(deudaTotalMostrada.monto) + ' en total.'
              : 'Te deben ' +
                fmt(deudaTotalMostrada.monto) +
                ' en total, de todos los fiados. No es solo de este período.'
          }}
        </div>

        <!-- Selector del desglose: vale para el costo Y para la ganancia -->
        <div class="u-aff9220d" v-if="costoAbierto || gananciaAbierta" role="group" aria-label="Desglose por">
          <button
            class="btn u-c1e3d508"
            :class="modoDesglose === 'ventas' ? 'pri' : 'ghost'"
            @click="modoDesglose = 'ventas'"
          >
            Por ventas
          </button>
          <button
            class="btn u-c1e3d508"
            :class="modoDesglose === 'productos' ? 'pri' : 'ghost'"
            @click="modoDesglose = 'productos'"
          >
            Por productos
          </button>
        </div>

        <!-- Desglose del COSTO -->
        <div class="u-7f03210f" v-if="costoAbierto">
          <h3 class="card-title u-ec0f7ffa">Costo de lo vendido</h3>
          <template v-if="modoDesglose === 'productos'">
            <div v-for="r in cuadreDesgloseMostrados" :key="'c-' + r.id" class="row">
              <span>{{ r.nombre }}<span v-if="r.archivado"> (archivado)</span></span>
              <b class="neg">-{{ fmt(r.costo) }}</b>
            </div>
            <div v-if="!rep.resultado.cuadre.length" class="empty">Sin ventas en el período</div>
            <div v-if="desgloseProductosHayMas" class="hist-mas">
              <button class="link-btn" @click="pagDesgloseProductos.mostrarMas()">
                {{ pagDesgloseProductos.etiquetaMostrarMas(desgloseProductosRestantes) }}
              </button>
            </div>
          </template>
          <template v-else>
            <div v-for="v in ventasDesgloseMostradas" :key="'cv-' + v.id" class="row">
              <span
                >{{ fmtFecha(v.fecha) }} · {{ v.items.filter((i) => !i.anulado).length }}
                {{ plural(v.items.filter((i) => !i.anulado).length, 'artículo') }}</span
              >
              <b class="neg">-{{ fmt(costoVenta(v)) }}</b>
            </div>
            <div v-if="!ventasEnRango.length" class="empty">Sin ventas en el período</div>
            <div v-if="desgloseVentasHayMas" class="hist-mas">
              <button class="link-btn" @click="pagDesgloseVentas.mostrarMas()">
                {{ pagDesgloseVentas.etiquetaMostrarMas(desgloseVentasRestantes) }}
              </button>
            </div>
          </template>
        </div>

        <!-- Desglose de la GANANCIA: las filas suman la BRUTA; el
             puente de abajo reconcilia con la neta del botón (137). -->
        <div class="u-7f03210f" v-if="gananciaAbierta">
          <h3 class="card-title u-ec0f7ffa">
            Ganancia bruta {{ modoDesglose === 'productos' ? 'por producto' : 'por venta' }}
          </h3>
          <template v-if="modoDesglose === 'productos'">
            <div v-for="r in cuadreDesgloseMostrados" :key="'g-' + r.id" class="row">
              <span>{{ r.nombre }}<span v-if="r.archivado"> (archivado)</span></span>
              <b :class="r.ganancia >= 0 ? 'pos' : 'neg'">{{ fmt(r.ganancia) }}</b>
            </div>
            <div v-if="!rep.resultado.cuadre.length" class="empty">Sin ventas en el período</div>
            <div v-if="desgloseProductosHayMas" class="hist-mas">
              <button class="link-btn" @click="pagDesgloseProductos.mostrarMas()">
                {{ pagDesgloseProductos.etiquetaMostrarMas(desgloseProductosRestantes) }}
              </button>
            </div>
          </template>
          <template v-else>
            <div v-for="v in ventasDesgloseMostradas" :key="'gv-' + v.id" class="row">
              <span>{{ fmtFecha(v.fecha) }} · {{ fmt(v.total) }}</span>
              <b :class="gananciaVenta(v) >= 0 ? 'pos' : 'neg'">{{ fmt(gananciaVenta(v)) }}</b>
            </div>
            <div v-if="!ventasEnRango.length" class="empty">Sin ventas en el período</div>
            <div v-if="desgloseVentasHayMas" class="hist-mas">
              <button class="link-btn" @click="pagDesgloseVentas.mostrarMas()">
                {{ pagDesgloseVentas.etiquetaMostrarMas(desgloseVentasRestantes) }}
              </button>
            </div>
          </template>
          <!-- Puente bruta → neta: suma exacta con las cifras de la foto. -->
          <div class="row total">
            <span>Ganancia bruta (suma de estas filas)</span><b>{{ fmt(rep.resultado.bruta) }}</b>
          </div>
          <div v-if="rep.resultado.mermas !== 0" class="row">
            <span>− Mermas</span><b class="neg">-{{ fmt(rep.resultado.mermas) }}</b>
          </div>
          <div v-if="rep.resultado.gastos !== 0" class="row">
            <span>− Gastos</span><b class="neg">-{{ fmt(rep.resultado.gastos) }}</b>
          </div>
          <div v-if="rep.resultado.ajustesArqueo !== 0" class="row">
            <span>± Ajuste de arqueo</span>
            <b :class="rep.resultado.ajustesArqueo >= 0 ? 'pos' : 'neg'">{{
              (rep.resultado.ajustesArqueo >= 0 ? '+' : '-') + fmt(Math.abs(rep.resultado.ajustesArqueo))
            }}</b>
          </div>
          <div v-if="rep.resultado.diferenciasCobro !== 0" class="row">
            <span>− Diferencias de cobro</span><b class="neg">-{{ fmt(rep.resultado.diferenciasCobro) }}</b>
          </div>
          <div class="row total">
            <span>= Ganancia neta</span>
            <b :class="rep.resultado.neta >= 0 ? 'pos' : 'neg'">{{ fmt(rep.resultado.neta) }}</b>
          </div>
          <div v-if="rep.resultado.sobrantes !== 0" class="row">
            <span>Sobrantes (mercancía que apareció; no es ganancia hasta venderla)</span>
            <b>{{ fmt(rep.resultado.sobrantes) }}</b>
          </div>
        </div>
      </div>

      <!-- Resumen del cuadre -->
      <div class="u-f7513b63" v-if="rep.resultado">
        <h3 class="card-title u-ec0f7ffa"><icon name="chart" :size="18"></icon> Resumen</h3>
        <div class="row">
          <span>Ingresos</span><b class="pos">{{ fmt(rep.resultado.ingresos) }}</b>
        </div>
        <div class="row">
          <span>Costo de lo vendido</span><b class="neg">-{{ fmt(rep.resultado.cogs) }}</b>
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
        <div class="row" v-if="rep.resultado.ajustesArqueo !== 0">
          <span>Ajustes de arqueo</span
          ><b :class="rep.resultado.ajustesArqueo >= 0 ? 'pos' : 'neg'">{{
            (rep.resultado.ajustesArqueo >= 0 ? '+' : '-') + fmt(Math.abs(rep.resultado.ajustesArqueo))
          }}</b>
        </div>
        <div class="row" v-if="rep.resultado.diferenciasCobro !== 0">
          <span>Diferencias de cobro</span><b class="neg">-{{ fmt(rep.resultado.diferenciasCobro) }}</b>
        </div>
        <div class="row total">
          <span>Ganancia neta</span>
          <span :class="rep.resultado.neta >= 0 ? 'pos' : 'neg'"
            >{{ fmt(rep.resultado.neta) }} ({{ rep.resultado.margenN }}%)</span
          >
        </div>
        <div class="row" v-if="rep.resultado.sobrantes !== 0">
          <span>Sobrantes (mercancía que apareció; no es ganancia hasta venderla)</span>
          <b>{{ fmt(rep.resultado.sobrantes) }}</b>
        </div>
        <div class="det u-f1f461c8">Ventas realizadas: {{ rep.resultado.numVentas }} (sin anuladas)</div>
      </div>

      <!-- Cuadre por producto: cerrado por defecto, se expande al tocarlo
           (orden de Alain 2026-12-07); filtro solo con movimiento -->
      <div class="u-a6cb65cc" v-if="rep.resultado && rep.resultado.cuadre">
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
            class="btn u-6dcd7c69"
            :class="soloConMovimiento ? 'pri' : 'ghost'"
            :aria-pressed="soloConMovimiento"
            @click="soloConMovimiento = !soloConMovimiento"
          >
            {{ soloConMovimiento ? '✓ Solo con movimiento' : 'Mostrar todos los productos' }}
          </button>
          <div v-if="!cuadreVisible.length" class="empty u-7f03210f">
            {{ soloConMovimiento ? 'Sin productos con movimiento en el período.' : 'Sin productos en el período.' }}
          </div>
          <div v-for="r in cuadreMostrado" :key="r.id" class="item u-0466be39">
            <div class="u-bc650798">
              <b>{{ r.nombre }}<span v-if="r.archivado"> (archivado)</span></b>
              <b :class="r.ganancia >= 0 ? 'pos' : 'neg'">{{ fmt(r.ganancia) }}</b>
            </div>
            <div class="u-e00cf3b6">
              <div class="u-42a53c7d">
                Compras: <b>{{ fmtCant(r.compras) }}</b> · costo c/u {{ fmt(r.costoCompra) }}
              </div>
              <div class="u-42a53c7d">
                Ventas: <b>{{ fmtCant(r.ventas) }}</b> · precio c/u {{ fmt(r.precioVenta) }}
              </div>
              <div class="u-42a53c7d">
                Ingresos: <b class="pos">{{ fmt(r.ingresos) }}</b>
              </div>
              <div class="u-42a53c7d">
                Costo: <b class="neg">{{ fmt(r.costo) }}</b>
              </div>
              <div class="u-42a53c7d">
                Stock actual: <b>{{ fmtCant(r.stockFinal) }}</b>
              </div>
              <div class="u-42a53c7d">
                Valor actual: <b>{{ fmt(r.valorInv) }}</b>
              </div>
            </div>
            <!-- Subfila de lote: línea larga con muchos datos; en un
                 contenedor flex no debe recortarse (2026-12-09, hallazgo
                 11: «stock 8 ($800.00» sin cerrar). min-width: 0 deja que
                 el ítem flex se estreche y overflow-wrap parte la línea
                 en vez de desbordarla. -->
            <div v-for="(sf, i) in r.subfilas" :key="r.id + '_' + i" class="det u-9c40b73e">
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
          <div v-if="cuadreHayMas" class="hist-mas">
            <button class="link-btn" @click="pagCuadre.mostrarMas()">
              {{ pagCuadre.etiquetaMostrarMas(cuadreRestantes) }}
            </button>
          </div>
          <div class="row total u-3860e58b">
            <span>TOTAL</span>
            <span :class="rep.resultado.totales.ganancia >= 0 ? 'pos' : 'neg'">{{
              fmt(rep.resultado.totales.ganancia)
            }}</span>
          </div>
          <div class="det u-cad27741">
            Ingresos {{ fmt(rep.resultado.totales.ingresos) }} · Costo {{ fmt(rep.resultado.totales.costo) }} · Compras
            {{ fmtCant(rep.resultado.totales.compras) }} · Ventas
            {{ fmtCant(rep.resultado.totales.ventas) }}
            <span v-if="!rep.resultado.esHistorico">
              · Stock {{ fmtCant(rep.resultado.totales.stockFinal) }} · Valor
              {{ fmt(rep.resultado.totales.valorInv) }}</span
            >
          </div>
          <div v-if="rep.resultado.esHistorico" class="det u-0dc79905">
            Stock actual (no del período): el stock y el valor por producto son los de hoy, no los del período.
            <span v-if="rep.resultado.valorInventarioCierre !== null">
              El valor del inventario del total es el guardado en el cierre ({{
                fmt(rep.resultado.valorInventarioCierre)
              }}).
            </span>
            <span v-else>En los totales no se incluyen.</span>
          </div>
        </template>
      </div>
    </div>

    <!-- GRÁFICOS BAJO DEMANDA: fuera de Inicio (2026-12-22); Chart.js
         solo carga al tocar «Ver gráficos». -->
    <div class="card">
      <h2 class="card-title"><icon name="chart" :size="18" :color="'var(--pri-txt)'"></icon> Gráficos</h2>
      <button
        class="btn"
        :class="graficosAbiertos ? 'pri' : 'ghost'"
        :aria-expanded="graficosAbiertos"
        @click="graficosAbiertos = !graficosAbiertos"
      >
        {{ graficosAbiertos ? 'Ocultar gráficos' : 'Ver gráficos' }}
      </button>
      <GraficosResumenes v-if="graficosAbiertos" />
    </div>

    <!-- COMPARAR DOS PERÍODOS LADO A LADO (oleada 2): dos rangos
         elegidos a mano o con los atajos; mismas definiciones que el
         cuadre (totalesRango de useCuadre). -->
    <div class="card">
      <h2 class="card-title">
        <icon name="chart" :size="18" :color="sec === 'resumenes' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Comparar
        dos períodos
      </h2>
      <div class="det u-4193ac45">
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
      <div v-if="!comparacion" class="empty u-7f03210f">
        Elige fechas válidas en los dos períodos (desde no puede ser después de hasta).
      </div>
      <!-- A-P2 (axe scrollable-region-focusable): la tabla comparativa
           se desplaza en horizontal y sin tabindex el teclado no
           puede desplazarla; region con nombre para el lector. -->
      <div class="u-ca3c99f0" v-else tabindex="0" role="region" aria-label="Tabla de comparación de dos períodos">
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
      <div class="det u-e23341ee">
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
          v-if="
            reporteAnulaciones.cantidad === 0 &&
            reporteAnulaciones.parciales.cantidad === 0 &&
            reporteAnulaciones.devoluciones.cantidad === 0
          "
          class="empty u-7f03210f"
        >
          Sin anulaciones en este período.
        </div>
        <template v-else>
          <div class="row u-7f03210f">
            <span>Ventas anuladas</span><b>{{ reporteAnulaciones.cantidad }}</b>
          </div>
          <div class="row">
            <span>Total revertido</span><b class="neg">-{{ fmt(reporteAnulaciones.total) }}</b>
          </div>
          <h3 class="card-title u-f7513b63">Por motivo</h3>
          <div v-for="pm in reporteAnulaciones.porMotivo" :key="pm.motivo" class="row">
            <span>{{ pm.motivo }} ({{ pm.cantidad }})</span>
            <b class="neg">-{{ fmt(pm.total) }}</b>
          </div>
          <template v-if="reporteAnulaciones.parciales.cantidad > 0">
            <h3 class="card-title u-f7513b63">Anulaciones parciales (ítems)</h3>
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
          <template v-if="reporteAnulaciones.devoluciones.cantidad > 0">
            <h3 class="card-title u-f7513b63">Devoluciones y cambios</h3>
            <div class="row">
              <span>Devoluciones</span><b>{{ reporteAnulaciones.devoluciones.cantidad }}</b>
            </div>
            <div class="row">
              <span>Total devuelto</span><b class="neg">-{{ fmt(reporteAnulaciones.devoluciones.total) }}</b>
            </div>
            <div v-for="pm in reporteAnulaciones.devoluciones.porMotivo" :key="'dev-' + pm.motivo" class="row">
              <span>{{ pm.motivo }} ({{ pm.cantidad }})</span>
              <b class="neg">-{{ fmt(pm.total) }}</b>
            </div>
          </template>
          <div class="det u-dcb90203">
            El motivo se pide al anular cada venta y queda guardado en su historial. Las anuladas antes de esta versión
            no tienen motivo y se agrupan como «Sin motivo».
          </div>
        </template>
      </template>
    </div>

    <!-- DIAGNÓSTICO CONTABLE COLAPSADO (dormir superficie,
         2026-12-22): el libro diario (partida doble), la balanza y
         los asientos viven tras este diagnóstico, fuera de la vista
         diaria de Resúmenes. La generación del libro no cambia: sigue
         detectando descuadres igual que antes. -->
    <div class="card">
      <h2 class="card-title">
        <icon name="book" :size="18" :color="sec === 'resumenes' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Diagnóstico
        contable
      </h2>
      <div class="info-box u-88ed4cc0">
        Libro diario de partida doble generado automáticamente (cada operación produce un cargo y un abono por el mismo
        monto), con su balanza de comprobación y los últimos asientos. Sirve para diagnosticar descuadres; en el día a
        día no hace falta abrirlo. El libro arranca en el período del cuadre de arriba y lo sigue mientras no toques sus
        fechas; si las cambias aquí, su filtro queda independiente del cuadre.
      </div>
      <button
        class="btn"
        :class="libroAbierto ? 'pri' : 'ghost'"
        :aria-expanded="libroAbierto"
        @click="libroAbierto = !libroAbierto"
      >
        {{ libroAbierto ? 'Ocultar diagnóstico' : 'Ver diagnóstico' }}
      </button>

      <template v-if="libroAbierto">
        <div class="grid2 u-1184d0e8">
          <div>
            <label class="fld-label" for="libro-desde">Desde</label>
            <input id="libro-desde" v-model="libro.filtroDesde" type="date" @change="alCambiarFiltroLibro" />
          </div>
          <div>
            <label class="fld-label" for="libro-hasta">Hasta</label>
            <input id="libro-hasta" v-model="libro.filtroHasta" type="date" @change="alCambiarFiltroLibro" />
          </div>
        </div>
        <div class="det u-4d1411da">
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
            <h3 class="card-title u-ec0f7ffa"><icon name="chart" :size="16"></icon> Balanza de comprobación</h3>
            <div class="u-987eb2a7">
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
          <h3 class="card-title u-f7513b63">
            <icon name="book" :size="16"></icon>
            Balance general (estado de situación){{ libro.filtroActivo ? ' — período filtrado' : '' }}
          </h3>
          <div v-if="libro.filtroActivo" class="det u-c0a83f6a">
            Solo incluye los movimientos entre las fechas elegidas; sin filtro, todo el historial.
          </div>
          <div class="u-987eb2a7">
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
                  <td>Valor de la mercancía que queda</td>
                  <td>{{ fmt(libro.bgMostrado.inventario) }}</td>
                  <td>Resultado histórico</td>
                  <td>{{ fmt(libro.bgMostrado.resultado) }}</td>
                </tr>
                <tr v-if="libro.bgMostrado.sobrantes !== 0">
                  <td></td>
                  <td></td>
                  <td>Sobrantes (mercancía que apareció; no es ganancia hasta venderla)</td>
                  <td>{{ fmt(libro.bgMostrado.sobrantes) }}</td>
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
          <div class="info-box u-3860e58b">
            Ecuación contable: Activo = Pasivo + Patrimonio. El pasivo son los pagos por fuera de caja (gastos que
            alguien pagó por fuera de la caja: la tienda se lo debe a quien los pagó). Los sobrantes de inventario van
            aparte en el patrimonio: no son ganancia hasta vender esa mercancía.
          </div>

          <!-- El libro contra los saldos del sistema -->
          <h3 class="card-title u-f7513b63"><icon name="check" :size="16"></icon> Libro contra saldos del sistema</h3>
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
            <span>Por cobrar según las cuentas vs lo que falta por cobrar de los fiados</span>
            <b :class="libro.porCobrarOk ? 'pos' : 'neg'"
              >{{ fmt(libro.porCobrarLibro) }} {{ libro.porCobrarOk ? '✓' : '≠ ' + fmt(libro.porCobrarFiados) }}</b
            >
          </div>

          <!-- Últimos asientos -->
          <div v-if="libro.ultimos.length > 0">
            <h3 class="card-title u-f7513b63"><icon name="list" :size="16"></icon> Últimos asientos</h3>
            <div v-for="a in libro.ultimos" :key="a.id" class="item">
              <div class="u-bc650798">
                <div>
                  <div class="nm">{{ a.concepto }}</div>
                  <div class="det u-de0c8012">{{ fmtFecha(a.fecha) }} · {{ a.cuentaDebe }} ← {{ a.cuentaHaber }}</div>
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
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFecha } from '../utils/formato';
import { plural } from '../utils/texto';
import { toastMsg } from '../utils/toast';
import { useConfigStore } from '../stores/useConfigStore';
import { useCierresStore } from '../stores/useCierresStore';
import { cargarTurnosDormido, useTurnosDormido } from '../stores/empleadosDormidos';
import type { Turno, Venta } from '../types';
import { useFiadosStore } from '../stores/useFiadosStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useCuadre } from '../composables/useCuadre';
import { usePaginacion } from '../composables/usePaginacion';
import { useCompararPeriodos } from './resumenes/useCompararPeriodos';
import { useLibroDiarioResumen } from './resumenes/useLibroDiarioResumen';
// Async: ni el componente ni Chart.js entran al abrir Resúmenes; solo
// al tocar «Ver gráficos» (v-if de arriba).
const GraficosResumenes = defineAsyncComponent(() => import('./resumenes/GraficosResumenes.vue'));
import { fmtVariacion } from '../services/comparacion';
import { db } from '../db';
import { regenerarAsientos } from '../services/libroDiario';

const router = useRouter();
const configStore = useConfigStore();
const cierresStore = useCierresStore();
// Dormir de verdad (ADR-0015): el store de turnos solo se carga si
// llega el cuadre enlazado de un turno (?turno=); sin eso, reposo.
const turnosStore = useTurnosDormido();
const fiadosStore = useFiadosStore();
const ventasStore = useVentasStore();
const route = useRoute();

const sec = 'resumenes';
const cfg = configStore.cfg;

// ===== CIERRES (selector de período) =====
// Solo cierres vigentes: un deshecho reabrió su período y un
// descartado era el mismo período que el elegido; ofrecerlos como
// «período cerrado» mostraría una ganancia que ya no cuenta.
const cierresOrdenados = computed(() =>
  cierresStore.cierresOrdenados.filter((c) => !c.deshechoEn && !c.descartadoPorSolape)
);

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
} = useCuadre();

// ===== COSTO / GANANCIA CON DESGLOSE =====
// Un solo selector «Por ventas / Por productos» cambia el desglose de
// AMBOS botones (costo y ganancia).
const graficosAbiertos = ref(false);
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

// SIMPLIFICAR 16 (2026-12-22): las listas que crecen con el período
// (desglose por productos, desglose por ventas y cuadre por producto)
// paginan 20/pág + «Mostrar más» con usePaginacion, como el resto de
// historiales. El desglose de costo y el de ganancia muestran las
// mismas filas: comparten paginador y el botón de cualquiera de los
// dos avanza ambos. Al cambiar período, modo o filtro se vuelve a la
// primera página. Los totales no se tocan: se calculan sobre la
// lista entera, no sobre lo mostrado.
const pagDesgloseProductos = usePaginacion();
const cuadreDesgloseMostrados = computed(() => pagDesgloseProductos.itemsMostrados(rep.resultado?.cuadre ?? []));
const desgloseProductosHayMas = computed(() => pagDesgloseProductos.hayMas(rep.resultado?.cuadre ?? []));
const desgloseProductosRestantes = computed(() => pagDesgloseProductos.restantes(rep.resultado?.cuadre ?? []));
const pagDesgloseVentas = usePaginacion();
const ventasDesgloseMostradas = computed(() => pagDesgloseVentas.itemsMostrados(ventasEnRango.value));
const desgloseVentasHayMas = computed(() => pagDesgloseVentas.hayMas(ventasEnRango.value));
const desgloseVentasRestantes = computed(() => pagDesgloseVentas.restantes(ventasEnRango.value));
const pagCuadre = usePaginacion();
const cuadreMostrado = computed(() => pagCuadre.itemsMostrados(cuadreVisible.value));
const cuadreHayMas = computed(() => pagCuadre.hayMas(cuadreVisible.value));
const cuadreRestantes = computed(() => pagCuadre.restantes(cuadreVisible.value));
watch([modoDesglose, soloConMovimiento, () => rep.fechaInicio, () => rep.fechaFin], () => {
  pagDesgloseProductos.reset();
  pagDesgloseVentas.reset();
  pagCuadre.reset();
});

/** Costo total (FIFO) de una venta: suma de it.costo, sin anulados. */
function costoVenta(v: Venta): number {
  return m(v.items.reduce((s, it) => s + (it.anulado ? 0 : n(it.costo)), 0));
}

function gananciaVenta(v: Venta): number {
  return m(n(v.total) - costoVenta(v));
}

// Frente 22 (135): deuda TOTAL mostrada junto a la ganancia, sin
// confundirla con ganancia del período. En un período cerrado es el
// `porCobrar` guardado en el cierre (su significado no cambia); en
// vivo, el total por cobrar de todos los fiados.
const deudaTotalMostrada = computed<{ monto: number; esCierre: boolean } | null>(() => {
  if (!rep.resultado) return null;
  const cierre = rep.periodoActivo ? cierresStore.cierres.find((c) => c.id === rep.periodoActivo) : undefined;
  if (cierre) return { monto: m(n(cierre.porCobrar ?? 0)), esCierre: true };
  return { monto: fiadosStore.totalPorCobrar, esCierre: false };
});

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
// ===== REPORTE DE ANULACIONES (#6, lote N1) =====
// Mismo período que el cuadre (rep.fechaInicio / rep.fechaFin): al
// cambiar las fechas el reporte se recalcula solo (computed).
const anulacionesAbierto = ref(false);
const reporteAnulaciones = computed(() => ventasStore.reporteAnulaciones(rep.fechaInicio || '', rep.fechaFin || ''));

const { cmpA, cmpB, comparacion, aplicarAtajoComparacion } = useCompararPeriodos(totalesRango);
const {
  libroAbierto,
  cargandoLibro,
  libroListo,
  libroSigueCuadre,
  libro,
  limpiarFiltroLibro,
  alCambiarFiltroLibro,
  seguirCuadreLibro,
  refrescarLibro,
} = useLibroDiarioResumen(rep);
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
      // Best-effort: si el chunk de turnos no carga, el cuadre por
      // turno enlazado no se genera, pero el libro y el resto de
      // Resúmenes cargan igual (antes el rechazo caía en el catch
      // general y el libro quedaba sin cargar).
      typeof route.query.turno === 'string'
        ? cargarTurnosDormido()
            .then(() => turnosStore.value.asegurarTurnos())
            .catch((e) => console.warn('resúmenes: no cargó el chunk de turnos', e))
        : Promise.resolve(),
      ventasStore.asegurarVentas(),
    ]);
    libro.asientos = filas.sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    refrescarLibro();
    // ?turno=<id>: cuadre de un turno cerrado, pedido desde Turnos y
    // empleados (PanelTurno → «Ver cuadre del turno»).
    const turnoId = route.query.turno;
    const turno: Turno | undefined =
      typeof turnoId === 'string' ? turnosStore.value.turnos.find((t) => t.id === turnoId) : undefined;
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
