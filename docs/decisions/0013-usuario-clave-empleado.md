# ADR-0013: El empleado entra con usuario y contraseña (D9 nuevo)

> **Nota 2026-12-14:** el sistema quedó desactivado (dormido, sin
> borrar el código) por [ADR-0015](0015-desactivar-cuentas-empleados.md),
> que sustituye a este ADR en la superficie visible.
>
> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-08 (revisión final: Hito 4 cerrado;
> la «solicitud para que el jefe apruebe» de «Decisión» nunca existió
> en código — la membresía nace activa — y el PIN ya no se pide en
> el alta) · **Estado:** aceptado (implementado; Hito 4 cerrado 2026-12-08)
> **Nota 2026-12-07 — rediseño del login directo (orden de Alain):**
> lo que sigue en «Decisión» describe el flujo A5 original (la cuenta se
> crea sola al entrar el empleado, con `signUp` en su teléfono, y el
> login de empleado solo aparece si el teléfono ya tiene empleados).
> Ese flujo queda SUSTITUIDO por el siguiente; el resto del ADR sigue
> vigente.
>
> - **El usuario es globalmente único y el correo es solo el usuario:**
>   `<usuario>@empleados.tienda` (sin `cuentaId`). El correo se deriva
>   solo del usuario, para que el empleado entre directo en un teléfono
>   nuevo sin tener su registro. Si el usuario ya lo usa otra tienda,
>   Auth rechaza el `signUp` y el jefe elige otro.
> - **La cuenta la crea EL JEFE** (`crearCuentaNube` en `useEquipoStore`,
>   `crearCuentaEmpleadoNube` en `src/services/sesionEmpleado.ts`): al
>   crear al empleado (si el jefe tiene sesión de nube) o después, desde
>   Equipo, con «Crear cuenta en la nube». El `signUp` corre en un
>   cliente SECUNDARIO (`supabaseAltaEmpleado()`, otra `storageKey`)
>   para no pisar la sesión del jefe; luego `agregar_miembro` crea la
>   membresía ACTIVA (sin solicitud ni aprobación). El empleado NUNCA
>   hace `signUp` desde su teléfono. Sin internet, el empleado queda
>   creado solo en local y su cuenta se crea después.
> - **Login directo:** «Nube y cuenta → Entrar como empleado» SIEMPRE se
>   ve (el modo solo solo pierde ese formulario, que no pide nada). Con
>   internet, la app entra primero en la cuenta de Auth
>   (`entrarEmpleadoNube`) y comprueba `mi_tienda()`: sin tienda no se
>   abre la sesión local. Si el teléfono no tiene el registro, lo baja
>   con una vuelta de sync. Sin internet (o si la cuenta aún no existe),
>   verifica contra el hash local. El WiFi queda SOLO para lo offline
>   (unirse sin internet y mandar las ventas al teléfono del jefe).
> - **Cambiar la contraseña:** si el empleado ya tiene cuenta en la nube,
>   la de la nube se cambia PRIMERO (con la actual, `cambiarClaveEmpleadoNube`);
>   si la nube falla, el hash local no se toca. Sin cuenta en la nube,
>   solo cambia el hash local.
> - **Migración:** los empleados creados antes (cuenta
>   `<usuario>.<cuentaId>@empleados.tienda`) se migran con «Crear cuenta
>   en la nube», que crea la cuenta nueva y revoca la membresía vieja en
>   el servidor. La cuenta vieja de Auth queda sin membresía (no se
>   puede borrar desde la app; solo desde el panel de Supabase).
> - **Límites que quedan:** un usuario revocado no se puede reutilizar
>   sin borrar su cuenta de Auth en el panel de Supabase; el jefe tiene
>   que saber la contraseña actual para cambiar la de la nube (si no la
>   sabe, la cambia el empleado desde su teléfono, con su sesión).
> - **La vista sabe si la entrada fue por nube:** `useEmpleadoStore`
>   guarda `entradaPorNube` (sí/no) en cada `iniciarSesion`, para que
>   «Entrar en la nube» no diga «cuenta lista» cuando el login por
>   nube falló y cayó al local.

Fecha: 2026-12-07

## Estado

Aceptado. Implementado (Hito 4 cerrado 2026-12-08; ver «Estado de
implementación» al final). **Sustituye el D9 de
ADR-0009** (correo + clave temporal + QR, con el `signUp` corriendo en
el teléfono del empleado al enlazar): ese D9 queda anulado por orden de
Alain del 2026-12-07 11:54. El resto de ADR-0009 sigue vigente.

> **Nota 2026-12-08 (revisión final):** la sección «Decisión» de
> abajo describe el flujo A5 ORIGINAL (ya sustituido por la nota del
> 2026-12-07 de arriba) y se conserva como historia. Dos frases de
> ese flujo viejo nunca fueron verdad en el código: «se registra la
> solicitud de unirse para que el jefe la apruebe en Equipo» (no hay
> flujo de solicitud ni pantalla de aprobación: `agregar_miembro`
> crea la membresía ACTIVA y `aprobarSolicitud` no tiene UI) y «el
> PIN local sigue para el modo offline» como credencial del empleado
> (desde la revisión final el alta ya no pide PIN: el empleado nace
> sin PIN y entra con usuario y contraseña).

## Contexto

ADR-0009 decía que el jefe define correo + clave temporal y genera el
QR, y que la llamada `signUp` corría en el teléfono del empleado al
enlazar. Alain lo cambió: **el jefe crea un USUARIO y una CONTRASEÑA
para el empleado, y el empleado usa ese usuario y contraseña para
iniciar sesión. Sin QR, sin `signUp` en el teléfono del empleado
iniciado por el jefe.** El PIN local sigue para el modo offline (el
empleado vende offline desde el minuto uno; el usuario/contraseña es
para la cuenta del servidor).

El problema técnico que resolvía el D9 viejo sigue ahí: con el SDK de
cliente no se puede crear un usuario para otro sin la clave de servicio,
que NUNCA va en la app. La solución nueva lo rodea de otra forma: la
cuenta se crea en el teléfono del empleado en el momento en que ÉL
entra con su usuario y contraseña (con internet), no al enlazar.

## Decisión

- **El jefe crea al empleado con nombre + PIN + USUARIO + CONTRASEÑA**
  (en Equipo; usuario y contraseña obligatorios). La contraseña se
  guarda SOLO como hash PBKDF2 (`claveHash`, mismo formato y mismas
  funciones que el PIN: `hashPin`/`verificarPin` de
  `src/services/pin.ts` son un hash genérico de secreto, el nombre es
  histórico). Nunca en claro, ni en Dexie ni en localStorage: el jefe
  se la dice al empleado en persona.
- **El usuario se mapea a un correo interno de Auth Supabase** con la
  regla `<usuario>.<cuentaId>@empleados.tienda` (dominio interno, no
  real; la confirmación por correo está desactivada en el proyecto, A0,
  así que nunca se envía nada ahí). `cuentaId` es un sufijo estable por
  empleado (8 caracteres base36, generado al crear el acceso y
  conservado aunque cambie el PIN, que crea una fila nueva con otro
  id): sin él, dos tiendas con el mismo usuario chocarían en la misma
  cuenta de Auth, y al cambiar el PIN el correo derivado cambiaría y
  la cuenta quedaría huérfana. El empleado nunca escribe este correo:
  escribe su usuario y la app lo deriva del registro del empleado.
- **El empleado entra con usuario + contraseña en su teléfono**
  («Nube y cuenta» → «Entrar como empleado»). La verificación es
  LOCAL, contra el hash guardado en la tabla `empleados` (que llega al
  teléfono por sync o por emparejamiento WiFi): sin internet se vende
  igual. Sesión del día (hasta medianoche local), con bloqueo por
  intentos como el PIN del jefe (5 fallos → espera creciente 1, 2,
  4… min, tope 15 min), pero POR USUARIO.
- **Con internet, al entrar la cuenta se crea sola**: `signUp` con el
  correo derivado la primera vez, `signIn` si ya existe (reutiliza el
  cliente PKCE de A2, `entrarConCorreo` en `src/sync/nube.ts`). Si no
  hay internet, el vínculo queda pendiente y se reintenta desde «Nube
  y cuenta» (el empleado vuelve a escribir su contraseña: nunca se
  guarda). Al vincular, se registra la solicitud de unirse para que el
  jefe la apruebe en Equipo.
- **La puerta real sigue siendo la membresía** (`miembros`/
  `miembros_tienda`, Lote A3): una cuenta sin membresía activa no ve
  nada, aunque la sesión local funcione.
- **El emparejamiento local (SyncWifi) sigue existiendo** para entregar
  el acceso al teléfono del empleado (el registro del empleado viaja
  por la sync como cualquier fila), pero YA NO entrega ningún QR para
  crear la cuenta. La invitación (código de 6 dígitos / QR `TP-INV-…`)
  sigue como token de emparejamiento en persona; su consumo por el
  teléfono del empleado queda pendiente (hoy el emparejamiento se hace
  con el código de SyncWifi).
- **El PRIMER jefe se crea con Google (decisión de Alain 2026-12-07:
  «Creo que con Google sirve»): NO se construye el alta de primer jefe
  por correo/contraseña ni el auto-registro por correo.** El dueño solo
  entra con Google → «Crear mi tienda». El login por correo/contraseña
  SIGUE existiendo para los empleados (usuario + contraseña que crea
  el jefe, D9) y para cuentas que ya creó un jefe. En código: la opción
  «Crear mi tienda» (elección D11 en `CuentaNube.vue` / `useNubeStore`)
  solo se ofrece a quien entró con Google (`sesionMetodo === 'google'`,
  persistido en `db.config`); quien entró por correo y no tiene tienda
  ligada solo ve «Unirme a una tienda». El guarda vive en el store
  (`elegirTienda('crear')` lanza error sin método Google), no solo en
  la vista. Una sesión restaurada sin método guardado (de antes de
  esta restricción) no puede crear tienda hasta volver a entrar: a
  prueba de fallos, se cierra la vía en vez de abrirla.
- **Modo solo (requisito duro 2026-12-07): el equipo es un añadido,
  no un reemplazo.** Una sola persona, sin empleados ni equipo, usa la
  app como siempre: crear cuenta y usarla solo funciona igual que
  antes, sin pasos extra. El login de empleado es un camino AÑADIDO:
  en «Nube y cuenta» solo aparece cuando hay empleados en el teléfono;
  sin empleados la pantalla es exactamente la de antes (correo /
  Google) y nada pide equipo, empleados ni invitaciones. El jefe
  trabaja solo sin que la app le pida empleados. La sesión local por
  PIN y el vínculo con la cuenta nunca bloquean al usuario solo por no
  tener empleados.
- **Cambiar el PIN conserva el acceso** (mismo usuario, mismo hash de
  clave, mismo `cuentaId`): la cuenta de Auth no cambia. **Cambiar la
  contraseña es la misma fila con otro hash** (no revoca ni recrea:
  la contraseña no es la sesión local, esa es el PIN). Un empleado
  creado antes de A5 (solo PIN local) recibe el acceso con «Dar
  acceso» en Equipo.

## Consecuencias

- Positivas: el flujo es el que Alain pidió, sin QR de creación de
  cuenta ni `signUp` al enlazar; el empleado entra con algo que
  recuerda (usuario + contraseña) en vez de con un correo inventado
  por el jefe; sin internet vende igual; la cuenta se crea sola al
  primer inicio con internet.
- Negativas: el correo derivado es un invento interno (si Supabase
  cambia sus reglas de formato de correo, la regla hay que revisarla);
  el jefe tiene que decirle la contraseña al empleado en persona y no
  se puede recuperar (solo cambiarla); si dos empleados de la MISMA
  tienda comparten usuario, el segundo no se puede crear (la unicidad
  se comprueba al crear).
- Neutras: el PIN local sigue existiendo (sesión offline) y el usuario
  no lo sustituye: son dos credenciales con dos fines (PIN = sesión
  local del día a día, contraseña = cuenta del servidor).

## Paso de datos automático y mutuo (2026-12-07, órdenes de Alain)

- **Automático, sin pasos manuales por venta.** Con internet, la sync
  de fondo (cada 45 s + al volver a primer plano, `useNubeStore`) sube
  las ventas del empleado sola y baja los cambios del jefe sola: el
  empleado no pulsa «sincronizar» ni escanea nada por cada venta. El
  emparejamiento inicial (SyncWifi, una vez) sí es un paso manual del
  jefe/empleado; una vez emparejado, todo lo demás es automático.
- **Mutuo en los dos sentidos, por los dos caminos.** Por nube
  (migración 0003: `tienda_de` resuelve la tienda por membresía, el
  empleado empuja bajo el uid del jefe y tira con el cerrojo por rol)
  y por WiFi (`sincronizarPorCanal` emite y aplica en ambos sentidos;
  el primer emparejamiento intercambia el estado completo). El
  empleado recibe productos, precios y stock del jefe; el jefe recibe
  las ventas del empleado. Tests: `tests/sync-tienda-mutuo.test.js`
  (nube, con el contrato 0003) y `tests/emparejamiento-empleado.test.js`
  (WiFi, con los roles jefe/empleado).
- **Cola visible.** Lejos y sin internet, las ventas esperan en el
  teléfono: el indicador del header muestra «N en cola» y «Nube y
  cuenta» dice «Tienes N ventas en cola: se pasarán solas en cuanto
  tengas internet o estés cerca del jefe» (`contarVentasEnCola`,
  `ventasEnCola` en `useNubeStore`, tests en
  `tests/ventas-en-cola.test.js`). El contador se refresca al arrancar,
  al abrir el panel, tras cada vuelta y al cobrar.
- **Re-subida tras la aprobación (fallo real encontrado en A5).**
  Antes de aprobar, la cuenta del empleado subía a SU propia tienda
  vacía y el cursor avanzaba: sin reset, las ventas de antes de la
  aprobación quedaban varadas bajo su uid y el jefe no las veía nunca
  por nube. Al verse la membresía ACTIVA por primera vez,
  `refrescarVinculo` resetea el cursor de subida (una sola vez por
  aprobación, marca persistida) y la próxima vuelta re-sube el estado
  completo bajo la tienda del jefe (tests en
  `tests/vinculacion-resube.test.js`).
- **Pendiente (Lote A7, ya en el plan):** el canal WiFi persistente y
  automático (abierto al arrancar si se ve la red de la tienda,
  empuje inmediato al cobrar). Hoy cada intercambio WiFi exige abrir
  SyncWifi a mano; la nube automática cubre el «se pasan solas» cuando
  hay internet.

## Estado de implementación

- Lote A5 (2026-12-07): `src/services/sesionEmpleado.ts`,
  `src/stores/useEmpleadoStore.ts`, usuario + contraseña en
  `src/services/empleados.ts` + `src/stores/useEquipoStore.ts` +
  `src/views/EquipoView.vue`, variante «emparejar como empleado» en
  `src/components/SyncWifi.vue`, login de empleado y estado del
  vínculo en `src/components/CuentaNube.vue`, identidad en
  `src/services/modoEmpleado.ts`.
- Lote A5, paso de datos (2026-12-07): `contarVentasEnCola` en
  `src/sync/nube.ts`, `ventasEnCola` en `src/stores/useNubeStore.ts`,
  «N en cola» en `src/components/SyncIndicador.vue`, frase de la cola
  en la sección de empleado de `src/components/CuentaNube.vue`,
  refresco al cobrar en `src/composables/useCobro.ts`, re-subida tras
  la aprobación en `src/stores/useEmpleadoStore.ts`
  (`refrescarVinculo` + `comprobarVinculacion`, llamada tras cada
  vuelta correcta).
- Rediseño login directo (2026-12-07, ver la nota al inicio): correo
  global `<usuario>@empleados.tienda`, `crearCuentaEmpleadoNube` /
  `entrarEmpleadoNube` / `cambiarClaveEmpleadoNube` en
  `src/services/sesionEmpleado.ts`, cliente secundario
  `supabaseAltaEmpleado()` en `src/sync/nube.ts`, `crearCuentaNube` y
  cambio de clave con nube primero en `src/stores/useEquipoStore.ts`,
  login directo en `src/stores/useEmpleadoStore.ts` y formulario
  siempre visible en `src/components/CuentaNube.vue`, «Crear cuenta en
  la nube» y cambio de clave con actual en `src/views/EquipoView.vue`.
  Tests: `tests/sesion-empleado.test.js`, `tests/empleado-usuario-clave.test.js`,
  `tests/equipo.test.js`, `tests/vinculacion-resube.test.js`,
  `tests/e2e-a5-empleado.spec.mjs`.
- Lote A6 (2026-12-07): modo empleado v2 con identidad, «mis ventas
  del día» y abonos. Lotes A8 (ventas en conflicto), A9/A9b (tiempo
  real), A10 (avisos, bloqueo, revocación con corte en el servidor,
  cierre de día) y A12 (migración 0005 aplicada y verificada
  2026-12-08) integrados; A13 cierra con la verificación en
  navegador y esta pasada de docs. Hito 4 CERRADO 2026-12-08.
- Pendiente: verificación en dos teléfonos reales (checklist A13 en
  `PRUEBAS.md`).
- Revisión final (2026-12-08): el PIN ya no se pide en el alta
  (`EquipoView.vue`: el formulario es nombre + usuario + contraseña;
  el empleado nace sin PIN). El PIN sigue existiendo como dato
  heredado (anulación con PIN, modo empleado del dueño, «Cambiar
  PIN» que revoca y recrea).
