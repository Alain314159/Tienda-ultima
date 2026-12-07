# Seguridad — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-06 · **Estado:** vigente

## Resumen

- **Los datos viven en tu teléfono** (IndexedDB). Sin tu acción, no salen de él.
- **No hay anuncios, rastreadores ni analítica.**
- **PIN** de 4 a 6 dígitos para proteger operaciones sensibles, guardado como hash (nunca en claro).
- **Respaldos cifrados** con AES-256-GCM y contraseña elegida por ti.
- **Respaldo automático cifrado:** el autosave y el `backupAuto` se guardan cifrados (AES-256-GCM) con tu PIN o con una clave del teléfono.
- **Sincronización cifrada:** la nube usa HTTPS y la sesión de Google; el WiFi directo usa un canal WebRTC cifrado entre los dos teléfonos.
- **Compartir archivos:** la app no comparte archivos con otras apps; el proveedor de archivos del sistema solo puede exponer la carpeta de respaldos (`Documents/backups/`), nunca el resto del almacenamiento.

Los informes completos de auditoría están en [AUDITORIA-2026-10.md](AUDITORIA-2026-10.md) y [AUDITORIA-2026-11.md](AUDITORIA-2026-11.md).

## Modelo de amenazas (mínimo)

Contra qué protege la app, y contra qué no:

- **Pérdida o robo del teléfono:** los datos quedan en el dispositivo; el PIN protege las operaciones sensibles dentro de la app, pero no cifra la base de datos local. Quien tenga el teléfono desbloqueado puede abrir la app. El respaldo cifrado es la única copia que viaja protegida por contraseña. Los archivos del autosave (`Documents/backups/`) sí van cifrados: quien copie solo esa carpeta no puede leerlos.
- **Borrado del navegador / desinstalación:** se pierde todo lo local si no hay respaldo (ver [MODELO-DATOS.md](MODELO-DATOS.md)). La app avisa si pasan más de 7 días sin respaldo, exportación o sincronización.
- **Respaldo malicioso importado:** al importar, la app valida que el archivo sea un respaldo de esta app (estructura y, si es cifrado, integridad AES-GCM) antes de reemplazar los datos; un archivo alterado no se abre. Aun así, un respaldo solo debe importarse si viene de un teléfono propio.
- **Datos con código (XSS):** los nombres y notas que escribe el usuario se muestran como texto, nunca como HTML ejecutable (la app no usa `v-html` con datos del usuario). Un nombre de producto malicioso no puede ejecutar código.
- **Qué NO protege:** la app no protege contra alguien con acceso físico al teléfono desbloqueado, ni contra la pérdida de la contraseña del respaldo cifrado (no hay recuperación).

## PIN de seguridad

El PIN protege las operaciones sensibles (por ejemplo, borrar todos los datos o restaurar respaldos).

- Se activa en **Más → Ajustes → Datos y seguridad → PIN operaciones sensibles** y es un PIN de **4 a 6 dígitos**.
- El PIN **nunca se guarda en claro**: se guarda su hash con **PBKDF2-SHA256, 600.000 iteraciones y sal aleatoria de 16 bytes**, en el formato `pbkdf2$<iteraciones>$<sal>$<hash>`. Cada vez que lo escribes, la app deriva el hash y lo compara.
- Si ya tienes un PIN viejo guardado en claro de una versión anterior, la app lo convierte a hash la primera vez que se guarda la configuración.
- El PIN es **por teléfono**: no se sincroniza con la nube ni con el WiFi. Cada teléfono tiene el suyo.
- Si olvidas el PIN, no hay forma de recuperarlo desde la app: habría que borrar los datos locales (y restaurarlos desde un respaldo). Guarda el PIN en un lugar seguro.

## Respaldos cifrados

El respaldo cifrado usa **AES-256-GCM** (cifrado autenticado: si el archivo se altera, la app lo detecta y no lo abre). La clave se deriva de tu contraseña con **PBKDF2 de 600.000 iteraciones** y una sal aleatoria.

- La contraseña solo la conoces tú: ni la app ni nadie más puede abrir el archivo sin ella.
- Si olvidas la contraseña del respaldo cifrado, **el respaldo no se puede recuperar**. Anótala aparte del archivo.
- El respaldo plano (sin cifrar) se puede leer con cualquier editor de texto: no lo compartas ni lo subas a sitios públicos.
- **Límite de intentos:** tras 5 contraseñas incorrectas la app bloquea los intentos con una espera creciente (1, 2, 4… minutos, tope 15 min). El contador y el bloqueo se guardan en el teléfono y sobreviven a cerrar y reabrir la app, así que no se pueden resetear recargando. Un acierto resetea el contador. Esto frena los intentos dentro de la app; contra una copia del archivo fuera de la app no hay freno (eso es inherente al cifrado por contraseña).

## Respaldo automático cifrado

El autosave (carpeta `Documents/backups/`, hasta 30 copias) y el `backupAuto` de la app se guardan cifrados con **AES-256-GCM** en un sobre v2, el mismo formato del export cifrado. Los respaldos viejos sin cifrar se siguen pudiendo restaurar.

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

| Destino                  | Qué sale                                                                  | Cuándo                                      |
| ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------- |
| **Nube (Supabase)**      | Las 17 tablas sincronizables (ver [SINCRONIZACION.md](SINCRONIZACION.md)) | Solo si entras con Google y sincronizas     |
| **Otro teléfono (WiFi)** | Las mismas 17 tablas                                                      | Solo cuando tú inicias «Compartir por WiFi» |
| **Archivo de respaldo**  | Todos los datos (formato v16)                                             | Solo cuando tú exportas                     |
| **Google**               | Tu correo electrónico, solo para confirmar quién eres                     | Solo al entrar con Google                   |

Lo que **nunca** sale del teléfono:

- El **PIN** y su hash.
- La **clave del teléfono** del respaldo automático y la sal del PIN para el autosave (viven en Preferences, no se exportan ni se sincronizan).
- La **configuración** (nombre de la tienda, tema, umbrales).
- Los **asientos** del libro diario (se reconstruyen en cada teléfono).
- El **registro de sincronización** interno (cambios, descartes, cursores).

## Cuentas y sesiones

- La única cuenta que usa la app es tu **cuenta de Google**, y solo para la sincronización en la nube. La app no tiene cuentas propias ni contraseñas propias.
- La sesión de Google usa el flujo estándar de OAuth 2.0 de Supabase: la app recibe un token de sesión y nunca ve tu contraseña de Google.
- El acceso con Google usa el flujo **PKCE**: el regreso a la app trae solo un código de autorización (`?code=`), que la app intercambia por la sesión; ningún token viaja en la URL. Solo como fallback, si el proyecto devolviera el flujo implícito (tokens en la URL), esos tokens se aceptan únicamente si el regreso trae el mismo `state` anti-CSRF del flujo iniciado (un solo uso, 10 min). **Pendiente de verificar en teléfono real** que Supabase preserve ese `state` hasta `tiendapro://auth` y que el flujo PKCE funcione con Google.
- Al **cerrar sesión** en **Nube y cuenta**, la sesión se cierra en ese teléfono; tus datos locales quedan intactos.
- El proyecto de Supabase solo acepta el inicio de sesión con Google; el acceso por correo y contraseña está desactivado.

### Sesión guardada en el teléfono (riesgo aceptado consciente)

La sesión de la nube se guarda en el almacenamiento local del navegador (`localStorage`, clave `tp-nube-sesion`): es el comportamiento por defecto de la librería de Supabase. Un atacante que lograra ejecutar código dentro de la app (XSS) podría robar el token de refresco y con él la sesión.

Se acepta el riesgo de forma consciente porque hoy no hay cómo explotarlo: la app no renderiza HTML de datos del usuario (nunca `v-html` con datos), la CSP bloquea scripts externos y cada operación en el servidor valida el token y sus reglas de acceso. La alternativa —guardar la sesión en el almacén seguro del teléfono (Keystore)— queda pendiente junto con el cifrado completo de la base de datos (ver `MEJORAS-PENDIENTES.md` 1.11): no se implementa ahora.

## Sincronización por WiFi (Broadcast)

El intercambio de oferta/respuesta WebRTC puede viajar por Supabase Realtime Broadcast (cuando hay internet) o por código QR (sin internet). Por el canal solo viajan las descripciones SDP; los datos de la tienda van directos entre los dos teléfonos por WebRTC cifrado (DTLS), y el canal exige además el handshake de emparejamiento: el código de 6 dígitos, verificado en tiempo constante, con 3 intentos y muerte del código.

**Riesgo conocido del canal Broadcast:** el canal es público —se abre solo con la clave publicable, sin autenticación— y el código de 6 dígitos es a la vez el nombre de la sala y el secreto de emparejamiento. Quien conozca o adivine el código (900.000 valores, sala abierta 5 minutos) puede, desde cualquier lugar de internet y sin estar en la misma WiFi, hacerse pasar por creador o por invitado y quedarse con la conexión; como conoce el código, el handshake también lo supera. El resultado sería una copia completa del negocio y la capacidad de inyectar datos.

Por eso:

- **Comparte el código solo en persona o por un canal de confianza.** La app lo avisa en pantalla al crear la sala y al unirse.
- **Si el código se compartió por un canal inseguro (chat, mensaje), la vía por código no es apta: usa el código QR.** El intercambio por QR no pasa por Broadcast y el código de emparejamiento nunca viaja como nombre de canal.
- La separación completa —un id de sala largo y aleatorio, distinto del código de emparejamiento— queda como trabajo futuro: exige cambiar cómo el que se une conoce la sala (QR con el id, no 6 dígitos dictados).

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
