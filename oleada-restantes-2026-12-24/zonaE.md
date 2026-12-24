# Zona E — Flags TS estrictos (2026-12-24)

Base: main `225a35d` (v7.9.2). Rama/worktree: `oleada-rest-tsflags`
(`~/workspace/Tienda-rest-tsflags`).

## Conteos antes / después (vue-tsc, medidos en esta tanda)

| Flag | Antes | Después | Estado |
|---|---|---|---|
| `exactOptionalPropertyTypes` | 72 errores / 29 archivos | **0 / 0** | **Activado en `tsconfig.json`** |
| `noUncheckedIndexedAccess` | 227 errores / 50 archivos | 199 errores / 44 archivos | Fuera, a propósito (ver abajo) |

Nota: el comentario viejo de `tsconfig.json` citaba 45/19 y 167/40 medidos
sobre `569ea0f` (v7.4.0); ambos conteos habían crecido. El comentario quedó
actualizado con los números reales de esta tanda.

## exactOptionalPropertyTypes: completo y activado

Método, sin atajos: cero `any` nuevos, cero non-null `!`, cero casts. El
código ya escribía `undefined` explícito en propiedades opcionales
(p. ej. `Cliente.telefono: telefono.trim() || undefined`,
`Venta.estadoConflicto: tardia ? null : v.estadoConflicto`), y `clean()`
(`src/utils/persistencia.ts`) elimina recursivamente las claves
`undefined` al persistir. Por tanto el arreglo honesto es ensanchar el
tipo destino a `prop?: T | undefined`: describe lo que el código ya hace
y es **neutro en runtime** (sin cambio de comportamiento, tampoco de
dinero: no se tocó ninguna expresión, solo declaraciones de tipo; la
única excepción es el formato prettier de `pagoInicial` en
`useFiadosStore.ts`).

Tipos ensanchados (solo las propiedades que el código ya asignaba con
posible `undefined`, más hermanas del mismo literal):

- Dominio: `Cliente` (telefono/notas/limiteCredito), `Compra`
  (proveedor/correcciones), `AbonoFiado` (nota/correcciones), `Ajuste`
  (lotesUsados/anulado), `Venta` (estadoConflicto/tardiaContadaEnCierre/
  contadaEnCierre), `DevolucionVenta` (diferencia), `Pasivo` y
  `PagoPasivo` y `MovCaja` (nota), `Producto` (stockMinimo/codigo/unidad/
  nota/archivado/historialPrecios).
- Parámetros/opciones: `RefAfectado.movId`, `OpcionesCompartirTexto.telefono`,
  `DatosReciboVenta` (recibido/cliente), `DatosAbonoRecibo.nota`,
  `MovimientoStock.conteoId`, `RegistrarAjusteConteo` y
  `registrarAjuste`/`fijarLoteSobrante` (productoUnidad/esperado/contado),
  `ProductoDormido.unidad`, `asientosMovDueno.correcciones`,
  `Fuente.enlazadoId`, `hayConectividadReal.clienteSupabase`,
  `sincronizarAhora.cliente` (deps + implementación),
  `calcularAgregadosArranque.yaCargados` (lotes/cierres),
  `DatosEmpleadoNuevo` (pin/credencialIndefinida),
  `conPrecioNuevo` (modo/valor), `avisoMargenCompra`
  (costoAnterior/fechaAnterior), `Latido` (empleadoId/pendientes),
  `OpcionesReintento.esperar`, `borrarDatosLocales.borrarRespaldos`,
  `ManifiestoOta` (notes/contenidoSha256/manifestSignatureV2/urgente/
  manifestSignatureV3), `ComprobacionOta.manifiesto`, opciones OTA
  `clavePublicaPem` (4 sitios), `ResultadoParseoFila` (tabla/id),
  `DatosRecordatorioFiado.fechaVencimiento`, `ItemHistorial`
  (corregible/avisoViejo), `pagoInicial` (cobradoPor/dispositivo),
  prop `bloqueo` de `CorregirRegistroModal` (conserva su default
  `undefined`, que pide `vue/require-default-prop`),
  `TrabajoConUsos.usosFinales`.
- Cascada necesaria: `ProductoBuscable` (nombre/codigo/archivado). Sin
  ensancharla, `Producto` dejaba de satisfacer la restricción genérica
  de búsqueda y la inferencia degradaba a `ProductoBuscable` en
  Ventas/Inventario/Compras/Merma (36 errores fantasma).

## noUncheckedIndexedAccess: solo archivos disjuntos

Limpiados a 0, con guardas reales (sin `!` ni casts), 7 archivos que no
toca la tanda anterior ni la lógica de dinero: `services/logger.ts` (9),
`composables/useGraficos.ts` (8), `services/backupFolder.ts` (7),
`services/csv.ts` (1), `utils/id.ts` (1), `stores/cargaPerezosa.ts` (1),
`sync/descartes.ts` (1). Total: 227 → 199 errores, 50 → 44 archivos.

Cambios de comportamiento: ninguno buscado. Dos endurecimientos menores
donde el código viejo podía propagar `undefined`: `blobABase64` resuelve
`''` si el dataURL no trae coma (antes resolvía `undefined` tipado como
string) y `fechaDeBackup` devuelve `null` si falta un grupo de la regex
(antes construía `Date` con `NaN`, que también acababa en `null`).

El resto (199) está concentrado en núcleo de dinero/vistas/sync
(`useCobro` 24, `VentasView` 20, `useCuadre` 19, `useFiadosStore` 12,
`useAjustesStore` 12, `numero.ts` 8…): activarlo exige su propia tanda
por carpetas, como ya decía el comentario de `tsconfig.json`.

## Verificación

- `npm run typecheck` (vue-tsc, ya con `exactOptionalPropertyTypes: true`
  en tsconfig): verde.
- `vue-tsc --noUncheckedIndexedAccess`: 199 errores / 44 archivos
  (medido, no activado).
- ESLint sobre los 38 archivos tocados: 0 errores, 0 warnings
  (tras `--fix` de formato en `useFiadosStore.ts`).
- Tests dirigidos exactOptional (17 archivos: clientes, corregir-ajuste,
  conteo-fisico, recibo, recibo-abono, buscar-productos,
  precios-oleada-calma, compartir, canal-persistente, sync-validacion,
  reparar-espejos-caja, corregir-registro-modal, libroDiario,
  fiados-flujo, empleados-servicio, ota-lote-o1, ota-lote-o3,
  borrado-total): 309/310 en la corrida conjunta; el único fallo
  (corregir-ajuste, UI en «Guardando…») pasó 29/29 al re-correr el
  archivo solo: flake por carga paralela, cambio solo de tipos.
- Tests dirigidos noUnchecked (logger, logger-append, csv, graficos,
  carga-perezosa, backupFolder, backup-multitienda): 85/85 verdes.
- Suite completa: no corrida en esta zona (tanda segura; la corre el
  integrador). CI no prueba teléfono real.
