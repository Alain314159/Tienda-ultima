# ADR-0016: Sin socios — un solo «movimiento del dueño» en la superficie (2026-12-22)

> **Lector:** quien mantiene la app o su asistente de IA. · **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` · **Última revisión:** 2026-12-22 · **Estado:** aceptada

Fecha: 2026-12-22

## Estado

Aceptado. Decisión de Alain el 2026-12-22, al responder las decisiones
del análisis «Tienda Pro para una sola persona» (2026-12-20): la tienda
es solo suya, **sin socios**. Sí fía (los fiados se quedan), empleados
tal vez en el futuro (ADR-0015 sigue), sincronización por nube y WiFi
se queda, no usa escáner, y PDF/gráficos quedan delegados en Muse.

## Contexto

Caja estaba diseñada para socios: tarjeta «Socios activos», formulario
de socio con porcentaje y aporte inicial, lista de socios con
buscador, «Repartir ganancia entre socios» con vista previa, tarjeta
«Aportes sin asignar» con selector de socio, y selectores de socio en
los modales de retiro y aporte. Resúmenes tenía un bloque «Reparto
entre socios», el PDF del cuadre una tabla de reparto, y la búsqueda
global indexaba socios. Además, sacar dinero obligaba a elegir entre
«ganancia» y «capital», dos conceptos de empresa para una sola
persona.

El modelo de datos, en cambio, está entrelazado con el dinero: el
aporte inicial de un socio activo suma en caja y en capital
(`saldoCajaDe`, `aportesTotal`), un reparto escribe distribuciones y
un retiro espejo que baja la ganancia disponible y la caja, y las
tablas `socios` y `distribuciones` viajan por sync (nube y WiFi), se
validan al llegar (`validacionRemota`) y entran en los respaldos con
sus claves foráneas (`validarEsquema`). Simplificar el modelo
(borrar tablas o inventar un tipo de retiro nuevo) rompería la
compatibilidad con un respaldo viejo y con otro teléfono que siga en
la versión anterior durante la OTA: sus filas de socio/distribución
llegarían a una app que ya no las acepta, y un `tipoRetiro` nuevo
quedaría fuera de los sumatorios de disponible de la versión anterior.

## Decisión

### Superficie: un solo concepto

- Fuera el bloque de socios/reparto y todo selector de socio: Caja
  (cabecera, formulario, lista, reparto, «Aportes sin asignar»,
  selectores en modales), Resúmenes (bloque de reparto), PDF del
  cuadre (tabla de reparto) y búsqueda global (índice de socios).
- Capital, retiros y distribuciones se muestran como **«movimiento
  del dueño»**: **Meter dinero** y **Sacar dinero**, sin elegir
  ganancia o capital. La pantalla muestra «Puedes sacar ahora» (el
  menor entre el disponible total del dueño y el efectivo en caja) y
  lo por cobrar a clientes. Inicio muestra «Puedes sacar» y «Sacado»;
  el PDF, «Dinero metido por el dueño», «Dinero sacado por el dueño» y
  «Puedes sacar».
- El historial de Caja tiene un solo tipo, «Movimiento del dueño»
  (más «Gasto»): las filas viejas se leen todas, con el mismo monto y
  el mismo signo que antes, y el nombre guardado en una fila vieja se
  conserva en el detalle como registro histórico.

### Modelo: no se toca

- Las tablas `socios`, `distribuciones`, `capital` y `retiros`, sus
  campos (`socioId`, `socioEliminado`, `tipoRetiro`, `socios[]`), la
  lista de tablas sincronizables, la validación remota, los respaldos
  y el libro diario quedan **exactamente igual**. Ningún movimiento
  viejo se pierde ni cambia de total.
- Meter dinero escribe la fila de `capital` de siempre, sin `socioId`.
- Sacar dinero (`registrarSalidaDueno`) escribe una fila en `retiros`
  —o dos si la salida cruza de la ganancia al capital— con los
  `tipoRetiro` de siempre (`ganancia` primero, resto `capital`) y
  `socioId` nulo, en una sola transacción con validación de datos
  frescos (disponible total y efectivo en caja), igual que el antiguo
  retiro. El tope es ganancia disponible + capital disponible: con
  pérdida la salida sale del capital; nunca por encima de la suma ni
  del efectivo en caja.
- El store de socios (`useSociosStore`, reparto, eliminar socio) se
  conserva como modelo: un teléfono en la versión anterior puede
  seguir repartiendo o creando socios durante la OTA, y esta versión
  lo cuenta igual en caja e historial.

## Consecuencias

- La app diaria es de una persona: en Caja ya no hay nada de socios
  que mantener ni porcentajes que sumar 100.
- Compatibilidad demostrada en
  `tests/sin-socios-movimiento-dueno.test.js`: con datos viejos de
  socios (aportes iniciales, aportes con socio, retiros de
  ganancia/capital, un reparto con sus distribuciones) la caja, el
  disponible y la suma con signo del historial son los de antes; las
  filas viejas de socio/distribución y las nuevas de meter/sacar pasan
  la misma validación remota que usa el otro teléfono.
- Si algún día hay socios de verdad, la superficie se puede reponer
  sobre el mismo modelo sin migración de datos.
