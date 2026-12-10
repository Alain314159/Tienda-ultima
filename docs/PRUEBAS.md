# Pruebas — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-09 (prueba en dos pestañas 2026-12-09: dos pestañas no sirven como jefe + empleado; aviso de pérdida falso y cola local) · **Estado:** vigente

## Suites

| Suite                        | Comando                    | Qué cubre                                                                                                                                                                                                                              |
| ---------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vitest (unitarios + montaje) | `npm test`                 | Base de datos, FIFO, cuadre, cobro, cierres, gastos, backup, importación, sync (motor, enlace, nube), insights y montaje de vistas. Con cobertura y umbrales: `npm run test:coverage` (la CI usa `--maxWorkers=2`; ver `quality.yml`). |
| Smoke (Playwright)           | `npm run smoke:local`      | La app arranca y las vistas principales cargan, contra el preview local.                                                                                                                                                               |
| Funcional (Playwright)       | `npm run functional:local` | Flujos completos en Chromium real (ventas, compras, cuadre…).                                                                                                                                                                          |
| Todo                         | `npm run test:all`         | Vitest + smoke + funcional.                                                                                                                                                                                                            |
| Sync WiFi real               | `npm run test:enlace`      | Abre el canal WebRTC entre dos páginas. En una VM el canal no abre (ICE queda en `checking`); solo se valida con dos teléfonos reales en la misma red.                                                                                 |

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

## Checklist A13: dos teléfonos reales (jefe + empleado)

**PENDIENTE** — hacen falta dos Android con la app instalada (APK) y Alain para hacerlo: desde la VM no se puede (el websocket de Realtime no conecta y el canal WebRTC local no abre en este entorno). No se afirma que el flujo completo funcione en vivo hasta pasarla.

Preparación: el jefe con cuenta (Google) y tienda creada; un producto con stock (p. ej. Café, 2 unidades, $100); el empleado creado en Equipo con usuario y contraseña.

1. **Jefe entra con Google** («Nube y cuenta» → «Entrar con Google») y **crea su tienda** («Crear mi tienda»).
2. **Jefe crea al empleado** (Equipo → nombre + PIN + usuario + contraseña) y le dice el usuario y la contraseña en persona.
3. **Empleado entra directo** («Nube y cuenta» → «Entrar como empleado», usuario + contraseña, con internet): abre su sesión y queda en solo ventas.
4. **Empleado vende offline:** sin internet, vende 1 Café en efectivo; la venta queda con su nombre como vendedor y aparece en «mis ventas del día».
5. **Empleado cobra un abono:** vende 1 Café fiado y luego cobra un abono; el abono lleva su nombre como cobrador.
6. **Sync por nube:** con internet en los dos, la venta del empleado llega al jefe (Ventas y «La tienda ahora mismo»).
7. **Tiempo real:** con los dos en la app, el empleado vende y el jefe lo ve en «La tienda ahora mismo» sin tocar nada.
8. **Emparejamiento WiFi offline:** sin internet en ninguno, el empleado se une por WiFi («Compartir por WiFi» → «Me uno como empleado» con el código) y sus ventas llegan al teléfono del jefe por la red local.
9. **Aviso y bloqueo:** el jefe envía un aviso («Cierra a las 6») y el empleado lo ve en Ventas y lo marca «Entendido»; el jefe bloquea el terminal y el empleado ve «Terminal bloqueado por el jefe» y no puede vender; el jefe desbloquea y vuelve a vender.
10. **Ventas en conflicto:** los dos venden la última unidad de Café antes de sincronizar; ninguna venta se borra y la segunda queda en el bloque «Ventas en conflicto» de «La tienda ahora mismo», donde el jefe la resuelve (encargo, fiado o anular con devolución).
11. **Cierre de día con pendientes:** el empleado vende sin sincronizar; el jefe abre «Cerrar día» en Caja y ve «Falta Ana: N ventas sin sincronizar», pide los cambios pendientes y cierra con lo que hay (las tardías caen en el período siguiente).
12. **Revocación:** el jefe revoca al empleado; el teléfono revocado se bloquea solo, borra los datos del negocio y ya no entra (ni por nube ni sin internet); sus ventas anteriores se conservan en el jefe.
13. **Login por correo de punta a punta** (1.12): el jefe entra con correo y contraseña; «Crear mi tienda» solo sale con Google (con correo solo «Unirme a una tienda»).
14. **Deep link de Google** (1.6): entrar con Google desde el APK abre `tiendapro://auth` y completa el login (el state/nonce llega intacto).
15. **Scroll pegado:** en el teléfono del jefe, al bajar en Ventas/Inventario el encabezado no se queda pegado a mitad de pantalla (regresión del rediseño 2026-12-06).

## Dos pestañas del mismo navegador NO sirven como jefe + empleado

Verificado en la prueba en dos pestañas del 2026-12-09 (demo web, main 6578a81): dos pestañas del mismo navegador comparten el almacenamiento local y la sesión, así que **no** son una forma de probar jefe + empleado:

- Al entrar como empleado en una pestaña y recargar la otra, la pestaña del jefe se convierte en sesión de empleado («Solo ventas»): es inherente a compartir almacenamiento local, no un bug que se pueda arreglar sin romper la sesión. La app avisa con el banner «App abierta en otra pestaña», que explica que jefe y empleado necesitan navegadores o dispositivos distintos.
- La segunda pestaña, abierta antes de crear datos, mostraba todo en $0 y el aviso falso «Tus datos parecen haberse perdido» aunque los datos existían (se corregía al recargar). Causa: el detector leía los stores en memoria (foto vieja de antes de crear los datos). Arreglo: antes de avisar, el detector relee la base directo y solo avisa si sigue vacía.
- En modo local sin nube ni equipo, el indicador decía «1 venta en cola, se pasarán solas» y el contador no se vaciaba nunca: sin destino no hay nada que sincronizar ni consumidor que drene la cola. Arreglo: sin destino el indicador dice «Sin nube» («los cambios se guardan solo en este teléfono») y no promete que se pasarán solas.
- «Pedir cambios pendientes» en modo local sin empleados quedaba en «Pidiendo…» ~9 s y volvía sin decir nada. Arreglo: sin empleados activos resuelve de inmediato con «No hay empleados activos».

La prueba real de jefe + empleado es la checklist A13 de arriba, en dos teléfonos reales: dos pestañas no la sustituyen.
