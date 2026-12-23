# Migraciones del servidor (Supabase)

> **Lector:** quien mantiene la app o su asistente de IA. · **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` · **Última revisión:** 2026-12-22 · **Estado:** aceptada


Las migraciones SQL viven en `supabase/migrations/` (0001–0008). Esta nota
fija la política sobre una de ellas; no es una migración nueva.

## Espejo SQL de validación: congelado (2026-12-22)

La migración 0005 (`validar_fila_contenido` y ayudantes) es el espejo en
PL/pgSQL de `validarFilaRemota` (`src/sync/validacionRemota.ts`): mismas
reglas y mismos motivos. Mantener el espejo exacto exige tocar TS +
PL/pgSQL + el test de equivalencia (`tests/validacion-servidor.test.js`)
por cada regla nueva, y para una tienda de una persona ese coste ya no se
justifica: el teléfono que baja una fila ya la valida con la misma regla
y manda lo malo a descartes, así que el servidor solo añade protección
frente a un cliente viejo u hostil que suba basura que el otro teléfono
rechazaría igual al bajar.

**Política vigente:**

- **No se añaden reglas nuevas al espejo SQL.** La validación que manda
  es la del cliente (`validarFilaRemota`); si una regla cambia o nace
  ahí, se acepta la divergencia con el servidor y se anota aquí.
- **Excepción única:** una regla que proteja de **corrupción entre los
  teléfonos del dueño** — es decir, que sin ella una fila corrupta de un
  teléfono envenene la nube y el otro teléfono la aplique como buena
  porque su validación tampoco la caza. En ese caso la regla se añade
  primero en el cliente y después, si hace falta, en SQL con su
  migración.
- Esto no toca el resto del servidor: forma, tabla permitida, tamaño,
  LWW, RLS y roles siguen como están. Congelar el espejo no es quitar la
  validación del servidor que ya está aplicada (0005/0007 siguen
  protegiendo lo que ya protegen).
