# Changelog — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en
> `package.json` (7.2.0) · **Última revisión:** 2026-12-16

Todos los cambios notables de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
y el versionado sigue [Semantic Versioning](https://semver.org/).
La versión más reciente va primero. Fechas en ISO 8601 (`AAAA-MM-DD`).

## [Unreleased]

### Removed

- **Recortes sin decisión QUITAR 1 y 2 (2026-12-22):** `pasivos` y `auditorias` salen de sync, validación remota y respaldo (exportar/importar/validar); las tablas Dexie se conservan con sus filas locales, un respaldo viejo que las traiga se importa sin romper (se ignoran con aviso y no se borran las filas locales) y el cursor de estado completo se versiona (v2) para que un cursor guardado con los índices anteriores reinicie en vez de saltarse tablas. Fuera también la confirmación redundante del arqueo (la diferencia ya se ve en vivo), la de compartir precios (el selector del sistema ya confirma), el botón «+ Crear deudor» (el deudor se crea al confirmar el pago), el interruptor «Sale de caja» y el texto de transferencia del gasto (solo efectivo; al editar un gasto viejo se conserva su `saleDeCaja` histórico). La confirmación de **saldar** un fiado se queda: un toque accidental registraría el cobro completo en caja sin deshacer. «Versión 6.0» falsa en Acerca de pasa a la versión real de `package.json`.

- **Escáner, PDF y gráficos de Inicio (2026-12-22, ADR-0017):** Alain no usa el escáner de código de barras: fuera ZXing, ajuste, botón y diálogo (el campo `codigo` del producto se queda como dato y un cfg viejo con `escanerCodigoActivo` se tolera al importar). Por delegación de Alain, Muse decidió: fuera la exportación PDF entera (cuadre y recibo; jsPDF/autotable y arrastres fuera, el CSV se queda y el recibo se comparte o se copia) y gráficos fuera de Inicio a **Resúmenes → Ver gráficos** bajo demanda (Chart.js no carga en el arranque). Inicio solo avisa stock bajo, fiados vencidos y caja sin cerrar, sin materializar el historial en cada arranque. Precache de la zona: 1.733,67 → 1.592,59 KiB; con todas las zonas integradas el build mide 1.438,01 KiB (122 entradas) y el presupuesto CI queda en 1.478 KiB (medido + ~40).

### Changed

- **Sin socios: un solo «movimiento del dueño» (2026-12-22, ADR-0016):** decisión de Alain (la tienda es solo suya). Fuera el bloque de socios/reparto y todo selector de socio de Caja, Resúmenes, el PDF del cuadre y la búsqueda global. Meter dinero y sacar dinero sin elegir ganancia o capital, con «Puedes sacar ahora» en Caja e Inicio. El modelo no cambia (tablas `socios`/`distribuciones`/`capital`/`retiros`, sync, respaldos y libro diario igual): ningún movimiento viejo se pierde ni cambia de total, y un teléfono en la versión anterior durante la OTA sigue entendiendo las filas. Tests: `tests/sin-socios-movimiento-dueno.test.js` (totales con datos viejos antes/después y compatibilidad) y `tests/caja-movimiento-dueno.test.js` (antes `socios-ui`).

- **Dormir superficie (2026-12-22):** el sistema de empleados/cuentas dormido (ADR-0015, fecha de caducidad 2027-06-30 intacta) sale de verdad del teléfono y de CI sin borrar código ni backend: el código vivo ya no lo importa estáticamente (puerta `src/stores/empleadosDormidos.ts` con import() dinámico tras la llave), sus chunks no se precachean y la suite solo-empleados corre aparte con `npm run test:empleados` (la cobertura por defecto mide solo código vivo, umbrales intactos). En la superficie diaria: **Clientes** sale de **Más** (ficha y directorio desde Fiados; fiados/clientes enteros), **Nube/WiFi** salen de **Más** (nube desde el indicador de la cabecera; WiFi dentro de **Nube y sincronización** como **Pasar a otro teléfono sin internet**; mecánica de sync, realtime y fondo de 45 s intactos), el **libro diario** queda tras el **Diagnóstico contable** colapsado en Resúmenes (generación intacta) y las notificaciones apagadas ya no programan el aviso de producto agotado. Tests: `tests/dormir-superficie.test.js`.

- **UX de una persona (2026-12-22):** gasto corto (concepto + monto, categoría opcional que queda Otros, fecha/nota plegadas, el gasto nuevo siempre sale de caja; editar gastos viejos conserva su método); merma/ajuste con buscador como Compras, Quitar/Añadir con motivo por defecto, sin motivo «Vencimiento», confirmación de una frase y acceso desde la fila de Inventario; crear producto corto (nombre + precio + favorito, resto plegado, nace sin stock) y desde Ventas también directo a la compra sin diálogo intermedio; Inventario con CSV y Compartir precios en «Más acciones» y precio editable en un campo de la fila; Ajustes con Mantenimiento al fondo (conteos, almacenamiento, actualizaciones, Borrar datos) y Borrar fuera del menú principal; Inicio con resumen de Hoy (ventas, gastos, abonos, fiados que vencen hoy y arqueo) y avisos solo de stock, fiados vencidos y caja sin cerrar; repetir compra y repetir gasto precargados y editables; puerta «¿Con cuánto dinero empiezas?» con caja a 0 sin movimientos y «Meter dinero ahora» en el bloqueo de compra, por la vía del aporte del dueño sin socios; cobro con botones Efectivo/Fiado y vencimiento plegado. Tests: `tests/ux-sin-decision.test.js` (10).

- **Deuda gratis (2026-12-22):** lista única de tablas de datos y de campos de configuración (`src/tablasDatos.ts`, `src/configCampos.ts`): sync, respaldo, validación y defectos derivan de ella y dejan de divergir (`reciboActivo` ya sobrevive exportar → importar). PIN pedido en las operaciones sensibles que faltaban y acentos corregidos en textos. Tests: `tests/deuda-gratis.test.js`.
- **CI y precache (2026-12-22):** E2E una vez por PR con timeouts, benches con comando propio (`npm run bench`), iconos PNG optimizados y OTA/CSV fuera del precache web (QR/jsQR de sync siguen precacheados); presupuesto de precache con trinquete según medición real integrada.

### Fixed

- **Motor de respaldo (2026-12-22):** el autosave «cada 10 operaciones» estaba muerto en producción (se suscribía a un evento de un addon no instalado); ahora cuenta las escrituras reales desde los ganchos de seguimiento (pérdida máxima: menos de 10 escrituras de fila desde el último guardado). La guarda anti-vacío mira el nombre real de la tienda (`cfg.nombre`, no el legacy siempre vacío) y protege las dos copias locales; el dedup usa el hash estable (sin la fecha del snapshot) también al salir de la app y en el snapshot de cada 2 horas; la carpeta rota por niveles hoy/ayer/semana/mes con tope de 30 en vez de las 30 últimas seguidas. El recordatorio de 7 días solo lo apaga la **copia fuera del teléfono** (sincronización reciente o export compartido fuera), ya no la copia local automática; el estado de copia fuera y el conteo de cuarentena/descartes sin revisar quedan expuestos para la UI (`useBackupStore.estadoCopiaFuera`, `useNubeStore.pendientesRevision`). Tests: `tests/respaldo-motor-autosave.test.js` y `tests/respaldo-motor-estado.test.js`.

### Added

- **Corregir un abono de fiado (2026-12-23):** cada fiado (y la ficha del cliente) despliega **Ver abonos** con todos sus abonos — antes solo se veía el último — y cada abono tiene botón **Corregir**: un solo diálogo con el monto precargado, motivo «Error al teclear» preseleccionado, resumen en una frase de cuánto volverá a deber el cliente y cuánto subirá o bajará la caja, **Anular este abono** secundario (un anulado se revive escribiendo un monto) y PIN solo si está activo, al guardar. Por dentro se corrige la misma fila con rastro de antes/después y su espejo de caja, sin pasar nunca del total del fiado; vale aunque el abono sea de un período ya cerrado y la caja puede quedar negativa con aviso en el resumen. Al abonar, teclear más de lo que debe avisa en el propio diálogo y el aviso final dice el monto realmente registrado. Sin migración ni SQL: respaldo viejo importa y el nuevo importa en la versión anterior con totales correctos. Tests: `tests/corregir-abono.test.js`.

- **Corregir un ajuste/merma (2026-12-23):** en **Últimos ajustes** cada ajuste tiene botón **Corregir** y la lista tiene **Ver más** (antes se cortaba en 20): un solo diálogo con Quitar/Añadir y cantidad precargados, motivo «Error al teclear» preseleccionado, resumen en una frase de cómo quedará la existencia, **Anular este ajuste** secundario (un anulado se revive escribiendo una cantidad) y PIN solo si está activo, al guardar. En el período actual se corrige la misma fila restaurando o consumiendo lotes por la diferencia; si el ajuste es de un período ya cerrado, la corrección se registra hoy con fila compensatoria determinista sin reescribir el cierre. Quitar más de la existencia disponible se bloquea con mensaje simple y sin escribir nada. La escritura del ajuste sale del componente al store (`registrarAjuste`/`corregirAjuste`), sin cambiar el registro normal. Sin migración ni SQL. Tests: `tests/corregir-ajuste.test.js`.

- **Corregir un arqueo (2026-12-23, ADR-0018):** en **Caja → Últimos arqueos** cada arqueo tiene botón **Corregir** y la lista tiene **Ver más** (antes se cortaba en 5). Un solo diálogo con el contado precargado, motivo «Error al teclear» preseleccionado, resumen en una frase, **Anular este arqueo** secundario (vuelve a lo que el sistema esperaba; teclear ese valor a mano también anula, y un anulado se revive escribiendo otro contado) y PIN solo si está activo, al guardar. Por dentro: fila corregida con rastro (el conteo por billetes queda en el rastro) y movimiento compensatorio fechado hoy `mc-corr-arq-<id>`, un solo camino en período actual y cerrado sin reescribir el cierre; la caja puede quedar negativa con aviso en el resumen. El arqueo nuevo guarda `movId`. Sin migración ni SQL: respaldo viejo importa y el nuevo importa en la versión anterior con totales correctos. Tests: `tests/corregir-arqueo.test.js`.

- **Copia fuera del teléfono (2026-12-22):** la app distingue **copia en este teléfono** (respaldo automático) de **copia fuera** (sync reciente o respaldo exportado y compartido). Exportar guarda el archivo y abre la hoja de compartir; solo el compartir completado se registra como copia fuera, y el recordatorio de 7 días solo lo apaga la copia fuera (antes lo apagaba la copia automática local y no saltaba nunca). La contraseña del export cifrado se pide dos veces y el sobre se verifica en memoria antes de entregar; el nombre del archivo lleva fecha y hora. Nuevo botón **Comprobar un respaldo** (valida archivo y contraseña e informa contenido y fecha sin restaurar), etiquetas con el tipo de clave en la lista de copias, badge persistente en la cabecera si hay filas en cuarentena o descartes sin revisar, texto honesto de que la nube es un espejo sin historial, y PIN (si está activo) para exportar en plano e importar/restaurar. Tests: `tests/respaldo-ui-copia-fuera.test.js`.

- **Compras sin fricción (2026-12-22):** si la búsqueda de Compras no encuentra el producto, el vacío ofrece **Crear «nombre buscado»**: abre el formulario de producto existente con el nombre precargado (nace sin stock ni coste, regla intacta) y al guardarlo el flujo continúa solo a la compra de ese producto, sin diálogo intermedio. Además, el formulario de compra muestra el **precio de venta** actual y permite modificarlo ahí mismo (**Modificar precio de venta** → **Guardar precio**) por la misma vía que Inventario (`guardarProducto`: validación y sync), sin perder la cantidad ni el costo tecleados. Tests: `tests/compras-crear-y-precio.test.js` y E2E `tests/compras-crear-y-precio.spec.ts`.

## [7.2.0] - 2026-12-16

Versión menor (no parche): la oleada 4 añade una función visible
(notificaciones programadas con la app cerrada) además del refactor
de deuda grande y el endurecimiento de la CSP; por semver eso es
minor. El piso nativo OTA se queda en 7.0.0: un APK 7.0.0 sigue
recibiendo este bundle por OTA, y el APK 7.2.0 (versionCode 70200)
es para instalaciones nuevas.

### Added

- **Notificaciones nativas programadas (oleada 4):** arqueo a su hora, fiados a las 9:00 del vencimiento (o mañana si ya vencieron) y stock bajo mañana 9:00 se programan en el teléfono con LocalNotifications e IDs estables, y suenan con la app cerrada sin depender de push. Cada chequeo con la app abierta reprograma o cancela según el estado real; al desactivar las notificaciones se cancelan todas. `POST_NOTIFICATIONS` explícito en el manifiesto. Tests con mock en `tests/oleada4-notificaciones-programadas.test.js` (10 tests). Verificación en teléfono real pendiente (checklist en `docs/PRUEBAS.md`).

### Changed

- **Arranque con agregados Dexie (oleada 4):** al arrancar ya no se cargan enteras las tablas de historial (ventas, compras, gastos, ajustes, movimientos de caja, capital, retiros, socios, cierres): los totales se calculan en streaming y cada vista asegura su tabla al entrar, con totales idénticos. Medido con 3.000 ventas históricas: de 3.021 filas materializadas al arrancar a 0 en el historial (`tests/oleada4-arranque-agregados.test.js`). Las recomendaciones aseguran el historial en idle tras el primer pintado.
- **God components partidos (oleada 4):** Ventas, Caja, SyncWifi, Resúmenes, Ajustes, nube, App, CuentaNube, Inventario y los stores de ventas/nube extraen composables y módulos sin cambio de comportamiento ni de UI; `types/` partido por dominio y `styles.css` por sección; una sola definición canónica de etiquetas de método de pago; todos los stores en el registro de cargas. Los chunks del código dormido de empleados salen del precache (1747,98 → 1723,60 KiB, presupuesto 1775 KiB intacto) y ADR-0015 gana fecha de caducidad (2027-06-30).

### Fixed

- **CSP sin `unsafe-inline` en estilos (oleada 4):** los 546 atributos `style=` estáticos viven en clases CSS deduplicadas y la CSP lleva `style-src-attr 'none'`; los 7 `:style` calculados que quedan los aplica Vue por CSSOM, que esa directiva no bloquea. El cifrado completo de IndexedDB/Keystore queda documentado con diseño y motivos en `docs/SEGURIDAD.md`, sin implementar: sin pantalla de bloqueo la clave viajaría con los datos y una migración interrumpida podría dejar la tienda ilegible.

## [7.1.0] - 2026-12-15

Versión menor (no parche): las oleadas 1-3 añaden funciones visibles
(clientes que sincronizan, pantalla de ventas en conflicto, comparar
dos períodos, abonar desde la ficha del cliente) además de arreglos;
por semver eso es minor. El piso nativo OTA se queda en 7.0.0: un APK
7.0.0 sigue recibiendo este bundle por OTA, y el APK 7.1.0
(versionCode 70100) es para instalaciones nuevas.

### Added

- **Oleada 3 (Tests/CI/docs/release, 2026-12-15):** las 12 specs de Playwright (63 tests, axe en navegador real) corren gateadas en CI (job `playwright-specs` de `e2e.yml`, sin `continue-on-error`); el trinquete de cobertura sube en branches/functions según lo medido; el precache PWA se mide en CI con presupuesto (1.926,10 → 1.738,44 KiB tras sacar las capturas del manifiesto y el worker de MSW, presupuesto 1.775 KiB en `scripts/medir-precache.mjs`); las 9 dependencias runtime con `^` quedan en versión exacta (D-M2, Capacitor sigue en `^8.x`); `npm audit` de CI revisado: cross-spawn 7.0.6 → 7.1.2, minimatch/glob/tar actualizados dentro de rango, y el resto (glob/minimatch de workbox-build y js-beautify, tar 7.5.24 de @capacitor/cli) documentado en `docs/DEPENDENCIAS.md` por ser solo tooling sin arreglo compatible; dynamic imports inefectivos de `backupFolder`/`recarga` a estáticos y gráficos/insights sin `new Date()` crudo (helpers en `utils/fecha.ts`); documentación al día (Manual, Pruebas con checklist exacta de teléfono real, Seguridad, ADR-0010, Mejoras pendientes). Release v7.1.0 con APK firmado.

- **Oleada 2 (Ventas/UX/a11y, 2026-12-15):** el botón atrás de Android cierra los diálogos locales (formulario de producto, hoja Editar/Archivar, modal de abono, escáner) pidiendo confirmación si hay algo tecleado, y desde la ficha de un cliente vuelve a la lista. Caja pone lo diario primero (merma/gastos/arqueo sobre socios) con el formulario de socio colapsado si ya hay socios. Resúmenes gana **Comparar dos períodos** lado a lado (ventas, costo, ganancia y gastos con diferencia) y el Libro Diario arranca siguiendo al cuadre y queda independiente al tocar sus fechas, con el texto coherente en la tarjeta, el Manual y los tests. Se puede abonar/saldar desde la ficha del cliente sin salir; al crear un producto se ofrece registrar su compra (y volver a la venta si se venía de Ventas, con el carrito intacto; el producto sigue naciendo sin stock). Acciones de fiados a 14 px, etiquetas TalkBack con nombre e interruptor 52×32. E8 cerrado como «compras solo en efectivo» en docs y UI; I15 mayorista y el resto de funciones sin decisión quedan documentados pendientes de Alain, sin inventar mecánica. Tests en `tests/oleada2-ventas-ux.test.js` (17 tests).

### Fixed

- **Oleada 1 (P1 datos/sync/seguridad, 2026-12-15):** las filas que el servidor rechaza ya no cuentan como enviadas — el cliente consume `sync_empujar_detalle`, deja rastro en descartes (`rechazado-servidor`), avisa y pone la fila en cuarentena visible con reintento acotado (3 intentos, sin bucle infinito). Los **clientes sincronizan** por nube y WiFi (migración 0007 aplicada) con fusión por nombre normalizado: el segundo teléfono recibe teléfono, límite y notas junto con los fiados. **Ventas en conflicto** tiene pantalla propia (`/ventas-conflicto`) sin reactivar cuentas. La **sala WiFi** se separó del código de 6 dígitos (id aleatorio de 128 bits, anuncio cifrado PBKDF2+AES-GCM; el QR sigue sin internet y entre versiones, el código entre versiones distintas ya no une). La copia previa a importar (`preImportBackup`) se guarda cifrada como el autosave. Las tablas de equipo dormidas no viajan con la llave apagada. El manifiesto OTA exige origen `tienda-pro-ota.pages.dev` y tope de 25 MB, CI verifica que ningún token de GitHub entre en el bundle, el PIN legacy migra a hash al cargar aunque esté desactivado, y el registro de cuentas nuevas de Supabase quedó desactivado y verificado. Tests en `tests/oleada1-datos-sync-seguridad.test.js` (15 tests).

## [7.0.2] - 2026-12-14

### Added

- «Ventas en conflicto» unida a «La tienda ahora mismo» (2026-12-10, por orden de Alain): una sola sección del jefe en `/tienda-ahora`, con el bloque de conflictos destacado arriba (el flujo A8 queda intacto: confirmar como fiado/encargo o anular con devolución, con los mismos servicios); el botón «Más» queda con un solo botón «La tienda ahora mismo» con el badge del conteo, y la ruta vieja `/ventas-conflicto` redirige a `/tienda-ahora`. Tests en `tests/tienda-ahora-conflictos.test.js` (8 tests).

- Credencial del empleado **indefinida** (2026-12-10, por orden de Alain): al crear un empleado se puede elegir la validez de la credencial, «7 días (se renueva sola)» (por defecto) o «Indefinida (nunca caduca)»; la validez se puede cambiar después desde su fila y se conserva al cambiar el PIN o la contraseña; la renovación automática nunca le pone fecha a una indefinida. Con indefinida, un empleado revocado o bloqueado puede seguir entrando sin internet hasta que su teléfono sincronice. Tests en `tests/empleados-servicio.test.js`, `tests/sesion-empleado.test.js` y `tests/equipo.test.js`.

- Cierre de las 14 decisiones reservadas (2026-12-09, ADR-0014): **pagos solo efectivo** (el cobro solo ofrece efectivo y fiado; el gasto solo efectivo; transferencia/tarjeta desaparecen de los selectores y resuelven E8 — las compras no tienen método porque toda compra es en efectivo); **«Café» y «Cafe» son el mismo producto** (el anti-duplicados pliega acentos al comparar); **interruptor «Cuadre por turno» bloqueado** (no se puede encender; apagarlo sí se permite); **aviso al jefe si su cuenta es miembro de otra tienda** (`mi_tienda()` distinta de su uid, en «Nube y cuenta», sin bloquear nada). Documentadas sin cambio de código: «Unirme» mantiene el modelo actual (el jefe crea la cuenta en persona), recibo digital apagado por defecto, Clientes se mantiene por el límite de crédito, los dos modos de empleado no se unifican, el doble selector de período de Resúmenes se mantiene, «Cuentas por pagar» fuera de alcance, OTA (la hace otro agente), Lighthouse parado en 84, SignUp sin auto-registro en la app, y R4 M7/M15 solo documento. Tests en `tests/cierre-decisiones.test.js` (10 tests).

- Lote A13 — cierre de cuentas (2026-12-08): **la credencial del empleado (7 días) se renueva sola al entrar y tras cada sincronización** (nube y WiFi): la regla pura existía desde A4, pero nadie la llamaba — la credencial caducaba a los 7 días aunque el empleado sincronizara a diario y el login sin internet dejaba de entrar. Solo se escribe cuando toca (le queda ≤ 1 día o ya caducó); con la credencial sana no se toca nada. Si caducó y el empleado entra por nube (la nube ya verificó quién es), se renueva al entrar. Tests en `tests/credencial-renovacion.test.js` (7 tests). **Bug de la cabecera en modo empleado**: el banner naranja era `position: fixed` y el header `sticky` por separado — al hacer scroll el header se pegaba arriba y el banner lo tapaba, así que el empleado no podía pulsar «Nube y cuenta» ni los demás botones del header sin volver arriba. Ahora banner + header son UN solo bloque sticky (`.cabecera-fija` en `App.vue`); verificado en navegador con scroll (sonda y spec E2E A13). Docs: «Añadir empleado» del Manual reescrito con usuario y contraseña (sin correo ni clave temporal), «Crear cuenta en la nube» y «Cambiar la contraseña»; Hito 4 y 111 hallazgos cerrados en `MEJORAS-PENDIENTES.md`; rutas al día en `ARQUITECTURA.md` (Equipo, Tienda ahora mismo, Ventas en conflicto; Reposición eliminada); checklist de dos teléfonos reales (jefe + empleado) en `PRUEBAS.md`. Pendiente: esa checklist en teléfonos reales. La migración 0005 (validación en el servidor) se aplicó y verificó el 2026-12-08 (8/10 PASS, 0 FAIL, 2 SKIP de Realtime en vivo).

- Tiempo real en la app (Lote A9b, 2026-12-07): canal Realtime `tp-tiempo-real` con filtro por tienda; cada evento dispara una vuelta corta de sync (la vuelta completa, con el mismo motor) y «La tienda ahora mismo» se actualiza en vivo. Migración 0004 aplicada y verificada. Pendiente: la prueba en vivo en dos teléfonos reales (el websocket no conecta desde la VM).

- Avisos, bloqueo y revocación (Lote A10, 2026-12-08): el jefe envía avisos al empleado con acuse «visto», bloquea su terminal temporalmente sin revocar, revoca con corte en el servidor (la cuenta deja de ver la tienda al instante aunque su teléfono no haya sincronizado) y cierra el día del empleado.

- Validación en el servidor (Lote A12, migración 0005, 2026-12-08): `sync_empujar` valida cada fila en el servidor con las mismas reglas y motivos que el cliente; la fila inválida se salta sin abortar el lote. **Aplicada y verificada 2026-12-08: 8/10 PASS, 0 FAIL, 2 SKIP (los 2 SKIP son Realtime en vivo, no la validación).** Limpieza verificada: 0 filas y 0 usuarios de prueba.

- Rendimiento (diciembre 2026): bundle inicial de 295 KB a 124 KB (−58%); `chart-vendor` y ZXing ya no se descargan al arrancar; service worker diferido. **Lighthouse real: 84** (el mensaje del merge `4c5660b` decía «por encima de 96»; esa cifra no se verificó y no se repite).

- Revisión final, lotes FIX-A–D (2026-12-08): FIX-A contabilidad (balance general con Banco/Tarjeta, gasto por transferencia/tarjeta con haber Banco/Tarjeta); FIX-B cuentas/sesiones/revocación; FIX-C accesibilidad y textos (8 modales a reka-ui Dialog, contraste, título por ruta); FIX-D PDF/QR/CSV/tests/CI (PDF apaisado, QR con margen, CSV con código opcional, job e2e de cuentas). Revisión de documentación (FIX-E): estado real de la OTA, migración 0005 aplicada y verificada, Manual corregido contra el código, disposiciones de la auditoría 2026-12-06 y de los informes de mercado.

- Ventas en conflicto (Lote A8, 2026-12-07): cuando dos teléfonos venden la última unidad antes de sincronizar, ninguna venta se borra — el re-juego FIFO marca la segunda como **sin stock** y queda en **Ventas en conflicto** (`/ventas-conflicto`, solo el jefe), donde el jefe la confirma como **fiado** (nace el fiado del cliente) o **encargo**, o la **anula con devolución** (PIN + motivo obligatorio). Si llega una compra después, la marca se limpia sola; una venta que llega con su período ya cerrado se marca **fuera de período** y cuenta en el período siguiente (el cierre limpia su marca en la misma transacción, una sola vez). El precio del carrito queda congelado al entrar el producto: si el jefe cambia el catálogo mientras el empleado vende, el empleado cobra el precio anterior y el jefe ve un aviso discreto en Ventas. Reloj: el jefe emite su hora en cada latido y cada teléfono corrige sus marcas con el desfase (sin NTP ni internet), y una marca remota futura ya no arrastra el reloj lógico local hacia adelante.

- Reorganización de Ajustes (2026-12-06): Ajustes pasa de lista larga a **menú corto de 7 filas** (Más → Ajustes) — **Mi tienda**, **Pantalla**, **Datos y seguridad**, **Ventas e inventario**, **Notificaciones y avisos**, **Acerca de Tienda Pro** — más **Borrar todos los datos** al final, separado y en rojo; cada fila abre su propia pantalla con botón de volver (el botón atrás de Android vuelve al menú). **Pantalla** añade el tema Claro/Oscuro (el botón del encabezado sigue como atajo y cambia lo mismo) y el tamaño de letra muestra una frase de ejemplo que crece o se achica en vez del número «1,25×». **Datos y seguridad** fusiona Seguridad y Datos y respaldos: un solo botón **Exportar respaldo** que pregunta cómo — **Cifrado (recomendado)** o **Sin cifrar** — y el respaldo automático queda en una sola fila (último respaldo + **Ver respaldos**). **Notificaciones y avisos** trae el desplegable **Cuándo avisarme** con los 7 avisos, cada uno con su explicación en una línea, y la etiqueta corregida **Descuento que avisa** (antes «Descuento máximo», que sonaba a límite cuando solo avisa). **Ventas e inventario** fusiona Ventas e Inventario y acoge el **Stock mínimo por defecto**. **Acerca de Tienda Pro** reúne versión, conteos, almacenamiento local y **Actualizaciones de la app** (solo actividad de GitHub; su sección de notificaciones se elimina por duplicada). El aviso de otra pestaña abierta pasa a banner arriba del menú. El proceso de borrar datos no cambia (PIN + confirmar + escribir BORRAR); solo se corrigen las tildes de sus mensajes («eliminará», «Confirmación»).

- Caja y disolución de Reportes (HITO 3, 2026-12-06): la sección Socios pasa a llamarse **Caja** (`/caja`; la vieja ruta `/socios` redirige a `/caja`) y reúne socios, capital, aportes, retiros y repartos, los gastos (formulario `GastoForm.vue`, solo desde Caja, botón **Registrar gasto**), la merma (`MermaAjuste.vue`, botón **Registrar merma** junto al de gasto, con su historial «Últimos ajustes»), el arqueo (botón **Registrar arqueo** debajo) y el cierre de período con su historial, más **un historial único** cronológico de socios+aportes+retiros+repartos+gastos con insignia de tipo, filtro por tipo y buscador (nombre + fecha + monto, patrón de Ventas; la lista de socios tiene su propio buscador por nombre). **Reportes desaparece** (`/reportes` y su entrada en el menú): su cuadre y Libro Diario ya vivían en Resúmenes, y el arqueo y el cierre van a Caja. **Turnos y empleados** es sección propia (`/turnos-empleados`): el `PanelTurno`, el interruptor del cuadre por turnos y el del modo empleado (mismos flags `turnosActivos` y `modoEmpleado`, quitados de AjustesModal con una nota de la mudanza); «Ver cuadre del turno» sigue navegando a `/resumenes?turno=<id>`. Arreglos de auditoría en este hito: P1 — «Disponible para retiro» se desglosa en cobrada vs. por cobrar (del cierre en períodos cerrados, vivo de fiados en el actual); P3 — el preview del reparto aplica el residuo y cuadra exacto (`calcularMontosReparto`); P17 — los historiales separados se resuelven con el historial único; P18 — buscadores del historial y de socios; P19 — «Aporte inicial» deshabilitado al editar (con nota) y bloqueo al guardar si los porcentajes superan el 100%; M6 — el Historial de Cierres muestra la caja al cerrar; E12 — los retiros se muestran con signo negativo en el historial; M4a — el historial de ajustes no muestra «- $0,00» para los sobrantes con costo 0.
- Resúmenes (HITO 2, 2026-12-06): sección nueva en **Más → Resúmenes** (`/resumenes`) que reúne el Cuadre por Período y el Libro Diario, movidos desde Reportes (Reportes quedó solo con arqueo, turnos, cierre de período e historial hasta su disolución en el HITO 3). Arriba, el selector de período (Hoy, 7d, Mes, Mes ant, Año, Periodo actual y períodos cerrados) y el botón **Actualizar cuadre** (antes «Generar Cuadre»); los botones **Costo de lo vendido** y **Ganancia** muestran los totales y, al tocarlos, su desglose, con un selector **Por ventas / Por productos** que cambia el desglose de ambos; junto a la ganancia se muestra lo aún por cobrar («De esta ganancia, $X aún por cobrar», del cierre si el período es cerrado). El cuadre por producto es una vista apilada con desglose por lote también con un solo lote; el reparto se etiqueta «Si se repartiera toda la ganancia neta… (del período elegido)». El Libro Diario es expandible y al entrar regenera los asientos antes de leerlos (E9); su diagnóstico de resultado se alinea con `balanceGeneral().resultado` (incluye sobrantes y ajustes de caja) y añade la fila «Por cobrar (libro) vs suma de saldoPendiente de fiados» (M9); con filtro, el balance general que se muestra es el acotado a ese período (M8, sin asiento de cierre: los asientos se regeneran desde las fuentes y un asiento de cierre no sobreviviría a la regeneración). El botón «Ver cuadre del turno» de Turnos y empleados navega a Resúmenes con `?turno=<id>`.
- Interruptor de costo total en Compras (HITO 1b, 2026-12-06): en el formulario de compra, el interruptor **Costo total (no por unidad)** cambia el campo de costo por unidad a costo total; la app calcula el costo por unidad (total ÷ cantidad, con `m()`) y lo muestra en el resumen junto al total. Lo que se guarda en la compra y en el lote es ese costo por unidad calculado, y el total guardado es el que se escribió, exacto (la diferencia de céntimos queda en el costo unitario, nunca en el total: 1000 ÷ 3 → unidad 333.3333 y total 1000). El costo es obligatorio y mayor que 0 en ambos modos (E11): el 0 o el campo vacío se rechazan con un mensaje claro.
- Inventario absorbe Productos (HITO 1, 2026-12-06): valor del inventario en grande arriba, botón **Crear producto**, búsqueda y filtro **Todos / Con existencia / Agotados / Stock bajo** (por defecto Todos, sin ocultar stock 0), sugerencias en vivo «¿quisiste decir…?» al escribir el nombre, normalización del nombre al guardar (primera en mayúscula, resto en minúscula) y pulsación larga sobre un producto con **Editar** y **Archivar**. La ruta `/productos` y su entrada en el menú Más desaparecen; el atajo del Inicio, el buscador global y las recomendaciones ahora abren Inventario. Merma / Ajuste y «Últimos ajustes» salieron de la vista: código intacto en `src/components/MermaAjuste.vue`, destino decidido: Caja (implementado en el HITO 3).
- Documentación al máximo: CI de docs (enlaces internos, cabeceras y
  huérfanos con `scripts/check-docs.mjs`, más `markdownlint-cli2`),
  test de sincronía docs-código (`tests/docs-sync.test.js`) y nuevos
  `docs/CONFIGURACION.md`, `docs/PRUEBAS.md` y
  `docs/SOLUCION-PROBLEMAS.md` — 2026-11-28.
- Etiqueta `v6.0.0` y GitHub Release creados el 2026-11-28.

### Changed

- **Empleados y cuentas desactivados** (2026-12-14, por orden de Alain; ADR-0015): el sistema de cuentas jefe/empleados queda dormido tras la llave `CUENTAS_EMPLEADOS_ACTIVO` en `src/features.ts` (apagada, sin interruptor en Ajustes), sin borrar su código. Nada de empleados se muestra: sin Equipo, sin «La tienda ahora mismo», sin ventas en conflicto, sin avisos del jefe y sin «Turnos y empleados» (sus rutas no se registran); «Nube y cuenta» pasa a «Nube y sincronización» y solo ofrece entrar con Google y el estado de sincronización; ninguna sesión de empleado puede activarse (ni guardada ni modo empleado legado); el cierre del día en Caja es el de usuario único; y Compartir por WiFi ya no ofrece unirse como empleado. La sincronización sigue con la cuenta de Google (Supabase) y por WiFi, como antes de las cuentas. Esquema Dexie 17 y piso nativo OTA 7.0.0 / 70000 sin cambios. Los tests del sistema dormido siguen corriendo con la llave encendida (mock) y hay tests nuevos del estado oculto; el job E2E de cuentas de CI queda desactivado con `if: false`. Docs: ADR-0015 (con la guía para retomarlo), Manual y Arquitectura al día.

- Las ventas y gastos viejos por transferencia/tarjeta se siguen leyendo, editando (el gasto viejo conserva su método en el selector) y cuadrando igual; solo dejan de poder crearse nuevos (solo efectivo, ADR-0014).
- Licencia: de MIT a propietaria (todos los derechos reservados; usar el
  código requiere la aprobación previa por escrito del autor) — 2026-11-28.
- `README.md` acortado a puerta de entrada (92 líneas); el detalle ya
  vivía en `docs/`.

### Removed

- Dashboard (Inicio): quitadas la tarjeta de entrada «La tienda ahora mismo» y el bloque «Contra el período anterior» (2026-12-10, orden de Alain). La sección «La tienda ahora mismo» sigue en `/tienda-ahora` (entrada por el sheet «Más») y la comparación de períodos sigue en Resúmenes; el resto del Dashboard queda igual (Inventario, Ventas, Ganancia del período, Compras, Margen, «Período actual desde …»).

- Sección **Devoluciones** eliminada por completo (2026-12-07, orden de Alain: es innecesaria porque anular la venta o un solo producto en Ventas ya hace lo mismo): ruta `/devoluciones`, vista, servicio, store, botón en Más, tabla Dexie `devoluciones` (borrada en el esquema v17 con `devoluciones: null`) y sus asientos en el Libro Diario. Devolver ahora es anular con el motivo **«Devolución del cliente»**, que se ofrece como chip en el prompt de anulación junto a «Cliente se arrepintió», «Error de registro», «Error de precio» y «Producto dañado» (el campo libre sigue existiendo); el informe de anulaciones sigue agrupando por motivo, así las devoluciones se distinguen de los errores. ADR-0007 retirada. Los respaldos viejos que traigan devoluciones avisan al importar que esos registros no se restauran; la salida de caja de una devolución vieja aparece en el libro como ajuste de caja (el dinero sí salió) sin revertir el ingreso de esa venta.

### Fixed

- **La bajada de la nube ignoraba todas las filas** (2026-12-10, bug real): `sync_tirar` devuelve el id como `registro_id` (`select * from sync_registros`, migración 0001) pero el cliente esperaba `id` y `esValida` descartaba cada fila en silencio — ningún segundo dispositivo podía descargar nada de la nube y el login online de empleado nuevo fallaba siempre con «sin-registro». Ahora `clienteNubeDe.tirar` mapea `registro_id` → `id` (se conserva `version` para el cursor y el resto de campos). La subida no cambia. Tests en `tests/sync-tirar-registro-id.test.js` (3 tests: mapeo, respeto de `id` y vuelta completa que baja el registro del empleado).

- Lote UX-2 (2026-12-06): E15 — las recomendaciones sin destino (Buena semana, Viernes por la tarde, Sábado por la mañana, Cierre del día) ya no parecen botones ni son clicables (antes el toque intentaba navegar a una ruta nula); E18 — pista visible en Inventario: «Mantén pulsado un producto para editarlo o archivarlo»; E19 — los estados vacíos de búsqueda de Ventas y Compras llevan el botón «Crear producto en Inventario», que abre Inventario con el formulario de crear y el nombre buscado ya escrito (`?crear=1&nombre=…`); P19 — la etiqueta «Desde {periodoInicio}» del Inicio pasa a «Período actual desde …» bajo la fila de estadísticas del período, la hoja «Compartir lista» pasa a «Compartir precios» con «Compartir lista de precios», «Copiar lista de precios» y «Compartir existencia», «Sin caja» pasa a «Fuera de caja» en el historial único, y el candado del lote con ventas en Compras ya explica su motivo (title + toast «No se puede editar: el lote ya tiene ventas»); «Actualizar cuadre», el aporte inicial deshabilitado al editar y el bloqueo si los porcentajes superan el 100% ya estaban hechos y se verificaron, no se rehicieron; P20 — quitar una línea del carrito ya no pide confirmación (solo «Limpiar carrito»), los estados vacíos explican y proponen acción, y la búsqueda de Ventas distingue «Sin coincidencias» de «Sin stock»; P21 — sentence case en títulos y botones, tildes («Período actual», «Categoría», «% participación», «Anomalía descartada», «Aporte inválido», «Monto inválido», textos de recomendaciones), abreviatura de período coherente («Sem» → «7d», misma ventana de 7 días que el «7d» de Resúmenes), «Margen (período)» en el Inicio y nombres de sección coherentes entre menú, vista y manual (el grupo del menú se queda «Finanzas»: la agrupación «Dinero» de la auditoría no encaja con el menú actual, donde Fiados vive en «Tienda» y Caja/Resúmenes/Turnos en «Finanzas»). Tests en `tests/lote-ux2.test.js` y actualización de los tests que fijaban los textos viejos.

- Lote de corrección C2 (cuadre/cierre/ganancia, 2026-12-06): E3 — ninguna escritura con fecha anterior a `periodoInicio` puede modificar un período cerrado (gasto, anulación de venta/ítem, ajuste; barrera en el store y la UI no ofrece la acción); E4 — el efectivo esperado del turno incluye abonos de fiado, aportes, gastos de caja, retiros y movCaja del rango, sin duplicar espejos; E5 — los ítems sin `lotesUsados` (o con cantidades que no suman) ya no desaparecen de las filas del cuadre y quedan marcados «sin desglose FIFO»; E6 — el stock mostrado es el actual, excluido de los totales de cuadres históricos, y el cuadre de un período cerrado lee `valorInventario` del cierre; M1 — test de invariante de ganancia bruta (Σ v.ganancia == Σ por ítem == cabecera del cuadre == ganancia del cierre); M5 — `gananciaItem` del store delega en el servicio FIFO (una sola fuente de verdad); M7 — `cerrarPeriodo()` bloquea con turno abierto salvo confirmación explícita.
- Scroll pegado tras cerrar un modal de confirmación: el bloqueo de scroll del body no se liberaba (reka-ui restauraba `overflow: hidden` después de la limpieza del store). Ahora el bloqueo guarda y restaura la posición del scroll y hay una red de seguridad tras cada cambio de ruta — 2026-12-06.

## [7.0.1] - 2026-12-10

### Fixed

- **OTA: el manifiesto ya no exige un APK de la misma versión que el bundle** (2026-12-10, por orden de Alain: publicar la 7.0.1 para probar el OTA). Hasta ahora `minNativeVersion` era la versión del bundle, así que un APK 7.0.0 rechazaba el bundle 7.0.1 con motivo `apk-viejo` y la OTA nunca podía entregar nada sin reinstalar el APK. Ahora `package.json` trae `otaMinNativeVersion` (7.0.0, el primer APK con el plugin LiveUpdate) y el manifiesto lleva ese piso: el bundle 7.0.1 lo recibe cualquier APK 7.0.0 o más nuevo. El piso solo se sube cuando un bundle necesite código nativo más nuevo. Tests en `tests/ota-lote-o4.test.js` (4 tests nuevos). Docs: `docs/ACTUALIZACIONES.md`.

### Changed

- Versión 7.0.1 (OTA, sin APK nuevo: el APK 7.0.0 instalado sigue valiendo; el próximo APK llevará la 7.0.1). El bundle 7.0.1 trae lo de `main`: la credencial de empleado indefinida y la corrección de docs.

## [7.0.0] - 2026-12-10

### Changed

- Salto a 7.0.0 sin cambio de comportamiento ni de esquema (Dexie sigue en 17): `versionCode` de Android pasa a 70000 y el manifiesto OTA exige ese mínimo. Publicación por orden de Alain (2026-12-10) con la checklist de dos teléfonos reales pendiente de verificar (tiempo real en vivo y scroll).

## [6.0.0] - 2026-11-25

Primera versión registrada en el historial disponible de este repositorio
(el historial anterior no está en este clon). Los cambios del 2026-11-27
y 2026-11-28 se publicaron sin subir el número de versión.

### Added

- Cuadre por turno: abrir con efectivo inicial, cerrar con contado y
  diferencia, historial (base de datos v12, tabla `turnos`) — 2026-11-28.
- Modo empleado: solo Ventas, salida solo con PIN del dueño — 2026-11-28.
- Sincronización de turnos en la nube (Supabase) y por WiFi (16 tablas
  sincronizables) — 2026-11-28.
- Nuevo icono de la app: tiendita con toldo y bolsa, fondo azul, sin texto
  y sin el punto verde (PWA y APK) — 2026-11-28.
- Actualizaciones OTA manuales (DIY): manifiesto y paquetes en GitHub
  Pages, botón «Buscar actualizaciones».
- Sincronización por WiFi directo con código de 6 dígitos y QR.
- Contabilidad completa (partida doble, balance, flujo de caja), socios con
  reparto proporcional, reportes PDF y dashboard con anomalías.

### Changed

- La base de datos local pasa a la versión 12 (tabla `turnos`).
- La sincronización pasa de 15 a 16 tablas sincronizables.

### Removed

- Telegram eliminado por completo (código, worker, tests y secreto de CI)
  el 2026-11-27, por decisión del propietario. La sincronización de
  Supabase y WiFi lo sustituye. Ver `docs/decisions/0005-eliminar-telegram.md`.
- La cola de Telegram (`tgQueue`) se borra de verdad de la base de datos
  en la versión 11.

### Fixed

- Siete rondas de arreglos de tests que bloqueaban el despliegue
  (2026-11-28); la causa real era el bloqueo de intentos de clave que se
  fugaba entre tests. Despliegue real en verde con el commit `bc0ed5c`.

### Security

- PIN con hash PBKDF2-SHA256 y bloqueo por intentos.
- Respaldos cifrados AES-256-GCM con PBKDF2 de 600.000 iteraciones.
- Archivo `.env` purgado del repositorio público y de todo su historial
  el 2026-11-28 (solo tenía 3 variables sin credenciales; no hubo nada
  que rotar).
