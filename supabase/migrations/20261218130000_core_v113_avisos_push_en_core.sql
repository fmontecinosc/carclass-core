-- core_v113 (Felipe 18-dic): los push que manda Core (seguimientos con hora, plan y cierre del Director, alertas altas)
-- llegaban al teléfono y al PC pero no quedaban en la campana de Core: cargarAvisos() solo leía bandeja, tareas,
-- cotizaciones y conversaciones. Ahora core.push guarda cuerpo y enlace en core.push_log y la app los lee con
-- app_push_recientes(). Sin delete, drop ni revoke.

alter table core.push_log add column if not exists cuerpo text;
alter table core.push_log add column if not exists href text;

create or replace function core.push(p_titulo text, p_cuerpo text, p_href text default '#/bandeja'::text, p_clave text default null::text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_secreto text;
begin
  if coalesce(current_setting('core.sin_push', true), '') = '1' then return; end if;
  if not exists (select 1 from core.push_suscripciones where activa) then return; end if;
  if p_clave is not null then
    insert into core.push_log (clave, titulo, cuerpo, href) values (p_clave, p_titulo, left(p_cuerpo, 500), p_href) on conflict (clave) do nothing;
    if not found then return; end if;
  end if;
  select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'push_secreto';
  perform net.http_post(
    url := 'https://tvjpwwwnpchecolcsnxp.supabase.co/functions/v1/core-push',
    body := jsonb_build_object('title', p_titulo, 'body', p_cuerpo, 'href', p_href, 'tag', coalesce(p_clave, gen_random_uuid()::text)),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secreto),
    timeout_milliseconds := 10000);
exception when others then
  raise warning 'core.push: %', sqlerrm;
end $function$;

-- Push de los últimos 3 días que no tienen ya su propio aviso en la app (leads, SLA y traspasos sí lo tienen).
-- Los seguimientos (rec:) toman cuerpo, enlace y unidad de core.recordatorios, así también salen los enviados antes de v113.
create or replace function public.app_push_recientes()
 returns jsonb
 language sql
 security definer
 set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'clave', l.clave,
      'tipo', case when l.clave like 'rec:%' then 'seguimiento' when l.clave like 'dir-alerta:%' then 'alerta' else 'director' end,
      'titulo', l.titulo,
      'cuerpo', coalesce(l.cuerpo, r.cuerpo),
      'href', coalesce(l.href, r.href, case when l.clave like 'dir-alerta:%' then '#/directorio?t=alertas' when l.clave like 'director:%' then '#/director' end),
      'unidad', r.unidad,
      'enviado_en', l.enviado_en) order by l.enviado_en desc), '[]'::jsonb)
  from core.push_log l
  left join core.recordatorios r on l.clave = 'rec:' || r.clave
  where core.es_dueno()
    and l.enviado_en > now() - interval '3 days'
    and (l.clave like 'rec:%' or l.clave like 'director:%' or l.clave like 'dir-alerta:%')
    and l.titulo <> 'sin push';
$function$;

revoke all on function public.app_push_recientes() from public, anon;
grant execute on function public.app_push_recientes() to authenticated;
