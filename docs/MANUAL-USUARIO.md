# Manual de usuario — Tienda Pro

> **Lector:** quien usa la app ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-23 (oleada 2, versión 7.4.0: dejar ganancia en la tienda y tarjeta Tu tienda hoy, corregir movimiento del dueño, compras con precarga de la última compra, margen en vivo, fecha retroactiva y corregir costo ya vendido, fiar lo que falta al cobrar y abono con fecha retroactiva, Maria/María no parten la deuda, deshacer el último cierre, gasto de bolsillo y «No era gasto», ganancia bruta/neta honesta en Resúmenes. Antes el mismo día, navegación: Fiados en la barra con contador de vencidos, Compras y Clientes primeras en Más, atrás vuelve a la sección anterior y la app abre donde estabas el mismo día. Antes, 2026-12-22, UX de una persona: gasto y producto cortos, merma con buscador, Hoy en Inicio, repetir compra/gasto, dinero inicial, fiado con botones y Ajustes con Mantenimiento al fondo. Antes el mismo día, Compras: crear el producto si la búsqueda no lo encuentra y modificar el precio de venta desde la compra. Antes, 2026-12-16, oleada 4: versión 7.2.0; notificaciones programadas que suenan con la app cerrada. Antes, oleada 3: versión 7.1.0; clientes que sincronizan entre teléfonos y pantalla de Ventas en conflicto. Antes, oleada 2: botón atrás cierra los diálogos locales, Caja con lo diario primero, comparar dos períodos en Resúmenes, abonar desde la ficha del cliente y oferta de registrar la compra al crear un producto) · **Estado:** vigente

Guía de uso de la app, sección por sección. Todo funciona sin internet: los datos se guardan en el teléfono y la sincronización (nube o WiFi) es opcional. Los importes se muestran en la moneda configurada y las fechas se interpretan en la hora local del teléfono.

La barra inferior tiene cuatro secciones fijas — **Inicio, Ventas, Fiados, Inventario** — y el botón **Más**, que abre el resto, agrupado en tres grupos: **Tienda** (Compras, Clientes), **Finanzas** (Caja, Resúmenes) y **Ajustes**. Sobre **Fiados** aparece un contador rojo con los fiados vencidos (hasta «9+»); si no hay contador, no hay vencidos. Sobre **Más** aparece el contador de ventas en conflicto cuando hay alguna. Tocar la sección en la que ya estás sube al principio de la lista. Al abrir la app el mismo día vuelves a la sección donde estabas; en un día nuevo abre en **Inicio**, y si quedó un carrito a medias abre en **Ventas**. La **nube** se abre tocando el indicador de sincronización de la cabecera, y dentro de **Nube y sincronización** está **Pasar a otro teléfono sin internet** (Compartir por WiFi).

> **Consejo:** arriba de cada pantalla hay un icono de lupa para la búsqueda global (ver [Búsqueda global](#búsqueda-global)). El nombre de la tienda se cambia en **Ajustes**.
>
> **Botón atrás (Android):** cierra primero lo que tengas abierto (cobro, formulario de producto, opciones de un producto, abono de un fiado, ajustes…); si escribiste algo en un formulario, te pregunta antes de descartarlo, para que no pierdas lo tecleado, y atrás cancela esa pregunta sin perder lo escrito. Sin nada abierto, atrás vuelve a la sección anterior (no siempre a Inicio); en Inicio, minimiza la app. Desde la ficha de un cliente, atrás vuelve a la lista de clientes.

---

## Inicio (dashboard)

Es la primera pantalla al abrir la app. Muestra el estado del negocio: el saldo de caja y el valor de inventario son los actuales, y las ventas, compras y margen son del período actual (desde la fecha de inicio del período hasta hoy; esa fecha solo avanza cuando haces un cierre de período, no hay un ajuste para cambiarla a mano). La **Ganancia** es la excepción: no es la del período, sino la **ganancia disponible** — la ganancia acumulada de siempre menos lo ya retirado (ver [Caja](#caja)).

- **Efectivo en Caja:** saldo actual de la caja.
- **Valor de inventario:** lo que valen las existencias a costo.
- **Ventas, Compras y Margen (período).**
- **Ganancia:** ganancia disponible (acumulada menos retirada). Si ya retiraste ganancia, debajo aparece el desglose «Generada: … · Retirada: …».
- **Accesos rápidos:** justo debajo de las cuatro estadísticas, cuatro botones para lo más usado: **Nueva venta**, **Nueva compra**, **Nuevo gasto** y **Registrar arqueo**. Este último abre **Caja** y baja directo a la tarjeta **Arqueo de caja**.
- **Hoy:** ventas de hoy (importe y número), gastos de hoy, abonos cobrados hoy, fiados que vencen hoy y si el arqueo de hoy está hecho o sin hacer, sin cerrar nada.
- **Avisos útiles:** solo tres — stock bajo o agotado, fiados vencidos y caja sin cerrar (muchos días sin cerrar el período). Cada aviso se puede descartar; los descartados se pueden restaurar. Los gráficos ya no están en Inicio: viven en **Resúmenes → Ver gráficos**, bajo demanda.
- **¿Con cuánto dinero empiezas?:** si la caja está a 0 y todavía no hay movimientos, Inicio lo pregunta; el dinero entra como movimiento del dueño. También puedes empezar sin dinero.

El período actual se reinicia al hacer un **cierre de período** (ver [Caja](#caja)).

## Ventas

**Ruta:** barra inferior → **Ventas**.

### Hacer una venta

1. Busca el producto por nombre o código en el buscador de arriba y tócalo para añadirlo al carrito. La búsqueda es la misma en Ventas, Compras, Ajuste, Inventario y la lupa global: sin tildes vale («cafe» encuentra «Café»), por varias palabras en cualquier orden y con tamaño pegado o separado («aceite 1l» encuentra «Aceite vegetal 1 L»). El resultado más exacto va primero y el contador dice la verdad («20 de 37 resultados»). Sin escribir, primero salen los productos recientes. Si el producto existe pero está **sin stock**, aparece con su nombre en la sección **Agotados**: tócalo (o toca **Registrar compra**) y vas directo a registrar la compra de ese producto; al guardar vuelves a Ventas con el producto ya en el carrito. No hace falta crear otro producto igual (debajo sigue la opción de crear uno nuevo por si no era ese). Con Enter solo se añade si hay un ganador claro; si hay varios parecidos, la app te pide tocar el que quieres. Si pides más cantidad de la que hay, la cantidad se topa en el stock y la app te lo dice («Solo hay 3 de Café: dejé 3»).
2. Toca el producto para añadirlo al carrito; al seleccionarlo la búsqueda se cierra sola. Para añadir otro producto, toca el buscador de nuevo. Ajusta la cantidad con los botones **+** / **−** o tocando la cantidad. **Limpiar carrito** pide confirmación y después ofrece **Deshacer** por si lo tocaste por error.
3. Cada línea del carrito trae su precio en un campo visible: toca el precio y escribe el nuevo (por ejemplo, para venderle más barato a un mayorista). Si el precio difiere del normal, la línea lo dice («Normal $500 · cobras $450 (−10 %)») con botón **Volver a $500** para deshacerlo en un toque; si la rebaja pasa el porcentaje de **Ajustes → Descuento que avisa** o vendes bajo costo, la línea avisa en el momento (no bloquea). La rebaja queda registrada como descuento en la venta. Si añades otra vez un producto que ya está rebajado en el carrito, la unidad nueva entra a precio normal en su propia línea: la rebaja no se hereda sola.
4. Revisa el total y toca **Cobrar**: el total y el botón quedan fijos sobre la barra inferior, sin bajar la pantalla aunque el carrito sea largo.
5. En el cobro, toca el botón **Efectivo** o **Fiado** (solo efectivo desde el 2026-12-09). Solo el **efectivo** entra a la caja. El **fiado** tampoco entra a caja: es una venta a crédito (ver **Fiados**, abajo) y en el Libro diario debita **Cuentas por cobrar**. Las ventas viejas por transferencia o tarjeta se siguen viendo con su método, pero ya no se pueden crear: en el Libro diario debitaban su cuenta (**Banco (transferencias)** o **Tarjeta**) en vez de Caja.
6. Si el cliente paga una parte y **falta dinero**, aparece **Fiar los $X que faltan**: pagó una parte ahora y fía solo la falta (la frase «Pagó $X ahora · fía $Y» queda en el aviso, el recibo y el historial). Lo pagado entra a caja como abono inicial y el resto queda como fiado del cliente que escribas; el límite de crédito, si lo hay, mira solo la falta. El **Deshacer** del aviso también deshace ese abono inicial.
7. El **dinero recibido es opcional**: si lo dejas vacío, la venta se registra como pago exacto, sin vuelto. Los botones **Exacto** y los montos redondos (por ejemplo **$800**, **$1.000**) rellenan el recibido en un toque y muestran el vuelto; confirmar sigue siendo tu toque. El teclado solo sale si tocas el campo para escribir otro monto. Si escribes cuánto te entregó el cliente, la app calcula el vuelto y te avisa si falta dinero. Al confirmar, el aviso final dice el vuelto («Venta exitosa: $730 · Vuelto $270») y trae **Deshacer** por si te equivocaste: anula esa venta (con PIN si lo tienes activo) y el carrito vuelve como estaba, salvo que ya hayas empezado otra venta. Si el recibo digital está activado, el **Deshacer venta** va dentro del recibo. Si el cliente paga en efectivo, usa la **calculadora de billetes**: escribe cuántos billetes o monedas de cada denominación te entrega (1, 5, 10, 20, 50, 100, 200, 500, 1000, 2000 y 5000) y la app calcula el total recibido y el **vuelto**. La calculadora se puede activar o desactivar en **Ajustes → Ventas e inventario** (Calculadora de billetes al cobrar); viene apagada por defecto.
8. Confirma el pago. La venta queda registrada y el stock se descuenta de inmediato. Si el **recibo digital por venta** está activado en **Ajustes → Ventas e inventario**, al terminar la venta se ofrece el recibo: lo puedes **compartir por WhatsApp** o **copiar el texto**.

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

- En el historial, cada venta tiene el botón **Anular**: se abre **un solo diálogo** con el motivo ya elegido («Error de registro»; puedes tocar otro o escribir el tuyo) y una frase de lo que pasará. Al guardar, si tienes PIN activo se pide ahí; sin PIN anula directo. La venta queda marcada como anulada y **el stock vuelve** a los lotes de los que salió.
- También se puede anular **un solo producto** de una venta (botón junto al ítem), con el mismo diálogo único: se devuelve solo esa cantidad al stock y se recalcula el total.
- Las ventas anuladas no cuentan en ventas ni en ganancia, pero quedan en el historial para consulta.
- **Venta fiada:** si la venta era fiada y aún no tiene abonos, anularla **borra también su fiado** (el cliente ya no debe nada). Si ya tiene abonos cobrados, **no se puede anular**: el dinero ya entró a caja y habría que devolverlo primero. Anular un solo producto de una venta fiada **ajusta el total del fiado** (y su saldo) al total que queda, salvo que lo abonado supere ese total.

### Precio congelado en el carrito

El precio de un producto queda **congelado al entrar al carrito**: si el precio del catálogo cambia mientras vendes (por ejemplo, porque otro teléfono tuyo sincronizó un precio nuevo), cobras el precio anterior (el que tenía el producto al entrar). Arriba del historial hay un aviso discreto con cuántas ventas del período se cobraron con precio anterior («N ventas cobradas con precio anterior al cambio de catálogo»).

## Fiados (ventas a crédito)

**Ruta:** barra inferior → **Fiados**.

Un fiado es una venta que el cliente **debe**: se lleva la mercancía y paga después, en uno o varios abonos. El cliente se escribe por nombre en cada venta y la app lo reúne en el directorio de **Clientes** (solo quienes deben o han debido).

### Vender fiado

1. Haz la venta normal (carrito, **Cobrar**).
2. En el cobro, elige el método **Fiado**.
3. Escribe el **nombre del cliente (obligatorio)** y, si quieres, despliega **Fecha de vencimiento (opcional)** y ponla. Sin cliente la venta no se confirma.
4. Confirma. La venta queda registrada (total, ganancia y stock, igual que las demás), pero **no suma al saldo de caja** hasta que el cliente pague. En el Libro diario debita **Cuentas por cobrar** y acredita **Ingresos por ventas**.

### Ver fiados y abonar

La pantalla **Fiados** muestra arriba el **total por cobrar** (suma de saldos pendientes) y cuántos hay vencidos y pagados. Abajo, tres listas:

- **Vencidos:** pendientes cuya fecha de vencimiento ya pasó y con saldo mayor que 0. La app avisa **una vez al día** si hay fiados vencidos (a las 9:00, hasta 3 días seguidos si no abres la app), con cuántos son y cuánto hay por cobrar, sin el nombre de ningún cliente en la pantalla bloqueada. Tocar el aviso —o la fila de vencidos de **Inicio**— abre directo el **abono del vencido más antiguo con el monto ya puesto**. Si saldas el fiado, el aviso programado se cancela al momento: no suena falso a la mañana siguiente.
- **Pendientes:** los que aún deben (sin vencer).
- **Pagados:** historial de fiados ya saldados.

Cada fiado muestra cliente, fecha de la venta, total, lo abonado, el **saldo pendiente** y el vencimiento, si lo tiene. Para cobrar:

- **Abonar:** escribe el monto (mayor que 0) y confirma; los botones **Todo** y **Mitad** ponen el monto sin teclear. Si el cliente tiene varias deudas, el diálogo y los avisos dicen también **cuánto debe en total**, no solo de este fiado. El abono **entra a caja como ingreso** y baja el saldo pendiente. En el Libro diario debita **Caja** y acredita **Cuentas por cobrar**. Si escribes **más de lo que el cliente debe**, la app te avisa antes de guardar cuánto se registrará (solo el saldo, y el fiado queda pagado) por si tecleaste un cero de más.
- **Saldar $X:** cobra el saldo restante completo en **un toque, sin diálogo** (el botón dice el monto); el fiado queda **pagado** y abajo aparece una barra con **Deshacer** y **Recibo**. Puedes deshacer durante **10 minutos** (la barra dice hasta qué hora), aunque cambies de pantalla o se cierre la app y la reabras dentro de ese rato; deshacer deja el fiado debiendo lo mismo de antes y saca el dinero de caja, con su rastro en **Ver abonos**. Pasados los 10 minutos, la corrección sigue en **Ver abonos → Corregir**. Si al cliente le queda otra deuda, la barra lo dice («aún debe $X en total»), nunca «ya no debe nada» debiendo.
- **Abono de otro día:** en el diálogo de abonar, **Fecha: hoy** está plegada; con **Fue otro día** el abono cuenta en ese día (nunca futuro, ni antes de la venta, ni en un período ya cerrado; si ese día ya contaste la caja, la app avisa). El historial dice además cuándo lo registraste.
- **Corregir un abono:** toca **Ver abonos** en el fiado (también desde la ficha del cliente) y luego **Corregir** en el abono equivocado. Escribe el monto bueno encima del que viene puesto, deja el motivo («Error al teclear» ya viene elegido) y guarda: la app te dice en una frase cuánto volverá a deber el cliente y cuánto subirá o bajará la caja. **Anular este abono** lo deja en cero, y un abono anulado se puede revivir escribiendo un monto. Queda el rastro de cada corrección bajo el abono, y un fiado pagado puede volver a pendiente si corriges a menos.

### Directorio y ficha de cliente

En **Fiados → Ver directorio de clientes** (también **Más → Clientes**) están solo las personas que deben o han debido (no cada comprador en efectivo). Toca un cliente para ver su ficha: cuánto debe, su historial de fiados, y sus datos (teléfono, notas y límite de crédito opcional). Desde la ficha puedes **Abonar** o **Saldar** cada fiado sin salir de ella, y recordarle la deuda por WhatsApp si tiene teléfono. Los clientes **sincronizan entre tus teléfonos** (nube y WiFi): si el mismo cliente se creó en dos teléfonos, la app los fusiona por nombre y los fiados quedan enlazados a la ficha que sobrevive. «Maria» y «María» son la misma persona al fiar (la deuda no se parte por la tilde; la ñ sí distingue). Si ya había dos fichas parecidas de antes, **Clientes** te las propone («¿Es la misma persona?») con la deuda de cada una: nada se une sin tu sí, y la unión se puede deshacer.

### Modo empleado

Desactivado desde el 2026-12-14, junto con todo el sistema de empleados y cuentas: ya no aparece en la app ni se puede activar (ver [Empleados y cuentas (desactivado)](#empleados-y-cuentas-desactivado)).

## Compras

**Ruta:** **Más → Compras**.

### Registrar una compra

1. En **Compras** el formulario está arriba: busca el producto en el buscador y tócalo. Si no está en el catálogo, toca **Crear «nombre buscado»**: se abre el formulario de producto con ese nombre ya escrito (el producto nace **sin stock** y el formulario no pide stock ni coste) y, al guardarlo, vuelves solo a esta compra con el producto ya seleccionado para escribir cantidad y costo. Las compras se pagan **solo en efectivo**, igual que las ventas y los gastos, y restan de la caja. Si llegas desde «Registrar compra de este producto» al crear un producto en Inventario, también ya viene seleccionado.
2. Al elegir el producto se **precarga su última compra** (cantidad y costo, editables): la línea «Última compra: … Revisa cantidad y costo.» dice de dónde salieron y nada se guarda hasta registrar. Escribe o corrige la **cantidad** y el **costo unitario** (mayor que 0, obligatorio); el resumen dice en vivo la **ganancia por unidad**, y si el costo es mayor o igual que el precio de venta avisa y al registrar pide confirmación (no bloquea: puedes seguir, o modificar el precio ahí mismo sin perder lo tecleado). Si prefieres poner el costo total de todo, activa el interruptor **Costo total (no por unidad)**: la app calcula el costo por unidad (total ÷ cantidad) y el total guardado es el que escribiste, exacto; si ya habías tecleado un valor, te pregunta «¿Es el costo de cada uno o el total?» con los dos totales para no reinterpretarlo. El formulario muestra también el **precio de venta** actual del producto: con **Modificar precio de venta** puedes cambiarlo ahí mismo (se guarda al tocar **Guardar precio**, sin perder la cantidad ni el costo que ya escribiste).
3. La fecha viene plegada como **Fecha: hoy**; con **Fue otro día** la compra cuenta en ese día (nunca futuro ni en un período ya cerrado; el historial dice «registrado hoy»). Guarda con **Registrar compra**. La app crea automáticamente un **lote** con ese costo y esa cantidad, que queda disponible para vender.

> **La compra no puede dejar la caja en negativo** (mismo criterio que el retiro): si el total supera el efectivo en caja, la app la bloquea y dice cuánto hay; toca **Meter dinero ahora** en el propio aviso (el monto que falta viene escrito), mete el dinero y vuelve a registrar la compra sin perder lo tecleado. No hay compras a crédito: una compra es siempre un pago en efectivo al contado. Al editar una compra, el tope cuenta el total viejo como devuelto (la compra vieja se sustituye, no se suma).

Cada compra genera un lote nuevo, aunque sea del mismo producto: así cada lote conserva su costo real y el FIFO funciona.

### Editar o eliminar una compra

- **Editar:** toca el lápiz de la compra. Puedes cambiar cantidad y costo mientras el lote no tenga ventas.
- **Corregir costo:** si el lote ya se vendió y el costo estaba mal tecleado, en el historial toca **Corregir costo**: un diálogo con el costo total bueno, el motivo ya elegido y una frase de lo que pasará (la cantidad y el stock no se tocan; la ganancia de lo ya vendido se ajusta y queda el rastro). Si la compra es de un período ya cerrado, no se ofrece.
- **Eliminar:** toca el icono de papelera. Solo se puede eliminar una compra **si su lote no tiene ninguna venta**. Si el lote ya tiene ventas, la app lo rechaza con el mensaje «El lote ya tiene ventas: no se puede eliminar la compra».

El historial de compras muestra todas las compras con su fecha, producto, cantidad y costo. Cada compra no anulada trae **Repetir**: abre el formulario precargado con su producto, cantidad y costo, editable, para registrarla de nuevo con fecha de hoy.

## Inventario

**Ruta:** barra inferior → **Inventario**.

Muestra el valor total del inventario, el stock real por producto y por lote, con el costo de cada lote. La lista incluye también los productos con stock 0 (un producto recién creado ya no parece una creación fallida).

### Productos

- **Crear un producto:** toca **Crear producto** y escribe solo el **nombre**, el **precio de venta** y si es **favorito**; el resto (stock mínimo, unidad, venta por peso, código y nota) queda plegado en **Más datos (opcional)**. El producto nace **sin stock** (el formulario no pide stock ni coste): al guardarlo, la app ofrece **Registrar compra de este producto** para darle stock y coste en Compras; si venías de Compras o de Ventas porque la búsqueda no lo encontró, vas directo a esa compra sin paso intermedio, y desde Ventas, al guardar la compra, vuelves a la venta con el producto ya en el carrito. Mientras escribes, la app sugiere productos existentes parecidos («¿quisiste decir…?») para no duplicar; el nombre se guarda con la primera letra en mayúscula y el resto en minúscula. «Café» y «Cafe» son el mismo producto: si ya existe uno, el otro se rechaza como duplicado (las tildes no cuentan al comparar, pero el nombre guardado las conserva). Opcionalmente, un **código** (por ejemplo el de barras) para buscarlo rápido tecleándolo en el buscador; el código también se ve en la lista, debajo del nombre y va en el CSV.
- **Editar y archivar:** mantén pulsado un producto (o toca **⋯** en su fila) para abrir sus opciones: **Editar**, **Favorito**, **Ajustar stock** (merma o sobrante de ese producto, sin salir de Inventario) o **Archivar**. Al desplegar un producto también puedes cambiar su **precio de venta** en un solo campo con **Guardar precio**. Solo se puede archivar un producto **sin stock** (stock = 0). Los archivados se ven con **Ver archivados** y se restauran desde el mismo menú.
- **Buscar y filtrar:** busca por nombre o código con la misma regla que en Ventas (sin tildes, varias palabras, «aceite 1l»; con texto el más exacto primero, sin texto alfabético) y filtra con los botones **Todos / Con existencia / Agotados / Stock bajo**. Los avisos de agotados y stock bajo del Inicio abren el Inventario con ese filtro ya aplicado. Si la búsqueda no da resultados, aparece **Crear «nombre buscado»**: abre el formulario con ese nombre ya escrito (igual que en Ventas).
- **Stock bajo y agotado:** la lista marca los productos con poco stock o sin stock, y la app puede avisar con notificaciones (ver [Ajustes](#ajustes)).

> Un producto sin stock no se puede vender: en Ventas no aparece entre los vendibles, pero si lo buscas sale nombrado en la sección **Agotados** con **Registrar compra**.
>
> La Merma / Ajuste y su historial «Últimos ajustes» viven en **Caja** (botones «Registrar merma» y «Registrar gasto») y también se abren desde la fila de cada producto en Inventario (**⋯ → Ajustar stock**). **Compartir precios** y exportar/importar **CSV** están en el menú plegado **Más acciones**, junto a Crear producto.

## Caja y arqueos

La caja vive en el **Inicio** (saldo) y en **Caja** (arqueos y movimientos).

### Movimientos de caja

Todo lo que entra o sale de la caja queda registrado automáticamente: ventas en efectivo, gastos pagados en efectivo y el dinero que el dueño mete o saca. Cada movimiento guarda fecha, tipo, monto, concepto y método de pago. Si el saldo baja de cero, la app muestra una **alerta de caja negativa**. Los movimientos no tienen una lista propia visible: se ven reflejados en el saldo de caja, en el arqueo y en los asientos del Libro diario.

### Arqueo

El arqueo compara lo que **debería** haber en caja (saldo del sistema) con lo que **hay físicamente**.

1. Ve a **Caja** y toca **Registrar arqueo** (tarjeta **Merma, gastos y arqueo**, la primera de la pantalla): se abre directo el formulario de arqueo (o usa el botón **Registrar arqueo** de los Accesos rápidos del Inicio, que te lleva directo ahí).
2. Escribe el dinero real que contaste en la caja.
3. La diferencia se muestra **en vivo** mientras escribes el contado (**Cuadra ✓**, **Sobra …** o **Falta …**). Toca **Registrar arqueo** dentro del formulario para guardarlo directamente, sin confirmación intermedia: si falta dinero es un **faltante**, si sobra es un **sobrante**, y lo guarda con la fecha y una nota opcional.
4. La diferencia queda registrada como ajuste de caja: la caja pasa a decir lo que contaste, y el sobrante o faltante cuenta en la ganancia del período.

La app avisa con una notificación si llega la hora de arqueo y no hay arqueo registrado hoy.

**Corregir un arqueo.** Si tecleaste mal el contado o contaste mal, no hace falta hacer otro arqueo: en **Caja → Registrar arqueo → Últimos arqueos** (con **Ver más** llegas a los viejos) toca **Corregir** en ese arqueo. El diálogo trae el contado precargado: escribe el bueno, deja el motivo **Error al teclear** (o elige otro) y lee la frase de resumen («La caja bajará … y quedará en …») antes de tocar **Guardar corrección**. Si el arqueo no debió existir, toca **Anular este arqueo** en el mismo diálogo: la caja vuelve a lo que el sistema esperaba, como si la diferencia no hubiera existido; un arqueo anulado se revive corrigiéndolo y escribiendo otro contado. Si tienes PIN activo, se pide al guardar. La corrección se registra hoy aunque el arqueo sea de un período ya cerrado (el cierre viejo no se reescribe), y bajo el arqueo queda la línea de qué era y qué quedó. Si la caja quedaría negativa porque ese dinero ya se usó, el resumen te avisa y aun así puedes guardar.

## Caja

**Ruta:** **Más → Caja**.

Esta sección agrupa el movimiento del dueño, los gastos, la merma, el arqueo y el cierre de período. Lo diario va primero: la tarjeta **Merma, gastos y arqueo** abre la pantalla. La tienda es de una sola persona, sin socios (decisión del 2026-12-22): no hay bloque de socios ni reparto.

### Movimiento del dueño

- **Meter dinero:** dinero tuyo que entra a la tienda (para empezar o para reforzar la caja). Escribe el monto y una nota opcional.
- **Sacar dinero:** dinero que sale de la caja para ti. Escribe el monto y un concepto (obligatorio). No hay que elegir de dónde sale: la app lo descuenta primero de la ganancia y después del dinero metido, por dentro.
- **Dejar ganancia en la tienda:** la ganancia que decides no sacar y que pase a ser dinero de la tienda (monto que escribes tú cada vez, con atajos **Todo**/**Mitad** y **Deshacer** en el aviso). No mueve efectivo: cambia de bolsillo, de «ganancia por sacar» a dinero metido.
- **Tu tienda hoy:** tarjeta en Caja (con acceso desde Inicio) con lo que vale la tienda hoy de todo el historial: efectivo, mercancía **a costo** (nunca a precio de venta) y lo por cobrar, en dos bloques que suman lo mismo.
- **Corregir un movimiento:** en el historial, meter/sacar/dejar ganancia tienen **Corregir**: escribe el monto bueno encima del que viene puesto, deja el motivo y guarda; la frase de resumen dice cómo quedará la caja. Anular lo deja en cero sin borrarlo, y queda el rastro de antes y después.
- La pantalla muestra **Puedes sacar ahora**: el efectivo real que hay en caja y es tuyo para sacar, nunca más que el cajón. Lo que tienes en la tienda pero **no está en efectivo** (mercancía o fiados por cobrar) se nombra aparte: no se puede sacar hasta que entre a caja. También se ve lo **por cobrar a clientes**. Si intentas sacar más, el aviso dice el máximo real en efectivo. Si hay PIN activo, sacar dinero lo pide.
- Los movimientos viejos de socios y repartos, si los hubiera de una versión anterior, siguen en el historial con su monto de siempre; no se pierde ninguno.

### Gastos y merma

1. Toca **Registrar gasto** (junto a **Registrar merma**), escribe el **concepto** y el **monto** y toca **Registrar gasto**. La categoría es opcional (sin elegir queda **Otros**) y la fecha y la nota están plegadas en **Más datos (opcional)**. El método de pago es **solo efectivo** (desde el 2026-12-09): el gasto **siempre sale de la caja** (sin interruptor «Sale de caja» desde el 2026-12-22) y descuenta automáticamente; al editar un gasto viejo pagado fuera de caja se conserva ese dato histórico. Las categorías son: Luz, Agua, Alquiler, Internet, Transporte, Publicidad, Mantenimiento, Limpieza u Otros.
2. Toca **Registrar merma**, busca el producto en el buscador (como en Compras), elige **Quitar (merma)** o **Añadir (sobrante)**, escribe la cantidad y confirma: la confirmación es una sola frase con la pérdida o el costo. El motivo viene puesto según el lado y se puede cambiar; no hay motivo «Vencimiento» porque no se venden perecederos. Los sobrantes con costo 0 no muestran pérdida en el historial. Si te equivocas al teclear un ajuste, en **Últimos ajustes** (con **Ver más** para los viejos) cada ajuste tiene botón **Corregir**: escribe la cantidad buena, revisa la frase de cómo quedará la existencia y guarda; también puedes **Anular este ajuste** en el mismo diálogo, y un ajuste anulado se revive escribiendo una cantidad. Si el ajuste es de un período ya cerrado, la corrección se registra hoy sin reescribir el cierre.
3. Toca **Registrar arqueo** para abrir el formulario de arqueo (ver [Caja y arqueos](#caja-y-arqueos)).

Si el gasto lo pagaste **de tu bolsillo** y no de la caja, toca **Lo pagué de mi bolsillo**: se anota como dinero que pusiste en la tienda y el gasto a la vez, y la caja no se mueve (si el gasto supera lo que hay en caja, la app te lo propone en el propio formulario, o **Meter dinero** con el faltante, sin perder lo tecleado). Un gasto del período abierto se puede **corregir** (monto o concepto, con rastro) desde el historial, y si en realidad **no era gasto** toca **No era gasto**: «Saqué dinero para mí» lo convierte en salida del dueño, y «Era mercancía para vender» lo entra como compra si sigue en la tienda. Los gastos afectan a la **ganancia neta** del período. La pantalla muestra el total por categoría **acumulado (todo el historial, no solo el período)**.

### Historial único

Un solo **Historial** cronológico agrupa los movimientos del dueño (meter y sacar dinero, incluidos los viejos de socios y repartos) y los gastos, con una insignia de tipo en cada fila (sacar dinero se muestra con signo negativo, como salida). Tiene **buscador** (por nombre, fecha o monto) y **filtro por tipo** (Todos, Movimiento del dueño, Gasto). Desde ahí se puede **Repetir** un gasto (formulario precargado y editable, con fecha de hoy), editarlo o eliminarlo.

### Cerrar el día

En Caja, tarjeta **Cerrar el día**: cuenta el efectivo del cajón (**Contar la caja**), mira el resumen de hoy (ventas, gastos, abonos, lo que te deben y lo que hay en caja) y el estado de la **copia fuera del teléfono** (al día o pendiente). Cerrar el día **no cierra el período ni congela la ganancia**: es lo de cada noche. Si contaste mal, **Corregir el conteo** lleva a corregir ese arqueo.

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
- **Balance general (estado de situación):** activos (caja, inventario y cuentas por cobrar), pasivo (pagos por fuera de caja: gastos que alguien pagó por fuera de la caja y la tienda se los debe) y patrimonio (dinero metido por el dueño, resultado histórico y dinero sacado), con la identidad activo = pasivo + patrimonio.
- **Libro diario:** asientos automáticos de partida doble por cada movimiento (cada venta, compra, gasto o movimiento del dueño genera su asiento). Los asientos **no se editan a mano**: se reconstruyen desde los datos. **Últimos asientos** muestra los 30 más recientes (del período filtrado, si hay filtro).
- **Diagnóstico:** compara la caja, el inventario, el resultado neto y lo por cobrar según el libro con los saldos del sistema (incluye «Por cobrar (libro) vs suma de saldoPendiente de fiados»).

> **Lo que el Libro diario no tiene:** no hay apartados de «Estado de resultados» (sus cifras están en el Resumen del Cuadre por período, arriba), ni de «Flujo de caja» (no existe ese reporte: las entradas y salidas de efectivo solo se ven reflejadas en el saldo de caja, el arqueo y los asientos), ni de «Cuentas por pagar» (la base guarda una tabla de pasivos con acreedor, monto y vencimiento, y la app avisa si una deuda vence, pero no hay ninguna pantalla para ver, crear o pagar deudas; el único pasivo del balance general son los pagos por fuera de caja).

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

### Pantalla

- **Tamaño de letra:** botones A− / A+ (de 1× a 2×); una frase de ejemplo crece o se achica para ver cómo queda.
- **Tema:** Claro u Oscuro. El botón del encabezado cambia lo mismo.
- **Búsqueda global:** muestra u oculta el buscador global de la barra superior (ver [Búsqueda global](#búsqueda-global)).

### Datos y seguridad

- **PIN operaciones sensibles:** protege exportar, restaurar y borrar. Al crear uno nuevo hay que escribirlo **dos veces** (4 a 6 dígitos) y tocar **Guardar PIN**: el interruptor no se enciende ni se guarda nada hasta entonces, así un error de dedo no deja un PIN que no conoces. Anótalo en un papel guardado fuera del teléfono. Si ya hay un PIN, cambiarlo pide el PIN actual antes; desactivarlo también.
- **Exportar respaldo:** un solo botón que pregunta cómo: **Cifrado (recomendado)** o **Sin cifrar** (ver [RESPALDOS.md](RESPALDOS.md)).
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

Sin sesión de nube, el indicador del header dice **«Sin nube»**: los cambios se guardan solo en este teléfono. No hay cola de sincronización que se vacíe porque no hay a dónde mandar nada; en cuanto entres con tu cuenta de Google en **Nube y sincronización**, la primera sincronización manda todo lo guardado.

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
al cerrar y abrir la app (con WiFi descargan solas; con datos móviles
preguntan una vez por versión); el panel de detalles muestra además
cuánto tardó el último arranque. Los cambios nativos siguen exigiendo descargar el APK nuevo
desde GitHub Releases e instalarlo encima del anterior (los datos
locales no se pierden). Detalle completo en
[ACTUALIZACIONES.md](ACTUALIZACIONES.md).
