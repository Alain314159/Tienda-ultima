# Solución de problemas — Tienda Pro

> **Lector:** quien usa la app.
> **Tipo:** guía · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-08 (revisión final: sin Reportes — es
> Resúmenes — y `versionCode` ya corregido a 60000) · **Estado:** vigente

Síntoma → causa probable → arreglo. Las preguntas con más contexto
están en [PREGUNTAS-FRECUENTES.md](PREGUNTAS-FRECUENTES.md).

## Ventas e inventario

| Síntoma | Arreglo |
| --- | --- |
| Una venta no aparece en el historial | Revisa el filtro o período activo; una venta anulada aparece marcada como anulada. Si no está, comprueba que no estés en otro teléfono sin sincronizar. |
| No se puede añadir un producto al carrito | No tiene stock: registra primero la compra o un ajuste de sobrante en Inventario. |
| No deja eliminar una compra | Su lote ya tiene ventas: la app lo rechaza para no romper el FIFO ni la ganancia. No hay forma de forzarlo. |
| No deja archivar un producto | Solo se archiva sin stock: vende o ajusta lo que queda y luego archívalo. |

## Sincronización

| Síntoma | Arreglo |
| --- | --- |
| Un producto creado en un teléfono no aparece en el otro | Misma cuenta en los dos (Google o correo y contraseña); «Sincronizar ahora» en el que creó el producto y luego en el otro. Si el indicador está en rojo, tócalo para ver el error. |
| La sync en la nube no avanza o da error | Sin internet no puede subir ni bajar: los cambios se guardan y se envían cuando vuelva la red. Si persiste con internet, cierra la sesión y vuelve a entrar con Google o con correo y contraseña. |
| «Google todavía no está conectado al proyecto de la nube» | Falta el paso del dueño en Supabase: ver [GUIA-CONECTAR-GOOGLE.md](GUIA-CONECTAR-GOOGLE.md). |
| «No hay ninguna sala con ese código» | Revisa el código y que el otro teléfono ya haya creado el enlace; con código hacen falta internet en los dos (si no, usa el QR). |
| «Los teléfonos no lograron verse en la red WiFi» | Misma red WiFi en los dos; desactiva el «aislamiento de clientes» (AP isolation) del router o prueba con el punto de acceso de un teléfono. |
| La cámara no se abre al escanear el QR | Actívala en Ajustes → Aplicaciones → Tienda Pro → Permisos → Cámara, o toca «Pegar el código» y pega el código en texto. |
| Edité lo mismo en dos teléfonos | Queda la edición más reciente; la que pierde queda guardada en `descartes`. |

## Respaldos y datos

| Síntoma | Arreglo |
| --- | --- |
| Olvidé la contraseña del respaldo cifrado | No se puede recuperar: el respaldo no se abre sin ella. Guarda la contraseña aparte del archivo. |
| Olvidé el PIN | No hay recuperación: borra los datos locales (Ajustes → Borrar todos los datos) y restáuralos desde un respaldo. |
| Aviso de días sin respaldo | Exporta un respaldo o sincroniza; el aviso desaparece. Detalle en [RESPALDOS.md](RESPALDOS.md). |
| «No se pudieron cargar los datos» (aviso rojo con «Reintentar») | La base de datos no se pudo leer (falta de espacio, datos dañados o WebView sin permiso): los totales pueden estar en cero y el cobro y el arqueo quedan bloqueados. Toca «Reintentar»; si sigue fallando, libera espacio en el teléfono y vuelve a abrir la app. |
| «Tus datos parecen haberse perdido» | La app está configurada pero la base de datos está vacía: restaura desde un backup («Restaurar backup local») o entra con Google o con correo y deja que la nube baje los datos. |
| Desinstalé la app / borré los datos del navegador | Sin respaldo ni copia en la nube, los datos se pierden. Restaura desde el respaldo exportado o entra con Google o con correo y deja que la nube baje los datos. |

## Resúmenes y contabilidad

| Síntoma | Arreglo |
| --- | --- |
| La balanza dice «Descuadre» | Revisa los movimientos recientes; no edites asientos a mano (se reconstruyen). Anota período y cifras y revísalo con el dueño de la app. |
| El dashboard no cuadra con Resúmenes | Mira el mismo período en los dos sitios. La Ganancia del dashboard es la disponible acumulada; en Resúmenes es la neta del período elegido: no tienen por qué coincidir si hubo retiros. |

## Instalación y actualización

| Síntoma | Arreglo |
| --- | --- |
| La PWA muestra una versión vieja | Ciérrala por completo y ábrela de nuevo con internet. |
| El APK nuevo no se instala encima | Debe estar firmado con la misma clave. Nunca desinstales la app vieja antes de instalar la nueva: perderías los datos locales. La versión Android ya está sincronizada con la app (`versionCode 60000`, `versionName "6.0.0"`, lote C2): si la instalación falla, no desinstales: avisa al dueño de la app. |
| El navegador no ofrece instalar la PWA | Usa Chrome o Edge en Android (menú → «Instalar aplicación») o Safari en iPhone (Compartir → «Agregar a pantalla de inicio»), con la demo cargada por completo. |
