# ADR-0009: Sistema de cuentas jefe/empleados

> **Nota 2026-12-14:** el sistema quedó desactivado (dormido, sin
> borrar el código) por [ADR-0015](0015-desactivar-cuentas-empleados.md),
> que sustituye a este ADR en la superficie visible.
>
> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-08 (revisión final: Hito 4 cerrado;
> Dexie v17; migración 0004 aplicada; login directo usuario +
> contraseña, sin PIN en el alta) · **Estado:** aceptada (implementada; Hito 4 cerrado 2026-12-08)

Fecha: 2026-12-07

## Estado

Aceptado. Implementado (Hito 4 cerrado 2026-12-08; ver «Estado de implementación» al final).

## Contexto

Hasta 2026-12-06 la app tenía un solo usuario implícito (el dueño) y
un modo empleado limitado por PIN local. El 2026-12-06 Alain ordenó:
«Hagamos todo el sistema de cuentas», «lo de jefe con empleados
hazlo», y crear una sección nueva para todo ello. La visión: él con su
teléfono como JEFE (puede hacer todo) y en otro teléfono un EMPLEADO
que vende, con o sin internet, en la misma tienda. Una sola tienda,
varios teléfonos (la multi-tienda sigue siendo solo análisis, ver
ADR-0012).

El diseño está en `diseno-micro-internet-tienda.md` y el plan de
backend en `plan-backend-supabase.md` (informes en
`~/workspace/your_files/`). La base de datos local ya tiene el suelo:
Dexie v17 con las tablas `empleados`, `dispositivos`, `miembros` y
`avisos` (Lote A1a, integrado 2026-12-07) y 21 tablas sincronizables.

## Decisión

- **Cuenta ≠ tienda.** Crear una cuenta NO crea una tienda. La
  persona elige explícitamente «Crear mi tienda» o «Unirme a una
  tienda». Un usuario solo-empleado nunca recibe tienda.
- **EL JEFE crea las cuentas; no hay auto-registro de empleados.** El
  jefe define el empleado y su acceso; nadie se registra solo.
- **Empleado con usuario y contraseña (D9 nuevo, ADR-0013).** El jefe
  crea al empleado con nombre, usuario y contraseña; el empleado
  entra directo con ese usuario y contraseña en «Nube y cuenta →
  Entrar como empleado» (con internet) o, sin internet, si ya entró
  antes en ese teléfono. El PIN local ya NO se pide al crear al
  empleado (revisión final, 2026-12-08): el empleado nace sin PIN y
  el PIN queda solo como dato heredado (anulación con PIN, modo
  empleado del dueño). El WiFi/QR queda solo para lo offline
  (unirse sin internet y mandar las ventas al teléfono del jefe).
  La cuenta del servidor (Auth) la crea el jefe (al crear al
  empleado o con «Crear cuenta en la nube»).
- **El empleado solo vende, cobra abonos y ve sus ventas.** No ve
  Caja, Resúmenes, Inventario, Ajustes ni los datos de otras personas.
  La app decide qué ve cada rol; el servidor decide de qué tienda es
  cada dato (ADR-0008).
- **Tiempo real obligatorio.** «La tienda ahora mismo» se actualiza
  en vivo cuando un empleado vende (Realtime `postgres_changes`,
  Lote A9, migración 0004 aplicada y verificada; Lote A9b en la app).
  La sincronización periódica y «Sincronizar ahora» quedan como respaldo.
- **Sección nueva «Equipo»** para todo el sistema de cuentas: jefe,
  empleados, dispositivos, membresía y avisos.
- **Doble camino con el mismo motor:** cerca (WiFi/QR, WebRTC) y
  lejos (nube Supabase). El mismo registro de cambios alimenta los
  dos.

## Consecuencias

- Positivas: el jefe controla quién vende y puede revocar al instante
  (la revocación en el servidor corta el acceso aunque el teléfono
  siga con sesión); el empleado vende sin internet; la tienda se ve
  en vivo.
- Negativas: un empleado sin cuenta vende offline y sus ventas llegan
  a la nube a través del teléfono del jefe; si ese teléfono se pierde
  antes de sincronizar, esas ventas se pueden perder (limitación
  honesta: para vender lejos se recomienda el modo con cuenta).
- Neutras: solo efectivo (sin tarjeta/transferencia); los turnos
  siguen desactivados (ADR-0011); la multi-tienda no se hace.

## Estado de implementación

- Lote A1a integrado 2026-12-07: Dexie v15 (luego v16 por las
  devoluciones; la v17 borra la tabla al eliminar la sección,
  2026-12-07), tablas de equipo, 21 tablas sincronizables.
- Paso A0 hecho por API el 2026-12-07 (autorizado por Alain): Email
  habilitado con confirmación desactivada, Google verificado.
- Migración 0003 aplicada y verificada el 2026-12-07 (autorizada por
  Alain): `miembros_tienda`, RLS, CHECK con 21 valores.
- Migración 0004 aplicada y verificada (tiempo real, Lote A9) y
  Lote A9b (tiempo real en la app) integrados; migración 0005
  aplicada y verificada el 2026-12-08 (8/10 PASS, 0 FAIL, 2 SKIP de
  Realtime en vivo).
- Integrados: A1b (campos vendedor/dispositivo/conflicto), A2 (login
  con correo, sin auto-registro), A4 (sección Equipo), A5 (login
  directo usuario + contraseña), A6 (experiencia limitada del
  empleado), A8 (ventas en conflicto), A10 (avisos, bloqueo,
  revocación con corte en el servidor, cierre de día), A12
  (validación en el servidor) y A13 (verificación en navegador con
  varias pestañas, jefe + empleado, y pasada final de docs).
  Hito 4 CERRADO 2026-12-08.
- D9 NUEVO (2026-12-07, orden de Alain; ver ADR-0013, que sustituye
  el D9 de este ADR): el jefe crea al empleado con USUARIO y
  CONTRASEÑA; el empleado entra con ese usuario y contraseña (sin QR
  ni `signUp` en el teléfono del empleado al enlazar). El D9 viejo
  (correo + clave temporal + QR) queda anulado. Rediseño login directo
  2026-12-07 (ver la nota al inicio de ADR-0013): el correo es solo el
  usuario (`<usuario>@empleados.tienda`), la cuenta la crea EL JEFE
  (al crear al empleado o con «Crear cuenta en la nube») y el empleado
  entra directo sin WiFi previo; el WiFi queda solo para lo offline.
- Primer jefe con Google (2026-12-07, orden de Alain; ver ADR-0013):
  el dueño SOLO entra con Google para crear su tienda («Crear mi
  tienda» solo se ofrece a quien entró con Google). NO se construye el
  alta de primer jefe por correo ni el auto-registro por correo. El
  login por correo sigue para empleados y cuentas ya creadas por un jefe.
- Paso de datos automático y mutuo (2026-12-07, órdenes de Alain; ver
  ADR-0013): con internet las ventas suben solas (sync de fondo) y los
  cambios del jefe bajan solos; lejos y sin internet quedan en cola
  visible («N ventas en cola, se pasarán solas»); el emparejamiento
  WiFi entrega los datos en ambos sentidos. Fallo real corregido en
  A5: al aprobarse la membresía se resetea el cursor de subida para
  re-subir las ventas de antes de la aprobación (si no, quedaban
  varadas bajo el uid del empleado). El canal WiFi automático y
  persistente queda para el Lote A7 (hoy cada intercambio WiFi exige
  abrir SyncWifi a mano).
- Pendiente: verificación en dos teléfonos reales (checklist A13 en
  `PRUEBAS.md`).
