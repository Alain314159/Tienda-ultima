# ADR-0017: Recorte de escáner, PDF y gráficos de Inicio

> **Lector:** quien mantiene la app o su asistente de IA. · **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` · **Última revisión:** 2026-12-22 · **Estado:** aceptada


- **Estado:** Aceptado
- **Fecha:** 2026-12-22

## Contexto

Análisis «Tienda Pro para una sola persona» (2026-12-20, zonas 2 y 5):
el escáner de código de barras costaba ZXing (362 KiB bajo demanda)
por 162 líneas propias; la exportación PDF, jsPDF + autotable
(416 KiB) más arrastres que nunca se ejecutan (html2canvas, canvg,
purify, 373 KiB); los gráficos de Inicio cargaban Chart.js en la
pantalla diaria y las recomendaciones (~20 tipos) obligaban a
materializar el historial entero en memoria en cada arranque.

Decisiones de Alain (2026-12-22): **no usa el escáner**. Sobre PDF y
gráficos delegó en Muse («decide tú»).

## Decisión

- **Escáner fuera** (decisión de Alain): sin ZXing, sin ajuste, sin
  botón ni diálogo en Ventas. El campo `codigo` del producto se queda
  como dato (buscable por el buscador, va en el CSV). Un respaldo o
  sync viejo con `escanerCodigoActivo` se tolera: el campo se ignora
  al importar, sin aviso ni rotura.
- **PDF fuera entero** (decisión de Muse por delegación de Alain):
  sin exportación PDF del cuadre ni PDF del recibo, sin jsPDF,
  autotable ni sus arrastres. El recibo se comparte por WhatsApp o se
  copia como texto; la exportación **CSV de productos se queda**.
- **Gráficos fuera de Inicio, en Resúmenes bajo demanda** (decisión
  de Muse por delegación de Alain): Chart.js no carga en el arranque
  ni al abrir Resúmenes; solo al tocar «Ver gráficos».
- **Inicio solo avisos útiles**: stock bajo/agotado, fiados vencidos
  y caja sin cerrar. Ninguno necesita el historial: salen de datos ya
  cargados o del agregado de arranque, así que el arranque ya no
  materializa ventas/compras/gastos/ajustes/movCaja/cierres enteros
  en idle para las recomendaciones.
- El QR/jsQR de emparejamiento por sync **no se toca** y sigue en el
  precache.

## Consecuencias

- Chunks retirados del build: zxing-vendor, jspdf, autotable,
  html2canvas, canvg y purify (medido en el informe de la zona).
- Quien quisiera un PDF del cuadre usa el CSV o una captura; quien
  escaneaba códigos busca por nombre o teclea el código.
- Las anomalías descartadas de reglas retiradas quedan en la cfg sin
  efecto (inofensivas); `anomaliasDescartadas` sigue valiendo para los
  tres avisos.
