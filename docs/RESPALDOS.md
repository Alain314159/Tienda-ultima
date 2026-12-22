# Respaldos — Tienda Pro

> **Lector:** quien usa la app ·
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-22 · **Estado:** vigente

Un respaldo es una copia de todos los datos de la tienda que puedes guardar fuera de la app y restaurar después. Hay tres mecanismos, de más automático a más manual:

| Mecanismo             | Cuándo se hace                                              | Dónde queda                                                                                                |
| --------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Autosave**          | Solo, cada 10 operaciones, al salir de la app y al arrancar | Carpeta local de respaldos del teléfono, **cifrada**                                                       |
| **Exportar respaldo** | Cuando tú lo pides, en Ajustes → Datos y seguridad          | Archivo `.json` que se guarda y se abre la hoja de compartir para sacarlo del teléfono; eliges **Cifrado (recomendado)** o **Sin cifrar** |

Hay dos conceptos que la app distingue siempre, porque protegen de cosas distintas:

- **Copia en este teléfono:** el respaldo automático. Te protege de un error de datos, pero vive en el mismo teléfono: si lo pierdes, lo rompes o te lo roban, esa copia se va con él.
- **Copia fuera:** lo único que te salva si el teléfono desaparece. Cuenta una sincronización correcta reciente con la nube o un respaldo exportado **y compartido** fuera del teléfono. Un export que solo quedó guardado en el teléfono no cuenta.

La app avisa si pasan más de 7 días (configurable en Ajustes) sin **copia fuera**, siempre que haya datos que perder. La copia automática, por reciente que sea, no apaga ese aviso.

## Autosave (respaldo automático)

El autosave guarda una copia local sin que tengas que hacer nada:

- Se dispara **cada 10 operaciones** (ventas, compras, gastos…), **al salir de la app** o pasar a segundo plano, y **al arrancar** si hubo cambios desde el último respaldo.
- **El guardado al salir es best-effort, no garantizado:** el navegador no espera trabajo asíncrono al cerrar la página y el sistema puede suspender la app en fondo antes de que termine la escritura. Al salir, la app deja una marca síncrona de «respaldo pendiente» y lo completa al arrancar (`verificarAlArrancar`). La pérdida máxima es las últimas <10 operaciones si el apagón llega justo al salir; el disparo de cada 10 operaciones es el que protege de verdad.
- Solo guarda si los datos **cambiaron** desde el último autosave (compara un hash del contenido), para no gastar batería ni almacenamiento.
- Guarda las copias en una carpeta local y **rota hasta 30**: cuando hay más de 30, borra las más antiguas.
- En Android, el autosave usa la carpeta `Documents/backups/` (visible desde el explorador de archivos); en web, descarga el archivo.
- **Las copias van cifradas (AES-256-GCM):** quien copie la carpeta no puede leerlas. La clave sale de tu PIN cuando lo has introducido en esta sesión, y si no, de una clave guardada solo en este teléfono (ver [SEGURIDAD.md](SEGURIDAD.md), «Respaldo automático cifrado»). Los respaldos viejos sin cifrar se siguen pudiendo restaurar.
- Un autosave cifrado con el PIN solo se abre con ese PIN: si cambiaste el PIN, el autosave viejo pide el PIN anterior. Un autosave cifrado con la clave del teléfono solo se abre en ese teléfono: para cambiar de teléfono, usa el export (plano o cifrado con contraseña), no el autosave.

### Restaurar el último backup automático

En **Ajustes → Datos y seguridad → Respaldo automático**, toca **Ver respaldos** y elige una copia con **Restaurar** (o **Restaurar el más reciente**). Cada copia de la lista dice con qué se abre: con tu PIN (portable) o solo en este teléfono (su clave muere si desinstalas la app). Restaurar pide tu PIN si lo tienes activo. Es la forma más rápida de recuperar los datos si algo salió mal y no tienes un archivo exportado.

## Exportar un respaldo

En **Ajustes → Datos y seguridad**, toca **Exportar respaldo** y elige cómo:

- **Cifrado (recomendado):** genera un archivo `.json` cifrado con **AES-256-GCM**; la clave se deriva de la contraseña que elijas con **PBKDF2 de 600.000 iteraciones**. La contraseña se pide **dos veces** y, antes de entregar el archivo, la app **verifica en memoria que el respaldo abre con esa contraseña**: nunca entrega un respaldo que no abre. Es la opción recomendada si el archivo va a salir del teléfono (correo, nube, memoria USB). Sin la contraseña no se puede abrir: **si la olvidas, el respaldo no se puede recuperar**.
- **Sin cifrar:** genera un archivo `.json` en texto plano con todos los datos. Como cualquiera con el archivo puede leerlo, si tienes PIN activo la app lo pide antes de exportar en plano.

Al exportar, el archivo se guarda (en Android, en `Documents/`) **y se abre la hoja de compartir** del sistema para enviarlo fuera del teléfono (WhatsApp, correo o Drive a ti mismo). Solo si el compartir se completa cuenta como copia fuera y apaga el recordatorio; si lo cancelas, el archivo queda guardado pero sigue solo en este teléfono y la app te lo dice. El nombre del archivo lleva fecha y hora (`respaldo-cifrado-2026-12-22-153045.json`), así exportar dos veces el mismo día no pisa la copia anterior. En web se descarga el archivo y, si el navegador permite compartir archivos, también se abre la hoja de compartir.

## Comprobar un respaldo sin restaurar

En **Ajustes → Datos y seguridad → Comprobar un respaldo** puedes elegir un archivo y la app lo abre (pide la contraseña si está cifrado), valida que sea un respaldo íntegro y te dice qué contiene y de cuándo es, **sin restaurar ni tocar tus datos**. Es la forma de saber que tu copia fuera abre antes del día en que haga falta. La app recuerda la fecha de la última comprobación válida.

## La nube es un espejo, no un respaldo con historial

La sincronización con la nube sirve como copia fuera si sincronizó hace poco, pero es un **espejo** de este teléfono: si borras o cambias algo aquí, en la siguiente sincronización también se borra o cambia allí y en el otro teléfono. No guarda versiones anteriores a las que volver. El respaldo con fecha para volver atrás es el archivo exportado.

## Qué incluye un respaldo

El formato de respaldo es la **versión 17** e incluye:

- Configuración de la app (`cfg`): nombre de la tienda, tema, umbrales, etc.
- **Todas las tablas de datos:** productos, lotes, ventas, compras, ajustes, arqueos, movCaja, cierres, capital, retiros, socios, distribuciones, gastos, **pasivos**, **auditorías**, turnos, fiados y clientes.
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

## Borrar todos los datos

En **Ajustes**, el botón **Borrar todos los datos** (última fila, en rojo) elimina todos los datos locales de la app. Es irreversible salvo que tengas un respaldo exportado. La app pide el PIN si lo hay, luego confirmación y luego escribir BORRAR.
