# Seguridad — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-16 (oleada 4: CSP sin `unsafe-inline` en estilos, notificaciones nativas programadas, diseño de cifrado completo de IndexedDB/Keystore documentado sin implementar. Antes, oleada 1 P1: SEG-P1 cerrado — sala WiFi separada del código; clientes sincronizan, migración 0007 APLICADA; tablas de equipo dormidas no viajan con la llave apagada; `preImportBackup` cifrado; manifiesto OTA con origen y tamaño acotados y assert de CI sin token de GitHub; PIN legacy migra a hash al cargar; registro de cuentas nuevas de Supabase desactivado y verificado. Antes: migración 0005 APLICADA 2026-12-08; migración 0006 APLICADA Y VERIFICADA 2026-12-09, con keep-alive autenticado) · **Estado:** vigente

## Resumen

- **Los datos viven en tu teléfono** (IndexedDB). Sin tu acción, no salen de él.
- **No hay anuncios, rastreadores ni analítica.**
- **PIN** de 4 a 6 dígitos para proteger operaciones sensibles, guardado como hash (nunca en claro).
- **Respaldos cifrados** con AES-256-GCM y contraseña elegida por ti.
- **Respaldo automático cifrado:** el autosave, el `backupAuto` y la copia previa a importar (`preImportBackup`, desde la oleada 1) se guardan cifrados (AES-256-GCM) con tu PIN o con una clave del teléfono. Las copias viejas en claro se siguen pudiendo restaurar.
- **Sincronización cifrada:** la nube usa HTTPS y la sesión de Google; el WiFi directo usa un canal WebRTC cifrado entre los dos teléfonos.
- **CSP sin `unsafe-inline` en estilos** (oleada 4): los 546 atributos `style=` estáticos viven en clases CSS (`src/styles/utilidades.css`) y la CSP lleva `style-src-attr 'none'`; los 7 `:style` calculados que quedan (anchos %, `translateY`, tamaño de fuente, color de icono) los aplica Vue por CSSOM, que esa directiva no bloquea.
- **Notificaciones programadas** (oleada 4): arqueo, fiados por vencer/vencidos y stock bajo se programan en el teléfono (LocalNotifications, IDs estables) y suenan con la app cerrada, sin push. Cada chequeo con la app abierta reprograma o cancela según el estado real; al desactivar las notificaciones se cancelan todas.
- **Compartir archivos:** la app solo comparte cuando tú exportas un respaldo: se abre la hoja de compartir del sistema con ese archivo para que lo envíes fuera del teléfono. Nada se comparte solo ni en segundo plano.

Los informes completos de auditoría están en [AUDITORIA-2026-10.md](AUDITORIA-2026-10.md) y [AUDITORIA-2026-11.md](AUDITORIA-2026-11.md).

## Modelo de amenazas (mínimo)

Contra qué protege la app, y contra qué no:

- **Pérdida o robo del teléfono:** los datos quedan en el dispositivo; el PIN protege las operaciones sensibles dentro de la app, pero no cifra la base de datos local. Quien tenga el teléfono desbloqueado puede abrir la app. El respaldo cifrado es la única copia que viaja protegida por contraseña. Los archivos del autosave (`Documents/backups/`) sí van cifrados: quien copie solo esa carpeta no puede leerlos.
- **Borrado del navegador / desinstalación:** se pierde todo lo local si no hay respaldo (ver [MODELO-DATOS.md](MODELO-DATOS.md)). La app avisa si pasan más de 7 días sin copia fuera del teléfono (sincronización reciente o respaldo exportado y compartido); la copia automática local no apaga ese aviso porque vive en el mismo teléfono.
- **Respaldo malicioso importado:** al importar, la app valida que el archivo sea un respaldo de esta app (estructura y, si es cifrado, integridad AES-GCM) antes de reemplazar los datos; un archivo alterado no se abre. Aun así, un respaldo solo debe importarse si viene de un teléfono propio.
- **Datos con código (XSS):** los nombres y notas que escribe el usuario se muestran como texto, nunca como HTML ejecutable (la app no usa `v-html` con datos del usuario). Un nombre de producto malicioso no puede ejecutar código.
- **Qué NO protege:** la app no protege contra alguien con acceso físico al teléfono desbloqueado, ni contra la pérdida de la contraseña del respaldo cifrado (no hay recuperación).

## PIN de seguridad

El PIN protege las operaciones sensibles: borrar todos los datos, exportar el respaldo sin cifrar, importar o restaurar un respaldo, anular ventas/compras/gastos y retiros/repartos, entre otras. Es un freno contra toques accidentales y curiosos con el teléfono desbloqueado; no sustituye el bloqueo del teléfono ni cifra la base de datos local.

- Se activa en **Más → Ajustes → Datos y seguridad → PIN operaciones sensibles** y es un PIN de **4 a 6 dígitos**.
- Con el PIN activo, **cerrar el período** lo pide antes de confirmar, y **cambiar o desactivar el propio PIN** pide el PIN actual (crear el primero no: aún no hay PIN que pedir). **Reactivar un PIN desactivado también pide el anterior** (zona D): el interruptor ya no lo revive sin demostrarlo. Cancelar ese prompt no cambia nada.
- El PIN **nunca se guarda en claro**: se guarda su hash con **PBKDF2-SHA256, 600.000 iteraciones y sal aleatoria de 16 bytes**, en el formato `pbkdf2$<iteraciones>$<sal>$<hash>`. Cada vez que lo escribes, la app deriva el hash y lo compara.
- Si ya tienes un PIN viejo guardado en claro de una versión anterior, la app lo convierte a hash al cargar la configuración (también si el PIN está desactivado) y tras verificarlo, para que no quede en claro en IndexedDB (oleada 1). La comparación del PIN viejo es en tiempo constante.
- El PIN es **por teléfono**: no se sincroniza con la nube ni con el WiFi. Cada teléfono tiene el suyo.
- Si olvidas el PIN, no hay forma de recuperarlo desde la app: habría que borrar los datos locales (y restaurarlos desde un respaldo). Guarda el PIN en un lugar seguro.

## Respaldos cifrados

El respaldo cifrado usa **AES-256-GCM** (cifrado autenticado: si el archivo se altera, la app lo detecta y no lo abre). La clave se deriva de tu contraseña con **PBKDF2 de 600.000 iteraciones** y una sal aleatoria.

- La contraseña solo la conoces tú: ni la app ni nadie más puede abrir el archivo sin ella.
- Si olvidas la contraseña del respaldo cifrado, **el respaldo no se puede recuperar**. Anótala aparte del archivo.
- El respaldo plano (sin cifrar) se puede leer con cualquier editor de texto: no lo compartas ni lo subas a sitios públicos.
- **Límite de intentos:** tras 5 contraseñas incorrectas la app bloquea los intentos con una espera creciente (1, 2, 4… minutos, tope 15 min). El contador y el bloqueo se guardan en el teléfono y sobreviven a cerrar y reabrir la app, así que no se pueden resetear recargando. Un acierto resetea el contador. Esto frena los intentos dentro de la app; contra una copia del archivo fuera de la app no hay freno (eso es inherente al cifrado por contraseña).

## Respaldo automático cifrado

El autosave (carpeta `Documents/backups/`, retención por niveles hoy/ayer/semana/mes con tope de 30 copias) y el `backupAuto` de la app se guardan cifrados con **AES-256-GCM** en un sobre v2, el mismo formato del export cifrado. Los respaldos viejos sin cifrar se siguen pudiendo restaurar.

De dónde sale la clave (`src/services/claveRespaldo.ts`):

- **Con tu PIN (cuando lo has introducido en esta sesión):** la clave se deriva del PIN con **PBKDF2-SHA256, 600.000 iteraciones** y una sal propia guardada en el teléfono. La clave derivada vive **solo en memoria**: nunca se guarda y se pierde al cerrar la app. La app no tiene pantalla de bloqueo al arrancar, así que el PIN solo está disponible cuando lo escribes para una operación sensible o al crearlo/cambiarlo en Ajustes.
- **Si no (también sin PIN):** una clave AES-256 aleatoria generada una vez y guardada en Preferences, el almacenamiento **privado** de la app (no en la carpeta compartida donde caen los respaldos). Por eso quien copie solo la carpeta no puede leerlos.

Por qué no se deriva la clave del hash del PIN guardado: el hash es de un solo sentido (no se puede «deshashear»), y usar el hash mismo como clave no cifraría nada — cualquiera con la base de datos tendría también la clave.

Límites que hay que conocer:

- Un autosave cifrado con un **PIN anterior** (cambiaste el PIN) solo se abre con ese PIN anterior: al restaurar, la app lo pide. Un PIN incorrecto no borra el archivo: sigue en la carpeta y se puede reintentar.
- Un autosave cifrado con la **clave del teléfono** solo se abre en ese teléfono o navegador. Para cambiar de teléfono hay que usar el export plano o el export cifrado con contraseña.
- La clave del teléfono está en Preferences en claro: protege la carpeta compartida, **no** un teléfono rooteado ni un volcado completo del almacenamiento privado. Migrarla al Keystore de Android queda pendiente (ver `MEJORAS-PENDIENTES.md` 1.11).
- La **base de datos local (IndexedDB) sigue sin cifrar**: el autosave cifrado cubre la copia que sale a la carpeta compartida, que era la exposición mayor. El cifrado completo de la base de datos queda pendiente por el mismo motivo.

## Qué datos salen del teléfono

| Destino                  | Qué sale                                                                                                                            | Cuándo                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **Nube (Supabase)**      | Las tablas que viajan ahora: 18 con las cuentas desactivadas (las 4 de equipo no salen; ver [SINCRONIZACION.md](SINCRONIZACION.md)) | Solo si entras con tu cuenta y sincronizas  |
| **Otro teléfono (WiFi)** | Las mismas tablas que viajan ahora                                                                                                  | Solo cuando tú inicias «Compartir por WiFi» |
| **Archivo de respaldo**  | Todos los datos (formato v17)                                                                                                       | Solo cuando tú exportas                     |
| **Google**               | Tu correo electrónico, solo para confirmar quién eres                                                                               | Solo al entrar con Google                   |

Lo que **nunca** sale del teléfono:

- El **PIN** y su hash.
- La **clave del teléfono** del respaldo automático y la sal del PIN para el autosave (viven en Preferences, no se exportan ni se sincronizan).
- La **configuración** (nombre de la tienda, tema, umbrales).
- Los **asientos** del libro diario (se reconstruyen en cada teléfono).
- El **registro de sincronización** interno (cambios, descartes, cursores).

## Cuentas y sesiones

- La app usa tu **cuenta de Tienda Pro** (Supabase Auth) para la
  sincronización en la nube. El sistema de cuentas jefe/empleados
  (ADR-0008, ADR-0009) está **desactivado desde el 2026-12-14**
  (ADR-0015): código dormido tras la llave
  `CUENTAS_EMPLEADOS_ACTIVO`, sin superficie en la app, y sus 4
  tablas de equipo no viajan en la sincronización mientras la llave
  esté apagada. Se entra con **Google** (la vía de «Nube y
  sincronización»); el proveedor Email existe en el proyecto desde
  el 2026-12-07 pero su pantalla era del sistema de cuentas. No hay
  auto-registro: el registro de cuentas nuevas de Supabase está
  desactivado y verificado (ver abajo).
- La sesión de Google usa el flujo estándar de OAuth 2.0 de Supabase: la app recibe un token de sesión y nunca ve tu contraseña de Google.
- El acceso con Google usa el flujo **PKCE**: el regreso a la app trae solo un código de autorización (`?code=`), que la app intercambia por la sesión; ningún token viaja en la URL. Solo como fallback, si el proyecto devolviera el flujo implícito (tokens en la URL), esos tokens se aceptan únicamente si el regreso trae el mismo `state` anti-CSRF del flujo iniciado (un solo uso, 10 min). **Pendiente de verificar en teléfono real** que Supabase preserve ese `state` hasta `tiendapro://auth` y que el flujo PKCE funcione con Google.
- Al **cerrar sesión** en **Nube y sincronización**, la sesión se cierra en ese teléfono; tus datos locales quedan intactos (salvo que pidas borrarlos, con PIN).
- El proyecto de Supabase acepta el inicio de sesión con Google y con
  correo y contraseña (desde el 2026-12-07).

### Membresía de tienda (migración 0003)

La tienda pertenece al jefe: los datos de la tienda viven en la nube
bajo la cuenta del jefe (su `uid` de Auth es la tienda; no hay tabla
de tiendas). El empleado no tiene «sus» datos en la nube: tiene
**membresía** para leer y escribir los datos de la tienda del jefe
(tabla `miembros_tienda`, migración 0003, aplicada 2026-12-07).

- **Acceso directo revocado:** nadie lee ni escribe las tablas del
  servidor directamente; solo las funciones `SECURITY DEFINER`
  (`sync_empujar`, `sync_tirar`, `agregar_miembro`,
  `revocar_miembro`) con la sesión del usuario.
- **El servidor decide la tienda:** si eres miembro activo de una
  tienda, esa es tu tienda; si no, tu propio uid. Una cuenta sin
  membresía no ve nada de la tienda de otro.
- **Segundo cerrojo por rol:** el empleado solo baja las 8 tablas que
  necesita (productos, lotes, ventas, fiados, empleados,
  dispositivos, miembros, avisos); el jefe baja todo. El rol lo
  resuelve el servidor, no lo declara el cliente.
- **Revocar corta al instante:** poner `activo = false`
  (`revocar_miembro`, solo sobre la propia tienda) corta el acceso
  aunque el teléfono siga teniendo sesión. Detalle completo en
  [SINCRONIZACION.md](SINCRONIZACION.md) («Membresía de tienda»).
- **Cierre del secuestro (migración 0006, APLICADA 2026-12-09):** `agregar_miembro`
  rechaza agregar a quien ya sea dueño de una tienda con datos o con
  empleados, y rechaza que un empleado agregue a nadie (solo el dueño
  agrega). Nueva `salir_de_tienda()`: abandonar la propia membresía.
  Detalle en [SINCRONIZACION.md](SINCRONIZACION.md) («Migración 0006»).

### Tiempo real (migración 0004)

La suscripción Realtime (`postgres_changes` sobre `sync_registros`,
migración 0004, aplicada 2026-12-07) entrega solo lo que la política
SELECT por tienda deja leer: cada cuenta recibe en vivo únicamente los
cambios de su tienda, y el empleado solo de sus 8 tablas (el mismo
cerrojo por rol que `sync_tirar`). Realtime evalúa la política en cada
evento, así que revocar corta también la entrega en vivo al instante,
sin esperar a que el teléfono sincronice ni a que caduque nada.

**La parte de la app (Lote A9b, 2026-12-07):** la suscripción la abre
`src/sync/tiempoReal.ts` con filtro `user_id=eq.<tienda>` (tienda
resuelta por `mi_tienda()`); la vista es solo del jefe (ruta
`/tienda-ahora`, guard de modo empleado). Realtime es solo la campana:
al llegar un evento la app vuelve a tirar con el motor probado, así que
un evento no entrega datos fuera de la política ni permite escribir
nada (no hay políticas INSERT/UPDATE/DELETE; escribir sigue siendo
solo por `sync_empujar`). **Re-verificación en vivo PENDIENTE:** el
websocket no conecta desde la VM de desarrollo (timeout 15 s, cierre
1006; hasta Broadcast sin RLS falla igual), así que la suscripción
solo está verificada con tests unitarios y revisión de código; la
prueba en vivo (dos teléfonos, vender en uno y verlo en el otro) se
hace desde una red donde el websocket funcione (ver
`SINCRONIZACION.md` «Tiempo real»).

Qué cambió respecto a la garantía del 403 de noviembre: la lectura
directa de `sync_registros` ya no está revocada para todos — está
permitida a `authenticated`, pero SOLO dentro de la política por
tienda. Sin sesión, otra tienda o revocado, la lectura directa sigue
devolviendo cero filas, igual que antes. La escritura directa sigue
revocada: no hay políticas INSERT/UPDATE/DELETE y escribir sigue siendo
solo por `sync_empujar`. Detalle completo en
[SINCRONIZACION.md](SINCRONIZACION.md) («Tiempo real»).

### Validación de contenido en el servidor (migración 0005, Lote A12)

La migración 0005 (`supabase/migrations/0005_validacion_servidor.sql`,
Lote A12, **aplicada y verificada 2026-12-08: 8/10 PASS, 0 FAIL,
2 SKIP de Realtime en vivo**) mueve al servidor los checks de
`validarFilaRemota`: `sync_empujar` valida cada fila con las MISMAS
reglas y los MISMOS motivos que el cliente (montos, fechas, coherencia)
antes de guardarla. Una fila con contenido inválido se SALTA (no se
guarda) y deja rastro en el registro de Postgres; el resto del lote
sigue — el lote NO se aborta, porque abortar dejaría la sync atascada
(el teléfono reintentaría el mismo lote para siempre). Los errores de
lote y forma ('sin-sesion', 'lote-invalido', 'fila-invalida') siguen
igual, la firma no cambia y no se abre ningún acceso nuevo: las
funciones nuevas solo las llama `sync_empujar` (ni políticas nuevas, ni
GRANTs, ni redefiniciones de la 0003/0004). Antes de la 0005, un cliente
modificado podía subir cualquier contenido (montos negativos, totales
incoherentes) y el servidor lo guardaba; el daño lo contenía solo la
validación del teléfono que lo recibía. Con la 0005, el servidor es el
segundo cerrojo: el dato malo no llega a guardarse.

**Estado: la migración está APLICADA Y VERIFICADA (2026-12-08).**
El servidor ya valida el contenido: el dato malo no llega a
guardarse. Verificación: `tests/validacion-servidor.test.js`
(estático + simulación + batería de equivalencia contra
`validarFilaRemota`), `tests/validacion-servidor-verificacion-local.sql`
(Postgres local) y `tests/validacion-servidor-verificacion-real.mjs`
(verificación real hecha el 2026-12-08 con autorización explícita de
Alain, con usuarios de prueba que se borraron después: 8/10 PASS,
0 FAIL, 2 SKIP de Realtime en vivo). Detalle completo en
[SINCRONIZACION.md](SINCRONIZACION.md) («Validación en el
servidor»).

### Cierres de la revisión final (migración 0006, APLICADA Y VERIFICADA 2026-12-09)

La migración 0006 (`supabase/migrations/0006_cierres_revision_final.sql`,
revisión final, lote FIX-G) cierra cuatro huecos (R6 E2/P1/M1, R2 P4)
y documenta un quinto (R2 M7). **APLICADA Y VERIFICADA contra el
proyecto real el 2026-12-09, con autorización total de Alain
(2026-12-09): 8/10 PASS, 0 FAIL, 2 SKIP (Realtime en vivo).**

- **R6 E2 — secuestro de tienda:** `agregar_miembro` solo lo llama el
  dueño y rechaza agregar a quien ya sea dueño de una tienda con datos
  o con empleados; nueva `salir_de_tienda()` para abandonar la propia
  membresía. Ver «Membresía de tienda» arriba.
- **R6 P1 — cerrojo por rol en la subida:** el empleado solo sube las
  6 tablas que escribe legítimamente (ventas, lotes, fiados, empleados,
  dispositivos, avisos); el resto se rechaza por fila. Antes, un
  cliente modificado podía escribir en las 21 tablas bajo el uid del
  dueño y el servidor lo guardaba. El jefe sube las 21 sin filtro.
- **R6 M1 — latido público:** `sync_latido` deja de ser ejecutable por
  cualquiera, incluido anónimo: exige sesión y solo `authenticated`
  ejecuta. Solo devuelve `now()`, sin datos. **Precondición resuelta
  antes de aplicar:** el keep-alive de GitHub ya no late anónimo — entra
  con una cuenta dedicada de mínimo privilegio (`keepalive-tienda-pro@example.com`,
  sin membresía en ninguna tienda) y late con su JWT; la contraseña vive
  en el secreto de GitHub `KEEPALIVE_USER_PASSWORD`. Detalle en
  [SINCRONIZACION.md](SINCRONIZACION.md) («Keep-alive de GitHub»).
- **R2 P4 — el rechazo ya no es silencioso:** nueva
  `sync_empujar_detalle`, que devuelve aceptadas + rechazadas con
  tabla, id y motivo. `sync_empujar` sigue devolviendo el mismo entero.
  Desde la oleada 1 (2026-12-15) el cliente **sí consume el detalle**:
  lo rechazado no cuenta como enviado, deja descarte
  `rechazado-servidor` y entra en cuarentena visible con reintento
  acotado a 3 intentos.
- **R2 M7 — `borrado` como string "false":** documentado, NO
  normalizado. La app nunca lo produce (booleanos reales en
  `motor.ts`); solo llegaría por RPC hecha a mano. Servidor y cliente
  coinciden (veracidad de JS en los dos lados): el string "false"
  cuenta como lápida en ambos. Normalizar solo el servidor divergiría.

Verificación: `tests/migracion-0006.test.js` (estático + simulación +
lista permitida contra el código cliente; 24/24 PASS) y
`tests/migracion-0006-verificacion-local.sql` (Postgres local:
«VERIFICACION 0006: TODO OK»). La verificación real contra el proyecto
se hizo el 2026-12-09 con autorización total de Alain
(`tests/migracion-0006-verificacion-real.mjs`, usuarios de prueba
borrados después): 8/10 PASS, 0 FAIL, 2 SKIP (Realtime en vivo, sin
websocket desde la VM); limpieza verificada: 0 filas y 0 usuarios de
prueba. Detalle completo en
[SINCRONIZACION.md](SINCRONIZACION.md) («Migración 0006»).

### Sesión guardada en el teléfono (riesgo aceptado consciente)

La sesión de la nube se guarda en el almacenamiento local del navegador (`localStorage`, clave `tp-nube-sesion`): es el comportamiento por defecto de la librería de Supabase. Un atacante que lograra ejecutar código dentro de la app (XSS) podría robar el token de refresco y con él la sesión.

Se acepta el riesgo de forma consciente porque hoy no hay cómo explotarlo: la app no renderiza HTML de datos del usuario (nunca `v-html` con datos), la CSP bloquea scripts externos y cada operación en el servidor valida el token y sus reglas de acceso. La alternativa —guardar la sesión en el almacén seguro del teléfono (Keystore)— queda pendiente junto con el cifrado completo de la base de datos (ver `MEJORAS-PENDIENTES.md` 1.11): no se implementa ahora.

## Sincronización por WiFi (Broadcast)

El intercambio de oferta/respuesta WebRTC puede viajar por Supabase Realtime Broadcast (cuando hay internet) o por código QR (sin internet). Por el canal solo viajan las descripciones SDP; los datos de la tienda van directos entre los dos teléfonos por WebRTC cifrado (DTLS), y el canal exige además el handshake de emparejamiento: el código de 6 dígitos, verificado en tiempo constante, con 3 intentos y muerte del código.

**SEG-P1 cerrado en la oleada 1 (2026-12-15):** el código de 6 dígitos ya no es a la vez el nombre de la sala y el secreto. Cada sala tiene un id aleatorio de 128 bits y su canal se llama `tp-wifi-sala-<id>` (`src/sync/salaWifi.ts`). Quien se une con el código pasa por un canal de encuentro nombrado con la huella SHA-256 del código (el código no aparece en ningún nombre de canal) y el creador le entrega el id de sala cifrado con una clave derivada del código (PBKDF2-SHA256, 600.000 iteraciones, AES-256-GCM), con un máximo de 10 anuncios por sala. Adivinar el código desde internet ya no da la sala: sin el código no se abre el anuncio, y probar códigos cuesta una derivación completa por intento; el handshake sigue cortando a los 3 fallos. El canal sigue siendo público (se abre con la clave publicable, sin autenticación), pero ya no contiene nada aprovechable sin el código. El QR sigue sin pasar por Broadcast y funciona sin internet. Entre versiones: un teléfono viejo que se une sigue entrando (huella legacy), pero quien se une con la versión nueva exige la prueba mutua del creador (zona D), así que contra un creador viejo la sesión muere por tiempo agotado sin filtrar datos hasta actualizar ese teléfono; la unión por código entre una app vieja y una nueva falla con «sala no encontrada» (la vieja busca `tp-wifi-<código>`), sin filtrar datos.

Por eso, como siempre:

- **Comparte el código solo en persona o por un canal de confianza.** La app lo avisa en pantalla al crear la sala y al unirse.
- **Si el código se compartió por un canal inseguro (chat, mensaje), usa el código QR.**

### Manifiesto OTA y token de GitHub (oleada 1)

La actualización OTA solo acepta manifiestos cuyo bundle cuelga del origen `https://tienda-pro-ota.pages.dev` y con tamaño declarado de como máximo 25 MB (`validarManifiesto` en `src/sync/ota.ts`); cualquier otra URL o un tamaño mayor se rechaza antes de descargar. Además, CI comprueba tras cada build (web y OTA) que ningún token de GitHub —ni el valor de `VITE_GITHUB_TOKEN` si estuviera en el entorno, ni los patrones `ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`/`github_pat_`— haya entrado en el bundle publicado (`scripts/verificar-sin-token-github.mjs`): si aparece, el workflow falla y no se publica.

### Registro de cuentas nuevas en Supabase (oleada 1)

El interruptor «Allow new users to sign up» del proyecto Supabase quedó **desactivado y verificado el 2026-12-15** (`disable_signup: true` en la configuración de Auth, leída de vuelta tras el cambio): nadie puede crear cuentas nuevas por su cuenta. Entrar con Google o con correo de una cuenta ya existente no se afecta. Si algún día se reactivan las cuentas de empleado (ADR-0015), hay que volver a habilitar el registro antes de crear cuentas de empleado nuevas, porque ese alta usa `signUp`.

## Cifrado completo de IndexedDB y clave en Keystore: diseño (oleada 4, no implementado)

Evaluado el 2026-12-16. **No se implementó**, y este es el diseño y el
motivo exacto, para no presentarlo como hecho.

### Qué protegería y qué no

Hoy IndexedDB vive en el almacenamiento privado de la app: otra app no
puede leerlo sin root, y Android cifra el almacenamiento del
dispositivo cuando está bloqueado. El cifrado propio de la base de
datos solo añade protección contra un volcado del almacenamiento
privado (teléfono rooteado, copia forense, respaldo del sistema sin
cifrar) y contra quien copie los archivos de la app. No protege
contra el teléfono desbloqueado en la mano: la app no tiene pantalla
de bloqueo al arrancar, así que la clave tendría que estar disponible
sin que Alain escriba nada.

### Opciones evaluadas

1. **`dexie-encrypted`** (middleware de Dexie, v2.0.0, publicado por
   última vez en 2026-03): cifra los valores al escribir y los
   descifra al leer, transparente para el resto del código. Los
   índices quedan en claro (fechas, ids y claves indexadas se ven).
   La migración de una base existente exige reescribir cada fila con
   el middleware activo y verificar ida y vuelta tabla a tabla; un
   fallo a mitad deja filas mezcladas en claro y cifradas, y el
   middleware sabe leer ambas solo si se configura así. La clave la
   gestionamos nosotros.
2. **SQLCipher vía plugin Capacitor** (`@capgo/capacitor-fast-sql`
   con `encrypted: true`, o `@capacitor-community/sqlite`): cifra el
   archivo SQLite entero con AES-256, índices incluidos. Pero la app
   no usa SQLite: migrar de Dexie/IndexedDB a SQLite es reescribir la
   capa de datos entera (22 tablas, índices, transacciones, sync,
   respaldo), no un paso de cifrado. Además no existe en web: la PWA
   seguiría en claro o con otra vía distinta.
3. **Clave en Android Keystore** (`@capgo/capacitor-secure-storage`,
   AES-256-GCM con clave de Keystore; la versión vigente es la 9.x
   para Capacitor 9 y la app va en Capacitor 8.6): guarda secretos
   pequeños, no la base de datos. Serviría para sacar de Preferences
   la clave del teléfono del autosave y la sesión de la nube, que es
   el paso previo sensato.

### Por qué no ahora

- Sin pantalla de bloqueo, la clave de la base de datos viviría en el
  mismo teléfono y la app la leería sola al arrancar: contra el
  volcado completo que se quiere evitar, clave y datos viajan juntos
  salvo que la clave esté en Keystore (opción 3, bloqueada por la
  versión de Capacitor) o derivada de un PIN que Alain escriba al
  arrancar (PIN de 4 a 6 dígitos: 10.000–1.000.000 de combinaciones;
  con PBKDF2 de 600.000 iteraciones se frena, pero un volcado se
  ataca sin límite de intentos y un PIN corto cae).
- El riesgo de dejar a Alain fuera de sus datos es real: una
  migración de cifrado interrumpida por un apagón (frecuentes) o una
  clave perdida deja la tienda ilegible, y la única recuperación es
  el respaldo. Ese riesgo hoy pesa más que la ganancia, con el
  autosave ya cifrado y la base en almacenamiento privado.
- La vía segura exige antes: subir a Capacitor 9, meter la clave del
  autosave y la sesión en Keystore, y decidir con Alain si quiere
  pantalla de bloqueo al arrancar. Con eso, `dexie-encrypted` con
  clave aleatoria guardada en Keystore es la opción recomendada:
  migración fila a fila con copia previa cifrada, verificación de
  totales antes/después (el contrato de
  `tests/totales-arranque.test.js`) y vuelta atrás probada
  desactivando el middleware.

Queda en `MEJORAS-PENDIENTES.md` 1.11 con este diseño como referencia.

## Permisos

La app pide solo los permisos que necesita para lo que tú le pidas:

| Permiso                       | Para qué                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------- |
| **Cámara**                    | Escanear el código QR al sincronizar por WiFi. Si no la das, puedes pegar el código en texto.      |
| **Notificaciones**            | Avisos de stock bajo, arqueo, anomalías, cierre y respaldo pendiente. Se activan en Ajustes.       |
| **Archivos / almacenamiento** | Guardar y leer los respaldos (exportar/importar) y el autosave local.                              |
| **Internet**                  | Solo para la sincronización en la nube. Sin internet, la app funciona igual con los datos locales. |

En Android, los permisos se piden en el momento en que se necesitan, no todos al instalar.

**Almacenamiento persistente:** además de los permisos de la tabla, la app pide al navegador que no borre su base de datos por falta de espacio (`navigator.storage.persist`, ver `src/composables/useStorageInfo.ts`). No es un permiso que el usuario conceda a mano: el navegador lo decide, y la app muestra si quedó concedido o no. En iOS/Safari, sin persistencia los datos pueden purgarse tras 7 días sin usar la app (ver [SINCRONIZACION.md](SINCRONIZACION.md)).

## El repositorio es público

El código de Tienda Pro es público en GitHub. Por eso:

- **Nunca** hay claves, tokens ni contraseñas dentro del repo. Las claves del APK y de los servicios viven como _secrets_ de GitHub Actions, nunca en el código.
- El archivo `.env` **no debe** estar en el repositorio: si alguna vez aparece, hay que quitarlo del seguimiento y rotar las claves que contenga.
- Si encuentras un secreto en el repo, avisa al dueño y no lo compartas.
