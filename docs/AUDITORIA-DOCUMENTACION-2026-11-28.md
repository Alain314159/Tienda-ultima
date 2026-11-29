# Auditoría de documentación — Tienda Pro

> **Lector:** el propietario y quien mantiene la documentación ·
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** vigente

Fecha: 2026-11-28 · Versión auditada: v6.0.0 (`package.json`) · Commit: `db56e4d`
Auditor: IA + revisión del propietario
Checklist: `research_notes/documentacion-proyectos-correcta-20261129-0112/report.md`, §4 (68 ítems, 0/1/2 con evidencia)

## Puntuación por grupo

| Grupo | Ítems | 2 | 1 | 0 | N/A | Puntos / máx |
| --- | --- | --- | --- | --- | --- | --- |
| A. Existencia, navegación y forma | 14 | 4 | 6 | 4 | 0 | 14 / 28 |
| B. README y primeros pasos | 6 | 3 | 2 | 1 | 0 | 8 / 12 |
| C. Manual de usuario | 6 | 3 | 3 | 0 | 0 | 9 / 12 |
| D. Arquitectura | 5 | 1 | 3 | 1 | 0 | 5 / 10 |
| E. Modelo de datos y offline/sync | 9 | 3 | 3 | 3 | 0 | 9 / 18 |
| F. Seguridad y privacidad | 5 | 2 | 2 | 1 | 0 | 6 / 10 |
| G. Desarrollo, tests y decisiones | 9 | 2 | 4 | 3 | 0 | 8 / 18 |
| H. Versiones y changelog | 8 | 0 | 2 | 4 | 2 | 2 / 12 |
| I. Sincronía y verificación | 6 | 0 | 3 | 3 | 0 | 3 / 12 |
| **Total** | **68** | **18** | **28** | **20** | **2** | **64 / 132** |

## Detalle por ítem (evidencia)

### A. Existencia, navegación y forma

| # | Puntos | Evidencia |
| --- | --- | --- |
| A1 | 1 | `README.md` (315 líneas) orienta y enlaza, pero es largo para ser solo la puerta: incluye desarrollo local, estructura y detalles de build. |
| A2 | 0 | No existe `LICENSE`. |
| A3 | 0 | No existe `CHANGELOG.md` en la raíz. |
| A4 | 0 | No existe `SECURITY.md` en la raíz (sí `docs/SEGURIDAD.md`). |
| A5 | 0 | No existe `CONTRIBUTING.md`. |
| A6 | 1 | `docs/README.md` enlaza casi todos los archivos, pero **no enlaza** `ACTUALIZACIONES.md` ni `MEJORAS-PENDIENTES.md`. |
| A7 | 1 | `ACTUALIZACIONES.md` y `MEJORAS-PENDIENTES.md` son huérfanos (no enlazados desde el índice). |
| A8 | 2 | No hay un único documento gigante; la doc está repartida. |
| A9 | 1 | Ningún archivo de `docs/` tiene cabecera con lector, tipo Diátaxis y `última revisión`. Solo algunos ponen la versión (6.0.0). |
| A10 | 1 | Los archivos no declaran su tipo Diátaxis; varios mezclan guía y referencia (p. ej. `DESARROLLO.md`). |
| A11 | 1 | Enlaces internos revisados a mano en esta auditoría: no se encontraron rotos en el índice; no hay comprobación automática (lychee). |
| A12 | 1 | Duplicación real: el esquema de BD y los scripts viven en `DESARROLLO.md` y se repiten en parte en `README.md` y `SINCRONIZACION.md`. |
| A13 | 0 | No hay diagramas como código (Mermaid/PlantUML) en ningún documento. |
| A14 | 2 | Todo en español; no hay restos de plantillas. |

### B. README y primeros pasos

| # | Puntos | Evidencia |
| --- | --- | --- |
| B1 | 2 | `README.md` responde qué es, por qué, cómo arrancar y adónde ir. |
| B2 | 0 | No existe `getting-started.md` como tutorial único (los pasos están repartidos entre `README.md`, `DESARROLLO.md` e `INSTALACION.md`). |
| B3 | 1 | No se pudo probar el inicio rápido desde cero en limpio en esta auditoría (los pasos existen y los comandos coinciden con `package.json`). |
| B4 | 2 | `INSTALACION.md`: PWA (Android/iPhone) y APK documentados. |
| B5 | 2 | Los scripts citados en `DESARROLLO.md` existen en `package.json` (verificado: dev, build, preview, test, lint, typecheck, smoke, functional, build:cap, apk:release). |
| B6 | 1 | `engines.node` en `package.json` (Node 22, 24 o 26); `DESARROLLO.md` no repite el requisito de Node. |

### C. Manual de usuario

| # | Puntos | Evidencia |
| --- | --- | --- |
| C1 | 2 | `MANUAL-USUARIO.md` (306 líneas) cubre los módulos visibles. |
| C2 | 1 | No verificado botón por botón contra la app en esta auditoría; el manual es de la v6.0.0 vigente. |
| C3 | 2 | `MANUAL-USUARIO.md` y `PREGUNTAS-FRECUENTES.md`: todo funciona sin internet; sync opcional. |
| C4 | 2 | `RESPALDOS.md`: autosave, exportar/importar (plano y cifrado) y restauración, paso a paso. |
| C5 | 1 | `PREGUNTAS-FRECUENTES.md` cubre el lado usuario; no hay `troubleshooting.md` separado para desarrollo. |
| C6 | 1 | No hay capturas en el manual (se describe por texto). No es un fallo: las pantallas se describen, pero no hay verificación visual. |

### D. Arquitectura

| # | Puntos | Evidencia |
| --- | --- | --- |
| D1 | 0 | No existe `architecture.md` con C4 nivel 1–2. |
| D2 | 1 | Sin diagrama; el stack y los contenedores se describen en texto en `DESARROLLO.md`. |
| D3 | 2 | `DESARROLLO.md` § Estructura de carpetas + `README.md` § Estructura: mapa de `src/` correcto. |
| D4 | 1 | El flujo de un dato se describe en partes (`SINCRONIZACION.md`, `DESARROLLO.md` § FIFO), no de punta a punta en un solo sitio. |
| D5 | 1 | Stack listado en `DESARROLLO.md` sin versiones duplicadas a mano (remite a `package.json` en parte); las versiones de Vue/Vite se escriben como «Vue 3.5», «Vite 8». |

### E. Modelo de datos y offline/sync

| # | Puntos | Evidencia |
| --- | --- | --- |
| E1 | 0 | No existe `data-model.md` como referencia canónica. |
| E2 | 0 | **P0 real:** `DESARROLLO.md` dice BD **v11, 20 tablas**; el código (`src/db.ts`, `ESQUEMAS_POR_VERSION`) es **v12, 21 tablas** (falta `turnos`, añadida en el commit `6e90839`, 2026-11-28). |
| E3 | 1 | `DESARROLLO.md` tiene historial de migraciones v1–v11, pero sin la v12. |
| E4 | 1 | `RESPALDOS.md` cubre pérdida/recuperación vía respaldo; no dice explícitamente qué pasa si se borra la BD sin respaldo (se pierde todo). |
| E5 | 2 | `SINCRONIZACION.md` + `PLAN-CUENTAS-Y-SINCRONIZACION.md`: estrategia de caché, service worker, transportes. |
| E6 | 2 | `SINCRONIZACION.md`: registro de cambios con `ts` y dispositivo, cursor, lápidas, resolución por más nuevo. |
| E7 | 1 | La app sí tiene sync (nube + WiFi); el «sync real» está descrito, pero `SINCRONIZACION.md` no declara en una frase que sin sync la app sigue 100% local. |
| E8 | 1 | Límites parcialmente documentados; no se menciona la regla de 7 días en Safari ni Background Sync (sí/no). |
| E9 | 1 | `DESARROLLO.md` no declara la regla de compatibilidad de datos (qué cambio rompe exportaciones antiguas) ni su relación con SemVer. |

### F. Seguridad y privacidad

| # | Puntos | Evidencia |
| --- | --- | --- |
| F1 | 2 | `docs/SEGURIDAD.md`: datos en el teléfono, qué sale y qué no. |
| F2 | 1 | Amenazas parcialmente: pérdida del dispositivo y borrado no se modelan explícitamente; XSS vía datos importados se menciona en `AUDITORIA-2026-11.md`. |
| F3 | 0 | No hay `SECURITY.md` en raíz: sin versiones soportadas ni canal privado de reporte. |
| F4 | 1 | `AUDITORIA-2026-11.md` revisa dependencias (`npm audit`, GHSA); no hay cadencia declarada de revisión. Sin secretos en el repo (verificado: `.env` purgado del historial 2026-11-28). |
| F5 | 1 | Permisos parcialmente: `SEGURIDAD.md` menciona permisos en general; no hay lista de permisos de la PWA. |

### G. Desarrollo, tests y decisiones

| # | Puntos | Evidencia |
| --- | --- | --- |
| G1 | 1 | `DESARROLLO.md` existe (flujo, convenciones), pero no hay instrucciones para asistentes de IA. |
| G2 | 1 | `DESARROLLO.md` § Tests: cómo ejecutar y qué cubre; no hay `testing.md` separado con checklist manual de PWA. |
| G3 | 1 | Checklist manual de PWA no existe como documento; la verificación en teléfono real está pendiente (ver `MEJORAS-PENDIENTES.md` y memoria del proyecto). |
| G4 | 1 | No hay `configuration.md`; los scripts y variables están en `DESARROLLO.md` y `.env.example`. |
| G5 | 0 | No existe `docs/decisions/` ni ADR. Las decisiones (Telegram, IPV/ONAT, offline-first, FIFO) solo están en la memoria del propietario y en notas sueltas. |
| G6 | 0 | Sin ADR, no aplica el formato (se corrige creando los ADR en Nygard). |
| G7 | 2 | No hay ADR aceptados reescritos (no existen ADR). |
| G8 | 1 | `MEJORAS-PENDIENTES.md` es el roadmap de facto (hecho/pendiente con fecha y motivo), pero su título no lo dice y contiene una nota obsoleta: menciona el `.env` trackeado como «pendiente de decisión», resuelto el 2026-11-28. |
| G9 | 1 | Sin TODO huérfanos en `src/` (verificado en `MEJORAS-PENDIENTES.md`: «cero TODO/FIXME/HACK reales en `src/`»); en docs, `PLAN-MIGRACION.md` conserva TODOs históricos de octubre 2026, documento marcado como histórico. |

### H. Versiones y changelog

| # | Puntos | Evidencia |
| --- | --- | --- |
| H1 | 0 | No hay `CHANGELOG.md`. |
| H2 | 0 | Sin changelog y sin etiquetas Git (`git tag` vacío); la versión de `package.json` (6.0.0) no tiene entrada que la respalde. |
| H3 | 1 | Sin changelog; el log de commits existe y es legible, pero no es un changelog curado. |
| H4 | 0 | No se declara SemVer en ningún documento. |
| H5 | 1 | Los cambios que rompen datos (DB v12 añade tabla, compatible) no están marcados en ningún changelog. |
| H6 | N/A | No hay versiones retiradas conocidas. |
| H7 | 1 | La versión 6.0.0 se repite a mano en `README.md`, `docs/README.md`, `DESARROLLO.md`, `MANUAL-USUARIO.md` e `INSTALACION.md`: hoy coincide con `package.json`, pero es contenido frágil. |
| H8 | 0 | No hay etiquetas Git ni GitHub Releases. |

### I. Sincronía y verificación

| # | Puntos | Evidencia |
| --- | --- | --- |
| I1 | 1 | La regla «mismo cambio» no está escrita en ningún documento; en la práctica, los últimos cambios de funciones (turnos, modo empleado, icono) **no** actualizaron su doc: `DESARROLLO.md` quedó en v11/20 tablas. |
| I2 | 1 | Muestreo de 10 afirmaciones: 9/10 correctas. La incorrecta es E2 (BD v11/20 tablas vs v12/21). Las otras 9 verificadas: scripts en `package.json`, rutas `src/db.ts`, `src/sync/ota.ts`, tabla `sync_registros`, PIN PBKDF2, AES-256-GCM, `turnos` en sync, demo URL, versión 6.0.0. |
| I3 | 0 | No hay comprobación de enlaces ni de Markdown en CI (`.github/workflows/` no menciona lychee ni markdownlint). |
| I4 | 0 | Ninguna página crítica tiene `última revisión` con fecha. |
| I5 | 0 | No hay tests que comprueben docs (rutas citadas, scripts, esquema). Existe `tests/db-esquema.test.js` que verifica el esquema contra sí mismo, pero no contra la documentación. |
| I6 | 0 | Sin fecha de auditoría anotada (esta auditoría es la primera). |

## Hallazgos (ordenados por severidad)

| # | Sev. | Ítem | Qué falta / qué está mal | Acción (en esta iteración) |
| --- | --- | --- | --- | --- |
| 1 | P0 | E2 | `DESARROLLO.md` dice BD v11/20 tablas; el código es v12/21 tablas (`turnos`) | Corregido: `DESARROLLO.md` a v12/21 tablas + `docs/MODELO-DATOS.md` canónico |
| 2 | P0 | A3/H1 | Sin `CHANGELOG.md` | Creado `CHANGELOG.md` (Keep a Changelog, `[Unreleased]`, entrada 6.0.0) |
| 3 | P0 | A2 | Sin `LICENSE` | Creado `LICENSE` (MIT — **confirmar con el propietario**). El 2026-11-28 el propietario decidió licencia propietaria: `LICENSE` cambiado a todos los derechos reservados (uso solo con su aprobación por escrito). |
| 4 | P0 | A4/F3 | Sin `SECURITY.md` en raíz | Creado `SECURITY.md` |
| 5 | P0 | A5/G1 | Sin `CONTRIBUTING.md` (regla «mismo cambio», plantilla de encargo a la IA) | Creado `CONTRIBUTING.md` |
| 6 | P0 | G5/G6 | Sin `docs/decisions/` ni ADR | Creados `docs/decisions/` + 6 ADR (Nygard) |
| 7 | P0 | E1 | Sin `data-model.md` canónico | Creado `docs/MODELO-DATOS.md` (verificado contra `src/db.ts`) |
| 8 | P0 | D1 | Sin `architecture.md` C4 1–2 | Creado `docs/ARQUITECTURA.md` (Mermaid) |
| 9 | P0 | B2 | Sin `getting-started.md` | Creado `docs/COMO-EMPEZAR.md` |
| 10 | P1 | A6/A7 | `ACTUALIZACIONES.md` y `MEJORAS-PENDIENTES.md` huérfanos | Enlazados en `docs/README.md` |
| 11 | P1 | A9/I4 | Sin cabeceras (lector, tipo, última revisión) | Añadidas a los archivos creados/tocados; el resto queda pendiente |
| 12 | P1 | G8 | `MEJORAS-PENDIENTES.md` con nota obsoleta del `.env` | Nota añadida: resuelto 2026-11-28 |
| 13 | P1 | H8 | Sin etiquetas Git ni Releases | **No corregido:** etiquetar `v6.0.0` requiere decisión del propietario |
| 14 | P1 | I3/I5 | Sin CI de docs ni tests de sincronía docs↔código | **No corregido:** añadir workflow/test es cambio de CI/código, fuera de esta iteración de solo-docs |
| 15 | P2 | A1 | `README.md` raíz largo (315 líneas) | No recortado en esta iteración (no reescribir de golpe) |
| 16 | P2 | G4/G2 | Sin `configuration.md` ni `testing.md` separados | Parcialmente cubiertos en `DESARROLLO.md`; no duplicar |

## Verificación ejecutada

- [x] 10 afirmaciones muestreadas contra el código: 9/10 (falla E2, corregida)
- [ ] Inicio rápido desde cero en limpio: no ejecutado (pendiente, ver `docs/COMO-EMPEZAR.md`)
- [ ] lychee / markdownlint: no instalados (pendiente, ítem 14)
- [x] Páginas críticas revisadas en esta auditoría: `DESARROLLO.md`, `MANUAL-USUARIO.md`, `SINCRONIZACION.md`, `SEGURIDAD.md`

## Decisión

- [ ] Apto — quedan P1 abiertos (ítems 13 y 14, con responsable y fecha por decidir)
- [x] No apto antes de esta iteración — iteración de documentación ejecutada en este mismo commit; próxima auditoría: en la próxima release MINOR/MAJOR o como máximo en 3 meses
