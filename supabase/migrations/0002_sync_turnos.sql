-- Turnos en la nube (2026-11-28): la tabla `turnos` (cuadre por turno,
-- DB v12) viaja como las demás tablas sincronizables. La migración 0001
-- limitaba `tabla` a 15 valores con una restricción CHECK; se amplía la
-- lista a 16. No toca datos: solo cambia la restricción.
-- Se puede ejecutar varias veces sin romper nada.

alter table public.sync_registros drop constraint if exists sync_registros_tabla_chk;
alter table public.sync_registros add constraint sync_registros_tabla_chk check (
  tabla = any (array[
    'productos', 'lotes', 'ventas', 'compras', 'ajustes', 'arqueos', 'movCaja',
    'cierres', 'capital', 'retiros', 'socios', 'distribuciones', 'gastos',
    'pasivos', 'auditorias', 'turnos'
  ])
);

notify pgrst, 'reload schema';
