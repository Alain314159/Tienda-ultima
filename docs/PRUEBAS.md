# Pruebas — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-22 (CI/precache: E2E una vez por PR, timeouts en los jobs, benches con comando `npm run bench`, OTA/CSV fuera del precache web e iconos optimizados. Antes, 2026-12-16, oleada 4: agregados de arranque, CSP sin `unsafe-inline`, notificaciones programadas; la checklist suma su verificación con la app cerrada. Antes, oleada 3: specs Playwright gateadas
> en CI, presupuesto de precache, OTA Cloudflare con piso nativo
> 7.0.0, cuentas dormidas ADR-0015 y checklist exacta de teléfono
> real) · **Estado:** vigente

## Suites

| Suite                        | Comando                      | Qué cubre                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vitest (unitarios + montaje) | `npm test`                   | Base de datos, FIFO, cuadre, cobro, cierres, gastos, backup, importación, sync (motor, enlace, nube), insights y montaje de vistas. Con cobertura y umbrales: `npm run test:coverage` (la CI usa `--maxWorkers=2`; ver `quality.yml`).                                                                                                                          |
| Smoke (Chromium real)        | `npm run smoke:local`        | La app arranca y las vistas principales cargan sin errores de consola, contra el preview local. En CI: job `e2e` de `e2e.yml`.                                                                                                                                                                                                                                  |
| Funcional (Chromium real)    | `npm run functional:local`   | Flujo contable completo (producto → meter dinero → compra → venta → gasto → caja → libro diario balanceado → cuadre) validando la DB. En CI: mismo job `e2e`.                                                                                                                                                                                                   |
| Specs Playwright             | `npm run test:playwright`    | Las 12 specs `.spec.ts`/`.e2e.ts` (63 tests) de `@playwright/test`, axe en navegador real incluido, contra el preview. Gateadas en CI desde la oleada 3 (job `playwright-specs` de `e2e.yml`, sin `continue-on-error`): si se rompen, el deploy se pone rojo. Necesitan el preview levantado (`npm run build` + `npm run preview`, o `BASE_URL` a otro puerto). |
| Sync WiFi real               | `npm run test:enlace`        | Abre el canal WebRTC entre dos páginas pasando los códigos por QR leídos. En CI corre en el job `e2e`; la prueba con dos teléfonos reales sigue en la checklist de abajo.                                                                                                                                                                                       |
| Stress                       | `node tests/stress.spec.mjs` | Dataset de tienda real (30 productos, 1.500 ventas, 200 gastos): arranque, historial, cuadre y libro diario con umbrales de tiempo. En CI: job `stress` de `e2e-matrix.yml` (semanal, lunes 06:00 UTC, y en PRs que tocan `src/`/tests).                                                                                                                        |
| Matrix cross-browser         | (solo CI)                    | Smoke + funcional en Chromium/Firefox/WebKit (`e2e-matrix.yml`, semanal y en PRs). No es gate de deploy: es alerta temprana.                                                                                                                                                                                                                                    |
| E2E cuentas A13 + A5         | `npm run test:e2e-cuentas`   | Jefe/empleado con dos contextos. **Desactivado en CI** (`if: false` en `e2e.yml`) desde ADR-0015: prueba una UI dormida. Se reactiva quitando el `if: false` si las cuentas vuelven.                                                                                                                                                                            |
| Benches de rendimiento       | `npm run bench`              | Los 10 archivos `tests/*.bench.*` (Vitest bench): órdenes de magnitud de arranque, sync, backup, OTA y listas. No son gate de CI ni entran en `npm test`; se corren a mano al tocar rendimiento. Uno solo: `npm run bench -- tests/rendimiento-b13.bench.ts`. |
| Empleados dormidos           | `npm run test:empleados`     | Suite solo-empleados/cuentas/turnos con la llave encendida (mock), dormida fuera de la suite por defecto y de CI desde el 2026-12-22 (ADR-0015). Hay que correrla al tocar el código dormido y antes de reactivar la llave. La lista vive en `vitest.config.ts`; los archivos que mockean la llave pero protegen caminos vivos (sync, tiempo real, WiFi, validación) siguen en la suite por defecto. |
| Todo (local)                 | `npm run test:all`           | Vitest + smoke + funcional (contra la demo; las variantes `:local` van contra el preview).                                                                                                                                                                                                                                                                      |

## Calidad

- `npm run lint` (ESLint, cero advertencias), `npm run lint:css` (Stylelint), `npm run typecheck` (`vue-tsc`, 0 errores), `npm run format:check` (Prettier). La CI (`quality.yml`) corre lint estricto + CSS + formato + typecheck + tests con cobertura y umbrales (trinquete: subir al mejorar, nunca bajar) + build + assert sin token de GitHub en el bundle + presupuesto de precache PWA (`node scripts/medir-precache.mjs dist`, gateado desde la oleada 3) + `npm audit`/`npm outdated` informativos (ver [DEPENDENCIAS.md](DEPENDENCIAS.md)).
- El deploy (`deploy.yml`) exige `quality` + `e2e` en verde antes de publicar web, APK y OTA. El job de release solo corre en tags `v*`.
- **E2E una vez por PR (2026-12-22):** `e2e.yml` ya no tiene trigger `pull_request` propio; en PR lo llama `ci.yml` y en push a main, `deploy.yml` (a mano sigue con `workflow_dispatch`). Antes cada PR lo corría dos veces sin gate extra. Todo job que ejecuta lleva `timeout-minutes` (los jobs que llaman a un workflow reutilizable no lo admiten: el timeout vive en el job llamado).
- **Precache web (2026-12-22):** OTA (`assets/ota-*.js`, solo actúa en el APK) y CSV/PapaParse (`assets/csv-*.js`, import dinámico al exportar/importar en Inventario) salieron del precache y quedan en la caché runtime `vendor-bajo-demanda`, como PDF/gráficos/ZXing: primera vez con internet (la vista avisa), después offline. QR/jsQR siguen precacheados (emparejar sin internet). Iconos PNG optimizados con `python3 scripts/optimizar-iconos.py` (paleta 256, mismos tamaños). El presupuesto de `scripts/medir-precache.mjs` bajó en la proporción recortada (trinquete: nunca subirlo sin justificar qué entra en la primera instalación).
- **Test de sincronía docs ↔ código:** `tests/docs-sync.test.js` comprueba que las rutas citadas existen, que la versión y las tablas de `MODELO-DATOS.md` coinciden con `src/db.ts`, que la versión de `package.json` coincide con `CHANGELOG.md` y que los scripts citados en `COMO-EMPEZAR.md` existen. Si cambia el código sin tocar la doc, este test falla.
- **CI de docs:** `.github/workflows/docs.yml` comprueba enlaces internos, cabeceras y archivos huérfanos (`scripts/check-docs.mjs`) y el formato Markdown (`markdownlint-cli2`).

## Actualizaciones: OTA y APK

- **APK instalado (≥ 7.0.0): se actualiza solo por OTA** (Cloudflare Pages, `tienda-pro-ota.pages.dev`, manifiesto firmado RSA; ADR-0010). El piso nativo es **7.0.0 / versionCode 70000**: un APK anterior no recibe bundles y hay que reinstalar una vez. Ya no es cierto que «el APK no se actualiza solo».
- **PWA:** se actualiza sola con el service worker al recargar (con internet).
- **Instalación nueva:** APK firmado de la última GitHub Release (tag `v*`), instalando encima del anterior sin desinstalar para conservar los datos.

## Checklist exacta de teléfono real

Pendiente de ejecutar entera con Alain (desde la VM no se puede: hacen falta teléfonos Android reales, su cuenta de Google y la red de verdad). Ejecutar en cada versión que toque sync, OTA o notificaciones; anotar fecha y resultado de cada punto. La verificación automática (Vitest + Playwright + CI) no la sustituye.

1. **OTA recibida:** con el APK anterior (≥ 7.0.0) instalado y datos dentro, abrir la app con internet y comprobar que llega el bundle nuevo (la versión en Ajustes → Mantenimiento → Actualizaciones de la app → Abrir cambia a la publicada) sin perder datos y sin reinstalar. Repetir sin internet: la app abre igual con la versión que tenía.
2. **Login Google PKCE + state:** «Nube y sincronización» → «Entrar con Google» desde el APK: abre el navegador, vuelve por `tiendapro://auth` y la sesión queda iniciada. Es la verificación pendiente de que Supabase preserva el `state` (fail-closed: si no llegara, el login se rechazaría y habría que revisar el flujo antes de aflojar nada).
3. **Dos teléfonos por nube:** mismo Google en los dos; vender/fiar/abonar en uno y verlo en el otro tras sincronizar, incluidos **clientes** (teléfono, límite, notas) y una **venta en conflicto** resoluble desde su pantalla (`/ventas-conflicto`).
4. **Dos teléfonos por WiFi/QR:** sin internet en ninguno, unir por QR (funciona entre versiones) y, con la misma versión en los dos, también por código de 6 dígitos (sala nueva de la oleada 1); los cambios pasan en ambos sentidos. Código entre versiones distintas debe fallar con «sala no encontrada», sin filtrar datos.
5. **Realtime + aislamiento (migración 0004):** con los dos teléfonos en la app y la misma cuenta, un cambio en uno aparece en el otro sin tocar nada; y los 5 casos de aislamiento: otra cuenta no ve la tienda ajena por Realtime, ni por `sync_tirar`, ni puede empujar filas a la tienda ajena, ni unirse sin invitación, ni leer `sync_registros` directo.
6. **Cambio de teléfono E2E:** exportar respaldo (cifrado) en el teléfono viejo, importar en el nuevo (o entrar con Google y bajar de la nube) y comprobar totales, fiados, clientes y saldo idénticos; el deshacer importación (`preImportBackup` cifrado) también.
7. **Scroll pegado:** bajar y subir en Ventas e Inventario con listas largas: el encabezado no se queda pegado a mitad de pantalla ni tapa botones (regresión del rediseño 2026-12-06).
8. **Notificaciones nativas y programadas (oleada 4):** activar notificaciones, poner una hora de arqueo cercana, cerrar la app del todo y comprobar que el recordatorio de arqueo suena a su hora sin abrirla; lo mismo con un fiado que venza mañana (aviso 9:00) y con stock bajo (aviso mañana 9:00). Registrar el arqueo y comprobar que al día siguiente no suena el de hoy. Desactivar las notificaciones en Ajustes y comprobar que no llega ningún recordatorio programado. Reiniciar el teléfono y comprobar que el recordatorio sigue programado. Provocar también los avisos inmediatos (respaldo pendiente, anomalías) con la app abierta. En la PWA instalada, los avisos donde el navegador lo soporte (sin programación a futuro).
9. **Modo avión:** vender, comprar, fiar, abonar y hacer el cuadre sin conexión; al volver internet, todo sube y el otro teléfono lo recibe.
10. **Exportar/importar en el mismo teléfono:** respaldo plano y cifrado, restaurar y totales coincidentes.

## Checklist A13: dos teléfonos reales (jefe + empleado) — solo si las cuentas se reactivan

**Dormida desde ADR-0015 (2026-12-14):** empleados y cuentas están desactivados y esta checklist no aplica a la app actual. Se conserva para cuando se reactive el sistema (antes hay que re-habilitar «Allow new users to sign up» en Supabase y quitar el `if: false` del job `e2e-cuentas`). No se afirma que el flujo completo funcione en vivo hasta pasarla.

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
