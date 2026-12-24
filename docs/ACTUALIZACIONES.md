# Actualizaciones — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-23 · **Estado:** vigente

**Capgo está eliminado por completo desde el 2026-12-03 (oleada P0-5,
decisión del 2026-12-01).** No queda dependencia
`@capgo/capacitor-updater`, ni configuración `CapacitorUpdater`, ni
paso en el workflow que genere `updates.json` o zips de actualización
en GitHub Pages.

**La OTA propia con Cloudflare Pages SÍ está construida del lado del
cliente** (lotes O1–O3, 2026-12-07): `src/sync/ota.ts` existe y se
inicializa solo en el APK (`src/main.ts`), con el plugin
`@capawesome/capacitor-live-update` (MIT, Capacitor 8) en modo
autoalojado, firma RSA desde el día uno, descarga con
pausa/reanudación, descarga automática también con datos móviles
(ajuste opcional «preguntar antes con datos móviles», apagado por
defecto, desde el 2026-12-23) y aplicación al próximo arranque. Tests en `tests/ota-lote-o1.test.js` a `tests/ota-lote-o5.test.js`. **El lado servidor (lote O4)
también está integrado en CI** (revisión final FIX-H): el job `ota`
de `.github/workflows/deploy.yml` construye el bundle Capacitor, lo
firma con RSA y publica `bundle-<versión>.zip` + `updates.json` SOLO
en Cloudflare Pages (proyecto `tienda-pro-ota`), solo si quality y
e2e pasaron. **El proyecto y los secretos están activos desde el
2026-12-09** (ver «Activar la publicación OTA» abajo); el primer
despliegue ya está verificado. Sin secretos, el job `ota` termina en
éxito avisando y no publica nada: la OTA no descarga nada y el APK se
reinstala a mano con las dos vías de abajo. Decisión en
[ADR-0010](decisions/0010-ota-cloudflare-pages.md).

## Actualizaciones urgentes y cadencia (2026-12-23)

Sin servicio permanente en segundo plano. La app comprueba si hay
actualización **al abrir**, **al volver a primer plano** y
**aprovechando cada sincronización** con la app abierta (sin
temporizador nuevo; en primer plano y tras sincronizar, el manifiesto
se pide como mucho cada 15 minutos).

- **Normal:** descarga automática como mucho **una vez al día**
  (también con datos móviles, salvo que el ajuste «preguntar antes
  con datos móviles» esté activo) y se aplica al próximo arranque.
- **Urgente:** el manifiesto lleva `urgente: true` firmado en el
  canónico v3 (`manifestSignatureV3`). Descarga en el momento, sin
  esperar la cadencia diaria ni preguntar por datos, y reinicia al
  instante si no hay carrito ni operación en curso; si lo hay, avisa
  («Actualización urgente descargada. Se aplicará al terminar la
  venta en curso.») y la aplica al terminar, o al próximo arranque
  si la app se cierra antes. Al abrir con ella sale el aviso
  «Actualizado a la versión X» de siempre.
- **Cómo marcarla en CI:** `[ota-urgente]` en el mensaje del commit
  que se publica, o lanzar `deploy.yml` a mano con la entrada
  `ota_urgente = true`. Marcar urgente una versión ya publicada con
  el mismo contenido republica solo el manifiesto firmado.
- **Compatibilidad:** manifiesto viejo sin `urgente` = normal.
  Teléfono viejo con manifiesto nuevo: ignora `urgente` y la firma
  v3 (`validarManifiesto` construye el objeto campo a campo) y
  verifica las firmas v1/v2, que no cambian; actualiza como normal.
  Un `urgente` sin firma v3 no se honra: queda normal.
- **WorkManager periódico / push urgente con la app cerrada:**
  valorado en la oleada APK (2026-12-23) y **no implementado**, a
  propósito. No es seguro ni simple: un worker nativo tendría que
  duplicar en Kotlin la verificación del manifiesto (firmas RSA
  v1/v2/v3, pisos, sha256) y la instalación en la carpeta del
  plugin, o limitarse a avisar sin descargar (media solución con
  dependencia nueva `androidx.work`, permisos y pruebas en
  dispositivo); el push de verdad exige FCM (proyecto Firebase,
  `google-services.json` y un emisor en servidor), que no encaja
  con la OTA autoalojada sin servicios de pago. El caso que cubre
  («app cerrada días y urgente esperando») queda cubierto al abrir
  o volver a primer plano, que es cuando la tienda se usa. Si algún
  día se hace: worker que solo descarga el manifiesto, verifica la
  firma v3 reutilizando el canónico documentado y deja notificación
  local «abre la app para actualizar»; nunca instalar desde nativo
  sin pasar por `src/sync/ota.ts`.

## Activar la publicación OTA (activo desde el 2026-12-09)

El proyecto y los secretos ya están activos: cada push a `main` que
pase quality + e2e publica el bundle y el manifiesto.

1. **Proyecto `tienda-pro-ota` en Cloudflare Pages** (cuenta de
   Alain, id verificado `fd78f4002006695beb9ad65cebf94156`):
   https://tienda-pro-ota.pages.dev — creado el 2026-12-09.
2. **Los 3 secretos están en el repositorio** (Settings → Secrets →
   Actions): `CLOUDFLARE_API_TOKEN` (token dedicado, solo Pages
   Write + Account Settings Read sobre esa cuenta),
   `CLOUDFLARE_ACCOUNT_ID` (el id de arriba) y
   `OTA_SIGNING_PRIVATE_KEY` (existe desde el 2026-12-07; su
   pública ya está en la app desde O1–O3). La privada nunca va al
   repo ni a ningún archivo.
3. **Primer despliegue verificado el 2026-12-09:** el run
   48329924377 (`workflow_dispatch` en `main`) publicó el bundle
   6.0.0 + `updates.json`; SHA-256 y firma RSA verificados contra
   la clave pública de la app, `dexieSchemaVersion` 17 (un bundle
   OTA jamás sube el esquema). Falta comprobar en el teléfono
   (Ajustes → Actualizaciones → «Buscar actualizaciones») que la
   app ve la versión nueva.

## PWA (web): se actualiza sola al recargar

Cada push a `main` que pasa quality + e2e reconstruye la PWA y la
publica en GitHub Pages. El service worker (`vite-plugin-pwa`,
`registerSW` en `src/main.ts`) detecta la versión nueva y avisa con el
evento `pwa:update`; al recargar la página llega la última versión
publicada. Sin internet no pasa nada: la app sigue funcionando con la
versión en caché y todos los datos locales intactos.

## APK (Android): reinstalación manual

El APK **no** se actualiza solo. Hay dos vías, según sea una versión
estable o una de desarrollo:

### 1. Versión estable: GitHub Releases (la vía oficial)

Cuando se publica una versión (tag `v*`, p. ej. `v7.0.0`), el workflow
corre el pipeline completo y el job `release` de
`.github/workflows/deploy.yml` publica el APK release firmado como
**GitHub Release** del repositorio. Para actualizar el teléfono:

1. En el teléfono, abrir el repositorio en GitHub →
   **Releases** → la versión nueva → descargar el archivo
   `TiendaPro-release.apk`.
2. Al abrir el APK, Android pide permitir **«Instalar apps
   desconocidas»** para el navegador o el gestor de archivos que lo
   abrió: permitirlo solo para esa app.
3. Play Protect puede mostrar una advertencia («app de un desarrollador
   desconocido»): tocar **«Instalar de todos modos»**.
4. **Instalar encima del anterior, sin desinstalar.** Los datos locales
   no se pierden al reinstalar encima, porque viven en la base de datos
   local de la app.
5. Comprobar que la versión que muestra la app (Ajustes → Mantenimiento
   Tienda Pro) es la nueva, y que los datos (ventas, inventario, caja)
   siguen ahí.

### 2. Versión de desarrollo: artifacts del workflow

Cada push a `main` que pasa quality + e2e construye el APK release
firmado (job `apk` de `.github/workflows/deploy.yml`) y lo deja como
**artifact del workflow** (`tiendapro-release-<sha>`, retención 90
días; el debug, 30 días). Es la vía para probar un cambio antes de
publicar una versión: descargar el artifact desde la pestaña
**Actions** del repositorio e instalarlo con los mismos pasos de
arriba.

Los cambios nativos (plugins, permisos, icono, nombre, `appId`,
cualquier cambio en `android/` o en `capacitor.config.json`) siempre
exigieron un APK nuevo. Los cambios solo-web llegarán por OTA en
cuanto esté instalado el APK v7.0.0 (el proyecto y los secretos ya
están activos desde el 2026-12-09; ver «Activar la publicación OTA»
arriba); hasta entonces también exigen reinstalar el APK, porque la
app instalada aún no descarga bundles.

### Versión del APK (regla C2)

La versión del APK va siempre en paso con `package.json`:
`versionCode = mayor*10000 + menor*100 + parche` (6.0.0 → 60000;
7.0.0 → 70000) y `versionName` = versión de `package.json`. El script
`scripts/sync-android-version.mjs` la escribe en
`android/app/build.gradle` (idempotente; falla si no encuentra las
líneas) y `npm run build:cap` lo corre antes de construir. Android
rechaza instalar una actualización con el mismo `versionCode` o uno
menor, así que sin esta regla reinstalar encima fallaba y obligaba a
desinstalar (perdiendo los datos). La versión NO sube a mano: sube sola
cuando sube `package.json` (v7.0.0 al final, cuando todo esté listo).

### Si la instalación falla

- **«La app no se instaló» / «conflicto con un paquete existente»:**
  el APK nuevo tiene que tener el mismo `applicationId`
  (`com.tiendapro.app`), la misma firma (mismo keystore) y un
  `versionCode` MAYOR que el instalado. Si alguno no coincide, Android
  no deja instalar encima. Revisar: ¿se instaló antes un APK debug o de
  otro origen? El debug y el release firman distinto: no se puede pasar
  de uno a otro sin desinstalar (y desinstalar borra los datos).
- **El teléfono dice que la versión instalada es la vieja:** comprobar
  el `versionCode` del APK descargado y la versión en Ajustes → Acerca
  de Tienda Pro; puede que se haya descargado el artifact de un push
  anterior en vez del Release nuevo.
- **Antes de desinstalar por cualquier motivo:** hacer un respaldo
  (Ajustes → Datos y seguridad → Exportar respaldo) y guardarlo fuera
  del teléfono, porque desinstalar borra la base de datos local.

## Cómo publicar una actualización

- **Regla de versión (oleada 1, pieza 14):** cada lote publicable sube
  la versión en `package.json` a mano antes de publicar. El teléfono
  solo acepta una versión mayor que la instalada: publicar arreglos
  con la misma versión no llega a nadie. La guarda de publicación
  (`scripts/verificar-publicacion-ota.mjs`, paso del job `ota` tras el
  build y antes de empaquetar) lo exige: descarga el `updates.json`
  vivo con cache-bust y compara versión + hash de contenido del
  `dist` (árbol ordenado ruta/tamaño/sha256; el sha del zip no sirve
  porque `zip` mete fechas). Vivo menor → publica; misma versión y
  mismo contenido → no republica y el job queda verde; misma versión
  con contenido distinto (o manifiesto vivo viejo sin hash) → el job
  `ota` **falla** con «El contenido cambió pero la versión sigue en
  X.Y.Z: sube la versión en package.json antes de publicar»; vivo
  mayor → falla (nunca degradar); sin manifiesto vivo (404) →
  publica; error de red o manifiesto inválido → no publica y el job
  `ota` falla (quality/e2e no se afectan). Es script/CI: se verifica
  con `tests/ota-lote-o5.test.js` (manifiesto vivo simulado) y con el
  propio job `ota` en CI contra el manifiesto vivo.
- **Doble firma del manifiesto:** `contenidoSha256` viaja firmado con
  `manifestSignatureV2` (canónico v2) y se mantiene la
  `manifestSignature` canónica v1 intacta para los teléfonos viejos,
  que ignoran los campos nuevos. El cliente nuevo exige la v2 si el
  hash viene; un manifiesto viejo solo con v1 sigue válido. Cambiar
  el canónico v1 dejaría al teléfono viejo sin actualizar: prohibido.
- **Confirmación de arranque útil:** el bundle nuevo ya no se confirma
  tras montar. `confirmarBundleCuandoSirva()` espera la señal de
  arranque útil (carga de inicio terminada) y la precarga del chunk
  de Ventas; solo entonces llama a `ready()` y guarda `ultimoBueno` y
  `ultimoArranqueMs` (el panel muestra «Último arranque: X,X s»). Un
  fallo definido (Ventas no carga o tablas que no fallaban antes,
  según la huella `saludPrevia` guardada al instalar) no confirma y
  el plugin revierte; fallos idénticos a los previos confirman igual.
  Tope interno de 7 s (el `readyTimeout` nativo sigue en 10 s): si no
  hay señal ni fallo definido se confirma igual y queda
  `salud: 'sin-confirmar'` con aviso en el panel — lento no es roto, y
  revertir/bloquear un bundle bueno por tardar dejaría el teléfono
  atrapado en la versión vieja.
- **Rechecks de descarga:** descargar revalida versión mayor que la
  instalada y pisos antes de gastar datos, y la reanudación exige el
  mismo `sha256` del parcial; si cambió, se descarta y se empieza de
  cero.
- **Oleada APK (2026-12-23, rama `apk/teclado`):** `captureInput:
  false` y conservar el último bundle bueno, ya en código pero solo
  llegan con APK nuevo (config nativa, no por OTA):
  `autoDeleteBundles: false`, al confirmar el bueno saliente queda
  como `bundleBuenoAnterior` y se poda a máximo 2 bundles (+ el
  siguiente ya descargado). Si el plugin revierte al APK, la app
  vuelve sola al último bueno conservado (`setNextBundle` +
  `reload`, con marca anti-bucle `recuperacionIntentadaPara`); el
  botón del panel es «Volver a la versión anterior» y solo cae al
  APK si no queda ningún bueno guardado. Tests:
  `tests/ota-retencion.test.js` (plugin mockeado; el rollback real
  solo se prueba en teléfono/emulador). Queda `readyTimeout` de
  30 s, a decidir con el `ultimoArranqueMs` medido.
- **Versión de desarrollo:** solo hacer **push a `main`**. No se sube
  nada a mano ni se toca ningún panel. El workflow corre, en orden:
  quality + e2e → build web y deploy a GitHub Pages → APK release
  firmado (como artifact). Si el build falla, no se publica nada y los
  teléfonos siguen con la versión anterior.
- **Versión estable:** crear el tag y subirlo:
  `git tag v7.0.0 && git push origin v7.0.0`. El workflow corre el
  pipeline completo y publica el APK como GitHub Release. El tag solo
  se crea cuando la versión está lista y verificada.

## Archivos implicados

| Archivo                            | Papel                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`                      | Registro del service worker (PWA); en nativo inicializa la OTA propia (`src/sync/ota.ts`, lotes O1–O3) y comprueba si hay bundle nuevo al arrancar.                                                                                                                                                                                                                                                                                         |
| `src/sync/ota.ts`                  | Cliente OTA: descarga con pausa/reanudación, verificación SHA-256 + firma RSA, descarga automática con WiFi y datos móviles (ajuste opcional para
preguntar antes con datos móviles), aplica al próximo arranque, rollback al último bundle bueno conservado si el nuevo no arranca (oleada APK). El job O4 ya está en CI y el proyecto de Cloudflare Pages con sus secretos está activo desde el 2026-12-09.                                                                                                                                       |
| `src/components/StatusPanel.vue`   | Panel «Actualizaciones de la app»: sección OTA + sección «Actividad en GitHub». La de GitHub solo funciona si la compilación incluye `VITE_GITHUB_TOKEN` (`.env.local`, nunca commitear); sin token la sección muestra que no está disponible en esa compilación y no pide nada a `api.github.com` (revisión final FIX-F: antes mostraba un error rojo y un botón muerto). Las compilaciones del APK y de la demo web no incluyen el token. |
| `.github/workflows/deploy.yml`     | Build web + Pages, APK release firmado y job `release` (solo en tags `v*`).                                                                                                                                                                                                                                                                                                                                                                 |
| `capacitor.config.json`            | Sin bloque `CapacitorUpdater`.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `index.html`                       | CSP: `connect-src` incluye `https://api.github.com` (panel de actualizaciones, solo con token) y `https://tienda-pro-ota.pages.dev` (manifiesto y bundles OTA); sin `https://api.capgo.app`.                                                                                                                                                                                                                                                |
| `scripts/sync-android-version.mjs` | Sincroniza `versionCode`/`versionName` con `package.json` (regla C2).                                                                                                                                                                                                                                                                                                                                                                       |
| `docs/CAPACITOR.md`                | Todo lo de Capacitor/Android: plugins, permisos, build y pruebas en el teléfono.                                                                                                                                                                                                                                                                                                                                                            |

## Historial

- Hasta el 2026-12-02 existió una OTA manual sin Capgo Cloud: el
  workflow generaba `dist/updates/bundle-<versión>.zip` y
  `dist/updates.json` en GitHub Pages, y `src/sync/ota.ts` lo descargaba
  con el plugin `@capgo/capacitor-updater` (verificación SHA-256,
  `next()` y aplicación al reiniciar). Se eliminó entera el 2026-12-03
  (oleada P0-5) por la decisión del 2026-12-01: no se paga Capgo y no se
  mantiene un mecanismo OTA propio.
- 2026-12-07 (lote C5): el workflow crea GitHub Releases con el APK en
  los tags `v*`; antes solo dejaba artifacts y el doc prometía Releases
  que no existían (H5). La guía de instalación y la regla de versión
  (C2) quedan documentadas aquí.
- 2026-12-07 (lotes O1–O3): cliente OTA propio construido
  (`src/sync/ota.ts`, plugin `@capawesome/capacitor-live-update`,
  firma RSA, pausa/reanudación, 73 tests).
- 2026-12-08 (lote O4, revisión final FIX-H): job `ota` integrado
  en CI desde la rama `ota-4` (commit `0145a5c`): bundle Capacitor +
  manifiesto firmado → Cloudflare Pages (`scripts/generar-manifiesto-ota.mjs`,
  `tests/ota-lote-o4.test.js`, 82 tests OTA en total). El proyecto de
  Cloudflare Pages y sus secretos siguen pendientes de Alain. La OTA
  no funciona hasta entonces.
- 2026-12-09 (lote O4, cierre): proyecto `tienda-pro-ota` creado en
  Cloudflare Pages y secretos `CLOUDFLARE_API_TOKEN` (token dedicado)
  y `CLOUDFLARE_ACCOUNT_ID` añadidos; primer despliegue verificado
  (bundle 6.0.0, SHA-256 + firma RSA, esquema Dexie 17). La OTA ya
  publica en cada push a `main` que pase quality + e2e; falta la
  comprobación en el teléfono.
- 2026-12-10 (piso nativo OTA, versión 7.0.1): el manifiesto llevaba
  `minNativeVersion` igual a la versión del bundle, así que un APK
  viejo rechazaba el bundle nuevo con motivo `apk-viejo` y la OTA no
  podía entregar nada sin reinstalar el APK. Ahora `package.json` trae
  `otaMinNativeVersion` (7.0.0, el primer APK con el plugin
  LiveUpdate) y el manifiesto lleva ese piso: el bundle 7.0.1 lo
  recibe cualquier APK 7.0.0 o más nuevo. El piso solo se sube cuando
  un bundle necesite código nativo más nuevo (`scripts/generar-manifiesto-ota.mjs`,
  `tests/ota-lote-o4.test.js`).
