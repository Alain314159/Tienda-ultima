# Modelo de datos — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-07 · **Estado:** vigente

Este es el **único** documento canónico del esquema de la base de datos.
`DESARROLLO.md` y `SINCRONIZACION.md` enlazan aquí; no re-describen las
tablas. La fuente de verdad en código es `src/db.ts`
(`ESQUEMAS_POR_VERSION`, verificado por `tests/db-esquema.test.js`).

## Base de datos

- **Nombre:** `TiendaProDB` (IndexedDB vía Dexie 4).
- **Versión vigente:** **16**.
- **Tablas:** **28** (25 de datos + `cambios`, `descartes` y `syncMeta`
  de sincronización, contadas dentro de las 28).

La primera columna de cada esquema Dexie es la clave primaria (`keyPath`).
`++id` es clave autoincremental. Los corchetes (`[a+b]`) son índices
compuestos.

## Tablas (versión 16)

| Tabla | Clave e índices | Contenido |
| --- | --- | --- |
| `productos` | `id, nombre, archivado, [archivado+nombre]` | Catálogo (nombre, unidad, precio, archivado) |
| `lotes` | `id, productoId, compraId, fecha, [productoId+fecha]` | Lotes de inventario con costo y cantidad |
| `ventas` | `id, fecha, anulada, [anulada+fecha]` | Ventas con ítems y lotes usados (FIFO); `vendedor`/`dispositivo` (quién vendió y desde qué teléfono; ausente = jefe, D10) y `estadoConflicto` (`'sin-stock'`/`'fuera-periodo'`, Lote A1b) |
| `compras` | `id, productoId, fecha, [productoId+fecha]` | Compras registradas |
| `ajustes` | `id, productoId, fecha, [productoId+fecha]` | Mermas y sobrantes |
| `arqueos` | `id, fecha` | Arqueos de caja |
| `movCaja` | `id, fecha, tipo, [tipo+fecha]` | Movimientos de caja |
| `cierres` | `id, fechaCierre` | Cierres de período |
| `capital` | `id, fecha, socioId` | Aportes de capital |
| `retiros` | `id, fecha` | Retiros (de ganancia o de capital) |
| `socios` | `id, nombre, aporte, porcentaje, fecha, activo` | Socios con porcentaje |
| `distribuciones` | `id, fecha, montoTotal, socioId, monto, concepto` | Repartos de ganancia |
| `gastos` | `id, fecha, categoria, [categoria+fecha]` | Gastos operativos |
| `asientos` | `id, fecha, refTipo, refId, cuentaDebe, cuentaHaber` | Libro diario (partida doble; se reconstruye, no viaja en sync) |
| `pasivos` | `id, fecha, acreedor, pagado, vencimiento` | Cuentas por pagar |
| `auditorias` | `id, fechaInicio, estado` | Auditorías físicas de inventario |
| `turnos` | `id, fechaApertura, estado, [estado+fechaApertura]` | Turnos de venta (cuadre por turno) |
| `fiados` | `id, ventaId, cliente, clienteId, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]` | Ventas a crédito: cliente, total, abonado, saldo pendiente y abonos (cada abono enlaza su ingreso en caja por `movId`); `clienteId` liga el fiado a su cliente del directorio; `cobradoPor`/`dispositivo` (quién cobró el último abono y desde qué teléfono, también en cada abono; ausente = jefe, D10, Lote A1b) |
| `clientes` | `id, nombre, creadoEn` | Directorio de deudores (solo quienes deben algo o han debido): nombre normalizado, teléfono y notas opcionales; los clientes NO se sincronizan (aún) |
| `empleados` | `id, nombre` | Empleados creados por el jefe (sistema de cuentas / equipo, v15): nombre, PIN hasheado con PBKDF2 (nunca en claro), activo/revocado, fecha de revocación y caducidad de credencial (7 días, se renueva en cada sync). Solo el jefe la escribe. SÍ se sincroniza |
| `dispositivos` | `id, rol, empleadoId, ultimaVezVisto` | Teléfonos de la tienda (v15): nombre que le puso el jefe («Teléfono de Ana»), rol jefe/empleado, empleado ligado, última vez visto y versión de la app. El `id` es la marca de dispositivo de `sync/seguimiento.ts` (la misma que ya usan `cambios` y `FilaRemota`). SÍ se sincroniza |
| `miembros` | `id, empleadoId, authUserId` | Membresía local del empleado en la tienda (v15): empleado, id de cuenta Supabase (`authUserId`, null si sin cuenta), rol empleado, activo, fecha de alta. Espejo local de `miembros_tienda` del servidor (Lote A3). SÍ se sincroniza |
| `avisos` | `id, destinatarioEmpleadoId, fecha` | Avisos de una vía del jefe al empleado (v15): texto, destinatario, leído (con acuse `leidoEn`) y fecha. SÍ se sincroniza (D7) |
| `devoluciones` | `id, ventaId, fecha, [ventaId+fecha]` | Devoluciones de cliente (v16): quién, qué, cuánto y por qué (motivo obligatorio); el dinero sale de la caja por su movCaja espejo y el Libro Diario revierte el ingreso y el costo; las devoluciones NO se sincronizan (la venta sí viaja con su `estadoDevolucion`) |
| `config` | `key` | Configuración (clave/valor) |
| `cambios` | `++id, tabla, registroId, [tabla+registroId], ts, propagar` | Registro de cambios para sync (cursor `++id`) |
| `descartes` | `++id, tabla, registroId, ts` | Versiones locales que perdieron un conflicto |
| `syncMeta` | `clave` | Cursores y estado de los transportes |

## Historial de migraciones

| Versión | Qué cambió |
| --- | --- |
| v1 | Esquema base (13 tablas: productos, lotes, ventas, compras, ajustes, arqueos, movCaja, cierres, capital, retiros, socios, distribuciones, config). |
| v2 | Agrega `gastos` (gastos operativos). |
| v3 | Agrega `asientos` (libro diario). |
| v4 | Agrega `pasivos` (deudas). |
| v5 | Agrega `auditorias` (auditorías físicas). |
| v6 | Índices compuestos para consultas rápidas. |
| v7 | Agrega `tgQueue` (cola de Telegram). |
| v8 | Indexa `motivo` en `tgQueue`. |
| v9 | Agrega `cambios`, `descartes` y `syncMeta` (sincronización). |
| v10 | Omite `tgQueue` del esquema (Telegram retirado el 2026-11-27; en Dexie, omitir una tabla no la borra). |
| v11 | Borra de verdad `tgQueue` (`tgQueue: null`). |
| v12 | Agrega `turnos` (cuadre por turno). Nada más cambia. |
| v13 | Agrega `fiados` (ventas a crédito / por cobrar). Nada más cambia. |
| v14 | Agrega `clientes` (directorio de deudores) y el índice `clienteId` en `fiados`. Nada más cambia. |
| v15 | Agrega `empleados`, `dispositivos`, `miembros` y `avisos` (sistema de cuentas / equipo, Lote A1a). Las 4 SÍ se sincronizan. Nada más cambia. |
| v16 | Agrega `devoluciones` (devoluciones de cliente: venta, ítems, monto, costo, motivo y quién la registró). Nada más cambia. |

Regla de compatibilidad: añadir una tabla o un índice es compatible hacia
atrás (MINOR). Quitar o cambiar el significado de un campo, o romper la
lectura de exportaciones antiguas, es un cambio MAYOR y debe documentarse
en `CHANGELOG.md` con su migración.

## Qué pasa si se borra la base de datos

Si se borran los datos del navegador o se desinstala la app **sin
respaldo**, se pierde todo: no hay copia en ningún servidor. Con un
respaldo exportado (ver `RESPALDOS.md`) se restaura todo. La app avisa
si pasan más de 7 días sin respaldo, exportación o sincronización.
