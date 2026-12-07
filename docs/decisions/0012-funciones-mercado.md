# ADR-0012: Funciones de mercado (decisiones 2026-12-06/07)

> **Nota 2026-12-07:** la parte de devoluciones de este ADR quedó
> retirada con ADR-0007: Alain ordenó eliminar la sección Devoluciones
> por innecesaria (anular en Ventas ya hace lo mismo) y devolver ahora
> es anular con el motivo «Devolución del cliente». El resto de las
> decisiones de este ADR sigue vigente.

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-07 · **Estado:** aceptada (parcialmente implementada)

Fecha: 2026-12-06

## Estado

Aceptado. Parcialmente implementado (ver «Estado de implementación»
al final).

## Contexto

Dos informes de mercado (2026-12-06) compararon Tienda Pro con
Loyverse, Square, Kyte, Odoo, Dolibarr y eHopper y encontraron 18 + 15
funciones que faltan. Alain decidió el 2026-12-06 cuáles se hacen,
cuáles se documentan para el futuro y cuáles no se hacen. Sus hechos
de negocio: **sin perecederos; sí mayorista; solo efectivo**.

## Decisión

- **Directorio de clientes SOLO para fiados.** Solo las personas que
  deben o han debido. No es un directorio general de clientes: un
  cliente que siempre paga en efectivo no entra. (Tabla `clientes`,
  Dexie v14; los clientes NO se sincronizan aún.)
- **Código de barras y recibo digital: se hacen, DESACTIVADOS por
  defecto.** Se activan en Ajustes. El escaneo usa la cámara al
  vender (`@capacitor/barcode-scanner` + `@zxing/browser`); el recibo
  es un comprobante digital por venta (tienda, fecha, productos, total
  y vuelto, compartible por WhatsApp), no una factura formal.
- **Venta por peso.** Los productos marcados «por peso» se venden en
  decimales (media libra, 0.5 kg) y el stock se valida en la misma
  unidad.
- **Devoluciones solo el jefe.** Ya decidido en ADR-0007; no se
  repite aquí.
- **Victorias rápidas que se hacen:** exportar/importar CSV
  (`papaparse`), venta rápida, comparar con el período anterior y
  crear producto desde una búsqueda sin resultados.
- **También se hacen (segundo informe):** cobranza de fiados por
  WhatsApp, límite de crédito por cliente (vacío = sin límite),
  motivo de anulación obligatorio + reporte de anulaciones, más
  vendidos/favoritos en Ventas, recibo de abono y conteo de billetes
  en el arqueo.
- **Multi-tienda: SOLO analizar, no implementar.** Es el cambio más
  grande documentado (ver `MEJORAS-PENDIENTES.md` §7.2 y el análisis
  en `~/workspace/your_files/analisis-multi-tienda.md`).
- **Tienda en línea, nómina y facturación formal: SOLO documentar**
  para el futuro (`MEJORAS-PENDIENTES.md` §7.3–7.5). No se
  implementan.
- **No se hace:** venta en USD, SMS de marketing, modo quiosco,
  pedido en línea al proveedor.

## Consecuencias

- Positivas: la app cubre lo que el mercado exige para una tienda
  pequeña (fiados con cliente, peso, devoluciones, reposición) sin
  convertirse en un sistema grande; lo desactivado por defecto no
  estorba a quien no lo usa.
- Negativas: el directorio de clientes no se sincroniza aún (cada
  teléfono tiene el suyo); el informe de anulaciones no se desglosa
  por empleado (la venta no guarda quién vendió y los turnos siguen
  desactivados).
- Neutras: categorías de producto solo documentadas (§7.1).

## Estado de implementación

- Integrados 2026-12-06/07: directorio de clientes (#1), código de
  barras (#3), CSV (#7), venta rápida (#9), comparar período (#16),
  crear producto desde búsqueda (E19), cobranza por WhatsApp (#2),
  límite de crédito (#5), recibo de abono (#8), venta por peso,
  motivo de anulación, favoritos/más vendidos (N1), devoluciones
  solo jefe (eliminadas 2026-12-07, ver nota arriba) y conteo de billetes (N3, ADR-0007), sugerencia de
  reposición con borrador de pedido.
- Pendiente de verificar: integración del recibo digital (#4,
  worktree m3) y sincronización del directorio de clientes.
- Para después (documentado, no implementado): etiquetas PDF con
  código de barras, notificaciones push (verificar primero que
  lleguen al teléfono desde Cuba), órdenes de compra a proveedor,
  combos/paquetes, exportar ventas a CSV, auto-bloqueo por
  inactividad.
