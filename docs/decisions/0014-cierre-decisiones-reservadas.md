# ADR-0014: Cierre de las 14 decisiones reservadas (2026-12-09)

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` · **Última revisión:** 2026-12-09 · **Estado:** aceptada

Fecha: 2026-12-09

## Estado

Aceptado. Alain autorizó resolver las 14 decisiones reservadas con
la opción conservadora que coincide con sus decisiones anteriores.
Cuatro se implementaron (D1, D5, D11, D13); diez quedaron solo
documentadas (D2, D3, D4, D6, D7, D8, D9, D10, D12, D14), con su
motivo abajo. Ninguna sube la versión ni toca Supabase, OTA ni
releases.

## Contexto

La revisión final (2026-12-08) dejó 14 decisiones reservadas a
Alain: unas eran de producto (métodos de pago, «Unirme», recibo,
Clientes, turnos, modos de empleado, selectores, cuentas por pagar,
OTA, Lighthouse, nombres con tildes) y otras eran hallazgos de la
revisión (SignUp abierto R6 P4, aviso de miembro de otra tienda
R2 M4, notas R4 M7/M15). El 2026-12-09 Alain ordenó resolverlas
todas con la opción conservadora. La regla de este cierre: solo se
implementa lo seguro y de bajo riesgo; lo arriesgado o poco claro
queda documentado, no implementado.

## Decisión

### D1. Pagos: solo efectivo firme — IMPLEMENTADA

El cobro solo ofrece **efectivo y fiado**; el gasto solo ofrece
**efectivo**. Transferencia/tarjeta desaparecen de los selectores
(`METODOS_PAGO_VENTA_UI`, `METODOS_PAGO_GASTO_UI` en
`src/types/index.ts`). Resuelve E8 (auditoría 2026-12-06): las
compras no tienen método de pago porque toda compra es en efectivo;
no hay nada que añadir ahí.

Lo viejo se conserva: el tipo `MetodoPagoVenta`, la lista canónica
`METODOS_PAGO`, la validación de respaldos y la contabilidad
(Banco/Tarjeta en el Libro Diario) siguen conociendo
transferencia/tarjeta, para que las ventas y gastos viejos se sigan
leyendo y cuadrando igual. Al editar un gasto viejo por
transferencia/tarjeta/otro, su método se sigue mostrando
(`GastoForm.opcionesMetodoGasto`) pero no se puede elegir otro
distinto de efectivo. El Manual ya no ofrece esos métodos.

### D2. «Unirme a una tienda»: mantener el modelo actual — DOCUMENTADA

Sin cambio. El jefe crea la cuenta del empleado en persona en
Equipo y el empleado entra con su usuario y su contraseña
(ADR-0009, ADR-0013). No hay flujo de solicitud ni aprobación: la
membresía nace activa con `agregar_miembro`. La vista
`CuentaNube.vue` ya lo explicaba; su comentario D11 decía
«decisión de producto pendiente» y ahora dice que está decidida.

### D3. Recibo digital: apagado por defecto — DOCUMENTADA

Sin cambio: ya estaba así. `useConfigStore` lo tiene en
`reciboActivo: false` («APAGADO por defecto (decisión de Alain)»)
y `AjustesModal.vue` lo ofrece con su interruptor en Ventas e
inventario. Quien lo quiera lo enciende; la venta sin él termina
como antes.

### D4. Clientes: mantener por el límite de crédito — DOCUMENTADA

Sin cambio. La sección Clientes se mantiene porque el límite de
crédito vive ahí: `Cliente.limiteCredito` (vacío = sin límite,
`useClientesStore`) y el cobro lo respeta
(`superaLimiteCredito` en `useCobro.ts`: avisa y bloquea el fiado
que excede el límite). Mover el límite a Fiados obligaría a
replicar el directorio de deudores dentro de Fiados; quitar la
sección dejaría el límite sin dónde vivir.

### D5. Turnos: bloquear el interruptor «Cuadre por turno» — IMPLEMENTADA

El interruptor ya no se puede encender (`TurnosEmpleadosView.vue`,
`cambiarCuadrePorTurno`, mismo patrón que el modo empleado del
mismo archivo: el cambio se rechaza y el checkbox vuelve a su
estado real, con aviso). Apagarlo sí se permite, para quien lo
tuviera encendido de antes. Los turnos ya cerrados se siguen
consultando desde Resúmenes (`/resumenes?turno=<id>`); el código
de turnos sigue aparcado, no se borra (ADR-0011).

### D6. Dos modos de empleado (PIN heredado + sesión identificada) — DOCUMENTADA, NO UNIFICADA

Sin cambio. Los dos modos son cosas distintas y unificarlos es
arriesgado:

- **Sesión identificada** (`useEmpleadoStore`, `sesionEmpleado.ts`):
  el empleado entra con usuario y contraseña, vende con su
  identidad (`Venta.vendedor`), tiene credencial de 7 días y
  revocación en el servidor. Es el modo actual (ADR-0013).
- **PIN heredado** (`modoEmpleado`, `useConfigStore.modoEmpleado`,
  `services/modoEmpleado.ts`): el modo empleado del dueño en su
  propio teléfono — «solo vender, para salir hace falta el PIN del
  dueño» — sin identidad de empleado. El PIN también protege
  acciones del jefe (anular, salir del modo, borrar datos).

Unificarlos mezclaría la credencial del dueño (PIN) con la del
empleado (usuario + contraseña) y cambiaría quién puede salir del
modo empleado y con qué. No se toca: se documenta y se deja como
está.

### D7. Doble selector de período en Resúmenes — DOCUMENTADA, SE MANTIENE

Sin cambio. Resúmenes tiene dos formas de elegir el período y las
dos se quedan: las fechas **Desde/Hasta** a mano y los botones
rápidos (**Hoy, 7d, Mes, Mes ant, Año, Período actual** y los
**períodos cerrados**). No son el mismo selector duplicado: las
fechas permiten cualquier rango y los botones eligen períodos con
nombre que el cuadre entiende (el Libro Diario, además, tiene su
propio filtro por período). Unificarlos quitaría rangos a mano o
períodos con nombre; no hay ganancia.

### D8. «Cuentas por pagar»: fuera de alcance — DOCUMENTADA

Sin cambio. La base ya guarda la tabla `pasivos` (acreedor, monto,
vencimiento) y la app avisa si una deuda vence, pero no hay ninguna
pantalla para ver, crear o pagar deudas (ver `MANUAL-USUARIO.md`,
«Lo que el Libro diario no tiene», y `MODELO-DATOS.md`). No se
construye la pantalla: es trabajo nuevo (formulario, pagos
parciales, vencimientos), no un arreglo. Queda documentada para el
futuro.

### D9. OTA: hacerlo — DOCUMENTADA AQUÍ, LA HACE OTRO AGENTE

Decisión: sí, OTA con Cloudflare Pages (ADR-0010). Este cierre
solo la documenta; la implementación (proyecto
`tienda-pro-ota` y secretos) la hace otro agente en paralelo y no
se toca nada de OTA en esta rama.

### D10. Lighthouse: parar en 84 — DOCUMENTADA

Sin cambio. El Lighthouse real medido es **84** (`CHANGELOG.md`:
el «por encima de 96» del mensaje del merge `4c5660b` no se
verificó y no se repite). No se persigue el 96: subir de 84 a 96
en una PWA offline-first con Dexie y service worker es trabajo de
optimización fina (precache, hidratación, fuentes) sin retorno
para una tienda que se usa en un teléfono con internet
intermitente. El 84 queda como techo aceptado.

### D11. «Café» vs «Cafe»: mismo producto — IMPLEMENTADA

El anti-duplicados de `useProductosStore.guardarProducto` compara
con plegado de acentos (`plegarAcentos`, `src/utils/texto.ts`) además
de ignorar mayúsculas: crear «Cafe» con «Café» guardado (o al
revés) se rechaza con «Ya existe un producto con ese nombre». El
nombre guardado conserva sus tildes — solo la comparación las
ignora — y editar el propio producto sigue permitido. La búsqueda
ya plegaba acentos (R4 P1); ahora también lo hace la creación.
Tests en `tests/cierre-decisiones.test.js`.

### D12. SignUp abierto (R6 P4): restringir la creación de cuentas — DOCUMENTADA, SIN AUTO-REGISTRO EN LA APP

Verificado en el código: **no hay auto-registro en la app**. El
único `signUp` es el del jefe creando la cuenta en la nube de su
empleado (`sesionEmpleado.ts`, cliente secundario
`supabaseAltaEmpleado()`); el empleado nunca hace `signUp` desde
su teléfono (ADR-0013). El login por correo usa solo
`signInWithPassword` (`src/sync/nube.ts`) y la vista lo dice:
«¿No tienes cuenta? La crea el jefe de tu tienda... No hay
registro desde la app» (`CuentaNube.vue`). «Crear mi tienda» solo
se ofrece a quien entró con Google (guarda en `useNubeStore`).

Lo que queda fuera del repo: el interruptor «Allow new users to
sign up» del proyecto Supabase (Auth). Si está encendido, alguien
podría crear una cuenta por API aunque la app no lo ofrezca; ese
ajuste se cambia en el panel de Supabase, no en el código, y queda
pendiente para quien gestione el proyecto. Una cuenta creada así,
sin membresía, no ve ninguna tienda (la puerta real sigue siendo
`miembros_tienda`).

### D13. Avisar al jefe si su cuenta es miembro de otra tienda (R2 M4) — IMPLEMENTADA

`useNubeStore.comprobarMiembroOtraTienda()` compara la tienda del
servidor (`mi_tienda()`) con el propio uid de la sesión: si
difieren, la cuenta es miembro activo de otra tienda (el servidor
es «un usuario, una tienda», D1, `tienda_de`) y la nube opera
sobre esa tienda, no sobre la de este teléfono. Se comprueba
best-effort al fijar sesión (sin red o con fallo no se avisa y se
reintenta en la próxima sesión) y `CuentaNube.vue` muestra el
aviso junto a `avisoReloj`. No se bloquea nada: el jefe decide
(salir de esa tienda o entrar con otra cuenta).

La vista no lo muestra con sesión de empleado activa
(`!empleado.haySesionEmpleado`): en el teléfono del empleado ser
miembro es lo normal. Tests en `tests/cierre-decisiones.test.js`.

### D14. R4 M7/M15: solo documento — DOCUMENTADA

Notas de la revisión final que quedan solo en documento, sin
cambio de código: no se encontró su detalle en los docs del repo
ni en los informes guardados, y la orden era documentarlas, no
implementarlas. Si reaparece su informe origen, se añaden aquí
con su contenido.

## Consecuencias

- Positivas: los pagos son solo efectivo de verdad (la UI ya no
  ofrece lo que el negocio no hace); el interruptor de turnos no
  se puede encender por error; «Café» y «Cafe» ya no parten el
  catálogo en dos; el jefe se entera si su cuenta pertenece a
  otra tienda antes de que la nube opere sobre ella.
- Negativas: ninguna funcional; las diez decisiones documentadas
  siguen pendientes de su trabajo futuro (pantalla de cuentas por
  pagar, unificación de modos de empleado, interruptor de SignUp
  en el panel de Supabase, OTA en manos de otro agente).
- Neutras: los datos viejos por transferencia/tarjeta se siguen
  leyendo y cuadrando; la documentación (Manual, ADR-0011,
  ADR-0012) se puso al día con lo decidido.

## Estado de implementación

- Rama `cierre-decisiones` (base `ee13150`): D1, D5, D11 y D13
  implementadas con tests (`tests/cierre-decisiones.test.js`,
  `tests/lote-r15.test.js`, `tests/turnos-empleados.test.js`,
  `tests/revision-final-fix-a.test.js` actualizados); D2, D3, D4,
  D6, D7, D8, D9, D10, D12 y D14 solo documentadas en este ADR.
  Suite completa en local: 2479/2481 (2 fallos son flakes de
  tiempo preexistentes en esta VM, sin relación con este cierre:
  `sync-fondo` — mismo fallo exacto en la base `ee13150` sin
  cambios — y `ajustes-dashboard` — 15/15 en aislado con los
  cambios; ningún archivo tocado aquí interviene en ese test).
  Lint, prettier, typecheck, `check-docs` y markdownlint en verde.
  Sin bump de versión, sin release, sin APK.
