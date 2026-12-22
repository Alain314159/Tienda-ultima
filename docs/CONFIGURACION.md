# Configuración — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** vigente

La fuente de verdad de los comandos exactos es `package.json` (este
documento los explica, no los copia para que no haya dos versiones).
La fuente de verdad de la versión es también `package.json`.

## Requisitos

- Node.js 22, 24 o 26 (`engines` en `package.json`).
- Git. Navegador moderno (Chrome o Edge) para el desarrollo.

## Scripts de npm (qué hace cada uno)

| Script | Qué hace |
| --- | --- |
| `dev` | Servidor de desarrollo (Vite). |
| `build` | Build de producción (`dist/`). |
| `build:analisis` | Build con análisis del tamaño de los chunks. |
| `preview` | Sirve el build como en GitHub Pages. |
| `test` / `test:watch` / `test:coverage` | Vitest: suite completa / en watch / con cobertura. |
| `test:all` | Vitest + smoke + funcional. |
| `bench` | Benches de rendimiento `tests/*.bench.*` (Vitest bench; uno solo con `npm run bench -- tests/<archivo>.bench.js`). No es gate de CI. |
| `medir:precache` | Mide el precache PWA del `dist/` contra el presupuesto (gate en CI). |
| `smoke` / `functional` | Playwright contra la demo (`BASE_URL`) o contra preview local (`smoke:local`, `functional:local`). |
| `test:enlace` | Prueba real de sync WiFi entre dos páginas (necesita dos dispositivos; en VM el canal WebRTC no abre). |
| `lint` / `lint:fix` | ESLint en `src/` (cero advertencias). |
| `lint:css` | Stylelint. |
| `typecheck` | `vue-tsc --noEmit`. |
| `format` / `format:check` | Prettier. |
| `build:cap` | Build web para Capacitor + `cap sync android`. |
| `apk:debug` / `apk:release` | APK debug / firmado (release necesita el keystore, ver abajo). |
| `prepare` | Instala los hooks de Husky. |

## Variables de entorno

| Variable | Dónde se define | Para qué |
| --- | --- | --- |
| `VITE_GITHUB_TOKEN` | `.env.local` (nunca commitear; ver `.env.example`) | Token de solo lectura de GitHub, opcional, para el panel de estado (commits y runs de CI). Sin token, esa sección queda deshabilitada. |
| `TIENDA_KEYSTORE`, `TIENDA_STORE_PASS`, `TIENDA_KEY_ALIAS`, `TIENDA_KEY_PASS` | Entorno local | Keystore del APK firmado (`npm run apk:release`). En CI viven como secrets de GitHub Actions. Sin ellas, `assembleRelease` cae a firma debug. |

El archivo `.env` **no debe** estar en el repositorio (fue purgado del historial el 2026-11-28). Solo `.env.example` vive en el repo.

## Manifiesto PWA y Capacitor

- **Manifiesto PWA:** se genera en `vite.config.ts` (`VitePWA`): nombre «Tienda Pro», `theme_color #15803d` (verde de marca; antes azul #3b82f6, cambiado en la revisión final FIX-F), `display: standalone`, orientación portrait, `scope` y `start_url` `/Tienda-ultima/`, iconos 192/512 (el de 512 también como `maskable`). Base: `/Tienda-ultima/` en web, `./` en Capacitor.
- **Capacitor** (`capacitor.config.json`): `appId com.tiendapro.app`, `webDir dist`, esquema Android `https`, SplashScreen y StatusBar en verde de marca `#15803d` (lote C3, no azul), `LiveUpdate` con la clave pública RSA y `readyTimeout` 10000. Actualizaciones OTA propias: el plugin `@capawesome/capacitor-live-update` está instalado y el cliente OTA (lotes O1–O3) integrado; el lado servidor (O4) sigue pendiente (detalle en [ACTUALIZACIONES.md](ACTUALIZACIONES.md)). Capgo se eliminó por completo el 2026-12-03.
