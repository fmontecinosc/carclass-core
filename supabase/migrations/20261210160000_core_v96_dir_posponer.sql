-- core_v96 · Directorio: posponer pendientes con un clic (Felipe 10-dic)
-- Mañana = siguiente día hábil; +3 días = hoy + 3 (si cae en fin de semana, pasa al lunes).
create or replace function public.app_dir_pendiente_posponer(p_id uuid, p_dias int)
returns date language plpgsql security definer set search_path = '' as $$
declare f date; t text; u text;
begin
  if not core.es_dueno() then raise exception 'El Directorio es solo para el dueño'; end if;
  if p_dias not in (1, 3) then raise exception 'Solo se pospone 1 o 3 días'; end if;
  f := (now() at time zone 'America/Santiago')::date + p_dias;
  if extract(isodow from f) = 6 then f := f + 2; elsif extract(isodow from f) = 7 then f := f + 1; end if;
  update dir.pendientes set fecha_compromiso = f, estado = case when estado in ('hecho','descartado') then 'pendiente' else estado end
   where id = p_id returning titulo, unidad into t, u;
  if t is null then raise exception 'El pendiente no existe'; end if;
  insert into dir.bitacora (agente, unidad, tipo, titulo, fuente)
  values ('felipe', u, 'nota', 'Pendiente pospuesto al ' || to_char(f, 'DD-MM') || ': ' || t, 'App Core · Directorio');
  return f;
end $$;
revoke all on function public.app_dir_pendiente_posponer(uuid, int) from public, anon;
grant execute on function public.app_dir_pendiente_posponer(uuid, int) to authenticated;
