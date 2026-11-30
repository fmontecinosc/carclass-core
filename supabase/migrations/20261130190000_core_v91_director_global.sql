-- core_v91 · Director global en Core
-- El historial entrega el origen de cada mensaje (para marcar plan, pulsos y cierre en la conversación)
-- y el reloj limita los avisos push de alertas altas a 4 por día para no saturar.

create or replace function public.app_director_historial(p_limite int default 40)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'en', creado_en, 'rol', rol, 'texto', texto, 'herramientas', herramientas, 'origen', dispositivo) order by id)
    from (select * from dir.director_chat order by id desc limit greatest(1, least(coalesce(p_limite, 40), 200))) x
  ), '[]'::jsonb);
end $$;

create or replace function dir.director_tick()
returns void language plpgsql security definer set search_path to '' as $$
declare cfg jsonb := (select valor from core.parametros where clave = 'director.proactivo');
        ahora timestamp := now() at time zone 'America/Santiago';
        hoy date := ahora::date;
        dow int := extract(isodow from ahora)::int;
        m jsonb; h time; dias jsonb; v_clave text; a record; enviados int;
        tope int := coalesce((cfg->>'alertas_altas_max_dia')::int, 4);
        anon text := 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR2anB3d3ducGNoZWNvbGNzbnhwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk0OTQyMDYsImV4cCI6MjA5NTA3MDIwNn0.gfWj_wTqv8rb07nlp6jhp4q1LzZfWypEC2SAVrPyGgY';
begin
  if cfg is null or not coalesce((cfg->>'activo')::boolean, false) then return; end if;
  for m in select * from jsonb_array_elements(cfg->'momentos') loop
    dias := coalesce(m->'dias', cfg->'dias');
    continue when not (dias @> to_jsonb(dow));
    h := (m->>'hora')::time;
    continue when not (ahora::time >= h and ahora::time < h + interval '15 minutes');
    v_clave := 'director:' || (m->>'clave') || ':' || hoy;
    continue when exists (select 1 from core.push_log where core.push_log.clave = v_clave)
               or exists (select 1 from dir.director_chat where dispositivo = 'proactivo:' || (m->>'clave') and (creado_en at time zone 'America/Santiago')::date = hoy);
    perform net.http_post(
      url := 'https://tvjpwwwnpchecolcsnxp.supabase.co/functions/v1/director/pulso',
      body := jsonb_build_object('momento', m->>'clave', 'titulo', m->>'titulo', 'siempre', coalesce((m->>'siempre')::boolean, false),
                                 'secreto', (select decrypted_secret from vault.decrypted_secrets where name = 'director_secreto')),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon),
      timeout_milliseconds := 120000);
  end loop;
  if coalesce((cfg->>'alertas_altas_push')::boolean, true) and ahora::time between '07:30' and '21:30' then
    select count(*) into enviados from dir.alertas x
      where x.prioridad = 'alta' and (x.creado_en at time zone 'America/Santiago')::date = hoy
        and exists (select 1 from core.push_log l where l.clave = 'dir-alerta:' || x.id);
    for a in select id, titulo, unidad from dir.alertas
             where estado = 'abierta' and prioridad = 'alta' and creado_en > now() - interval '1 day'
               and not exists (select 1 from core.push_log l where l.clave = 'dir-alerta:' || dir.alertas.id)
             order by creado_en loop
      exit when enviados >= tope;
      perform core.push('Alerta alta · ' || coalesce(a.unidad, 'grupo'), a.titulo, '#/directorio?t=alertas', 'dir-alerta:' || a.id);
      enviados := enviados + 1;
    end loop;
  end if;
exception when others then
  raise warning 'dir.director_tick: %', sqlerrm;
end $$;

update core.parametros set valor = valor || jsonb_build_object('alertas_altas_max_dia', 4)
where clave = 'director.proactivo' and not (valor ? 'alertas_altas_max_dia');
