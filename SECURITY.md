# Política de seguridad — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en
> `package.json` (6.0.0) · **Última revisión:** 2026-12-08

## Versiones soportadas

| Versión | Soportada |
| --- | --- |
| 6.0.0 (vigente) | ✅ |
| Anteriores a 6.0.0 | ❌ (actualizar a la vigente) |

## Cómo reportar una vulnerabilidad

**No abras un issue público.** Repórtala en privado por uno de estos dos
canales:

1. **GitHub Security Advisories** (privado): en el repositorio,
   _Security → Report a vulnerability_.
2. **Correo del propietario:** alaincruz446@gmail.com.

Incluye: qué encontraste, dónde (pantalla, archivo o flujo), pasos para
reproducirlo y, si lo sabes, qué datos podrían verse afectados.

## Qué protege esta app

- Los datos viven solo en el teléfono (IndexedDB). Sin tu acción, no salen
  de él. Detalle en `docs/SEGURIDAD.md`.
- No hay anuncios, rastreadores ni analítica.
- PIN de 4 a 6 dígitos con hash PBKDF2-SHA256 y bloqueo por intentos.
- Respaldos cifrados con AES-256-GCM y contraseña elegida por ti.
- La sincronización en la nube usa HTTPS y sesión de Google; el WiFi
  directo usa un canal WebRTC cifrado entre los dos teléfonos.
- No hay secretos ni claves en el repositorio ni en la documentación.
  El keystore del APK vive solo en los secrets de GitHub Actions.

## Alcance

Esta política cubre la app (PWA y APK) y este repositorio. No cubre
Supabase ni Google (cada uno tiene su propio canal de reporte).
