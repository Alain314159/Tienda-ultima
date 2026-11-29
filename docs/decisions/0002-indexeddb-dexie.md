# ADR-0002: IndexedDB con Dexie como única base de datos local

> **Lector:** quien mantiene la app o su asistente de IA. ·
> **Tipo:** explicación · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-11-28 · **Estado:** aceptada

Fecha: 2026-11-27

## Estado

Aceptado

## Contexto

La app necesita guardar ventas, compras, inventario por lotes, caja,
socios y contabilidad en el teléfono, con consultas por fecha y por
producto, y migraciones al añadir tablas. El acceso directo a IndexedDB
es verboso y propenso a errores de esquema entre versiones.

## Decisión

Usaremos IndexedDB a través de Dexie.js 4, con una sola base
(`TiendaProDB`) y el esquema declarado por versión en `src/db.ts`
(`ESQUEMAS_POR_VERSION`). Cada versión es la anterior más solo lo que
cambia; el esquema efectivo de cada versión queda fijado y lo verifica
`tests/db-esquema.test.js`.

## Consecuencias

- Positivas: consultas con índices (también compuestos), migraciones
  declarativas, esquema verificable por tests.
- Negativas: Dexie es una dependencia más que mantener; borrar un store
  exige `null` explícito (omitirlo no lo borra: ver v10/v11 en
  `docs/MODELO-DATOS.md`).
- Neutras: los datos solo existen en el dispositivo; no hay copia en
  ningún servidor.
