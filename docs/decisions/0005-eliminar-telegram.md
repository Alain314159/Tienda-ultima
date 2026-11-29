# ADR-0005: Eliminar Telegram por completo

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** aceptada

Fecha: 2026-11-27

## Estado

Aceptado

## Contexto

Telegram se usaba como canal de respaldo y notificaciones. El
propietario decidió eliminarlo: la sincronización de Supabase y WiFi
(ADR-0004) más el respaldo local cifrado lo sustituyen, y Telegram
añadía una dependencia externa y un secreto en CI.

## Decisión

Eliminar Telegram por completo: `src/telegram.ts`, store, worker,
tests, `VITE_TG_APP_KEY` de CI y la cola `tgQueue` de la base de datos
(omitida del esquema en la v10, borrada de verdad en la v11). No
resucitarlo.

## Consecuencias

- Positivas: una dependencia externa menos; un secreto menos en CI;
  el respaldo es local y cifrado.
- Negativas: ya no hay avisos por Telegram (el recordatorio de respaldo
  es dentro de la app).
- Neutras: los documentos históricos que mencionan Telegram quedan
  marcados como históricos, no se reescriben.
