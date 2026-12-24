# Respaldos — Tienda Pro

> **Lector:** quien usa la app ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-23 · **Estado:** vigente

Un respaldo es una copia de todos los datos de la tienda que puedes guardar fuera de la app y restaurar después. Hay dos conceptos que no hay que mezclar:

- **Copia en este teléfono:** automática (autosave a carpeta y snapshot local). Protege contra un error de datos o una base corrupta, pero **no** si pierdes, te roban o se rompe el teléfono: vive en el mismo sitio que los datos.
- **Copia fuera del teléfono:** la sincronización reciente y completa con la nube o un export compartido fuera (WhatsApp, correo o Drive a ti mismo) que confirmaste que quedó guardado fuera. Es la única que salva si el teléfono desaparece. La nube es un espejo, no un historial: si borras algo aquí, se borra allí en la siguiente sincronización; el respaldo con fecha es el export.

| Mecanismo             | Cuándo se hace                                             | Dónde queda                                                                                                                                                                                                           |
| --------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Autosave**          | Solo, cada 10 escrituras, al salir de la app y al arrancar | Carpeta local de respaldos del teléfono, **cifrada** (copia en este teléfono)                                                                                                                                         |
| **Snapshot local**    | Solo, cada 2 horas y al arrancar, si hubo cambios          | Dentro de la propia base de datos de la app, **cifrado** (copia en este teléfono)                                                                                                                                     |
| **Sincronización**    | Sola cada 45 s con sesión e internet                       | Nube (copia fuera, espejo sin historial)                                                                                                                                                                              |
| **Exportar respaldo** | Cuando tú lo pides, en Ajustes → Datos y seguridad         | Archivo `.json` que se guarda y se abre la hoja de compartir para sacarlo del teléfono; eliges **Cifrado (recomendado)** o **Sin cifrar**. Solo es copia fuera cuando confirmas que quedó guardado fuera del teléfono |

La app avisa si pasan más de 7 días (configurable en Ajustes) sin **copia fuera** —sincronización reciente y completa (una vuelta con filas rechazadas o en cuarentena es parcial y no cuenta) o export compartido confirmado—, siempre que haya datos que perder. La copia local automática no apaga ese aviso: se hace sola en el mismo teléfono y no protege contra perderlo.

## Autosave (respaldo automático)

El autosave guarda una copia local sin que tengas que hacer nada:

- Se dispara **cada 10 escrituras** de datos (una venta escribe varias filas —venta, lotes, movimiento de caja—, así que normalmente dispara antes de 10 operaciones de negocio), **al salir de la app** o pasar a segundo plano, y **al arrancar** si hubo cambios desde el último respaldo.
- **Pérdida máxima real:** si el teléfono muere sin aviso (apagón, rotura) con la app en primer plano, se pierde lo escrito desde el último guardado completado: menos de 10 escrituras de fila, más las que entren mientras un guardado está en curso (quedan contadas para el siguiente disparo). **El guardado al salir es best-effort, no garantizado:** el navegador no espera trabajo asíncrono al cerrar la página y el sistema puede suspender la app en fondo antes de que termine la escritura. Al salir, la app deja una marca síncrona de «respaldo pendiente» y lo completa al arrancar (`verificarAlArrancar`); el disparo cada 10 escrituras es el que protege de verdad durante el día.
- Solo guarda si los datos **cambiaron** desde el último autosave (compara un hash estable del contenido, sin contar la fecha del snapshot), para no gastar batería ni almacenamiento ni llenar la carpeta de copias idénticas. Lo mismo hace el snapshot local de cada 2 horas.
- Si un snapshot saliera **vacío con la tienda ya configurada** (síntoma de pérdida de datos), ninguna de las dos copias locales lo guarda encima de la anterior: la última copia buena se conserva.
- Guarda las copias en una carpeta local con **retención por niveles** y tope de 30: hasta 5 de hoy, 2 de ayer, la última de cada día de la última semana, la última de cada semana del último mes y la última de cada mes del último año. Así 30 copias de hoy no expulsan la de la semana pasada ni la del mes pasado.
- En Android, el autosave usa la carpeta `Documents/backups/` (visible desde el explorador de archivos); en web, la lista vive en el almacenamiento del navegador y cada copia se puede descargar desde el panel.
- **Las copias van cifradas (AES-256-GCM):** quien copie la carpeta no puede leerlas. La clave sale de tu PIN cuando lo has introducido en esta sesión, y si no, de una clave guardada solo en este teléfono (ver [SEGURIDAD.md](SEGURIDAD.md), «Respaldo automático cifrado»). Los respaldos viejos sin cifrar se siguen pudiendo restaurar.
- Un autosave cifrado con el PIN solo se abre con ese PIN: si cambiaste el PIN, el autosave viejo pide el PIN anterior. Un autosave cifrado con la clave del teléfono solo se abre en ese teléfono: para cambiar de teléfono, usa el export (plano o cifrado con contraseña), no el autosave.

### Restaurar el último backup automático

En **Ajustes → Datos y seguridad → Respaldo automático**, toca **Ver respaldos** y elige una copia con **Restaurar** (o **Restaurar el más reciente**). Cada copia de la lista dice con qué se abre: con tu PIN (portable) o solo en este teléfono (su clave muere si desinstalas la app). Restaurar pide tu PIN si lo tienes activo. Es la forma más rápida de recuperar los datos si algo salió mal y no tienes un archivo exportado.

## Exportar un respaldo

En **Ajustes → Datos y seguridad**, toca **Exportar respaldo** y elige cómo:

- **Cifrado (recomendado):** genera un archivo `.json` cifrado con **AES-256-GCM**; la clave se deriva de la contraseña que elijas con **PBKDF2 de 600.000 iteraciones**. La contraseña se pide **dos veces** y, antes de entregar el archivo, la app **verifica en memoria que el respaldo abre con esa contraseña**: nunca entrega un respaldo que no abre. Es la opción recomendada si el archivo va a salir del teléfono (correo, nube, memoria USB). Sin la contraseña no se puede abrir: **si la olvidas, el respaldo no se puede recuperar**.
- **Sin cifrar:** genera un archivo `.json` en texto plano con todos los datos. Como cualquiera con el archivo puede leerlo, si tienes PIN activo la app lo pide antes de exportar. El PIN también se pide antes del export cifrado (antes de la contraseña).

Al exportar, el archivo se guarda (en Android, en `Documents/backups/`, la carpeta que el sistema deja compartir) **y se abre la hoja de compartir** del sistema para enviarlo fuera del teléfono (WhatsApp, correo o Drive a ti mismo). Compartirlo no basta para contar como copia fuera: la app no puede saber si el archivo quedó guardado fuera, así que te pide confirmarlo; hasta que confirmas queda «compartido, pendiente de guardar fuera» en Ajustes y el recordatorio sigue activo. Si cancelas el compartir, el archivo queda guardado pero sigue solo en este teléfono y la app te lo dice. El nombre del archivo lleva fecha y hora (`respaldo-cifrado-2026-12-22-153045.json`), así exportar dos veces el mismo día no pisa la copia anterior. En web se descarga el archivo y, si el navegador permite compartir archivos, también se abre la hoja de compartir.

## Respaldo con varias tiendas

Cada respaldo lleva la identidad de su tienda. Importar el respaldo de **otra tienda** en la que está abierta avisa y exige una confirmación explícita antes de tocar datos; un respaldo viejo sin identidad se trata como de la tienda principal, como siempre.

Con varias tiendas en el teléfono, **Ajustes → Datos y seguridad → Sacar una copia de todas las tiendas** guarda todas en un solo archivo (cifrado recomendado o sin cifrar, con el mismo PIN y la misma contraseña que la copia de una tienda). Al importarlo, cada copia vuelve a la base de su tienda; una tienda del archivo que no exista en este teléfono se crea con su nombre, así el archivo completo sirve para cambiar de teléfono.

## Comprobar un respaldo sin restaurar

En **Ajustes → Datos y seguridad → Comprobar un respaldo** puedes elegir un archivo y la app lo abre (pide la contraseña si está cifrado), valida que sea un respaldo íntegro y te dice qué contiene y de cuándo es, **sin restaurar ni tocar tus datos**. Es la forma de saber que tu copia fuera abre antes del día en que haga falta. La app recuerda la fecha de la última comprobación válida.

## La nube es un espejo, no un respaldo con historial

La sincronización con la nube sirve como copia fuera si sincronizó hace poco, pero es un **espejo** de este teléfono: si borras o cambias algo aquí, en la siguiente sincronización también se borra o cambia allí y en el otro teléfono. No guarda versiones anteriores a las que volver. El respaldo con fecha para volver atrás es el archivo exportado.

## Qué incluye un respaldo

El formato de respaldo es la **versión 17** e incluye:

- Configuración de la app (`cfg`): nombre de la tienda, tema, umbrales, etc.
- **Todas las tablas de datos:** productos, lotes, ventas, compras, ajustes, arqueos, movCaja, cierres, capital, retiros, socios, distribuciones, gastos, turnos, fiados y clientes. (`pasivos` y `auditorias` salieron del respaldo el 2026-12-22: ningún flujo las escribe; un respaldo viejo que las traiga se importa sin romper, esas claves se ignoran con aviso y las filas locales de esas tablas no se tocan. Si este teléfono tiene filas viejas de esas tablas, al exportar la app avisa de que no van en el respaldo ni se sincronizan: viven solo en este teléfono. El aviso de deuda vencida sigue leyendo esas filas locales, porque es un recordatorio sobre este teléfono, no una promesa de que viajen.)
- Los **asientos** del libro diario se exportan vacíos a propósito: al restaurar, la app los **reconstruye** desde las tablas fuente y quedan igual que antes.

Lo que **no** incluye (y por qué):

- **El registro de sincronización (cambios, descartes, syncMeta):** es el registro de transporte, no datos del usuario. Después de restaurar, el motor de sync vuelve a enviar el **estado completo** la primera vez que el teléfono se une a la cuenta, y los cambios nuevos se registran desde el estado restaurado.

## Importar un respaldo

1. En **Ajustes → Datos y seguridad**, toca **Importar datos** (si tienes PIN activo, la app lo pide antes, porque importar reemplaza todos los datos) y elige el archivo.
2. La app lee el archivo y muestra una **vista previa**: qué trae el respaldo y qué datos hay ahora, para que compares antes de aceptar.
3. Si el respaldo es cifrado, te pide la **contraseña**.
4. Al confirmar, la app guarda primero una **copia de seguridad de tus datos actuales** (por si te arrepientes) y luego sustituye los datos por los del respaldo.
5. Si algo sale mal, puedes volver atrás con **Restaurar copia pre-importación**.

La importación acepta estos formatos:

- `.json` plano (exportación actual).
- `.json` con gzip por dentro (exportaciones de versiones anteriores a la migración; el nombre decía `.json` pero el contenido era gzip).
- `.json` cifrado (exportación cifrada actual).
- Autosave cifrado (sobre v2 del respaldo automático): el de clave del teléfono se abre solo en ese teléfono; el cifrado con el PIN pide el PIN.

El importador valida el esquema del archivo antes de tocar tus datos y rechaza archivos que no sean un respaldo válido o que superen el límite de 256 MB de JSON expandido.

## Restaurar después de un cambio de teléfono

1. En el teléfono viejo, **exporta un respaldo** (cifrado, recomendado) y pásalo al teléfono nuevo.
2. En el teléfono nuevo, instala la app e **importa el respaldo** como se explica arriba.
3. Si usas la nube, también puedes entrar con Google en el teléfono nuevo y dejar que la sincronización baje los datos; el respaldo importado es la vía más rápida y no necesita internet.

> Los archivos del autosave (`Documents/backups/`) del teléfono viejo **no** sirven para el cambio: van cifrados con la clave de ese teléfono y en el nuevo no se abren. Usa siempre el export.

## Borrar todo de este teléfono

En **Ajustes → Mantenimiento → Borrar**, el botón **Borrar todo de
este teléfono** borra la tienda de este teléfono: productos, ventas,
compras, gastos, fiados y ajustes. No se puede deshacer. La app pide
el PIN si lo hay, luego dice las consecuencias según lo que haya de
verdad, y al final hay que escribir BORRAR.

Qué pasa con lo demás, dicho antes de borrar:

- **La nube:** la sesión se cierra en este teléfono y la tienda no
  vuelve a bajar sola. Pero la tienda **en la nube no se borra**: si
  vuelves a entrar con tu cuenta, volverá a bajar. Sin conexión
  también se puede borrar (el cierre en el servidor se intenta en
  segundo plano y no bloquea).
- **Las copias automáticas** guardadas en este teléfono: se
  **conservan por defecto** (pueden ser la única copia) y solo se
  borran si eliges «Borrar también esas copias». Si se conservan,
  también quedan la clave del dispositivo y la sal del PIN, sin las
  que no se podrían abrir.
- **Los archivos que ya sacaste** del teléfono (exportados o
  compartidos fuera) no se tocan nunca desde aquí.

Si se va la luz a mitad del borrado, al abrir la app otra vez el
borrado se termina antes de sincronizar nada: no queda una tienda a
medias que la nube repueble.
