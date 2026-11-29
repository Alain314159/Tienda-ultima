# Desarrollo — Tienda Pro v6.0.0

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** guía · **Versión de la app:** la vigente en
> `package.json` · **Última revisión:** 2026-11-28 · **Estado:** vigente

El esquema canónico de la base de datos vive en
[MODELO-DATOS.md](MODELO-DATOS.md); aquí solo se resume. El mapa
general de arquitectura está en [ARQUITECTURA.md](ARQUITECTURA.md).

## Stack

| Capa | Tecnología |
| --- | --- |
| Framework | Vue 3.5 + TypeScript, `<script setup>`, Composition API |
| Bundler | Vite 8 |
| Estado | Pinia (un store por responsabilidad) |
| Router | Vue Router 5, hash history, lazy loading por vista |
| Datos locales | Dexie.js 4 sobre IndexedDB (`TiendaProDB`) |
| UI | reka-ui (modales accesibles), vue-sonner (toasts), @lucide/vue (iconos), Chart.js + vue-chartjs |
| Validación | Zod (`src/schemas/`) |
| Búsqueda | MiniSearch (carga diferida, tolerante a errores de tipeo) |
| PDF | jsPDF + jspdf-autotable |
| PWA | vite-plugin-pwa (Service Worker) |
| Nube | @supabase/supabase-js (solo Auth con Google y las funciones RPC de sync) |
| WiFi | WebRTC sin STUN/TURN (`iceServers: []`), QR con `qrcode`/`jsqr`, códigos en Base45 |
| APK | Capacitor 8 (`com.tiendapro.app`), notificaciones locales, OTA manual con el plugin `@capgo/capacitor-updater` (sin Capgo Cloud; ver [ACTUALIZACIONES.md](ACTUALIZACIONES.md)) |
| Tests | Vitest (unitarios + montaje de la app), Playwright (smoke y funcional) |
| Calidad | ESLint, Stylelint, Prettier, vue-tsc, commitlint, Husky |

La app es **offline-first y sin backend propio**: todo vive en el navegador/teléfono; Supabase solo guarda la copia de sincronización.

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
│   ├── db.ts            # Dexie tipado (TiendaProDB, versiones 1–12)
│   ├── types/           # Interfaces de dominio (Producto, Venta, ...)
│   ├── constants.ts     # Constantes (categorías de gasto, métodos de pago, ...)
│   ├── insights.ts      # Motor de recomendaciones y anomalías
│   ├── router/          # 8 rutas con lazy loading (hash history)
│   ├── sync/            # Motor de sincronización + transportes (ota.ts: actualizaciones OTA manuales)
│   ├── stores/          # Pinia: un store por responsabilidad
│   ├── composables/     # useCobro, useCuadre, useGestos, useGraficos, ...
│   ├── components/      # AjustesModal, BottomNav, SheetMas, SyncWifi, ...
│   ├── views/           # 8 vistas (una por ruta)
│   ├── services/        # fifo, backup, pin, pdf, libroDiario, autosave, ...
│   ├── utils/           # fecha, formato, numero, id, toast, ...
│   └── styles.css
├── supabase/migrations/ # 0001_sync_nube.sql (tabla sync_registros + RPC)
├── tests/               # Vitest + Playwright (smoke, funcional, estrés)
├── capacitor.config.json
├── vite.config.ts       # base '/Tienda-ultima/' en web, './' en Capacitor
└── package.json
```

## Base de datos local

Base **TiendaProDB** (IndexedDB vía Dexie), actualmente en la **versión 12** con 21 tablas (incluida `turnos`, del cuadre por turno). El esquema canónico por tabla, con clave e índices, y el historial de migraciones v1–v12 viven en [MODELO-DATOS.md](MODELO-DATOS.md): no se repiten aquí para que no haya dos versiones del mismo dato.

### Lógica de costos (FIFO)

`services/fifo.ts` descuenta cada venta del lote más antiguo con stock. El costo de venta es real por lote, así que la ganancia por venta y el valor del inventario son exactos. Los asientos del libro diario (`services/libroDiario.ts`) se generan desde las tablas fuente y se reconstruyen en cada dispositivo, por eso no viajan en la sincronización.

## Scripts de npm

Los scripts viven en `package.json` y se explican uno por uno en [CONFIGURACION.md](CONFIGURACION.md) (qué hace cada uno, variables de entorno y manifiesto). Los de uso diario: `npm run dev`, `npm run build`, `npm test`, `npm run typecheck`, `npm run lint`.

## Tests

Cómo se ejecutan y qué cubre cada suite (Vitest, Playwright, checklist manual de PWA) vive en [PRUEBAS.md](PRUEBAS.md).

## CI/CD

Workflows en `.github/workflows/`:

| Workflow | Qué hace |
| --- | --- |
| `quality.yml` | Gates de calidad: `npm ci`, lint, typecheck, tests con cobertura, build (Node 22) |
| `e2e.yml` | E2E con Playwright + Lighthouse |
| `e2e-matrix.yml` | Matriz de E2E |
| `ci.yml` | CI en PRs: quality + E2E |
| `deploy.yml` | **Tests, Build & Deploy**: en cada push a `main`, quality → e2e → build web (Node 24) → GitHub Pages (incluye el bundle OTA y `updates.json`) → APK firmado (artifact `tiendapro-release-…`) |
| `supabase-keepalive.yml` | Mantiene despierto el proyecto de Supabase (programado) |

El despliegue web publica en GitHub Pages con base `/Tienda-ultima/` (`https://alain314159.github.io/Tienda-ultima/`). El APK se firma con el keystore de los *secrets* de GitHub Actions y se verifica con `apksigner` antes de publicarlo.

## Actualizaciones OTA (manual)

Sin Capgo Cloud. El workflow `deploy.yml` genera en cada push a `main` el bundle `dist/updates/bundle-<versión>.zip` y el manifiesto `dist/updates.json` en GitHub Pages (versión = `package.json` + sha corto del commit, inyectada como `VITE_APP_BUILD`). La lógica vive en `src/sync/ota.ts` (`comprobarActualizacion`, `reiniciarParaAplicar`, `inicializarOTA`, llamada desde `main.ts` en el bloque nativo); la UI está en `StatusPanel.vue` (sección 1) y en `AjustesModal.vue` (botón «Buscar actualizaciones»). Detalle completo, mensajes y advertencia de seguridad en [ACTUALIZACIONES.md](ACTUALIZACIONES.md).

## Nube (Supabase)

- Proyecto: **Gestion-tienda-pro** (`chstqhjoizljlpgehdkn`), región `ca-central-1`, Postgres 17.
- Migración: `supabase/migrations/0001_sync_nube.sql` — tabla `sync_registros` (una fila por usuario y registro) y funciones `sync_empujar(jsonb)`, `sync_tirar(bigint, integer)` y `sync_latido`.
- Auth: solo **Google** (OAuth web, redirect `https://chstqhjoizljlpgehdkn.supabase.co/auth/v1/callback`); el acceso por email está desactivado. Pantalla de consentimiento en producción: app «Tienda Pro», home y privacidad en GitHub Pages.
- La app nunca lee/escribe `sync_registros` directamente: solo a través de las funciones RPC, con la sesión de Google.
