# Documentación de Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` (6.0.0) ·
> **Última revisión:** 2026-12-08 (revisión final: navegación al día
> — sin Reportes, sin «solo Google» — y fechas de revisión actualizadas) ·
> **Última auditoría completa:** 2026-11-28 (ver
> [AUDITORIA-DOCUMENTACION-2026-11-28.md](AUDITORIA-DOCUMENTACION-2026-11-28.md))

Cada archivo tiene un lector y un tipo (Diátaxis: tutorial / guía /
referencia / explicación). La documentación vive en esta carpeta,
repartida en varios archivos; nunca en un solo documento.

## Para quien usa la app

| Documento                                          | Tipo       | Qué cubre                                                                                                                                                                                                                                                     |
| -------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [COMO-EMPEZAR.md](COMO-EMPEZAR.md)                 | Tutorial   | De cero a la app corriendo (clonar, instalar, dev, build, preview).                                                                                                                                                                                           |
| [MANUAL-USUARIO.md](MANUAL-USUARIO.md)             | Guía       | Guía de uso por módulo: ventas con FIFO, compras, productos e inventario, caja y arqueos, movimiento del dueño, gastos, contabilidad, resúmenes, dashboard y ajustes.                                                                                         |
| [SINCRONIZACION.md](SINCRONIZACION.md)             | Guía       | Sincronización en la nube con Supabase (entrar con Google o con correo y contraseña, tiempo real; el empleado entra directo con usuario y contraseña) y por WiFi directo entre dos teléfonos: qué viaja, cómo se resuelven los conflictos y las limitaciones. |
| [RESPALDOS.md](RESPALDOS.md)                       | Guía       | Autosave, exportar e importar respaldos (planos y cifrados), qué incluye cada formato y cómo restaurar.                                                                                                                                                       |
| [SEGURIDAD.md](SEGURIDAD.md)                       | Referencia | PIN, cifrado de respaldos, qué datos salen del teléfono y cuáles no, permisos.                                                                                                                                                                                |
| [INSTALACION.md](INSTALACION.md)                   | Guía       | Instalar la app como PWA desde el navegador o como APK en Android.                                                                                                                                                                                            |
| [PREGUNTAS-FRECUENTES.md](PREGUNTAS-FRECUENTES.md) | Guía       | Problemas comunes y sus soluciones.                                                                                                                                                                                                                           |
| [SOLUCION-PROBLEMAS.md](SOLUCION-PROBLEMAS.md)     | Guía       | Síntoma → causa → arreglo, por área (ventas, sync, respaldos, reportes, instalación).                                                                                                                                                                         |
| [ACTUALIZACIONES.md](ACTUALIZACIONES.md)           | Guía       | Cómo se actualiza la app: PWA sola al recargar, APK por reinstalación manual desde GitHub Releases (Capgo eliminado el 2026-12-03).                                                                                                                           |

## Para quien desarrolla la app

| Documento                                                                                   | Tipo        | Qué cubre                                                                                                                                                           |
| ------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DESARROLLO.md](DESARROLLO.md)                                                              | Guía        | Flujo de trabajo, estructura de carpetas, FIFO, CI/CD y nube. Las tablas viven en `MODELO-DATOS.md`, los scripts en `CONFIGURACION.md` y los tests en `PRUEBAS.md`. |
| [CONFIGURACION.md](CONFIGURACION.md)                                                        | Referencia  | Scripts de npm, variables de entorno, manifiesto PWA y Capacitor.                                                                                                   |
| [CAPACITOR.md](CAPACITOR.md)                                                                | Referencia  | Todo lo nativo de Android: plugins, configuración, conectividad, arranque y suspensión, permisos, cómo construir el APK y cómo probarlo en un teléfono real.        |
| [DEPENDENCIAS.md](DEPENDENCIAS.md)                                                          | Referencia  | Regla de versionado (exactas en runtime, `^` en tooling), parches y vigilancia de dependencias (npm audit).                                                         |
| [PRUEBAS.md](PRUEBAS.md)                                                                    | Guía        | Suites de tests, calidad y checklist manual de PWA.                                                                                                                 |
| [TEXTOS.md](TEXTOS.md)                                                                      | Referencia  | Contrato de error (qué pasó / si se guardó / qué tocar), glosario de superficie sin jerga y aviso de datos perdidos.                                                 |
| [ARQUITECTURA.md](ARQUITECTURA.md)                                                          | Explicación | Mapa general C4 (contexto y contenedores, diagramas Mermaid) y flujo de un dato de punta a punta.                                                                   |
| [MODELO-DATOS.md](MODELO-DATOS.md)                                                          | Referencia  | **Canónico:** esquema IndexedDB por tabla (clave e índices), historial de migraciones v1–v17 y qué pasa si se borra la BD.                                          |
| [PLAN-CUENTAS-Y-SINCRONIZACION.md](PLAN-CUENTAS-Y-SINCRONIZACION.md)                        | Explicación | Plan de cuentas, sincronización y compartición por WiFi (noviembre 2026): decisiones, riesgos y estado de la implementación.                                        |
| [migraciones/README.md](migraciones/README.md)                                              | Referencia  | Política de migraciones del servidor: espejo SQL de validación congelado (sin reglas nuevas salvo corrupción entre teléfonos).                                      |
| [GUIA-CONECTAR-GOOGLE.md](GUIA-CONECTAR-GOOGLE.md)                                          | Guía        | Pasos para conectar el inicio de sesión con Google al proyecto de Supabase (único paso manual del dueño de la cuenta).                                              |
| [RUEDAS-REINVENTADAS.md](RUEDAS-REINVENTADAS.md)                                            | Explicación | Inventario de decisiones de diseño: qué se implementó a mano y por qué, y qué librerías se usan para el resto.                                                      |
| [MEJORAS-PENDIENTES.md](MEJORAS-PENDIENTES.md)                                              | Explicación | Trabajo pendiente (roadmap de facto): hecho, en curso y pendiente, con fecha y motivo.                                                                              |
| [decisions/README.md](decisions/README.md)                                                  | Explicación | Índice de ADR (decisiones de arquitectura, formato Nygard).                                                                                                         |
| [AUDITORIA-2026-10.md](AUDITORIA-2026-10.md) y [AUDITORIA-2026-11.md](AUDITORIA-2026-11.md) | Referencia  | Informes de auditoría de seguridad y calidad de octubre y noviembre de 2026.                                                                                        |
| [AUDITORIA-DOCUMENTACION-2026-11-28.md](AUDITORIA-DOCUMENTACION-2026-11-28.md)              | Referencia  | Auditoría de la documentación contra la checklist de buenas prácticas (68 ítems).                                                                                   |
| [PLAN-MIGRACION.md](PLAN-MIGRACION.md)                                                      | Referencia  | Plan de migración histórico (octubre 2026). Documento de referencia: la migración ya se ejecutó.                                                                    |

## Navegación rápida de la app

La barra inferior tiene cuatro botones fijos — **Inicio, Ventas, Compras, Inventario** — y un quinto botón, **Más**, que abre el resto de secciones: Fiados, Clientes, Equipo, La tienda ahora mismo (con el bloque de Ventas en conflicto cuando hay alguna), Caja, Resúmenes, Turnos y empleados, Compartir por WiFi, Nube y cuenta, y Ajustes. (Gastos ya no tiene entrada propia: vive en Caja. La sección Reportes desapareció en el Hito 3, 2026-12-06: su contenido se repartió entre Resúmenes, Caja y Turnos y empleados.) El nombre de la tienda aparece en el encabezado junto al indicador de sincronización (verde: al día; amarillo: sincronizando; rojo: error; gris: sin sesión o sin sincronizar) y, cuando no hay internet, un chip rojo de «sin conexión».

> **Nota:** al abrir «Nube y cuenta» o «Compartir por WiFi» desde el botón **Más**, la hoja se cierra sola y el panel queda a la vista (arreglado el 2026-11-27; antes quedaba abierta tapando el panel).
