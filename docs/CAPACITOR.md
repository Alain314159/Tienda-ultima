# Capacitor / Android — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-08 (revisión final: escáner con
> `@zxing/browser` — no con plugin de Capacitor —, `@capacitor/haptics`
> en el inventario y OTA cliente integrada) · **Estado:** vigente

La app es una PWA (Vue 3 + Vite) que en Android corre dentro de
Capacitor 8. La web se prueba en el navegador; los usuarios la usan
SOLO en Android. Este documento reúne todo lo nativo: qué plugin hace
qué, la configuración, la conectividad, el arranque y la suspensión,
los permisos, cómo construir el APK y cómo probarlo en un teléfono real.

La distribución del APK (Releases, artifacts, instalación, versión)
está en `docs/ACTUALIZACIONES.md`.

## Inventario de plugins

Todos en la línea 8.x (Capacitor 8.6.2). Capacitor 9 sigue aparcado
(D-E2): no es final. La mayoría se importa de forma estática en los
módulos que los usan; `@capacitor/browser` y `@capacitor/share` se
cargan con `import()` dinámico solo cuando se usan (`src/sync/nube.ts`
y `src/composables/useCompartir.ts`), para no pesar en el arranque.
El escáner de código de barras NO es un plugin de Capacitor: es la
librería web `@zxing/browser` (+ `@zxing/library`), cargada también
con `import()` dinámico en `src/composables/useEscanerCodigo.ts`.

| Plugin                           | Versión | Para qué                                                 | Dónde se usa                                                                                                                             |
| -------------------------------- | ------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `@capacitor/app`                 | ^8.1.2  | Botón atrás, suspensión, enlace profundo de OAuth        | `src/main.ts` (backButton), `src/sync/nube.ts` (`appUrlOpen` → `tiendapro://auth`), `src/services/autosave.ts`, `src/services/logger.ts` |
| `@capacitor/browser`             | ^8.0.5  | Abrir el navegador del sistema para el acceso con Google | `src/sync/nube.ts`                                                                                                                       |
| `@capacitor/filesystem`          | ^8.1.5  | Archivos: logs, PDF, respaldo, entrega de archivos       | `src/services/logger.ts`, `src/services/pdf.ts`, `src/services/backupFolder.ts`, `src/stores/backup/entregarArchivo.ts`                  |
| `@capacitor/haptics`             | 8.0.2   | Vibración (`Haptics.vibrate`)                            | `src/utils/haptics.ts` (la vibración de `utils/formato.ts` delega aquí en nativo; en web, `navigator.vibrate`)                           |
| `@capacitor/local-notifications` | ^8.3.1  | Notificaciones locales (avisos de la tienda)             | `src/stores/useNotificacionesStore.ts`                                                                                                   |
| `@capacitor/network`             | ^8.0.1  | Estado real de la red (WiFi/datos/sin conexión)          | `src/services/conectividad.ts` (C1), `src/sync/conectividad.ts` (latido)                                                                 |
| `@capacitor/preferences`         | ^8.0.1  | Preferencias persistentes (clave-valor)                  | `src/services/storage.ts`                                                                                                                |
| `@capacitor/share`               | ^8.0.3  | Compartir (recibo, archivos) con otras apps              | `src/composables/useCompartir.ts`                                                                                                        |
| `@capacitor/splash-screen`       | ^8.0.2  | Pantalla de arranque (fondo verde de marca)              | `src/main.ts` (`SplashScreen.hide()`)                                                                                                    |
| `@capacitor/status-bar`          | ^8.0.4  | Barra de estado (verde de marca, estilo oscuro)          | `src/main.ts`                                                                                                                            |

Plugins que NO se usan (no instalar): `@capgo/capacitor-updater`
(eliminado 2026-12-03, decisión contra Capgo),
`@capawesome-team/capacitor-barcode-scanner` (de pago) y
`@capacitor/barcode-scanner` (no existe como plugin oficial usado
aquí): el escaneo de código de barras usa `@zxing/browser` +
`@zxing/library` (librerías web, no plugins nativos).

## Configuración

### `capacitor.config.json`

- `appId`: `com.tiendapro.app` · `appName`: `Tienda Pro` ·
  `webDir`: `dist` (el build web se copia a `android/` con `cap sync`).
- `server.androidScheme`: `https` (el WebView sirve la app por
  `https://localhost`, no `http`).
- `android.allowMixedContent`: `false` · `captureInput`: `true` ·
  `webContentsDebuggingEnabled`: `false` (en release; en debug
  Capacitor lo activa solo).
- `plugins.CapacitorHttp.enabled`: `true`.
- `plugins.SplashScreen`: fondo `#15803d` (verde de marca, C3),
  `launchShowDuration` 1500 ms, sin spinner.
- `plugins.StatusBar`: estilo `DARK`, fondo `#15803d` (C3).

### `android/`

- `android/variables.gradle`: `minSdkVersion 24` (Android 8),
  `compileSdkVersion 36`, `targetSdkVersion 36`. Correctos para
  Capacitor 8; no bajar el minSdk sin revisar los requisitos de los
  plugins.
- `android/app/build.gradle`: `applicationId com.tiendapro.app`,
  `versionCode 60000`, `versionName "6.0.0"` — sincronizados con
  `package.json` por `scripts/sync-android-version.mjs` (regla C2,
  `versionCode = mayor*10000 + menor*100 + parche`).
- `android/app/src/main/AndroidManifest.xml`: ver Permisos abajo.
  `allowBackup="false"` (la copia de seguridad de Android NO debe
  restaurar la base de datos vieja por encima de la nueva).
- `android/app/src/main/res/xml/file_paths.xml`: rutas del FileProvider
  para compartir archivos con otras apps.

### Icono y splash (verde de marca, revisión final FIX-F)

El icono era azul (`#0187eb` aprox.) sobre blanco y el splash era el
logo genérico de Capacitor en azul sobre blanco. Ahora son verdes
(`#15803d`): el icono es la tienda en blanco sobre verde, y el splash
es la tienda en blanco centrada sobre fondo verde `#15803d` (el mismo
fondo que `plugins.SplashScreen.backgroundColor`).

- **No hay máster `assets/` ni `@capacitor/assets` instalado** (no se
  instaló nada nuevo): se recolorearon los archivos generados con un
  script Python (PIL) que remapea el azul a verde en HSV anclado para
  que el azul de referencia caiga exacto en `#15803d` (los azules
  claros caen en verdes claros proporcionales; blanco y negro no se
  tocan). El splash se regeneró componiendo la tienda extraída del
  icono (máscara por flood fill desde dentro de la tienda) sobre fondo
  verde, con el logo al 42 % del lado menor.
- **Archivos tocados:** `public/icons/icon-{192,512,maskable-512}.png`,
  `public/apple-touch-icon.png`, `public/favicon.ico`,
  `android/app/src/main/res/mipmap-*/ic_launcher{,_foreground,_round}.png`
  (5 densidades) y `android/app/src/main/res/drawable*/splash.png`
  (11 archivos: port/land × 5 densidades + `drawable/splash.png`).
  Verificado: 0 píxeles azules restantes y color dominante exacto
  `#15803d`, con revisión visual del icono y del splash.
- **Para rehacerlo** (si cambia el logo): el script no vive en el repo;
  el procedimiento es el del párrafo anterior con PIL
  (`python3` + `PIL.Image`, remapeo HSV con ancla azul `(1,135,235)` →
  verde `(21,128,61)`). Si algún día se instala `@capacitor/assets`,
  el máster sería `assets/icon.png` y `assets/splash.png` (hoy no
  existen) y habría que regenerar desde ahí.
- El vector `android/app/src/main/res/drawable/ic_launcher_background.xml`
  (teal `#26A69A`, resto por defecto de Capacitor) NO se usa: el icono
  adaptable usa `@color/ic_launcher_background` (`#FFFFFF` en
  `res/values/`). Se dejó como está.
- El splash web (`.splash-screen` en `src/styles.css`, logo + nombre de
  la tienda al arrancar) también era azul: ahora usa el mismo gradiente
  verde `#15803d → #166534` que el resto de la app.

## Conectividad (C1)

`navigator.onLine` / `useOnline` (VueUse) NO son fiables en el WebView
de Android: dicen que hay red cuando solo hay enlace. La app usa
`@capacitor/network` (`src/services/conectividad.ts`):

- `Network.getStatus()` al arrancar + listener
  `networkStatusChange`: refs reactivas `online` y `tipoConexion`
  (`wifi` | `cellular` | `none` | `unknown`).
- El plugin informa del ENLACE (hay WiFi/datos), no de internet real;
  la comprobación de ruta real es el latido a Supabase
  (`src/sync/conectividad.ts`: `hayConectividadReal()`).
- `SyncIndicador.vue` muestra «Sin conexión» cuando cualquiera de las
  dos fuentes dice que no hay red.
- `cuandoOnline(timeoutMs)` espera a que vuelva la red (para reintentos
  de sincronización); sin sondeo (polling): un solo `getStatus` + eventos.

## Arranque y suspensión

- **Arranque** (`src/main.ts`, solo en nativo): barra de estado en
  verde (`setBackgroundColor({ color: '#15803d' })`, estilo oscuro, sin
  solapar el WebView) y `SplashScreen.hide()`; cadena del botón atrás
  (cobro > recibo > ajustes > … > ir a inicio).
- **Al pasar a fondo** (`appStateChange`, `isActive === false`):
  - `src/services/autosave.ts`: marca «pendiente» de forma SÍNCRONA y
    fuerza el guardado (`_forzarGuardado('app-background')`). El
    navegador no espera trabajo asíncrono en `beforeunload` y el SO
    puede suspender la app antes de que termine la escritura; la marca
    se completa al arrancar si sigue ahí.
  - `src/services/logger.ts`: `flush()` del buffer de logs.
  - En web, el equivalente es `visibilitychange` (página oculta).
- **Logger** (`src/services/logger.ts`): buffer en memoria, flush cada
  5 s o cada 30 líneas; en nativo escribe con `Filesystem.appendFile`
  (C4: O(1), no relee el archivo; antes era read-modify-write y el
  coste crecía con el log del día); en web guarda en `localStorage`
  (máx. ~500 KB por día). Rotación: borra logs de más de 7 días.

## Permisos (`AndroidManifest.xml`)

| Permiso                | Para qué                                                      | Desde   |
| ---------------------- | ------------------------------------------------------------- | ------- |
| `INTERNET`             | Todo lo de red (Supabase, sincronización)                     | siempre |
| `ACCESS_NETWORK_STATE` | `@capacitor/network` necesita leer el estado de la red        | C1      |
| `VIBRATE`              | La app vibra (`navigator.vibrate`); declararlo lo hace fiable | C4      |
| `CAMERA`               | Escaneo de código de barras y fotos de producto               | —       |

`android.hardware.camera` está marcado `required="false"`: la app
funciona en teléfonos sin cámara (el escaneo simplemente no está
disponible). No hay permisos de ubicación, contactos ni almacenamiento:
los archivos van por el FileProvider y `Directory.Documents`.

## Cómo construir el APK

```bash
npm run build:cap    # sincroniza la versión (C2) + build web (modo Capacitor) + cap sync android
npm run apk:debug    # build:cap + ./gradlew assembleDebug
npm run apk:release  # build:cap + ./gradlew assembleRelease (firmado; variables TIENDA_KEYSTORE, TIENDA_KEYSTORE_PASSWORD, TIENDA_KEY_ALIAS, TIENDA_KEY_PASSWORD)
```

Después de instalar o actualizar un plugin: `npx cap sync android`
(lo hace `build:cap`). El APK release firmado lo construye el workflow
de GitHub (`.github/workflows/deploy.yml`, job `apk`); en local solo
para pruebas, con el keystore fuera del repo.

**Regla de oro:** un APK NUNCA sube la versión de esquema de Dexie
(la base de datos local). Si un bundle nuevo sube el esquema y luego
hay un rollback, el bundle viejo no puede abrir la base de datos. Las
migraciones de esquema solo salen con APK (ver el diseño OTA).

## Probar en un teléfono real

Basado en la skill `android-device-testing`. El emulador no muestra los
avisos reales de instalación, los diálogos de permisos ni los límites
de almacenamiento; el teléfono sí.

### Preparar el teléfono

1. Ajustes → Acerca del teléfono → tocar **Número de compilación**
   7 veces hasta ser desarrollador.
2. Opciones de desarrollador → activar **Depuración USB**.
3. Conectar con un cable que lleve datos (no solo carga), aceptar
   «Permitir depuración USB» en el teléfono.
4. `adb devices`: el teléfono debe aparecer como `device`, no
   `unauthorized` ni `offline`.

### Instalar y depurar

- `npx cap run android` (elige el teléfono) o instalar el APK a mano:
  `adb install ruta/al.apk`; reinstalar encima conservando los datos:
  `adb install -r ruta/al.apk`.
- **Probar el APK release, no solo el debug**: el release es lo que el
  usuario instala y se comporta distinto en logs y depuración del
  WebView. Para depurar un release, poner
  `webContentsDebuggingEnabled: true` en `capacitor.config.json`
  (solo para la prueba; en producción va en `false`).
- `chrome://inspect` en Chrome de escritorio (Discover USB devices) →
  Inspect en el WebView de la app: la consola muestra los errores JS,
  la pestaña Network las peticiones que fallan, y la vista de pantalla
  permite ver el teléfono en la máquina mientras se toca en él.
- `adb logcat` para el log del sistema; `adb logcat -d > log.txt`
  justo después de un fallo (el búfer es circular y se sobrescribe).

### Qué probar en el teléfono (lo que el navegador no prueba)

- **Sin conexión:** modo avión, cerrar la app del todo, reabrirla:
  arranca, muestra los datos guardados y deja seguir trabajando. Crear
  registros sin conexión, volver a conectar y comprobar que sobreviven
  y se sincronizan, sin duplicados ni pérdidas.
- **Conexión mala:** datos móviles con señal débil y WiFi que se corta
  y vuelve; la sincronización a medias es el caso normal, no el borde.
- **Teléfono viejo o con poca memoria:** el más viejo que soporte la
  app (Android 8, WebView basado en Chrome 60+), con poco
  almacenamiento y varias apps abiertas: primer pintado lento, scroll
  con tirones y cierres por falta de memoria son errores reales aunque
  en el teléfono rápido no aparezcan.
- **Teclado:** abrir el teclado en cada campo y comprobar que nunca
  tapa el campo, el botón de guardar ni lo que se escribe
  (`windowSoftInputMode="adjustResize"`).
- **Pantalla:** contenido cerca de la barra de estado, el agujero de la
  cámara y la barra de gestos (muescas, borde a borde): nada importante
  debajo de ellos. (`viewport-fit=cover` en `index.html` y `theme-color`
  verde `#15803d`, revisión final FIX-F; la app ya usaba
  `env(safe-area-inset-*)` en los paddings que lo necesitan.)
- **Rotación y fondo:** girar el teléfono, mandar la app a fondo y
  traerla de vuelta, recibir una llamada: vuelve al mismo estado con
  los datos intactos. (El modo horizontal está CANCELADO como función;
  solo se documenta para el futuro, §7.6 de MEJORAS-PENDIENTES.md.)
- **Instalación y actualización en el propio teléfono:** instalar el
  APK, actualizarlo encima sin desinstalar y comprobar que los datos
  persisten y la versión mostrada es la nueva.

## Pendientes de verificación en teléfono real

- **H8 — Google `state`:** el acceso con Google usa `state`/`nonce`
  con cierre ante fallo (fail-closed) y el enlace profundo
  `tiendapro://auth`. Falta verificar en un teléfono real que Supabase
  preserva el `state` al volver a la app. Si no lo preserva, el acceso
  falla de forma segura (no entra) pero hay que saberlo.
- **P1** (`index.html`, bloqueado por r8): `viewport-fit=cover` y
  `theme-color` en verde — HECHO en la revisión final (FIX-F):
  `viewport-fit=cover` añadido y `theme-color` (meta + manifiesto PWA)
  en `#15803d`.
- **P2** (`useNotificacionesStore.ts`, bloqueado por r10): `iconColor`
  de las notificaciones en verde.
- **P3** (aviso de actualización dentro de la app): diseño listo
  (`App.getInfo()` + API de Releases); la parte de CSP ya está:
  `https://api.github.com` está en el `connect-src` de `index.html`
  (revisión final FIX-F). Falta la UI en Ajustes/App.vue (r13). NO es
  OTA.
- **P5** (OTA propia con Cloudflare Pages): cliente integrado
  (lotes O1–O3, `src/sync/ota.ts`, 73 tests); lado servidor (O4)
  integrado en CI (job `ota` en `.github/workflows/deploy.yml`,
  82 tests OTA en total); proyecto de Cloudflare Pages y secretos
  pendientes de Alain. Detalle en
  [ACTUALIZACIONES.md](ACTUALIZACIONES.md) y
  [ADR-0010](decisions/0010-ota-cloudflare-pages.md).
- **P6** (Capacitor 9): aparcado hasta que sea final.
