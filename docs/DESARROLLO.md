# Desarrollo — Tienda Pro v6.0.0

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** guía · **Versión de la app:** la vigente en
> `package.json` · **Última revisión:** 2026-12-08 (revisión final:
> rutas y vistas al día, migraciones 0004 y 0005, Lote A2 integrado,
> `versionCode` corregido) · **Estado:** vigente

El esquema canónico de la base de datos vive en
[MODELO-DATOS.md](MODELO-DATOS.md); aquí solo se resume. El mapa
general de arquitectura está en [ARQUITECTURA.md](ARQUITECTURA.md).

## Stack

| Capa          | Tecnología                                                                                                                                                                                                                                                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework     | Vue 3.5 + TypeScript, `<script setup>`, Composition API                                                                                                                                                                                                                                                                                                                         |
| Bundler       | Vite 8                                                                                                                                                                                                                                                                                                                                                                          |
| Estado        | Pinia (un store por responsabilidad)                                                                                                                                                                                                                                                                                                                                            |
| Router        | Vue Router 5, hash history, lazy loading por vista                                                                                                                                                                                                                                                                                                                              |
| Datos locales | Dexie.js 4 sobre IndexedDB (`TiendaProDB`)                                                                                                                                                                                                                                                                                                                                      |
| UI            | reka-ui (modales accesibles), vue-sonner (toasts), @lucide/vue (iconos), Chart.js + vue-chartjs                                                                                                                                                                                                                                                                                 |
| Validación    | Zod (`src/schemas/`)                                                                                                                                                                                                                                                                                                                                                            |
| Búsqueda      | MiniSearch (carga diferida, tolerante a errores de tipeo)                                                                                                                                                                                                                                                                                                                       |
| PDF           | jsPDF + jspdf-autotable                                                                                                                                                                                                                                                                                                                                                         |
| PWA           | vite-plugin-pwa (Service Worker)                                                                                                                                                                                                                                                                                                                                                |
| Nube          | @supabase/supabase-js (Auth con Google y con correo/contraseña, y las funciones RPC de sync)                                                                                                                                                                                                                                                                                    |
| WiFi          | WebRTC sin STUN/TURN (`iceServers: []`), QR con `qrcode`/`jsqr`, códigos en Base45                                                                                                                                                                                                                                                                                              |
| APK           | Capacitor 8 (`com.tiendapro.app`), notificaciones locales; OTA propia con Cloudflare Pages: cliente integrado (lotes O1–O3, ADR-0010) y job de CI integrado (lote O4, revisión final FIX-H); proyecto de Cloudflare Pages y secretos pendientes de Alain — hasta entonces el APK se actualiza reinstalando desde GitHub Releases (ver [ACTUALIZACIONES.md](ACTUALIZACIONES.md)) |
| Tests         | Vitest (unitarios + montaje de la app), Playwright (smoke y funcional)                                                                                                                                                                                                                                                                                                          |
| Calidad       | ESLint, Stylelint, Prettier, vue-tsc, commitlint, Husky                                                                                                                                                                                                                                                                                                                         |

La app es **offline-first y con backend propio (Supabase, ADR-0008)**:
todo vive en el navegador/teléfono y funciona sin internet; Supabase
es el backend (Auth, datos de la tienda, tiempo real) y la
sincronización usa sus funciones RPC.

## Estructura de carpetas

```text
Tienda-ultima/
├── .github/workflows/   # CI y despliegue (ver más abajo)
├── android/             # Proyecto nativo Capacitor
├── docs/                # Esta documentación
├── public/              # Iconos PWA, privacidad.html
├── src/
│   ├── App.vue          # Shell: encabezado, SyncIndicador, BottomNav, modales
│   ├── main.ts          # Entry point + Service Worker + botón atrás nativo
│   ├── db.ts            # Dexie tipado (TiendaProDB, versiones 1–17)
│   ├── types/           # Interfaces de dominio (Producto, Venta, ...)
│   ├── constants.ts     # Constantes (categorías de gasto, métodos de pago, ...)
│   ├── insights.ts      # Motor de recomendaciones y anomalías
│   ├── router/          # 14 rutas con lazy loading (hash history)
│   ├── sync/            # Motor de sincronización + transportes
│   ├── stores/          # Pinia: un store por responsabilidad
│   ├── composables/     # useCobro, useCuadre, useGestos, useGraficos, ...
│   ├── components/      # AjustesModal, BottomNav, SheetMas, SyncWifi, ...
│   ├── views/           # 12 vistas (una por ruta; /clientes/:id reutiliza ClientesView)
│   ├── services/        # fifo, backup, pin, pdf, libroDiario, autosave, ...
│   ├── utils/           # fecha, formato, numero, id, toast, ...
│   └── styles.css
├── supabase/migrations/ # 0001_sync_nube.sql (tabla sync_registros + RPC), 0002_sync_turnos.sql, 0003_miembros_tienda.sql, 0004_tiempo_real.sql, 0005_validacion_servidor.sql
├── tests/               # Vitest + Playwright (smoke, funcional, estrés)
├── capacitor.config.json
├── vite.config.ts       # base '/Tienda-ultima/' en web, './' en Capacitor
└── package.json
```

## Base de datos local

Base **TiendaProDB** (IndexedDB vía Dexie), actualmente en la **versión 17** con 27 tablas (21 sincronizables). El esquema canónico por tabla, con clave e índices, y el historial de migraciones v1–v17 viven en [MODELO-DATOS.md](MODELO-DATOS.md): no se repiten aquí para que no haya dos versiones del mismo dato.

### Lógica de costos (FIFO)

`services/fifo.ts` descuenta cada venta del lote más antiguo con stock. El costo de venta es real por lote, así que la ganancia por venta y el valor del inventario son exactos. Los asientos del libro diario (`services/libroDiario.ts`) se generan desde las tablas fuente y se reconstruyen en cada dispositivo, por eso no viajan en la sincronización.

## Scripts de npm

Los scripts viven en `package.json` y se explican uno por uno en [CONFIGURACION.md](CONFIGURACION.md) (qué hace cada uno, variables de entorno y manifiesto). Los de uso diario: `npm run dev`, `npm run build`, `npm test`, `npm run typecheck`, `npm run lint`.

## Tests

Cómo se ejecutan y qué cubre cada suite (Vitest, Playwright, checklist manual de PWA) vive en [PRUEBAS.md](PRUEBAS.md).

## CI/CD

Workflows en `.github/workflows/`:

| Workflow                 | Qué hace                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quality.yml`            | Gates de calidad: `npm ci`, lint, typecheck, tests con cobertura, build (Node 22)                                                                   |
| `e2e.yml`                | E2E con Playwright + Lighthouse (sin trigger propio de PR: lo llaman `ci.yml` en PR y `deploy.yml` en push; así corre una vez por PR)                |
| `e2e-matrix.yml`         | Matriz de E2E                                                                                                                                       |
| `ci.yml`                 | CI en PRs: quality + E2E                                                                                                                            |
| `deploy.yml`             | **Tests, Build & Deploy**: en cada push a `main`, quality → e2e → build web (Node 24) → GitHub Pages → APK firmado (artifact `tiendapro-release-…`) |
| `supabase-keepalive.yml` | Mantiene despierto el proyecto de Supabase (programado)                                                                                             |

Todo job que ejecuta lleva `timeout-minutes`. El despliegue web publica en GitHub Pages con base `/Tienda-ultima/` (`https://alain314159.github.io/Tienda-ultima/`). El APK se firma con el keystore de los _secrets_ de GitHub Actions y se verifica con `apksigner` antes de publicarlo.

## Actualizaciones

Capgo se eliminó por completo el 2026-12-03 (oleada P0-5). Su
reemplazo, la OTA propia con Cloudflare Pages (ADR-0010), tiene el
cliente integrado desde el 2026-12-07 (lotes O1–O3: `src/sync/ota.ts`,
73 tests) y el job de CI integrado desde el 2026-12-08 (lote O4,
revisión final FIX-H); faltan el proyecto de Cloudflare Pages y sus
secretos (dependen de Alain), así que la PWA se actualiza sola con el
service worker al recargar y el APK se actualiza reinstalando desde
GitHub Releases. Detalle completo en [ACTUALIZACIONES.md](ACTUALIZACIONES.md).

## Nube (Supabase)

- Proyecto: **Gestion-tienda-pro** (`chstqhjoizljlpgehdkn`), región `ca-central-1`, Postgres 17.
- Migraciones aplicadas: `supabase/migrations/0001_sync_nube.sql` (tabla `sync_registros` + funciones `sync_empujar`/`sync_tirar`/`sync_latido`), `0002_sync_turnos.sql`, `0003_miembros_tienda.sql` (membresía de tienda, RLS, CHECK con 21 valores; aplicada 2026-12-07), `0004_tiempo_real.sql` (Realtime; aplicada y verificada) y `0005_validacion_servidor.sql` (validación en el servidor; aplicada y verificada 2026-12-08: 8/10 PASS, 0 FAIL, 2 SKIP de Realtime en vivo).
- Auth: **Google y correo/contraseña** (OAuth web, redirect `https://chstqhjoizljlpgehdkn.supabase.co/auth/v1/callback`); el acceso por email se habilitó con la confirmación desactivada el 2026-12-07 (paso A0) y la pantalla de correo en la app es el Lote A2, integrado 2026-12-07. Pantalla de consentimiento en producción: app «Tienda Pro», home y privacidad en GitHub Pages.
- La app nunca lee/escribe `sync_registros` directamente: solo a través de las funciones RPC, con la sesión del usuario.

## Problemas conocidos del desarrollo (2026-12-07)

Problemas reales y verificados del ciclo 2026-12-06/07, no del uso
diario de la app:

- **Aviso de ejecución-riesgo en el trabajo de Capacitor.** Dos
  coordinadores seguidos quedaron bloqueados por un aviso de
  seguridad del sistema sobre el worktree
  `~/workspace/tienda-capacitor-wt/cap1`: prohibía correr, instalar,
  probar o hacer git dentro de ese contenido. Sin commits ni cambios
  de código de los lotes C1–C5. Alain autorizó seguir el 2026-12-07
  («Te autorizo») y el trabajo se relanzó con esa autorización
  registrada.
- **Test W-M3 en rojo en CI (2026-12-07).** La corrida 47807443948
  (commit `f646604`, merge B11) falló por un único test,
  `tests/lote-r7-sync-mejoras.test.js` («W-M3: latido de conectividad
  real»): `expect(nube.ultimaSync).toBeTruthy()` recibió `null`
  mientras `ultimoError` era `null`. Patrón compatible con el flake
  por carga ya observado en `sync-fondo`. Corregido en `0a82fa5` (el
  test espera a `ultimaSync`, no solo a empujar); la corrida
  47809196671 volvió a verde.
- **Tests de sync sensibles a la carga en local.** `sync-fondo` y
  `sync-paginado` (y a veces `ajustes-dashboard`,
  `autosave-cifrado`, `sync-nube`) fallan en la VM por carga, no por
  regresión: en CI pasan. Antes de declarar una regresión de sync,
  repetir en CI o en aislamiento.
- **Android `versionCode 1` / `versionName "1.0"` con la app en
  6.0.0** (auditoría Capacitor, H2). **Corregido (lote C2):**
  `versionCode 60000`, `versionName "6.0.0"`, sincronizados con
  `package.json` por `scripts/sync-android-version.mjs`. Reinstalar
  el APK encima del viejo ya no falla por la versión.
