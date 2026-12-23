# ADR-0018: Corregir un arqueo con movimiento compensatorio fechado hoy

> **Lector:** quien mantiene la app o su asistente de IA. · **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` · **Última revisión:** 2026-12-23 · **Estado:** aceptada

- **Estado:** Aceptado
- **Fecha:** 2026-12-23

## Contexto

Salida a errores (diseño 2026-12-23, §3.3): un arqueo mal tecleado o
mal contado no tenía salida. La fila del arqueo es el registro del
conteo, pero el dinero se mueve por su movimiento «Ajuste por arqueo»
en `movCaja`: todos los lectores (saldo de caja, ajustes de arqueo del
período, ganancia, cierre, libro diario) leen el movimiento, no la
fila. Corregir solo la fila de un arqueo de un período ya cerrado no
cambiaría la ganancia disponible (la foto del cierre no se recalcula
y los lectores del período actual filtran por fecha), y reescribir el
cierre rompería la historia contable. Además el arqueo no guardaba el
id de su movimiento y «Últimos arqueos» solo mostraba 5, sin «Ver
más»: un error viejo ni siquiera se veía.

## Decisión

- **Un solo camino en período actual y cerrado.** La fila del arqueo
  se corrige en su sitio (contado y diferencia nuevos, rastro
  `correcciones[]` con antes/después, motivo y fecha) y el efecto en
  caja y ganancia va en un **movimiento compensatorio fechado hoy**
  con id determinista `mc-corr-arq-<arqueoId>` y concepto que empieza
  por «Ajuste por arqueo: corrección del arqueo del …». Todos los
  lectores actuales lo cuentan en el período actual sin cambiar una
  línea de lectores; un cierre apoyado en ese arqueo no se reescribe
  y la corrección entra en el período actual.
- **El compensatorio se recalcula contra la diferencia original**
  (la de la primera corrección, o la de la fila si nunca se corrigió),
  nunca se apila otra reversión. Si el delta total queda en 0, el
  compensatorio queda con monto 0 y no se borra: sin lápidas ni
  resurrecciones al re-corregir o al sincronizar. El id determinista
  hace que dos teléfonos corrigiendo lo mismo escriban la misma fila
  y gane una sola versión por LWW: no hay doble reversión. Las dos
  escrituras (arqueo y compensatorio) van adyacentes en una sola
  transacción con `cambios` en el alcance.
- **Anular es llevar el contado a lo que el sistema esperaba**
  (`cajaSistema` original, que no se recalcula: lo que se corrige es
  el conteo). Llega igual por el botón «Anular» del diálogo que
  tecleando ese valor a mano: manda el valor, no el botón. Un arqueo
  anulado se revive escribiendo otro contado. Doble toque con el
  mismo valor es no-op en el store y no añade rastro.
- **El conteo por billetes se retira al rastro** (`billetesAntes` de
  la corrección) al corregir el total, porque la validación de sync,
  servidor y respaldo exige que la suma de `billetes` sea
  `cajaFisica`. El conteo anterior queda guardado y visible en la
  línea de rastro del historial.
- **La caja puede quedar negativa al revertir**, con aviso en el
  resumen del diálogo antes de guardar («Ojo: la caja quedará en …
  porque ese dinero ya se usó»). Bloquear dejaría el error sin salida
  justo cuando el dinero ya se gastó.
- **El arqueo guarda `movId`** (id de su movimiento de ajuste) desde
  esta corrida; los viejos sin `movId` se corrigen igual porque el
  compensatorio no necesita el original. «Últimos arqueos» muestra 5
  y «Ver más» de 10 en 10, con botón visible «Corregir» en cada fila.
- **Sin migración Dexie, sin tablas nuevas, sin tocar SQL ni subir
  `VERSION_RESPALDO`** (sigue en 17): los campos nuevos son opcionales
  dentro de la fila y los invariantes numéricos se conservan. Un
  respaldo viejo importa igual, un respaldo nuevo importa incluso en
  la versión anterior (el compensatorio es un «Ajuste por arqueo»
  normal y los totales ya van corregidos) y el teléfono viejo durante
  la OTA lee caja y ganancia correctas sin saber qué es una
  corrección.

## Consecuencias

- Corregir un arqueo mueve la caja y la ganancia del período actual
  en el delta del conteo corregido, sea el arqueo de hoy o de un
  período cerrado. La foto del cierre viejo (`cajaFinal`, ganancia)
  no se reescribe: era la foto de ese día.
- Corregir un arqueo viejo no invalida los arqueos posteriores: cada
  uno contó el físico real de su momento. Si el dinero apareció o
  desapareció después, eso es un arqueo nuevo, no una corrección.
- Riesgo residual LWW acotado: correcciones distintas simultáneas en
  dos teléfonos antes de sincronizar dejan una sola versión ganadora
  del arqueo y del compensatorio (escrituras adyacentes); el
  historial lo muestra y se repara corrigiendo de nuevo.
- El libro diario no necesita generación nueva para el arqueo: el
  compensatorio asienta solo como ajuste de caja fechado hoy, y al
  quedar en monto 0 su asiento desaparece en la regeneración.
