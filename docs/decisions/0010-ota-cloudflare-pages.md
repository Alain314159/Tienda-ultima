# ADR-0010: Actualizaciones OTA autoalojadas con Cloudflare Pages

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-15 (oleada 3: la OTA ya publica en
> Cloudflare Pages; antes, 2026-12-08: cliente O1–O3 y job CI O4) ·
> **Estado:** aceptada e implementada (publicando)

Fecha: 2026-12-07

## Estado

Aceptado e implementado: el cliente OTA (lotes O1–O3), el job de CI
(lote O4), el proyecto de Cloudflare Pages (`tienda-pro-ota`) y sus
secretos están en su sitio y **la OTA publica** en cada push a main
que pasa quality + e2e (verificado el 2026-12-14: manifiesto en
`tienda-pro-ota.pages.dev/updates.json` con firma RSA verificada,
piso nativo 7.0.0 / 70000, Dexie 17). Ver «Estado de
implementación» al final.

## Contexto

La app tuvo OTA hasta el 2026-12-02 (Capgo + GitHub Pages). El
2026-12-03 Alain ordenó eliminar Capgo por completo: Capgo no pudo
verificar el pago y la facturación no se puede actualizar desde Cuba.
Desde entonces la PWA se actualiza sola al recargar y el APK se
reinstalaba a mano desde GitHub Releases, hasta que la OTA propia
con Cloudflare Pages quedó completa: cliente (lotes O1–O3,
2026-12-07), job de CI (lote O4, 2026-12-08) y publicación real
desde el 2026-12-09/10 (v7.0.0 con el plugin nativo; los bundles
siguientes llegan por OTA a cualquier APK ≥ 7.0.0).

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
  > Actualización 2026-12-23 (decisión de Alain): el paquete ronda
  > 1 MB y tener que pulsar «descargar ahora» dejaba el teléfono sin
  > actualizar. Ahora descarga sola también con datos móviles; la
  > pregunta queda como ajuste opcional «preguntar antes con datos
  > móviles», apagado por defecto. Con el ajuste activo se respeta el
  > rechazo explícito de esa versión.
  > Actualización 2026-12-23 (urgentes): sin servicio permanente;
  > comprobación al abrir, al volver a primer plano y tras cada
  > sincronización. Normal: una descarga automática al día, aplica
  > al próximo arranque. Urgente (`urgente` firmado en el canónico
  > v3, marcado en CI con `[ota-urgente]` o la entrada
  > `ota_urgente`): descarga inmediata y reinicio si no hay carrito
  > ni operación en curso; si lo hay, avisa y aplica al terminar.
  > WorkManager periódico queda valorado para la oleada APK (exige
  > nativo), no ahora. Detalle en docs/ACTUALIZACIONES.md.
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
- Lote O4 integrado en CI (2026-12-08, revisión final FIX-H, desde
  la rama `ota-4`, commit `0145a5c`): job `ota` en
  `.github/workflows/deploy.yml` (bundle Capacitor + manifiesto
  firmado → Cloudflare Pages, solo si quality y e2e pasaron; sin
  secretos termina en éxito avisando). Script
  `scripts/generar-manifiesto-ota.mjs` y
  `tests/ota-lote-o4.test.js` (82 tests OTA en total).
- **Publicación activa (2026-12-09/10):** proyecto Cloudflare Pages
  `tienda-pro-ota` creado y secretos en GitHub; el job `ota` publica
  bundle + manifiesto firmado en cada push a main en verde. La
  v7.0.0 (2026-12-10, GitHub Release con APK firmado) estrenó el
  plugin nativo y la OTA 7.0.2 llegó por esta vía el 2026-12-14
  (manifiesto verificado: firma RSA, piso nativo 7.0.0/70000, Dexie
  17). Endurecimiento de la oleada 1 (2026-12-15): el manifiesto
  exige origen `tienda-pro-ota.pages.dev` y tamaño ≤ 25 MB, y CI
  verifica que ningún token de GitHub entre en el bundle. Pendiente
  honesto: confirmar en el teléfono de Alain que la OTA se recibe y
  se aplica (checklist de [PRUEBAS.md](../PRUEBAS.md)).
