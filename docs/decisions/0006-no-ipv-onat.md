# ADR-0006: No añadir IPV/ONAT a la app

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** aceptada

Fecha: 2026-11-28

## Estado

Aceptado

## Contexto

Se valoró añadir a Tienda Pro el cálculo de impuestos cubanos (IPV y
ONAT). La app es de gestión de tienda, no de contabilidad fiscal, y el
cálculo fiscal cambia con la normativa y con cómo el propietario
justifica sus gastos.

## Decisión

No se añade el IPV/ONAT a Tienda Pro. En su lugar se entregó una guía
aparte, «Impuestos en Cuba: pagar lo menos posible, legal», con
calculadoras mensual y anual (DJ-08), fuera de la app.

## Consecuencias

- Positivas: la app no se complica con normativa fiscal cambiante.
- Negativas: el propietario calcula sus impuestos fuera de la app.
- Neutras: si la decisión cambia, se escribe un ADR nuevo que sustituya
  a este; este archivo no se reescribe.
