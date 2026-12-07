# ADR-0004: Sincronización propia: Supabase + WiFi, gana el más nuevo

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** aceptada

Fecha: 2026-11-27

> **Nota 2026-12-07:** la frase «No hay backend propio (ADR-0001)»
> del Contexto quedó sustituida por ADR-0008 (la app TIENE backend:
> Supabase). El motor de sincronización propio y la regla «gana el
> más nuevo» no cambian.

## Estado

Aceptado

## Contexto

El propietario quiere los mismos datos en varios teléfonos, con o sin
internet. No hay backend propio (ADR-0001). Supabase ofrece base de
datos y auth con Google sin servidor propio; el WiFi directo cubre el
caso sin internet entre dos teléfonos en la misma red.

## Decisión

Construiremos la sincronización nosotros: cada cambio se registra con
su fecha (`ts`) y el dispositivo que lo hizo (tabla `cambios`, cursor
`++id`, lápidas para borrados). Al aplicar cambios remotos gana el más
nuevo (`ts`, dispositivo). Dos transportes con el mismo motor: nube
Supabase (funciones RPC `sync_empujar`/`sync_tirar`, auth solo con
Google) y WiFi directo WebRTC con código de 6 dígitos o QR. 16 tablas
sincronizables; `asientos` y `config` no viajan (los asientos se
reconstruyen en cada dispositivo).

## Consecuencias

- Positivas: sync sin backend propio; funciona con o sin internet;
  resolución de conflictos simple y predecible.
- Negativas: el último en escribir gana (se guarda el perdedor en
  `descartes`); el motor es código propio que mantener.
- Neutras: la conexión a Supabase, una vez establecida, no debe
  desconectarse sola (requisito expreso del propietario).
