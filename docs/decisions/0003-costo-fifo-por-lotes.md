# ADR-0003: Costo real FIFO por lotes

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** aceptada

Fecha: 2026-11-27

## Estado

Aceptado

## Contexto

Los precios de compra en Cuba son muy volátiles: el mismo producto se
compra a precios distintos según el día. Un costo medio o un precio
fijo mentiría sobre la ganancia real de cada venta.

## Decisión

Cada compra crea un lote con su cantidad y su precio de compra. Cada
venta descuenta del lote más antiguo con stock (FIFO) y su costo es el
costo real de ese lote. La ganancia por venta y el valor del inventario
son exactos. La lógica vive en `services/fifo.ts`.

## Consecuencias

- Positivas: la ganancia es real, no estimada; el inventario se valora
  a costo real por lote.
- Negativas: el modelo de datos es más complejo (lotes, no solo stock);
  el costo de un producto cambia al agotarse un lote.
- Neutras: los días reales de prueba (Día 1 y Día 2) dependen de este
  cálculo y no se reescriben.
