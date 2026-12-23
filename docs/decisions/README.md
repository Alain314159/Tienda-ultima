# Decisiones de arquitectura (ADR) — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA.
> **Tipo:** explicación · **Última revisión:** 2026-12-09

Cada ADR registra **una** decisión, en formato Nygard (5 secciones):
Contexto, Decisión, Estado y Consecuencias. Un ADR aceptado es
**inmutable**: solo se corrigen erratas y se añaden enlaces. Si la
decisión cambia, se escribe un ADR nuevo que sustituye al anterior y el
anterior pasa a `Sustituido por ADR-NNNN`, con su cuerpo intacto.

| Nº                                            | Título                                                                             | Estado                  | Fecha      |
| --------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------- | ---------- |
| [0001](0001-pwa-offline-sin-backend.md)       | PWA 100% offline, local-first, sin backend propio                                  | Sustituido por ADR-0008 | 2026-11-27 |
| [0002](0002-indexeddb-dexie.md)               | IndexedDB con Dexie como única base de datos local                                 | Aceptado                | 2026-11-27 |
| [0003](0003-costo-fifo-por-lotes.md)          | Costo real FIFO por lotes                                                          | Aceptado                | 2026-11-27 |
| [0004](0004-sync-supabase-wifi.md)            | Sincronización propia: Supabase + WiFi, gana el más nuevo                          | Aceptado                | 2026-11-27 |
| [0005](0005-eliminar-telegram.md)             | Eliminar Telegram por completo                                                     | Aceptado                | 2026-11-27 |
| [0006](0006-no-ipv-onat.md)                   | No añadir IPV/ONAT a la app                                                        | Aceptado                | 2026-11-28 |
| [0007](0007-devoluciones-solo-jefe.md)        | Devoluciones de cliente — solo el jefe                                             | Retirada 2026-12-07     | 2026-12-07 |
| [0008](0008-backend-supabase.md)              | La app TIENE backend (Supabase)                                                    | Aceptado                | 2026-12-07 |
| [0009](0009-cuentas-jefe-empleados.md)        | Sistema de cuentas jefe/empleados                                                  | Sustituido por ADR-0015 | 2026-12-07 |
| [0010](0010-ota-cloudflare-pages.md)          | Actualizaciones OTA autoalojadas con Cloudflare Pages                              | Aceptado                | 2026-12-07 |
| [0011](0011-rediseno-2026-12-06.md)           | Rediseño 2026-12-06 (estructura de secciones)                                      | Aceptado                | 2026-12-06 |
| [0012](0012-funciones-mercado.md)             | Funciones de mercado (decisiones 2026-12-06/07)                                    | Aceptado                | 2026-12-06 |
| [0013](0013-usuario-clave-empleado.md)        | El empleado entra con usuario y contraseña (D9 nuevo; sustituye el D9 de ADR-0009) | Sustituido por ADR-0015 | 2026-12-07 |
| [0014](0014-cierre-decisiones-reservadas.md)  | Cierre de las 14 decisiones reservadas (2026-12-09)                                | Aceptado                | 2026-12-09 |
| [0015](0015-desactivar-cuentas-empleados.md)  | Desactivar empleados y cuentas sin borrar el código                                | Aceptado                | 2026-12-14 |
| [0016](0016-sin-socios-movimiento-dueno.md)   | Sin socios: un solo «movimiento del dueño» en la superficie                        | Aceptado                | 2026-12-22 |
| [0017](0017-recorte-escaner-pdf-graficos.md)  | Recorte de escáner, PDF y gráficos de Inicio                                       | Aceptado                | 2026-12-22 |
| [0018](0018-corregir-arqueo-compensatorio.md) | Corregir un arqueo con movimiento compensatorio fechado hoy                        | Aceptado                | 2026-12-23 |
