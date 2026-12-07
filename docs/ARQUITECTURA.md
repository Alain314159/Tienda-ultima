# Arquitectura — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** explicación (C4 niveles 1–2) · **Versión de la app:** la vigente
> en `package.json` · **Última revisión:** 2026-11-28 · **Estado:** vigente

El detalle por módulo vive en `DESARROLLO.md`; este documento es el mapa
general: qué piezas hay, cómo se relacionan y por dónde viaja un dato.

## C4 nivel 1 — Contexto

```mermaid
flowchart LR
    U[Dueño de la tienda] --> PWA[Tienda Pro (PWA)]
    U2[Empleado (modo empleado)] --> PWA
    PWA --> DB[(IndexedDB en el teléfono)]
    PWA -.->|opcional| SUP[Supabase (nube)]
    PWA -.->|opcional| TEL2[Otro teléfono (WiFi directo)]
    PWA -.->|opcional| GH[GitHub Pages (demo + OTA)]
```

La app es **local-first**: sin internet funciona igual. La nube y el WiFi
son opcionales y solo sincronizan; nunca son necesarios para vender.

## C4 nivel 2 — Contenedores

```mermaid
flowchart TB
    subgraph PWA [Tienda Pro — SPA Vue 3.5 + TypeScript, Vite 8]
        UI[Vistas Vue + Pinia\n(ventas, compras, inventario,\ncaja, turnos, resúmenes)]
        SW[Service worker\n(app shell + caché)]
        SYNC[Motor de sync\n(src/sync/)]
        OTA[OTA manual\n(src/sync/ota.ts)]
    end
    UI --> DB[(TiendaProDB — Dexie/IndexedDB, v12)]
    UI --> SW
    SYNC --> DB
    SYNC -.->|HTTPS + Google| SUP[(Supabase)]
    SYNC -.->|WebRTC cifrado| TEL2[Otro teléfono]
    OTA -.->|updates.json + zip| GH[GitHub Pages]
    SW --> CACHE[(Cache API)]
```

## Estructura de `src/`

| Carpeta / archivo        | Qué hay                                                                         |
| ------------------------ | ------------------------------------------------------------------------------- |
| `App.vue`, `main.ts`     | Shell de la app, service worker, botón back nativo.                             |
| `db.ts`                  | Dexie tipado (`TiendaProDB`, versiones 1–12). Ver `MODELO-DATOS.md`.            |
| `stores/`                | Un store Pinia por responsabilidad (ventas, compras, caja, socios…).            |
| `services/`              | Lógica de dominio: FIFO (`fifo.ts`), libro diario (`libroDiario.ts`).           |
| `sync/`                  | Motor de sincronización, transportes (nube, WiFi), seguimiento de cambios, OTA. |
| `views/`, `components/`  | Pantallas y componentes Vue.                                                    |
| `types/`, `constants.ts` | Interfaces de dominio y constantes globales.                                    |

## Rutas y vistas

8 rutas (hash history, lazy loading), una vista por ruta:

| Ruta                | Vista                     | Sección                                                    |
| ------------------- | ------------------------- | ---------------------------------------------------------- |
| `/dashboard`        | `DashboardView.vue`       | Inicio                                                     |
| `/ventas`           | `VentasView.vue`          | Ventas                                                     |
| `/compras`          | `ComprasView.vue`         | Compras                                                    |
| `/inventario`       | `InventarioView.vue`      | Inventario, productos y lotes                              |
| `/caja`             | `CajaView.vue`            | Socios, capital, repartos, gastos, merma, arqueo y cierres |
| `/turnos-empleados` | `TurnosEmpleadosView.vue` | Turnos, cuadre por turno y modo empleado                   |
| `/resumenes`        | `ResumenesView.vue`       | Resúmenes, cuadre por período y contabilidad               |
| `/fiados`           | `FiadosView.vue`          | Ventas a crédito y abonos                                  |

La barra inferior muestra Inicio, Ventas, Compras e Inventario; el resto vive en `SheetMas.vue` (botón **Más**): Fiados, Caja, Resúmenes, Turnos y empleados, Compartir por WiFi, Nube y cuenta, Ajustes. La sección Productos ya no existe como ruta: su formulario, lista, búsqueda y filtros viven en Inventario (`InventarioView.vue`). La vieja ruta `/socios` redirige a `/caja`; las vistas de Gastos y Reportes desaparecieron en el Hito 3 (2026-12-06): los gastos, la merma y el arqueo viven en Caja (`CajaView.vue`, con `GastoForm.vue` y `MermaAjuste.vue`), el cuadre y el Libro Diario en Resúmenes, y los turnos en su propia sección.

## Stores principales

| Store                                 | Responsabilidad                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `useConfigStore`                      | Configuración (`cfg`): tema, PIN, nombre, umbrales, período                                     |
| `useProductosStore` / `useLotesStore` | Catálogo y lotes                                                                                |
| `useVentasStore`                      | Ventas, anulaciones, FIFO (vía `services/fifo.ts`)                                              |
| `useComprasStore`                     | Compras y creación de lotes                                                                     |
| `useAjustesStore`                     | Mermas y sobrantes                                                                              |
| `useCajaStore`                        | Movimientos de caja y arqueos                                                                   |
| `useCapitalStore`                     | Capital, retiros, socios y repartos                                                             |
| `useGastosStore`                      | Gastos operativos                                                                               |
| `useCierresStore`                     | Cierres de período y cifras del período                                                         |
| `useBackupStore`                      | Exportar/importar, autosave, restaurar                                                          |
| `useNubeStore`                        | Estado de sync en la nube (`al-dia`, `sincronizando`, `error`, `sin-sesion`, `sin-sincronizar`) |
| `useNotificacionesStore`              | Avisos: stock bajo, arqueo, anomalías, cierre, respaldo                                         |
| `useInsightsStore`                    | Recomendaciones y anomalías del dashboard                                                       |
| `useUIStore`                          | Modales, confirm/prompt, PIN                                                                    |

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
