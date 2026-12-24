# Mejoras pendientes — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-22 (Compras: crear desde la búsqueda y precio de venta editable en la compra, ver sección siguiente. Antes, 2026-12-16, oleada 4 HECHA — deuda grande: agregados de arranque, god components, CSP sin `unsafe-inline`, notificaciones programadas; cifrado completo de IndexedDB documentado sin implementar, ver sección oleada 4. Antes, oleadas 1, 2 y 3 HECHAS — datos/sync/seguridad, Ventas/UX/a11y y Tests/CI/docs/release v7.1.0 —, ver secciones siguientes; antes: arreglos de contabilidad y resúmenes de la prueba en dos pestañas: falsos positivos de «Ventas en conflicto», fechas desplazadas un día, Libro Diario que no seguía el período, dos definiciones de ganancia en Inicio, recuento con anuladas y truncado de la línea de lote; comparación de dos períodos lado a lado anotada como pendiente) · **Estado:** vigente (roadmap de facto)

Análisis del código en el commit `763d65e` (2026-11-27), revisando arquitectura,
rendimiento, UX, seguridad y tests contra el código real. No es una lista de
fallos graves: hoy la app funciona bien porque una tienda tiene pocos datos.
Casi todo lo de aquí es deuda que crece con el uso, o fricción diaria para el
tendero. Ordenado por prioridad: primero lo que evita perder dinero o datos,
después lo que ahorra toques cada día, y al final lo interno.

> No incluye el `.env` trackeado en el repo público (alerta aparte, pendiente
> de decisión) ni el bug del menú «Más» (ya arreglado el 2026-11-27).
>
> **Nota 2026-11-28:** lo del `.env` ya está resuelto (purgado del repo y de
> todo su historial; no tenía credenciales). Queda pendiente del propietario
> borrar el Worker tienda-proxy en Cloudflare y revocar el token del bot.
>
> **Decisión 2026-12-01: eliminar Capgo por completo de la app.** Capgo no
> pudo verificar el pago (aviso del 2026-12-01) y la facturación no se puede
> actualizar desde Cuba, así que no se paga Capgo: se elimina. **HECHO el
> 2026-12-03 (oleada P0-5, commit `chore(ota): eliminar Capgo por completo
(P0-5)`):** dependencia `@capgo/capacitor-updater` 8.54.2 eliminada de
> `package.json` y `package-lock.json` (sin subir otras dependencias),
> `src/sync/ota.ts` y `tests/ota.test.js` borrados, config
> `CapacitorUpdater` quitada de `capacitor.config.json`, llamadas
> eliminadas de `src/main.ts` (`inicializarOTA()`), `StatusPanel.vue`
> (sección 1 entera) y `AjustesModal.vue` (grupo «Actualizaciones»),
> sección OTA de `tests/ui-transversal.test.js` eliminada (se conserva el
> test de GitHub/cierre de StatusPanel), `https://api.capgo.app` quitado
> del CSP de `index.html`, paso OTA (`updates.json` + zip) y variables
> `BUILD_VERSION`/`VITE_APP_BUILD` quitados de `deploy.yml` (el workflow
> sigue: quality + e2e → build web/PWA + Pages → APK release firmado),
> referencias en `android/` (`capacitor.build.gradle`,
> `capacitor.settings.gradle`), campos `versionApp`/`versionPendiente` de
> la config y declaración `VITE_APP_BUILD` de `src/env.d.ts` eliminados,
> y doc actualizada (`ACTUALIZACIONES.md` reescrita: PWA se actualiza
> sola con el service worker al recargar, APK por reinstalación manual
> desde GitHub Releases; `CONFIGURACION.md`, `DESARROLLO.md`,
> `docs/README.md`, `INSTALACION.md`, `RUEDAS-REINVENTADAS.md`). Sin
> reemplazo OTA propio. La nota del `appId` que no coincide
> (`com.tiendapro.tiendapro` frente a `com.tiendapro.app`) queda sin
> efecto al eliminar el plugin.
>
> **HECHO en la oleada 4 (2026-12-16):** `'unsafe-inline'` fuera de
> `style-src-attr` (ahora `'none'`); ver la sección oleada 4. La nota
> original decía: **Pendiente (no hecho en P0-5 ni en P1-D):** quitar `'unsafe-inline'` de
> `style-src-attr` en el CSP de `index.html`. Conteo re-medido en la
> oleada 3 (2026-12-15; la auditoría decía 539 en 26 archivos):
> **557 ocurrencias de `style="..."` en 30 archivos de `src/`**
> (546 estáticas en 27 archivos + 11 `:style=` dinámicas; método:
> regex `style="` sobre todo `src/`, las dinámicas son las que llevan
> `:` delante). En P1-D eran 283 en 21: creció con la app. Quitarlo
> rompería todos esos estilos y exigiría moverlos a clases CSS:
> queda pendiente por esfuerzo, no por olvido. Impacto bajo: es
> atributo de estilo, no script (`script-src 'self'` sin
> `unsafe-inline`/`eval`). `https://api.capgo.app` sí se quitó de
> `connect-src` en P0-5.
>
> **Nota 2026-12-07:** ya hay reemplazo OTA en implementación (OTA
> autoalojada con Cloudflare Pages, ADR-0010): el plugin es
> `@capawesome/capacitor-live-update`, con firma RSA desde el día
> uno y descarga con pausa/reanudación. La v7.0.0 exige reinstalar el
> APK una vez.

## Compras: crear desde la búsqueda y precio de venta (2026-12-22): HECHO

Petición de Alain (la app «como demasiado» para una sola persona;
estas dos fricciones diarias fuera, sin quitar funciones):

1. **Crear el producto si la búsqueda de Compras no lo encuentra.**
   El vacío de búsqueda ofrece **Crear «nombre buscado»** (antes
   «Crear producto en Inventario»): abre el formulario existente con
   el nombre precargado, el producto nace **SIN stock ni coste**
   (regla intacta) y al guardar el flujo continúa solo a la compra
   de ese producto (`origen=compras` en `InventarioView.guardarProducto`,
   sin el diálogo de oferta; desde Ventas y desde Inventario la
   oferta sigue como estaba).
2. **Modificar el precio de venta desde la compra.** El formulario
   cantidad/costo muestra el precio de venta actual y el botón
   **Modificar precio de venta** abre un editor en el sitio; guardar
   va por la misma vía que Inventario
   (`useProductosStore.guardarProducto` con `editId`:
   `productoSchema` —precio finito y > 0— y escritura con `P()`, con
   su entrada en `cambios` para sync), conservando el resto de
   campos del producto y sin tocar la cantidad ni el costo
   tecleados.

Tests: `tests/compras-crear-y-precio.test.js` (flujo A completo
Compras→crear→compra con lote; flujo B guardar/inválido/cancelar con
cantidad y costo intactos y entrada en `cambios`) y
`tests/compras-crear-y-precio.spec.ts` (ambos flujos en Chromium
contra el preview). Manual al día (sección Compras e Inventario).

## Oleada 1 P1 — datos/sync/seguridad (2026-12-15): HECHO

Auditoría del 2026-12-15 sobre v7.0.2; los 8 puntos quedaron hechos y
con tests (`tests/oleada1-datos-sync-seguridad.test.js`, 15 tests, más
ajustes en wifi-senal, validación-servidor y empleados-esquema):

1. **Filas rechazadas por el servidor:** el cliente consume
   `sync_empujar_detalle` (0006); lo rechazado no cuenta como enviado,
   deja descarte `rechazado-servidor` con el motivo, avisa en el
   resumen y entra en cuarentena visible (`nube_cuarentena`) con
   reintento acotado a 3 intentos: el cursor avanza, sin bucle
   infinito, y si la fila se corrige y se acepta sale sola.
2. **Clientes sincronizan** (nube y WiFi; migración 0007 APLICADA el
   2026-12-15 y verificada: CHECK de 22 tablas y funciones presentes):
   fusión por nombre normalizado (sobrevive el id menor, campos del
   más nuevo rellenando huecos, fiados re-enlazados, descarte
   `fusionado-cliente`). Sin migración Dexie: clientes ya existía
   desde v14 y el esquema sigue en v17. Respaldo/export/import ya los
   incluían.
3. **Ventas en conflicto con pantalla:** ruta `/ventas-conflicto`
   propia (`VentasConflictoView.vue` + `BloqueConflictos`) registrada
   siempre, entrada en «Más» con contador; confirmar como
   fiado/encargo o anular, sin reactivar cuentas (ADR-0015).
4. **Sala WiFi separada del código (SEG-P1 cerrado):** id de sala
   aleatorio de 128 bits; el código de 6 dígitos solo abre el anuncio
   cifrado (PBKDF2 600.000 + AES-256-GCM, máx. 10 anuncios) en un
   canal de encuentro nombrado por huella. QR sin internet y entre
   versiones; código entre versiones distintas no une (documentado en
   SINCRONIZACION.md y SEGURIDAD.md). Límite de 3 intentos intacto.
5. **`preImportBackup` cifrado** como el autosave (sobre AES-256-GCM);
   las copias viejas en claro se siguen leyendo. Si el cifrado falla
   no se guarda nada en claro.
6. **Tablas de equipo dormidas no viajan** con la llave apagada
   (empleados, dispositivos, miembros, avisos): ni suben ni bajan ni
   se aplican; el cursor avanza y queda el marcador
   `equipo_resubida_pendiente` para subir el estado completo al
   reactivar. Los `claveHash` ya no salen sin necesidad.
7. **OTA y PIN:** el manifiesto exige origen
   `tienda-pro-ota.pages.dev` y tamaño ≤ 25 MB; CI verifica tras el
   build (web y OTA) que ningún token de GitHub entre en el bundle
   (`scripts/verificar-sin-token-github.mjs`); el PIN legacy en claro
   migra a hash al cargar (aunque esté desactivado) y tras verificar.
8. **«Allow new users to sign up» de Supabase: desactivado y
   verificado el 2026-12-15** desde aquí con la credencial registrada
   del conector (`disable_signup: true` releído tras el cambio; el
   login Google/correo existente no se afecta). Al reactivar cuentas
   de empleado hay que re-habilitarlo (nota en ADR-0015).

Pendiente honesto de esta oleada: la prueba en vivo en dos teléfonos
reales (sala WiFi nueva por código, clientes y conflictos en pantalla)
sigue sin hacerse desde la VM; queda en la checklist de `PRUEBAS.md`.

## Oleada 2 — Ventas/UX/a11y y decisiones cerradas (2026-12-15): HECHO

Auditoría del 2026-12-15 (ventas/UX); los puntos 9-11 quedaron hechos
y con tests (`tests/oleada2-ventas-ux.test.js`, 17 tests, más ajustes
en accesibilidad, navegación y socios):

1. **Punto 9 — botón atrás de Android cubre los diálogos locales.** El
   formulario de producto y la hoja Editar/Archivar (Inventario), el
   modal de abono (Fiados y ficha de cliente, ahora componente
   compartido `AbonoFiadoModal.vue`) y el escáner (Ventas) se
   registran en el UI store mientras están abiertos
   (`useDialogoLocal`); atrás cierra el de encima antes de navegar y,
   si hay algo tecleado, pide confirmación antes de descartarlo (como
   el cobro). La cadena de atrás vive en
   `useUIStore.manejarBotonAtras` (con tests; `main.ts` solo navega o
   minimiza) y desde la ficha de un cliente (`/clientes/:id`) atrás
   vuelve a la lista de clientes.
2. **Punto 10 — lo diario primero y fricción fuera.**
   - Caja: la tarjeta Merma/gastos/arqueo (con sus formularios) va
     sobre socios/reparto, y el formulario de socio arranca
     colapsado si ya hay socios (desplegable con un toque; sin
     socios se muestra para crear el primero; al editar se abre).
   - Resúmenes: el Libro Diario arranca en el período del cuadre y
     lo sigue mientras no se toquen sus fechas; tocarlas lo
     desengancha (filtro independiente) y el texto de la tarjeta
     dice en qué estado está, con botón «Usar el período del
     cuadre» para re-engancharlo. Manual y tests dicen lo mismo.
     Nueva tarjeta **Comparar dos períodos**: A y B con atajo
     (Hoy/7 días/Mes/Mes anterior/Año) o fechas a mano, lado a lado
     ventas, nº de ventas, costo, ganancia bruta, gastos, mermas y
     ganancia neta con diferencia y %, usando la misma cabecera de
     cálculo que el cuadre (`totalesRango` en `useCuadre.ts`).
   - Abonar/Saldar desde la ficha del cliente sin salir de ella.
   - Acciones de fiados (y `link-btn` en general) a 14 px, alto
     táctil de 44 px intacto.
   - Al crear un producto se ofrece «Registrar compra de este
     producto» (Compras con el producto seleccionado); si se venía
     de Ventas, también «Volver a la venta» con el carrito como
     estaba, y al guardar esa compra se vuelve a Ventas con el
     producto en el carrito. El producto sigue naciendo SIN stock.
   - Etiquetas TalkBack con nombre en Editar/Eliminar/Quitar/
     Anular/Abonar/Saldar (socios, gastos, compras, carrito, hoja de
     producto, fiados y ficha). Interruptor de 46×26 a 52×32 px.
   - Manual al día (título sin versión vieja, arqueo de un toque,
     orden de Caja, comparar períodos, ficha de cliente).
3. **Punto 11 — decisiones.** E8 CERRADO como «compras solo en efectivo»,
   coherente con ventas y gastos (ADR-0012 ya lo resolvía así; la
   tabla de disposición decía ABIERTO y la UI no lo decía: ahora
   Compras lo dice y los docs coinciden). No se abre
   transferencia/crédito en compras.
   - **I15 mayorista/minorista: NO implementado, pendiente de
     decisión concreta de Alain.** ADR-0012 solo registra el hecho
     de negocio «sí mayorista»: no dice si el precio mayorista es
     por tipo de cliente o por cantidad/umbral, ni qué campo llevaría
     el producto, ni cómo se elige al vender. Inventarlo sería
     decidir por él; queda documentado abajo.
   - **Sin decisión, NO implementados** (no inventar decisión de
     negocio): I2 flujo de caja, I5 conteo físico, I10 ventas en
     espera, I11 fotos, I12 variantes, I13 fidelidad, I14
     vencimiento de lotes, I18 pagos divididos y N10-N15. Siguen en
     la tabla de disposición como pendientes de decisión de Alain.

## Oleada 3 — Tests/CI/docs/release (2026-12-15): HECHO

Auditoría del 2026-12-15 (tests/CI, rendimiento y seguridad); los
puntos 12-14 quedaron hechos y la versión sube a **7.1.0**
(versionCode 70100, piso nativo OTA 7.0.0 sin cambios; minor porque
las oleadas 1-2 añaden funciones visibles, no solo arreglos):

1. **Punto 12 — Playwright en CI y trinquete.** Las 12 specs
   `.spec.ts`/`.e2e.ts` (63 tests, axe en navegador real) corren
   gateadas en el job `playwright-specs` de `e2e.yml` (preview +
   Chromium, sin `continue-on-error`; el deploy exige el workflow
   entero). Specs caducas arregladas sin aflojar aserciones: puertos
   por defecto unificados a 4173 y la CSP sin
   `upgrade-insecure-requests` (quitado a propósito el 2026-12-07)
   afirmada como ausente en `seguridad-b8`. Trinquete de cobertura
   según lo medido en CI (líneas 84,8 / funciones 80,53 / statements
   82,46 / branches 74,91): branches 64 → 72 y functions 75 → 78.
   `npm audit` de Quality revisado: 9 vulnerabilidades, todas de
   tooling transitivo; cross-spawn 7.0.6 → 7.1.2 (critical) y
   minimatch/glob/tar actualizados dentro de rango; el resto
   (glob/minimatch de workbox-build y js-beautify, tar 7.5.24 de
   @capacitor/cli) documentado en `DEPENDENCIAS.md` sin arreglo
   compatible (el `--force` bajaría vite-plugin-pwa a 1.1.0).
2. **Punto 13 — precache con presupuesto, versiones exactas y
   residuos.** Precache medido: 1.926,10 KiB (130 URLs únicas) →
   **1.738,44 KiB (127)** tras sacar del precache las capturas del
   manifiesto (~180 KiB) y el worker de MSW, y quitar el
   `includeAssets` que duplicaba iconos/capturas en el manifiesto.
   Presupuesto **1.775 KiB** medido en CI tras el build
   (`scripts/medir-precache.mjs`, gate en `quality.yml`, aviso al
   99 %). Las 9 dependencias runtime con `^` quedan en versión
   exacta (D-M2; Capacitor sigue `^8.x`). Dynamic imports
   inefectivos de `backupFolder` (en `nube.ts`) y `recarga` (en
   `useRedTiendaStore.ts`) a estáticos — ya estaban en el grafo
   inicial — y gráficos/insights sin `new Date()` crudo: límites de
   calendario en `utils/fecha.ts` y filtros por timestamp
   (`tests/oleada3-fechas.test.js`). Build sin warnings de dynamic
   import.
3. **Punto 14 — documentación y release.** Manual al día (clientes
   que sincronizan, Ventas en conflicto visible solo si hay alguna,
   Resúmenes con sus 4 tarjetas y sin «Actualizar cuadre»),
   `PRUEBAS.md` reescrita (OTA Cloudflare piso 7.0.0, suites
   Playwright/stress/Matrix, checklist A13 solo si las cuentas se
   reactivan y checklist exacta de teléfono real: OTA recibida,
   login Google PKCE+state, dos teléfonos nube/WiFi/QR, Realtime +
   5 casos de aislamiento 0004, cambio de teléfono E2E, scroll
   pegado, notificaciones nativas/push), `SEGURIDAD.md` (cuentas
   dormidas, sala WiFi nueva, sign-up desactivado), ADR-0010 (la
   OTA ya publica) y conteo CSP re-medido (557 `style="` en 30
   archivos; ver nota de P0-5). Release **v7.1.0** con APK firmado
   por el job existente (tag `v7.1.0`).

Pendiente honesto de esta oleada: la checklist de teléfono real
entera (OTA recibida, PKCE+state, dos teléfonos, Realtime,
notificaciones) sigue sin hacerse desde la VM; queda exacta en
`PRUEBAS.md`.

## Oleada 4 — Deuda grande (2026-12-16): HECHO (con un pendiente honesto)

Última oleada de «Arregla todo», puntos 15-17. Versión **7.2.0**
(versionCode 70200, piso nativo OTA 7.0.0 sin cambios; minor porque
las notificaciones programadas son función visible nueva, no solo
refactor):

1. **Punto 15 — arranque con agregados Dexie.** `cargarInicioStores()`
   ya no materializa las tablas de historial: carga enteras solo
   `cfg`, `productos` y `lotes` (catálogo, que stock/FIFO y las
   alertas leen fila a fila) y calcula el resto en streaming con
   `each()` (`src/stores/agregadosArranque.ts`): ventas, compras,
   gastos, ajustes, movCaja, capital, retiros, socios y cierres.
   Los getters de cada store leen el agregado mientras su tabla no
   esté cargada y vuelven al array completo —con idénticos totales—
   cuando su vista la asegura. Medido en
   `tests/oleada4-arranque-agregados.test.js` con 3.000 ventas
   históricas y casos borde (anulada, transferencia, tardía
   resuelta, conflicto, merma, sobrante, socio inactivo, retiros de
   capital/ganancia, dos cierres): antes 3.021 filas materializadas
   al arrancar, ahora **0** en las 9 tablas de historial, y totales
   idénticos antes y después de cargar las tablas enteras (saldo de
   caja, ganancia neta/disponible, series y top de gráficos,
   conflictos). Honestidad: las recomendaciones/insights aseguran el
   historial en idle tras el primer pintado, así que el historial
   acaba en memoria si la app se queda abierta en Inicio; lo que ya
   no hace es bloquear ni pesar en el arranque. La búsqueda global
   asegura sus tablas al abrirse, no al arrancar.
2. **Punto 16 — god components, types, styles, duplicación, código
   dormido.** Extracciones sin cambio de comportamiento ni UI:
   VentasView 1486→1178, CajaView 1350→1064, SyncWifi 1153→676,
   ResumenesView 1173→939, AjustesModal 967→858, `sync/nube.ts`
   1175→794, App.vue 871→725, useNubeStore 862→606, CuentaNube
   845→756, InventarioView 958→871, useVentasStore 837→695
   (composables en `views/ventas|caja|resumenes|inventario/`,
   `components/syncWifi|cuentaNube|ajustes/`, `stores/nube|ventas/`,
   `sync/tiposNube.ts` + `sync/cuarentenaNube.ts`,
   `components/AvisosDatosApp.vue`). `types/index.ts` 893→15 líneas
   re-exportando 7 módulos por dominio; `styles.css` 3406→11 líneas
   de `@import` en el orden original (8 archivos por sección +
   `utilidades.css`). `ETIQUETAS_METODO_PAGO` queda en una sola
   definición canónica (`types/ventas.ts`, con `etiquetaMetodoPago`);
   recibo y Ventas la consumen. Todos los stores migran a
   `crearRegistroCargas`. Código dormido de empleados: el build
   emitía los chunks `EquipoView`/`TiendaAhoraView`/
   `TurnosEmpleadosView` (~25 KiB) y entraban en el precache; ahora
   se excluyen con `globIgnores` en `vite.config.ts` sin borrar
   código, y ADR-0015 tiene **fecha de caducidad 2027-06-30**
   (reactivar, borrar o renovar con motivo; al reactivar hay que
   quitar los `globIgnores`). Precache: 1747,98 KiB con los chunks
   dormidos → **1723,60 KiB** (125 entradas), bajo el presupuesto de
   1775 KiB sin tocarlo.
3. **Punto 17 — CSP, cifrado, notificaciones.** CSP: los **546
   atributos `style=` estáticos** (de los 557 medidos en la oleada 3)
   viven ahora en 223 clases utilitarias deduplicadas
   (`src/styles/utilidades.css`, especificidad triple para
   reproducir la precedencia del inline sin `!important`); 4
   dinámicos convertibles (girar chevron, atenuar archivado, mensaje
   de respaldo) pasaron a clase condicional. Quedan **7 `:style`
   calculados** (anchos %, `translateY` del pull-to-refresh,
   `fontSize` de la vista previa, tamaño/color de icono): Vue los
   aplica por CSSOM (`el.style`), que `style-src-attr` no gobierna,
   así que la CSP lleva **`style-src-attr 'none'`** sin
   `unsafe-inline`, verificado en el e2e de seguridad (sin
   violaciones y con el estilo dinámico aplicado). Notificaciones:
   **programación real** con LocalNotifications
   (`src/services/notificacionesProgramadas.ts`): arqueo a su hora,
   fiados a las 9:00 del vencimiento (o mañana si ya vencieron) y
   stock bajo mañana 9:00, con IDs estables que se reprograman o
   cancelan en cada chequeo y al desactivar; `POST_NOTIFICATIONS`
   explícito en el manifiesto (el plugin ya fusiona también
   `SCHEDULE_EXACT_ALARM` y `RECEIVE_BOOT_COMPLETED`). Tests con
   mock en `tests/oleada4-notificaciones-programadas.test.js` (10).
   **Cifrado completo de IndexedDB/Keystore: NO implementado**,
   diseño y motivos en `SEGURIDAD.md` («Cifrado completo de
   IndexedDB y clave en Keystore: diseño»): sin pantalla de bloqueo
   la clave viajaría con los datos, el plugin de Keystore vigente
   pide Capacitor 9 (la app va en 8.6), SQLCipher exigiría migrar
   de Dexie a SQLite y no existe en web, y una migración de cifrado
   interrumpida por un apagón podría dejar a Alain fuera de sus
   datos. Recomendación registrada: Capacitor 9 → clave del autosave
   y sesión a Keystore → decidir pantalla de bloqueo → entonces
   `dexie-encrypted` con clave en Keystore y migración verificada.

Pendiente honesto de esta oleada: el cifrado completo (arriba, con
diseño) y la checklist de teléfono real, que suma la verificación de
las notificaciones programadas con la app cerrada (`PRUEBAS.md`).

## Estado de implementación

Implementación por oleadas a partir del 2026-11-28 (sin commit aún; el padre
hace commit y push al final tras verificar).

**Oleada 1 — Seguridad y Ventas/cobro (terminada 2026-11-28):**

- 1.1 PIN con bloqueo (5 fallos → 1 min, duplicando hasta 15 min, persistido) y mínimo 4 dígitos: HECHO.
- 1.2 Importar respaldo nunca sobrescribe pin/pinActivo; cfg validada campo a campo: HECHO.
- 1.6 Deep link con state/nonce (TTL 10 min, un solo uso): HECHO (sin verificar en dispositivo real si Supabase preserva el state hasta `tiendapro://auth`; verificación en la checklist A13 de `PRUEBAS.md`, pendiente de dos teléfonos reales).
- 1.7 Sync WiFi con código de emparejamiento de 6 dígitos y handshake con huella SHA-256: HECHO.
- 1.8 Sync valida contenido remoto con `validarFilaRemota()`; lo inválido va a `descartes` (motivo `remoto-invalido`, no restaurable): HECHO.
- 1.9 Mínimo 100 000 iteraciones PBKDF2 al importar; 5 intentos de contraseña y espera de 1 min: HECHO.
- 1.10 Cerrar sesión borra datos locales: HECHO la función (`salirDeNube` con `borrarDatosLocales`) y HECHO el diálogo de confirmación + PIN en CuentaNube.vue (oleada 2): el PIN protege el botón de borrar en sí, no solo la entrada al diálogo; cancelar o PIN incorrecto no borra nada. Tests en `tests/cuenta-nube-salir.test.js` (8 tests).
- 1.11 Export plano sin hash del PIN; `window.__app`/`Log` solo en DEV (falta `window.db`, que se pone en db.ts — oleada 2); Eruda eliminada; CSP sin jsdelivr y con supabase.co + Google; logs redactados: HECHO. Cifrado en reposo del autosave/`backupAuto`: HECHO en la oleada P2-C (commit `feat(seguridad): oleada P2-C, autosave y backupAuto cifrados en reposo (1.11)`); el cifrado completo de IndexedDB queda pendiente (ver 1.11).
- Capgo `appId`: SIN EFECTO desde el 2026-12-03 (oleada P0-5): el plugin se eliminó por completo, así que la discrepancia (`com.tiendapro.tiendapro` en el plugin frente a `com.tiendapro.app` de la app) ya no existe.
- 2.1 Buscador que no se cierra al añadir: HECHO, y REVERTIDO 2026-12-01 por petición del usuario: al seleccionar un producto la búsqueda se cierra y se limpia el texto.
- 2.2 Confirmar pago valida lo recibido siempre (campo «Dinero recibido» visible): HECHO, y CAMBIADO 2026-12-01 por petición del usuario: el recibido es opcional; vacío = pago exacto, sin vuelto. Si se escribe un monto menor que el total, sigue pidiendo confirmación de falta.
- 2.3 «Limpiar carrito» y × de línea con confirmación: HECHO.
- 2.4 Ajuste de inventario con confirmación (lotes FIFO detallados): HECHO.
- 2.5 Atajos de billetes (+1 por denominación, «Monto exacto»): HECHO.
- 2.6 Errores en lenguaje claro (fifo, cobro, compras, inventario, ventas): HECHO en los sitios tocados.
- 2.9 Estados de carga en export/import (botones «Exportando…»/«Importando…»): HECHO. PDF «Generando PDF…»: HECHO.
- Pendiente de la oleada 1: actualizar `tests/logger.test.js` (afirma el comportamiento anterior que la redacción debe impedir) y 14 tests que afirman comportamientos viejos (`fifo`, `property`, `inventario-ui`, `ventas-ui`) — oleada 3 (tests).

**Oleada 2 — terminada:** Sync y persistencia de Supabase + Código interno.

- Persistencia de sesión (requisito extra, prioritario): HECHO. Cliente con `persistSession`/`autoRefreshToken` explícitos; `restaurarSesionNube()` al arrancar; ante fallo de refresh transitorio NO se cierra sesión (reintenta, estado «Reconectando…»); solo se cierra si Supabase dice `refresh_token_not_found`/`invalid_grant`. Comprobado con tests de cliente falso (sesión restaurada tras «reinicio», refresh fallido no cierra sesión).
- 3.1 Sync de fondo cada 45 s con sesión activa y online (aunque el panel esté cerrado): HECHO.
- 3.2 Aviso visible (toast con «Sincronizar ahora») cuando la sync de fondo falla: HECHO.
- 3.3 Indicador: rojo solo ante error real; «Sin conexión»/«Sin sincronizar» en ámbar; umbral de 10 min → 24 h; nuevo estado «Reconectando…»: HECHO.
- 3.4 Reintento con backoff (3 intentos, 1 s → 2 s → 4 s, solo errores transitorios): HECHO.
- 3.5 `compactar()` tras sync exitosa: HECHO en nube y en WiFi. Nube (`src/sync/nube.ts`): `compactar(enviadoFinal)` tras la vuelta, solo si el cursor `nube_enviado_hasta > 0`, en `try/catch`. WiFi (`src/sync/enlace.ts`, `comprobar()` en `sincronizarPorCanal`): `compactar(enviadoHasta)` solo cuando ambos sentidos cierran (`fin`/`fin-ok`), solo si `enviadoHasta > 0`, en `try/catch`; una sync fallida no compacta. Tests en `tests/wifi-compactar.test.js` (3 tests: éxito compacta, segunda sync sin nada nuevo no borra, sync fallida no compacta).
- 3.6 bulkGet en el motor de sync (precarga por tabla): HECHO.
- 3.7 Recordatorios de sync pendiente y deuda vencida (1/día): HECHO.
- Autosave atómico (temporal + rename) y aviso visible si falla: HECHO.
- Aviso de poco espacio (QuotaExceededError, 80 %/90 %): HECHO.
- 1.10 Diálogo al cerrar sesión (confirmación + PIN, borrar datos o conservarlos): HECHO (oleada 2; revisado 2026-11-28: el PIN ahora protege el botón de borrar en sí, no solo la entrada al diálogo).
- 4.1 Predicado de período centralizado (`enPeriodo`/`fechaMs` en fecha.ts, 8 sitios, sin `new Date` crudo): HECHO. Reutilización parcial: `generarReporte`/`cerrarPeriodo` siguen con sus propios totales porque usan rangos arbitrarios, no el período actual.
- 4.2 Pre-parseo de fechas a timestamp en insights/cuadre/historial: HECHO.
- 4.3 Insights optimizado (Map por id, sin `find()` en bucles) + debounce del recálculo (250 ms, maxWait 1 s): HECHO. El punto rojo se actualiza como mucho 250 ms después del último cambio (1 s en ráfagas continuas); las reglas y la lista son las mismas.
- 4.4 Libro diario con debounce/coalescing (250 ms, promesa compartida): HECHO.
- 4.5 Esquema Dexie por composición (base + overrides), esquema efectivo idéntico por versión: HECHO. Hallazgo: la v10 nunca borró realmente `tgQueue` (en Dexie, omitir una tabla no la borra; haría falta `tgQueue: null`); el store vacío es inocuo pero la doc que dice que la v10 lo elimina no es exacta — resuelto 2026-11-28 con la v11 (`tgQueue: null`, borra el store de verdad).
- 4.6 Catch vacíos con log de contexto (formato.ts y archivos del grupo): HECHO.
- 4.7 `useBackupStore` god store: HECHO (oleada P2-D, 2026-12-04, commit «feat(refactor): oleada P2-D, partir backup store y SyncWifi; agregados pendientes»): partido en `src/stores/backup/` (6 módulos) con el store como fachada de 484 líneas y la misma API pública.
- 4.8 Carga inicial full-table: HECHO (2026-11-28, carga perezosa: el arranque solo lee las 12 tablas del Dashboard; `arqueos` y `distribuciones` se cargan al entrar a su vista; ver §4.8). Agregados Dexie evaluados y NO hechos en la oleada P2-D (2026-12-04, decisión documentada en §4.8; contrato en `tests/totales-arranque.test.js`).
- 4.9 Dynamic imports inefectivos eliminados (un solo mecanismo estático): HECHO.
- `window.db` solo en DEV (db.ts): HECHO.
- Limpieza sociosActivos/gastosOrdenadas: HECHO (salvo el re-filtro en ReportesView.vue:561, vista fuera del grupo — oleada 3).

**Oleada 3 — terminada:** Accesibilidad y tests.

- 5.1 Contraste ≥ 4,5:1 (variables `--pri-txt`/`--warn-txt`/`--ok-txt`, badges y textos oscurecidos en claro y oscuro) y textos críticos de 8-11 px subidos a ~11-12 px: HECHO.
- 5.2 Objetivos táctiles ~44 px (eliminar/editar/quitar, +/− de cantidad, cierre de buscador): HECHO (switches quedan en 46×26 px, por encima del mínimo WCAG de 24 px).
- 5.3 `<label>` asociados en los 8 formularios; PIN con teclado numérico + autocomplete: HECHO.
- 5.4 Botón atrás cubre Nube y WiFi (refs movidas a useUIStore; hayModalAbierto incluye todos los paneles): HECHO.
- 5.5 Arqueo enterrado al fondo de Reportes: HECHO (2026-11-28, reorganización de pestañas: el Arqueo quedó 2º, tras el Cuadre por Período, en ReportesView).
- 5.6 `:focus-visible` con anillo de 3 px, `prefers-reduced-motion`, h2 en las 8 vistas: HECHO. Toasts de error 6 s (avisos 5 s) con aria-live: HECHO.
- 3.5 `compactar()` tras sync WiFi: HECHO.
- 6.1 Tests inestables: HECHO (limpieza de las 20 tablas antes de cada test; `vi.useFakeTimers` no es viable: congela fake-indexeddb).
- 6.2 Huecos de cobertura: PARCIAL (accesibilidad: `tests/accesibilidad.test.js`, 15 tests, + axe-core básico en `tests/axe-basico.test.js`, 2 tests, desde P1-D; anular/arqueo/cierre/restaurar/notificaciones/autosave, 28 tests Vitest nuevos + spec funcional de 22 checks). Sigue pendiente: cambio de teléfono E2E, sync contra Supabase real y notificaciones nativas en Android. Los fallos a mitad de arqueo/cierre están cubiertos desde la oleada P1-A (ver abajo).
- 15 tests de comportamientos viejos actualizados: HECHO.

**Verificación final del coordinador (2026-11-28):** typecheck OK, lint OK, build OK, suite Vitest completa **80 archivos, 912 tests, todos pasan** (socios-ui 16/16 en aislamiento), smoke en Chromium real **16/16 TODO OK**. Sin commit ni push (lo hace el padre).

**Oleada P0-1 — Generador de claves Premium fuera del repo personal (2026-12-03): HECHO.**

- El generador de claves Premium NO pertenece al repo personal: es la llave maestra de licencias Premium, se servía con la PWA en el mismo origen y con «Recordar» guardaba el secreto en claro en `localStorage`. Eliminado: `public/generador-clave.html` borrado, y su botón/enlace (`AjustesModal.vue`, sección Sistema) y la función `abrirGeneradorClaves` eliminados. El generador vive solo en el repo comercial (`tienda-pro-premium`, `scripts/generador-clave.html`).
- Suite roja del commit `a398b51` (1059/1061) reparada: `tests/guarda-secretos.test.js:72` fallaba por el literal en `public/generador-clave.html:85` (nombre de clave de `localStorage`, no el secreto en sí, pero el test lo prohíbe); `tests/appicon.test.js` fallaba porque `AjustesModal.vue:406` usaba `<icon name="key">` sin registrar `Key` de `@lucide/vue` en `AppIcon.vue`. El icono `key` queda registrado en `AppIcon.vue` aunque el botón desaparezca, por si se usa en el futuro.
- Verificación: typecheck OK, lint OK, suite Vitest completa **97 archivos, 1060 tests, todos pasan** (commit «fix: eliminar generador de claves Premium del repo personal y registrar icono key», HEAD de `main`).

**Oleada P0-2+3 — Método de pago en el cobro y watchdog de cobro (2026-12-03): HECHO.**

- **Método de pago (P0-2):** el cobro ya no asume efectivo. Selector efectivo/transferencia/tarjeta en el modal de cobro (`VentasView.vue`, `useCobro.ts`); `Venta.metodoPago` en `src/types/index.ts` (las ventas viejas sin el campo se tratan como efectivo, también en respaldos viejos); solo el efectivo suma a `saldoCaja` (`useVentasStore.ventasEfectivoTotal`) y debita Caja en el Libro Diario; transferencia debita `Banco (transferencias)` y tarjeta, `Tarjeta` (`libroDiario.ts:cuentaDebeVenta`); el efectivo esperado del turno (`useTurnosStore`) también excluye las ventas no en efectivo. El dinero recibido y la calculadora de billetes solo se muestran en efectivo. En el historial, las ventas no en efectivo llevan su etiqueta (Transferencia/Tarjeta). `metodoPagoVentaSchema` en Zod y la importación de respaldos rechaza un `metodoPago` fuera del enum.
- **Decisión sobre 'fiado':** HECHO en la oleada de fiados (2026-12-04, ver oleada «Fiados» abajo): `fiado` ya se ofrece en la UI de cobro con cliente obligatorio y vencimiento opcional; la venta fiada crea el registro por cobrar, no entra a caja hasta abonarse, y los abonos entran a caja como ingreso con su asiento en el Libro Diario.
- **Watchdog (1.3, P0-3):** `conWatchdogVerificado` ya no hace una sola lectura al expirar el timeout: verifica con reintentos (6 intentos extra cada 400 ms, configurables) y un fallo transitorio de la verificación se reintenta en vez de rechazarse como timeout; si la promesa original resuelve durante la verificación, se devuelve su valor. Idempotencia en `useCobro.procesarVenta`: el id de la venta se persiste en `localStorage` (`ventaEnCursoPro`, con huella del carrito) ANTES de tocar la BD; un reintento con el mismo carrito reutiliza el mismo id y antes de procesar comprueba si esa venta ya quedó guardada (entonces cierra como éxito sin duplicar); la clave se limpia al confirmar éxito o venta ya guardada y se conserva en fracaso definitivo para el reintento. Doble toque/concurrente bloqueado con el guarda `procesandoVenta` (además del botón ya deshabilitado).
- Verificación: typecheck OK, lint OK, suite Vitest completa **98 archivos, 1080 tests: 1079/1080** en la última pasada (el único fallo es un flaky preexistente de timing en `tests/inventario-ui.test.js`, ajeno a esta oleada: en el HEAD limpio `08dff89` la misma suite da **1058/1060** con 2 fallos de timing en otros archivos, `notificaciones-respaldo` y `sync-fondo`). Los archivos tocados por esta oleada pasan al 100% en aislamiento. Commit «feat: método de pago en el cobro e idempotencia del watchdog», HEAD de `main`.

**Oleada P0-4 — Registro de cambios atómico (P1-1, 2026-12-03): HECHO.**

- **Problema (P1-1):** el gancho de seguimiento intentaba `trans.idbtrans.objectStore('cambios').add(entrada)` en la misma transacción que la escritura, pero ninguna escritura de negocio incluía `cambios` en el alcance de su transacción (la venta era `db.transaction('rw', db.ventas, db.lotes)`; `P()` era un put suelto). El `NotFoundError` caía siempre al rescate aparte: otra transacción, fire-and-forget, sin await. Una venta guardada cuya entrada no se escribió (cierre de app, apagón, cuota entre ambas) no volvía a subirse nunca: el push incremental solo lee `cambios` y el estado completo solo viaja si `nube_enviado_hasta < 0`.
- **Registro atómico:** `P()` (`src/utils/id.ts`) ahora abre la escritura de una tabla sincronizable en una transacción que incluye `cambios`; dentro de una transacción exterior que ya lo incluya, Dexie la reutiliza, y si la exterior NO lo incluye, Dexie rechaza con `SubTransaction` a propósito (alcance sin actualizar, no algo que tragar). Las 18 transacciones explícitas de escritura de negocio llevan `cambios` en el alcance (venta y anulaciones en `useCobro.ts`/`useVentasStore.ts`, compra en `ComprasView.vue`, ajuste en `InventarioView.vue`, gastos en `GastosView.vue`/`useGastosStore.ts`, capital/retiros/socios/distribuciones en `useCapitalStore.ts`, importar y su rollback y el borrado total en `useBackupStore.ts`); las sueltas (`eliminarLote`/`actualizarLotesBatch`, asignar aportes en `SociosView.vue`, restaurar descarte en `SyncWifi.vue`, migrar gastos viejos en `App.vue`) se envuelven en su propia transacción con `cambios`. No quedó ninguna escritura de negocio solo-awaitable: el rescate aparte queda solo como último recurso para escrituras imprevistas (código futuro, consola).
- **Fallo que se propaga:** en `seguimiento.ts`, si la entrada en la misma transacción falla (p. ej. cuota), el error ya no se traga con `preventDefault` + rescate: aborta la transacción y la escritura se deshace con ella, y el error llega a quien llamó (el cobro lo muestra y conserva `ventaEnCursoPro` para reintentar). Solo el `NotFoundError` (`cambios` fuera de alcance) sigue yendo al rescate aparte, contado en `Seguimiento.rescates` (0 en el camino feliz). La cabecera de `seguimiento.ts` ya no afirma que «no puede haber un cambio sin su entrada» sin más: lo condiciona al alcance.
- **Reconciliador:** `src/sync/reconciliador.ts` (`reconciliarCambiosHuerfanos`), llamado al arrancar en `App.vue` (`inicializar()`): detecta filas de negocio sin entrada en `cambios` (comparando por tabla/id contra `cambios`, e informando el cursor `nube_enviado_hasta`) y les crea su entrada. Idempotente y sin duplicar (una fila con al menos una entrada, propia o remota, no se toca); cada tabla se reconcilia en una sola transacción. La marca recuperada es la fecha propia de la fila (`fecha`/`fechaApertura`/`fechaCierre`/`fechaInicio`) o 0 si no tiene fecha legible: nunca `ahora()`, para que una fila vieja que el otro teléfono ya borró no resucite al sincronizar.
- Tests nuevos en `tests/sync-registro-atomico.test.js` (6 tests): venta registrada en la misma operación sin rescate; fallo simulado en el registro (parche de `IDBObjectStore.prototype.add` con `QuotaExceededError`) deshace la venta y propaga el error; `P()` suelto registra atómico; reconciliador recupera huérfanas con su fecha y es idempotente; reconciliador con cursor ya avanzado; importar registra cambios.
- Verificación: typecheck OK, lint OK, suite Vitest completa **99 archivos, 1086 tests, todos pasan** (el flaky preexistente de timing en `tests/inventario-ui.test.js` / `sync-fondo` / `notificaciones-respaldo`, ajeno a esta oleada, no apareció en esta pasada). Los archivos tocados por esta oleada pasan al 100% en aislamiento. Commit «fix(sync): registro de cambios atómico y reconciliador de huérfanas», HEAD de `main`.

**Oleada P1-A — Arqueo y cierre transaccionales (2026-12-04): HECHO.**

- **Arqueo atómico:** `hacerArqueo` (`src/stores/useCajaStore.ts:152`) ya no hace `P(db.arqueos)` y después `registrarMovimiento` en otra escritura: el arqueo y su movimiento de ajuste van en UNA sola transacción Dexie (`db.transaction('rw', [db.arqueos, db.movCaja, db.cambios])`). Un apagón entre ambas dejaba el arqueo guardado sin su movimiento y el saldo descuadrado hasta el próximo arqueo; ahora la transacción revierte y no queda ni arqueo ni movimiento ni entrada huérfana en `cambios`. El movimiento se construye dentro con el mismo contenido que `registrarMovimiento` (tipo por el signo, `metodoPago: 'efectivo'`, su valor por defecto); las recargas en memoria van después de confirmar.
- **Cierre atómico:** `cerrarPeriodo` (`src/stores/useCierresStore.ts:141`) ya no hace `P(db.cierres)` y después `guardarCfg()`: el cierre y el avance de `periodoInicio` van en UNA sola transacción Dexie (`db.transaction('rw', [db.cierres, db.config, db.cambios])`). Un apagón entre ambas dejaba el cierre guardado con el período sin avanzar y el siguiente cierre volvía a contar las mismas ventas (doble conteo); ahora la transacción revierte y el cierre se puede reintentar tal cual. Dos trampas evitadas: `guardarCfg()` TRAGA sus errores (un fallo ahí habría confirmado la transacción con el cierre pero sin el avance) y `actualizarCfg()` dispara un `guardarCfg()` aparte fuera de la transacción; por eso el cierre usa `guardarCfgEnTx()` (lanza si falla) y escribe una copia de `cfg` con el nuevo período dentro de la transacción, avanzando el período en memoria solo después de confirmar. El hash del PIN (asíncrono) se hace ANTES de abrir la transacción (`asegurarPinHasheado`, `src/stores/useConfigStore.ts:96`).
- **Invariante P0-4 intacto:** ambas transacciones llevan `cambios` en el alcance y `P()` reutiliza la exterior, así que cada fila deja su entrada en `cambios` en la misma operación, sin rescate aparte (`seguimiento.rescates` sin cambios en el camino feliz).
- **Tests de fallo inyectado** (`tests/arqueo-cierre-atomico.test.js`, 7 tests): parcheando `IDBObjectStore.prototype.put` para que la segunda escritura lance `QuotaExceededError` (movCaja / config), la operación rechaza y deja CERO efectos parciales — ni arqueo sin movimiento, ni cierre sin avance de período (ni en memoria ni en BD), ni entradas huérfanas en `cambios` — y el reintento guarda la operación completa una sola vez (el segundo cierre tras el reintento ya sale vacío, sin doble conteo). El camino feliz verifica además las entradas en `cambios` de ambas filas.
- **Regresión de timing cazada en la verificación:** la primera versión de `guardarCfg()` esperaba siempre a `asegurarPinHasheado()` aunque no hubiera PIN que hashear, retrasando el put un microtask y haciendo fallar `tests/backup.test.js` («mantiene viva la referencia capturada»: `toggleTema` fire-and-forget y la lectura inmediata de `db.config` ganaba al put). Ahora `guardarCfg()` solo espera al hash cuando hay un PIN en claro; con el PIN ya hasheado o vacío el put sale en el mismo microtask que antes. Sin cambios de saldos, totales ni semántica: solo atomicidad.
- Verificación: typecheck OK, lint OK, suite Vitest completa **99 archivos, 1067 tests, todos pasan** (pasadas previas de la misma suite con el fix de timing aún sin aplicar: 1065/1067 con un flaky de timing en `tests/cobro-recibido.test.js` que pasa en aislamiento, y 1066/1067 con el fallo de `backup.test.js` ya descrito, ambos ajenos al arqueo/cierre; tras el fix, la pasada final da 1067/1067). Los archivos tocados por esta oleada pasan al 100% en aislamiento (5/5 pasadas de los 6 archivos afectados). Commit «fix: arqueo y cierre transaccionales con test de fallo inyectado», HEAD de `main`.

**Oleada P1-B — Sync y seguridad de sync (2026-12-04): HECHO.**

- **1. Deep link de Google fail-closed:** `verificarRegresoGoogle()` (`src/sync/nube.ts`, nueva, pura y testeable) exige siempre el `state`: sin flujo iniciado, sin `state` en la URL o con un `state` distinto, los tokens se rechazan. El state se consume al aceptar y al rechazar por state distinto (un solo uso); si la URL ni trae tokens, el flujo sigue vivo. `alVolverDeGoogle` la usa; el endurecimiento anterior (aceptar si no había state) queda eliminado. Tests en `tests/nube-auth.test.js` (5 nuevos: sin flujo, state ausente, state distinto, state correcto con un solo uso, sin tokens sin consumir el flujo).
- **PENDIENTE (punto 1): verificar en teléfono real que Supabase preserva el `state` hasta `tiendapro://auth` y que el flujo PKCE funciona con Google.** El código pasa el state en `queryParams` de `signInWithOAuth` y lo exige al volver; si el callback real NO trae el state, el login con Google se rompería y habría que revisar el flujo. Desde el lote r8 (SEG-E1) el flujo es PKCE y el regreso trae `?code=` en vez de tokens. No se afloja el check sin esa verificación. Motivo: no hay forma de comprobarlo desde la VM (hace falta el navegador del teléfono con la app instalada).
- **2. Límite de intentos en sync WiFi:** el creador (`src/sync/enlace.ts`) tolera `MAX_INTENTOS_AUTH = 3` códigos incorrectos por sesión, con espera creciente antes de responder (1 s, 2 s, 4 s, `ESPERA_BASE_AUTH_MS` duplicando, inyectable en tests con `esperarAuth`); al tercer fallo corta la sesión con `codigo-emparejamiento-bloqueado`. Entre intentos la sesión sigue abierta solo una ventana corta (`VENTANA_REINTENTO_AUTH_MS = 15 s`, limitada además por el `sinActividadMs` de la sesión) por si el otro reintenta con el código correcto en el mismo canal. `SyncWifi.vue` genera un enlace nuevo al bloquearse (que trae un código nuevo; el viejo queda muerto) y avisa; el que se une ve el mensaje de pedir el código nuevo. El código correcto al segundo intento sigue funcionando (flujo feliz intacto). Tests en `tests/wifi-emparejamiento.test.js` (2 nuevos: bloqueo al 3er fallo con demoras 1000/2000/4000, correcto al 2º intento). Detalle: con un código incorrecto el creador tarda hasta 15 s en mostrar el error (el que se une falla al momento con el `auth-no`); es el coste de dejar la ventana de reintento abierta.
- **3. Validación de coherencia en `validarFilaRemota()` (`src/sync/motor.ts`):** además de los rangos por campo, `datos.id` distinto de `f.id` → inválido; lotes con `cantidadVendida > cantidadInicial` → inválido; ventas con `total`/`ganancia` distintos de la suma de sus ítems no anulados → inválido; compras con `total ≠ cantidad × costo` → inválido; cierres con `gananciaBruta ≠ ventas − cogs`, `ganancia ≠ bruta − gastos − mermas` o `periodoFin < periodoInicio` → inválido; turnos con `diferencia ≠ contado − esperado` o `fechaCierre < fechaApertura` → inválido; distribuciones con `monto ≠ montoTotal × porcentaje / 100` → inválido. Cada check solo corre cuando la fila trae todos los campos que necesita (una fila vieja sin un campo opcional no se rechaza), y la coherencia corre DESPUÉS de los checks por campo para que el motivo sea el básico. Lo inválido sigue yendo a `descartes` con motivo `remoto-invalido`. Tests en `tests/sync-validacion.test.js` (10 nuevos + 1 de integración en `aplicarRemotas`); un fixture de `tests/sync-motor.test.js` (venta sin ítems con total 10) se corrigió a datos coherentes (total 0).
- **PENDIENTE (punto 3a): los ítems de venta que referencian un producto inexistente NO se rechazan.** Una venta puede llegar ANTES que la fila de su producto (las ventanas bajan en orden de versión, no por dependencias), así que «producto ausente al aplicar» no distingue una fila hostil de una legítima que aún no llegó; rechazarla perdería ventas válidas. Queda documentado en la cabecera de `validarFilaRemota`.
- **APLICADA Y VERIFICADA (punto 3b, Lote A12, 2026-12-08):** `supabase/migrations/0005_validacion_servidor.sql` es el espejo en PL/pgSQL de `validarFilaRemota` (montos, fechas, coherencia; 5 min nueva / 24 h reconciliada), llamado por `sync_empujar` por fila; la fila inválida se SALTA (no se aborta el lote) con `raise notice`. La migración se aplicó con autorización explícita de Alain y se verificó contra el proyecto real (8/10 PASS, 0 FAIL, 2 SKIP de Realtime en vivo; limpieza verificada: 0 filas y 0 usuarios de prueba). La validación ya no vive solo en el cliente: el servidor es el segundo cerrojo.
- **4. Toast de sync de fondo:** `useNubeStore` avisa UNA vez por racha de fallos (`avisoFondoMostrado`, se rearma con el próximo éxito) y las vueltas tras un fallo se espacian de 45 s a 5 min (`INTERVALO_FONDO_FALLO_MS`), volviendo a 45 s al recuperar. El temporizador pasó de `setInterval` fijo a cadena de `setTimeout` reprogramada tras cada vuelta según su resultado. El indicador no cambia (rojo solo ante error real). Tests en `tests/sync-fondo.test.js` (3 nuevos: toast una vez y rearme, espaciamiento tras fallo, anti-duplicado).
- **5. Sync inmediata al volver a primer plano:** `App.vue` (`_onVisibility`) llama a `nube.vueltaFondo()` al volver a visible; la vuelta comprueba sesión y conexión, y no duplica la vuelta si acaba de correr (ventana de 10 s, `VENTANA_SIN_DUPLICAR_VUELTA_MS`; la cadena del temporizador usa `forzar: true` para no bloquear sus propios ticks).
- **6. Restaurar respaldo:** los tres diálogos de restaurar (importar archivo, backup automático, deshacer importación) explican que lo restaurado gana todos los conflictos y que lo que el respaldo no trae se borraría también en la nube y en el otro teléfono. Tras restaurar con éxito, la sync de fondo queda en **pausa** hasta que el usuario la reanude desde «Nube y cuenta» (aviso + botón «Reanudar sincronización»): es la opción más simple y segura — restaurar sin registrar cambios dejaría los datos restaurados sin subir nunca y el otro teléfono los pisaría al sincronizar. El deshacer local (`preImportBackup`) sigue existiendo y restaurarlo también pausa la sync; si la importación falla y se hace rollback, no se pausa nada. La pausa se persiste en `db.config` (`syncPausada`) y sobrevive a reiniciar la app. Tests en `tests/restaurar-respaldo-flujo.test.js` (3 nuevos: pausa tras restaurar + reanudar, sin pausa si falla, pausa tras recargar el store).
- **7. Cerrar sesión y borrar datos:** el diálogo de «Nube y cuenta» ofrece ahora, con casilla explícita y desmarcada por defecto, **borrar también la carpeta de respaldos (Documents/backups/)**; sigue pidiendo el PIN como hasta ahora. `salirDeNube` acepta `borrarRespaldos` y borra la carpeta con `BackupFolder.borrarTodo()` (nativo; en web no hace nada; no toca las exportaciones sueltas en Documents/ ni los logs). Tests en `tests/cuenta-nube-salir.test.js` (5 nuevos: casilla desmarcada por defecto, marcada pasa `borrarRespaldos: true` tras el PIN, conservar nunca borra respaldos, aviso y botón de reanudar) y en `tests/backupFolder.test.js` (3 nuevos: `borrarTodo` borra y cuenta, sin respaldos devuelve 0, en web no hace nada).
- Verificación: typecheck OK, lint OK, suite Vitest completa **99 archivos, 1098 tests, todos pasan** en la repetición. La primera pasada tras el fix de fixtures dio 1097/1098 con el flaky preexistente de timing en `tests/cobro-recibido.test.js` («recibido 0 o no numérico también vende como pago exacto»), ajeno a esta oleada: pasa 9/9 en aislamiento y la repetición da 1098/1098. Una pasada anterior dio 1097/1098 por un fixture incoherente en `tests/sync-enlace.test.js` (venta sin ítems con total 10) que la propia validación nueva cazó y se corrigió a datos coherentes (igual que en `tests/sync-motor.test.js`). Los archivos tocados por esta oleada pasan al 100% en aislamiento. Commit «feat(sync): oleada P1-B, sync y seguridad de sync», HEAD de `main`.

**Oleada P1-C — Ventas, UX y accesibilidad (2026-12-04): HECHO.**

- **1. Historial de ventas busca por fecha y por total:** `ventasFiltradas` (`src/views/VentasView.vue`) filtra además del nombre del producto por `fmtFH(v.fecha)` (dd/mm/aaaa hh:mm) y por el total con formato (`fmt(v.total)`, «$1,234.00») o crudo (`String(v.total)`, «1234»), igual que el historial de compras (`ComprasView.vue` busca por nombre y fecha). Tests en `tests/p1c-oleada.test.js` (por total con formato y crudo, por fecha).
- **2. Sobrante/merma con costo 0 exige confirmación explícita:** `n('')` sigue devolviendo 0 y la validación sigue aceptando 0 (hay sobrantes reales sin costo), pero el registro ya no pasa como un ajuste más: si el sobrante tiene costo 0, o la merma consume lotes de costo 0 (pérdida FIFO $0), la confirmación lleva título propio «Confirmar ajuste con costo 0» y avisa («Costo 0: el sobrante entra al inventario SIN costo. Cuando se venda, el total contará como ganancia» / «Pérdida $0: los lotes consumidos no tenían costo»). El FIFO no se tocó. Tests en `tests/p1c-oleada.test.js` (sobrante con costo vacío, merma sobre lote de costo 0, sobrante con costo > 0 keeps el título normal).
- **3. Elementos clicables con role/tabindex/teclado:** resultados del buscador de ventas (`.drop-item`), cabecera de inventario (`.inv-head`), fila de producto (`.item` en `ProductosView.vue`), grupos cerrados del historial (`.hist-head-click` en Ventas, Compras y Gastos) y filas del cuadre (`.product-row` en `ReportesView.vue`, solo cuando tienen subfilas) llevan `role="button"`, `tabindex="0"`, `aria-expanded` donde aplica y `aria-label`, y se activan con Enter/Espacio con el helper nuevo `teclaActiva` (`src/utils/teclado.ts`). El click actual no se tocó. Tests en `tests/p1c-oleada.test.js` (drop-item con Enter agrega al carrito; grupo cerrado con Enter se expande; `teclaActiva` unitario).
- **4. Modal de cobro como diálogo accesible:** `.modal-box` del cobro lleva `role="dialog"`, `aria-modal="true"` y `aria-label="Cobrar venta"` (como `CuentaNube.vue:187` y `SyncWifi.vue:531`); autofocus en «Dinero recibido» al abrir el cobro y al volver a efectivo (solo cuando el método es efectivo: en transferencia/tarjeta ese campo no existe); focus trap de Tab dentro del diálogo (`atraparTabCobro`); y pie fijo: el modal es ahora columna flex (`.cobro-box` en `src/styles.css`: `.cobro-scroll` con scroll interno + `.cobro-pie` fijo), así «Confirmar Pago» queda siempre visible aunque la calculadora esté abierta. Tests en `tests/p1c-oleada.test.js` (role/aria-modal/pie/autofocus).
- **5. Botón atrás de Android:** `umbralesAbierto` entra en la cadena del listener de `src/main.ts` (estaba en `hayModalAbierto` pero no en la cadena: atrás saltaba al dashboard o minimizaba con «Alertas y umbrales» abierto). Además, atrás con el cobro abierto ya no descarta lo tecleado sin más: `useUIStore.cerrarCobro()` pide confirmación («Descartar cobro») si `cobroConDatos` (recibido escrito o conteo de billetes; lo marca `useCobro` con un watcher y se resetea al cerrar), y cierra directo si no hay nada; el botón Cancelar del modal usa el mismo camino. No se puede probar el listener de Capacitor en la VM (hace falta el APK); la lógica de `cerrarCobro`/`cobroConDatos` sí está cubierta en `tests/p1c-oleada.test.js`.
- **6. Calculadora de billetes:** denominaciones 1 y 5 añadidas (`DENOMINACIONES` en `src/composables/useCobro.ts`: `[1, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]`); el campo «Dinero recibido» sigue siendo el campo libre (cualquier monto no tiene que venir de la calculadora). **NO se activó por defecto (decisión documentada):** al activarla aparece el botón «Mostrar calculadora de billetes» en un modal que ya va justo de alto y empuja «Confirmar Pago» más abajo; sigue siendo opt-in en Ajustes → Ventas (`calcBilletesActiva: false` en `src/stores/useConfigStore.ts`). Test de denominaciones actualizado en `tests/ventas-ui.test.js` (índices de inputs 3/5 → 5/7) y nuevo en `tests/p1c-oleada.test.js`.
- **7. Textos pequeños:** los de 9,6–11 px suben a 12 px (0.75rem) en `src/styles.css` (`.sync-ind`, `.stat .lbl`, `.badge`, `.nav button span`, `.sub-num`, `.sub-fechas`, `.onb-step-label`) y los botones «Anular» / badges «ANULADO» del historial de ventas (`VentasView.vue`, 0.7rem → 0.75rem). Solo tamaño; el contraste ya pasaba. Los demás 0.7rem (11,2 px) ya estaban en el rango 11–12 px y no se tocaron.
- **8. Errores en lenguaje claro:** helper nuevo `mensajeErrorClaro` (`src/utils/errorClaro.ts`, sin códigos de error nuevos: traduce los conocidos — timeout del watchdog, «Archivo invalido», JSON roto, cuota, base no disponible, red, permisos —, deja pasar los mensajes que ya son español claro — FIFO, anulaciones, validaciones propias — y manda lo técnico desconocido al genérico «No se pudo completar la operación. Inténtalo de nuevo.», con el original en consola). Se usa en el catch de `procesarVenta` (`useCobro.ts`), los dos catch de anular en `VentasView.vue` y los 4 sitios con prefijo «Error: » de `useBackupStore.ts` (prefijo eliminado). Los tests que afirmaban el mensaje crudo se actualizaron a la intención nueva (`tests/cobro-watchdog.test.js`: el toast del timeout ahora dice «tardó demasiado», y se afirma que ya NO contiene «tardo mas de»). Tests unitarios en `tests/p1c-oleada.test.js`.
- **9. Reportes con menos scroll:** los selectores de período del cuadre (`useCuadre.ts`) regeneran el cuadre al instante (el botón «Generar Cuadre» sigue como regeneración manual); las fechas a mano regeneran al confirmar el cambio solo si ya hay un cuadre en pantalla (`regenerarCuadre()`, para no soltar el toast «Selecciona fechas» mientras se escribe). El Libro Diario tiene filtro propio **Desde / Hasta**: la balanza de comprobación y los últimos asientos siguen el filtro; el balance general y el diagnóstico son siempre de todo el historial (son una foto, no un flujo). **«Cerrar Período» NO se movió (decisión documentada):** el orden Cuadre, Arqueo, Cerrar, Historial, Libro Diario es una decisión explícita por frecuencia de uso, afirmada por dos tests (`tests/accesibilidad.test.js` y `tests/navegacion-organizacion.test.js`: «Orden por frecuencia de uso: lo diario primero»); moverlo rompería esos tests y pondría una acción destructiva antes que lo diario. Tests en `tests/p1c-oleada.test.js` (auto-regeneración, `regenerarCuadre` sin cuadre previo, filtro del Libro Diario y limpiar filtro). `docs/MANUAL-USUARIO.md` actualizado (cuadre auto, filtro del Libro Diario).
- **10. Toast con «Deshacer» tras limpiar el carrito:** `limpiarCarritoConfirmado` (`VentasView.vue`) guarda una copia del carrito antes de limpiar y el toast posterior ofrece «Deshacer», que lo restaura tal cual (el watcher de `App.vue` vuelve a persistirlo en `carritoPro`). Anular venta no se tocó: sigue exigiendo PIN + confirmación cada vez. Test en `tests/p1c-oleada.test.js` (el toast lleva la acción «Deshacer» y ejecutarla restaura el carrito).
- **Decisiones explícitas de Alain respetadas:** el buscador se sigue cerrando al seleccionar (el drop-item con Enter usa el mismo `agregarAlCarrito`); recibido opcional vacío = pago exacto (no se tocó `confirmarPago`); no se cambiaron precios ni el flujo de venta feliz.
- Verificación: typecheck OK, lint OK, suite Vitest completa **100 archivos, 1119 tests, todos pasan** (1098 + 21 nuevos de `tests/p1c-oleada.test.js`) en la primera pasada completa. Flaky preexistente de timing, ajeno a esta oleada: la primera pasada del subconjunto afectado dio 201/202 y una repetición posterior de `tests/inventario-ui.test.js` dio 1 fallo («merma simple consume el lote más viejo…», el formulario aún no se había reseteado cuando corrió la aserción) que pasa 3/3 al repetir y también se reproduce sin estos cambios (carrera entre el `esperar` del test y el reseteo del formulario en `ejecutarAjuste`, código no tocado aquí); las dos repeticiones siguientes del subconjunto dan 202/202. Los archivos tocados por esta oleada pasan al 100% en aislamiento. Commit «feat(ventas): oleada P1-C, ventas, UX y accesibilidad», HEAD de `main`.

**Oleada P1-D — Endurecimientos de seguridad pequeños + higiene de tests (2026-12-04): HECHO.**

- **1. Mínimo de iteraciones PBKDF2 al verificar el PIN:** `verificarPin` (`src/services/pin.ts`) rechazaba solo `iteraciones < 1`: un `cfg.pin` manipulado con `iter: 1` haría trivial la fuerza bruta offline del hash. Ahora exige `PIN_MIN_ITERACIONES = 100000` (misma cota que la importación, `validarIteracionesKdf` en `useBackupStore.ts`, que ya pedía ≥100k; no hay ningún otro sitio que valide iteraciones de PIN). Ningún PIN legítimo queda fuera: todos se crean con 600k y la importación nunca trae el PIN. Test en `tests/pin.test.js` (hash válido construido con N iteraciones: 1, 1000 y 99999 rechazan aunque el hash coincida; 100000 acepta).
- **2. CSP `style-src 'unsafe-inline'`: NO se quita (pendiente por esfuerzo, con conteo exacto).** Medido en P1-D: **283 ocurrencias de `style="..."` en línea en 21 archivos de `src/`** (271 estáticas + 12 `:style=` dinámicas: `App.vue`, `AjustesModal.vue`, `StatusPanel.vue`, `BackupPanel.vue` y casi todas las vistas). Moverlas a clases CSS es trabajo de otra oleada; `index.html:12-13` queda como está y el conteo queda en la nota de P0-5 de arriba.
- **3. Logs sin datos de negocio en texto libre (1.11):** `serializar` redactaba por nombre de clave, pero los mensajes de error llegaban como texto libre (`mensaje`/`message`) y varios interpolan datos del negocio: los errores de validación del cobro ponen el nombre del producto entre comillas (`La cantidad de "Café" no es válida…`, `useCobro.ts:195-207`) y los de caja el monto (`Máximo $1,250.00`, `useCapitalStore.ts`). Nuevo `sanitizarTextoLibre` (`src/services/logger.ts`, exportado): redacta los segmentos entrecomillados y los importes con formato de dinero, y se aplica a los valores de las claves `mensaje`/`message` y al mensaje y al stack de los `Error` (el stack repetía el mensaje crudo en su primera línea y por ahí se colaba el nombre). Los eventos `venta-guardada`/`compra-guardada` ya estaban cubiertos por la redacción por clave (`total`, `ganancia`, `producto`, `costo`); `vue-error` (`main.ts:32`) y `venta-error`/`compra-error` quedan cubiertos por el saneador sin tocar los call sites. Cambios de apoyo: `useCobro.ts:207` entrecomilla el nombre (`'"' + it.nombre + '": ' + f.error`, como los otros dos) para que el saneador lo cace, y `errorClaro.ts` ya no vuelca el mensaje crudo en `console.warn` (la consola se captura en el log persistido). Los toasts al usuario no cambian: siguen mostrando el nombre y el monto. Límite documentado en el logger: un entero sin decimales ni `$` (`Máximo 1250`) no se distingue de un conteo y no se redacta; ningún sitio de log actual escribe un monto así en texto libre. Tests en `tests/logger-redaccion.test.js` (3 nuevos: `mensaje`/`message` con nombre e importe, `Error` como dato, `sanitizarTextoLibre` unitario); `tests/logger.test.js` sin cambios.
- **4. Limpieza global en `tests/setup.js` (6.1):** ver §6.1 (todas las tablas antes de cada test, sync al final, `sinRegistrar`, import dinámico de `db` y los dos tests corregidos que dependían del estado sucio).
- **5. Accesibilidad (6.2):** ver §6.2 (corrección del doc: `tests/accesibilidad.test.js` sí existe, 15 tests; axe-core 4.14.1 como devDependency + `tests/axe-basico.test.js`, 2 tests sobre `ModalPrompt`; `color-contrast` y `region` desactivados en happy-dom, sin navegador real).
- Verificación: typecheck OK, lint OK, suite Vitest completa **101 archivos, 1125 tests** (1119 + 6 nuevos: 1 de PIN, 3 de redacción de logs, 2 de axe). Pasadas completas tras las correcciones: **1125/1125** (pasada limpia), 1124/1125 con 1 flaky de timing en `tests/notificaciones-respaldo.test.js` («respeta umbralBackupDias configurado», pasa 5/5 en aislamiento) y 1124/1125 con 1 flaky en `tests/inventario-ui.test.js` («merma simple consume el lote más viejo…», el mismo flaky preexistente documentado en P1-C, código no tocado aquí). Los 3 fallos deterministas que cazó la limpieza global en la primera pasada (`componentes`, `pdf`, `sync-fondo`) se corrigieron como se describe en §6.1, no aflojando la limpieza. Commit «feat(seguridad): oleada P1-D, endurecimientos y higiene de tests», HEAD de `main`.

**Oleada P2-A — Bundle PWA: precache, vendors bajo demanda y chunk useVentasStore (2026-12-04): HECHO.**

- **1. Precache 2335,59 KiB (56 entradas) → 988,79 KiB (50 entradas): −1346,80 KiB (−57,7 %).** 9 chunks fuera del precache vía `workbox.globIgnores` en `vite.config.ts`, con `runtimeCaching` `CacheFirst` en la caché `vendor-bajo-demanda` (maxEntries 16, 30 días; seguro porque los nombres llevan hash de contenido): `jspdf.es.min` (394,2 KB) + `jspdf.plugin.autotable` (29,2 KB) — PDF; `html2canvas` (194,0 KB); `chart-vendor` (191,8 KB) — gráficos; `canvg-vendor` (148,5 KB); `supabase-vendor` (220,9 KB) — sync nube; `jsqr-vendor` (127,0 KB) — escanear QR; `qr-vendor` (23,2 KB) — dibujar QR; `search-vendor` (17,6 KB) — MiniSearch. Lo diario (ventas, cobro, inventario) sigue precacheado; PDF, gráficos, QR, nube y buscador funcionan online y, tras usarlos una vez, offline (caché de runtime). El chunk `schemas` (Zod, 83,64 KB) SÍ sigue precacheado para que crear/editar productos funcione offline desde el primer uso. Nombres estables para los vendors vía `manualChunks` (`supabase-vendor`, `canvg-vendor`, `jsqr-vendor`, `qr-vendor`, `search-vendor`).
- **2. La trampa del helper de preload (el hallazgo grande).** El entry importaba estáticamente `pdf-vendor` (435 KB) solo por `__vite__preload` (`\0vite/preload-helper.js`, ~3 KB): Rolldown metía ese módulo virtual dentro de `pdf-vendor` por la regla `manualChunks` de jspdf, y el filtro `modulePreload.resolveDependencies` solo quitaba el `<link rel=modulepreload>` de `index.html`, no la descarga en sí. Comprobado en P2-A: `manualChunks` no mueve ese módulo virtual (se verificó con un log temporal: la regla sí se evalúa y devuelve `'preload-helper'`, pero no se emite ese chunk). Solución: **SIN regla jspdf en `manualChunks`** — jspdf queda en sus dos chunks propios (`jspdf.es.min-*.js` + `jspdf.plugin.autotable-*.js`) y el helper queda en su chunk diminuto `preload-helper-*.js` (1,56 KB); el entry ya no importa ningún vendor pesado (solo `preload-helper`, `vue-vendor`, `db-vendor` y código propio). `modulePreload` restaurado con el filtro actualizado a los nuevos nombres.
- **3. `@capacitor/app` unificado a estático.** `logger.ts` y `nube.ts` lo importaban dinámico, pero `main.ts` y `autosave.ts` ya lo importan estático: el módulo estaba en el grafo inicial de todos modos y el dynamic import no separaba nada. El warning `INEFFECTIVE_DYNAMIC_IMPORT` de `@capacitor/app` desapareció del build. Queda el de `backupFolder.ts` (preexistente, fuera de esta oleada: `nube.ts` lo importa dinámico pero `App.vue`, `BackupPanel.vue`, `autosave.ts` y `errorClaro.ts` lo importan estático).
- **4. html2canvas: dependencia transitiva de `jspdf@4.2.1`** (`npm ls`: `jspdf → html2canvas@1.4.1`), importada solo por `jspdf.es.min.js` para `doc.html()`. La app nunca llama `doc.html()` (`pdf.ts` usa solo `jsPDF` + `autoTable`) ni mete SVG en el PDF (`canvg`, importado dinámico por jspdf para SVG, tampoco se usa). No se puede sacar del bundle sin parchear jspdf; ya era perezoso en runtime (dynamic import dentro de jspdf) y ahora además está fuera del precache: en la práctica nunca se descarga.
- **5. Chunk `useVentasStore` 112,90 KB → 26,46 KB (gzip 33,58 → 9,39 KB).** El 77 % era Zod v4 clásico (~156 KB renderizado: `core/schemas`, `classic/schemas`, `to-json-schema`, `util`…) que entraba por `useProductosStore ← useVentasStore` (`schemas/index.ts` importaba `z` de `'zod'`; el único uso era `guardarProducto` validando el producto). Ahora los schemas se importan dinámicamente dentro de `guardarProducto` (ya era `async`): Zod vive en `schemas-*.js` (83,64 KB), precacheado, y solo se descarga al guardar un producto. No se migró a `zod/mini` ni a `zod/v4/core`: sería reescribir los schemas (la API mini es distinta) sin garantía de ahorro proporcional; el diagnóstico queda en el comentario de `useProductosStore.ts`.
- **6. Robustez ante el chunk no cacheado:** `ReportesView.generarPDFCuadre` ahora captura el fallo de carga del chunk (sin conexión y sin haber generado un PDF antes) y avisa en claro («No se pudo cargar el generador de PDF: revisa la conexión y reintenta (la primera vez necesita internet)») en vez de fallar en silencio. Los gráficos (`defineAsyncComponent` sin `errorComponent`) y el QR (`SyncWifi` ya tiene catch) quedan como estaban: sin conexión y sin uso previo, el área del gráfico queda vacía hasta el primer uso online.
- Verificación: typecheck OK, lint OK, suite Vitest completa **101 archivos, 1125 tests, todos pasan** (1125/1125 en la primera pasada; el flaky preexistente de timing no apareció en esta pasada). Build OK (`build:analisis`, precache 50 entradas / 988,79 KiB) y smoke local contra el build (`vite preview` + Chromium en caché): TODO OK, 16 acciones, 0 errores — incluido «Verificar grafico» (`chart-vendor` descargado bajo demanda). Commit «feat(pwa): oleada P2-A, bundle PWA y vendors bajo demanda», HEAD de `main`.

**Oleada P2-B — Rendimiento: libro diario incremental, sync paginada, fechas y catches (2026-12-04): HECHO.**

- **1. Libro diario incremental (4.4).** `regenerarAsientosPorRefs(refs)` (`src/services/libroDiario.ts`): cada operación regenera solo los asientos de la ref que la dispara (venta → `venta:id` + `costo:id`; compra, capital, retiro, socio, ajuste, lote `aj-`, movCaja, gasto con su espejo) reutilizando la misma función pura `generarAsientos` que la reconstrucción completa, sobre instantáneas parciales; `bulkDelete` + `bulkPut` de los afectados y nada más. La completa queda como red de seguridad: sin refs, caso no resoluble o error, `regenerarAsientos()` entera (con `console.warn` y `statsRegeneracion.fallback++`; `statsRegeneracion` expone `incremental`/`completa`/`fallback`). Cableado en los 6 disparadores (`useCobro`, `useVentasStore`, `useCajaStore`, `useCapitalStore`, `ComprasView`, `GastosView`, `InventarioView`) y `recargarStoresRefs`/`programarRegeneracionAsientos` con coalescing por debounce (las refs se acumulan en la ventana de 250 ms y las que llegan en pleno vuelo van a la siguiente ronda). Límites documentados: gasto borrado sin `movId` y lote borrado caen a completa (su `compraId`/`movId` se pierde con la fila); el espejo de gasto en `movCaja` se busca por escaneo de `gastos` (sin índice `movId`); el capital inicial se recomputa siempre con 7 búsquedas por índice (una por tabla) para no perder la fecha mínima. Tests en `tests/libro-diario-incremental.test.js` (18 nuevos): cada caso compara el libro incremental contra la reconstrucción completa con los mismos datos (ventas, compras, ajustes, gastos, cierres) y una secuencia de operaciones seguidas verifica la coincidencia tras cada paso.
- **2. Primera sync paginada.** `obtenerPaginaEstadoCompleto` / `iterarEstadoCompleto` / `contarEstadoCompleto` (`src/sync/motor.ts`): el estado completo se pagina por tabla en orden de clave (lotes de 500 por defecto) con cursor JSON-serializable (`CursorEstadoCompleto`); las lápidas van al final, solo las vivas, en orden de `cambios.id`. Nube (`src/sync/nube.ts`): la subida del estado completo envía página a página con `empujar` por página y guarda el punto de reanudación (`hasta` + cursor) en `syncMeta` tras cada página confirmada; un corte a mitad se reanuda desde la última página confirmada (el cursor inválido reinicia desde cero, nunca salta filas) y al terminar se borra el punto y se fija `CLAVE_ENVIADO`. WiFi (`src/sync/enlace.ts`): el estado completo se emite en lotes con ack por lote, contando primero el total para la cabecera; si la sesión cae a mitad, la siguiente reinicia el flujo desde cero (la aplicación es idempotente). La semántica no cambia: mismo contenido final, mismo orden, y una fila creada/modificada tras el `hasta` la recoge la siguiente sync incremental. Tests en `tests/sync-paginado.test.js` (12 nuevos): paginador == completo en orden y sin duplicados (lotes de 7 y de 1, múltiplo exacto del lote), reanudación a mitad de camino, cursor corrupto, lápidas solo las vivas, contador == completo, nube con 550 productos y corte simulado en el 2.º `empujar` (reanuda solo la página 2), y WiFi con `filasPorLote: 7` (51 filas, 48 aplicadas).
- **3. Fechas (4.2, parcial).** Nuevos helpers centralizados en `src/utils/fecha.ts` (`ahoraISO`, `fechaLocalHaceDias`, `inicioMesActual`, `inicioAnioActual`, `mesAnteriorRango`) y limpieza de los `new Date()` crudos de la lista: `insights.ts` (3 `fechaMs()` dentro de `filter`, ahora con `ajustesConTs`/`gastosConTs` pre-parseados y `tsAnulacion` en `ventasConTs`), `useCierresStore.ts` (comparador del sort pre-parseado; `cerrarPeriodo` usa los ISO como cadenas y `ahoraISO()`, con `periodoInicio` preservado exacto; `diasEntre` y la normalización también usan `fechaMs`/`ahoraISO`), `useCuadre.ts` (los 7 selectores: semana, mes anterior, año, cierre, turno, mes actual, período actual). Totales sin cambios (los tests de período, cierres y cuadre pasan sin tocarlos). Queda (resto de 4.2, ver §4.2): los parses de ISO exacto en `generarReporte` (`useCuadre.ts:190-191`), los límites "ahora"/calendario de `insights.ts`, `formato.ts` (`formatoDisplay`/`diasEntre`) y la migración de un solo uso en `cargarCierres`. Tests nuevos: 4 en `tests/fechas.test.js` (los 4 helpers de calendario + `ahoraISO`) y 1 en `tests/cuadre.test.js` (`setPeriodoTurno`, cerrado y abierto, sin cobertura previa).
- **4. Catch vacíos (4.6).** Los ~19 `catch {}` de la lista quedan todos tratados: los de ruta de arranque/datos ahora loguean con contexto (`console.warn` con sitio y error — la consola la captura `Log.init` en el log persistido): `main.ts` (vue-error y app-boot), `useGestos.ts` (pull-to-refresh), `useCobro.ts` (la marca de venta en curso en `localStorage`, cuya pérdida rompe la idempotencia), `navegacion.ts` (`router.push`). Los best-effort legítimos quedan con comentario que lo dice (StatusBar/splash, los 3 `Log.evento` de `useCobro`, los 2 de `ComprasView`, la purga del propio `logger.ts`, vibración, scroll-lock, `console.warn` de enlace, escala de fuente, tema/fuente en `App.vue`, cierre de `BroadcastChannel`). **Cero `catch {}` vacíos quedan en `src/`** (`grep` lo confirma); ningún best-effort se convirtió en error visible al usuario.
- Verificación: typecheck OK, lint OK, suite Vitest completa **103 archivos, 1160 tests, todos pasan** (1125 + 35 nuevos: 18 de libro incremental, 12 de sync paginada, 4 de fechas, 1 de cuadre turno; 1160/1160 en la primera pasada, sin flaky). Commit «feat(rendimiento): oleada P2-B, libro incremental, sync paginada, fechas y catches», HEAD de `main`.

**Oleada P2-D — Partir los god store/componente; arranque con agregados solo si es seguro (2026-12-04): HECHO (parcial: lo partido, hecho; los agregados, NO hechos a propósito, ver abajo).**

- **1. `useBackupStore` partido (4.7).** De 1157 a 484 líneas: la lógica vive ahora en `src/stores/backup/` por responsabilidad y el store queda como fachada con la misma API pública (mismos métodos, mismos refs, mismos símbolos re-exportados para los tests): `validacionKdf.ts` (iteraciones PBKDF2 mín/máx + límite de intentos de contraseña), `sanearCfg.ts` (`sanearCfgImportada`, el PIN nunca se importa), `validarEsquema.ts` (`validarEsquema`, 273 líneas, + tipo `TablaDatos`), `entregarArchivo.ts` (descarga web / escritura en Documents en nativo), `importar.ts` (`importarData` con rollback + `pausarSyncTrasRestaurar`) y `backupAuto.ts` (`backupAuto`, intervalo de 2 h, `resolverDatosBackupAuto`). Sin cambio de semántica: mismo formato de respaldo, mismos umbrales PBKDF2 (100k–2M, sin bajarlos), mismo límite de 5 intentos, mismo rollback, misma pausa de sync tras restaurar. `src/stores/importacion.ts` sigue como estaba (preview + tablas ausentes).
- **2. `SyncWifi.vue` partido.** De 1001 a 818 líneas: `src/components/syncWifi/useEscanerQr.ts` (cámara trasera, bucle jsQR, linterna, mensajes de error de cámara), `SyncQrCodigo.vue` (dibuja el QR al montar/cambiar el código; avisa si no cabe), `SyncProgreso.vue` (texto + barra de progreso) y `SyncDescartes.vue` (lista de descartes + restaurar con su transacción con `cambios`). El flujo de emparejamiento no cambia (mismas fases, mismos códigos, mismo `conectar()`); la única diferencia visible es ninguna: el «Esperando a que el otro teléfono escanee…» de la fase `codigo` sigue saliendo solo si el QR se dibujó (el hijo expone `codigoDibujado`).
- **3. Arranque con agregados Dexie: NO HECHO (decisión, no olvido).** Antes de tocar nada se escribieron los tests de totales (`tests/totales-arranque.test.js`, 4 tests: saldo de caja 1670, ganancia disponible 115, stock p1 11 / p2 0, valor de inventario 600, totales del período con venta anulada, venta anterior al período y venta por transferencia excluidas donde toca) y dan lo mismo que antes — porque el arranque NO se cambió. Motivo exacto: las 12 tablas del arranque no solo alimentan los totales del Dashboard, alimentan ~70 `computed` encadenados en 9 stores (`saldoCaja` ← `ventasEfectivoTotal` + `comprasTotal` + `aportesTotal` + `retirosTotal` + `movCaja`; `gananciaDisponible` ← cierres + `gananciaNetaPeriodo` ← bruta + gastos del período + mermas; `stockMap`/`valorInventario` ← lotes con orden FIFO) y el listado/ordenado/filtrado de las 8 vistas, la regeneración del libro diario, los insights y la foto de `datosDeStores()`. Un arranque solo-agregados exigiría reescribir todos esos getters como agregados Dexie Y cargar perezosamente el array completo en cada vista al entrar (Ventas, Inventario, Compras, Gastos, Socios, Reportes, Dashboard), con riesgo real de descuadrar ventas/FIFO/contabilidad; es una oleada propia, no un paso dentro de esta. Lo que haría falta: (a) agregados Dexie por total con los mismos casos borde que cubren los 4 tests nuevos, (b) `asegurarX()` en cada vista antes de listar, (c) FIFO y libro diario leyendo por lotes o por índice en vez de `toArray()`, (d) los 4 tests nuevos verdes sin tocarlos como contrato. Ver §4.8.
- Verificación: typecheck OK, lint OK, suite Vitest completa **105 archivos, 1185 tests, todos pasan** (1181 + 4 nuevos de totales-arranque; 1185/1185 en la primera pasada, sin flaky). Build OK y smoke local contra el build (`vite preview` + Chromium de la caché de Playwright): TODO OK, 16 acciones, 0 errores. Commit «feat(refactor): oleada P2-D, partir backup store y SyncWifi; agregados pendientes», HEAD de `main`.

**Oleada Fiados — Ventas a crédito: cliente, por cobrar, abonos y vencidos (2026-12-04): HECHO.**

- **1. Modelo (Dexie v13).** Nueva tabla `fiados` (`id, ventaId, cliente, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]`): `id, ventaId, cliente, total, abonado, saldoPendiente, fechaVenta, fechaVencimiento? (opcional), estado ('pendiente' | 'pagado'), abonos[] ({ id, fecha, monto, movId?, nota? }), actualizadoEn?`. El saldo pendiente se guarda (`total − abonado`) y se valida en sync e importación; 'vencido' NO se guarda, se deriva (pendiente + saldo > 0 + fechaVencimiento pasada). Migración v12 → v13 sin romper datos (tests de migración en `tests/db-esquema.test.js`). Tabla sincronizable (nube y WiFi) con `validarFilaRemota()` (montos ≥ 0, abonado ≤ total, saldo = total − abonado, abonos con monto/fecha válidos y suma = abonado); los cambios se registran en `cambios` en la misma transacción (hooks de seguimiento). Incluida en respaldo/exportación (versión de respaldo 12 → 13), preview de importación (10 tablas) y validación de esquema.
- **2. Cobro.** `Fiado` en el selector de método de pago (junto a efectivo/transferencia/tarjeta); exige nombre del cliente (campo obligatorio en el modal) y fecha de vencimiento opcional. La venta fiada NO suma a `saldoCaja` (solo efectivo entra a caja) y crea el fiado con saldo pendiente = total, en la misma transacción que la venta.
- **3. Vista Fiados (`/fiados`, Más → Fiados, grupo «Tienda»).** Total por cobrar, secciones Vencidos / Pendientes / Pagados (historial), búsqueda por cliente; cada fiado muestra cliente, fecha, total, abonado, saldo pendiente, vencimiento y venta asociada. Abonar (monto > 0 y ≤ saldo pendiente, con nota opcional) y Saldar (abono = saldo restante). El abono SÍ entra a caja como `movCaja` de ingreso y al llegar a 0 el fiado queda pagado. Abono mayor que el saldo se rechaza sin recortar. Modo empleado: Fiados bloqueado, como las demás vistas de gestión.
- **4. Libro Diario.** La venta fiada debita `Cuentas por cobrar` y acredita Ingresos (ya estaba en P0-2, ahora con test); el abono debita Caja y acredita `Cuentas por cobrar` (asiento `abonoFiado:<fiadoId>:<abonoId>`). La sección de `movCaja` salta los `movCaja` espejo de los abonos (mismo patrón que los gastos) para no contarlos dos veces. El balance general suma `porCobrar` al activo (`caja + inventario + porCobrar`), sin lo cual la venta fiada rompía la identidad contable. Regeneración incremental por refs (`TablaFuenteLibro` + `'fiados'`) con fallback a reconstrucción completa si el fiado ya no existe.
- **5. Anulaciones.** Anular una venta fiada sin abonos borra su fiado; con abonos se rechaza («ya se cobró parte»); anular un producto de la venta ajusta el total/saldo del fiado y rechaza si lo abonado supera el nuevo total.
- **6. Recordatorio.** Chequeo 8 en `useNotificacionesStore` («Fiado vencido»), espejo del de deuda vencida: 1/día, solo con la app abierta, clave `ultimaNotifFiadoVencido`.
- Verificación: typecheck OK, lint OK, suite Vitest completa **106 archivos, 1209 tests, todos pasan** (1185 + 24 nuevos: 20 de `tests/fiados-flujo.test.js`, 2 de recordatorio de fiado vencido, 1 de migración v12 → v13, 1 ajuste de balance). En la primera pasada tras los arreglos quedó 1208/1209 por el flaky de timing preexistente (`tests/ajustes-dashboard.test.js`, período del gráfico, sin relación con fiados: pasa en aislamiento); la repetición de la suite dio **1209/1209 en verde**. Commits «feat(fiados): modelo de datos, sync y libro diario» y «feat(fiados): cobro fiado, vista Fiados, abonos y tests».

**Lote C3 — Contabilidad / modelo de datos (2026-12-06).**

- **P13 — HECHO.** «Pagos fuera de caja» era una cuenta tapón clasificada como patrimonio: se reclasifica a pasivo (el gasto lo pagó alguien por fuera de la caja y la tienda se lo debe: es una cuenta por pagar). `balanceGeneral()` (`src/services/libroDiario.ts`) expone `totalPasivo`, `totalPatrimonio` ya no incluye el fuera de caja y la identidad pasa a ser Activo = Pasivo + Patrimonio. La vista de Reportes muestra el apartado Pasivo con el subtotal TOTAL PATRIMONIO y el total TOTAL PASIVO + PATRIMONIO (el texto TOTAL PATRIMONIO se mantiene como subtotal: lo exige `tests/functional.spec.mjs`). El PDF de Resúmenes no se toca: su fila «Gastos pagados fuera de caja» es informativa y no entra en su PATRIMONIO NETO. Tests en `tests/lote-c3.test.js` (4 nuevos: fuera de caja al pasivo, sin fuera de caja pasivo 0, gasto de caja sin pasivo, libro regenerado en BD) y la identidad actualizada en `tests/libroDiario.test.js` y `tests/property.test.js`. `docs/MANUAL-USUARIO.md` actualizado. Commit «fix(contabilidad): P13, «Pagos fuera de caja» es pasivo, no patrimonio».
- **P15 — NO HECHO (decisión, no olvido): la tabla `pasivos` se queda.** La auditoría la marcaba como no usada (existe y se sincroniza, pero sin pantalla, sin asientos y sin flujo de compra a crédito; Alain opera solo en efectivo). Verificado el código el 2026-12-06, SÍ tiene referencias ocultas fuera del esquema/sync/tipos, así que eliminarla no es un borrado limpio:
  - `src/stores/useNotificacionesStore.ts` (chequeo 7, «Deuda vencida»): lee `db.pasivos` y avisa de deudas con vencimiento pasado (tests en `tests/recordatorios-sync.test.js`).
  - Respaldo/exportación/importación: `pasivos` viaja en el respaldo (`src/stores/exportar.ts`, `src/stores/importacion.ts`, `src/stores/backup/validarEsquema.ts`, `src/stores/backup/importar.ts`); un respaldo viejo puede traer filas de pasivos y borrar la tabla las perdería en silencio al restaurar (el round-trip está probado en `tests/backup.test.js`).
  - Sync: `pasivos` está en `TABLAS_SINCRONIZABLES` (`src/sync/tipos.ts`) con validación en `src/sync/motor.ts` y etiqueta en `src/components/syncWifi/SyncDescartes.vue`.
  - Borrado total: `src/stores/useBackupStore.ts` la vacía junto al resto, y el texto de `src/components/AjustesModal.vue` la nombra (ese archivo no se toca en este lote).
  - Rastro histórico: `src/App.vue` (migración B13) excluye los `movCaja` con concepto «Pago deuda:» — hubo pagos de deuda por movCaja antes de la tabla.
  - Confirmado: ningún flujo escribe en `db.pasivos` (cero escrituras fuera de tests y de la restauración de respaldos) y `generarAsientos` no la lee: no genera asientos. Tests en `tests/lote-c3.test.js` (2 nuevos) fijan ese estado: la tabla existe en el esquema vigente y se sincroniza, pero regenerar el libro con y sin filas de pasivos da los mismos asientos.
  - Lo que haría falta para eliminarla (lote futuro): migración Dexie v14 con `pasivos: null` + actualizar `docs/MODELO-DATOS.md` (versión y nº de tablas, lo verifica `tests/docs-sync.test.js`); sacarla de `TABLAS_SINCRONIZABLES`, `motor.ts` y `SyncDescartes.vue`; quitar el chequeo 7 de notificaciones; sacarla de exportar/importar/validarEsquema/importar con compat para respaldos viejos que la traigan (ignorarla con aviso, no romper la importación); quitarla del borrado total y del texto de `AjustesModal.vue`; actualizar `tests/backup.test.js`, `tests/recordatorios-sync.test.js`, `tests/sync-fondo.test.js` y `tests/restaurar-respaldo-flujo.test.js`.
- **Actualización 2026-12-22 (recorte QUITAR 1):** `pasivos` y `auditorias` salieron de sync/validación/respaldo sin borrar las tablas Dexie ni sus filas locales; un respaldo viejo que las traiga se ignora con aviso y el chequeo 7 de notificaciones sigue leyendo las filas locales. Borrar las tablas del esquema sigue sin hacerse (reversible si se decide conteo físico I5).
- Verificación: typecheck OK, lint OK, suite Vitest completa **118 archivos, 1296 tests, todos pasan** (1290 + 6 nuevos de `tests/lote-c3.test.js`: 4 de P13 y 2 de P15). Build OK. Commits «fix(contabilidad): P13, «Pagos fuera de caja» es pasivo, no patrimonio» y «docs(contabilidad): P15, la tabla `pasivos` se queda (referencias ocultas)».

**Rediseño 2026-12-06 (Hitos 1–3, Ajustes, UX-1/UX-2): HECHO.**

- Inventario absorbe Productos (la ruta Productos desaparece);
  nueva sección Resúmenes (cuadre, Libro Diario, costo de lo vendido
  y ganancia); Socios pasa a llamarse Caja (socios, aportes, retiros,
  gastos, merma, arqueo, cierre, historial único); Reportes
  desaparece; Ajustes en 7 secciones; Compras con interruptor de
  costo total; turnos DESACTIVADOS sin poder activarse (código
  aparcado). Decisión de arquitectura en
  [ADR-0011](decisions/0011-rediseno-2026-12-06.md). El scroll pegado
  quedó arreglado y publicado; falta verificarlo en el teléfono real
  del dueño.

**Hito 4 (cuentas jefe/empleados, lotes A1–A13): CERRADO 2026-12-08.**

- Lotes A1–A13 integrados en main con la CI en verde (A12: migración
  0005 **aplicada y verificada 2026-12-08: 8/10 PASS, 0 FAIL, 2 SKIP
  de Realtime en vivo**); A13 cierra con la verificación en navegador
  (jefe + empleado, varias pestañas) y esta pasada final de docs.
  Queda pendiente la verificación en dos teléfonos reales (checklist
  A13 en `PRUEBAS.md`): login Google y correo de punta a punta,
  «Crear mi tienda» / «Unirme a una tienda», entrada directa del
  empleado con usuario y contraseña, emparejamiento QR offline,
  vender offline, sync nube + WiFi, tiempo real en «La tienda ahora
  mismo», revocación y cola offline. Sin esa prueba no se afirma que
  el flujo completo funcione en vivo.

**Corrección de los 111 hallazgos de la segunda revisión (2026-12-06/07): COMPLETADO.**

- Plan en `~/workspace/your_files/plan-correccion-111-hallazgos.md`
  (lotes B0–B16, 106 hallazgos; D-E1 TypeScript 7 y D-E2 Capacitor 9
  aparcados, no se hacen).
- Integrados en main a 2026-12-07: **106/106 (B0–B16)**, último merge
  `39bf4b6` (B16). Workflows en verde (Tests run 47922653011 y Docs
  run 47922653086, ambos success). B3 ya estaba integrada mucho antes
  (`cc2cc1e`).

**Funciones de mercado (2026-12-06/07): HECHO salvo verificación.**

- Primer informe (18 faltas, prefijo **I**): integrados I1 directorio de clientes
  (solo fiados), I3 código de barras, I7 CSV, I9 venta rápida, I16
  comparar período y E19 crear producto desde búsqueda sin
  resultados. Pendiente de verificar la integración del recibo
  digital I4 (worktree m3) y la sincronización del directorio de
  clientes (hoy local-only).
- Segundo informe (15 hallazgos, prefijo **N**): integrados N2
  cobranza por WhatsApp, N3 venta por peso, N5 límite de crédito, N6
  motivo de anulación obligatorio + reporte, N7 favoritos y más
  vendidos, N8 recibo de abono y N9 conteo de billetes en el arqueo.
- **Comparación de dos períodos lado a lado: HECHO en la oleada 2
  (2026-12-15)**, tarjeta en Resúmenes con dos rangos elegibles
  (ver sección Oleada 2). Antes solo se comparaba el período actual
  contra el anterior en Inicio (`compararPeriodos`).
  N1 (devoluciones) NO se integró: se eliminó la sección por orden
  de Alain el 2026-12-07 (ADR-0007 retirada) y devolver es anular
  con motivo «Devolución del cliente». N4 (sugerencia de reposición)
  NO se integró: la sección Reposición se eliminó por orden de Alain
  el 2026-12-07 y no hay código de reposición en `src/` (cero
  ocurrencias). Dexie v17 (27 tablas, 21 sincronizables).
- Decisiones en [ADR-0012](decisions/0012-funciones-mercado.md).
  La disposición ítem por ítem de los dos informes está en
  «Disposición de los informes de mercado» más abajo.

### Disposición de los informes de mercado (revisión final, 2026-12-08)

Los dos informes usan numeración propia y se solapan (los dos tienen
un #2, un #5 y un #8 distintos): aquí se distinguen con prefijo
**I** (primer informe, 18 ítems) y **N** (segundo informe, 15 ítems).
«HECHO» significa integrado y verificado contra el código en esta
revisión; «sin decisión registrada» significa que ni Alain ni los
docs han decidido sobre ese ítem.

| Ítem | Función                                        | Disposición                                                                                                                                                                                   |
| ---- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1   | Directorio de clientes                         | HECHO (solo fiados; sincroniza desde la oleada 1, 2026-12-15)                                                                                                                                 |
| I2   | Informe de flujo de caja                       | PENDIENTE, sin decisión registrada                                                                                                                                                            |
| I3   | Código de barras al vender                     | HECHO (desactivado por defecto; `@zxing/browser`)                                                                                                                                             |
| I4   | Recibo digital por venta                       | HECHO salvo verificación (worktree m3; `ReciboModal.vue` existe)                                                                                                                              |
| I5   | Conteo físico de inventario                    | PENDIENTE, sin decisión registrada (la tabla `auditorias` existe desde v5, sin pantalla)                                                                                                      |
| I6   | Categorías de producto                         | SOLO DOCUMENTAR (decisión de Alain; §7.1)                                                                                                                                                     |
| I7   | Importar/exportar CSV                          | HECHO (productos; `papaparse`)                                                                                                                                                                |
| I8   | Compra a crédito / cuentas por pagar           | NO HECHO (la tabla `pasivos` existe, sin pantalla ni asientos; Alain opera solo en efectivo)                                                                                                  |
| I9   | Venta rápida                                   | HECHO                                                                                                                                                                                         |
| I10  | Ventas en espera (apartados)                   | PENDIENTE, sin decisión registrada                                                                                                                                                            |
| I11  | Fotos de producto                              | PENDIENTE, sin decisión registrada                                                                                                                                                            |
| I12  | Variantes (talla, color)                       | PENDIENTE, sin decisión registrada                                                                                                                                                            |
| I13  | Fidelidad (puntos)                             | PENDIENTE, sin decisión registrada                                                                                                                                                            |
| I14  | Vencimiento en los lotes                       | PENDIENTE, sin decisión registrada (`fechaVencimiento` solo existe en fiados, no en lotes)                                                                                                    |
| I15  | Precios mayorista / minorista                  | PENDIENTE DE DECISIÓN CONCRETA de Alain (ADR-0012 solo dice «sí mayorista», sin umbral ni tipo de cliente ni cómo se aplica al vender; oleada 2 lo dejó documentado sin inventar la mecánica) |
| I16  | Comparar período                               | HECHO                                                                                                                                                                                         |
| I17  | Informe de valoración de inventario            | PARCIAL (el valor total se ve en Inventario; no hay informe de valoración dedicado)                                                                                                           |
| I18  | Pagos divididos                                | PENDIENTE, sin decisión registrada                                                                                                                                                            |
| N1   | Devoluciones de cliente                        | ELIMINADA por orden de Alain (2026-12-07; devolver = anular con motivo)                                                                                                                       |
| N2   | Cobranza de fiados por WhatsApp                | HECHO                                                                                                                                                                                         |
| N3   | Venta por peso                                 | HECHO                                                                                                                                                                                         |
| N4   | Sugerencia de reposición                       | DESCARTADA por orden de Alain (2026-12-07; la sección Reposición se eliminó; cero ocurrencias de «reposición» en `src/`)                                                                      |
| N5   | Límite de crédito por cliente                  | HECHO                                                                                                                                                                                         |
| N6   | Motivo de anulación + reporte                  | HECHO                                                                                                                                                                                         |
| N7   | Más vendidos y favoritos                       | HECHO                                                                                                                                                                                         |
| N8   | Recibo de abono                                | HECHO                                                                                                                                                                                         |
| N9   | Conteo de billetes en el arqueo                | HECHO                                                                                                                                                                                         |
| N10  | Etiquetas de precio con código de barras (PDF) | PENDIENTE (documentado para después, ADR-0012)                                                                                                                                                |
| N11  | Notificaciones push                            | PENDIENTE (documentado; verificar primero que lleguen al teléfono desde Cuba)                                                                                                                 |
| N12  | Órdenes de compra a proveedor                  | PENDIENTE (documentado para después)                                                                                                                                                          |
| N13  | Combos / paquetes                              | PENDIENTE (documentado para después)                                                                                                                                                          |
| N14  | Exportar ventas a CSV                          | PENDIENTE (documentado para después; el CSV actual es solo de productos)                                                                                                                      |
| N15  | Bloqueo automático por inactividad             | PENDIENTE (documentado para después)                                                                                                                                                          |

### Disposición de la auditoría 2026-12-06 (revisión final, 2026-12-08)

Auditoría completa en `~/workspace/your_files/auditoria-tienda-pro.md`
(19 errores, 21 problemas, 10 mejoras). «CERRADO» indica dónde quedó
cada cosa; «sin verificar en esta pasada» significa que ni los docs
ni una búsqueda dirigida en el código lo resolvieron y queda para una
pasada de código, no de docs.

| Hallazgo                                                                 | Disposición                                                                                                                                                                                                       |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1 Balance general sin Banco/Tarjeta                                     | CERRADO (lote FIX-A, `ad384f4`: `balanceGeneral()` lee Banco y Tarjeta; verificado en `libroDiarioConsultas.ts:94-95`)                                                                                            |
| E2 Retiro/reparto deja la caja en negativo                               | CERRADO (`useCapitalStore.ts` valida el monto contra `saldoCajaFresco()`)                                                                                                                                         |
| E3 Período cerrado modificable por detrás                                | CERRADO (lote C2)                                                                                                                                                                                                 |
| E4 Cuadre por turno ignora gastos/retiros/abonos                         | CERRADO (lote C2)                                                                                                                                                                                                 |
| E5 Cuadre por producto pierde ventas sin `lotesUsados`                   | CERRADO (lote C2)                                                                                                                                                                                                 |
| E6 Cuadre muestra stock actual como si fuera del período                 | CERRADO (lote C2)                                                                                                                                                                                                 |
| E7 Gasto por transferencia/tarjeta contabilizado mal                     | CERRADO (lote FIX-A, `ad384f4`: `cuentaHaberGasto()` usa `metodoPago`; la UI deshabilita «Sale de caja» si no es efectivo)                                                                                        |
| E8 Compras sin método de pago                                            | CERRADO en la oleada 2 (2026-12-15) como «compras solo en efectivo», coherente con ventas/gastos y con ADR-0012: toda compra resta de caja y la UI de Compras lo dice; no hay transferencia ni crédito en compras |
| E9 Socio con aporte no regenera el libro                                 | CERRADO (Hito 2: el Libro Diario regenera al entrar)                                                                                                                                                              |
| E10 Diferencia de arqueo fuera de la ganancia del período                | CERRADO (`useCierresStore.ts`: la ganancia del período incluye sobrantes y ajustes de arqueo, lote C1/E10)                                                                                                        |
| E11 Compra acepta costo 0                                                | CERRADO (Hito 1b: costo obligatorio > 0)                                                                                                                                                                          |
| E12 Retiros con signo invertido en el historial                          | CERRADO (Hito 3: signo negativo)                                                                                                                                                                                  |
| E13 Badge de stock contradice el filtro «Stock bajo»                     | CERRADO (badge y filtro usan la misma regla `stockBajo`, `useProductosStore.ts:128`)                                                                                                                              |
| E14 Barra inferior no marca la sección desde «Más»                       | CERRADO (el botón «Más» queda activo en Clientes, Equipo, «La tienda ahora mismo» y «Ventas en conflicto»; lote R3 P4)                                                                                            |
| E15 Recomendaciones que parecen botones                                  | CERRADO (lote UX-2)                                                                                                                                                                                               |
| E16 Búsqueda global sin Compras ni Fiados                                | CERRADO (lote UX-1: `GlobalSearch.vue` indexa compras y fiados)                                                                                                                                                   |
| E17 «Mostrar más» con contador y paginación compartidos                  | CERRADO (lote UX-1: paginación por grupo en `useHistorial.ts`)                                                                                                                                                    |
| E18 Editar/archivar solo por pulsación larga, sin pista                  | CERRADO (lote UX-2: pista visible en Inventario)                                                                                                                                                                  |
| E19 Buscar un producto inexistente no ofrece crearlo                     | CERRADO (lote UX-2; confirmado con test en FIX-C)                                                                                                                                                                 |
| P1 Cierre no registra el «por cobrar»                                    | CERRADO (Hito 3: «Disponible para retiro» se desglosa en cobrada vs. por cobrar)                                                                                                                                  |
| P2 Retiro individual sin socio                                           | NO SE HACE (decisión de Alain: queda como está)                                                                                                                                                                   |
| P3 Reparto redondea y la suma difiere                                    | CERRADO (Hito 3: el preview aplica el residuo y cuadra exacto)                                                                                                                                                    |
| P4 Aporte de socio eliminado reaparece «sin asignar»                     | CERRADO (`useSociosStore.ts:220`: no reaparece)                                                                                                                                                                   |
| P5 Preview de reparto muestra la ganancia neta                           | Sin verificar en esta pasada (la vista de Reportes donde vivía desapareció en el Hito 3; no se localizó el preview equivalente en Resúmenes)                                                                      |
| P6 Compras se borran en duro                                             | Sin verificar en esta pasada (por diseño la compra solo se borra si su lote no tiene ventas; el asiento se regenera desde la tabla)                                                                               |
| P7 `aplicarLotesEnBD` ignora un lote borrado                             | NO APLICA (decisión registrada)                                                                                                                                                                                   |
| P8 Anulación de ítem no actualiza el estado del fiado                    | Sin verificar en esta pasada (anular la venta entera sí borra su fiado; la anulación parcial de ítem no se verificó)                                                                                              |
| P9 Desempate FIFO no determinista                                        | NO APLICA (decisión registrada)                                                                                                                                                                                   |
| P10 `valorInventario` incluye lotes con stock negativo                   | Sin verificar en esta pasada                                                                                                                                                                                      |
| P11 Abono con tolerancia de $0,01                                        | CERRADO (`useFiadosStore.ts:186-187`: el abono se limita al saldo pendiente; la caja nunca registra más de lo abonado)                                                                                            |
| P12 Sin campo de descuento                                               | CERRADO (el ítem de venta trae `descuento` y el helper `precioConDescuento`; la traza es el precio editado en el carrito)                                                                                         |
| P13 «Pagos fuera de caja» como patrimonio                                | CERRADO (lote C3: se reclasifica a pasivo)                                                                                                                                                                        |
| P14 Capital inicial no viaja en la sync                                  | CERRADO (Lote A11: el capital inicial viaja como una fila de la tabla `capital` — que ya se sincroniza — con id fijo `capital-inicial` y tipo `inicial`)                                                          |
| P15 Pasivos sin pantalla ni asientos                                     | NO HECHO por decisión (la tabla se queda por referencias ocultas; ver §1.11)                                                                                                                                      |
| P16 Manual vs. código (D1–D9)                                            | CERRADO en esta pasada (D1, D3, D5, D8 y también D2, D7, D9 corregidas contra el código; D4 y D6 ya estaban cerradas)                                                                                             |
| P17 Solapamientos y conteos                                              | CERRADO (Hito 3: historial único)                                                                                                                                                                                 |
| P18 Búsquedas desiguales entre vistas                                    | CERRADO (Hito 3: buscadores del historial y de socios)                                                                                                                                                            |
| P19 Etiquetas engañosas                                                  | CERRADO (Hito 3 + lote UX-2)                                                                                                                                                                                      |
| P20 Confirmaciones que sobran, estados vacíos mudos                      | CERRADO (lote UX-2)                                                                                                                                                                                               |
| P21 Coherencia visual y de texto                                         | CERRADO (lote UX-2)                                                                                                                                                                                               |
| M1 Dos fuentes de verdad de ganancia bruta                               | CERRADO (lote C2: invariante de ganancia)                                                                                                                                                                         |
| M2 Costo de compra sin redondear a 4 decimales                           | CERRADO (el costo se redondea con `m()` al guardar, `ComprasView.vue:371-388`)                                                                                                                                    |
| M3 Umbrales de stock casi-cero inconsistentes                            | CERRADO (umbral único `EPSILON_STOCK` en `utils/numero.ts`, usado en lotes y alertas)                                                                                                                             |
| M4 Mermas (nits)                                                         | CERRADO (Hito 3: el historial de ajustes no muestra «- $0,00»; «Error de registro» cuenta como merma por decisión de negocio)                                                                                     |
| M5 `gananciaItem` existe dos veces                                       | CERRADO (lote C2: el store delega en el servicio FIFO)                                                                                                                                                            |
| M6 `cajaFinal` del cierre no se usa                                      | CERRADO (Hito 3: el Historial de Cierres muestra la caja al cerrar)                                                                                                                                               |
| M7 Cierre con turno abierto avisa pero no bloquea                        | CERRADO (lote C2: bloquea salvo confirmación explícita)                                                                                                                                                           |
| M8 Libro sin asiento de cierre ni BG por período                         | CERRADO (Hito 2: balance acotado por período, sin asiento de cierre)                                                                                                                                              |
| M9 Cobertura del Libro (property test)                                   | CERRADO (Hito 2: diagnóstico con filas Por cobrar y Banco/Tarjeta)                                                                                                                                                |
| M10 Acceso rápido a cobrar fiados; tope silencioso; tabla de 10 columnas | Sin verificar en esta pasada (la búsqueda global tiene topes por grupo, `GlobalSearch.vue:311-373`; no se verificó si avisa de que hay más ni el acceso rápido a cobrar fiados)                                   |

**Cuentas y empleados (2026-12-07): CERRADO 2026-12-08 (Hito 4).**

- Lote A1a integrado: Dexie v15 (luego v16, luego v17 por la
  eliminación de Devoluciones) + tablas de equipo (`empleados`,
  `dispositivos`, `miembros`, `avisos`); 21 tablas sincronizables.
  Paso A0 hecho por API (autorizado por Alain): Email habilitado con
  confirmación desactivada, Google verificado. Migración 0003
  aplicada y verificada (autorizada por Alain): `miembros_tienda`,
  RLS, CHECK con 21 valores.
- Cerrado en el Hito 4: A1b (campos vendedor/dispositivo/conflicto),
  A2 (login con correo, sin auto-registro), A4 (sección Equipo), A9
  tiempo real (migración 0004 aplicada y verificada), A9b tiempo real
  en la app, A12 (migración 0005 aplicada y verificada 2026-12-08) y
  A13 (verificación en navegador con varias pestañas, jefe +
  empleado, y esta pasada de docs). Decisiones en
  [ADR-0008](decisions/0008-backend-supabase.md),
  [ADR-0009](decisions/0009-cuentas-jefe-empleados.md) y
  [ADR-0013](decisions/0013-usuario-clave-empleado.md).
- Queda pendiente solo la verificación en dos teléfonos reales
  (checklist A13 en `PRUEBAS.md`).

**Capacitor / Android (2026-12-07): CERRADO (lotes C1–C5).**

- Auditoría completa (H1–H7: conectividad `navigator.onLine`, el
  `versionCode 1` / `versionName "1.0"` frente a la app 6.0.0, colores
  de marca, logger, GitHub Releases, permisos, `viewport-fit`). Lotes
  C1–C5 integrados en `main` (merge `1945887`): C1 conectividad real
  (`@capacitor/network`), C2 versión Android sincronizada con
  `package.json` (`versionCode 60000`, `versionName "6.0.0"`), C3
  splash y barra en verde de marca, C4 logger con `appendFile` +
  permiso VIBRATE, C5 APK en GitHub Releases + `docs/CAPACITOR.md`.
- Quedan: H7 `viewport-fit=cover` (bloqueado por r8) y H8 verificar
  en teléfono real que Supabase preserva el `state` hasta
  `tiendapro://auth`.

**OTA autoalojada (2026-12-07): CLIENTE INTEGRADO, SERVIDOR PENDIENTE.**

- Diseño completo (2026-12-06). Decisiones de Alain 2026-12-07:
  Cloudflare Pages SOLO (sin GitHub Pages), firma RSA desde el día
  uno, descarga con pausa/reanudación, pregunta antes de usar datos
  móviles, aplica al próximo arranque, v7.0.0 exige reinstalar el APK
  una vez, R2 fuera. Decisión en
  [ADR-0010](decisions/0010-ota-cloudflare-pages.md).
- Cliente OTA (lotes O1–O3) integrado: `src/sync/ota.ts` con
  `@capawesome/capacitor-live-update`, 73 tests. Servidor (lote O4:
  job de CI que publica el bundle firmado y `updates.json` en
  Cloudflare Pages) en la rama `ota-4` (commit `0145a5c`), SIN
  integrar. Falta además el proyecto de Cloudflare Pages y sus
  secretos, que dependen de Alain. Sin eso la OTA no descarga nada y
  el APK se reinstala a mano.

**Versión 7.0.0: solo al final.** La versión se queda en 6.0.0 hasta
que todo el trabajo grande esté completo y verificado; entonces se
sube a 7.0.0, se hace la revisión completa (tests, rendimiento,
navegador con jefe + empleado, teléfono real) y el dueño revisa la
versión completa y reinstala el APK.

**Pendiente de verificación en teléfono real (no verificable en la VM):** el scroll pegado, el enlace WiFi (alcance del QR, permiso de cámara), el acceso con Google completo (PKCE y preservación del `state` hasta `tiendapro://auth`), la sincronización entre dos teléfonos, el multi-pestaña jefe + empleado y que las notificaciones push lleguen al teléfono desde Cuba.

---

## 1. Seguridad y no perder dinero

### 1.1 El PIN no tiene bloqueo por intentos ni longitud mínima

- **Dónde:** `src/stores/useUIStore.ts:126-150` (`pedirPin`), `src/components/AjustesModal.vue:94-99,416-430`.
- **Qué:** ante un PIN incorrecto solo sale un toast y se puede reintentar
  indefinidamente, sin contador ni espera. El PIN nuevo acepta cualquier
  cadena de hasta 6 caracteres (el «4 dígitos» del placeholder no se valida).
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 1.2 Importar un respaldo puede cambiar el PIN y toda la configuración

- **Dónde:** `src/stores/useBackupStore.ts:547-580` (`importarData`), `:277-290`
  (`validarEsquema` solo comprueba que `cfg` sea un objeto).
- **Qué:** la importación reemplaza `cfg` al completo, incluido `pin` y
  `pinActivo`. Un archivo manipulado podría fijar un PIN conocido o desactivar
  el PIN. Solución: no importar nunca `pin`/`pinActivo` desde el respaldo, y
  validar el resto de `cfg` campo a campo.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 1.3 El aviso de error del cobro puede mentir: la venta sí se guardó

- **HECHO (oleada P0-2+3, commit «feat: método de pago en el cobro e idempotencia del watchdog»).**
- **Dónde:** `src/utils/watchdog.ts:5-21`, `src/composables/useCobro.ts:137,165-180`.
- **Qué:** el watchdog es solo un `Promise.race` con timeout de 15 s: al
  expirar muestra «Puede haber quedado a medias», pero la transacción Dexie
  sigue corriendo y la venta puede terminar guardándose. El usuario cree que
  no se cobró y puede cobrar la misma venta dos veces.
- **Esfuerzo:** mediano. **Impacto:** alto.

### 1.4 El autosave falla en silencio y su escritura no es atómica

- **Dónde:** `src/services/autosave.ts:48-82`, `src/services/backupFolder.ts:50-88`.
- **Qué:** si el autosave falla, el `catch` solo hace `console.error` (sin
  aviso visible) y un guardado concurrente se descarta sin reintento. El
  archivo se escribe directo, sin temporal + renombrado: un corte a mitad
  puede dejar un respaldo corrupto que solo se descubre al restaurar.
- **Esfuerzo:** pequeño-mediano. **Impacto:** alto.

### 1.5 Sin aviso de poco espacio en el teléfono

- **Dónde:** `src/composables/useStorageInfo.ts:48-56`, `src/components/AjustesModal.vue:150-185`.
- **Qué:** no hay ningún manejo de `QuotaExceededError` en todo `src/`. El
  espacio solo se mide al abrir Ajustes y solo cambia un color. Con el
  teléfono lleno, las escrituras fallan con un error genérico.
- **Esfuerzo:** mediano. **Impacto:** alto.

### 1.6 El enlace de vuelta de Google acepta tokens de cualquiera

- **Dónde:** `src/sync/nube.ts:163-196` (`alVolverDeGoogle`, `leerTokens`),
  `android/app/src/main/AndroidManifest.xml:26-32`.
- **Qué:** cualquier URL `tiendapro://auth` con `access_token`/`refresh_token`
  en el fragmento se acepta y se vincula la cuenta, sin `state` ni nonce.
  Una app o enlace malicioso podría vincular la cuenta del atacante y la sync
  empezaría a subirle la contabilidad.
- **Esfuerzo:** mediano. **Impacto:** alto.
- **Endurecido (oleada P1-B, 2026-12-04):** `verificarRegresoGoogle()` exige el `state` siempre (fail-closed, un solo uso, TTL 10 min); sin state o con state distinto, los tokens se rechazan. **Corregido (lote r8, SEG-E1, 2026-12-06):** `createClient` fija `auth: { flowType: 'pkce' }` y el regreso `?code=` se intercambia con `exchangeCodeForSession(code)` manteniendo la verificación de `state`; los tokens en URL solo quedan como fallback explícito y documentado. **Pendiente:** verificar en teléfono real que Supabase preserve el state hasta `tiendapro://auth` y que el flujo PKCE funcione con Google (ver oleada P1-B arriba).

### 1.7 La sync WiFi no autentica a la otra parte

- **Dónde:** `src/sync/webrtc.ts:24-30`, `src/sync/enlace.ts`, `src/components/SyncWifi.vue`.
- **Qué:** el canal WebRTC va cifrado (DTLS) pero sin PIN de emparejamiento ni
  huella: basta con el QR/código. Quien esté en la misma WiFi (o fotografíe
  el QR) recibe una copia completa del negocio y puede inyectar filas.
- **Esfuerzo:** mediano. **Impacto:** alto.
- **Endurecido (oleada P1-B, 2026-12-04):** 3 intentos por sesión con espera creciente (1 s, 2 s, 4 s); al 3er fallo se corta la sesión y se genera un código nuevo. Ver oleada P1-B arriba.

### 1.8 La sync no valida el contenido que recibe

- **Dónde:** `src/sync/motor.ts:79-84` (`esValida`), `supabase/migrations/0001_sync_nube.sql:47-72`.
- **Qué:** solo se comprueba tabla, id, `ts` numérico y `datos` objeto. Un
  `ts` arbitrario del emisor decide los conflictos y los datos se aplican sin
  pasar por los schemas Zod: montos negativos, fechas imposibles o una lápida
  con `ts` futuro que borra filas.
- **Esfuerzo:** mediano. **Impacto:** alto.
- **Endurecido (oleada P1-B, 2026-12-04):** coherencia entre campos en `validarFilaRemota()` (id, lotes, totales de venta/compra/cierre/turno/distribución). **Pendiente:** ítems de venta que referencian un producto inexistente (no se rechazan: la venta puede llegar antes que el producto) y validación en el servidor (no existe; no se tocó la migración). Ver oleada P1-B arriba.

### 1.9 Las iteraciones PBKDF2 del respaldo cifrado las controla el archivo

- **Dónde:** `src/stores/useBackupStore.ts:188-198`.
- **Qué:** al importar, `kdf.iter` se lee del archivo sin mínimo ni máximo
  (`iter: 1` haría trivial la fuerza bruta) y no hay límite de intentos de
  contraseña. Solución: mínimo de iteraciones y tope de intentos.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 1.10 Cerrar sesión en la nube no borra los datos locales

- **Dónde:** `src/sync/nube.ts:198-205`.
- **Qué:** `salirDeNube()` solo cierra la sesión y borra el cursor; la
  IndexedDB completa queda en el teléfono y se mezcla con la siguiente cuenta.
- **Esfuerzo:** pequeño. **Impacto:** medio.
- **Resolución (2026-11-28):** el diálogo ofrece conservar o borrar; borrar
  pide el PIN (`ui.pedirPin`) y solo con el PIN correcto ejecuta
  `salirDeNube({ borrarDatosLocales: true })`. Antes el PIN se pedía al abrir
  el diálogo y el botón rojo borraba de un toque. Tests en
  `tests/cuenta-nube-salir.test.js` (13 tests tras la oleada P1-B).
- **Endurecido (oleada P1-B, 2026-12-04):** opción explícita (desmarcada por defecto) de borrar también la carpeta de respaldos (`Documents/backups/`) con el mismo PIN; por defecto ningún archivo se borra. Ver oleada P1-B arriba.

### 1.11 Datos en claro en reposo (hash del PIN incluido)

- **Dónde:** `src/db.ts`, `src/services/backupFolder.ts:38-70`,
  `src/stores/exportar.ts:59`.
- **Qué:** IndexedDB sin cifrar, autosave como gzip JSON en claro y el export
  plano incluye `cfg` con el hash del PIN. El export cifrado existe pero es
  opt-in y no cubre autosave/`backupAuto`.
- **Esfuerzo:** grande. **Impacto:** alto.
- **Resolución parcial (oleada P2-C, 2026-12-04, commit `feat(seguridad):
oleada P2-C, autosave y backupAuto cifrados en reposo (1.11)`):** el
  autosave y el `backupAuto` ya se guardan CIFRADOS (sobre v2 AES-256-GCM,
  el mismo formato del export cifrado) y los viejos en claro se siguen
  leyendo. De dónde sale la clave (`src/services/claveRespaldo.ts`):
  con el PIN introducido en esta sesión, PBKDF2-SHA256 600k derivada del
  PIN (la app no tiene bloqueo al arrancar, así que el PIN solo está
  disponible cuando el usuario lo escribe para una operación sensible o
  al crearlo/cambiarlo; la clave vive solo en memoria); si no, una clave
  AES-256 aleatoria del dispositivo guardada en Preferences
  (almacenamiento privado de la app, no en la carpeta compartida
  `Documents/backups/`). El export plano se mantiene como vía de escape,
  pero Ajustes avisa que sale sin cifrar. Tests en
  `tests/autosave-cifrado.test.js` (21 tests: round-trip con clave del
  dispositivo y con PIN, viejos en claro, PIN cambiado/incorrecto sin
  borrar el respaldo, export v2, `backupAuto` cifrado y restauración,
  importación de ambos sobres). Ver `docs/RESPALDOS.md` y
  `docs/SEGURIDAD.md` (sección «Respaldo automático cifrado»).
- **Pendiente (no hecho en P2-C, con motivo):**
  - **Cifrado completo de IndexedDB (`src/db.ts`):** la base de datos
    local (productos, ventas, caja…) sigue en claro. Cifrarla exige una
    capa de cifrado a nivel de base de datos (tipo SQLCipher) o cifrar
    cada registro antes de escribirlo, con migración de todos los datos
    vivos y una clave que sobreviva a reinicios sin pedir el PIN en cada
    arranque (hoy no hay pantalla de bloqueo). Esfuerzo grande y riesgo
    de dejar al usuario fuera de sus datos si la migración falla; el
    autosave cifrado ya cubre la copia que sale a la carpeta compartida,
    que era la exposición mayor.
  - **Clave del dispositivo en el Keystore de Android:** hoy vive en
    Preferences en claro (privado de la app, pero no hardware). Migrarla
    al Keystore exige un plugin de almacenamiento seguro y cambios en el
    build nativo; protege la carpeta compartida, no un teléfono rooteado.
  - **Respaldo pre-importación (`preImportBackup`) en claro:** la copia
    de seguridad que se guarda antes de importar sigue en claro en
    IndexedDB (almacenamiento privado, no carpeta compartida). Aplicar el
    mismo sobre es mecánico, pero se dejó fuera de P2-C para no tocar el
    flujo de importación en esta oleada.

### 1.12 Entrar con correo y contraseña (Hito 4, Lote A2)

- **Dónde:** `src/sync/nube.ts` (`entrarConCorreo`), `src/stores/useNubeStore.ts`
  (`entrarConCorreo`, `eleccionTienda`), `src/components/CuentaNube.vue`.
- **Qué:** solo se podía entrar con Google; el proveedor Email estaba
  deshabilitado y no había login por correo. El Hito 4 pedía además una UI
  de «registrarse», descartada por decisión de Alain (Corrección 1): el
  jefe crea las cuentas, no hay auto-registro.
- **Esfuerzo:** mediano. **Impacto:** alto (es el camino para empleados sin cuenta de Google).
- **Resolución (Lote A2, 2026-12-07):** proveedor Email habilitado en el
  proyecto con la confirmación desactivada (A0, por API); `entrarConCorreo`
  con `signInWithPassword` sobre el mismo cliente PKCE y la misma sesión
  persistida (`tp-nube-sesion`) que Google — una sola sesión, no dos — y
  errores ya en español (correo/clave incorrectos, sin internet).
  `salirDeNube` cierra también la sesión de correo (mismo `signOut`).
  «Nube y cuenta» tiene el formulario de correo y clave, sin ninguna vía
  de registro, y la elección «Crear mi tienda / Unirme a una tienda»
  (D11): la cuenta no es la tienda; la creación y la unión se completan
  en Equipo (Lotes A4/A5). Tests en `tests/cuenta-correo.test.js` (23 tests:
  login correcto, credenciales malas, sin internet, vacíos, salir cierra
  la sesión de correo, store, formulario sin registro, elección D11).
- **Fix al probar en el navegador (2026-12-07):** `esErrorTransitorio`
  (`src/sync/nube.ts`) no trataba el `status: 0` (sin respuesta HTTP):
  el `AuthRetryableFetchError` de supabase-js con la red caída caía en el
  mensaje genérico «No se pudo entrar» en vez de «Sin conexión a
  internet». Ahora `status: 0` cuenta como transitorio (también para el
  reintento con backoff de la sync). Test que lo cubre en
  `tests/cuenta-correo.test.js`.
- **Pendiente:** verificar en teléfonos reales el login por correo de
  punta a punta, junto con el resto del Hito 4 (checklist A13 en
  `PRUEBAS.md`; Lote A13: verificación en navegador hecha, teléfonos
  reales pendientes).

---

## 2. Vender y cobrar más rápido y sin errores

### 2.1 Vender varios productos exige reabrir el buscador por cada uno

- **Dónde:** `src/stores/useVentasStore.ts:143-146`, `src/views/VentasView.vue:37`.
- **Qué:** al añadir un producto se limpia la búsqueda y se cierra el
  desplegable. Vender 5 productos = 5 veces tocar buscador + escribir + tocar
  resultado. Mantener el buscador abierto y con el texto acelera el flujo más
  repetido de la app.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 2.2 Confirmar pago queda bajo la calculadora; sin calculadora no valida lo recibido

- **Dónde:** `src/views/VentasView.vue:268-310`, `src/composables/useCobro.ts:47,170-186`.
- **Qué:** con la calculadora abierta, «Confirmar Pago» queda al final y exige
  desplazar el modal. Y solo se valida que no falte dinero si la calculadora
  está abierta (cerrada por defecto): con ella cerrada, la venta se procesa
  sin preguntar cuánto se recibió. El tendero puede cobrar de menos sin aviso.
- **Esfuerzo:** pequeño/mediano. **Impacto:** alto.

### 2.3 «Limpiar carrito» borra toda la venta sin confirmación

- **Dónde:** `src/views/VentasView.vue:51,104-106`.
- **Qué:** vacía el carrito de un toque, sin confirmación ni deshacer, justo
  debajo de «Cobrar Venta». Lo mismo el × de cada línea.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 2.4 Ajuste de inventario (merma/sobrante) sin confirmación

- **Dónde:** `src/views/InventarioView.vue:220-270`.
- **Qué:** «Registrar ajuste» escribe en BD, consume lotes FIFO y genera
  asientos directamente. Una cantidad o motivo equivocado borra stock y valor
  real sin ninguna barrera.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 2.5 La calculadora de billetes exige rellenar 9 filas a mano

- **Dónde:** `src/composables/useCobro.ts:26`, `src/views/VentasView.vue:274-300`.
- **Qué:** 9 inputs de denominaciones fijas, sin botones «+1 billete», sin
  «monto exacto» ni campo único de «recibido». Además está oculta por defecto.
- **Esfuerzo:** mediano. **Impacto:** medio.

### 2.6 Errores técnicos volcados tal cual en toasts de 3 segundos

- **Dónde:** `src/utils/toast.ts:22-24`, `src/services/fifo.ts:27,55`,
  `src/stores/useBackupStore.ts:241,272,610,683,727`, entre otros.
- **Qué:** 10 sitios vuelcan `e.message` interno («No hay lotes disponibles»,
  «Lote con ventas: no editable»…) y 7 anteponen un genérico «Error: ». Los
  toasts duran 3 s y solo se ven 3 a la vez. Los errores de sync sí están en
  lenguaje claro; el problema es la inconsistencia.
- **Esfuerzo:** mediano. **Impacto:** alto.

---

## 3. Sincronización que no falle en silencio

### 3.1 La sync solo corre mientras el panel «Nube y cuenta» está abierto

- **Dónde:** `src/sync/nube.ts:48-98`, `src/components/CuentaNube.vue:50,104-115`.
- **Qué:** el ritmo automático (al abrir, al volver, cada 30 s) vive dentro del
  componente. Si se cierra el panel, no hay más sync hasta volver a abrirlo.
  Un temporizador en el store o en `App.vue` (solo con sesión activa) la haría
  realmente automática.
- **Esfuerzo:** mediano. **Impacto:** medio.

### 3.2 La sync automática falla en silencio; el reintento está escondido

- **Dónde:** `src/components/CuentaNube.vue:43-60,111,144-146`.
- **Qué:** si una vuelta falla, solo se escribe el aviso dentro del panel
  (invisible si está cerrado). No hay toast ni banner. Reintentar exige tocar
  el indicador y luego «Sincronizar ahora».
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 3.3 El indicador se pone en rojo a los 10 minutos sin sync

- **Dónde:** `src/stores/useNubeStore.ts:19,33`, `src/components/SyncIndicador.vue:20-46`.
- **Qué:** con internet intermitente (lo normal en Cuba) el chip pasa gran
  parte del día en rojo aunque no haya ningún problema: los datos viven en el
  teléfono y la sync es solo respaldo. El rojo permanente enseña a ignorarlo
  justo cuando aparezca un error real.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 3.4 Sin reintento ni backoff en la vuelta de nube

- **Dónde:** `src/sync/nube.ts:55-98`.
- **Qué:** un error de red transitorio aborta toda la vuelta. Los cursores ya
  son reanudables, así que un reintento con backoff encaja sin cambiar nada.
- **Esfuerzo:** pequeño-mediano. **Impacto:** medio-bajo.

### 3.5 La tabla `cambios` crece sin límite: `compactar()` existe pero nadie la llama

- **Dónde:** `src/sync/seguimiento.ts:138-153` (solo la llama un test).
- **Qué:** cada alta, edición y borrado añade una fila para siempre. La primera
  sync hace `toArray()` de toda la tabla, así que su coste crece con la vida
  de la tienda. Basta llamar a `compactar(cursor)` tras una sync exitosa.
- **Esfuerzo:** pequeño. **Impacto:** medio-alto.
- **Resolución (2026-11-28):** ya la llamaban nube y WiFi desde el commit
  0550923; solo faltaba el test de que una sync fallida no compacta, añadido
  en `tests/wifi-compactar.test.js` (3 tests).

### 3.6 El motor de sync hace lecturas N+1 secuenciales por fila

- **Dónde:** `src/sync/motor.ts:134-160,199-258`.
- **Qué:** por cada cambio/fila remota, un `get()` + `ultima()` secuenciales.
  En la primera sync de una tienda con miles de ventas son miles de lecturas
  en serie. Solución: precargar marcas por tabla o `bulkGet`.
- **Esfuerzo:** mediano. **Impacto:** medio.

### 3.7 Recordatorios que faltan: sync pendiente y deuda vencida

- **Dónde:** `src/stores/useNotificacionesStore.ts:178-283`.
- **Qué:** los datos ya existen (tabla `cambios` + cursor en `syncMeta` para
  la sync pendiente; tabla `pasivos` con `vencimiento` para deudas). Falta
  avisar. También: nada suena con la app cerrada (todas las notificaciones
  dependen de un `setInterval` con la app abierta) y el chequeo de agotados
  solo corre tras vender.
- **Esfuerzo:** pequeño (avisos) / mediano (notificar con app cerrada). **Impacto:** alto.

---

## 4. Código que se mantenga sin romperse

### 4.1 El predicado «en el período actual» está duplicado en 8 sitios

- **Dónde:** `src/stores/useVentasStore.ts:91,108`, `useComprasStore.ts:38-39`,
  `useGastosStore.ts:41`, `useAjustesStore.ts:40`, `useCierresStore.ts:143-154`,
  `src/composables/useCuadre.ts:141`, `src/composables/useHistorial.ts:44-47`,
  `src/insights.ts:148`.
- **Qué:** en todos se repite `new Date(configStore.periodoInicio)` + filtro +
  `reduce`. Es el punto exacto donde ya hubo 3 bugs de `periodoInicio`: hoy
  2 sitios usan `inicioDiaLocal()` y 6 usan `new Date()` crudo. Además los
  mismos totales se calculan 3 veces (ventas, cierres, cuadre).
- **Esfuerzo:** mediano. **Impacto:** alto.

### 4.2 `new Date()` casi 200 veces; cada filtro vuelve a parsear las mismas fechas

- **Dónde:** `src/insights.ts` (~15 filtros sobre el mismo array),
  `src/composables/useCuadre.ts:141-148`, `src/stores/useVentasStore.ts:91-108`.
- **Qué:** en `generarRecomendaciones` una venta se parsea unas 15 veces por
  ejecución. Solución: un helper `enPeriodo(fecha)` (junto con 4.1) y/o
  pre-parsear a timestamp una sola vez.
- **Esfuerzo:** pequeño-mediano. **Impacto:** medio.
- **Resolución parcial (2026-12-04, oleada P2-B):** HECHO lo de la lista de la
  oleada — `insights.ts` (3 `fechaMs()` dentro de `filter`, con
  `ajustesConTs`/`gastosConTs` pre-parseados), `useCierresStore.ts`
  (comparador del sort y `cerrarPeriodo` con ISO como cadenas + `ahoraISO()`),
  `useCuadre.ts` (los 7 selectores con los helpers de `utils/fecha.ts`:
  `ahoraISO`, `fechaLocalHaceDias`, `inicioMesActual`, `inicioAnioActual`,
  `mesAnteriorRango`). Queda: los parses de ISO exacto en `generarReporte`
  (`useCuadre.ts:190-191`), los límites "ahora"/calendario de `insights.ts`
  (legítimos, una sola vez por ejecución), `formato.ts`
  (`formatoDisplay`/`diasEntre`) y la migración de un solo uso en
  `cargarCierres`. Tests: 4 nuevos en `tests/fechas.test.js`, 1 en
  `tests/cuadre.test.js` (`setPeriodoTurno`).

### 4.3 El motor de insights (648 líneas) se recalcula entero en cada cambio

- **Dónde:** `src/insights.ts`, `src/stores/useInsightsStore.ts:31-49`.
- **Qué:** un `computed` que depende de 8 tablas; cualquier venta o gasto
  dispara ~15 escaneos completos, con `productos.find()` dentro de bucles.
  Corre siempre (el punto rojo de la barra lo usa), no solo en el Dashboard.
- **Esfuerzo:** mediano. **Impacto:** medio.
- **Resolución (2026-11-28):** el computed síncrono pasó a `ref` +
  `watchDebounced` en `src/stores/useInsightsStore.ts` (debounce 250 ms,
  maxWait 1000 ms, `deep: true` sobre las 9 fuentes; primer cálculo síncrono
  al crear el store). No se troceó el motor: partirlo obligaría a rehacer la
  ordenación (las urgentes se cuentan DESPUÉS del corte a 8) y una sola pasada
  ya está acotada con los Map. Verificado con `tests/insights-debounce.test.js`
  (5 tests): 10 cambios seguidos = 1 recálculo, aviso tras la pausa,
  actualización por maxWait en ráfaga continua, lista idéntica al cálculo
  directo y descartar anomalía con debounce.

### 4.4 El libro diario se reconstruye completo (9 tablas) en cada venta o compra

- **Dónde:** `src/services/libroDiario.ts:360-393`, disparado desde 6 sitios.
- **Qué:** 9 `toArray()` + `clear()` + `bulkPut()` de todos los asientos, sin
  coalescing ni debounce: 3 ventas seguidas son 3 reconstrucciones completas.
- **Esfuerzo:** mediano. **Impacto:** medio.
- **Resolución (2026-12-04, oleada P2-B): HECHO.** `regenerarAsientosPorRefs`
  (`src/services/libroDiario.ts`): solo los asientos de la ref que dispara la
  operación se recalculan y reponen, con la misma función pura que la
  reconstrucción completa; la completa queda como red de seguridad (sin refs,
  caso no resoluble o error). Cableado en los 6 disparadores y coalescing por
  debounce de 250 ms. Límites documentados: gasto borrado sin `movId` y lote
  borrado caen a completa; el espejo de gasto en `movCaja` se busca por
  escaneo de `gastos` (sin índice `movId`); el capital inicial se recomputa
  siempre con 7 búsquedas por índice. Tests en
  `tests/libro-diario-incremental.test.js` (18 nuevos): incremental ==
  completa en cada caso y tras varias operaciones seguidas.

### 4.5 El esquema Dexie se repite 10 veces en `db.ts`

- **Dónde:** `src/db.ts:60-232`.
- **Qué:** cada versión re-lista las 20 tablas con sus índices; las versiones
  6-10 son copias casi idénticas. Un índice añadido debe repetirse a mano en
  todas las posteriores (ya hubo un bug silencioso así en la v8). Dexie exige
  el esquema completo por versión, pero se puede componer (base + overrides).
- **Esfuerzo:** pequeño-mediano. **Impacto:** medio.

### 4.6 29 `catch {}` vacíos; `App.vue` concentra 13

- **Dónde:** `src/App.vue:300,312,339,348,365,450,458,465,476,479,540,580`,
  `src/stores/useNubeStore.ts:41,59`, entre otros.
- **Qué:** muchos son best-effort legítimos, pero los de inicialización tragan
  fallos reales de IndexedDB sin dejar rastro (el mismo patrón del bug v8).
  Al menos los de la ruta de datos deberían loguear con contexto.
- **Esfuerzo:** pequeño. **Impacto:** medio.
- **Resolución (2026-12-04, oleada P2-B): HECHO.** Los ~19 `catch {}` de la
  lista: los de arranque/datos loguean con contexto (`console.warn` con sitio
  y error: `main.ts`, `useGestos.ts`, `useCobro.ts` —marca de venta en curso—,
  `navegacion.ts`); los best-effort legítimos quedan con comentario que lo
  dice (StatusBar/splash, `Log.evento` de cobro y compra, purga del propio
  logger, vibración, scroll-lock, tema/fuente, `BroadcastChannel`). Cero
  `catch {}` vacíos en `src/`; ningún best-effort se convirtió en error
  visible.

### 4.7 `useBackupStore.ts` (1157 líneas) mezcla UI, validación, importación y autosave

- **Dónde:** `src/stores/useBackupStore.ts`, `validarEsquema()` líneas 277-546.
- **Qué:** el archivo más grande de `src/`; ya existe `src/stores/importacion.ts`
  para parte de esto, pero la validación no se mudó allí.
- **Esfuerzo:** grande. **Impacto:** medio-bajo.
- **HECHO (oleada P2-D, 2026-12-04, commit «feat(refactor): oleada P2-D, partir backup store y SyncWifi; agregados pendientes»):** `useBackupStore.ts` 1157 → 484 líneas, fachada con la misma API pública; la lógica vive en `src/stores/backup/`: `validacionKdf.ts`, `sanearCfg.ts`, `validarEsquema.ts`, `entregarArchivo.ts`, `importar.ts` y `backupAuto.ts`. Sin cambio de semántica (mismo formato de respaldo, mismos umbrales PBKDF2, mismo rollback, misma pausa de sync). `SyncWifi.vue` también se partió en la misma oleada (1001 → 818 líneas; `src/components/syncWifi/`: `useEscanerQr.ts`, `SyncQrCodigo.vue`, `SyncProgreso.vue`, `SyncDescartes.vue`), sin cambiar el flujo de emparejamiento ni la UI visible.

### 4.8 Carga inicial: todas las tablas completas en memoria al arrancar

- **Dónde:** `src/stores/recarga.ts:56-73`, `src/App.vue:481`.
- **Qué:** 14 `toArray()` en paralelo y cada store guarda su tabla entera en un
  `ref` reactivo. El arranque y la memoria crecen con el historial completo,
  aunque el usuario solo abra el Dashboard.
- **Esfuerzo:** grande. **Impacto:** bajo hoy, medio a futuro.
- **HECHO (2026-11-28, carga perezosa):** cada store expone `cargado` +
  `asegurarX()` (idempotente, llamadas concurrentes comparten una lectura;
  `cargarX()` sigue siendo recarga forzada) en `src/stores/cargaPerezosa.ts`.
  El arranque (`cargarInicioStores()` en `recarga.ts`, usado por `App.vue`)
  solo lee las 12 tablas que el Dashboard necesita para sus totales:
  config, productos, lotes, ventas, compras, ajustes, gastos, movCaja,
  capital, retiros, socios y cierres. Diferidas al entrar a su vista:
  `arqueos` (ReportesView, con «Cargando arqueos…») y `distribuciones`
  (SociosView, con «Cargando repartos…»); las demás vistas aseguran sus
  tablas en `onMounted` (no-op tras el arranque). `asientos` sigue sin
  cargarse al arrancar (ReportesView ya lo leía en su `onMounted`).
  Seguridad: `datosDeStores()` asegura ambas tablas diferidas antes de
  fotografiar (un respaldo con `[]` las borraría al restaurar, que hace
  `clear()` + `bulkPut()` por tabla) y el aviso de arqueo de
  `useNotificacionesStore` las asegura antes de comprobar si hay arqueo hoy.
  **Sin hacer perezosas (a propósito):** las 12 tablas del arranque. Sus
  totales se calculan sobre el historial completo en memoria (saldo de caja
  acumulativo, ganancia disponible = cierres + neta del período, stock y
  alertas): hacerlas perezosas exigiría reescribir los getters como
  agregados Dexie en vez de `toArray()` + `reduce`, un cambio mayor con
  riesgo de descuadrar ventas, FIFO, contabilidad y reportes. Tests nuevos:
  `tests/carga-perezosa.test.js` (8 tests).
- **NO HECHO — agregados Dexie (oleada P2-D, 2026-12-04, decisión):** se
  evaluó hacer el arranque con agregados y se decidió NO hacerlo en esta
  oleada. Motivo exacto: las 12 tablas no solo alimentan los totales del
  Dashboard, alimentan ~70 `computed` encadenados en 9 stores y el
  listado/ordenado/filtrado de las 8 vistas, la regeneración del libro
  diario, los insights y la foto de `datosDeStores()`; un arranque
  solo-agregados exigiría reescribir todos esos getters como agregados
  Dexie Y cargar perezosamente el array completo en cada vista al entrar,
  con riesgo real de descuadrar ventas/FIFO/contabilidad. Quedó como
  contrato para la oleada que lo intente: `tests/totales-arranque.test.js`
  (4 tests: saldo de caja 1670, ganancia disponible 115, stock p1 11 / p2
  0, valor de inventario 600, totales del período con venta anulada,
  venta anterior al período y venta por transferencia excluidas donde
  toca), que deben seguir verdes sin tocarlos. Haría falta además: (a)
  agregados Dexie por total con los mismos casos borde, (b) `asegurarX()`
  en cada vista antes de listar, (c) FIFO y libro diario leyendo por
  lotes o por índice en vez de `toArray()`, (d) verificar que los 4 tests
  nuevos no se tocan. El arranque sigue como estaba (`cargarInicioStores`
  con las 12 tablas).

### 4.9 Bundle: precache PWA de 2,1 MB; dos dynamic imports inefectivos

- **Dónde:** `vite.config.ts:115-120`, `src/stores/useCapitalStore.ts:318,346`.
- **Qué:** `recarga.ts` y `@capacitor/app` se importan dinámicamente y también
  estáticamente, así que esos imports no separan nada y solo añaden complejidad.
- **Esfuerzo:** pequeño. **Impacto:** bajo.
- **HECHO (oleada P2-A, 2026-12-04, commit «feat(pwa): oleada P2-A, bundle PWA y vendors bajo demanda»):** precache **2335,59 KiB (56 entradas) → 988,79 KiB (50 entradas)** (−57,7 %); 9 vendors bajo demanda fuera del precache con caché de runtime `vendor-bajo-demanda` (PDF, html2canvas, gráficos, canvg, Supabase, jsQR, QR, MiniSearch); el helper `__vite__preload` ya no arrastra jsPDF en el entry (se quitó la regla jspdf de `manualChunks`, ver la entrada P2-A arriba); `@capacitor/app` unificado a estático (warning `INEFFECTIVE_DYNAMIC_IMPORT` eliminado); html2canvas identificado como transitiva de `jspdf@4.2.1` para `doc.html()`, que la app no usa; chunk `useVentasStore` 112,90 KB → 26,46 KB (Zod perezoso en `guardarProducto`). **Cerrado en la oleada 3 (2026-12-15):** los dynamic imports inefectivos de `backupFolder.ts` (en `nube.ts`) y `recarga.ts` (en `useRedTiendaStore.ts`) pasaron a estáticos; el precache, que había vuelto a crecer a 1.926,10 KiB sin medir, quedó en 1.738,44 KiB con presupuesto de 1.775 KiB medido en CI (ver sección «Oleada 3»).

---

## 5. Accesibilidad y pulido

### 5.1 Contraste por debajo de 4,5:1 y texto mínimo de 8–11 px

- **Dónde:** `src/styles.css:458-480,930-935,1115-1135` (badges `.ok/.low/.out`,
  `.pos/.neg`, toasts), `src/views/ProductosView.vue:147`.
- **Qué:** texto blanco sobre verde/ámbar/rojo/azul a 2,15–3,76:1 (el mínimo
  legible es 4,5:1) y decenas de textos a 8–11 px: importes, stock y estados.
  Con sol o brillo bajo cuesta leer lo más importante.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 5.2 Botones de acción demasiado pequeños (22–34 px)

- **Dónde:** `src/styles.css:1065-1075,1300-1315,2320,3111`,
  `src/views/VentasView.vue:51,57-85`, `src/views/DashboardView.vue:128`.
- **Qué:** editar/eliminar/quitar y descartar anomalías miden 22–33 px (el
  mínimo táctil cómodo son 44 px). Los principales sí miden ~48 px.
- **Esfuerzo:** pequeño. **Impacto:** alto.

### 5.3 Formularios sin `<label>`: 9 etiquetas para 69 campos

- **Dónde:** `src/views/VentasView.vue:8-13`, `ProductosView.vue:8-83`,
  `GastosView.vue:15-33`, `SociosView.vue:13-22`, entre otros.
- **Qué:** casi todos los campos usan solo `placeholder`. Con TalkBack el campo
  se anuncia sin propósito. El PIN al pedirlo tampoco trae teclado numérico
  (`src/stores/useUIStore.ts:126-147` → `ModalPrompt.vue:10-17`).
- **Esfuerzo:** mediano. **Impacto:** alto.

### 5.4 El botón atrás de Android no cubre Nube ni WiFi

- **Dónde:** `src/main.ts:67-118`, `src/stores/useUIStore.ts`.
- **Qué:** atrás cierra cobro, ajustes, Más, búsqueda… pero no «Nube y cuenta»
  ni «Compartir por WiFi»: con esos paneles abiertos, atrás salta al dashboard
  o minimiza la app.
- **Esfuerzo:** pequeño. **Impacto:** medio.

### 5.5 Arqueo enterrado al fondo de Reportes; formularios largos

- **Dónde:** `src/views/ReportesView.vue:214-`, `src/views/ProductosView.vue:1-100`.
- **Qué:** el arqueo diario exige bajar pasando «Cerrar Período» y todo el
  Libro Diario. El formulario de producto es muy largo y el Guardar queda
  lejos. El swipe entre secciones existe pero no hay ninguna pista visual.
- **Esfuerzo:** pequeño/mediano. **Impacto:** medio.

### 5.6 Sin `:focus-visible`, sin `prefers-reduced-motion`, sin encabezados

- **Dónde:** `src/styles.css` (cero `:focus-visible`, cero
  `prefers-reduced-motion`), vistas sin `<h2>`.
- **Qué:** con teclado o TalkBack no se sabe dónde está el foco; las
  animaciones infinitas (puntos que pulsan, shimmer) no se pueden desactivar;
  sin encabezados, recorrer la app por voz es lineal y lento.
- **Esfuerzo:** pequeño. **Impacto:** medio.

---

## 6. Tests

### 6.1 Tests inestables: socios-ui y ventas-ui fallan según el orden

- **Dónde:** `tests/ventas-ui.test.js:74-81`, `tests/socios-ui.test.js:78-90`,
  `tests/setup.js:1`.
- **Qué:** `fake-indexeddb` compartido y limpieza parcial (nadie limpia
  `cambios`, `descartes`, `syncMeta`, `pasivos` ni `auditorias`), y polling con
  timeout real en vez de relojes falsos. Causa conocida de los fallos
  intermitentes.
- **Esfuerzo:** pequeño-mediano. **Impacto:** medio.
- **HECHO (oleada P1-D, commit «feat(seguridad): oleada P1-D, endurecimientos y higiene de tests»):**
  `tests/setup.js` limpia TODAS las tablas del esquema antes de cada test
  (derivadas de `db.tables`, así un cambio de esquema no deja tablas fuera),
  con `cambios`, `descartes` y `syncMeta` al final y dentro de
  `seguimiento.sinRegistrar` para que la limpieza no deje entradas en
  `cambios`. Dos trampas que cazó la propia limpieza: (1) `db` se importa
  DENTRO del `beforeEach` (import dinámico), no arriba: un import estático
  cargaba los módulos reales antes de que los `vi.mock` de cada archivo se
  registraran y `pdf.test.js` (mock de Capacitor) y `sync-fondo.test.js`
  (mock de toast) recibían la implementación real; (2) dos tests dependían
  del estado sucio y se corrigieron en vez de aflojar la limpieza:
  `componentes.test.js` (VentasView recarga las ventas desde BD al montar y
  pisaba la siembra en memoria; ahora siembra la venta, el producto y la
  config en BD) y `sync-fondo.test.js` («vueltaFondo no duplica…» solo
  llamaba a `empujar` porque quedaban filas del test anterior; ahora siembra
  su propio producto). Sigue pendiente el polling con timeout real en vez
  de relojes falsos (`vi.useFakeTimers` no es viable: congela
  fake-indexeddb).

### 6.2 Huecos de cobertura

- Cambio de teléfono de punta a punta (BD vacía + importar; el momento de
  mayor riesgo de pérdida de datos). Esfuerzo mediano, impacto alto.
  PENDIENTE: exige dos teléfonos reales (o teléfono + VM con el enlace
  WiFi/WebRTC, que en este VM no abre el canal de datos).
- Sync contra Supabase real (hoy solo cliente falso en memoria). Esfuerzo
  mediano, impacto medio. PENDIENTE: exige proyecto Supabase real y sesión
  de Google activa; el token de Management API no lee/escribe datos.
- Notificaciones de stock/arqueo/cierre: HECHO en la ruta web (título y
  cuerpo exactos, una vez al día, condiciones de cada aviso;
  `tests/notificaciones-flujo.test.js`, 7 tests). PENDIENTE la ruta nativa
  de Android (LocalNotifications), que solo se puede probar en el teléfono.
- Fallos de autosave/`backupAuto` y de las operaciones en dos pasos
  (arqueo y cierre de período no son transaccionales:
  `src/stores/useCajaStore.ts:132-165`, `src/stores/useCierresStore.ts:135-210`).
  PARCIAL: `backupAuto` guarda los datos actuales y el intervalo de 2 h
  está probado (`tests/autosave-flujo.test.js`, 4 tests); el camino feliz
  de arqueo con sobrante/faltante y de cierres encadenados está probado
  (`tests/arqueo-cierre-flujo.test.js`, 6 tests). HECHO (oleada P1-A,
  commit «fix: arqueo y cierre transaccionales con test de fallo inyectado»):
  arqueo y cierre son ahora una sola transacción Dexie cada uno, con test
  de fallo inyectado a mitad (ver oleada P1-A abajo). Sigue PENDIENTE
  inyectar un fallo a mitad del autosave/`backupAuto`.
- Accesibilidad: HECHO en Vitest sin navegador real: `tests/accesibilidad.test.js`
  (15 tests: etiquetas asociadas, PIN con teclado numérico, botones de solo
  icono con nombre accesible, encabezados, objetivos táctiles, `:focus-visible`,
  `prefers-reduced-motion` y contraste con cálculo WCAG). Desde la oleada P1-D
  además hay axe-core (`axe-core` 4.14.1 como devDependency) con un test básico
  en `tests/axe-basico.test.js` (2 tests: `ModalPrompt` del PIN y genérico, sin
  violaciones). PENDIENTE: axe completo en navegador real (en happy-dom no hay
  layout: `color-contrast` y `region` van desactivados en el test básico, y el
  contraste se sigue verificando con el cálculo WCAG). Esfuerzo pequeño,
  impacto bajo-medio.
- Anular venta, arqueo, cierre y restaurar respaldo: HECHO. A nivel de
  store (`tests/anular-venta-flujo.test.js`, 7 tests;
  `tests/restaurar-respaldo-flujo.test.js`, 4 tests, incluido que el PIN
  local no cambia) y en el navegador real
  (`tests/flujos-anular-arqueo-cierre.spec.mjs`, 22/22 checks contra build
  local: exportar → arqueo con sobrante → anular → cerrar → restaurar).

---

## 7. Para el futuro (documentado, NO implementar)

Funciones del informe de mercado 2026-12-06
(`faltantes-tienda-pro-mercado.md`, comparación con Loyverse, Square, Kyte,
Odoo, Dolibarr y eHopper) que **no** se hacen ahora. Decisión de Alain
2026-12-06: se documentan para el futuro, no se implementan. Nada de esta
sección toca el código.

### 7.1 Categorías de producto (falta #6 del informe de mercado)

- **Decisión:** PENDIENTE PARA EL FUTURO. Documentar, NO implementar.
- **Qué sería:** agrupar los productos (bebidas, aseo, alimentos, etc.) y
  filtrar por categoría en Ventas y en Inventario.
- **Qué tiene Tienda Pro hoy:** nada. El producto tiene nombre, precio,
  unidad, nota, stock mínimo y código heredado (`src/types/index.ts`:
  `Producto`); no hay categoría. La única forma de encontrar un producto
  es escribir su nombre.
- **Quién lo tiene:** todos los competidores (Loyverse, Square, Kyte,
  Odoo, Dolibarr, eHopper).
- **Por qué se deja para después:** con pocos productos no hace falta;
  buscar por nombre alcanza, y revisar el inventario por grupos solo
  compensa cuando el catálogo es grande. Es una victoria rápida para
  hacer entre otras cosas, no una prioridad por sí sola.
- **Qué habría que hacer al implementarla:** un campo más en el producto
  (`categoria`) + chips de filtro en Ventas e Inventario. La categoría
  viajaría con la fila del producto (`productos` ya está en
  `TABLAS_SINCRONIZABLES`), sin cambio de transporte; solo haría falta
  una versión nueva del esquema Dexie si se indexa por categoría, y
  decidir si la categoría es texto libre o una lista cerrada que se
  gestiona (crear/editar/borrar), y qué categoría llevan los productos
  viejos sin categoría (vacía / «Sin categoría»).
- **Esfuerzo:** fácil. **Impacto:** bajo-medio (crece con el tamaño del
  catálogo). No toca la contabilidad ni el FIFO.

### 7.2 Multi-tienda / multi-sucursal

- **Decisión:** PENDIENTE PARA EL FUTURO. Analizar y documentar, NO
  implementar. Alain tiene UNA sola tienda hoy; el informe de mercado la
  pone en «Lo del mercado que NO le hace falta» («Multi-tienda /
  multi-sucursal: Loyverse, Square, Odoo, Dolibarr. Alain tiene una sola
  tienda»). Esto es solo análisis para el futuro: no se inventa ninguna
  segunda tienda ni datos de ella.
- **Qué implicaría tener varias tiendas en la app:** hoy la app supone
  una sola tienda en todo: la configuración guarda un solo nombre de
  tienda (`nombreTienda` en `useConfigStore.ts`), ningún tipo ni tabla
  lleva `tiendaId` (verificado en `src/`), y todos los totales, el
  cuadre, el arqueo y el Libro Diario son de «la tienda». Abrir una
  segunda tienda toca casi todo lo de abajo; es el cambio más grande de
  este documento.
- **Separación de datos por tienda:** cada fila de negocio necesitaría
  su `tiendaId`: las 21 tablas sincronizables (`productos`, `lotes`,
  `ventas`, `compras`, `ajustes`, `arqueos`, `movCaja`, `cierres`,
  `capital`, `retiros`, `socios`, `distribuciones`, `gastos`, `pasivos`,
  `auditorias`, `turnos`, `fiados`, `empleados`, `dispositivos`,
  `miembros`, `avisos`) y, por derivación, los asientos del
  Libro Diario. Hay que decidir el modelo antes que nada: ¿un campo
  `tiendaId` en cada fila dentro de la misma base, o una base por
  tienda? Con una base por tienda se rompen el respaldo JSON único, la
  restauración y la sync tal como están; con `tiendaId` en cada fila hay
  que auditar cada consulta para que filtre por la tienda activa (un
  filtro olvidado mezcla los datos de dos tiendas).
- **Qué cambia en el esquema Dexie:** una versión nueva del esquema
  (hoy v17, `src/db.ts`) que añada `tiendaId` a cada tabla de negocio
  con sus índices compuestos (`[tiendaId+...]`), y una migración que
  asigne todas las filas existentes a la tienda actual. La tabla
  `cambios` (registro de altas, modificaciones y borrados que alimenta
  la sync) también necesitaría ámbito por tienda o el cursor dejaría de
  ser un único número por dispositivo. La configuración pasaría de un
  solo nombre de tienda a una lista de tiendas + la tienda activa.
- **Qué cambia en la sincronización por Supabase:** hoy el push y el
  pull no tienen ningún concepto de tienda: se empujan las filas de
  `cambios` por `sync_empujar` y se baja por ventanas con el cursor
  `nube_enviado_hasta`, sin filtro. Haría falta `tiendaId` en la tabla
  del servidor y filtrar por tienda en el empuje y en la bajada (y
  decidir si un teléfono sincroniza todas las tiendas o solo algunas),
  con un cursor por tienda. La regla de restaurar respaldo («lo
  restaurado gana todos los conflictos», oleada P1-B) pasaría a ser por
  tienda: restaurar una tienda no puede borrar los datos de la otra.
- **Qué cambia en la sincronización por WiFi/QR:** el emparejamiento es
  de teléfono a teléfono, sin tienda. Habría que elegir qué tienda(s)
  se sincronizan en cada enlace y que `validarFilaRemota()` rechace las
  filas de una tienda no compartida o desconocida; el código de
  emparejamiento de 6 dígitos seguiría siendo por sesión, con la
  selección de tienda como paso extra del enlace.
- **Selector de tienda en la interfaz:** haría falta elegir la tienda
  activa (cabecera o Ajustes) y que TODAS las vistas sigan esa
  selección: Ventas, Inventario, Caja, Resúmenes y Libro Diario. El
  carrito en curso pertenece a una tienda; cambiar de tienda a mitad de
  una venta habría que prohibirlo o guardar el carrito por tienda. El
  arranque cargaría solo los datos de la tienda activa (o de todas, con
  el coste de memoria que eso tiene en un teléfono).
- **Qué pasa con la contabilidad y el Libro Diario por tienda:** los
  asientos se derivan de las tablas de negocio y no se sincronizan, así
  que con `tiendaId` en cada fila el Libro Diario, la balanza de
  comprobación, el balance general y el cuadre se filtrarían por tienda
  activa; el cierre de período (`periodoInicio` hoy es único, en
  `config`) pasaría a ser por tienda, con un cierre por tienda. Cada
  tienda tiene su propia caja: saldo, arqueos y movimientos de caja por
  tienda. Queda por decidir si los socios, los aportes, los retiros y
  las distribuciones son por tienda o compartidos entre tiendas, y si
  el catálogo de productos se comparte (mismo producto en dos tiendas)
  o cada tienda tiene el suyo; el FIFO y el costo por lote son por
  tienda en cualquier caso, porque los lotes pertenecen a una tienda.
- **Respaldo y restauración:** el respaldo JSON hoy es toda la base.
  Habría que decidir si el respaldo sigue siendo de todo (todas las
  tiendas a la vez) o por tienda, y que restaurar una tienda no borre
  las demás.
- **Dificultad estimada:** difícil. Es el proyecto más grande de este
  documento: toca esquema, todas las consultas, los dos transportes de
  sync, el respaldo y la contabilidad. Por encima de la falta 8 (compra
  a crédito) y de la falta 12 (variantes) del informe de mercado.
- **Riesgos:** mezclar datos entre tiendas (una venta cargada a la
  tienda equivocada descuadra la caja y la contabilidad de las dos);
  migración de los datos existentes a `tiendaId`; conflictos de sync
  entre tiendas; restaurar un respaldo y borrar sin querer la otra
  tienda; superficie de pruebas multiplicada (cada flujo × N tiendas).
  Y la restricción de siempre: el cambio de tienda tiene que funcionar
  sin internet (offline-first).
- **Qué habría que decidir antes de hacerlo:** si el catálogo se
  comparte o no; si los socios y el capital son por tienda o
  compartidos; si un teléfono sincroniza todas las tiendas o solo
  algunas; y si el respaldo es global o por tienda.

### 7.3 Tienda en línea / eCommerce

- **Decisión:** PENDIENTE PARA EL FUTURO. Documentar, NO implementar.
  Orden de Alain 2026-12-06.
- **Qué sería:** un catálogo público en internet donde los clientes ven
  los productos y compran desde ahí, con cobro en línea y envío o
  entrega.
- **Qué tiene Tienda Pro hoy:** nada de tienda en línea. No hay
  catálogo público, ni cobro en línea, ni gestión de pedidos o envíos.
  (Nota 2026-12-07: la app YA tiene backend — Supabase, ADR-0008 —,
  pero es un backend de sincronización y cuentas, no un servidor
  público que sirva un catálogo ni reciba pedidos.) Alain ya vende
  por WhatsApp y Facebook y tiene su tienda automatizada aparte
  (tienda-auto, USDT), así que una tienda en línea dentro de Tienda
  Pro duplicaría algo que ya existe por otro lado.
- **Por qué no se hace ahora:** el informe de mercado la pone en «Lo del
  mercado que NO le hace falta»: una tienda en línea exigiría internet
  para los clientes y cobro en línea; la tienda es solo en efectivo por
  decisión, y el contexto (internet caro e intermitente) no acompaña.
- **Qué habría que hacer al implementarla:** un servicio público
  sobre el backend actual (hoy Supabase guarda la sincronización y
  las cuentas, ADR-0008, pero no sirve un catálogo público ni recibe
  pedidos) que sirva el catálogo y reciba pedidos; una pasarela de
  pago en línea (hoy no hay ninguna: el cobro es en efectivo, y
  transferencia/tarjeta están documentadas para el futuro en E1/E7/E8);
  gestión de pedidos (recibir, preparar, entregar) y de envíos; y
  resolver el stock: el pedido en línea tiene que descontar el mismo
  inventario y los mismos lotes FIFO que el mostrador, o se vende dos
  veces lo mismo. Habría que decidir qué catálogo se publica
  (precios y fotos: los productos no tienen foto hoy) y si los precios
  en línea son los mismos que en tienda. La app seguiría siendo
  offline-first para el mostrador, pero la tienda en línea solo
  funciona con internet.
- **Esfuerzo:** difícil. **Impacto:** bajo hoy (ya vende por
  WhatsApp/Facebook y tiene tienda-auto).

### 7.4 Nómina (sueldos y pagos a empleados)

- **Decisión:** PENDIENTE PARA EL FUTURO. Documentar, NO implementar.
  Orden de Alain 2026-12-06.
- **Qué sería:** llevar las cuentas de los empleados: sueldo, horas
  trabajadas, horas extra, descuentos (adelantos, faltas) y pagos, con
  su historial por empleado.
- **Qué tiene Tienda Pro hoy:** nada de nómina. No existe ningún
  concepto de empleado asalariado en el código (verificado 2026-12-06:
  ni «nómina» ni «sueldo» en `src/`). Lo que sí existe es el sistema
  de cuentas jefe/empleados (ADR-0009, en implementación desde
  2026-12-07: tablas `empleados`, `dispositivos`, `miembros` y
  `avisos`, sección «Equipo»): empleados que venden, no empleados con
  sueldo. Los turnos siguen desactivados por decisión de Alain
  2026-12-06 y no registran horas.
- **Por qué no se hace ahora:** Alain trabaja solo; no hay empleados con
  sueldo. El informe de mercado la pone en «Lo del mercado que NO le
  hace falta» (control de horarios y nómina: trabaja solo; los turnos y
  el modo empleado que ya tiene cubren lo necesario).
- **Qué habría que hacer al implementarla:** tabla de empleados (nombre,
  sueldo base, forma de pago); registro de horas o turnos trabajados
  (los turnos de hoy guardan ventas, no horas de entrada y salida);
  cálculo de horas extra y descuentos; y el pago de la nómina como
  gasto con su asiento en el Libro Diario (hoy los gastos son genéricos,
  sin ligarse a un empleado). Habría que decidir si la nómina entra al
  costo o al gasto del período y cómo se refleja en el cuadre y en la
  ganancia. Y los sueldos son sensibles: no deberían verse en las mismas
  pantallas que usa un empleado en modo empleado.
- **Esfuerzo:** medio. **Impacto:** nulo hoy (sin empleados); solo tiene
  sentido si la tienda crece y contrata.

### 7.5 Facturación formal

- **Decisión:** PENDIENTE PARA EL FUTURO. Documentar, NO implementar.
  Orden de Alain 2026-12-06.
- **Qué sería:** facturas oficiales con número consecutivo, datos del
  negocio (nombre, dirección, identificación fiscal si aplica), datos
  del cliente, productos con impuestos desglosados y total.
- **Qué tiene Tienda Pro hoy:** nada de facturación formal. No existe
  ningún concepto de factura en el código (verificado 2026-12-06: ni
  «factura» en `src/`); no hay numeración consecutiva, ni datos
  fiscales, ni impuestos por producto. Lo que sí hay (o se está
  haciendo) es el recibo digital por venta (falta 4 del informe de
  mercado: comprobante con tienda, fecha, productos, total y vuelto,
  compartible por WhatsApp), que es un comprobante, no una factura
  formal.
- **Por qué no se hace ahora:** en este contexto no se usa factura
  formal; el comprobante digital es lo que hace falta (informe de
  mercado). Añadir impuestos y numeración oficial sería burocracia sin
  uso hoy; en una tienda pequeña en Cuba no hay IVA desglosado por
  producto.
- **Qué habría que hacer al implementarla:** numeración consecutiva de
  facturas (sin huecos ni duplicados, con su propio contador persistido
  y su asiento); datos del negocio y del cliente en cada factura;
  impuestos por producto o por factura (hoy no hay ningún campo de
  impuesto en `Producto` ni en `Venta`); la factura como documento
  ligado a la venta (una venta = una factura, o varias facturas por
  venta si se factura por partes); y decidir si la factura sustituye al
  recibo digital o convive con él, y si las facturas viejas se pueden
  reimprimir. La numeración y los impuestos tocarían el Libro Diario
  (el impuesto es un pasivo hasta que se paga, no un ingreso) y el
  cuadre.
- **Esfuerzo:** medio-difícil. **Impacto:** bajo hoy (sin uso de factura
  formal en el contexto).

### 7.6 Modo horizontal del teléfono (landscape)

- **Decisión:** PENDIENTE PARA EL FUTURO. Documentar, NO implementar.
  Orden de Alain 2026-12-06: cancela el modo horizontal (el agente que
  lo implementaba llevaba 7+ horas atascado, 1 hora sin actividad) y
  solo documentarlo para el futuro.
- **Qué sería:** que la app se adapte cuando el teléfono está en
  horizontal (apaisado): aprovechar el ancho extra y la menor altura,
  reorganizando las vistas — Ventas con los productos a un lado y el
  carrito al otro, Inventario con la lista más ancha, Caja y Resúmenes
  con los números repartidos — sin que nada se corte ni se tape.
- **Qué tiene Tienda Pro hoy:** nada de horizontal. La app está
  diseñada para vertical: el manifiesto PWA fija orientación portrait
  (`vite.config.ts`, `CONFIGURACION.md`) y las vistas están pensadas
  para una pantalla alta y estrecha. No hay adaptación a horizontal.
- **Por qué no se hace ahora:** se intentó implementar y se canceló por
  atasco; el uso diario es en vertical y cubre todo lo que hace falta
  para vender. El horizontal es una mejora de comodidad, no una función
  que falte para vender, cobrar o llevar la caja. PC y tablet siguen
  también solo documentados para el futuro, no se implementan ahora.
- **Qué habría que hacer al implementarlo:** adaptar las vistas
  principales a la orientación (Ventas en dos columnas: productos +
  carrito; Inventario, Caja y Resúmenes repartiendo el ancho); cuidar
  el BottomNav y la poca altura en horizontal (el teclado tapa más
  pantalla que en vertical); que los modales y el cobro no se corten ni
  queden fuera de la vista; y cambiar el manifiesto para permitir
  ambas orientaciones o gestionarla por vista. Probar en horizontal
  real en el teléfono, porque el emulador y el navegador no muestran
  cómo queda el teclado ni el alto real.
- **Esfuerzo:** medio. **Impacto:** bajo-medio (comodidad; no añade
  funciones, solo aprovecha mejor la pantalla).

---

## Residuales de la revisión oleada APK+dinero (2026-12-23, solo documentados)

La diferencia de cobro (falta confirmada) ya resta en la ganancia neta del
período, en la foto y la fila del cierre, en el cuadre/comparación, en la
ganancia de hoy de Inicio y en la validación fresca de retirar/capitalizar.
Quedan dos superficies de solo lectura que siguen mostrando la ganancia
**bruta** de la venta, sin restar la diferencia, y que no se tocaron en esa
revisión:

- **Gráficos de ventas** (`useGraficos` y las series de
  `agregadosArranque`): el bucket `g` suma `v.ganancia` tal cual. Si se
  quiere que el gráfico coincida con la neta, hay que restar
  `diferenciaCobroDeVenta(v)` en ambos sitios (y en el agregado de
  arranque, que es la misma serie calculada en streaming).
- **Historial de ventas** (`HistorialVentaItem`): el `+ganancia` de cada
  venta es la bruta; la diferencia ya se muestra al expandir («Diferencia
  de cobro X (no entró a caja)»), así que es una decisión de presentación,
  no un número que mande en ningún saldo.

Ninguna de las dos alimenta retiros, capitalización ni cierres.

---

## Lo que se verificó que está bien (para no «arreglar» lo que funciona)

- La venta es atómica (transacción Dexie con stock fresco y aborto ante
  sobreventa); igual las anulaciones. Un apagón a mitad de cobro no deja venta
  sin descuento ni descuento sin venta.
- La sync es reanudable por diseño (cursores, push en lotes de 500, pull por
  ventana, idempotencia en el servidor).
- Stock con `stockMap` O(1); toasts y modales centralizados; índices
  compuestos desde la v6; todas las dependencias de `package.json` se usan;
  cero TODO/FIXME/HACK reales en `src/`.
