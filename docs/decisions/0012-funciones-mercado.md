# ADR-0012: Funciones de mercado (decisiones 2026-12-06/07)

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-15 (oleada 2: E8 cerrado en docs y UI como compras solo en efectivo; I15 sigue pendiente de decisión concreta) · **Estado:** aceptada (parcialmente implementada)
>
> **Nota 2026-12-07:** la parte de devoluciones de este ADR quedó
> retirada con ADR-0007: Alain ordenó eliminar la sección Devoluciones
> por innecesaria (anular en Ventas ya hace lo mismo) y devolver ahora
> es anular con el motivo «Devolución del cliente». El resto de las
> decisiones de este ADR sigue vigente.
>
> **Nota 2026-12-08 (revisión final):** la venta SÍ guarda quién
> vendió (`Venta.vendedor`, `src/types/index.ts`; convención D10) y
> el informe de anulaciones sí se puede desglosar por empleado. La
> frase de «Consecuencias» que decía lo contrario era falsa y se
> corrigió abajo. La «sugerencia de reposición» ya no existe: la
> sección Reposición se eliminó por orden de Alain el 2026-12-07
> (ver «Estado de implementación»). «Sí mayorista» sigue siendo
> decisión de negocio, pero no hay código: «mayorista» tiene cero
> ocurrencias en `src/` y en el Manual.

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
  vender (`@zxing/browser` + `@zxing/library`, librerías web — no
  es un plugin de Capacitor); el recibo es un comprobante digital
  por venta (tienda, fecha, productos, total y vuelto, compartible
  por WhatsApp), no una factura formal.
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
  pequeña (fiados con cliente, peso) sin convertirse en un sistema
  grande; lo desactivado por defecto no estorba a quien no lo usa.
- Negativas: el directorio de clientes no se sincroniza aún (cada
  teléfono tiene el suyo); **«solo efectivo» ya es realidad de la
  UI desde el 2026-12-09 (ADR-0014, cierre de decisiones): el cobro
  solo ofrece efectivo y fiado, y el gasto solo efectivo** (la venta
  por transferencia/tarjeta se registra y no entra a caja solo en
  datos viejos; el gasto por transferencia/tarjeta acredita
  Banco/Tarjeta desde FIX-A, también solo en datos viejos) **y las
  compras no tienen método de pago porque toda compra es en
  efectivo (E8 resuelto por la misma decisión)**. No se tocó la UI
  hasta esa fecha: cambiarla era decisión de Alain, no de esta
  revisión.
- Neutras: categorías de producto solo documentadas (§7.1).

## Estado de implementación

- Integrados 2026-12-06/07 (I = primer informe, N = segundo;
  la numeración anterior mezclaba los dos): directorio de clientes
  (I1), código de barras (I3), CSV (I7), venta rápida (I9), comparar
  período (I16), crear producto desde búsqueda (E19), cobranza por
  WhatsApp (N2), límite de crédito (N5), recibo de abono (N8), venta
  por peso (N3), motivo de anulación (N6), favoritos/más vendidos
  (N7), devoluciones solo jefe (eliminadas 2026-12-07, ver nota
  arriba) y conteo de billetes (N9, ADR-0007).
- **Reposición: DESCARTADA.** La «sugerencia de reposición con
  borrador de pedido» que este documento daba por integrada NO
  existe en el código (cero ocurrencias de «reposición» en `src/`):
  Alain ordenó eliminar la sección Reposición el 2026-12-07.
- **Mayorista: decisión sin código y sin mecánica decidida.**
  ADR-0012 dice «sí mayorista», pero no hay precios por tipo de
  cliente en la app («mayorista» tiene cero ocurrencias en `src/` y
  en el Manual) ni está decidido si el precio mayorista sería por
  tipo de cliente o por cantidad/umbral, ni cómo se aplicaría al
  vender. La oleada 2 (2026-12-15) lo revisó y lo dejó pendiente de
  decisión concreta de Alain en vez de inventar la mecánica.
- Pendiente de verificar: integración del recibo digital (#4,
  worktree m3) y sincronización del directorio de clientes.
- Para después (documentado, no implementado): etiquetas PDF con
  código de barras, notificaciones push (verificar primero que
  lleguen al teléfono desde Cuba), órdenes de compra a proveedor,
  combos/paquetes, exportar ventas a CSV, auto-bloqueo por
  inactividad.
