# Dependencias — regla de versionado y vigilancia

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-15 (oleada 3: runtime sin `^` y revisión de `npm audit` de CI) · **Estado:** vigente

## Regla de versionado (D-M2, lote B1, 2026-12-06)

- **Runtime (dependencias de la app): versión exacta.** Sin `^`.
  Vue, vue-router, reka-ui, @lucide/vue, @supabase/supabase-js, chart.js,
  dexie, zod, chart.js… El lockfile ya controla el drift, pero la versión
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
  - Override `tar: ^8.0.2` (2026-12-17): @capacitor/cli 8.x fija
    `tar ^7.5.3` y `tar <=8.0.1` salió **high** en `npm audit`
    (extracción de archivos, GHSA-25mm-r35j-6hgm y relacionadas),
    tumbando el gate `npm audit --audit-level=high` de CI. El CLI
    solo usa `tar.extract({file, cwd})` (util/template.js y
    util/spm.js), API estable en tar 8, así que el override no
    rompe `cap sync`. Se retira cuando @capacitor/cli declare
    tar ^8 o se migre a Capacitor 9 (D-E2).
  - Override `plist: ^5.0.1` (2026-12-22): @capacitor/cli 8.x y
    simple-plist fijan `plist ^3.x` y `plist <5.0.1` salió **high**
    en `npm audit` (recursión sin control en el parser binario,
    GHSA-rwwr-mcmf-whxp), tumbando el gate
    `npm audit --audit-level=high` de CI. `parse`/`build` mantienen
    la API en plist 5 y Node 24 carga el ESM con `require`
    (verificado: simple-plist lee/escribe y `cap --version` OK).
    Se retira cuando @capacitor/cli declare plist ^5 o se migre a
    Capacitor 9 (D-E2).
  - Overrides `htmlparser2: ^12.0.0`, `glob: ^14.0.9`,
    `minimatch: ^11.0.13` y `semver: ^7.8.6` (2026-12-22):
    `domutils <=4.0.2` salió **high** en `npm audit` (seis avisos
    de CPU/pila con documentos muy anidados, GHSA-42h4-gpjh-8xhf y
    relacionadas, sin fix en la línea 3.x) vía
    stylelint-config-standard-vue > postcss-html >
    `htmlparser2 ^9.1.0` > `domutils ^3.1.0`, tumbando el gate
    `npm audit --audit-level=high` de CI. htmlparser2 12 declara
    `domutils ^4.0.2` y el lock resuelve **domutils 4.1.2** (fuera
    del rango vulnerable); postcss-html solo usa `Parser`
    (callbacks, `startIndex`/`endIndex`, `parseComplete`) y
    `Tokenizer`, API que htmlparser2 12 mantiene (verificado:
    `npm run lint:css` en verde sobre todos los `.vue`/`.css`).
    En el mismo run, `glob` 11.1.0/13.0.7, `minimatch`
    5.1.9/10.2.6 y `semver` 6.3.1/7.8.5 salían **moderate** vía
    workbox-build (vite-plugin-pwa), js-beautify (@vue/test-utils),
    editorconfig, filelist y @babel; el arreglo que proponía npm
    era bajar vite-plugin-pwa a 1.1.0 (breaking). Los overrides
    dejan **glob 14.0.9** (> 14.0.5), **minimatch 11.0.22**
    (> 11.0.7) y **semver 7.8.6** (> 7.8.5): los consumidores
    usan `globSync`/`hasMagic` (workbox-build, js-beautify),
    `match`/`Minimatch`/`escape` (filelist, editorconfig) y
    `valid`/`satisfies` (babel, eslint-plugin-vue), estables en
    esas versiones (verificado con build de producción y lint).
    Todo es tooling de build/test: no viaja en el APK ni en la
    PWA. Se retiran cuando postcss-html declare htmlparser2 ^12
    y workbox-build/js-beautify/@babel declaren rangos ya
    parcheados de glob/minimatch/semver.
  - Lighthouse `^13.9.1` y override `qs: ^6.17.2` (2026-12-24,
    CI 51488619829): el tooling de robustez del 2026-12-23
    (dependency-cruiser, Stryker, lighthouse 12.8.2) metió
    **31 vulnerabilidades (21 moderate, 10 high)**, todas en
    devDependencies. Los 10 high venían de lighthouse 12.8.2 >
    puppeteer-core 24.43.1: `basic-ftp <=6.2.3` (GHSA-c475-qrg2-pj4r
    y relacionadas) vía @puppeteer/browsers > proxy-agent >
    pac-proxy-agent > get-uri, `extract-zip *` (GHSA-jmr9-qjv8-65gv,
    sin versión parcheada) y `zod <4.6.6` anidado en chromium-bidi;
    los moderate, de @sentry/node > @opentelemetry (GHSA-8988-4f7v-96qf
    y GHSA-qqmp-wf37-98f9) y de `qs <=6.16.0` (GHSA-q8mj-m7cp-5q26 y
    relacionadas) fijado exacto en 6.15.1 por typed-rest-client
    2.3.1, vía @stryker-mutator/core. Arreglo sin bajar el gate ni
    `audit fix --force` ciego: subir lighthouse a **13.9.1** (la
    versión que el propio audit proponía; solo se usa su CLI en
    `.github/workflows/e2e.yml`, con los mismos flags y categorías,
    y pide Node >=22.19, que el CI cumple con Node 22) — su árbol
    usa puppeteer-core 26.3.0 / @puppeteer/browsers 3.3.3 /
    chromium-bidi 157.0.8090-0 con zod 4.6.7 deduped, ya sin
    basic-ftp, extract-zip, @sentry/node ni
    @opentelemetry/core/instrumentation-* (120 paquetes menos;
    queda @opentelemetry/api 1.9.1, que no salía en el audit) — y
    override `qs ^6.17.2` (API
    parse/stringify estable en 6.x; typed-rest-client 3.x ya
    declara `qs ^6.16.1`). El override se retira cuando
    @stryker-mutator/core declare typed-rest-client 3.x. Como
    `npm audit` no corre en el sandbox (403), la limpieza se
    verifica por construcción (`npm ls` de cada paquete afectado:
    ausente o fuera del rango vulnerable) y la confirma el gate
    de CI en el siguiente run.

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

### Revisión 2026-12-15 (oleada 3)

El aviso de `npm audit` en Quality (run 49669756834) eran **9
vulnerabilidades (7 moderate, 1 high, 1 critical), todas en tooling
transitivo** — ninguna dependencia de runtime de la app:

- **Arreglado con actualización compatible** (solo `package-lock.json`):
  `cross-spawn` 7.0.6 → **7.1.2** (critical, inyección de comandos en
  Windows con archivos batch, GHSA-ghv9-86vm-4v8m y relacionadas; vía
  eslint/@capacitor/cli/workbox), `minimatch` 11.0.9/11.0.10 →
  **11.0.13**, `glob` 14.0.6 → **14.0.9**, `tar` 7.5.22 → **7.5.24**,
  y de paso el lote de tooling `eslint` 10.16 → 10.17 y
  `typescript-eslint` 8.74 → 8.76.
- **Queda, documentado sin arreglo compatible:** `glob` 11.1.0
  (workbox-build, vía vite-plugin-pwa) y 13.0.7 (js-beautify, vía
  @vue/test-utils) con `minimatch` 10.2.6/5.1.9 (moderate: DoS y
  bypass de patrones en build/tests, sobre archivos propios), y
  `tar` 7.5.24 (high: extracción de archivos, vía @capacitor/cli).
  El arreglo de glob/minimatch que propone npm es
  `npm audit fix --force`, que **baja vite-plugin-pwa a 1.1.0**
  (breaking, regresión de la PWA); el de tar es el major 8 (quita
  callbacks/streams/`sync`) y @capacitor/cli sigue fijando `^7`.
  Overrides forzados a majors que los padres no declaran serían
  exactamente lo que D-M1 manda probar en rama separada. Riesgo
  real hoy: bajo — es código de build/test en CI y en la máquina de
  desarrollo, no viaja en el APK ni en la PWA, y no procesa entrada
  de terceros. Se revisa en la próxima revisión mensual o cuando
  workbox-build/js-beautify/@capacitor/cli suban sus rangos.
- **D-M2 cumplida:** las 9 dependencias runtime que llevaban `^`
  (@capawesome/capacitor-live-update, fflate, jsqr,
  minisearch, papaparse, pinia, qrcode, vue-chartjs) quedan en
  versión exacta, la misma que ya estaba instalada. Capacitor sigue
  en `^8.x` (excepción documentada arriba).

## Constancias sin acción en el repo

- **D-P8:** 11 tecnologías (reka-ui, vue-router, vitest, chart.js /
  vue-chartjs, minisearch, @vueuse/core,
  qrcode / jsqr, vue-sonner, @lucide/vue, eslint / prettier /
  stylelint) no tienen skill propia; su revisión se hizo contra la
  documentación oficial. No requiere acción; solo se deja constancia.
- **D-M4:** vigilar `jsqr` / `qrcode` — al día y con actividad reciente
  (última modificación 2025-11-13 ambos), pero `jsqr` es librería de
  un solo autor con historial de abandono. Si algún día deja de
  recibir parches, el sustituto natural es un lector QR mantenido o
  la API `BarcodeDetector` donde esté disponible. Hoy no requiere
  acción.
