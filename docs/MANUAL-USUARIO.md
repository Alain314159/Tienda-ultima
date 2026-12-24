# Manual de usuario — Tienda Pro

> **Lector:** quien usa la app ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-23 (oleada 2, versión 7.4.0: capitalizar ganancias y tarjeta Valor estimado de la tienda, corregir movimiento del dueño, compras con precarga de la última compra, margen en vivo, fecha retroactiva y corregir costo ya vendido, fiar lo que falta al cobrar y abono con fecha retroactiva, Maria/María no parten la deuda, deshacer el último cierre, gasto pagado con fondos personales y «No era gasto», ganancia bruta/neta honesta en Resúmenes. Antes el mismo día, navegación: Fiados en la barra con contador de vencidos, Compras y Clientes primeras en Más, atrás vuelve a la sección anterior y la app abre donde estabas el mismo día. Antes, 2026-12-22, UX de una persona: gasto y producto cortos, merma con buscador, Hoy en Inicio, repetir compra/gasto, dinero inicial, fiado con botones y Ajustes con Mantenimiento al fondo. Antes el mismo día, Compras: crear el producto si la búsqueda no lo encuentra y modificar el precio de venta desde la compra. Antes, 2026-12-16, oleada 4: versión 7.2.0; notificaciones programadas que suenan con la app cerrada. Antes, oleada 3: versión 7.1.0; clientes que sincronizan entre teléfonos y pantalla de Ventas en conflicto. Antes, oleada 2: botón atrás cierra los diálogos locales, Caja con lo diario primero, comparar dos períodos en Resúmenes, abonar desde la ficha del cliente y oferta de registrar la compra al crear un producto) · **Estado:** vigente

Guía de uso de la app, sección por sección. Todo funciona sin internet: los datos se guardan en el teléfono y la sincronización (nube o WiFi) es opcional. Los importes se muestran en la moneda configurada y las fechas se interpretan en la hora local del teléfono.

La barra inferior tiene cuatro secciones fijas — **Inicio, Ventas, Fiados, Inventario** — y el botón **Más**, que abre el resto, agrupado en tres grupos: **Tienda** (Compras, Clientes), **Finanzas** (Caja, Resúmenes) y **Ajustes**. Sobre **Fiados** aparece un contador rojo con los fiados vencidos (hasta «9+»); si no hay contador, no hay vencidos. Sobre **Más** aparece el contador de ventas en conflicto cuando hay alguna. Tocar la sección en la que ya estás sube al principio de la lista. Al abrir la app el mismo día vuelves a la sección donde estabas; en un día nuevo abre en **Inicio**, y si quedó un carrito a medias abre en **Ventas**. La **nube** se abre tocando el indicador de sincronización de la cabecera, y dentro de **Nube y sincronización** está **Pasar a otro teléfono sin internet** (Compartir por WiFi).

> **Consejo:** arriba de cada pantalla hay un icono de lupa para la búsqueda global (ver [Búsqueda global](#búsqueda-global)). El nombre de la tienda se cambia en **Ajustes**.
>
> **Botón atrás (Android):** cierra primero lo que tengas abierto (cobro, formulario de producto, opciones de un producto, abono de un fiado, ajustes…); si escribiste algo en un formulario, te pregunta antes de descartarlo, para que no pierdas lo tecleado, y atrás cancela esa pregunta sin perder lo escrito. Sin nada abierto, atrás vuelve a la sección anterior (no siempre a Inicio); en Inicio, minimiza la app. Desde la ficha de un cliente, atrás vuelve a la lista de clientes.

---

## Ventas

En **Ventas**, el carrito muestra primero lo último que añadiste: cada producto nuevo entra arriba y, si vuelves a añadir uno que ya está, su línea sube al frente con la cantidad sumada. La venta rápida también entra primero. Si una línea tiene el precio rebajado y vuelves a añadir ese producto, nace otra línea a precio normal arriba y la rebajada queda como estaba. El total y las cantidades no cambian por el orden, y si la app se cierra con el carrito a medias, al volver se restaura con el mismo orden.

## Inicio (dashboard)

Es la primera pantalla al abrir la app y muestra solo **hoy**, en filas compactas. Las cifras del período (ventas, compras, margen, ganancia del período) viven en **Resúmenes** y **Caja**.

- **Inversión / Ganancia disponible:** línea azul tocable con ambos saldos; lleva a Caja.
- **Hoy:** ventas de hoy (importe y número), ganancia de hoy (ventas de hoy menos costo y gastos de hoy), efectivo en caja, fiados que vencen hoy y si el arqueo de hoy está hecho o pendiente, sin cerrar nada.
- **Agotados / bajos:** fila discreta con el conteo; tocarla abre Inventario con ese filtro.
- **Accesos rápidos:** **Nueva venta**, **Nueva compra**, **Nuevo gasto**, **Registrar arqueo** y **Cobrar fiados**.
- **Avisos útiles:** solo tres — stock bajo o agotado, fiados vencidos y caja sin cerrar. Los gráficos viven en **Resúmenes → Ver gráficos**, bajo demanda.
- **Efectivo inicial en caja:** si la caja está a 0 y todavía no hay movimientos, Inicio solicita el importe; se registra como inversión. También puedes iniciar sin efectivo.

**Ruta:** **Más → Caja**.

Esta sección agrupa el movimiento del dueño, los gastos, la merma, el arqueo y el cierre de período. Lo diario va primero: la tarjeta **Merma, gastos y arqueo** abre la pantalla. La tienda es de una sola persona, sin socios (decisión del 2026-12-22): no hay bloque de socios ni reparto.

### Movimiento del dueño

- **Añadir inversión:** fondos personales que se incorporan a la tienda (al iniciar o para reforzar la caja). Escribe el monto y una nota opcional.
- **Retirar ganancias / Retirar inversión:** dos saldos separados, nunca mezclados. Cada uno tiene su retiro máximo (ganancia disponible / inversión) y además solo puede retirarse el efectivo en caja: lo que está en mercancía o cuentas por cobrar aún no es efectivo. El diálogo indica el saldo resultante de cada uno y lleva **Retirar el máximo**. Concepto obligatorio; PIN si está activo.
- **Capitalizar ganancias:** transfiere a inversión la ganancia disponible que decides no retirar (monto que escribes cada vez, con atajos **Todo**/**Mitad** y **Deshacer** en el aviso). No mueve efectivo: la ganancia disponible disminuye y la inversión aumenta en el mismo importe.
- **Valor estimado de la tienda:** tarjeta en Caja con el valor estimado según todo el historial: efectivo en caja, mercancía **a costo** (nunca a precio de venta) y cuentas por cobrar, en dos bloques (composición y origen) que suman lo mismo. No equivale al efectivo disponible.
- **Corregir un movimiento:** en el historial, añadir inversión, retirar y capitalizar ganancias tienen **Corregir**: escribe el monto correcto, indica el motivo y guarda; la frase de resumen precisa cómo quedará el efectivo en caja. Anular deja el importe en cero sin borrar el registro, con rastro de antes y después.
- La pantalla muestra **Inversión**, **Ganancia disponible**, **Efectivo en caja** y lo **por cobrar a clientes**. Si intentas retirar más que el saldo elegido o que el efectivo, el aviso indica el retiro máximo real de hoy.
- Los movimientos viejos de socios y repartos, si los hubiera de una versión anterior, siguen en el historial con su monto de siempre; no se pierde ninguno.

### Gastos y merma

1. Toca **Registrar gasto** (junto a **Registrar merma**), escribe el **concepto** y el **monto** y toca **Registrar gasto**. La categoría es opcional (sin elegir queda **Otros**) y la fecha y la nota están plegadas en **Más datos (opcional)**. El método de pago es **solo efectivo** (desde el 2026-12-09): el gasto **siempre sale de la caja** (sin interruptor «Sale de caja» desde el 2026-12-22) y descuenta automáticamente; al editar un gasto viejo pagado fuera de caja se conserva ese dato histórico. Las categorías son: Luz, Agua, Alquiler, Internet, Transporte, Publicidad, Mantenimiento, Limpieza u Otros.
2. Toca **Registrar merma**, busca el producto en el buscador (como en Compras), elige **Quitar (merma)** o **Añadir (sobrante)**, escribe la cantidad y confirma: la confirmación es una sola frase con la pérdida o el costo. El motivo viene puesto según el lado y se puede cambiar; no hay motivo «Vencimiento» porque no se venden perecederos. Los sobrantes con costo 0 no muestran pérdida en el historial. Si te equivocas al teclear un ajuste, en **Últimos ajustes** (con **Ver más** para los viejos) cada ajuste tiene botón **Corregir**: escribe la cantidad buena, revisa la frase de cómo quedará la existencia y guarda; también puedes **Anular este ajuste** en el mismo diálogo, y un ajuste anulado se revive escribiendo una cantidad. Si el ajuste es de un período ya cerrado, la corrección se registra hoy sin reescribir el cierre.
3. Toca **Registrar arqueo** para abrir el formulario de arqueo.

Si el gasto se pagó **con fondos personales** y no desde la caja, selecciona **Pagado con fondos personales**: se registra como inversión aportada y como gasto, sin mover el efectivo en caja (si el gasto supera el efectivo disponible, la app lo propone en el propio formulario, o **Añadir inversión** con el faltante, sin perder lo escrito). Un gasto del período abierto se puede **corregir** (monto o concepto, con rastro) desde el historial, y si en realidad **no era gasto** toca **No era gasto**: «Fue un retiro personal» lo convierte en retiro del propietario, y «Era mercancía para vender» lo entra como compra si sigue en la tienda. Los gastos afectan a la **ganancia neta** del período. La pantalla muestra el total por categoría **acumulado (todo el historial, no solo el período)**.

### Historial único

Un solo **Historial** cronológico agrupa los movimientos del propietario (inversión añadida, retiros y ganancias capitalizadas, incluidos los registros anteriores de socios y repartos) y los gastos, con una insignia de tipo en cada fila (los retiros se muestran con signo negativo). Tiene **buscador** (por nombre, fecha o monto) y **filtro por tipo** (Todos, Movimiento del dueño, Gasto). Desde ahí se puede **Repetir** un gasto (formulario precargado y editable, con fecha de hoy), editarlo o eliminarlo.

### Cerrar el día

En Caja, tarjeta **Cerrar el día**: registra el arqueo (**Registrar arqueo**), revisa el resumen de hoy (ventas, gastos, abonos, cuentas por cobrar y efectivo en caja) y el estado de la **copia fuera del teléfono** (al día o pendiente). Cerrar el día **no cierra el período ni modifica la ganancia acumulada**. Si el conteo fue incorrecto, **Corregir arqueo** permite corregirlo.

### Cerrar período

Es una acción distinta de cerrar el día, en su propia tarjeta **Cerrar el período**.

1. Toca **Cerrar período y empezar nuevo**. Si tienes el PIN activo, la app lo pide antes de confirmar, y el diálogo repite las cifras que se van a guardar (ventas y ganancia) y si contaste la caja hoy. Mientras los números cargan, o si la carga falló, el botón queda deshabilitado para no congelar cifras incompletas.
2. La app calcula el resumen completo del período (ventas, compras, gastos, mermas, ganancia) y lo guarda como **cierre**.
3. El período actual se reinicia: la fecha de inicio pasa a ser hoy y las cifras del dashboard empiezan desde cero.
4. Los cierres quedan guardados y se pueden consultar en la tarjeta **Historial de cierres** (que muestra también la caja que había al cerrar) y eligiendo ese período en el Cuadre por período (en Resúmenes).

Si cerraste por error, en **Historial de cierres** el último cierre lleva **Deshacer este cierre**: el período se reabre y los movimientos que ya hiciste en el período nuevo se quedan. Si dos teléfonos cerraron el mismo período, ninguno de los dos cierres suma hasta que elijas **Quedarme con este** en uno (el otro queda descartado a la vista): la ganancia nunca se suma dos veces.

**Antes de deshacer un cierre o de elegir entre dos cierres, actualiza la app en los dos teléfonos.** Un teléfono con una versión anterior no entiende que un cierre quedó deshecho o descartado: puede seguir contándolo en su ganancia y traerlo de vuelta al sincronizar. La app no puede saber qué versión tiene el otro teléfono, por eso el aviso aparece en el diálogo de confirmación y la actualización es cosa tuya.

> Cerrar el período no borra nada: ventas, compras y demás siguen en el historial. Solo marca el punto desde el que se cuentan las cifras del período actual. Si hay un turno abierto, la app avisa para que lo cierres antes y su cuadre quede en el historial del período.

## Resúmenes

**Ruta:** **Más → Resúmenes**.

La pantalla tiene las tarjetas **Cuadre por período**, **Comparar dos períodos**, **Anulaciones del período** y **Diagnóstico contable** (colapsado: dentro vive el libro diario).

### Período

Arriba, en la tarjeta de Cuadre por período, se elige el período del reporte: **Hoy, 7d, Mes, Mes ant, Año, Período actual** (desde la fecha de inicio del período hasta hoy) o cualquiera de los **períodos cerrados** anteriores. Ese período afecta al **Cuadre por período** (resumen, costo y ganancia y cuadre por producto) y a las **Anulaciones del período**. **Al cambiar de período el cuadre se regenera solo** (también al cambiar las fechas a mano); no hay botón de actualizar. El **Libro diario** arranca en ese mismo período y lo sigue mientras no toques sus fechas; si las cambias, su filtro queda independiente (ver abajo).

### 1. Costo de lo vendido y Ganancia

Dos botones muestran los totales del período: **Costo de lo vendido** (por FIFO) y **Ganancia neta**. Al tocar la ganancia se ve el desglose **Ganancia bruta** con el puente hasta la neta (menos mermas y gastos), y el selector **Por ventas / Por productos** cambia el desglose de ambos a la vez; un producto archivado vendido en el rango aparece marcado para que el desglose sume la cabecera. Junto a la ganancia se muestra la **deuda total** de los clientes (no solo la de este período).

### 2. Cuadre por período

- **Resumen:** el estado de resultados del período: ingresos, costos (COGS), ganancia bruta (con su margen), mermas, gastos operativos y ganancia neta (con su margen), además del número de ventas realizadas. (No hay un apartado aparte llamado «Estado de resultados»: estas son sus cifras, aquí en el Cuadre.)
- **Cuadre por producto:** vista apilada con lo vendido de cada producto, **con desglose por costo y precio** (subfilas por lote, también cuando hay un solo lote), para ver de dónde sale cada cifra.
- **Gráficos (bajo demanda):** botón **Ver gráficos** — ventas vs ganancia (Días/Semana/Mes) y top productos (7d/Mes, más vendidos o más margen), con tabla de datos. Solo cargan al tocar el botón.

### 3. Comparar dos períodos

En la tarjeta **Comparar dos períodos** eliges el **período A** y el **período B** con un atajo (Hoy, Últimos 7 días, Mes actual, Mes anterior, Año actual) o con fechas a mano, y ves lado a lado **ventas, número de ventas, costo de lo vendido, ganancia bruta, gastos, mermas y ganancia neta**, con la diferencia de A contra B y su porcentaje. Por defecto compara el mes actual contra el mes anterior. Las cifras usan las mismas definiciones que el cuadre.

### 4. Diagnóstico contable (libro diario)

El libro diario vive tras el **Diagnóstico contable** colapsado (botón **Ver diagnóstico**): es para diagnosticar descuadres, no para el día a día. Al entrar, la app regenera los asientos antes de leerlos, así que un libro desactualizado se repara solo. **Arranca en el período del cuadre de arriba y lo sigue** al cambiarlo, mientras no toques sus fechas **Desde / Hasta**: si las cambias (o tocas **Ver todo el historial**), el filtro del libro queda **independiente** del cuadre, y el texto de la tarjeta dice en qué estado está; con **Usar el período del cuadre** vuelve a seguirlo. Con el filtro puesto, la **balanza de comprobación** y los **últimos asientos** muestran solo ese período, y el **balance general** que se muestra es el acotado a ese período; sin filtro, el balance y el diagnóstico son de todo el historial (son una foto del momento, no un flujo). Sin filtro, carga todos los asientos desde el inicio y sus cifras son históricas. Lo que tiene es:

- **Balanza de comprobación:** muestra si el libro diario está balanceado (debe = haber). Si aparece «Descuadre», algo no cuadra y hay que revisarlo. Con el filtro por período puesto, la balanza es solo de ese período.
- **Balance general (estado de situación):** activos (caja, inventario y cuentas por cobrar), pasivo (pagos por fuera de caja: lo que aún se debe a proveedores y los gastos que alguien pagó por fuera de la caja) y patrimonio (dinero metido por el dueño, resultado histórico y dinero sacado), con la identidad activo = pasivo + patrimonio.
- **Libro diario:** asientos automáticos de partida doble por cada movimiento (cada venta, compra, gasto o movimiento del dueño genera su asiento). Los asientos **no se editan a mano**: se reconstruyen desde los datos. **Últimos asientos** muestra los 30 más recientes (del período filtrado, si hay filtro).
- **Diagnóstico:** compara la caja, el inventario, el resultado neto y lo por cobrar según el libro con los saldos del sistema (incluye «Por cobrar (libro) vs suma de saldoPendiente de fiados»).

> **Lo que el Libro diario no tiene:** no hay apartados de «Estado de resultados» (sus cifras están en el Resumen del Cuadre por período, arriba), ni de «Flujo de caja» (no existe ese reporte: las entradas y salidas de efectivo solo se ven reflejadas en el saldo de caja, el arqueo y los asientos). Las cuentas por pagar viven en su propia sección, **Proveedores y gastos fijos** (en **Más → Finanzas**): ahí registras lo que debes a un proveedor (el gasto cuenta desde que debes y el dinero sale de caja cuando pagas, por partes si quieres) y los gastos que se repiten cada semana o cada mes, con aviso antes de vencer; al pagarlos quedan registrados como gasto de caja y el vencimiento pasa al ciclo siguiente.

## Empleados y cuentas (desactivado)

Desde el 2026-12-14 el sistema de empleados y cuentas está **desactivado**: no aparece en la app y no se puede activar desde Ajustes. Ya no hay sección **Equipo**, ni **Turnos y empleados**, ni **«La tienda ahora mismo»**, ni avisos del jefe, ni entrada como empleado. La app es de un solo usuario.

**Ventas en conflicto sí sigue existiendo** (desde la oleada 1, 2026-12-15): si dos teléfonos tuyos venden la última unidad antes de sincronizar, ninguna venta se borra; la segunda queda marcada y en **Más** aparece **Ventas en conflicto** con el contador (solo se muestra cuando hay alguna). Ahí la confirmas como **fiado** o **encargo**, o la **anulas con devolución**.

La sincronización sigue como antes de las cuentas:

- **Nube y sincronización** (tocando el indicador de sincronización de la cabecera): entras con tu **cuenta de Google** y los datos se guardan en la nube (Supabase), iguales en todos tus teléfonos. Ahí también se ve el estado de la sincronización.
- **Pasar a otro teléfono sin internet** (dentro de **Nube y sincronización**, botón **Compartir por WiFi**): une dos teléfonos tuyos en la misma red WiFi y pasa los cambios de uno a otro, sin internet.

El código del sistema de empleados no se borró: quedó dormido por si se quiere retomar. El detalle técnico (dónde está la llave y cómo reactivarlo paso a paso) está en [ADR-0015](decisions/0015-desactivar-cuentas-empleados.md).

## Búsqueda global

El icono de lupa (arriba de cada pantalla) abre la búsqueda en **toda la app**: productos, ventas, compras, gastos y demás. Los productos se buscan igual que en Ventas, también por código («aceite 1l» encuentra «Aceite vegetal 1 L»); el resto tolera errores de tipeo (por ejemplo, encuentra una venta de «arroz» aunque escribas «aros»). Toca un resultado para ir directamente a ese registro. Se puede desactivar en **Ajustes → Pantalla → Búsqueda global**.

## Ajustes

**Ruta:** **Más → Ajustes**.

Ajustes es un menú corto de 6 filas: tocar una fila abre esa sección en su propia pantalla, con su botón de volver. Lo de la tienda va delante y **Mantenimiento** queda al fondo, con Acerca de, el almacenamiento, las actualizaciones y **Borrar todo de este teléfono** (que ya no está en el menú principal; ver [Mantenimiento](#mantenimiento)). En este orden:

### Mi tienda

- **Nombre de tienda:** se muestra en el encabezado y en los reportes.
- **Dirección (lista de precios):** texto que aparece en la lista de precios.
- **Teléfonos:** teléfonos de contacto de la tienda.
- **Grupo de WhatsApp:** enlace al grupo de WhatsApp de la tienda.

### Tiendas

- Con una sola tienda, la entrada discreta **Crear otra tienda** abre la lista. Con varias, la fila dice cuál está activa y el nombre de la tienda se ve también en la barra superior.
- **Crear tienda:** pide el nombre y la tienda nueva empieza vacía, con sus productos, ventas y caja separados. No se puede repetir el nombre de otra tienda.
- **Cambiar de tienda:** tocar otra tienda en la lista recarga la aplicación con sus datos. El carrito, las ventas en espera y la sesión de nube de cada tienda se quedan en su tienda.
- **Renombrar** con el lápiz de cada fila. **Eliminar** (papelera) pide escribir el nombre exacto y el PIN si está activo; la tienda principal no se puede eliminar y la que estás usando tampoco: primero cambia a la principal y luego elimínala.
- La **nube** por ahora es solo de la tienda principal: otra tienda funciona en este teléfono y por WiFi con otro teléfono que esté en la misma tienda, y la app lo avisa sin mezclar datos.

### Pantalla

- **Tamaño de letra:** botones A− / A+ (de 1× a 2×); una frase de ejemplo crece o se achica para ver cómo queda.
- **Tema:** Claro u Oscuro. El botón del encabezado cambia lo mismo.
- **Búsqueda global:** muestra u oculta el buscador global de la barra superior (ver [Búsqueda global](#búsqueda-global)).

### Datos y seguridad

- **PIN operaciones sensibles:** protege exportar, restaurar y borrar. Al crear uno nuevo hay que escribirlo **dos veces** (4 a 6 dígitos) y tocar **Guardar PIN**: el interruptor no se enciende ni se guarda nada hasta entonces, así un error de dedo no deja un PIN que no conoces. Anótalo en un papel guardado fuera del teléfono. Si ya hay un PIN, cambiarlo pide el PIN actual antes; desactivarlo también.
- **Exportar respaldo:** un solo botón que pregunta cómo: **Cifrado (recomendado)** o **Sin cifrar** (ver [RESPALDOS.md](RESPALDOS.md)). Es la copia de la tienda activa. Con varias tiendas aparece además **Sacar una copia de todas las tiendas** (también cifrada o sin cifrar): un solo archivo con todas, para cambiar de teléfono sin perder ninguna.
- **Importar datos:** restaura un respaldo desde un archivo.
- **Respaldo automático:** muestra la fecha del último respaldo y el botón **Ver respaldos** para ver y configurar el autosave.

### Ventas e inventario

- **Calculadora de billetes al cobrar:** muestra el panel de denominaciones (1, 5, 10, 20, 50…) para contar el efectivo al cobrar.
- **Recibo digital por venta:** al terminar una venta, ofrece un recibo con la tienda, la fecha, los productos con cantidad y precio, el total, el método de pago y el vuelto (si lo hay), para compartirlo por WhatsApp o copiarlo como texto. Viene **apagado por defecto**: con el interruptor apagado la venta termina como antes y no se ofrece ningún recibo.
- **Stock mínimo por defecto:** el número que se pone solo al crear un producto nuevo.

### Notificaciones y avisos

- **Activar notificaciones:** avisan de stock bajo, hora de arqueo, anomalías críticas, cierre pendiente y respaldo pendiente. El arqueo, los fiados por vencer y el stock bajo quedan **programados en el teléfono** y suenan a su hora aunque la app esté cerrada; si registras el arqueo o cobras el fiado, el recordatorio se ajusta **al momento** (saldar el único vencido cancela su aviso de las 9:00). Si el dispositivo no las soporta, la app lo avisa (en iPhone hay que instalar la app como PWA).
- **Hora de arqueo:** la app avisa con una notificación si llega esa hora y no hay arqueo registrado hoy.
- **Probar notificación:** envía una notificación de prueba.
- **Cuándo avisarme** (desplegable): 7 avisos, cada uno con su explicación — Cierre pendiente (30 días), Mermas por semana (3), Faltantes por mes (2), Sobrantes por mes (2), Días sin respaldo (7), Días sin movimiento (60) y Descuento que avisa (20 %: la app avisa, no bloquea el descuento).

### Mantenimiento

- **Versión** (la real de la app, tomada de `package.json`) **· Datos locales**, con los conteos de productos, ventas y compras.
- **Almacenamiento local:** uso de disco (cuánto llevas usado de la cuota), porcentaje y si el almacenamiento es persistente; en web, si no es persistente, hay un botón para solicitarlo.
- **Actualizaciones:** dice la versión que tienes puesta y si estás al día o hay una nueva, cuándo se comprobó por última vez y lleva el botón **Buscar** ahí mismo (y **Descargar** si hay una nueva). **Ver detalles** abre el panel completo.
- **Instalar app**, cuando el navegador lo ofrece.

- **Borrar todo de este teléfono:** borra la tienda de este teléfono y cierra la sesión de la nube aquí. Antes de borrar, la app dice qué pasa con la nube (no se borra: si vuelves a entrar, vuelve a bajar) y con las copias automáticas (se conservan salvo que elijas borrarlas). Si hay PIN, lo pide primero; luego hay que escribir BORRAR. No se puede deshacer (ver [RESPALDOS.md](RESPALDOS.md)).

Si otra pestaña de Tienda Pro está abierta, aparece un banner arriba del menú de Ajustes para cerrarla y evitar conflictos de datos: la sesión es compartida entre pestañas, así que conviene cerrar una de las dos.

Al abrir con sesión guardada, el indicador dice **«Comprobando sesión…»** hasta restaurarla sola; **«Sin sesión»** solo sale cuando está comprobado que no hay sesión guardada. Sin sesión de nube, el indicador del header dice **«Sin nube»**: los cambios se guardan solo en este teléfono. No hay cola de sincronización que se vacíe porque no hay a dónde mandar nada; en cuanto entres con tu cuenta de Google en **Nube y sincronización**, la primera sincronización manda todo lo guardado.

### Actualizaciones de la app

En **Ajustes → Mantenimiento → Actualizaciones** ves la versión que
tienes puesta y si estás al día o hay una nueva, cuándo se comprobó
por última vez (hoy, ayer o la fecha, con hora) y puedes tocar
**Buscar** sin salir de Ajustes; si hay una nueva, ahí mismo la
descargas. Cuando una actualización se aplica, al abrir la app sale
un aviso **«Actualizado a la versión X»** una sola vez: se queda hasta
que tocas **Entendido**. La PWA (web) se actualiza sola al recargar:
el service worker trae la última versión publicada, y la fila lo dice
tal cual. En el APK, las actualizaciones llegan por OTA y se aplican
al cerrar y abrir la app (descargan solas con WiFi y también con
datos móviles, aproximadamente 1 MB; en Ajustes se puede activar
«Preguntar antes de descargar con datos móviles» para que pregunten
una vez por versión); el panel de detalles muestra además
cuánto tardó el último arranque. Los cambios nativos siguen exigiendo descargar el APK nuevo
desde GitHub Releases e instalarlo encima del anterior (los datos
locales no se pierden). Detalle completo en
[ACTUALIZACIONES.md](ACTUALIZACIONES.md).
