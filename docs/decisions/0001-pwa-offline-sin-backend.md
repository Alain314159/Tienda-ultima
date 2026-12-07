# ADR-0001: PWA 100% offline, local-first, sin backend propio

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-07 · **Estado:** sustituido por ADR-0008

Fecha: 2026-11-27

## Estado

Sustituido por ADR-0008

## Contexto

El propietario vive en Holguín, Cuba: apagones frecuentes, internet
intermitente y caro (datos móviles ETECSA) y varios servicios bloqueados
desde Cuba (Firebase, planes de Google para estudiantes). La tienda tiene
que seguir vendiendo sin internet, y los datos no pueden depender de un
servidor que no se puede pagar ni mantener.

## Decisión

Tienda Pro será una PWA (Vue 3.5 + TypeScript, Vite 8) que funciona 100%
sin internet, con todos los datos en el propio teléfono (IndexedDB).
No tendrá backend propio ni cuentas de usuario. La sincronización (nube
o WiFi) es opcional y nunca necesaria para vender.

## Consecuencias

- Positivas: la app funciona con apagones y sin datos; no hay costo de
  servidor; privacidad total (los datos no salen del teléfono sin acción
  del usuario).
- Negativas: no hay recuperación de datos sin respaldo; la sincronización
  entre teléfonos hay que construirla a mano (ver ADR-0004).
- Neutras: la instalación es por PWA o APK (Capacitor), no por tienda
  de aplicaciones.
