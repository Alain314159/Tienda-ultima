# Actualizaciones — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-03 · **Estado:** vigente

**Capgo está eliminado por completo desde el 2026-12-03 (oleada P0-5,
decisión del 2026-12-01).** No queda dependencia
`@capgo/capacitor-updater`, ni configuración `CapacitorUpdater`, ni
módulo OTA (`src/sync/ota.ts` borrado), ni paso en el workflow que
genere `updates.json` o zips de actualización. **No se construyó ningún
reemplazo OTA propio.** Las vías de actualización son las dos de abajo.

## PWA (web): se actualiza sola al recargar

Cada push a `main` que pasa quality + e2e reconstruye la PWA y la
publica en GitHub Pages. El service worker (`vite-plugin-pwa`,
`registerSW` en `src/main.ts`) detecta la versión nueva y avisa con el
evento `pwa:update`; al recargar la página llega la última versión
publicada. Sin internet no pasa nada: la app sigue funcionando con la
versión en caché y todos los datos locales intactos.

## APK (Android): reinstalación manual desde GitHub Releases

El APK **no** se actualiza solo. Cada push a `main` que pasa quality +
e2e construye el APK release firmado (job `apk` de
`.github/workflows/deploy.yml`) y lo deja como artifact del workflow.
La vía oficial para actualizar el teléfono es **descargar el APK nuevo
desde GitHub Releases e instalarlo encima del anterior** (reinstalación
manual): los datos locales no se pierden al reinstalar encima, porque
viven en la base de datos local de la app.

Los cambios nativos (plugins, permisos, icono, nombre, `appId`,
cualquier cambio en `android/` o en `capacitor.config.json`) siempre
exigieron un APK nuevo; ahora también lo exigen los cambios web, porque
ya no hay descarga de bundle dentro de la app.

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

## Cómo publicar una actualización

Solo hay que hacer **push a `main`**. No se sube nada a mano ni se toca
ningún panel. El workflow corre, en orden: quality + e2e → build web y
deploy a GitHub Pages → APK release firmado. Si el build falla, no se
publica nada y los teléfonos siguen con la versión anterior.

## Archivos implicados

| Archivo                        | Papel                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `src/main.ts`                  | Registro del service worker (PWA); el bloque nativo ya no inicializa ninguna OTA. |
| `.github/workflows/deploy.yml` | Build web + Pages y APK release firmado; sin paso OTA.                            |
| `capacitor.config.json`        | Sin bloque `CapacitorUpdater`.                                                    |
| `index.html`                   | CSP sin `https://api.capgo.app` en `connect-src`.                                 |

## Historial

- Hasta el 2026-12-02 existió una OTA manual sin Capgo Cloud: el
  workflow generaba `dist/updates/bundle-<versión>.zip` y
  `dist/updates.json` en GitHub Pages, y `src/sync/ota.ts` lo descargaba
  con el plugin `@capgo/capacitor-updater` (verificación SHA-256,
  `next()` y aplicación al reiniciar). Se eliminó entera el 2026-12-03
  (oleada P0-5) por la decisión del 2026-12-01: no se paga Capgo y no se
  mantiene un mecanismo OTA propio.
