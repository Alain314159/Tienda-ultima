# Arquitectura — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** explicación (C4 niveles 1–2) · **Versión de la app:** la vigente
> en `package.json` · **Última revisión:** 2026-12-16 (oleada 4: arranque con agregados Dexie, god components partidos, types/styles por dominio/sección, CSP sin `unsafe-inline`, notificaciones programadas; empleados dormidos con caducidad 2027-06-30 en ADR-0015) · **Estado:** vigente

El detalle por módulo vive en `DESARROLLO.md`; este documento es el mapa
general: qué piezas hay, cómo se relacionan y por dónde viaja un dato.

## C4 nivel 1 — Contexto

```mermaid
flowchart LR
    U[Dueño de la tienda] --> PWA[Tienda Pro (PWA)]
    PWA --> DB[(IndexedDB en el teléfono)]
    PWA --> SUP[Supabase (backend: Auth, datos, tiempo real)]
    PWA -.->|opcional| TEL2[Otro teléfono (WiFi directo)]
    PWA -.->|OTA| CF[Cloudflare Pages (updates.json + zip)]
```

La app es **local-first**: sin internet funciona igual. La nube
(Supabase) es el backend (ADR-0008): sincronización con la cuenta de
Google y tiempo real. El sistema de cuentas jefe/empleados
(ADR-0009/0013) quedó desactivado el 2026-12-14 sin borrar su código
(ADR-0015): la app es de un solo usuario y nada de empleados se
muestra. La sincronización en sí sigue siendo opcional para vender:
sin conexión la tienda vende igual y lo pendiente viaja cuando vuelve
la red. La OTA (ADR-0010) descarga el bundle nuevo desde Cloudflare
Pages.

## C4 nivel 2 — Contenedores

```mermaid
flowchart TB
    subgraph PWA [Tienda Pro — SPA Vue 3.5 + TypeScript, Vite 8]
        UI[Vistas Vue + Pinia\n(ventas, compras, inventario,\ncaja, resúmenes, fiados, clientes)]
        SW[Service worker\n(app shell + caché)]
        SYNC[Motor de sync\n(src/sync/)]
        OTA[OTA autoalojada\n(src/sync/ota.ts)]
    end
    UI --> DB[(TiendaProDB — Dexie/IndexedDB, v17)]
    UI --> SW
    SYNC --> DB
    SYNC -->|HTTPS + Auth| SUP[(Supabase: backend)]
    SYNC -.->|WebRTC cifrado| TEL2[Otro teléfono]
    OTA -.->|updates.json + zip| CF[Cloudflare Pages]
    SW --> CACHE[(Cache API)]
```

## Estructura de `src/`

| Carpeta / archivo        | Qué hay                                                                                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `App.vue`, `main.ts`     | Shell de la app, service worker, botón back nativo.                                                                                                                                                                                      |
| `db.ts`                  | Dexie tipado (`TiendaProDB`, versiones 1–16). Ver `MODELO-DATOS.md`.                                                                                                                                                                     |
| `stores/`                | Un store Pinia por responsabilidad (ventas, compras, caja, socios…). Arranque con agregados: `agregadosArranque.ts` calcula los totales del historial en streaming (`each()`) sin materializarlo; cada vista asegura su tabla al entrar. |
| `services/`              | Lógica de dominio: FIFO (`fifo.ts`), libro diario (`libroDiarioGeneracion/Consultas/Regeneracion.ts` + barril `libroDiario.ts`), alertas de stock (`alertasStock.ts`).                                                                   |
| `sync/`                  | Motor de sincronización, transportes (nube, WiFi), seguimiento de cambios, OTA.                                                                                                                                                          |
| `views/`, `components/`  | Pantallas y componentes Vue.                                                                                                                                                                                                             |
| `utils/`                 | Utilidades: formateo (`formato.ts`), vibración (`haptics.ts`, @capacitor/haptics), persistencia (`persistencia.ts`), números (`numero.ts`).                                                                                              |
| `composables/`           | Arranque de la app (`useArranqueApp.ts`), gestos (`useGestos.ts`), descartes de sync (`syncWifi/useDescartesSync.ts`).                                                                                                                   |
| `types/`, `constants.ts` | Interfaces de dominio partidas por área (`productos`, `ventas`, `compras-clientes`, `inventario`, `caja`, `socios`, `config`, `empleado`); `types/index.ts` re-exporta todo. Constantes globales.                                        |
| `features.ts`            | Llaves de funciones desactivadas en el código (`CUENTAS_EMPLEADOS_ACTIVO`, ADR-0015).                                                                                                                                                    |

## Rutas y vistas

Rutas con hash history y lazy loading, una vista por ruta
(`/clientes/:id` reutiliza la vista de clientes). Las rutas del
sistema de cuentas (`/turnos-empleados`, `/ventas/abonos`, `/equipo`,
`/tienda-ahora`) solo se registran con la llave
`CUENTAS_EMPLEADOS_ACTIVO` encendida; con la llave apagada (ADR-0015,
el estado actual) no existen y caen al Dashboard.
`/ventas-conflicto` tiene vista propia registrada siempre (oleada 1,
2026-12-15), también con la llave apagada, sin reactivar cuentas:

| Ruta                | Vista                     | Sección                                                                 |
| ------------------- | ------------------------- | ----------------------------------------------------------------------- |
| `/dashboard`        | `DashboardView.vue`       | Inicio                                                                  |
| `/ventas`           | `VentasView.vue`          | Ventas                                                                  |
| `/compras`          | `ComprasView.vue`         | Compras                                                                 |
| `/inventario`       | `InventarioView.vue`      | Inventario, productos y lotes                                           |
| `/caja`             | `CajaView.vue`            | Movimiento del dueño, gastos, merma, arqueo y cierres (ADR-0016)        |
| `/turnos-empleados` | `TurnosEmpleadosView.vue` | Turnos y modo empleado (DORMIDA: solo con la llave encendida, ADR-0015) |
| `/resumenes`        | `ResumenesView.vue`       | Resúmenes, cuadre por período y contabilidad                            |
| `/fiados`           | `FiadosView.vue`          | Ventas a crédito y abonos                                               |
| `/ventas/abonos`    | `FiadosView.vue`          | Cobro de abonos en variante empleado (DORMIDA, ADR-0015)                |
| `/clientes`         | `ClientesView.vue`        | Directorio de deudores (solo quienes deben o han debido)                |
| `/clientes/:id`     | `ClientesView.vue`        | Detalle de un cliente                                                   |
| `/equipo`           | `EquipoView.vue`          | Equipo: empleados, avisos, bloqueo y revocación (DORMIDA, ADR-0015)     |
| `/tienda-ahora`     | `TiendaAhoraView.vue`     | La tienda ahora mismo con «Ventas en conflicto» (DORMIDA, ADR-0015)     |
| `/ventas-conflicto` | `VentasConflictoView.vue` | Ventas en conflicto (siempre registrada, oleada 1; no reactiva cuentas) |

La barra inferior muestra Inicio, Ventas, Compras e Inventario; el resto vive en `SheetMas.vue` (botón **Más**): Fiados, Clientes, Caja, Resúmenes, Compartir por WiFi, Nube y sincronización, Ajustes. La sección Productos ya no existe como ruta: su formulario, lista, búsqueda y filtros viven en Inventario (`InventarioView.vue`). La vieja ruta `/socios` redirige a `/caja`; las vistas de Gastos y Reportes desaparecieron en el Hito 3 (2026-12-06): los gastos, la merma y el arqueo viven en Caja (`CajaView.vue`, con `GastoForm.vue` y `MermaAjuste.vue`) y el cuadre y el Libro Diario en Resúmenes. La sección Reposición se eliminó por orden de Alain el 2026-12-07 (su ruta ya no existe). El sistema de cuentas jefe/empleados (ADR-0009 y ADR-0013: Equipo, «La tienda ahora mismo», Turnos y empleados, avisos del jefe, sesiones de empleado) quedó desactivado el 2026-12-14 con la llave `CUENTAS_EMPLEADOS_ACTIVO` en `src/features.ts` (ADR-0015): su código sigue en el repo, inalcanzable desde la UI, y la sincronización es con la cuenta de Google (Supabase) y por WiFi. «Ventas en conflicto» volvió a tener pantalla propia el 2026-12-15 (oleada 1) sin reactivar las cuentas.

## Stores principales

| Store                                 | Responsabilidad                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `useConfigStore`                      | Configuración (`cfg`): tema, PIN, nombre, umbrales, período                                        |
| `useProductosStore` / `useLotesStore` | Catálogo y lotes                                                                                   |
| `useVentasStore`                      | Ventas, anulaciones, FIFO (vía `services/fifo.ts`)                                                 |
| `useComprasStore`                     | Compras y creación de lotes                                                                        |
| `useAjustesStore`                     | Mermas y sobrantes                                                                                 |
| `useCajaStore`                        | Movimientos de caja y arqueos                                                                      |
| `useCapitalStore`                     | Movimiento del dueño: meter/sacar dinero (por dentro, capital y retiros)                           |
| `useSociosStore`                      | Modelo de socios y repartos, solo compatibilidad (ADR-0016)                                        |
| `useGastosStore`                      | Gastos operativos                                                                                  |
| `useCierresStore`                     | Cierres de período y cifras del período                                                            |
| `useBackupStore`                      | Exportar/importar, autosave, restaurar                                                             |
| `useNubeStore`                        | Estado de sync en la nube (`al-dia`, `sincronizando`, `error`, `sin-sesion`, `sin-sincronizar`)    |
| `useNotificacionesStore`              | Envío push, permisos y timers; las alertas de stock viven en `services/alertasStock.ts` (lote r16) |
| `useInsightsStore`                    | Recomendaciones y anomalías del dashboard                                                          |
| `useUIStore`                          | Modales, confirm/prompt, PIN                                                                       |

## Flujo de un dato, de punta a punta

1. **Entrada:** el usuario registra una venta en la vista de Ventas.
2. **Guardado:** el store Pinia escribe en `ventas` y `lotes` (FIFO:
   descuenta del lote más antiguo con stock) y registra el cambio en
   `cambios` (cursor `++id`, `ts`, dispositivo).
3. **Lectura:** el dashboard y los resúmenes leen de IndexedDB; el libro
   diario (`asientos`) se reconstruye desde las tablas fuente, por eso
   no viaja en la sincronización.
4. **Sync (opcional):** el motor envía los cambios pendientes por nube
   o WiFi; al aplicar cambios remotos gana el más nuevo (`ts`,
   dispositivo). Detalle en `SINCRONIZACION.md`.
5. **Export:** un respaldo JSON exporta todas las tablas; la
   importación valida que sea un respaldo de esta app. Ver `RESPALDOS.md`.

## Módulos partidos (lote r16, 2026-12-07) y pendientes de partir

El lote r16 (último de los 111 hallazgos) partió por responsabilidad
solo los archivos que otros lotes tocaron (C-M3/C-M4: «no refactor en
frío»); el resto se documenta aquí como «partir cuando se toque».

**Partidos en r16:**

| Antes                                                  | Ahora                                                                                                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/libroDiario.ts` (1015 líneas)                | Generación (`libroDiarioGeneracion.ts`), consultas (`libroDiarioConsultas.ts`), regeneración (`libroDiarioRegeneracion.ts`); `libroDiario.ts` queda como barril que re-exporta todo |
| `sync/motor.ts` (994)                                  | Validación remota en `sync/validacionRemota.ts`                                                                                                                                     |
| `sync/nube.ts` (897)                                   | Reintentos con backoff en `sync/reintentos.ts`                                                                                                                                      |
| `insights.ts` (690)                                    | Contexto temporal en `insightsContexto.ts`                                                                                                                                          |
| `App.vue` (1026)                                       | Arranque en `composables/useArranqueApp.ts`                                                                                                                                         |
| `components/SyncWifi.vue` (994)                        | Descartes paginados en `components/syncWifi/useDescartesSync.ts`                                                                                                                    |
| `stores/useCapitalStore.ts`                            | Movimiento del dueño; socios en `stores/useSociosStore.ts` (compatibilidad, ADR-0016)                                                                                               |
| `stores/useNotificacionesStore.ts` (476)               | Alertas de stock en `services/alertasStock.ts`                                                                                                                                      |
| `utils/formato.ts` (`vib`, dos formateadores de fecha) | Vibración en `utils/haptics.ts` (@capacitor/haptics); fechas unificadas en `fmtFecha(iso, estilo)`                                                                                  |
| `utils/id.ts` (`clean`, `P`)                           | Persistencia en `utils/persistencia.ts`; `id.ts` solo genera IDs (con re-export temporal)                                                                                           |
| `stores/cargaPerezosa.ts`                              | Registro genérico `crearRegistroCargas` (`store.cargas.<tabla>`, con `asegurar`/`cargado`/`cargar` por tabla)                                                                       |

**Oleada 4 (2026-12-16):** los pendientes de partir de arriba se
hicieron: VentasView, CajaView, SyncWifi, ResumenesView, AjustesModal,
`sync/nube.ts`, App.vue, useNubeStore, CuentaNube, InventarioView y
useVentasStore extrajeron composables/módulos (tamaños antes/después
en `MEJORAS-PENDIENTES.md`, sección oleada 4); `styles.css` quedó en
`@import` por sección con el orden original y `utilidades.css` al
final (clases que sustituyeron a los `style=` estáticos, CSP sin
`unsafe-inline`); todos los stores usan `crearRegistroCargas`. Los
chunks del código dormido de empleados se excluyen del precache
(`globIgnores` en `vite.config.ts`; quitarlos al reactivar, ver
ADR-0015 con caducidad 2027-06-30).

**Pendientes — partir cuando se toquen (no en frío):**

- `useCierresStore`, `sync/motor.ts`, `insights.ts`: dividir cuando se les añada responsabilidad.
- `ReportesView.vue` ya no existe (disuelta en el Hito 3): su parte de C-M3 ya está hecha por otros.
