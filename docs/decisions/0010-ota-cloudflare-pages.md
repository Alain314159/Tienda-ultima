# ADR-0010: Actualizaciones OTA autoalojadas con Cloudflare Pages

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-08 (revisión final: cliente OTA O1–O3
> integrado, 73 tests; O4 en la rama `ota-4` sin integrar) ·
> **Estado:** aceptada (parcialmente implementada: cliente sí, servidor no)

Fecha: 2026-12-07

## Estado

Aceptado. Parcialmente implementado: el cliente OTA (lotes O1–O3)
está integrado; el lado servidor (lote O4) no. Ver «Estado de
implementación» al final.

## Contexto

La app tuvo OTA hasta el 2026-12-02 (Capgo + GitHub Pages). El
2026-12-03 Alain ordenó eliminar Capgo por completo: Capgo no pudo
verificar el pago y la facturación no se puede actualizar desde Cuba.
Desde entonces la PWA se actualiza sola al recargar y el APK se
reinstala a mano desde GitHub Releases; la OTA propia con Cloudflare
Pages tiene el cliente construido (lotes O1–O3, 2026-12-07) pero el
lado servidor (lote O4) sigue sin integrar, así que todavía no
descarga ningún bundle.

El 2026-12-06 Alain ordenó investigar y construir nosotros mismos un
sistema de actualizaciones, GRATIS. El diseño
(`diseno-ota-tienda-pro.md`, 2026-12-06) recomienda
`@capawesome/capacitor-live-update` en modo autoalojado, con el
manifiesto y el bundle en Cloudflare Pages. El 2026-12-07 Alain
respondió a las 6 preguntas del diseño y quedó decidido lo de abajo.

## Decisión

- **Plugin:** `@capawesome/capacitor-live-update` (MIT, gratis) en
  modo autoalojado. Sin Capgo (eliminado por orden, no se reintroduce).
- **Hosting: Cloudflare Pages, SOLO Cloudflare.** El workflow de CI
  publica el manifiesto (`updates.json`) y el bundle zip solo en
  Cloudflare Pages. No hay respaldo en GitHub Pages.
- **Firma RSA desde el día uno.** Cada bundle lleva firma RSA además
  del SHA-256: la firma prueba que la actualización viene de nosotros
  y nadie la alteró en el camino. (Alain no entendió lo de la firma;
  se le explicó como un sello digital y confirmó «desde el día uno».)
- **Descarga con pausa y reanudación.** Si se corta el internet o el
  usuario la pausa, la descarga sigue donde quedó, no desde cero.
- **Pregunta antes de usar datos móviles.** Con WiFi descarga sola;
  con datos móviles pregunta una vez (sí/no).
- **Se aplica solo al próximo arranque.** Nunca en mitad de una venta.
- **v7.0.0 exige reinstalar el APK una vez.** El plugin OTA es código
  nativo: la primera versión con OTA necesita una reinstalación
  manual. Después, los cambios solo-web llegan por OTA; los cambios
  nativos siguen exigiendo APK.
- **Regla dura: un bundle OTA nunca sube la versión del esquema
  Dexie.** Las migraciones de esquema solo salen por APK; si un
  bundle subiera la versión, un rollback dejaría un bundle viejo
  incapaz de abrir la base de datos.
- **Rollback automático:** si el bundle nuevo no arranca, la app
  vuelve sola al bundle del APK.
- **R2 fuera:** activar R2 exige tarjeta o PayPal y Alain no tiene.
  Supabase Storage tampoco se usa para el bundle.

## Consecuencias

- Positivas: actualizar la app sin reinstalar el APK; gratis
  (Cloudflare Pages y el plugin no cuestan); con firma desde el día
  uno nadie puede colar un bundle falso; la descarga no gasta datos
  sin permiso ni se pierde si se corta.
- Negativas: v7.0.0 exige una reinstalación manual del APK; los
  cambios nativos (plugins, permisos, `versionCode`) siguen exigiendo
  APK; un bundle OTA no puede llevar migraciones de esquema.
- Neutras: la PWA web sigue actualizándose sola con el service
  worker; el APK sin OTA sigue instalándose desde GitHub Releases.

## Estado de implementación

- Lotes O1–O3 integrados (2026-12-07): cliente OTA en
  `src/sync/ota.ts` con `@capawesome/capacitor-live-update`
  (`package.json`), firma RSA, descarga con pausa/reanudación,
  pregunta con datos móviles, aplicación al próximo arranque y
  rollback al bundle del APK. Tests en `tests/ota-lote-o1.test.js`,
  `tests/ota-lote-o2.test.js` y `tests/ota-lote-o3.test.js`
  (73 tests). El cliente se inicializa solo en el APK (`src/main.ts`).
- Lote O4 NO integrado: el job de CI que publica el bundle firmado
  y `updates.json` en Cloudflare Pages vive en la rama `ota-4`
  (commit `0145a5c`). Tampoco existen todavía el proyecto de
  Cloudflare Pages ni sus secretos (dependen de Alain). **Sin O4 la
  OTA no funciona: el cliente no tiene de dónde descargar.** Hasta
  entonces, el APK se reinstala a mano (ver
  [ACTUALIZACIONES.md](../ACTUALIZACIONES.md)).
