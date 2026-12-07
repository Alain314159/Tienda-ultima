# ADR-0008: La app TIENE backend (Supabase)

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-07 · **Estado:** aceptada

Fecha: 2026-12-07

## Estado

Aceptado. Sustituye a ADR-0001.

## Contexto

ADR-0001 (2026-11-27) decidió una PWA 100% offline, local-first, sin
backend propio: el contexto de Cuba (apagones, internet intermitente y
caro, servicios bloqueados) pedía vender sin depender de ningún
servidor. Supabase se usaba solo como almacén de la sincronización
(ADR-0004), no como backend.

El 2026-12-06 Alain cambió esa decisión: «La app va a tener internet»,
«Quiero que la app tenga su backend» y «Y que sea supabase». Tres cosas
lo exigen y no se pueden hacer sin backend:

- **Cuentas de jefe y empleados** (ADR-0009): cuentas, membresía de
  tienda y revocación inmediata solo existen si hay un servidor que
  decida quién ve qué.
- **Tiempo real:** «La tienda ahora mismo» tiene que actualizarse en
  vivo cuando un empleado vende; la sincronización periódica y el botón
  «Sincronizar ahora» quedan como respaldo, no como el mecanismo.
- **La sincronización ya usaba Supabase** como almacén con funciones
  RPC (`sync_empujar`/`sync_tirar`): convertirlo en backend formal es
  añadir Auth, membresía y Realtime sobre lo que ya existe, no
  construir un servidor nuevo.

Supabase es un backend como servicio (BaaS) de un tercero, no un
servidor construido por nosotros: no hay código de servidor propio que
mantener.

## Decisión

- **Supabase es el backend de Tienda Pro:** Postgres, Auth, Realtime
  y Storage, en el proyecto Gestion-tienda-pro
  (`chstqhjoizljlpgehdkn`, ca-central-1), plan gratis.
- **Auth con Google y con correo/contraseña.** El proveedor Email se
  habilitó con la confirmación desactivada (paso A0, hecho por API el
  2026-12-07); Google ya estaba conectado y verificado. El acceso por
  correo existe para los empleados sin cuenta de Google (Hito 4).
- **El motor de sincronización propio se mantiene:** no hay CRDT ni
  reemplazo de Dexie (veredicto del informe de librerías 2026-12-06).
  La nube sigue siendo el mismo motor con los mismos dos transportes
  (nube y WiFi directo, ADR-0004).
- **El servidor decide de qué tienda es cada dato; la app decide qué
  ve cada rol.** Los datos de la tienda viven en la nube bajo la
  cuenta del jefe; la membresía vive en `miembros_tienda` (migración
  0003, aplicada y verificada el 2026-12-07: CHECK con 21 valores,
  funciones `tienda_de`/`rol_en_tienda`/`sync_empujar`/`sync_tirar`/
  `agregar_miembro`/`revocar_miembro`). Acceso directo a las tablas
  revocado; acceso solo por funciones `SECURITY DEFINER`.
- **La app sigue funcionando sin internet.** Offline deja de ser el
  único modo y pasa a ser una capacidad: vender, cobrar y llevar la
  caja no necesitan conexión; las cuentas, la membresía y el tiempo
  real sí.

## Consecuencias

- Positivas: hay cuentas, membresía y revocación inmediata; hay
  tiempo real; no hay servidor propio que mantener ni pagar; el
  proyecto gratis cubre el uso de una tienda.
- Negativas: un proyecto gratis se pausa tras una semana sin
  consultas (el flujo `supabase-keepalive.yml` lo mantiene despierto);
  se depende de un tercero (si Supabase cae, la nube cae, pero la
  tienda sigue vendiendo en local); la sesión de la nube se guarda en
  `localStorage` (riesgo aceptado consciente, ver `SEGURIDAD.md`).
- Neutras: el motor de sync y la regla «gana el más nuevo» no
  cambian; vender sin internet funciona exactamente igual que antes.
