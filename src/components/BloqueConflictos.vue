<template>
  <!-- «Ventas en conflicto» (Lote A8): vive en su vista propia
       (/ventas-conflicto, oleada 1 punto 3, alcanzable también con las
       cuentas desactivadas) y además arriba de TiendaAhoraView cuando
       las cuentas están activas. -->
  <div id="ref-conflictos">
    <p v-if="cargando" class="muted">Revisando conflictos…</p>
    <p v-else-if="ventasStore.ventasEnConflicto.length === 0" class="muted">Sin ventas en conflicto.</p>

    <div v-else class="card card-alerta">
      <h2 class="card-title">
        <icon name="alert" :size="18"></icon>
        Ventas en conflicto ({{ ventasStore.ventasEnConflicto.length }})
      </h2>
      <div class="info-box u-88ed4cc0">
        Cuando dos teléfonos venden la última unidad, la segunda venta no se borra: queda aquí para que la confirmes
        como fiado o encargo, o la anules y devuelvas el dinero. Las ventas que llegaron cuando su período ya estaba
        cerrado también caen aquí: se cuentan en el período actual al cerrarlo.
      </div>

      <div v-for="v in ventasStore.ventasEnConflicto" :key="v.id" class="conflicto">
        <div class="conflicto-head">
          <span class="badge" :class="v.estadoConflicto === 'sin-stock' ? 'badge-sin-stock' : 'badge-fuera-periodo'">
            {{ v.estadoConflicto === 'sin-stock' ? 'Sin stock' : 'Fuera de período' }}
          </span>
          <span class="muted">{{ fmtFH(v.fecha) }}</span>
          <strong>{{ fmt(v.total) }}</strong>
        </div>
        <p class="muted">{{ nombreVendedor(v) }} · {{ resumenItems(v) }}</p>
        <p v-if="v.estadoConflicto === 'sin-stock'" class="muted">
          Otra venta se llevó antes las unidades. Confírmala como fiado o encargo, o anúlala y devuelve el dinero.
        </p>
        <p v-else class="muted">
          Llegó cuando su período ya estaba cerrado: se contará en el período actual al cerrarlo. Si el cliente ya no la
          quiere, anúlala y devuelve el dinero.
        </p>
        <div class="acciones">
          <button class="btn ok btn-inline" @click="confirmarEncargo(v)">Confirmar como encargo</button>
          <button class="btn pri btn-inline" @click="confirmarFiado(v)">Confirmar como fiado</button>
          <button class="btn bad btn-inline" @click="anular(v)">Anular y devolver</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { db } from '../db';
import { useVentasStore, MOTIVOS_ANULACION } from '../stores/useVentasStore';
import { cargarEquipoDormido, useEquipoDormido } from '../stores/empleadosDormidos';
import { useUIStore } from '../stores/useUIStore';
import { resolverConflictosStock } from '../services/conflictos';
import { fmt, fmtFH } from '../utils/formato';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { itemsVenta, vendedorDeVenta } from '../types';
import type { Venta } from '../types';

const ventasStore = useVentasStore();
// Dormir de verdad (ADR-0015): el equipo solo se carga si un
// conflicto lo vendió un empleado y hay que mostrar su nombre.
const equipo = useEquipoDormido();
const ui = useUIStore();
const cargando = ref(true);

onMounted(async () => {
  try {
    await ventasStore.asegurarVentas();
    // Re-juego al entrar: el stock pudo cambiar desde la última sincronización.
    await resolverConflictosStock(db);
    await ventasStore.cargarVentas();
    if (ventasStore.ventasEnConflicto.some((v) => vendedorDeVenta(v) !== 'jefe')) {
      await cargarEquipoDormido();
      await equipo.value.cargaEquipo.asegurar();
    }
  } catch (e) {
    console.warn('bloque-conflictos: no se pudo revisar', e);
  } finally {
    cargando.value = false;
  }
});

function nombreVendedor(v: Venta): string {
  const id = vendedorDeVenta(v);
  if (id === 'jefe') return 'Jefe';
  return equipo.value.empleadoPorId(id)?.nombre ?? 'Empleado';
}

function resumenItems(v: Venta): string {
  return itemsVenta(v)
    .filter((it) => !it.anulado)
    .map((it) => `${it.nombre} x${it.cantidad}`)
    .join(', ');
}

function confirmarEncargo(v: Venta) {
  ui.confirmar({
    titulo: 'Confirmar como encargo',
    tono: 'ok',
    msg: `La venta de ${fmt(v.total)} queda como encargo: el cliente lo recoge o lo paga luego. Ya no contará como falta de stock.`,
    onOk: async () => {
      try {
        await ventasStore.resolverConflicto(v.id, 'encargo');
        toastMsg('Venta confirmada como encargo');
      } catch (e) {
        toastMsg(mensajeErrorClaro(e), TOAST.BAD);
      }
    },
  });
}

function confirmarFiado(v: Venta) {
  void (async () => {
    let cliente: string | null = null;
    while (cliente === null) {
      const r = await ui.preguntar({
        titulo: 'Confirmar como fiado',
        msg: '¿A nombre de quién queda el fiado? La venta deja de contar como falta de stock y el cliente queda debiendo.',
        placeholder: 'Nombre del cliente',
        modo: 'nombre',
      });
      if (r === null) return;
      if (r.trim()) {
        cliente = r.trim();
      } else {
        toastMsg('El nombre del cliente es obligatorio para el fiado', TOAST.BAD);
      }
    }
    const nombreCliente = cliente;
    ui.confirmar({
      titulo: 'Confirmar como fiado',
      msg: `La venta de ${fmt(v.total)} queda como fiado de «${nombreCliente}».`,
      onOk: async () => {
        try {
          await ventasStore.resolverConflicto(v.id, 'fiado', nombreCliente);
          toastMsg('Venta confirmada como fiado');
        } catch (e) {
          toastMsg(mensajeErrorClaro(e), TOAST.BAD);
        }
      },
    });
  })();
}

function anular(v: Venta) {
  // Operación destructiva (restaura stock y hay que devolver el dinero):
  // mismo PIN que la anulación en Ventas, motivo obligatorio y confirmación.
  ui.pedirPin(() => {
    void (async () => {
      let motivo: string | null = null;
      while (motivo === null) {
        const r = await ui.preguntar({
          titulo: 'Motivo de la anulación',
          msg: '¿Por qué se anula esta venta? El motivo queda guardado en el historial y en el reporte de anulaciones. Toca un motivo o escribe otro.',
          placeholder: 'Ej. cliente se arrepintió',
          opciones: [...MOTIVOS_ANULACION],
        });
        if (r === null) return;
        if (r.trim()) {
          motivo = r.trim();
        } else {
          toastMsg('El motivo es obligatorio para anular la venta', TOAST.BAD);
        }
      }
      const motivoFinal = motivo;
      ui.confirmar({
        titulo: 'Anular venta y devolver',
        tono: 'bad',
        msg: `¿Anular esta venta por completo? Motivo: «${motivoFinal}». Se restaura el stock y hay que devolver ${fmt(v.total)} al cliente.`,
        onOk: async () => {
          try {
            await ventasStore.anularVenta(v.id, motivoFinal, {
              permitirPeriodoCerrado: v.estadoConflicto === 'fuera-periodo',
            });
            toastMsg('Venta anulada');
          } catch (e) {
            toastMsg(mensajeErrorClaro(e), TOAST.BAD);
          }
        },
      });
    })();
  });
}
</script>

<style scoped>
/* Bloque destacado: borde rojo para que salte a la vista cuando hay
   conflictos pendientes (es lo primero que tiene que ver el jefe). */
.card.card-alerta {
  border-color: var(--bad);
}

.conflicto {
  border: 1px solid var(--brd);
  border-radius: 0.6rem;
  padding: 0.7rem 0.8rem;
  margin-top: 0.6rem;
}

.conflicto-head {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.badge {
  font-size: 0.8rem;
  font-weight: 600;
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
}

.badge-sin-stock {
  background: #fde8e8;
  color: var(--bad-txt);
}

.badge-fuera-periodo {
  background: #fef3c7;
  color: var(--warn-txt);
}

.acciones {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
  margin-top: 0.5rem;
}
</style>
