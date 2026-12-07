# ADR-0007: Devoluciones de cliente — solo el jefe

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-07 · **Estado:** retirada 2026-12-07 (ver nota)

> **Nota 2026-12-07 — DECISIÓN RETIRADA por orden de Alain.** La sección
> Devoluciones se eliminó por completo: Alain dijo que es innecesaria
> porque anular la venta (o un solo producto) en Ventas ya hace lo
> mismo. Devolver ahora ES anular con el motivo «Devolución del
> cliente» (preset del prompt de anulación, `MOTIVOS_ANULACION`), y el
> informe de anulaciones agrupa por motivo, así las devoluciones se
> distinguen de los errores. La ruta `/devoluciones`, la vista, el
> servicio, el store, la tabla Dexie `devoluciones` (borrada en la
> v17) y los asientos del libro diario se eliminaron; los respaldos
> viejos que traigan devoluciones avisan al importar que esos
> registros no se restauran. Este ADR se conserva como historia: lo
> que dice abajo describe la sección como existía, no como existe.

Fecha: 2026-12-07

## Estado

Aceptado

## Contexto

La falta #1 del segundo informe de mercado: el cliente trae un producto
de vuelta días después de comprarlo. Sin devoluciones registradas, el
stock y la caja se descuadraban a mano. Con empleados vendiendo, la
devolución es el hueco por donde se pierde dinero y stock: un empleado
podría "devolver" ventas que nunca volvieron y quedarse con el dinero,
o devolver stock que nunca entró.

La devolución NO es una anulación: anular borra una venta que nunca
debió cobrarse (con PIN, en el momento); devolver es un hecho posterior,
con el producto físico de vuelta en el estante y el dinero de vuelta en
la mano del cliente. El segundo informe preguntaba: "¿Quién puede hacer
devoluciones: solo el jefe, o el empleado con PIN?".

## Decisión

- **Por defecto, SOLO EL JEFE puede hacer devoluciones.** El guard del
  router bloquea la ruta `/devoluciones` en modo empleado y la vista
  pide el PIN si hay uno configurado (igual que al anular). Si Alain
  dice otra cosa, se cambia en un solo sitio (`DevolucionesView.vue` +
  `services/devoluciones.ts`).
- **Cada devolución queda registrada con quién, qué, cuánto y por qué:**
  tabla `devoluciones` (Dexie v15) con `ventaId`, `items`, `monto`,
  `costoDevuelto`, `motivo` (obligatorio) y `realizadoPor`. La venta
  queda marcada `estadoDevolucion` (`parcial`/`total`) pero su total y
  su ganancia NO cambian.
- **Efectos atómicos (una transacción):** el stock vuelve a los lotes
  (FIFO al revés: se restaura primero el último lote consumido), el
  dinero sale de la caja (movCaja de salida) y el Libro Diario revierte
  el ingreso (debe Ingresos, haber Caja) y el costo (debe Inventario,
  haber Costo de ventas). El movCaja es espejo de la devolución y no se
  cuenta dos veces como ajuste de caja.
- **Solo ventas en efectivo.** Una venta fiada o por transferencia no
  tiene su dinero en la caja: devolverla exigiría tocar el fiado o el
  banco, y eso queda para después (se rechaza con mensaje claro).
- **Las devoluciones NO se sincronizan** (como los clientes): son
  locales a este teléfono. La venta SÍ viaja con su `estadoDevolucion`
  y el movCaja de salida también viaja, así que el saldo de caja cuadra
  en todos lados; en el otro teléfono el egreso se ve como ajuste de
  caja hasta que la devolución llegue por respaldo. Sí viajan en el
  respaldo (export/import/validación).

## Consecuencias

- Positivas: el hueco de dinero y stock queda cerrado y auditado; el
  libro sigue cuadrando (la venta y su devolución se cancelan); la
  operación es atómica (un apagón a mitad no deja nada a medias).
- Negativas: un empleado no puede devolver ni con PIN (si Alain lo
  pide, se abre); las devoluciones de ventas fiadas o por transferencia
  aún no existen; la devolución no se ve en el otro teléfono hasta
  restaurar un respaldo.
