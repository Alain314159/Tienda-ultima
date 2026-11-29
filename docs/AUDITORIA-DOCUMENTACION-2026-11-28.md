# Auditoría de documentación — Tienda Pro

Fecha: 2026-11-28 · Versión auditada: v6.0.0 (`package.json`) · Commit: `cdb6aed`
Auditor: IA + revisión del propietario
Checklist: `research_notes/documentacion-proyectos-correcta-20261129-0112/report.md`, §4 (68 ítems, 0/1/2 con evidencia)

> **Lector:** el propietario y quien mantiene la documentación.
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** vigente

Segunda auditoría. La primera (2026-11-28, commit `db56e4d`) dio
64/132. Esta iteración cerró los P0/P1 pendientes: etiqueta y Release
v6.0.0, CI de docs, test de sincronía docs-código, README corto,
`CONFIGURACION.md`, `PRUEBAS.md` y `SOLUCION-PROBLEMAS.md`, y cabeceras
en todos los archivos de `docs/`.

## Puntuación por grupo

| Grupo | Ítems | 2 | 1 | 0 | N/A | Puntos / máx |
| --- | --- | --- | --- | --- | --- | --- |
| A. Existencia, navegación y forma | 14 | 12 | 2 | 0 | 0 | 26 / 28 |
| B. README y primeros pasos | 6 | 5 | 1 | 0 | 0 | 11 / 12 |
| C. Manual de usuario | 6 | 3 | 3 | 0 | 0 | 9 / 12 |
| D. Arquitectura | 5 | 4 | 1 | 0 | 0 | 9 / 10 |
| E. Modelo de datos y offline/sync | 9 | 8 | 1 | 0 | 0 | 17 / 18 |
| F. Seguridad y privacidad | 5 | 4 | 1 | 0 | 0 | 9 / 10 |
| G. Desarrollo, tests y decisiones | 9 | 7 | 2 | 0 | 0 | 16 / 18 |
| H. Versiones y changelog | 8 | 7 | 0 | 0 | 1 | 14 / 14 |
| I. Sincronía y verificación | 6 | 6 | 0 | 0 | 0 | 12 / 12 |
| **Total** | **68** | **56** | **11** | **0** | **1** | **123 / 134** |

> Nota sobre el máximo: la primera auditoría contaba H con máximo 12
> (dos ítems N/A); aquí solo H6 es N/A, así que H tiene máximo 14 y el
> total máximo es 134 en vez de 132.

## Detalle por ítem (evidencia)

### A. Existencia, navegación y forma

| # | Puntos | Evidencia |
| --- | --- | --- |
| A1 | 2 | `README.md` (92 líneas) orienta y enlaza; el detalle vive en `docs/`. |
| A2 | 2 | `LICENSE` propietaria (todos los derechos reservados; uso solo con aprobación por escrito del autor), commit `d6c654e`. |
| A3 | 2 | `CHANGELOG.md` en la raíz (Keep a Changelog, `[Unreleased]` arriba). |
| A4 | 2 | `SECURITY.md` en la raíz (versiones soportadas, canal privado). |
| A5 | 2 | `CONTRIBUTING.md` adaptado a solo + IA (regla «mismo cambio», plantilla de encargo a la IA, tabla cambio→docs). |
| A6 | 2 | `docs/README.md` enlaza a todos los archivos de `docs/` (lo comprueba `scripts/check-docs.mjs`). |
| A7 | 2 | Sin huérfanos (lo comprueba `scripts/check-docs.mjs`, en verde). |
| A8 | 2 | No hay un único documento gigante; la doc está repartida (el archivo más largo, `MEJORAS-PENDIENTES.md`, es de un solo tema). |
| A9 | 2 | Todos los archivos de `docs/` tienen cabecera (lector, tipo Diátaxis, `última revisión`); lo comprueba `scripts/check-docs.mjs`. |
| A10 | 1 | Casi todos tienen un solo tipo; `SINCRONIZACION.md` (guía) conserva una sección de referencia («Módulo en código»). P2. |
| A11 | 2 | Sin enlaces rotos: `scripts/check-docs.mjs` en verde (30 archivos en `docs/`, 4 en raíz) y CI de docs en verde (run 46216398330). |
| A12 | 1 | Sin duplicación de datos salvo las versiones del stack escritas a mano en `DESARROLLO.md` («Vue 3.5», «Vite 8»); el esquema, los scripts y los tests ya no se duplican (canónicos en `MODELO-DATOS.md`, `CONFIGURACION.md`, `PRUEBAS.md`). P2. |
| A13 | 2 | Diagramas Mermaid en `ARQUITECTURA.md` (C4 niveles 1–2). |
| A14 | 2 | Todo en español; sin restos de plantillas. |

### B. README y primeros pasos

| # | Puntos | Evidencia |
| --- | --- | --- |
| B1 | 2 | `README.md` responde qué es, por qué, cómo llegar a «funciona», adónde ir después. |
| B2 | 2 | `docs/COMO-EMPEZAR.md`: tutorial completo (requisitos, clone, install, dev, build, preview). |
| B3 | 2 | **Prueba real en limpio (esta auditoría):** worktree del commit `cdb6aed`, `npm ci`, `npm run build`, `node scripts/check-docs.mjs` y `tests/docs-sync.test.js` en verde, preview sirviendo HTTP 200 en `/Tienda-ultima/`. |
| B4 | 1 | `INSTALACION.md`: PWA (Android/iPhone) y APK documentados; la instalación en un teléfono real no se probó en esta auditoría. |
| B5 | 2 | Los scripts citados en `COMO-EMPEZAR.md` existen en `package.json` (lo comprueba `tests/docs-sync.test.js`). |
| B6 | 2 | Requisitos correctos y vigentes: Node 22/24/26 y Chrome/Edge en `COMO-EMPEZAR.md`, igual que `engines` en `package.json`. |

### C. Manual de usuario

| # | Puntos | Evidencia |
| --- | --- | --- |
| C1 | 2 | `MANUAL-USUARIO.md` (306 líneas) cubre los módulos visibles. |
| C2 | 1 | No verificado botón por botón contra la app en esta auditoría; las rutas y vistas sí están verificadas por `tests/docs-sync.test.js`. |
| C3 | 2 | `MANUAL-USUARIO.md` y `PREGUNTAS-FRECUENTES.md`: todo funciona sin internet; sync opcional. |
| C4 | 1 | `RESPALDOS.md`: autosave, exportar/importar (plano y cifrado) y restauración, paso a paso; la restauración no se ejecutó en esta auditoría. |
| C5 | 2 | `docs/SOLUCION-PROBLEMAS.md` (nuevo): síntoma → causa → arreglo por área, con enlaces a `PREGUNTAS-FRECUENTES.md`. |
| C6 | 1 | No hay capturas en el manual (se describe por texto). No es un fallo: las pantallas se describen, pero no hay verificación visual. |

### D. Arquitectura

| # | Puntos | Evidencia |
| --- | --- | --- |
| D1 | 2 | `ARQUITECTURA.md` con C4 nivel 1 (contexto) y nivel 2 (contenedores). |
| D2 | 2 | Diagramas Mermaid vigentes: contenedores y tecnologías coinciden con el código (Vue 3.5, Vite 8, Dexie v12, Supabase, WebRTC, OTA). |
| D3 | 2 | `ARQUITECTURA.md` § Estructura de `src/` + `DESARROLLO.md` § Estructura de carpetas: mapa correcto (8 vistas verificadas por `tests/docs-sync.test.js`). |
| D4 | 2 | `ARQUITECTURA.md` § Flujo de un dato, de punta a punta (entrada → guardado → lectura → sync → export). |
| D5 | 1 | Stack listado en `DESARROLLO.md` con versiones escritas a mano («Vue 3.5», «Vite 8»); `package.json` es la fuente de verdad pero las versiones se repiten en prosa. P2 (mismo motivo que A12). |

### E. Modelo de datos y offline/sync

| # | Puntos | Evidencia |
| --- | --- | --- |
| E1 | 2 | `MODELO-DATOS.md`: por tabla, clave e índices, contenido. |
| E2 | 2 | El esquema documentado coincide con `src/db.ts` (`ESQUEMAS_POR_VERSION`); lo comprueba `tests/docs-sync.test.js` (v12, 21 tablas; `tgQueue: null` es el marcador de borrado, no una tabla). |
| E3 | 2 | `MODELO-DATOS.md`: versión vigente 12 y tabla de migraciones v1–v12. |
| E4 | 2 | `MODELO-DATOS.md` § Qué pasa si se borra la base de datos (se pierde todo sin respaldo; con respaldo se restaura). |
| E5 | 2 | `SINCRONIZACION.md` § Límites: Service Worker guarda la app (JS, CSS, HTML, iconos) y las fuentes de Google (`CacheFirst`); los datos nunca van en la caché, viven en IndexedDB. |
| E6 | 1 | `SINCRONIZACION.md`: registro de cambios con cursor `++id`, `ts` y dispositivo, resolución por más nuevo. Sin UUID ni `idempotencyKey` por diseño (la identidad es `(tabla, registroId)` y el orden lo da el cursor); los reintentos no están documentados. |
| E7 | 2 | `SINCRONIZACION.md` declara explícitamente: sin sync la app sigue al 100% con los datos locales. |
| E8 | 2 | `SINCRONIZACION.md` § Límites: sin Background Sync ni Periodic Sync, almacenamiento persistente (`navigator.storage.persist`), regla de 7 días en Safari. |
| E9 | 2 | `MODELO-DATOS.md`: regla de compatibilidad (añadir tabla/índice es MINOR; romper la lectura de exportaciones antiguas es MAYOR y va a `CHANGELOG.md`). |

### F. Seguridad y privacidad

| # | Puntos | Evidencia |
| --- | --- | --- |
| F1 | 2 | `docs/SEGURIDAD.md`: datos en el teléfono, qué sale y qué no. |
| F2 | 2 | `docs/SEGURIDAD.md` § Modelo de amenazas (pérdida del teléfono, borrado, respaldo malicioso, XSS; verificado: ningún `v-html` con datos del usuario en `src/`). |
| F3 | 2 | `SECURITY.md` en raíz: versiones soportadas (6.0.0) y canal privado (GitHub Security Advisories, correo del propietario). |
| F4 | 1 | `AUDITORIA-2026-11.md` revisa dependencias (`npm audit`, GHSA); no hay cadencia declarada de revisión. Sin secretos en el repo (verificado: `.env` purgado del historial 2026-11-28). |
| F5 | 2 | `SEGURIDAD.md` § Permisos (cámara, notificaciones, archivos, internet) + almacenamiento persistente. |

### G. Desarrollo, tests y decisiones

| # | Puntos | Evidencia |
| --- | --- | --- |
| G1 | 2 | `DESARROLLO.md` (flujo, convenciones) + `CONTRIBUTING.md` (instrucciones para asistentes de IA). |
| G2 | 2 | `docs/PRUEBAS.md` (nuevo): cómo ejecutar tests/lint/build y qué cubre cada suite. |
| G3 | 1 | `docs/PRUEBAS.md` § Checklist manual de PWA existe, pero no se ha ejecutado en un teléfono real en la versión vigente. |
| G4 | 2 | `docs/CONFIGURACION.md` (nuevo): scripts, variables de entorno, manifiesto PWA y Capacitor, sin duplicar `package.json`. |
| G5 | 2 | `docs/decisions/` con índice y 6 ADR (stack, offline, base de datos, sync, Telegram, IPV/ONAT). |
| G6 | 2 | Cada ADR: una decisión por archivo, numeración sin reutilizar, estado arriba, formato Nygard. |
| G7 | 2 | Ningún ADR aceptado ha sido reescrito (los cambios usan un ADR nuevo; la licencia cambió por decisión del propietario, registrada en `CHANGELOG.md`, no en un ADR). |
| G8 | 1 | Sin `roadmap.md` dedicado; `MEJORAS-PENDIENTES.md` es el roadmap de facto (hecho/pendiente con fecha y motivo). |
| G9 | 2 | Sin TODO/FIXME huérfanos en `src/` (verificado por grep: solo la palabra española «TODOS»); los TODOs de `PLAN-MIGRACION.md` son históricos, con fecha (2026-10-14) y en un documento marcado como histórico. |

### H. Versiones y changelog

| # | Puntos | Evidencia |
| --- | --- | --- |
| H1 | 2 | `CHANGELOG.md` sigue Keep a Changelog: `[Unreleased]` arriba, versión más reciente primero, fecha ISO por versión, tipos Added/Changed. |
| H2 | 2 | Entrada para la versión publicada (`[6.0.0] - 2026-11-25`) y la versión de `package.json` (6.0.0) coincide; lo comprueba `tests/docs-sync.test.js`. |
| H3 | 2 | El changelog es curado (para humanos), no un volcado del log de commits. |
| H4 | 2 | Se declara SemVer en `CHANGELOG.md` (enlace a https://semver.org/). |
| H5 | 2 | El cambio de datos (DB v12, tabla `turnos`, compatible) está marcado en `CHANGELOG.md`; no hay cambios que rompan datos. |
| H6 | N/A | No hay versiones retiradas conocidas. |
| H7 | 2 | Ningún `.md` repite un número de versión distinto o desactualizado (todos dicen 6.0.0); lo comprueba `tests/docs-sync.test.js` contra `package.json` y `CHANGELOG.md`. |
| H8 | 2 | Etiqueta Git `v6.0.0` (commit `d6c654e`, anotada) y GitHub Release https://github.com/Alain314159/Tienda-ultima/releases/tag/v6.0.0 (notas = entrada 6.0.0 de `CHANGELOG.md`). |

### I. Sincronía y verificación

| # | Puntos | Evidencia |
| --- | --- | --- |
| I1 | 2 | Regla «mismo cambio» escrita en `CONTRIBUTING.md` y cumplida: los últimos cambios de docs (auditoría, licencia, esta iteración) llevaron su doc y su entrada en `CHANGELOG.md` en el mismo commit. |
| I2 | 2 | Muestreo de 10 afirmaciones verificadas contra el código: 10/10 tras corregir 2 (ver «Verificación ejecutada»). |
| I3 | 2 | CI de docs en verde (workflow `Docs`, run 46216398330, commit `cdb6aed`): `scripts/check-docs.mjs` (enlaces, cabeceras, huérfanos) + `markdownlint-cli2` (0 issues en 34 archivos). |
| I4 | 2 | Páginas críticas con `última revisión` 2026-11-28 (vigente, ≤90 días). |
| I5 | 2 | `tests/docs-sync.test.js` (4/4 en verde): rutas, esquema IndexedDB, versión vs CHANGELOG, scripts. |
| I6 | 2 | Fecha de la última auditoría anotada en `docs/README.md` (2026-11-28). |

## Hallazgos de esta iteración

| # | Sev. | Ítem | Qué se hizo |
| --- | --- | --- | --- |
| 1 | P0 | H8 | Etiqueta `v6.0.0` creada y pusheada; GitHub Release creado con las notas de `CHANGELOG.md`. |
| 2 | P0 | I3 | Workflow `.github/workflows/docs.yml` (check-docs + markdownlint), en verde en CI. |
| 3 | P0 | I5 | `tests/docs-sync.test.js` (4/4); la suite completa pasa en CI (run 46216398413, `Tests, Build & Deploy` en verde). |
| 4 | P0 | E2 (nuevo) | `SEGURIDAD.md` decía 15 tablas sincronizables; son 16 (faltaba `turnos`). Corregido. |
| 5 | P0 | A12 (nuevo) | `DESARROLLO.md` decía BD «versiones 1-10» en el árbol; es 1–12. Corregido. |
| 6 | P1 | A1 | `README.md` de 315 a 92 líneas (puerta de entrada; el detalle ya vivía en `docs/`). |
| 7 | P1 | G4/G2 | Creados `docs/CONFIGURACION.md` y `docs/PRUEBAS.md` (con checklist manual de PWA). |
| 8 | P1 | C5 | Creado `docs/SOLUCION-PROBLEMAS.md` (síntoma → causa → arreglo). |
| 9 | P1 | A9/I4 | Cabeceras (lector, tipo, última revisión) en todos los archivos de `docs/`, incluidos los históricos (con su fecha real) y los ADR. |
| 10 | P1 | A12 | `DESARROLLO.md` ya no duplica el esquema (canónico en `MODELO-DATOS.md`), los scripts (en `CONFIGURACION.md`) ni los tests (en `PRUEBAS.md`); rutas y stores movidos a `ARQUITECTURA.md`, módulo de sync a `SINCRONIZACION.md`. |
| 11 | P1 | F2/F5/E8 | `SEGURIDAD.md`: modelo de amenazas y almacenamiento persistente. `SINCRONIZACION.md`: límites (sin Background Sync, regla 7 días en Safari) y módulo en código. |

## Lo que queda sin llegar al máximo (11 ítems en 1)

| Ítem | Por qué no llega a 2 | Qué falta para llegar |
| --- | --- | --- |
| A10 | `SINCRONIZACION.md` mezcla guía y referencia («Módulo en código») | Sacar esa tabla a un documento de referencia o a `ARQUITECTURA.md`. P2. |
| A12/D5 | Versiones del stack escritas a mano en `DESARROLLO.md` | Quitar los números de la prosa y remitir solo a `package.json` (empeora la lectura; P2). |
| B4 | Instalación en teléfono real no probada en esta auditoría | Instalar la PWA/APK en un teléfono y anotar el resultado. |
| C2 | Manual no verificado botón por botón | Recorrido de cada pantalla contra el manual en la app real. |
| C4 | Restauración de respaldo no ejecutada en esta auditoría | Exportar y restaurar un respaldo en un teléfono real. |
| C6 | Sin capturas en el manual | Capturas vigentes de cada pantalla (la app cambia a menudo; es P2). |
| E6 | Sin UUID/`idempotencyKey` por diseño; reintentos no documentados | Documentar la política de reintentos del motor de sync (o declarar que no reintenta). |
| F4 | Sin cadencia declarada de revisión de dependencias | Fijar cada cuánto se revisan (`npm audit` / `npm outdated`). |
| G3 | Checklist manual de PWA no ejecutada en teléfono real | Ejecutar los 6 pasos de `PRUEBAS.md` en un teléfono con la v6.0.0. |
| G8 | Sin `roadmap.md` dedicado | Renombrar o extraer el roadmap de `MEJORAS-PENDIENTES.md`. |

La mayoría de lo que queda (B4, C2, C4, G3) necesita un **teléfono real**; no se puede cerrar desde este entorno. Nada de lo que queda induce a error: son verificaciones pendientes, no datos incorrectos.

## Verificación ejecutada

- [x] 10 afirmaciones muestreadas contra el código: **10/10** tras corregir 2. Verificadas: 8 rutas y sus vistas (`src/router/index.ts`, `src/views/`); BD v12 con 21 tablas (`ESQUEMAS_POR_VERSION`; `tgQueue: null` es el marcador de borrado, no una tabla); 16 tablas sincronizables (`TABLAS_SINCRONIZABLES`, incluye `turnos`); PIN PBKDF2-SHA256 600k iteraciones; respaldos AES-256-GCM; demo `https://alain314159.github.io/Tienda-ultima/`; versión 6.0.0; sin Background Sync en el código; almacenamiento persistente pedido en `src/composables/useStorageInfo.ts`; OTA con `updates.json` y `VITE_APP_BUILD`. Corregidas en el muestreo: `SEGURIDAD.md` (15 → 16 tablas) y `DESARROLLO.md` (versiones 1-10 → 1–12).
- [x] Inicio rápido desde cero en limpio (B3): worktree del commit `cdb6aed`, `npm ci`, `npm run build`, `node scripts/check-docs.mjs`, `tests/docs-sync.test.js` y preview con HTTP 200 en `/Tienda-ultima/`. (Nota: `npm ci` falla en `/tmp` por EPERM del entorno; se hizo en un worktree dentro del workspace y se borró después.)
- [x] markdownlint: 0 issues en 34 archivos (`README.md`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/**/*.md`).
- [x] `scripts/check-docs.mjs`: OK (30 archivos en `docs/`, 4 en raíz).
- [x] `tests/docs-sync.test.js`: 4/4 en verde.
- [x] Suite Vitest completa: en verde en CI (run 46216398413). En local, la pasada con cobertura da 1052/1054: los 2 fallos son EPERM al escribir los archivos de cobertura (`coverage/.tmp/`, restricción del entorno, no fallos de tests).
- [x] CI: workflow `Docs` en verde (run 46216398330) y `Tests, Build & Deploy` en verde (run 46216398413), ambos en el commit `cdb6aed`.
- [x] Páginas críticas revisadas en esta auditoría: `DESARROLLO.md`, `MANUAL-USUARIO.md`, `SINCRONIZACION.md`, `SEGURIDAD.md`, `ARQUITECTURA.md`, `MODELO-DATOS.md`.

## Decisión

- [x] Apto — ningún P0 abierto; ningún ítem `*` en 0. Quedan 11 ítems en 1 (ver tabla), casi todos pendientes de un teléfono real; próxima auditoría: en la próxima release MINOR/MAJOR o como máximo en 3 meses.
