# ADR-0013: El empleado entra con usuario y contraseña (D9 nuevo)

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-07 · **Estado:** aceptado (en implementación)

Fecha: 2026-12-07

## Estado

Aceptado. En implementación (Lote A5). **Sustituye el D9 de
ADR-0009** (correo + clave temporal + QR, con el `signUp` corriendo en
el teléfono del empleado al enlazar): ese D9 queda anulado por orden de
Alain del 2026-12-07 11:54. El resto de ADR-0009 sigue vigente.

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

## Estado de implementación

- Lote A5 (2026-12-07): `src/services/sesionEmpleado.ts`,
  `src/stores/useEmpleadoStore.ts`, usuario + contraseña en
  `src/services/empleados.ts` + `src/stores/useEquipoStore.ts` +
  `src/views/EquipoView.vue`, variante «emparejar como empleado» en
  `src/components/SyncWifi.vue`, login de empleado y estado del
  vínculo en `src/components/CuentaNube.vue`, identidad en
  `src/services/modoEmpleado.ts`.
- Pendiente: la experiencia limitada del empleado (Lote A6: vender,
  cobrar abonos y ver sus propias ventas con esta identidad), el
  tiempo real (A9) y la verificación en teléfono real (A13).
