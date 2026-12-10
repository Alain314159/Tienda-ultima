# Manual de usuario — Tienda Pro v6.0.0

> **Lector:** quien usa la app ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-09 (prueba en dos pestañas: dos pestañas no sirven como jefe + empleado; «Sin nube» en modo local; pedir cambios sin empleados resuelve al momento) · **Estado:** vigente

Guía de uso de la app, sección por sección. Todo funciona sin internet: los datos se guardan en el teléfono y la sincronización (nube o WiFi) es opcional. Los importes se muestran en la moneda configurada y las fechas se interpretan en la hora local del teléfono.

La barra inferior tiene cuatro secciones fijas — **Inicio, Ventas, Compras, Inventario** — y el botón **Más**, que abre el resto, agrupado en tres grupos: **Tienda** (Fiados, Clientes, Equipo, La tienda ahora mismo — con el bloque de Ventas en conflicto cuando hay alguna), **Finanzas** (Caja, Resúmenes, Turnos y empleados) y **Sincronización y ajustes** (Compartir por WiFi, Nube y cuenta, Ajustes).

> **Consejo:** arriba de cada pantalla hay un icono de lupa para la búsqueda global (ver [Búsqueda global](#búsqueda-global)). El nombre de la tienda se cambia en **Ajustes**.

---

## Inicio (dashboard)

Es la primera pantalla al abrir la app. Muestra el estado del negocio: el saldo de caja y el valor de inventario son los actuales, y las ventas, compras y margen son del período actual (desde la fecha de inicio del período hasta hoy; esa fecha solo avanza cuando haces un cierre de período, no hay un ajuste para cambiarla a mano). La **Ganancia** es la excepción: no es la del período, sino la **ganancia disponible** — la ganancia acumulada de siempre menos lo ya retirado (ver [Caja](#caja)).

- **Efectivo en Caja:** saldo actual de la caja.
- **Valor de inventario:** lo que valen las existencias a costo.
- **Ventas, Compras y Margen (período).**
- **Ganancia:** ganancia disponible (acumulada menos retirada). Si ya retiraste ganancia, debajo aparece el desglose «Generada: … · Retirada: …».
- **Accesos rápidos:** justo debajo de las cuatro estadísticas, cuatro botones para lo más usado: **Nueva venta**, **Nueva compra**, **Nuevo gasto** y **Registrar arqueo**. Este último abre **Caja** y baja directo a la tarjeta **Arqueo de caja**.
- **Gráfico de ventas vs ganancia:** por defecto, los últimos 6 meses (vista **Mes**); se puede cambiar a **Días** (últimos 14 días) o **Semana** (últimas 8 semanas).
- **Top productos:** los 6 primeros de la última semana (**7d**) o del mes en curso (**Mes**), por cantidad vendida (**Más vendidos**) o por ganancia (**Más margen**). No es el período actual: es la última semana o el mes en curso.
- **Anomalías:** avisos con nivel (urgente / atención / oportunidad / info) cuando algo no cuadra — por ejemplo, muchos días sin cerrar el período, ventas con descuento alto o productos sin movimiento. Cada anomalía se puede descartar; las descartadas se pueden restaurar.
- **Recomendaciones:** sugerencias concretas (por ejemplo, cerrar el período para acumular la ganancia).

El período actual se reinicia al hacer un **cierre de período** (ver [Caja](#caja)).

## Ventas

**Ruta:** barra inferior → **Ventas**.

### Hacer una venta

1. Busca el producto por nombre o código en el buscador de arriba. Si el escáner está activado (Ajustes → Ventas e inventario → Escanear código de barras al vender), también puedes tocar **Escanear código** y apuntar la cámara al código de barras del producto (EAN-13, UPC o Code128): entra directo al carrito y puedes seguir escaneando el siguiente sin tocar nada. Si el código no está en el catálogo, la app avisa y la venta sigue normal: créalo en Inventario o búscalo por nombre.
2. Toca el producto para añadirlo al carrito; al seleccionarlo la búsqueda se cierra sola. Para añadir otro producto, toca el buscador de nuevo. Ajusta la cantidad con los botones **+** / **−** o tocando la cantidad. **Limpiar carrito** pide confirmación y después ofrece **Deshacer** por si lo tocaste por error.
3. Cada línea del carrito trae su precio en un campo visible: toca el precio y escribe el nuevo (por ejemplo, para aplicar un descuento puntual).
4. Revisa el total y toca **Cobrar**.
5. En el cobro, elige el método de pago (**efectivo o fiado**; solo efectivo desde el 2026-12-09). Solo el **efectivo** entra a la caja. El **fiado** tampoco entra a caja: es una venta a crédito (ver **Fiados**, abajo) y en el Libro diario debita **Cuentas por cobrar**. Las ventas viejas por transferencia o tarjeta se siguen viendo con su método, pero ya no se pueden crear: en el Libro diario debitaban su cuenta (**Banco (transferencias)** o **Tarjeta**) en vez de Caja.
6. El **dinero recibido es opcional**: si lo dejas vacío, la venta se registra como pago exacto, sin vuelto. Si escribes cuánto te entregó el cliente, la app calcula el vuelto y te avisa si falta dinero. Si el cliente paga en efectivo, usa la **calculadora de billetes**: escribe cuántos billetes o monedas de cada denominación te entrega (1, 5, 10, 20, 50, 100, 200, 500, 1000, 2000 y 5000) y la app calcula el total recibido y el **vuelto**. La calculadora se puede activar o desactivar en **Ajustes → Ventas e inventario** (Calculadora de billetes al cobrar); viene apagada por defecto.
7. Confirma el pago. La venta queda registrada y el stock se descuenta de inmediato. Si el **recibo digital por venta** está activado en **Ajustes → Ventas e inventario**, al terminar la venta se ofrece el recibo: lo puedes **compartir por WhatsApp** (o copiar el texto si el teléfono no soporta compartir) o **guardarlo en PDF**.

### Costo real por FIFO

Cada venta descuenta del **lote más antiguo con stock disponible** (First In, First Out). Si compraste el mismo producto a dos precios distintos, la venta usa primero el lote barato y la ganancia se calcula con el costo real de cada lote. Ejemplo:

```text
Compra 1: 10 kg a $5  (lote A)
Compra 2: 10 kg a $8  (lote B)

Venta: 15 kg a $12
→ 10 kg del lote A ($50) + 5 kg del lote B ($40)
→ Costo total: $90 · Ingreso: $180 · Ganancia: $90
```

La ganancia de cada venta se ve en el historial de ventas.

### Anular una venta

- En el historial, cada venta tiene el botón **Anular**: la venta queda marcada como anulada y **el stock vuelve** a los lotes de los que salió.
- También se puede anular **un solo producto** de una venta (botón junto al ítem): se devuelve solo esa cantidad al stock y se recalcula el total.
- Las ventas anuladas no cuentan en ventas ni en ganancia, pero quedan en el historial para consulta.
- **Venta fiada:** si la venta era fiada y aún no tiene abonos, anularla **borra también su fiado** (el cliente ya no debe nada). Si ya tiene abonos cobrados, **no se puede anular**: el dinero ya entró a caja y habría que devolverlo primero. Anular un solo producto de una venta fiada **ajusta el total del fiado** (y su saldo) al total que queda, salvo que lo abonado supere ese total.

### Precio congelado en el carrito

El precio de un producto queda **congelado al entrar al carrito**: si el jefe cambia el precio en el catálogo mientras el empleado vende, el empleado cobra el precio anterior (el que tenía el producto al entrar). Arriba del historial, el jefe ve un aviso discreto con cuántas ventas del período se cobraron con precio anterior («N ventas cobradas con precio anterior al cambio de catálogo»).

## Fiados (ventas a crédito)

**Ruta:** **Más → Fiados**.

Un fiado es una venta que el cliente **debe**: se lleva la mercancía y paga después, en uno o varios abonos. No hay catálogo de clientes: el cliente es solo el nombre que se escribe en cada venta.

### Vender fiado

1. Haz la venta normal (carrito, **Cobrar**).
2. En el cobro, elige el método **Fiado**.
3. Escribe el **nombre del cliente (obligatorio)** y, si quieres, una **fecha de vencimiento** (opcional). Sin cliente la venta no se confirma.
4. Confirma. La venta queda registrada (total, ganancia y stock, igual que las demás), pero **no suma al saldo de caja** hasta que el cliente pague. En el Libro diario debita **Cuentas por cobrar** y acredita **Ingresos por ventas**.

### Ver fiados y abonar

La pantalla **Fiados** muestra arriba el **total por cobrar** (suma de saldos pendientes) y cuántos hay vencidos y pagados. Abajo, tres listas:

- **Vencidos:** pendientes cuya fecha de vencimiento ya pasó y con saldo mayor que 0. La app además avisa **una vez al día** si hay fiados vencidos (igual que avisa de las deudas vencidas).
- **Pendientes:** los que aún deben (sin vencer).
- **Pagados:** historial de fiados ya saldados.

Cada fiado muestra cliente, fecha de la venta, total, lo abonado, el **saldo pendiente** y el vencimiento, si lo tiene. Para cobrar:

- **Abonar:** escribe el monto (mayor que 0 y **no mayor que el saldo pendiente**) y confirma. El abono **entra a caja como ingreso** y baja el saldo pendiente. En el Libro diario debita **Caja** y acredita **Cuentas por cobrar**.
- **Saldar:** cobra el saldo restante completo de una vez; el fiado queda **pagado**.

Un abono mayor que el saldo se rechaza (no se recorta en silencio). El cliente no se puede cambiar después de vender: el nombre queda como se escribió en la venta.

### Modo empleado

Para dejar el teléfono en manos de un empleado: activa el **Modo empleado** en **Más → Turnos y empleados**. La app queda en **solo ventas**: la barra inferior muestra solo **Ventas**, el historial de ventas se oculta y no se puede ir a Inicio, Compras, Inventario, Caja ni Turnos y empleados. Arriba aparece el aviso **«Modo empleado — Solo ventas»** con el botón **Salir**.

- Para encenderlo hace falta tener el **PIN activado** (si no, la app no lo enciende y te lo dice).
- Para salir solo vale el **PIN del dueño**: toca **Salir** y escribe el PIN.
- Si el **cuadre por turno** también está activado, el empleado puede **abrir y cerrar su turno** desde la propia pantalla de Ventas, y al cerrar verá la diferencia de su caja. El dueño revisa los turnos cerrados en **Turnos y empleados → Cuadre por Turno**.

## Compras

**Ruta:** barra inferior → **Compras**.

### Registrar una compra

1. En **Compras** el formulario está arriba: busca el producto en el buscador y tócalo (debe existir en el catálogo; si no, créalo primero en **Inventario → Crear producto**).
2. Escribe la **cantidad** y el **costo unitario** de esta compra (mayor que 0, obligatorio). Si prefieres poner el costo total de todo, activa el interruptor **Costo total (no por unidad)**: la app calcula el costo por unidad (total ÷ cantidad) y lo muestra en el resumen; el total guardado es el que escribiste, exacto.
3. Guarda con **Registrar compra**. La app crea automáticamente un **lote** con ese costo y esa cantidad, que queda disponible para vender.

> **La compra no puede dejar la caja en negativo** (mismo criterio que el retiro): si el total supera el efectivo en caja, la app la bloquea y dice cuánto hay; haz primero un aporte en **Caja** y vuelve a intentarlo. No hay compras a crédito: una compra es siempre un pago en efectivo al contado. Al editar una compra, el tope cuenta el total viejo como devuelto (la compra vieja se sustituye, no se suma).

Cada compra genera un lote nuevo, aunque sea del mismo producto: así cada lote conserva su costo real y el FIFO funciona.

### Editar o eliminar una compra

- **Editar:** toca el lápiz de la compra. Puedes cambiar cantidad y costo mientras el lote no tenga ventas. Si el lote ya se vendió en parte, la app no deja editar lo que afectaría a esas ventas.
- **Eliminar:** toca el icono de papelera. Solo se puede eliminar una compra **si su lote no tiene ninguna venta**. Si el lote ya tiene ventas, la app lo rechaza con el mensaje «El lote ya tiene ventas: no se puede eliminar la compra».

El historial de compras muestra todas las compras con su fecha, producto, cantidad y costo.

## Inventario

**Ruta:** barra inferior → **Inventario**.

Muestra el valor total del inventario, el stock real por producto y por lote, con el costo de cada lote. La lista incluye también los productos con stock 0 (un producto recién creado ya no parece una creación fallida).

### Productos

- **Crear un producto:** toca **Crear producto**, escribe el nombre, elige la **unidad de medida** (kg, lb, u, etc.) y el precio de venta. Mientras escribes, la app sugiere productos existentes parecidos («¿quisiste decir…?») para no duplicar; el nombre se guarda con la primera letra en mayúscula y el resto en minúscula. «Café» y «Cafe» son el mismo producto: si ya existe uno, el otro se rechaza como duplicado (las tildes no cuentan al comparar, pero el nombre guardado las conserva). Opcionalmente, un **código de barras** (EAN-13, UPC o Code128) para buscarlo rápido y para venderlo con el escáner de Ventas; el código también se ve en la lista, debajo del nombre.
- **Editar y archivar:** mantén pulsado un producto para abrir sus opciones: **Editar** (cambia nombre y precio de venta) o **Archivar**. Solo se puede archivar un producto **sin stock** (stock = 0). Los archivados se ven con **Ver archivados** y se restauran desde el mismo menú.
- **Buscar y filtrar:** busca por nombre o código y filtra con los botones **Todos / Con existencia / Agotados / Stock bajo**. Los avisos de agotados y stock bajo del Inicio abren el Inventario con ese filtro ya aplicado. Si la búsqueda no da resultados, aparece **Crear «nombre buscado»**: abre el formulario con ese nombre ya escrito (igual que en Ventas).
- **Stock bajo y agotado:** la lista marca los productos con poco stock o sin stock, y la app puede avisar con notificaciones (ver [Ajustes](#ajustes)).

> Un producto sin stock no se puede vender: en Ventas no aparece en la lista.
>
> La Merma / Ajuste y su historial «Últimos ajustes» salieron del Inventario y viven en **Caja** (botones «Registrar merma» y «Registrar gasto», uno al lado del otro).

## Caja y arqueos

La caja vive en el **Inicio** (saldo) y en **Caja** (arqueos y movimientos).

### Movimientos de caja

Todo lo que entra o sale de la caja queda registrado automáticamente: ventas en efectivo, gastos pagados en efectivo, aportes y retiros de capital y repartos a socios. Cada movimiento guarda fecha, tipo, monto, concepto y método de pago. Si el saldo baja de cero, la app muestra una **alerta de caja negativa**. Los movimientos no tienen una lista propia visible: se ven reflejados en el saldo de caja, en el arqueo y en los asientos del Libro diario.

### Arqueo

El arqueo compara lo que **debería** haber en caja (saldo del sistema) con lo que **hay físicamente**.

1. Ve a **Caja**, toca **Registrar arqueo** (tarjeta **Merma, gastos y arqueo**) y en la tarjeta **Arqueo de caja** toca de nuevo **Registrar arqueo** (o usa el botón **Registrar arqueo** de los Accesos rápidos del Inicio, que te lleva directo ahí).
2. Escribe el dinero real que contaste en la caja.
3. La app calcula la diferencia: si falta dinero es un **faltante**, si sobra es un **sobrante**, y lo guarda con la fecha y una nota opcional.
4. El arqueo no cambia el saldo del sistema: solo deja constancia de la diferencia para revisarla después.

La app avisa con una notificación si llega la hora de arqueo y no hay arqueo registrado hoy.

## Caja

**Ruta:** **Más → Caja**.

Esta sección agrupa el capital de la tienda, los socios, los repartos, los gastos, la merma, el arqueo y el cierre de período.

### Capital y retiros

- **Aporte:** dinero que entra como capital de la tienda (inversión inicial o aportes posteriores). Se puede asociar a un socio.
- **Retiro:** sacar dinero de la tienda. Hay dos tipos:
  - **Retiro de ganancia:** saca de la ganancia disponible (la acumulada menos lo ya retirado, no solo la del período).
  - **Retiro de capital:** saca del capital aportado.
- La pantalla muestra el **capital disponible** y la **ganancia disponible** para retirar, desglosada en **cobrada** y **por cobrar** (lo que aún deben los clientes por ventas fiadas).

### Socios

1. Toca **Nuevo socio**, escribe el nombre, el aporte inicial y el **porcentaje de participación**. La lista de socios tiene su propio buscador por nombre.
2. Los porcentajes de todos los socios activos deben sumar 100%: la app no deja guardar si la suma supera el 100%.
3. El **aporte inicial no se cambia** al editar un socio; para poner más dinero se registra un aporte adicional.
4. Un socio se puede **eliminar**; sus movimientos quedan en el historial.

### Reparto de ganancia

1. Escribe el **monto a repartir** y un concepto (por ejemplo, «Reparto mensual»).
2. La app muestra en vivo cuánto le toca a cada socio según su porcentaje; el total cuadra exacto con el monto a repartir.
3. Toca **Repartir**. El reparto se registra como distribución, genera un retiro por cada socio y descuenta el dinero de la caja.

### Gastos y merma

1. Toca **Registrar gasto** (junto a **Registrar merma**) y escribe la categoría, el concepto y el monto. El método de pago es **solo efectivo** (desde el 2026-12-09): el gasto **descuenta de la caja** automáticamente. Las categorías son: Luz, Agua, Alquiler, Internet, Transporte, Publicidad, Mantenimiento, Limpieza u Otros.
2. Toca **Registrar merma** para registrar una merma o un sobrante de inventario. Los sobrantes con costo 0 no muestran pérdida en el historial.
3. Toca **Registrar arqueo** para abrir el formulario de arqueo (ver [Caja y arqueos](#caja-y-arqueos)).

Los gastos afectan a la **ganancia neta** del período. La pantalla muestra el total por categoría **acumulado (todo el historial, no solo el período)**.

### Historial único

Un solo **Historial** cronológico agrupa socios, aportes, retiros, repartos y gastos, con una insignia de tipo en cada fila (los retiros se muestran con signo negativo, como salida). Tiene **buscador** (por nombre, fecha o monto) y **filtro por tipo**. Desde ahí se puede editar o eliminar un gasto.

### Cerrar período

1. En Caja, tarjeta **Cerrar período**, toca **Cerrar período y empezar nuevo**.
2. La app calcula el resumen completo del período (ventas, compras, gastos, mermas, ganancia) y lo guarda como **cierre**.
3. El período actual se reinicia: la fecha de inicio pasa a ser hoy y las cifras del dashboard empiezan desde cero.
4. Los cierres quedan guardados y se pueden consultar en la tarjeta **Historial de cierres** (que muestra también la caja que había al cerrar) y eligiendo ese período en el Cuadre por período (en Resúmenes).

> Cerrar el período no borra nada: ventas, compras y demás siguen en el historial. Solo marca el punto desde el que se cuentan las cifras del período actual. Si hay un turno abierto, la app avisa para que lo cierres antes y su cuadre quede en el historial del período.

### Cerrar día

Antes de cerrar el período, en Caja, tarjeta **Cerrar día**:

1. Toca **Pedir cambios pendientes**: la app pide a cada teléfono de empleado sus cambios (por la red local y por la nube) y espera a que lleguen. Si no hay empleados activos, resuelve al momento con «No hay empleados activos»: no hay a quién pedir nada.
2. Revisa el resumen por empleado: ventas de hoy, efectivo de hoy, último contacto y cuántas ventas siguen sin sincronizar. El empleado con algo pendiente o sin contacto se nombra («Falta Luis: 3 ventas sin sincronizar»).
3. Si falta algo, decides: **Volver a pedir** para esperar a que llegue, o **Arqueo y cierre con lo que hay**. Si todos están al día, toca **Ir al arqueo**.
4. Haz el arqueo y cierra el período como siempre. Las ventas que lleguen tarde caen en el período siguiente.

## Resúmenes

**Ruta:** **Más → Resúmenes**.

La pantalla tiene dos tarjetas: **Cuadre por período** y **Libro diario** (expandible).

### Período

Arriba, en la tarjeta de Cuadre por período, se elige el período del reporte: **Hoy, 7d, Mes, Mes ant, Año, Período actual** (desde la fecha de inicio del período hasta hoy) o cualquiera de los **períodos cerrados** anteriores. Ese período solo afecta al **Cuadre por período** (resumen, costo y ganancia, cuadre por producto y reparto entre socios). **Al cambiar de período el cuadre se regenera solo** (también al cambiar las fechas a mano); el botón **Actualizar cuadre** sigue ahí para regenerarlo cuando quieras. El **Libro diario tiene su propio filtro por período** (ver abajo): no depende del período elegido aquí.

### 1. Costo de lo vendido y Ganancia

Dos botones muestran los totales del período: **Costo de lo vendido** (COGS por FIFO) y **Ganancia** (neta). Al tocar cada uno se ve su desglose, y el selector **Por ventas / Por productos** cambia el desglose de ambos a la vez. Junto a la ganancia se muestra lo que aún deben los clientes: «De esta ganancia, $X aún por cobrar».

### 2. Cuadre por período

- **Resumen:** el estado de resultados del período: ingresos, costos (COGS), ganancia bruta (con su margen), mermas, gastos operativos y ganancia neta (con su margen), además del número de ventas realizadas. (No hay un apartado aparte llamado «Estado de resultados»: estas son sus cifras, aquí en el Cuadre.)
- **Cuadre por producto:** vista apilada con lo vendido de cada producto, **con desglose por costo y precio** (subfilas por lote, también cuando hay un solo lote), para ver de dónde sale cada cifra.
- **Reparto entre socios:** cuánto le toca a cada socio de la ganancia neta del período elegido, según su porcentaje. La vista previa se etiqueta «Si se repartiera toda la ganancia neta…».
- **Exportar PDF:** genera un PDF profesional con jsPDF: página 1 con el resumen financiero, la situación y el reparto de socios, y páginas siguientes con la tabla consolidada. Todas las páginas llevan pie.

### 3. Libro diario

El Libro diario es expandible (botón **Ver Libro diario**). Al entrar, la app regenera los asientos antes de leerlos, así que un libro desactualizado se repara solo. **No depende del período elegido arriba**: tiene su propio filtro **Desde / Hasta**. Con el filtro puesto, la **balanza de comprobación** y los **últimos asientos** muestran solo ese período, y el **balance general** que se muestra es el acotado a ese período; sin filtro, el balance y el diagnóstico son de todo el historial (son una foto del momento, no un flujo). Sin filtro, carga todos los asientos desde el inicio y sus cifras son históricas. Lo que tiene es:

- **Balanza de comprobación:** muestra si el libro diario está balanceado (debe = haber). Si aparece «Descuadre», algo no cuadra y hay que revisarlo. Con el filtro por período puesto, la balanza es solo de ese período.
- **Balance general (estado de situación):** activos (caja, inventario y cuentas por cobrar), pasivo (pagos por fuera de caja: gastos que alguien pagó por fuera de la caja y la tienda se los debe) y patrimonio (capital aportado, resultado histórico y retiros de ganancia), con la identidad activo = pasivo + patrimonio.
- **Libro diario:** asientos automáticos de partida doble por cada movimiento (cada venta, compra, gasto, aporte o retiro genera su asiento). Los asientos **no se editan a mano**: se reconstruyen desde los datos. **Últimos asientos** muestra los 30 más recientes (del período filtrado, si hay filtro).
- **Diagnóstico:** compara la caja, el inventario, el resultado neto y lo por cobrar según el libro con los saldos del sistema (incluye «Por cobrar (libro) vs suma de saldoPendiente de fiados»).

> **Lo que el Libro diario no tiene:** no hay apartados de «Estado de resultados» (sus cifras están en el Resumen del Cuadre por período, arriba), ni de «Flujo de caja» (no existe ese reporte: las entradas y salidas de efectivo solo se ven reflejadas en el saldo de caja, el arqueo y los asientos), ni de «Cuentas por pagar» (la base guarda una tabla de pasivos con acreedor, monto y vencimiento, y la app avisa si una deuda vence, pero no hay ninguna pantalla para ver, crear o pagar deudas; el único pasivo del balance general son los pagos por fuera de caja).

## Turnos y empleados

**Ruta:** **Más → Turnos y empleados**.

Esta sección agrupa los turnos de venta y el modo empleado. El arqueo y el cierre de período viven en [Caja](#caja); el Cuadre por período y el Libro diario, en [Resúmenes](#resúmenes).

### Cuadre por Turno

Un **turno** es un periodo de trabajo con apertura y cierre, pensado para cuando un empleado vende. El interruptor **Cuadre por turno** de esta misma sección está **aparcado desde el 2026-12-09: no se puede activar**. La tarjeta solo aparece si lo tenías encendido de antes; los turnos ya cerrados se siguen consultando en **Resúmenes**.

1. **Abrir turno:** escribe el efectivo que hay en caja y, si quieres, quién vende. Solo puede haber un turno abierto a la vez.
2. Mientras el turno está abierto, la tarjeta muestra en vivo las **ventas del turno** y el **efectivo esperado** (inicial + ventas).
3. **Cerrar turno:** escribe el efectivo contado al cerrar. La app muestra la **diferencia** (contado − esperado): si falta es un faltante, si sobra es un sobrante. La diferencia queda guardada en el turno, con fecha y nota opcional.
4. Debajo quedan los **Turnos cerrados**, con sus ventas, lo esperado, lo contado y la diferencia. Cada turno tiene el botón **Ver cuadre del turno**, que abre Resúmenes con el Cuadre por período de ese turno (apertura → cierre) con las mismas reglas.

> El cierre de turno **no mueve la caja ni genera asientos**: es solo un registro. Las ventas del turno ya se cuentan una vez por fecha en el cuadre y en el cierre de período, así que no se duplican. Si la diferencia hay que ajustarla en la caja, se hace con un **arqueo** (que sí registra el ajuste). Los turnos **no se sincronizan** entre dispositivos: viven solo en el teléfono donde se abrieron.

### Modo empleado

El interruptor **Modo empleado** también vive aquí (ver [Modo empleado](#modo-empleado)). Para encenderlo hace falta tener el PIN activado. Si el empleado tiene su propia cuenta (usuario y contraseña), no hace falta este interruptor: entra con su usuario en «Nube y cuenta → Entrar como empleado» y la app queda en solo ventas con su identidad (ver [Equipo](#equipo)).

## Equipo

**Ruta:** **Más → Equipo**. **Solo el jefe**: el empleado no ve esta pantalla ni llega a ella por ningún enlace (el guard del router la bloquea en modo empleado y lo devuelve a Ventas).

Aquí se gestiona quién puede vender en la tienda:

### Añadir empleado

1. Escribe el **nombre**, un **usuario** (único en toda la nube, mín. 3 caracteres) y una **contraseña** (mín. 6 caracteres) para ese empleado.
2. Elige la **validez de la credencial**: **7 días (se renueva sola)** o **Indefinida (nunca caduca)**.
3. Pulsa **Crear empleado**. La app genera su **código de invitación de 6 dígitos** (y su QR).

> El PIN **ya no se pide al crear al empleado** (desde la revisión final, 2026-12-08): el empleado nace sin PIN y entra con su usuario y su contraseña. El PIN sigue existiendo como dato heredado (para anular con PIN y para el modo empleado del dueño) y se puede poner después con **Cambiar PIN** en su fila, que revoca y vuelve a crear al empleado.

La contraseña se guarda solo como hash: nadie la puede ver, ni siquiera el jefe. La contraseña **dísela al empleado en persona: no se puede recuperar después, solo cambiarla** (ver [Cambiar la contraseña](#cambiar-la-contraseña)). Con su usuario y su contraseña el empleado entra directo en su teléfono (con internet); sin internet entra si ya entró antes en ese teléfono. El usuario es único en toda la nube: si otra tienda ya lo usa, habrá que elegir otro.

> **Jefe y empleado, cada uno en su teléfono:** dos pestañas del mismo navegador **no** sirven para probar jefe + empleado. Las pestañas comparten la sesión: al entrar como empleado en una y recargar la otra, la del jefe se convierte también en sesión de empleado. El empleado necesita otro navegador o, mejor, su propio teléfono. Si la app detecta otra pestaña abierta, avisa arriba con «App abierta en otra pestaña».

La credencial del empleado **caduca a los 7 días** y se renueva sola al entrar y tras cada sincronización; un teléfono que no vuelve a sincronizar deja de poder entrar cuando caduca. La lista avisa con «Credencial por caducar» cuando queda 1 día o menos. Al crear al empleado puedes elegir **Indefinida (nunca caduca)**: con ella, un empleado revocado o bloqueado puede seguir entrando sin internet hasta que su teléfono sincronice; con 7 días, el teléfono deja de funcionar sin internet a los 7 días como máximo aunque no sincronice. La validez se puede cambiar después desde su fila («Poner credencial indefinida» / «Poner credencial de 7 días») y se conserva al cambiar el PIN o la contraseña.

Si el empleado se creó antes, solo con PIN local (sin usuario ni contraseña), su fila tiene **Dar acceso**: escribe ahí su usuario y su contraseña nuevos.

### Crear cuenta en la nube

Si el jefe tiene sesión de nube, la cuenta del empleado se crea al crearlo. Si se creó sin internet (o se migró del esquema viejo), su fila muestra **Crear cuenta en la nube**: escribe su contraseña (la que le diste al crearlo) y pulsa **Crear cuenta**. La cuenta queda unida a tu tienda desde el primer momento, sin solicitud ni aprobación, y el empleado entra directo con su usuario y su contraseña, sin WiFi previo. Un usuario revocado no se puede reutilizar sin borrar su cuenta en el panel de Supabase.

### Invitación (código o QR)

Pulsa **Invitación** en un empleado para ver su código de 6 dígitos y su QR, con su usuario. El empleado abre la app → «Nube y cuenta» → **Entrar como empleado** y escribe su usuario y su contraseña: con internet entra directo a tu tienda. Si aún no tiene cuenta en la nube (se crea al crearlo o con «Crear cuenta en la nube» en su fila), primero tiene que entrar por WiFi: «Compartir por WiFi» → «Me uno como empleado» con el código que muestra este teléfono (el acceso llega por la red local, sin crear ninguna cuenta por QR). El código solo vale para ese empleado; **Generar código nuevo** invalida el viejo. Si el QR no se dibuja, es porque la librería necesita internet la primera vez: el código de 6 dígitos sigue valiendo.

La lista muestra por cada empleado su **camino** (Por nube si tiene cuenta vinculada, Local si solo va por la red local, Sin vincular si aún no se ha unido) y su **último contacto** («hace 5 min», «Nunca» si su teléfono no se ha visto nunca).

### Sin solicitudes de unión: el jefe crea la cuenta

No hay solicitudes que aprobar: **nadie pide unirse a la tienda**.
El jefe crea al empleado en persona (nombre + usuario + contraseña)
y su cuenta en la nube queda unida a la tienda desde el primer
momento, sin solicitud ni aprobación. (En el código queda la función
`aprobarSolicitud`, pero no hay ninguna pantalla ni flujo que la use:
ningún empleado puede pedir unirse por su cuenta.)

### Cambiar el PIN

**Cambiar el PIN es revocar y volver a crear**: pulsa **Cambiar PIN**, escribe el PIN nuevo y guarda. El empleado viejo queda revocado y se crea uno nuevo con el mismo nombre y el PIN nuevo (con su propio código de invitación). El PIN viejo deja de funcionar en la siguiente sincronización.

### Cambiar la contraseña

Pulsa **Cambiar clave** en su fila, escribe la contraseña actual y la nueva (mín. 6 caracteres) y guarda. Si el empleado ya tiene cuenta en la nube, la de la nube se cambia primero (con la actual); si la nube falla, la contraseña local no se toca. Sin cuenta en la nube, solo cambia la local. La contraseña nueva es la que usará para entrar; la vieja deja de funcionar en cuanto su teléfono sincronice. El usuario no cambia.

### Revocar

Pulsa **Revocar** y confirma. La revocación viaja por la red como cualquier cambio (por la red local en cuanto el teléfono la toca, y por la nube en cuanto sincroniza) y el teléfono revocado se bloquea solo y borra los datos del negocio. Sus ventas anteriores se conservan y se pueden anular una por una si hace falta. Además, la cuenta del empleado se corta en el servidor al instante (deja de ver la tienda aunque su teléfono no haya sincronizado todavía); si no hay internet cuando revocas, el corte queda pendiente y se reintenta solo tras cada sincronización.

Debajo, en **Revocados**, cada empleado muestra si su revocación ya llegó a su teléfono o sigue **pendiente de entrega** (su teléfono no se ha visto desde la revocación y aún no pudo recibirla). Si el corte en el servidor sigue pendiente, lo dice con **Corte en el servidor pendiente**.

### Avisos del jefe

Pulsa **Enviar aviso** en un empleado y escribe una nota corta («Cierra a las 6», «El arroz subió», máx. 280 caracteres). El empleado la ve como tarjeta en Ventas hasta que toca **Entendido**. Debajo de su fila ves los avisos enviados con su estado: **Visto** (con la fecha en que lo leyó) o **Sin leer**. Es de una vía: el empleado solo confirma lectura, no responde.

### Bloquear el terminal

Pulsa **Bloquear** en un empleado para que su teléfono deje de vender y de cobrar abonos hasta que lo desbloquees. Es temporal: no se borra nada ni se revoca la cuenta; al pulsar **Desbloquear** sigue como estaba. El empleado ve «Terminal bloqueado por el jefe» en Ventas. Sirve para parar un terminal sin quitarle el acceso (por ejemplo, mientras resuelves un problema de caja).

### Ventas en conflicto

Cuando dos teléfonos venden la última unidad antes de sincronizar, **ninguna venta se borra**: la segunda queda en el bloque **Ventas en conflicto** de **«La tienda ahora mismo»** (también hay una tarjeta en Equipo cuando hay alguna). Solo el jefe la ve y la resuelve, de una de estas tres formas:

- **Confirmar como encargo**: el cliente lo recoge o lo paga luego. La venta sale de la lista y ya no cuenta como falta de stock.
- **Confirmar como fiado**: igual, pero además nace el fiado a nombre del cliente que escribas (si la venta ya tiene fiado, no se duplica).
- **Anular y devolver**: pide PIN y motivo obligatorio; anula la venta, restaura el stock y hay que devolverle el dinero al cliente.

También caen aquí las ventas que llegaron cuando su período ya estaba cerrado: se cuentan en el período actual al cerrarlo (su marca se limpia sola en ese cierre). Si la venta ya no se quiere, se anula desde aquí mismo con devolución.

## Búsqueda global

El icono de lupa (arriba de cada pantalla) abre la búsqueda en **toda la app**: productos, ventas, compras, gastos y demás. Tolera errores de tipeo (por ejemplo, encuentra «arroz» aunque escribas «aros»). Toca un resultado para ir directamente a ese registro. Se puede desactivar en **Ajustes → Pantalla → Búsqueda global**.

## Ajustes

**Ruta:** **Más → Ajustes**.

Ajustes es un menú corto de 6 filas: tocar una fila abre esa sección en su propia pantalla, con su botón de volver. (El rediseño de 2026-12-06 hablaba de «7 secciones» contando «Borrar todos los datos», pero eso no es una sección: es un botón aparte, en rojo, debajo del menú; ver [Borrar todos los datos](#borrar-todos-los-datos).) En este orden:

### Mi tienda

- **Nombre de tienda:** se muestra en el encabezado y en los reportes.
- **Dirección (lista de precios):** texto que aparece en la lista de precios.
- **Teléfonos:** teléfonos de contacto de la tienda.
- **Grupo de WhatsApp:** enlace al grupo de WhatsApp de la tienda.

### Pantalla

- **Tamaño de letra:** botones A− / A+ (de 1× a 2×); una frase de ejemplo crece o se achica para ver cómo queda.
- **Tema:** Claro u Oscuro. El botón del encabezado cambia lo mismo.
- **Búsqueda global:** muestra u oculta el buscador global de la barra superior (ver [Búsqueda global](#búsqueda-global)).

### Datos y seguridad

- **PIN operaciones sensibles:** actívalo y pon un PIN de **4 a 6 dígitos** para proteger las operaciones sensibles (ver [SEGURIDAD.md](SEGURIDAD.md)). Si ya hay un PIN, la app muestra «PIN configurado ✓»; escribir uno nuevo lo cambia y dejar el campo vacío lo conserva.
- **Exportar respaldo:** un solo botón que pregunta cómo: **Cifrado (recomendado)** o **Sin cifrar** (ver [RESPALDOS.md](RESPALDOS.md)).
- **Importar datos:** restaura un respaldo desde un archivo.
- **Respaldo automático:** muestra la fecha del último respaldo y el botón **Ver respaldos** para ver y configurar el autosave.

### Ventas e inventario

- **Calculadora de billetes al cobrar:** muestra el panel de denominaciones (1, 5, 10, 20, 50…) para contar el efectivo al cobrar.
- **Recibo digital por venta:** al terminar una venta, ofrece un recibo con la tienda, la fecha, los productos con cantidad y precio, el total, el método de pago y el vuelto (si lo hay), para compartirlo por WhatsApp o guardarlo en PDF. Viene **apagado por defecto**: con el interruptor apagado la venta termina como antes y no se ofrece ningún recibo.
- **Escanear código de barras al vender:** muestra el botón **Escanear código** en Ventas para meter el producto al carrito con la cámara (EAN-13, UPC o Code128). Viene **apagado** por defecto; al activarlo, la librería de lectura solo se carga al abrir el escáner. Necesita el código guardado en cada producto (Inventario → Editar producto → Código de barras). En el APK la cámara funciona directo; en la web (PWA) necesita HTTPS y permiso de cámara.
- **Stock mínimo por defecto:** el número que se pone solo al crear un producto nuevo.
- **Cuadre por turno** y **Modo empleado:** se mudaron a **Más → Turnos y empleados** (ver [Turnos y empleados](#turnos-y-empleados)).

### Notificaciones y avisos

- **Activar notificaciones:** avisan de stock bajo, hora de arqueo, anomalías críticas, cierre pendiente y respaldo pendiente. Si el dispositivo no las soporta, la app lo avisa (en iPhone hay que instalar la app como PWA).
- **Hora de arqueo:** la app avisa con una notificación si llega esa hora y no hay arqueo registrado hoy.
- **Probar notificación:** envía una notificación de prueba.
- **Cuándo avisarme** (desplegable): 7 avisos, cada uno con su explicación — Cierre pendiente (30 días), Mermas por semana (3), Faltantes por mes (2), Sobrantes por mes (2), Días sin respaldo (7), Días sin movimiento (60) y Descuento que avisa (20 %: la app avisa, no bloquea el descuento).

### Acerca de Tienda Pro

- **Versión 6.0 · Datos locales**, con los conteos de productos, ventas y compras.
- **Almacenamiento local:** uso de disco (cuánto llevas usado de la cuota), porcentaje y si el almacenamiento es persistente; en web, si no es persistente, hay un botón para solicitarlo.
- **Actualizaciones de la app:** botón **Abrir**. Muestra la actividad en GitHub (ver [ACTUALIZACIONES.md](ACTUALIZACIONES.md)).

### Borrar todos los datos

Última fila del menú, separada del resto y en rojo:

- **Borrar todos los datos:** elimina permanentemente productos, ventas, compras, gastos, socios, asientos, pasivos, etc. No se puede deshacer (ver [RESPALDOS.md](RESPALDOS.md)). El proceso no cambia: si hay PIN, lo pide primero; luego pide confirmar; luego hay que escribir BORRAR.

Si otra pestaña de Tienda Pro está abierta, aparece un banner arriba del menú de Ajustes para cerrarla y evitar conflictos de datos. Jefe y empleado no pueden trabajar en dos pestañas del mismo navegador: la sesión es compartida; el empleado necesita otro navegador o otro teléfono.

Sin sesión de nube ni empleados, el indicador del header dice **«Sin nube»**: los cambios se guardan solo en este teléfono. No hay cola de sincronización que se vacíe porque no hay a dónde mandar nada; en cuanto entres a la nube, la primera sincronización manda todo lo guardado.

### Actualizaciones de la app

La PWA (web) se actualiza sola al recargar: el service worker trae la
última versión publicada. El APK instalado **no** se actualiza solo: hay
que descargar el APK nuevo desde GitHub Releases e instalarlo encima
del anterior (los datos locales no se pierden). Detalle completo en
[ACTUALIZACIONES.md](ACTUALIZACIONES.md).
