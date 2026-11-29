# Cómo empezar — Tienda Pro

> **Lector:** alguien que abre el proyecto por primera vez (o el futuro yo).
> **Tipo:** tutorial · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** vigente

De cero a la app corriendo en tu computadora. Si solo quieres **usar** la
app en el teléfono, ve a `INSTALACION.md`.

## Requisitos

- Node.js 22, 24 o 26 (ver `engines` en `package.json`).
- Git.
- Un navegador moderno (Chrome o Edge).

## Pasos

```bash
# 1. Clonar
git clone https://github.com/Alain314159/Tienda-ultima.git
cd Tienda-ultima

# 2. Instalar dependencias
npm install

# 3. Servidor de desarrollo
npm run dev
```

Abre la URL que muestra Vite (normalmente `http://localhost:5173/`).
Deberías ver el dashboard de Tienda Pro con datos de ejemplo.

```bash
# 4. Build de producción
npm run build

# 5. Preview del build (como se sirve en GitHub Pages)
npm run preview
```

## Verificación de que funciona

- `npm run typecheck` — 0 errores.
- `npm test` — suite Vitest completa en verde.
- `npm run lint` — 0 errores.

El detalle de scripts, tests y CI vive en `DESARROLLO.md`.

## Instalar la PWA en el teléfono

Ver `INSTALACION.md`: PWA desde el navegador (Android/iPhone) o APK
en Android. La demo pública está en
https://alain314159.github.io/Tienda-ultima/
