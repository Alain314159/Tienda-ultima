# Dependencias — regla de versionado y vigilancia

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-07 · **Estado:** vigente

## Regla de versionado (D-M2, lote B1, 2026-12-06)

- **Runtime (dependencias de la app): versión exacta.** Sin `^`.
  Vue, vue-router, reka-ui, @lucide/vue, @supabase/supabase-js, chart.js,
  dexie, zod, jspdf… El lockfile ya controla el drift, pero la versión
  exacta en `package.json` deja claro qué versión corre la app y evita
  que un `npm install`/`npm update` distraído suba un minor de runtime
  sin revisión.
- **Tooling (devDependencies): rango `^`.** Vite, vue-tsc, ESLint,
  Prettier, Stylelint, Vitest, Commitlint… Los minors de tooling se
  revisan con `npm outdated` y se suben en lote (ver D-M1).
- **Excepciones documentadas:**
  - Capacitor se queda en **8.x** (`^8.x`): la migración a Capacitor 9
    (D-E2) está aparcada — requiere `npx cap migrate` + build APK real
    - prueba en teléfono, en rama separada.
  - TypeScript se queda en **6.x** (`^6.0.3`): el salto a TS 7 (D-E1)
    está aparcado por tres bloqueadores (ver informe de revisión).
  - Los overrides `braces` y `uuid` se eliminaron (D-P1, lote B1):
    nada los exigía — `npm ls braces uuid` y el grep en el lock daban
    vacío. Si algún CVE futuro vuelve a exigir un override, se
    documenta aquí qué lo exige antes de añadirlo.

## Vigilancia de vulnerabilidades (D-M3 / D-E3)

- El CI (`.github/workflows/quality.yml`) corre `npm audit` y
  `npm outdated` en cada ejecución como pasos informativos
  (`continue-on-error: true`): el audit avisa sin bloquear el build,
  porque un CVE en una dependencia transitiva no debe tumbar un
  despliegue de urgencia, pero sí debe verse en cada run.
- `npm audit` **no corre en el sandbox de desarrollo**: el registro
  devuelve 403 `policy_denied`. La verificación real de CVEs se hace
  en CI o fuera del sandbox (máquina local). No es un fallo del repo.
- Revisión periódica: al menos una vez al mes, revisar la salida de
  `npm audit` y `npm outdated` del CI y abrir lote de actualización
  para lo que sea aplicable (criterio D-M1: parches/minors seguros
  en lote; majors, en rama separada con pruebas).

## Constancias sin acción en el repo

- **D-P8:** 11 tecnologías (reka-ui, vue-router, vitest, chart.js /
  vue-chartjs, minisearch, @vueuse/core, jspdf / jspdf-autotable,
  qrcode / jsqr, vue-sonner, @lucide/vue, eslint / prettier /
  stylelint) no tienen skill propia; su revisión se hizo contra la
  documentación oficial. No requiere acción; solo se deja constancia.
- **D-M4:** vigilar `jsqr` / `qrcode` — al día y con actividad reciente
  (última modificación 2025-11-13 ambos), pero `jsqr` es librería de
  un solo autor con historial de abandono. Si algún día deja de
  recibir parches, el sustituto natural es un lector QR mantenido o
  la API `BarcodeDetector` donde esté disponible. Hoy no requiere
  acción.
