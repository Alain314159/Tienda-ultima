# Textos de superficie y contrato de error — Tienda Pro

> **Lector:** quien mantiene la app o su asistente de IA ·
> **Tipo:** referencia · **Versión de la app:** la vigente en `package.json` ·
> **Última revisión:** 2026-12-23 · **Estado:** vigente

## Contrato de error

Todo error que llega a pantalla dice tres cosas: **qué pasó** (español
llano, sin jerga ni códigos), **si se guardó** y **qué tocar ahora**.
La puerta única es `mostrarError(e, { contexto, estado, accion })` de
`src/utils/errorClaro.ts` (o `textoError` para avisos que viven en la
propia pantalla). Ningún `catch` vuelca `e.message` a un toast o aviso:
lo impide el guardarraíl de `tests/errores-textos-oleada1.test.js`.

Regla dura: el estado de guardado solo se afirma cuando quien llama lo
sabe de verdad (operación atómica que falló antes de escribir, o
validación antes de tocar datos). El defecto es `sin-afirmar`: afirmar
«no se guardó» sin saberlo invita a repetir y duplicar un cobro o un
gasto. Los textos propios se escriben claros **en origen**, conservando
la causa accionable («esta compra ya tiene ventas registradas»);
`errorClaro` solo traduce lo técnico (navegador, Dexie, nube).

## Glosario canónico

| Concepto | Texto de superficie | Calificador obligatorio | Nunca |
| --- | --- | --- | --- |
| Lo que no subió a la nube | «Algo de Ventas no subió a la nube» | «Sigue guardado en este teléfono» + si se reintentará solo | fila, cuarentena, rechazado por el servidor, motivo crudo |
| Copia de seguridad | «Copia de seguridad» | «en este teléfono» o «fuera del teléfono» en cada mención | backup, respaldo a secas, AES-256 |
| Costo de lo vendido | «Costo de lo vendido» | — | COGS, FIFO en superficie |
| Diagnóstico de cuentas | comparación nombrada con ambos montos | qué comparación no coincide | códigos internos, nombres de campo |
| Error | qué pasó + si se guardó (solo si se sabe) + qué tocar | contexto de la operación | «Error:» + mensaje técnico, afirmar guardado sin saberlo |

La carpeta real `Documents/backups/` se queda literal, con glosa: es el
nombre que el usuario ve en su teléfono.

**Sin decidir todavía:** «arqueo», «período» y «merma» se quedan como
están hasta preguntarle a Alain si son palabras suyas. No entran en la
lista prohibida del guardarraíl; sí se corrigen tildes («Períodos»,
«Contraseña»). Si se renombran, será con calificador («contar la caja»,
nunca «conteo» a secas, que se funde con contar la mercancía).

## Aviso de datos perdidos

«Tus datos parecen haberse perdido» solo sale con evidencia de que
antes hubo datos (marcador `tiendaProHuboDatos` en localStorage, que se
escribe cuando el arranque ve la tienda con datos). El nombre de la
tienda no es evidencia: el defecto es «Tienda Pro» y un perfil nuevo
avisaba igual. «Descartar» persiste en el marcador; si la tienda vuelve
a tener datos, el descarte se limpia. El borrado total intencional
olvida el marcador. Ver `src/utils/avisoPerdidaDatos.ts`.
