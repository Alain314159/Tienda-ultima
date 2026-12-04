# Pruebas — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** vigente

## Suites

| Suite | Comando | Qué cubre |
| --- | --- | --- |
| Vitest (unitarios + montaje) | `npm test` | Base de datos, FIFO, cuadre, cobro, cierres, gastos, backup, importación, sync (motor, enlace, nube), insights y montaje de vistas. Con cobertura y umbrales: `npm run test:coverage` (la CI usa `--maxWorkers=2`; ver `quality.yml`). |
| Smoke (Playwright) | `npm run smoke:local` | La app arranca y las vistas principales cargan, contra el preview local. |
| Funcional (Playwright) | `npm run functional:local` | Flujos completos en Chromium real (ventas, compras, cuadre…). |
| Todo | `npm run test:all` | Vitest + smoke + funcional. |
| Sync WiFi real | `npm run test:enlace` | Abre el canal WebRTC entre dos páginas. En una VM el canal no abre (ICE queda en `checking`); solo se valida con dos teléfonos reales en la misma red. |

## Calidad

- `npm run lint` (ESLint, cero advertencias), `npm run lint:css` (Stylelint), `npm run typecheck` (`vue-tsc`, 0 errores), `npm run format:check` (Prettier). La CI (`quality.yml`) corre lint + typecheck + tests con cobertura + build.
- **Test de sincronía docs ↔ código:** `tests/docs-sync.test.js` comprueba que las rutas citadas existen, que la versión y las tablas de `MODELO-DATOS.md` coinciden con `src/db.ts`, que la versión de `package.json` coincide con `CHANGELOG.md` y que los scripts citados en `COMO-EMPEZAR.md` existen. Si cambia el código sin tocar la doc, este test falla.
- **CI de docs:** `.github/workflows/docs.yml` comprueba enlaces internos, cabeceras y archivos huérfanos (`scripts/check-docs.mjs`) y el formato Markdown (`markdownlint-cli2`).

## Checklist manual de PWA (en el teléfono real)

Ejecutar en cada versión, con la app instalada desde el APK o la demo:

1. **Instalar:** la app se instala y abre en modo standalone (sin barra del navegador).
2. **Modo avión:** con el avión activado, la app abre y se puede vender, comprar y hacer el cuadre; los datos se guardan en local.
3. **Recargar:** tras recargar en modo avión, los datos siguen ahí (IndexedDB).
4. **Actualizar (PWA):** con internet, al recargar llega la última versión publicada (service worker). El APK no se actualiza solo: se reinstala desde GitHub Releases.
5. **Exportar/importar:** exportar un respaldo (plano y cifrado) y restaurarlo en el mismo teléfono; los totales coinciden.
6. **Sync:** abrir un turno en un teléfono y verlo en el otro (nube y WiFi).

> **Pendiente:** la pasada completa de esta checklist en un teléfono real está pendiente (ver `MEJORAS-PENDIENTES.md`). La verificación automática (Vitest + Playwright) no la sustituye.
