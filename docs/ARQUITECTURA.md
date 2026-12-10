# Arquitectura — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** explicación (C4 niveles 1–2) · **Versión de la app:** la vigente
> en `package.json` · **Última revisión:** 2026-12-10 (unión de «Ventas en conflicto» en «La tienda ahora mismo»; rutas al día) · **Estado:** vigente

El detalle por módulo vive en `DESARROLLO.md`; este documento es el mapa
general: qué piezas hay, cómo se relacionan y por dónde viaja un dato.

## C4 nivel 1 — Contexto

```mermaid
flowchart LR
    U[Dueño de la tienda] --> PWA[Tienda Pro (PWA)]
    U2[Empleado (modo empleado)] --> PWA
    PWA --> DB[(IndexedDB en el teléfono)]
    PWA --> SUP[Supabase (backend: Auth, datos, tiempo real)]
    PWA -.->|opcional| TEL2[Otro teléfono (WiFi directo)]
    PWA -.->|OTA| CF[Cloudflare Pages (updates.json + zip)]
```

La app es **local-first**: sin internet funciona igual. La nube
(Supabase) es el backend (ADR-0008): cuentas, sincronización y tiempo
real. La sincronización en sí sigue siendo opcional para vender: sin
conexión la tienda vende igual y lo pendiente viaja cuando vuelve la
red. La OTA (ADR-0010, en implementación) descarga el bundle nuevo
desde Cloudflare Pages.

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

| Carpeta / archivo        | Qué hay                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `App.vue`, `main.ts`     | Shell de la app, service worker, botón back nativo.                                                                                                                    |
| `db.ts`                  | Dexie tipado (`TiendaProDB`, versiones 1–16). Ver `MODELO-DATOS.md`.                                                                                                   |
| `stores/`                | Un store Pinia por responsabilidad (ventas, compras, caja, socios…).                                                                                                   |
| `services/`              | Lógica de dominio: FIFO (`fifo.ts`), libro diario (`libroDiarioGeneracion/Consultas/Regeneracion.ts` + barril `libroDiario.ts`), alertas de stock (`alertasStock.ts`). |
| `sync/`                  | Motor de sincronización, transportes (nube, WiFi), seguimiento de cambios, OTA.                                                                                        |
| `views/`, `components/`  | Pantallas y componentes Vue.                                                                                                                                           |
| `utils/`                 | Utilidades: formateo (`formato.ts`), vibración (`haptics.ts`, @capacitor/haptics), persistencia (`persistencia.ts`), números (`numero.ts`).                            |
| `composables/`           | Arranque de la app (`useArranqueApp.ts`), gestos (`useGestos.ts`), descartes de sync (`syncWifi/useDescartesSync.ts`).                                                 |
| `types/`, `constants.ts` | Interfaces de dominio y constantes globales.                                                                                                                           |

## Rutas y vistas

14 rutas (hash history, lazy loading), una vista por ruta (12 vistas;
`/clientes/:id` reutiliza la vista de clientes y `/ventas/abonos`
reutiliza la de fiados en variante empleado):

| Ruta                | Vista                     | Sección                                                                         |
| ------------------- | ------------------------- | ------------------------------------------------------------------------------- |
| `/dashboard`        | `DashboardView.vue`       | Inicio                                                                          |
| `/ventas`           | `VentasView.vue`          | Ventas                                                                          |
| `/compras`          | `ComprasView.vue`         | Compras                                                                         |
| `/inventario`       | `InventarioView.vue`      | Inventario, productos y lotes                                                   |
| `/caja`             | `CajaView.vue`            | Socios, capital, repartos, gastos, merma, arqueo y cierres                      |
| `/turnos-empleados` | `TurnosEmpleadosView.vue` | Turnos (DESACTIVADOS, no se pueden activar), modo empleado                      |
| `/resumenes`        | `ResumenesView.vue`       | Resúmenes, cuadre por período y contabilidad                                    |
| `/fiados`           | `FiadosView.vue`          | Ventas a crédito y abonos                                                       |
| `/ventas/abonos`    | `FiadosView.vue`          | Cobro de abonos en variante empleado                                            |
| `/clientes`         | `ClientesView.vue`        | Directorio de deudores (solo quienes deben o han debido)                        |
| `/clientes/:id`     | `ClientesView.vue`        | Detalle de un cliente                                                           |
| `/equipo`           | `EquipoView.vue`          | Equipo: empleados, avisos, bloqueo y revocación (solo jefe)                     |
| `/tienda-ahora`     | `TiendaAhoraView.vue`     | La tienda ahora mismo, en vivo, con el bloque «Ventas en conflicto» (solo jefe) |
| `/ventas-conflicto` | —                         | Redirige a `/tienda-ahora` (unión 2026-12-10)                                   |

La barra inferior muestra Inicio, Ventas, Compras e Inventario; el resto vive en `SheetMas.vue` (botón **Más**): Fiados, Clientes, Equipo, La tienda ahora mismo (con el indicador de ventas en conflicto cuando hay alguna), Caja, Resúmenes, Turnos y empleados, Compartir por WiFi, Nube y cuenta, Ajustes. La sección Productos ya no existe como ruta: su formulario, lista, búsqueda y filtros viven en Inventario (`InventarioView.vue`). La vieja ruta `/socios` redirige a `/caja` y `/ventas-conflicto` a `/tienda-ahora` (2026-12-10: «Ventas en conflicto» se unió a «La tienda ahora mismo»); las vistas de Gastos y Reportes desaparecieron en el Hito 3 (2026-12-06): los gastos, la merma y el arqueo viven en Caja (`CajaView.vue`, con `GastoForm.vue` y `MermaAjuste.vue`), el cuadre y el Libro Diario en Resúmenes, y los turnos en su propia sección (desactivados, ADR-0011). La sección Reposición se eliminó por orden de Alain el 2026-12-07 (su ruta ya no existe). La sección «Equipo» (cuentas jefe/empleados, ADR-0009 y ADR-0013) vive en `/equipo`: solo el jefe; ahí se crean los empleados (usuario y contraseña), se les crea la cuenta en la nube y se les avisa, bloquea y revoca.

## Stores principales

| Store                                 | Responsabilidad                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `useConfigStore`                      | Configuración (`cfg`): tema, PIN, nombre, umbrales, período                                        |
| `useProductosStore` / `useLotesStore` | Catálogo y lotes                                                                                   |
| `useVentasStore`                      | Ventas, anulaciones, FIFO (vía `services/fifo.ts`)                                                 |
| `useComprasStore`                     | Compras y creación de lotes                                                                        |
| `useAjustesStore`                     | Mermas y sobrantes                                                                                 |
| `useCajaStore`                        | Movimientos de caja y arqueos                                                                      |
| `useCapitalStore`                     | Capital y retiros (los socios y repartos viven en `useSociosStore` desde el lote r16)              |
| `useSociosStore`                      | Socios y repartos (lote r16: partido de `useCapitalStore`)                                         |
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
| `stores/useCapitalStore.ts` (645)                      | Socios y repartos en `stores/useSociosStore.ts`                                                                                                                                     |
| `stores/useNotificacionesStore.ts` (476)               | Alertas de stock en `services/alertasStock.ts`                                                                                                                                      |
| `utils/formato.ts` (`vib`, dos formateadores de fecha) | Vibración en `utils/haptics.ts` (@capacitor/haptics); fechas unificadas en `fmtFecha(iso, estilo)`                                                                                  |
| `utils/id.ts` (`clean`, `P`)                           | Persistencia en `utils/persistencia.ts`; `id.ts` solo genera IDs (con re-export temporal)                                                                                           |
| `stores/cargaPerezosa.ts`                              | Registro genérico `crearRegistroCargas` (`store.cargas.<tabla>`, con `asegurar`/`cargado`/`cargar` por tabla)                                                                       |

**Pendientes — partir cuando se toquen (no en frío):**

- `useVentasStore` (810 líneas), `useCierresStore` (507): dividir cuando se les añada responsabilidad.
- `src/styles.css` (3396 líneas): partir por sección cuando se toque el tema.
- `sync/motor.ts` (643), `sync/nube.ts` (913), `insights.ts` (586), `App.vue` (839), `components/SyncWifi.vue` (1118): el resto de cada uno (máquina de fases y emparejamiento de SyncWifi, secciones de recomendaciones que comparten índices) se parte cuando se toque. (Conteos medidos con `wc -l` en la revisión final, 2026-12-08.)
- `ReportesView.vue` ya no existe (disuelta en el Hito 3): su parte de C-M3 ya está hecha por otros.
- Los otros 13 stores con carga perezosa plana conservan sus 3 miembros por tabla y migran al registro `cargas` cuando se toquen (solo capital/socios migraron en r16).
