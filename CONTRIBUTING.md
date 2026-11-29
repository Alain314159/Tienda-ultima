# Cómo se trabaja aquí — Tienda Pro

> **Lector:** el propietario (Alain) y sus asistentes de IA.
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28

Este proyecto lo mantiene una sola persona, que no programa, construyendo
con asistentes de IA. Este archivo regula **al propietario y a sus
asistentes**, no a colaboradores externos.

## La regla de «terminado»

Ningún cambio se considera terminado sin:

1. Código + tests en verde (`npm run lint`, `npm run typecheck`,
   `npm test`, `npm run build`).
2. **Documentación actualizada en el mismo cambio** (ver la tabla de
   abajo) y entrada en `CHANGELOG.md` (`[Unreleased]`).
3. Si no hace falta actualizar docs, se escribe **por qué** en una línea
   (en el mensaje del commit o en el resumen del cambio).

**Nunca** se deja «actualizar la documentación» para después sin fecha:
si no se puede hacer en el momento, se crea un ítem en
`docs/MEJORAS-PENDIENTES.md` con fecha.

## Qué debe hacer el asistente en cada cambio

1. Leer `docs/README.md` y los archivos de docs afectados **antes** de
   tocar código.
2. Listar los archivos de docs que toca y por qué.
3. No inventar funciones, rutas ni comandos: verificarlos en el código.
4. Si toma una decisión arquitectónica, crear el ADR correspondiente en
   `docs/decisions/` (nunca reescribir uno aceptado: se sustituye con
   un ADR nuevo).
5. Ejecutar lint, typecheck, tests y build; y comprobar los enlaces de
   los documentos que tocó.
6. Actualizar `CHANGELOG.md` (`[Unreleased]`).

## Qué NO debe hacer el asistente

- Reescribir un ADR aceptado (superseder, ver `docs/decisions/README.md`).
- Borrar contenido sin decirlo.
- Duplicar un dato que ya tiene fuente única (la versión vive solo en
  `package.json`; el esquema de BD, solo en `docs/MODELO-DATOS.md`).
- Afirmar que algo funciona sin haberlo ejecutado; si no puede
  verificarlo, lo marca como «por verificar», no como hecho.
- Editar entradas publicadas de `CHANGELOG.md`: si algo cambió, se añade
  una entrada nueva.

## Qué cambio toca qué documentación

| Tipo de cambio | Docs que hay que revisar |
| --- | --- |
| Función visible / pantalla nueva o cambiada | `docs/MANUAL-USUARIO.md`, `README.md` (si afecta al resumen) |
| Opción de configuración / script npm / variable de entorno | `docs/DESARROLLO.md`, `README.md` (inicio rápido si aplica) |
| Esquema IndexedDB (tabla, campo, índice, versión) | `docs/MODELO-DATOS.md` (+ migración), `docs/SINCRONIZACION.md` si afecta al sync |
| Estrategia offline / caché / service worker | `docs/SINCRONIZACION.md`, `docs/ARQUITECTURA.md`, ADR si es decisión nueva |
| Seguridad / privacidad / permisos | `docs/SEGURIDAD.md`, `SECURITY.md` (versiones afectadas) |
| Flujo de desarrollo / tests / build | `docs/DESARROLLO.md`, `CONTRIBUTING.md` |
| Decisión arquitectónica | Nuevo ADR en `docs/decisions/` |
| Corrección de bug visible | `CHANGELOG.md` (`Fixed`), `docs/PREGUNTAS-FRECUENTES.md` si el usuario puede encontrárselo |
| Cambio interno sin efecto visible | Solo `CHANGELOG.md` si es notable; si no, justificar «sin cambio de docs porque…» |

## Flujo de release

1. Los cambios van a `main` con su entrada en `CHANGELOG.md`
   (`[Unreleased]`).
2. Al publicar una versión: mover `[Unreleased]` a una sección nueva
   `## [X.Y.Z] - AAAA-MM-DD`, subir la versión en `package.json`
   (SemVer: MAJOR si rompe datos/exportaciones antiguas, MINOR si añade
   funciones compatibles, PATCH si corrige bugs) y etiquetar en Git
   (`git tag vX.Y.Z`).
3. El workflow `deploy.yml` publica en GitHub Pages y construye el APK
   firmado. La versión de la app es la de `package.json`: ningún `.md`
   debe repetir un número de versión distinto.

## Revisión por el propietario

Antes de aceptar un cambio, el propietario relee el diff de docs:
¿la frase describe lo que el código hace ahora? ¿Los comandos, rutas y
nombres existen? ¿Falta la entrada de changelog?
