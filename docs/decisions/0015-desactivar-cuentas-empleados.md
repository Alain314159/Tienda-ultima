# ADR-0015: Desactivar empleados y cuentas sin borrar el código (2026-12-14)

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` · **Última revisión:** 2026-12-14 · **Estado:** aceptada

Fecha: 2026-12-14

## Estado

Aceptado. Orden de Alain el 2026-12-14: desactivar empleados y
cuentas sin borrar el código; nada de eso se muestra en la app.
Supabase sigue como backend y los datos se sincronizan poniendo la
cuenta de Google (como antes de las cuentas) y por WiFi. También se
ocultan «La tienda ahora mismo», las ventas en conflicto y los avisos
del jefe. Sustituye a [ADR-0009](0009-cuentas-jefe-empleados.md) y
[ADR-0013](0013-usuario-clave-empleado.md) en lo que toca a la
superficie visible: el sistema queda dormido, no eliminado.

## Contexto

El sistema de cuentas jefe/empleados (ADR-0009, ADR-0013) está
construido y probado en código, pero Alain decidió no usarlo por
ahora: la tienda la lleva una sola persona y la sincronización que
necesita es la de siempre — su cuenta de Google contra Supabase y el
WiFi entre sus teléfonos. Borrar el código tiraría meses de trabajo
(Equipo, sesiones de empleado, avisos, bloqueo, revocación, ventas en
conflicto, cierre de día con empleados) que puede querer retomar;
dejarlo visible complica la app para nada. La salida es una llave en
el código, apagada, sin interruptor en Ajustes (mismo espíritu que
`turnosActivos`, que sigue desactivado como estaba).

## Decisión

### La llave

`CUENTAS_EMPLEADOS_ACTIVO = false` en `src/features.ts`, documentada
ahí mismo. No hay interruptor en Ajustes: solo se reactiva tocando
ese archivo.

### Qué quedó oculto (con la llave apagada)

- **Navegación:** sin Equipo, sin «La tienda ahora mismo» (y sin su
  indicador de conflictos) y sin «Turnos y empleados» en el menú Más.
  La entrada de nube se titula «Nube y sincronización».
- **Rutas:** `/equipo`, `/turnos-empleados`, `/tienda-ahora` y
  `/ventas/abonos` no se registran (caen al Dashboard por el
  catch-all, aunque se escriba la dirección a mano).
  `/ventas-conflicto` redirigía al Dashboard (desde la oleada 1,
  2026-12-15, tiene vista propia registrada siempre para poder
  resolver ventas en conflicto sin reactivar cuentas; ver la nota al
  final). El guard de modo empleado no actúa.
- **«Nube y sincronización»** (antes «Nube y cuenta»): solo entrar
  con Google y el estado de sincronización. Sin formulario «¿Eres
  empleado de una tienda?», sin entrada como empleado, sin correo y
  clave y sin elección crear/unirse a una tienda.
- **Sesiones:** ninguna sesión de empleado puede activarse — ni el
  login directo (`iniciarSesion` lo rechaza), ni una sesión guardada
  de un teléfono que ya la tenía (`cargarSesion` no la restaura y no
  aplica revocación alguna), ni el modo empleado legado
  (`cfg.modoEmpleado` guardado se ignora; su valor queda intacto).
- **Ventas:** sin avisos del jefe, sin «Mis ventas del día», sin
  botón de cobrar abonos, sin tarjetas de acceso revocado o terminal
  bloqueado y sin panel de turno.
- **Fiados:** la variante empleado no existe; la vista es la completa.
- **Caja:** el cierre del día es siempre el de usuario único
  (arquear → cerrar), haya o no empleados creados antes.
- **WiFi:** sin botón «Me uno como empleado» ni textos de empleado;
  unir dos teléfonos del dueño sigue igual. El canal persistente
  jefe/empleado no arranca solo y el indicador de sincronización no
  habla de empleados.
- **Textos sueltos:** avisos de varias pestañas (App y Ajustes) y el
  tope de fiado en Clientes hablan en neutro («tú decides»), y la
  notificación de sincronización pendiente apunta a «Nube y
  sincronización».

### Qué NO cambió

- El código de empleados y cuentas sigue entero en el repo: stores
  (`useEmpleadoStore`, `useEquipoStore`, `useRedTiendaStore`),
  servicios, vistas (`EquipoView`, `TiendaAhoraView`,
  `TurnosEmpleadosView`), `BloqueConflictos`, `PanelTurno` y todo el
  sync. Solo está inalcanzable desde la UI.
- El backend Supabase no se tocó: ni migraciones ni políticas. La
  sincronización con Google y el tiempo real siguen como estaban
  (el tiempo real es invisible y acelera la sincronización entre los
  teléfonos del dueño; no puede disparar revocación ni avisos porque
  ninguna sesión de empleado se carga).
- Ventas, Inventario, Caja, Resúmenes, Ajustes, solo efectivo y el
  producto que nace sin stock funcionan igual. El esquema Dexie
  sigue en 17 y el piso nativo OTA en 7.0.0 / 70000.
- Los tests del sistema dormido siguen corriendo con la llave
  encendida (mock de `src/features`), para que retomarlo no sea
  resucitar código podrido. Hay tests nuevos que afirman el estado
  oculto con la llave apagada. El job de CI «E2E cuentas A13 + A5
  (jefe/empleado)» queda desactivado con `if: false` y comentario;
  los specs se conservan.

### Cómo retomarlo, paso a paso

1. En `src/features.ts`, poner `CUENTAS_EMPLEADOS_ACTIVO = true`.
   Antes de crear cuentas de empleado nuevas, volver a habilitar el
   registro en Supabase («Allow new users to sign up»): quedó
   desactivado el 2026-12-15 (oleada 1) y el alta de empleado usa
   `signUp`. Con la llave encendida, la primera sincronización sube
   el estado completo (marcador `equipo_resubida_pendiente`), porque
   con la llave apagada las tablas de equipo no viajaban.
2. En `.github/workflows/e2e.yml`, quitar el `if: false` del job
   `e2e-cuentas` (los specs jefe/empleado vuelven a correr).
3. Correr la suite completa, el lint y el build; ajustar los tests
   que afirman el estado oculto (están pensados para la llave
   apagada: con la llave encendida deben actualizarse o invertirse).
   Volver a meter la suite solo-empleados en la suite por defecto
   (quitar `TESTS_EMPLEADOS_DORMIDOS` de `vitest.config.ts` y el
   denominador dormido de cobertura) y quitar los `globIgnores` de
   chunks dormidos en `vite.config.ts` (nota 2026-12-22).
4. Revisar `docs/MANUAL-USUARIO.md` y `docs/ARQUITECTURA.md` para
   volver a describir Equipo, cuentas y «La tienda ahora mismo»
   como funciones visibles, y escribir un ADR nuevo que sustituya a
   este.
5. Probar en navegador con dos pestañas (jefe y empleado) el flujo
   completo: crear empleado en Equipo, entrar como empleado, vender,
   aviso del jefe, bloqueo y revocación.
6. Subir la versión, publicar la OTA por el proceso de siempre y
   verificar los workflows en verde.

## Consecuencias

- La app vuelve a ser de un solo usuario a la vista: menos secciones,
  menos textos, y la sincronización es Google + WiFi, como antes de
  las cuentas.
- Un teléfono que tuviera sesión de empleado o el modo empleado
  legado entra como usuario único sin borrar nada: los datos del
  negocio se quedan y la sesión guardada queda intacta por si se
  retoma.
- El código dormido sigue compilando y probado (tests con la llave
  encendida), a cambio de mantener los mocks de la llave en los
  tests que lo cubren.
- Si algún día se decide borrar el sistema en vez de retomarlo, el
  borrado es un trabajo aparte: este ADR solo lo duerme.

## Nota oleada 1 (2026-12-15)

Sin reactivar cuentas: «Ventas en conflicto» tiene ruta propia
(`/ventas-conflicto`) registrada siempre, porque una venta marcada
`sin-stock` puede nacer también entre los dos teléfonos del dueño y
necesitaba salida (confirmar como fiado/encargo o anular). Las tablas
de equipo (empleados, dispositivos, miembros, avisos) dejaron de
viajar mientras la llave esté apagada, para que los `claveHash` no
salgan del teléfono sin necesidad; al reactivar, la primera vuelta
sube el estado completo. El registro de cuentas nuevas de Supabase
quedó desactivado (ver paso 1 de «Cómo retomarlo»).

## Nota oleada 4 (2026-12-16): caducidad y precache

El código dormido emite chunks propios en el build (`EquipoView`,
`TiendaAhoraView`, `TurnosEmpleadosView`, unos 25 KiB entre JS y CSS)
aunque sus rutas no se registran. Desde la oleada 4 esos chunks se
excluyen del precache del service worker (`globIgnores` en
`vite.config.ts`): siguen en `dist/` pero el teléfono no los descarga
ni los guarda. Al reactivar la llave hay que quitar esas tres líneas
de `globIgnores` (paso extra de «Cómo retomarlo»).

**Fecha de caducidad: antes del 2027-06-30** hay que decidir qué pasa
con este sistema: reactivarlo (con su ADR nuevo), o borrar el código
dormido en un trabajo aparte, o renovar esta fecha con motivo escrito
aquí. Pasada esa fecha sin decisión, el código dormido se considera
deuda vencida y el borrado pasa a ser la opción por defecto. Motivo
del plazo: medio año sin uso basta para saber si la tienda necesita
empleados; más tiempo solo acumula mocks, tests con la llave encendida
y superficie que mantener en cada refactor.

## Nota dormir de verdad (2026-12-22)

Alain decidió que los empleados tal vez vuelvan en el futuro: se
duerme de verdad, sin borrar código ni backend, y la fecha de
caducidad de arriba (antes del 2027-06-30) se mantiene.

- **Fuera del teléfono:** el código vivo (App, router, Ventas,
  Fiados, Caja, Resúmenes, indicador de sync, «Nube y
  sincronización», cobro, abonos, red WiFi) ya no importa
  estáticamente los stores de empleado/equipo/turnos/avisos. La
  puerta es `src/stores/empleadosDormidos.ts`: con la llave apagada
  nadie pide la carga y la app lee un sustituto en reposo («sin
  sesión, sin equipo, sin turno»); con la llave encendida cada
  pantalla pide el import() dinámico y el store real sustituye al
  reposo. Los chunks dormidos (vistas, PanelTurno, stores y
  servicios) salen del precache (`globIgnores` en `vite.config.ts`)
  y quedan en la caché runtime `empleados-dormidos` tras la primera
  descarga. La guarda de «turno abierto» al cerrar el período se lee
  de la tabla Dexie, para no depender de descargar el chunk dormido.
- **Fuera de CI:** la suite solo-empleados (18 archivos que prueban
  solo este sistema con la llave encendida) ya no corre en la suite
  por defecto; se corre con `npm run test:empleados`. Los archivos
  que mockean la llave pero protegen caminos vivos (sync de fondo,
  tiempo real, canal WiFi, validación, conflictos) siguen en la
  suite por defecto. La cobertura por defecto excluye el código
  dormido del denominador y mide el código vivo con los umbrales de
  siempre, sin bajarlos.
- **Superficie diaria:** Clientes sale del menú «Más» (la ficha y el
  directorio se abren desde Fiados; fiados y clientes quedan
  enteros), Nube y WiFi salen de «Más» en prominencia (la nube desde
  el indicador de la cabecera; el WiFi dentro de «Nube y
  sincronización» como «Pasar a otro teléfono sin internet», sin
  tocar la mecánica de sync, el tiempo real ni el fondo de 45 s), el
  libro diario queda tras el «Diagnóstico contable» colapsado en
  Resúmenes sin tocar su generación, y las notificaciones apagadas
  ya no programan el aviso de producto agotado.
