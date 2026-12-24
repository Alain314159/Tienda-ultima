# Sincronización — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-15 (oleada 1 P1: clientes sincronizan con fusión por nombre, migración 0007 APLICADA; detalle de rechazos consumido con cuarentena; tablas de equipo dormidas no viajan con la llave apagada; sala WiFi separada del código; ventas en conflicto con ruta propia. Antes: migración 0004 aplicada; A9b tiempo real en la app; Lote A8: ventas en conflicto, precio congelado y corrección de reloj; Lote A10: avisos, bloqueo temporal, revocación con corte en el servidor y cierre de día; Lote A12: validación en el servidor — migración 0005 APLICADA Y VERIFICADA 2026-12-08; Lote A13: la credencial del empleado se renueva al entrar y tras cada sync; Lote A2 integrado — entrar con correo ya existe — y nota sobre la «vuelta corta»; migración 0006 APLICADA Y VERIFICADA 2026-12-09, con keep-alive autenticado; Dexie v17; ADR-0008/0009) · **Estado:** vigente

Tienda Pro guarda todo en el teléfono y funciona sin internet. La sincronización es **opcional** y sirve para tener los mismos datos en varios teléfonos. Sin sincronización la app sigue funcionando al 100% con los datos locales: nada deja de funcionar, solo que cada teléfono tiene sus propios datos. Hay dos formas, que se pueden usar juntas o por separado:

| Vía                 | Para qué sirve                                          | Necesita                                                                                                      |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Nube (Supabase)** | Mantener los teléfonos sincronizados aunque estén lejos | Internet y una cuenta (Google o correo y contraseña; el login por correo es el Lote A2, integrado 2026-12-07) |
| **WiFi directo**    | Pasar los datos de un teléfono a otro sin internet      | Que los dos teléfonos estén en la misma red WiFi (y con internet si se conectan con el código)                |

Las dos vías usan el mismo motor: cada cambio se registra con su fecha (`ts`) y el dispositivo que lo hizo, y al aplicar cambios remotos gana el más nuevo. Los detalles técnicos están en [PLAN-CUENTAS-Y-SINCRONIZACION.md](PLAN-CUENTAS-Y-SINCRONIZACION.md).

## Qué se sincroniza

Viajan **20 tablas**: productos, lotes, ventas, compras, ajustes, arqueos, movCaja, cierres, capital, retiros, socios, distribuciones, gastos, turnos, fiados, clientes, empleados, dispositivos, miembros y avisos.

`pasivos` y `auditorias` salieron de sync el 2026-12-22 (recorte QUITAR 1): ningún flujo las escribe. Las tablas Dexie se conservan con sus filas locales (reversible si se decide conteo físico); una fila de esas tablas que llegue de una versión vieja se ignora como no sincronizable. El servidor no cambia: sus migraciones aplicadas siguen aceptándolas, así un teléfono con la versión anterior no recibe rechazos durante la transición.

Los **clientes** (directorio de deudores) sincronizan desde la oleada 1 (2026-12-15, migración 0007 aplicada): nombre normalizado, teléfono, notas y límite de crédito llegan al segundo teléfono junto con sus fiados, así el recordatorio de WhatsApp funciona igual en los dos. Si dos teléfonos crearon «María» sin conexión con ids distintos, al sincronizar se **fusionan en una sola**: sobrevive el id menor (determinista en ambos teléfonos), los campos salen de la versión más nueva rellenando huecos con la otra, los fiados del perdedor se re-enlazan al superviviente y el perdedor queda en `descartes` con motivo `fusionado-cliente` (no restaurable: restaurarlo resucitaría el duplicado). El esquema Dexie no cambió (clientes ya existía desde v14; sigue v17).

Las 4 últimas son las del sistema de cuentas / equipo (Dexie v15, Lote A1a; aceptadas por el servidor en la migración 0003). Con la llave de cuentas **apagada** (ADR-0015, el estado actual) esas 4 tablas **no viajan** ni por nube ni por WiFi: no se suben, no se bajan y una fila de equipo que llegue de otro teléfono no se aplica, así los `claveHash` de empleado no salen del teléfono sin necesidad. El seguimiento local sigue registrando sus cambios y el cursor de subida avanza sobre ellas sin bucle; queda un marcador (`equipo_resubida_pendiente`) para que, al reactivar las cuentas, la primera vuelta suba el estado completo y el equipo dormido llegue entero. Con la llave encendida viajan como cualquier fila, con la misma regla de conflicto. Los PIN de empleado viajan como hash PBKDF2, nunca en claro; el PIN del jefe no viaja nunca.

## Avisos, bloqueo y revocación (Lote A10)

Todo viaja por `cambios` como cualquier fila, por los dos caminos:

- **Avisos del jefe:** una nota de una vía («Cierra a las 6») que el jefe escribe en Equipo para un empleado. El teléfono del empleado la muestra como tarjeta en Ventas hasta que la marca como leída; la lectura viaja de vuelta y el jefe la ve como «visto». Sin respuestas: el empleado solo confirma lectura.
- **Bloqueo temporal:** un campo en la fila del empleado (`bloqueado` + `bloqueadoEn`). Al recibirlo, el terminal deja de vender y de cobrar abonos hasta que el jefe lo quita. No borra nada ni revoca: es distinto de la revocación. El empleado sigue con sesión y ve «Terminal bloqueado por el jefe».
- **Revocación:** la fila `empleados` con `activo: false` viaja por `cambios` (local al instante, nube cuando hay internet). Además, el jefe corta la membresía en el servidor con el RPC `revocar_miembro` (`miembros_tienda`, Lote A3): la cuenta deja de ver la tienda al instante. Sin internet (o si el RPC falla) el corte queda pendiente en el teléfono del jefe (`tp-equipo-cortes-pendientes`) y se reintenta tras cada sincronización correcta. El teléfono revocado, al recibir la revocación, guarda un registro local de lo que vendió (auditoría), cierra su sesión y **borra los datos del negocio** (catálogo, ventas, fiados, cambios y cursores; la configuración del teléfono se conserva). Si el teléfono no vuelve a conectar no puede hacer daño: sus ventas ya sincronizadas las ve el jefe, y la credencial de 7 días es la red de seguridad (salvo que el jefe la haya puesto indefinida: entonces esa red no existe y el teléfono revocado sigue entrando sin internet hasta que sincronice). La credencial se renueva sola al entrar y tras cada sync (Lote A13): sin esa renovación, a los 7 días el login sin internet dejaba de entrar aunque el empleado sincronizara a diario.

## Cierre de día (Lote A10)

Antes de cerrar el período, el jefe pide a cada teléfono de empleado sus cambios pendientes: el canal local manda un `pedir` (el otro lado responde con un `delta`) y se hace una vuelta de nube (lo que el empleado ya subió). El resumen muestra por empleado sus ventas y su efectivo de hoy, su último contacto y cuántas ventas siguen sin sincronizar. Ese número lo anuncia cada teléfono en su latido (`pendientes`, ventas en cola sin enviar). El empleado sin contacto se nombra («Falta Luis: 3 ventas sin sincronizar») y el jefe decide si esperar o cerrar con lo que hay: las ventas que lleguen tarde caen en el período siguiente (Lote A8, `esVentaTardiaSinContar`).

## Qué NO viaja

- **Asientos (libro diario):** no se sincronizan porque cada teléfono los **reconstruye** desde ventas, compras, gastos y demás. El resultado es el mismo en todos los dispositivos.
- **Configuración (config):** nombre de la tienda, tema, PIN, umbrales y demás ajustes son **por teléfono** y no se copian. El PIN nunca sale del teléfono que lo tiene.
- **Pasivos y auditorías:** tablas locales sin uso desde el recorte 2026-12-22; no viajan ni se validan.
- **Registro de transporte (cambios, descartes, syncMeta):** son el registro interno de qué se envió y qué se recibió; no son datos del usuario.

## Resolución de conflictos

Si el mismo registro cambia en dos teléfonos antes de sincronizar, **gana el cambio más nuevo**. El orden se decide por `(ts, dispositivo)`: primero por la marca de tiempo del cambio y, si empatan, por el identificador del dispositivo (gana el mayor). La versión que pierde no se borra del todo: se guarda en una tabla interna (`descartes`) por si hace falta recuperarla.

Consecuencias prácticas:

- Si dos teléfonos editan el **mismo** producto a la vez, queda la edición más reciente y la otra se descarta (pero queda guardada en `descartes`).
- Si un teléfono **borra** un registro y otro lo **edita**, gana el cambio más nuevo: si el borrado es más nuevo, el registro se borra en todos; si la edición es más nueva, el registro vuelve.
- Los cambios en registros **distintos** nunca chocan: se mezclan sin problema.

### Ventas en conflicto (Lote A8)

Las ventas son eventos que se suman, nunca se reescriben. Si dos teléfonos venden la última unidad antes de sincronizar, **ninguna venta se borra**: al sincronizar, el re-juego FIFO (`rejugarStock` en `src/services/fifo.ts`, corrido por `resolverConflictosStock` en `src/services/conflictos.ts`) re-asigna las ventas a los lotes en orden `(fecha, dispositivo)` y marca la segunda como `'sin-stock'`. La venta queda en **Ventas en conflicto**: desde la oleada 1 (2026-12-15) esa pantalla tiene ruta propia (`/ventas-conflicto`, `VentasConflictoView.vue` con el mismo `BloqueConflictos`) registrada siempre, también con las cuentas desactivadas (ADR-0015), y el menú «Más» la ofrece con su contador cuando hay alguna. No reactiva cuentas ni empleados: es solo la salida para resolver la venta, confirmándola como **fiado** (nace el fiado del cliente) o **encargo** (el cliente lo recoge/paga luego), o **anulándola con devolución** (motivo obligatorio, PIN, restaura el stock).

- Una venta resuelta nunca vuelve a marcarse: la resolución es definitiva.
- Si llega una compra después, la venta vuelve a caber y la marca se limpia sola.
- Una venta que llega cuando su período ya está cerrado no reabre el cierre: se marca `'fuera-periodo'` y **cuenta en el período siguiente** (cuadre vivo, totales del período y cierre); el cierre limpia su marca en la misma transacción en que cuenta su dinero (una sola vez, nunca doble conteo).
- Los abonos siempre suman: si el jefe anula un fiado mientras un empleado cobra un abono, el abono queda registrado y el jefe lo ve en «La tienda ahora mismo» para devolverlo o reasignarlo.
- El precio del carrito queda congelado al entrar el producto: si el jefe cambia el catálogo mientras el empleado vende, el empleado cobra el precio anterior y la venta queda marcada (`precioAnterior`); el jefe ve un aviso discreto en Ventas («N ventas cobradas con precio anterior al cambio de catálogo»).
- Reloj (diseño §3.6): el jefe emite su hora en cada latido del canal persistente y cada teléfono corrige sus marcas con el desfase (`corregirReloj` en `src/sync/seguimiento.ts`; se ignora si es menor de 1 s, se limita a ±24 h). Además, una marca remota futura nunca arrastra el reloj lógico local hacia adelante: al adoptarla se limita al presente. Sin NTP ni internet.

## Nube (Supabase)

La nube es un proyecto de Supabase del dueño de la app (`chstqhjoizljlpgehdkn`). Los teléfonos no leen ni escriben la tabla directamente: usan funciones del servidor — `sync_empujar` (subir cambios), `sync_tirar` (bajar cambios), `sync_latido` (comprobar que el servicio responde), `agregar_miembro` y `revocar_miembro` (membresía, migración 0003) — y solo se puede entrar con una sesión válida (Google o correo y contraseña, Lote A2 integrado). La migración 0006 (APLICADA 2026-12-09; ver «Migración 0006» abajo) añade `sync_empujar_detalle` (subir devolviendo los rechazados con motivo), `salir_de_tienda` (abandonar la propia membresía) y cierra el latido público (solo autenticados).

La nube es el **modo con internet** de la app, un camino de pleno derecho, no un respaldo del offline: con internet, los teléfonos de la tienda se mantienen sincronizados; sin internet, la app sigue vendiendo igual y lo pendiente viaja cuando vuelve la conexión. El tiempo real («La tienda ahora mismo» en vivo) es el Lote A9a (migración 0004, aplicada 2026-12-07): la suscripción `postgres_changes` avisa en vivo y la app re-tira con `sync_tirar`; la sincronización periódica (cada 45 s) y manual («Sincronizar ahora») quedan como respaldo si Realtime cae.

### Membresía de tienda (migración 0003)

La tienda pertenece al jefe: los datos de la tienda viven en la nube bajo la cuenta del jefe (su `uid` de Auth es la tienda; no hay tabla de tiendas).

**Multi-tienda (2026-12-24):** con varias tiendas en el teléfono (base por tienda, registro `tiendaPro:registroTiendas`), la nube sigue siendo tienda = uid hasta que la migración `0010_tiendas_entidad.sql` esté aplicada y verificada en producción (está preparada en el repo, **no aplicada**). Mientras tanto, solo la tienda principal sincroniza con la nube; cualquier otra tienda queda bloqueada con mensaje claro («todavía no se guarda en la nube…») y funciona en local y por WiFi, para que sus filas no se mezclen con las de la principal bajo el mismo uid. La 0010 crea la entidad `tiendas`, añade `tienda_id` a `sync_registros` (lo viejo queda como principal), deja las RPC viejas filtrando solo la principal para siempre (el teléfono viejo nunca ve otra tienda) y añade `sync_empujar_detalle_v2` / `sync_tirar_v2` con tienda; el bloqueo del cliente se retira en un cambio aparte, tras verificarla. El empleado no tiene «sus» datos en la nube: tiene **membresía** para leer y escribir los datos de la tienda del jefe. La membresía vive en la tabla `miembros_tienda` (`tienda_id` = uid del jefe, `miembro_id` = uid del empleado, `rol` = `empleado`, `activo`, `creado_en`).

Reglas que cumple el servidor (`supabase/migrations/0003_miembros_tienda.sql`):

- **Quién eres:** sin sesión, nada.
- **De qué tienda:** si eres miembro activo de una tienda, esa es tu tienda; si no, tu propio uid (eres dueño de tu propia tienda, aunque esté vacía). Una cuenta sin membresía no ve nada de la tienda de otro.
- **Empujar:** las filas que sube un empleado se guardan bajo el `user_id` del dueño, con su `dispositivo` como marca. Así el jefe las ve y el resto de miembros también.
- **Tirar:** solo se bajan las filas del dueño de tu tienda, desde tu punto de lectura. Y con el segundo cerrojo por rol, el empleado solo baja las 8 tablas que necesita — productos, lotes, ventas, fiados, empleados, dispositivos, miembros, avisos —; el jefe baja todo. El rol lo resuelve el servidor, no lo declara el cliente.
- **Revocar:** poner `activo = false` (`revocar_miembro`, solo sobre la propia tienda) corta el acceso al instante, aunque el teléfono siga teniendo sesión. La revocación local (fila en la tabla `empleados` que viaja por `cambios`) sigue existiendo para bloquear y vaciar el teléfono cuando la recibe; la membresía es el seguro del servidor.
- **Un usuario, una tienda (por ahora):** un empleado pertenece a una sola tienda activa. La multi-tienda sigue documentada para el futuro, no se hace.

El jefe añade miembros solo a su tienda (`agregar_miembro`: el `tienda_id` siempre es su propio uid, nunca viene de parámetro) y no puede añadir a alguien que ya sea miembro activo de otra tienda. Crear cuenta no crea tienda: la tienda se crea o se une de forma explícita («Crear mi tienda» / «Unirme a una tienda»).

La migración 0006 (APLICADA 2026-12-09) cierra el secuestro de tienda (R6 E2): `agregar_miembro` rechaza agregar a quien ya sea dueño de una tienda con datos o con empleados (la membresía tiene precedencia sobre la propiedad: agregarlo le robaría su tienda) y rechaza que un empleado agregue a nadie (solo el dueño agrega). Además añade `salir_de_tienda()`: cualquier miembro puede abandonar su tienda desactivando su propia membresía (idempotente; no borra lo ya subido ni cierra la sesión).

El modelo de membresía también está en [SEGURIDAD.md](SEGURIDAD.md) («Membresía de tienda»), actualizado el 2026-12-07 tras integrarse el lote B8.

### Tiempo real (Lote A9a, migración 0004, aplicada 2026-12-07; Lote A9b, en la app)

«La tienda ahora mismo» se actualiza en vivo por Realtime (`postgres_changes` sobre `sync_registros`). La migración 0004 (`supabase/migrations/0004_tiempo_real.sql`, Lote A9a, solo servidor; la parte de la app — `tiempoReal.ts`, `TiendaAhoraView` — es el Lote A9b) añade una política SELECT estrecha por tienda y mete la tabla en la publicación `supabase_realtime`. Fue separada de la 0003 a propósito: la 0003 no reabrió la lectura directa (la garantía del 403 de noviembre siguió intacta tras la 0003) y la 0004 se verifica con su propio lote.

Qué hace la 0004:

- **Política `sync_registros_select_tienda`:** cada cuenta solo lee las filas de su tienda (dueño o miembro activo; un revocado o un sin-membresía resuelve su propio uid, o sea su tienda propia vacía) y, si es empleado, solo las 8 tablas del cerrojo por rol — productos, lotes, ventas, fiados, empleados, dispositivos, miembros, avisos —. Es la misma regla que `sync_tirar` (0003), con el mismo resolutor y la misma lista: Realtime y el tirón nunca discrepan sobre qué ve cada uno.
- **Resolutores propios sin parámetros (`mi_tienda`, `mi_rol`):** devuelven la tienda y el rol del usuario que llama. Son `SECURITY DEFINER` porque la política se evalúa como el usuario que llama y `miembros_tienda` tiene el acceso directo revocado. Desviación del borrador original (más estrecha): el borrador daba `EXECUTE` sobre `tienda_de(uuid)` / `rol_en_tienda(uuid)` a `authenticated`, pero esos resolutores aceptan cualquier uuid como parámetro y cualquier cuenta podría averiguar por RPC a qué tienda pertenece otro usuario; los envoltorios sin parámetros solo responden sobre uno mismo, así que `tienda_de` / `rol_en_tienda` siguen sin `EXECUTE` para `authenticated`.
- **Publicación `supabase_realtime`:** sin esto, `postgres_changes` no entrega nada de `sync_registros` aunque la política lo permita.
- **Permisos:** `GRANT SELECT ... TO authenticated` y nada a `anon`. La lectura directa por PostgREST pasa a estar permitida, pero SOLO dentro de la política. No hay políticas INSERT/UPDATE/DELETE: escribir sigue siendo solo por `sync_empujar`.

Realtime es solo la campana: al llegar un cambio, la app vuelve a tirar con `sync_tirar` (que trae la fila completa). Por eso no hace falta `REPLICA IDENTITY FULL`.

**La parte de la app (Lote A9b).** `src/sync/tiempoReal.ts` (`TiempoReal`) abre un canal `tp-tiempo-real` con filtro `user_id=eq.<tienda>` (la tienda la resuelve `mi_tienda()`), espera como mucho 15 s a SUBSCRIBED y reintenta con backoff (1 s, 2 s, 4 s… hasta 30 s) si no se suscribe; si un canal ya vivo se cae, la librería lo reúne sola y, si pasado el backoff sigue caído, se recrea el canal. Cada evento dispara un tirón corto (`sincronizarAhora({ origen: 'fondo' })`, el mismo motor probado) acelerado a como mucho uno al empezar la ráfaga y otro al terminar (ventana de 2 s), así que vender 10 veces seguidas no dispara 10 vueltas. **«Vuelta corta» es una vuelta completa:** el tirón corto no es una sincronización parcial ni un atajo — corre el mismo `sincronizarAhora` que una vuelta de fondo, con empuje y tirada; lo único corto es el disparador (un evento Realtime en vez del temporizador de 45 s) y no toca el ritmo de fondo. El store (`useNubeStore`) habilita el servicio al arrancar (`iniciarTiempoReal`, en `useArranqueApp` junto a la sync de fondo); la suscripción arranca sola cuando hay sesión — toda sesión pasa por `setSesion`, sea por correo, Google, empleado directo o restaurada — y se corta al cerrar sesión. Sin sesión o sin tienda no hay suscripción. Rendimiento: `tiempoReal.ts` se importa de forma perezosa (desde `asegurarTiempoReal`, con la primera sesión) y no va en el bundle inicial — el primer pintado no paga la suscripción; el punto verde de la sección usa la animación `pulse` global, que solo anima `transform` y `opacity` (sin pintado por fotograma). `src/services/tiendaAhora.ts` (`resumenTiendaAhora`) calcula el resumen puro que muestra `src/views/TiendaAhoraView.vue` (ruta `/tienda-ahora`, solo el jefe: el guard de modo empleado solo deja `ventas` y `ventas-abonos`): ventas de hoy por empleado (las viejas sin vendedor cuentan como jefe, D10), efectivo desde el último arqueo (ventas en efectivo + abonos con `movId`; un abono sin `movId` no entró a caja), presencia (mapa vivo de la red, con el latido del teléfono de respaldo) y las 4 alertas del diseño §7.1 (agotados, bajo stock, ventas en conflicto, teléfono más de 30 min sin sincronizar — solo si se sabe el último contacto — y revocación pendiente de entrega). La entrada a la sección es el botón «La tienda ahora mismo» del sheet «Más» (con el distintivo En vivo / Conectando / Sin tiempo real). La sync de fondo (45 s) y «Sincronizar ahora» quedan como respaldo: sin tiempo real la app sigue al día, solo con más retraso.

**Verificación contra el proyecto real: PENDIENTE de ejecutar.** Los 5 casos (dueño ve sus filas por Realtime; miembro activo ve las de su tienda; otra tienda no ve nada ni por Realtime ni por lectura directa; sin membresía no se ve nada; revocado deja de ver al instante) están en `tests/migracion-0004-verificacion-real.mjs` (se corre con `CONFIRM_REAL_PROJECT=1 node tests/migracion-0004-verificacion-real.mjs`, con usuarios de prueba que se borran después) y simulados en `tests/migracion-0004.test.js`. La garantía del 403 de noviembre queda SUSTITUIDA por esta garantía más fina: lectura directa permitida solo dentro de la política por tienda; fuera de ella, sigue sin verse nada (sin sesión, otra tienda o revocado: cero filas por ninguna vía).

**Verificación en vivo de la app (A9b): PENDIENTE.** El websocket de Realtime no conecta desde la VM de desarrollo (conexión cruda con timeout de 15 s y cierre 1006; hasta un canal Broadcast sin RLS falla igual), así que no es un problema del código ni de la migración: la suscripción solo está verificada con tests unitarios (`tests/tiempo-real.test.js`, cliente falso) y revisión de código. La prueba en vivo — abrir la app en dos teléfonos (o dos pestañas) con sesión, vender en uno y ver la venta aparecer en «La tienda ahora mismo» del otro sin tocar nada — se hace desde una red donde el websocket funcione, con el mismo script de arriba para la parte del servidor. Hasta entonces, no se afirma que el tiempo real funcione en vivo.

### Validación en el servidor (migración 0005, Lote A12, APLICADA Y VERIFICADA 2026-12-08)

La migración 0005 (`supabase/migrations/0005_validacion_servidor.sql`, Lote A12) mueve al servidor los checks de `validarFilaRemota`: `sync_empujar` valida cada fila con las MISMAS reglas y los MISMOS motivos que el cliente (montos finitos y ≥ 0 donde aplica, fechas en rango 2000–2100, marca temporal no futura — 5 min para filas nuevas, 24 h para filas reconciliadas — y coherencia entre campos: lotes, ventas, compras, cierres, arqueos, turnos, distribuciones y fiados). Cada check solo se aplica cuando la fila trae todos los campos que necesita: una fila vieja sin un campo opcional no se rechaza por no poder comprobarse.

Una fila con contenido inválido se SALTA (no se guarda) y deja rastro en el registro de Postgres (`raise notice` con tabla, id y motivo); el resto del lote sigue — el lote NO se aborta. Abortar dejaría la sync atascada: el teléfono reintentaría el mismo lote para siempre, porque no tiene camino para descartar una fila que el servidor rechaza (el cursor solo avanza al completar el push). El teléfono conserva su copia local; si el dato era legítimo y el check es el que está mal, se corrige el check, no la sync. Los errores de lote y forma ('sin-sesion', 'lote-invalido', 'fila-invalida') siguen igual que en la 0003, y la firma no cambia (`sync_empujar(filas jsonb) returns integer`): la app no se toca y no se abre ningún acceso nuevo (las funciones nuevas solo las llama `sync_empujar`; ni políticas nuevas, ni GRANTs, ni redefiniciones de la 0003/0004).

**Estado: la migración está APLICADA Y VERIFICADA (2026-12-08: 8/10 PASS, 0 FAIL, 2 SKIP de Realtime en vivo).** El servidor ya valida el contenido: una fila inválida se salta en el push y no se guarda (ver «Filas remotas inválidas» abajo). La limpieza posterior se verificó: 0 filas y 0 usuarios de prueba.

**Espejo congelado (2026-12-22):** no se añaden reglas nuevas a este espejo SQL salvo que protejan de corrupción entre los teléfonos del dueño; la validación que manda es la del cliente y una divergencia nueva se acepta y se anota. Política completa en [migraciones/README.md](migraciones/README.md).

**Verificación (sin tocar el proyecto real):** `tests/validacion-servidor.test.js` (análisis estático del SQL + simulación en JS de la regla + batería de equivalencia contra `validarFilaRemota`: mismo veredicto y mismo motivo en cada caso) y `tests/validacion-servidor-verificacion-local.sql` (ejecuta las migraciones 0001–0005 en un Postgres local vacío). La verificación real se hizo el 2026-12-08 con autorización explícita de Alain (`tests/validacion-servidor-verificacion-real.mjs`, con usuarios de prueba que se borraron después): empuja filas válidas e inválidas y re-ejecuta los 5 casos de aislamiento de la 0004 para probar que la 0005 no rompió la 0003 ni la 0004. Resultado: 8/10 PASS, 0 FAIL, 2 SKIP (Realtime en vivo).

### Migración 0006 (revisión final, APLICADA Y VERIFICADA 2026-12-09)

La migración 0006 (`supabase/migrations/0006_cierres_revision_final.sql`, revisión final, lote FIX-G) cierra cuatro huecos de la revisión final (R6 E2/P1/M1, R2 P4) y documenta un quinto (R2 M7). **Está APLICADA Y VERIFICADA contra el proyecto real el 2026-12-09, con autorización total de Alain (2026-12-09).**

- **R6 E2 — secuestro de tienda:** `agregar_miembro` solo lo llama el dueño (un empleado no puede agregar a nadie) y rechaza agregar a quien ya sea dueño de una tienda con datos o con empleados. Nueva `salir_de_tienda()`: abandonar la propia membresía. Ver «Membresía de tienda» arriba.
- **R6 P1 — cerrojo por rol en la subida:** el empleado solo puede subir las 6 tablas que escribe legítimamente — ventas, lotes (consumo FIFO de la venta), fiados (fiado y abonos), empleados (renovación de su credencial), dispositivos (presencia) y avisos (acuse de lectura) —; cualquier otra tabla se rechaza por fila, sin abortar el lote. El jefe sube las 21 sin filtro. La lista se verificó en el código cliente (`useVentasStore`, `useEmpleadoStore`, `useAvisosStore`, `useRedTiendaStore`).
- **R6 M1 — latido público:** `sync_latido` (que solo devuelve `now()`, sin datos) deja de ser ejecutable por cualquiera, incluido anónimo: exige sesión y solo `authenticated` ejecuta. **Precondición resuelta antes de aplicar:** el keep-alive de GitHub (`.github/workflows/supabase-keepalive.yml`) ya no late anónimo — entra con una cuenta dedicada de mínimo privilegio y late con su JWT (ver «Keep-alive de GitHub» abajo). La app no se rompe: la vuelta de fondo solo late con sesión guardada, y si el token aún no está puesto la vuelta se salta sin error y se reintenta.
- **R2 P4 — el rechazo ya no es silencioso:** nueva `sync_empujar_detalle(filas jsonb) returns jsonb`, que devuelve `{"aceptadas": n, "rechazadas": [{"tabla", "id", "motivo"}]}` con el motivo de cada fila saltada (por rol o por contenido, 0005). `sync_empujar` queda como envoltura que devuelve solo el entero: misma firma y mismos errores, la app no se toca. El cliente **consume el detalle desde la oleada 1 (2026-12-15)**: una fila rechazada no cuenta como enviada, deja rastro en `descartes` con motivo `rechazado-servidor` (con el motivo del servidor, no restaurable) y avisa en el resumen de la sincronización. Para no atascar la sync en bucle con una fila permanentemente inválida, el cursor avanza y la fila entra en **cuarentena visible** (`nube_cuarentena` en `syncMeta`): se reintenta con su versión actual en las vueltas siguientes hasta 3 intentos en total; agotados, deja de reintentarse pero sigue contada en el resumen («en cuarentena») hasta que la fila se corrija — si se edita y el servidor la acepta, sale sola de la cuarentena. Si el servidor no tuviera `sync_empujar_detalle` (migración 0006 sin aplicar), el cliente cae a `sync_empujar` y lo deja en el log: sin detalle no puede saber qué se rechazó. Lo que pierde el LWW (versión más nueva ya guardada) no es un rechazo y no entra en la lista; el cliente lo detecta por conteo (`filas - rechazadas - aceptadas`), no lo cuenta como enviado y re-baja desde cero en la misma vuelta para aplicar la ganadora (marca `nube_rebajada_pendiente` si la re-bajada se corta), porque el cursor de bajada ya podía haber pasado la ganadora y sin eso el teléfono divergía creyendo estar al día. Los cursores llevan marca de cuenta dueña (`nube_cuenta_cursores`): entrar con otra cuenta los resetea antes de sincronizar, y con divergencia conocida (cuarentena, inválidos sin aplicar o vuelta parcial) el indicador dice «Sync incompleta», nunca «Al día». En WiFi, el cursor de recepción solo avanza si llegó todo lo anunciado en la cabecera y se aplicó (lotes en secuencia; inválidos = sin cursor ni ack).
- **R2 M7 — `borrado` como string "false": documentado, NO normalizado.** Verificado: la app nunca produce `borrado` como texto (`motor.ts` escribe booleanos reales; `tipos.ts` declara `borrado: boolean`); solo podría llegar por una llamada RPC hecha a mano. Servidor y cliente coinciden (veracidad de JS en los dos lados), así que el string "false" cuenta como lápida en ambos. Normalizar solo el servidor divergiría: hay que cambiar cliente y servidor juntos, en otro lote.
- **Punto 6 evaluado y NO incluido:** que `sync_tirar` entregue al propio usuario su fila de revocación. No encaja limpio: el jefe ya empuja esa fila (`miembros` con `activo: false`, en la misma transacción que la fila `empleados`) y el tirón del empleado ya incluye 'miembros'; sintetizarla en el servidor rompería el invariante «el tirón solo trae tu tienda» y chocaría por LWW con la fila real. El hueco de tiempo (el jefe aún no empujó) ya lo cubre la comprobación post-sync con `mi_rol` (lote FIX-B).

**Verificación (sin tocar el proyecto real):** `tests/migracion-0006.test.js` (análisis estático del SQL + simulación en JS de las guardas + comprobación de la lista permitida contra el código cliente; 24/24 PASS) y `tests/migracion-0006-verificacion-local.sql` (ejecuta las migraciones 0001–0006 en un Postgres local vacío; termina con «VERIFICACION 0006: TODO OK»). **Verificación real, 2026-12-09, con autorización total de Alain** (`tests/migracion-0006-verificacion-real.mjs`, con usuarios de prueba que se borraron después): intento de secuestro rechazado (`miembro-con-tienda-propia` y `solo-dueno`), `salir_de_tienda()` con re-agregación, cerrojo por rol en la subida (el empleado sube ventas y avisos, no productos, con motivo `tabla no permitida para el rol empleado`), `sync_empujar_detalle` devolviendo los rechazados con motivo por contenido, `sync_empujar` con el contrato intacto (solo el entero), latido anónimo 401 y autenticado 200, aislamiento por tienda y revocación instantánea. **Resultado: 8/10 PASS, 0 FAIL, 2 SKIP (Realtime en vivo, sin websocket desde la VM — igual que la 0005).** La limpieza posterior se verificó: 0 filas y 0 usuarios de prueba. El latido con la cuenta dedicada del keep-alive se verificó aparte con curl y JWT real (3/3 latidos 200 tras la 0006; ver «Keep-alive de GitHub» abajo).

#### Keep-alive de GitHub (cuenta dedicada, desde la 0006)

El proyecto gratis de Supabase se pausa tras una semana sin actividad, y el keep-alive de GitHub (`.github/workflows/supabase-keepalive.yml`, 4 veces al día, 3 peticiones cada vez) es lo que lo mantiene despierto. Como la 0006 cerró el latido público, el flujo entra primero con una cuenta dedicada de Supabase Auth (`keepalive-tienda-pro@example.com`, creada por la Auth Admin API con la service_role key) y late con su JWT (`POST /auth/v1/token?grant_type=password` y luego `POST /rest/v1/rpc/sync_latido` con `Authorization: Bearer <JWT>`).

- **Mínimo privilegio:** la cuenta NO tiene membresía en ninguna tienda, así que no puede leer datos de ninguna tienda (verificado: 0 membresías). Solo late: `sync_latido` solo devuelve `now()`, sin datos.
- **Contraseña:** vive solo en el secreto de GitHub `KEEPALIVE_USER_PASSWORD` (puesta con `gh secret set` por stdin; nunca impresa ni guardada en archivos). Si se pierde, se regenera por la Auth Admin API y se actualiza el secreto — la cuenta no depende de ningún correo ni de ninguna persona.
- **Si el secreto falta o la entrada falla**, el paso de latidos falla y el workflow marca error (no late en silencio): el proyecto podría pausarse tras una semana sin actividad, así que un fallo aquí hay que arreglarlo pronto.
- **Verificación:** antes de aplicar la 0006 se comprobó el flujo nuevo con curl y JWT real (3/3 latidos 200); tras aplicar, anónimo da 401 y autenticado con esta cuenta da 200 (3/3 con curl).

### Entrar con Google

1. Abre **Más → Nube y cuenta**.
2. Toca **Entrar con Google** y elige tu cuenta de Google. Se abre el navegador, aceptas, y la app vuelve sola (enlace `tiendapro://auth`).
3. La pantalla muestra «Sesión iniciada como tu-correo@…» y el estado de la sincronización.

La primera sincronización envía el **estado completo** del teléfono a la nube. Después, solo viajan los cambios nuevos, en lotes de hasta 500 filas.

### Registro de cambios: atómico con la escritura

Cada alta, modificación o borrado deja su entrada en la tabla interna `cambios` **en la misma transacción** que la fila: la venta, la compra, el ajuste, el gasto y demás escrituras incluyen `cambios` en el alcance de su transacción, así que la entrada nace o se deshace con la fila. Si la entrada no se puede escribir (por ejemplo, sin espacio), la operación entera se deshace y la app avisa: una venta guardada sin entrada no volvería a subirse nunca, porque el envío incremental solo lee `cambios`.

Al arrancar, la app pasa un **reconciliador** que busca filas guardadas sin entrada en `cambios` (de antes de este mecanismo, o de un fallo al registrar) y les crea la suya, con la fecha propia de la fila. Es idempotente: una fila que ya tiene entrada no se toca, y correrlo dos veces no duplica nada. Así ninguna venta queda fuera de la sincronización por haberse guardado sin registrar.

### Estado de sincronización

El indicador del encabezado muestra el estado:

| Indicador                 | Significado                                                |
| ------------------------- | ---------------------------------------------------------- |
| Verde «Al día»            | Sincronizado; la última sync fue hace menos de 10 minutos  |
| Amarillo «Sincronizando…» | Hay una sincronización en curso                            |
| Rojo «Error de sync»      | La última sync falló (toca el indicador para ver el error) |
| Gris «Sin sincronizar»    | Tienes sesión pero aún no se ha sincronizado               |
| Gris «Sin sesión»         | No has entrado (ni con Google ni con correo)               |

Tocar el indicador abre **Nube y cuenta**.

La última sincronización completa se muestra **siempre con fecha** en
todos los sitios (cabecera, panel de nube, copia fuera en Ajustes,
descartes y camino por nube): «hoy 10:32», «ayer 21:05» o «21 dic,
09:14» (con año si es de otro año). Una copia incompleta también dice
su fecha y que no cuenta como copia fuera completa hasta que suba
todo. Antes el panel solo decía la hora y la cabecera ni eso: no se
sabía si era de hoy o de hace tres días.

### Sincronizar ahora

En **Nube y cuenta**, el botón **Sincronizar ahora** fuerza una vuelta completa (subir + bajar). La app también sincroniza sola mientras esté abierta y haya internet: cada 45 s, y al volver a primer plano (al cambiar a otra app y volver, sincroniza en ese momento sin esperar al siguiente tick, salvo que una vuelta acabe de correr hace menos de 10 s).

Si una vuelta de fondo falla, la app avisa **una sola vez** con un toast («No se pudo sincronizar…», con botón «Sincronizar ahora»); no repite el aviso en cada vuelta hasta que una vuelta vuelva a salir bien. Además, tras un fallo las vueltas se espacian: de 45 s a **5 minutos**, y al recuperar se vuelve a 45 s. El indicador del encabezado sigue igual: rojo solo ante un error real de sync.

### Filas remotas inválidas

Antes de aplicar lo que baja de la nube o del otro teléfono, cada fila pasa una validación de contenido (`validarFilaRemota` en `src/sync/motor.ts`): montos finitos y ≥ 0 donde aplica, fechas en rango 2000–2100, marca temporal no futura (más de 24 h), y **coherencia entre campos** — el id dentro de los datos debe ser el de la fila; un lote no puede tener más cantidad vendida que inicial; el total (y la ganancia) de una venta debe ser la suma de sus ítems no anulados; el total de una compra, cantidad por costo; la ganancia bruta y la ganancia de un cierre deben cuadrar con sus sumandos y el período no puede terminar antes de empezar; la diferencia de un turno debe ser contado menos esperado; el monto de una distribución, su parte del total según el porcentaje. Cada check solo se aplica cuando la fila trae todos los campos que necesita: una fila vieja sin un campo opcional no se rechaza por no poder comprobarse.

Lo inválido no se aplica: se guarda en una tabla interna (`descartes`) con motivo `remoto-invalido` para que quede rastro, y no se ofrece para restaurar.

Dos límites a saberse: los ítems de una venta que referencian un producto que (todavía) no está en este teléfono **no** se rechazan — una venta puede llegar antes que la fila de su producto, así que «producto ausente» no distingue una fila hostil de una legítima que aún no llegó — y el servidor valida el contenido desde que se aplicó la migración 0005 (2026-12-08): `sync_empujar` valida con las mismas reglas que el cliente (ver «Validación en el servidor» arriba) y una fila inválida se salta en el push, no se guarda. Con la migración 0006 (APLICADA 2026-12-09) el servidor además dice QUÉ se rechazó y por qué (`sync_empujar_detalle`, ver «Migración 0006» arriba), y desde la oleada 1 el cliente lo consume: la fila rechazada no cuenta como enviada, queda en `descartes` (`rechazado-servidor`), avisa y entra en cuarentena con reintento acotado (3 intentos) en vez de atascar la sincronización.

### Restaurar un respaldo: la sync queda en pausa

Restaurar un respaldo reemplaza **todos** los datos con los del archivo, y lo restaurado gana todos los conflictos: lo que el respaldo no trae se borraría también en la nube y en el otro teléfono en la próxima sincronización. Por eso, antes de restaurar, el diálogo lo explica, y **después de restaurar la sincronización queda en pausa** hasta que la reanudes desde «Nube y cuenta» (ahí aparece el aviso con el botón «Reanudar sincronización»). Nada se sube ni se baja mientras tanto: revisa los datos restaurados y reanuda cuando estés seguro. El deshacer local sigue existiendo: antes de importar se guarda el estado actual, y restaurarlo (desde Ajustes) también pausa la sync.

### Cerrar sesión

El botón **Cerrar sesión** cierra la sesión de la nube en ese teléfono. Los datos locales **no se borran**: la app sigue funcionando con lo que tiene y puedes volver a entrar cuando quieras.

Si eliges borrar los datos locales (pide el PIN), también puedes marcar **«Borrar también la carpeta de respaldos (Documents/backups/)»**: borra los respaldos guardados en esa carpeta. Por defecto **no** se borra ningún archivo: sin la casilla, los respaldos quedan en el teléfono aunque la base de datos se vacíe. Las exportaciones sueltas en Documents/ (respaldo-tienda-_.json, cuadre-_.pdf) y los logs no se borran nunca desde aquí. La tienda **en la nube no se borra** al salir ni al borrar lo local: si vuelves a entrar con tu cuenta, volverá a bajar; el diálogo lo dice. Sin red también se puede borrar: la sesión local se cierra en el teléfono y el cierre en el servidor se intenta en segundo plano sin bloquear.

### Si Google no está conectado

Si al entrar aparece el aviso «Google todavía no está conectado al proyecto de la nube», es que falta el paso del dueño de la cuenta de Supabase: ver [GUIA-CONECTAR-GOOGLE.md](GUIA-CONECTAR-GOOGLE.md).

## WiFi directo

Dos teléfonos en la **misma red WiFi** pueden sincronizarse sin internet y sin nube, por un canal WebRTC cifrado entre ellos.

**Multi-tienda:** el saludo (`hola`) lleva la tienda cargada en cada teléfono (`tiendaId` + nombre; identidad congelada al cargar junto a la base, así otra pestaña que cambie de tienda no cambia el saludo de esta). Si están en tiendas distintas, la sesión se rechaza en el saludo, antes de pedir o aplicar una sola fila, con el mensaje «Este teléfono está en X y el otro en Y. No se mezclaron los datos. Pon los dos en la misma tienda e inténtalo otra vez.» Un teléfono viejo que no manda `tiendaId` se trata como la tienda principal: sincroniza con la principal y se rechaza contra cualquier otra. Los datos van directos de un teléfono al otro; no hay servidores intermedios por donde pasen los datos. Solo el intercambio inicial puede pasar por Supabase (cuando se conectan con el código) y un servidor STUN público ayuda a que los teléfonos se vean en redes complicadas: por el STUN no pasa ningún dato de la tienda, solo la pregunta «¿cuál es mi dirección?».

### Cómo se hace (con código)

1. En los dos teléfonos, abre **Más → Compartir por WiFi**.
2. En el primer teléfono, elige **«Este teléfono crea el enlace»**: aparece un código de **6 dígitos** (el código de emparejamiento; la sala en sí tiene un id largo y aleatorio que no se dicta, ver «El código de 6 dígitos»).
3. En el segundo teléfono, elige **«Este teléfono se une»**, escribe el código de 6 dígitos y toca **Conectar con el código**.
4. Con el código, el intercambio de la oferta y la respuesta viaja por Supabase Realtime Broadcast (solo la señalización; los datos siguen yendo directos por WiFi). La pantalla muestra el progreso («conectando», «preparando», «enviando») y al final el resumen de lo aplicado.

Para conectar con el código, los dos teléfonos necesitan **internet** (para la señalización). Los datos de la tienda no pasan por internet: van directos por la WiFi.

### Cómo se hace sin internet (con QR)

Si no hay internet, el intercambio se hace con el código QR, como antes:

1. En el primer teléfono, elige **«Este teléfono crea el enlace»**: aparece el código de 6 dígitos y, debajo, el código QR.
2. En el segundo teléfono, elige **«Este teléfono se une»** y toca **Escanear el código QR**: la cámara se abre a pantalla completa, con una guía en el centro. Apunta al QR del primer teléfono.
3. El segundo teléfono muestra ahora su propio código de respuesta: en el primer teléfono, toca **«Escanear la respuesta»** y escánalo.
4. Con los dos códigos intercambiados se abre el canal y empieza la sincronización.

El código de texto largo (el que se copia y pega) solo queda como último recurso: en la pantalla del código, **«Ver código como texto (último recurso)»**. Nunca hay que dictarlo: es demasiado largo y se corta con facilidad.

### El código de 6 dígitos

Desde la oleada 1 (2026-12-15) el código de 6 dígitos **ya no es el nombre de la sala**: cada sala tiene un id aleatorio de 128 bits (`src/sync/salaWifi.ts`) y el canal Broadcast se llama `tp-wifi-sala-<id>`. El que se une con el código pasa primero por un canal de encuentro cuyo nombre es la huella SHA-256 del código (el código no aparece en ningún nombre de canal); ahí el creador responde a «pide-anuncio» con el id de sala **cifrado** con una clave derivada del código (PBKDF2-SHA256, 600.000 iteraciones, AES-256-GCM), como máximo 10 anuncios por sala. Sin el código no se puede abrir el anuncio ni adivinar la sala, y probar códigos contra el anuncio cuesta una derivación completa por intento. El handshake de emparejamiento es mutuo (zona D): quien se une manda un reto sin material del código, el creador demuestra conocerlo con una prueba HMAC sobre una clave PBKDF2-SHA256 de 600.000 iteraciones y solo entonces quien se une envía su prueba; un falso creador ya no se lleva el estado de quien se une ni la huella del código. Siguen los 3 intentos y la muerte del código. La sala caduca a los 5 minutos sin que nadie se una; si caduca, crea el enlace de nuevo para obtener otro código. El QR sigue funcionando sin internet; entre versiones, un teléfono viejo que se une sigue entrando, pero quien se une con la versión nueva exige la prueba del creador, así que contra un creador viejo hay que actualizar ese teléfono.

**Compatibilidad entre versiones:** una app vieja busca la sala en `tp-wifi-<código>` y no encontrará una sala creada por la app nueva (y al revés): la unión **por código** entre versiones distintas falla con «sala no encontrada», sin filtrar nada. La unión **por QR** sí funciona entre versiones, porque el QR lleva la oferta completa. Actualiza los dos teléfonos o usa el QR mientras tanto.

El código tiene 1 millón de valores posibles, así que no se puede probar sin freno: el creador tolera **3 códigos incorrectos por sala** (el contador sobrevive a la sesión: abrir una sesión nueva no lo resetea), con una espera creciente antes de responder (1 s, 2 s, 4 s). Al tercer fallo la sesión se corta y **se genera un código nuevo**: el viejo queda muerto y el otro teléfono debe empezar de nuevo con el código nuevo. Tras 2 fallos, además, la sala vive solo 2 minutos en vez de 5. Un código correcto al segundo intento funciona igual que antes: el límite no rompe el flujo feliz.

### Canal persistente local (Lote A7)

Tras el primer emparejamiento (código o QR), el canal **ya no es puntual**: la app lo reabre sola al arrancar si ve la red de la tienda y lo mantiene abierto mientras estén en la misma WiFi. Al cobrar, los cambios se empujan solos por WiFi en menos de 1 segundo, en los dos sentidos (las ventas del empleado van al jefe y los precios del jefe van al empleado); nadie toca nada por venta. Si el canal se cae, se reabre solo con espera creciente (1 s, 2 s, 4 s… hasta 30 s). El jefe ve a cada empleado con su camino (local / nube / offline) y su último contacto, y el indicador del header dice «En red local · 2 empleados», «Por nube · al día hace 2 min» o «Sin conexión · N cambios en cola».

- **Sin empleados emparejados no cambia nada**: el jefe solo usa la app como siempre, sin canal ni indicador de equipo.
- **Redescubrimiento:** el jefe anuncia su presencia en la red en cada latido; el empleado que lo recuerda reintenta al oírlo. Entre dos pestañas del mismo navegador el anuncio llega directo; entre dos teléfonos distintos, la reapertura usa la señalización (con internet) o el QR de «Volver a conectar» (sin internet): una PWA no puede anunciarse por UDP/mDNS en la red.
- **Sin código de sala no hay reapertura automática:** un emparejamiento hecho solo por QR se reabre a mano desde SyncWifi. El código de sala recordado vive solo en cada teléfono (como las invitaciones del jefe) y nunca se sincroniza.
- **La nube sigue siendo el respaldo:** si no hay canal local, «Sincronizar ahora» (visible también en modo empleado) sincroniza por nube. Lo que llega por los dos caminos no se duplica: aplicar dos veces el mismo cambio es inocuo.

### Si no conecta

- Los dos teléfonos deben estar en la **misma red WiFi** (misma casa, mismo router). Con datos móviles o redes distintas no funciona.
- Si aparece «Los teléfonos no lograron verse en la red WiFi», el router puede tener activado el «aislamiento de clientes» o «AP isolation»: desactívalo en los ajustes del router, o prueba con otro router o con el punto de acceso de un teléfono.
- Si aparece «No hay ninguna sala con ese código», revisa que el código esté bien escrito y que el otro teléfono ya haya creado el enlace. También puede ser que no haya internet: en ese caso usa el QR.
- Si la cámara no se abre, la app dice por qué: si está bloqueada, actívala en **Ajustes → Aplicaciones → Tienda Pro → Permisos → Cámara**; si otra app la está usando, ciérrala. Mientras tanto, toca **Pegar el código** y pega el código en texto copiado del otro teléfono.
- Si un código no se reconoce, la app avisa: pide al otro teléfono que genere el código de nuevo y copia el código **entero**, sin cortar caracteres.
- La primera sincronización por WiFi es puntual: se hace cuando tú la inicias. Después, el canal persistente (arriba) se reabre solo.

### Limitaciones

- Los dos teléfonos deben estar en la **misma red WiFi** (misma casa, mismo router). No funciona con datos móviles ni con redes distintas.
- Para conectar con el código hace falta internet en los dos teléfonos (solo para el intercambio inicial). Sin internet, usa el QR.
- El código QR puede no caber si hay muchos datos pendientes: en ese caso usa **Copiar código** y pégalo en el otro teléfono.
- La sincronización por WiFi es puntual solo la primera vez: después, el canal persistente se reabre solo (ver arriba); sin emparejamiento previo, sigue siendo manual.

## Módulo en código (`src/sync/`)

| Archivo                         | Papel                                                                                                                                                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tipos.ts`                      | `TABLAS_SINCRONIZABLES` (21), `Cambio`, `Descarte`, `RegistroSync`                                                                                                                                         |
| `seguimiento.ts`                | Registra cada alta/modificación/borrado en la tabla `cambios`, en la misma transacción que la escritura; `corregirReloj` aplica el desfase del latido del jefe (Lote A8)                                   |
| `reconciliador.ts`              | Al arrancar, registra las entradas que faltan para filas guardadas sin entrada en `cambios` (idempotente)                                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nube.ts`                       | Cliente Supabase: `sync_empujar` / `sync_tirar`, sesión de Google o de correo, deep link `tiendapro://auth` (con `state` obligatorio, fail-closed)                                                         |
| `config.ts`                     | URL del proyecto Supabase y clave pública                                                                                                                                                                  |
| `webrtc.ts`                     | Canal WebRTC directo entre los teléfonos; un STUN público (`stun.l.google.com:19302`) solo ayuda a descubrir direcciones en redes complicadas (por el STUN no pasa ningún dato de la tienda) y no hay TURN |
| `enlace.ts`                     | Sesión WiFi: intercambio de códigos y progreso                                                                                                                                                             |
| `canalPersistente.ts` (Lote A7) | Canal WebRTC que vive abierto: latido/presencia, empuje inmediato de `cambios` al cobrar, reconexión con backoff, emparejamiento recordado y redescubrimiento local; no compacta `cambios`                 |
| `qr.ts` / `codigo.ts`           | QR y códigos en Base45 (oferta/respuesta)                                                                                                                                                                  |

El re-juego de stock vive fuera de `src/sync/`: `rejugarStock` en `src/services/fifo.ts` (puro, sin BD) y el resolutor en `src/services/conflictos.ts` (`resolverConflictosStock`, `cuentaEnPeriodoActual`, `esVentaTardiaSinContar`, `contarVentasPrecioAnterior`). El motor lo corre tras aplicar filas remotas que tocan ventas o lotes (Lote A8).

## Límites de persistencia y de segundo plano

- **Sin Background Sync ni Periodic Sync:** la app no sincroniza en segundo plano. La sincronización en la nube solo ocurre con la app abierta y con internet; la de WiFi, solo cuando tú la inicias. Si cierras la app a mitad de una sincronización, se reanuda la próxima vez que se abre.
- **Persistencia:** la app pide al navegador **almacenamiento persistente** (`navigator.storage.persist`, ver `src/composables/useStorageInfo.ts`) para que el sistema no borre la base de datos por falta de espacio. Si el navegador no lo concede, la app avisa.
- **Safari / iOS:** los datos que el navegador no marca como persistentes pueden purgarse tras **7 días sin usar la app**. Por eso importa conceder el almacenamiento persistente y, sobre todo, exportar un respaldo de vez en cuando (la app avisa si pasan más de 7 días sin copia fuera del teléfono (sincronización reciente o export compartido fuera)).
- **Caché:** el Service Worker guarda la app (JS, CSS, HTML, iconos) y las fuentes de Google (`CacheFirst`, ver `vite.config.ts`). Los datos de la tienda nunca van en la caché: viven en IndexedDB.
