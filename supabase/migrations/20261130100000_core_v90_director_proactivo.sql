-- core_v90 · Director proactivo
-- 1) dir.contexto_externo: lo que el Director no puede leer solo (Google Calendar, Cerebro, Asisma).
--    Lo escribe la tarea programada «Director · Sincronizador» del proyecto de Claude.
-- 2) Horario proactivo en core.parametros['director.proactivo'] (editable).
-- 3) dir.director_tick() cada 15 min: a la hora de cada momento llama a la función director/pulso;
--    entre medio avisa por push las alertas altas nuevas (sin IA).
-- 4) Funciones para el modo proactivo protegidas por el secreto de Vault 'director_secreto'.

create table if not exists dir.contexto_externo (
  clave          text primary key,          -- p. ej. calendario:2026-11-30, cerebro:metas, asisma:pipeline
  fuente         text not null,             -- calendario | cerebro | asisma | otro
  fecha          date,
  contenido      jsonb not null,
  actualizado_en timestamptz not null default now()
);
alter table dir.contexto_externo enable row level security;
revoke all on dir.contexto_externo from anon, authenticated;

insert into core.parametros (clave, valor)
values ('director.proactivo', jsonb_build_object(
  'activo', true,
  'dias', jsonb_build_array(1, 2, 3, 4, 5),
  'momentos', jsonb_build_array(
    jsonb_build_object('clave', 'plan',      'hora', '08:00', 'siempre', true,  'titulo', 'Plan del día'),
    jsonb_build_object('clave', 'pulso_am',  'hora', '11:30', 'siempre', false, 'titulo', 'Pulso de media mañana'),
    jsonb_build_object('clave', 'pulso_pm',  'hora', '15:30', 'siempre', false, 'titulo', 'Pulso de la tarde'),
    jsonb_build_object('clave', 'cierre',    'hora', '18:30', 'siempre', true,  'titulo', 'Cierre del día'),
    jsonb_build_object('clave', 'semana',    'hora', '17:00', 'siempre', true,  'titulo', 'Revisión semanal', 'dias', jsonb_build_array(5))
  ),
  'alertas_altas_push', true
))
on conflict (clave) do nothing;

-- Secreto compartido entre la base y la función director (solo en Vault)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'director_secreto') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'director_secreto', 'Secreto del modo proactivo del Director');
  end if;
end $$;

create or replace function dir.secreto_ok(p text) returns boolean
language sql stable security definer set search_path to '' as $$
  select p is not null and p = (select decrypted_secret from vault.decrypted_secrets where name = 'director_secreto')
$$;

create or replace function dir.como_dueno() returns void
language plpgsql security definer set search_path to '' as $$
declare uid uuid := (select user_id from core.usuarios where rol = 'dueno' and activo order by creado_en limit 1);
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

-- Resumen: agrega el contexto externo reciente
create or replace function public.app_director_resumen()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare sem date := date_trunc('week', (now() at time zone 'America/Santiago'))::date;
        hoy date := (now() at time zone 'America/Santiago')::date;
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  return jsonb_build_object(
    'hoy', hoy,
    'semana', sem,
    'marcador', coalesce((select jsonb_agg(jsonb_build_object('unidad', unidad, 'kpi', kpi, 'meta', meta, 'real', real, 'medida', medida) order by orden, unidad)
                          from dir.marcador where semana = sem), '[]'),
    'alertas', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'unidad', unidad, 'prioridad', prioridad, 'titulo', titulo, 'detalle', left(detalle, 300)) order by creado_en desc)
                          from dir.alertas where estado = 'abierta'), '[]'),
    'pendientes_abiertos', (select count(*) from dir.pendientes where estado in ('pendiente', 'en_curso', 'bloqueado')),
    'pendientes_vencidos', (select count(*) from dir.pendientes where estado in ('pendiente', 'en_curso', 'bloqueado') and fecha_compromiso < hoy),
    'pendientes', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'unidad', unidad, 'area', area, 'titulo', titulo, 'dueno', dueno, 'fecha', fecha_compromiso, 'estado', estado, 'prioridad', prioridad))
                          from (select * from dir.pendientes where estado in ('pendiente', 'en_curso', 'bloqueado')
                                order by prioridad, fecha_compromiso nulls last limit 30) p), '[]'),
    'bitacora', coalesce((select jsonb_agg(jsonb_build_object('fecha', fecha, 'agente', agente, 'unidad', unidad, 'tipo', tipo, 'titulo', titulo))
                          from (select * from dir.bitacora order by creado_en desc limit 15) b), '[]'),
    'asesor_whatsapp', coalesce((select jsonb_agg(to_jsonb(w)) from (select * from dir.v_asesor_wa order by dia desc limit 3) w), '[]'),
    'externo', coalesce((select jsonb_object_agg(clave, jsonb_build_object('fuente', fuente, 'fecha', fecha, 'actualizado', actualizado_en, 'contenido', contenido))
                          from dir.contexto_externo where actualizado_en > now() - interval '3 days'), '{}'),
    'direccion', public.app_dir_dashboard()
  );
end $$;

-- Contexto completo para un momento proactivo (la función director lo pide con el secreto)
create or replace function public.app_director_ctx_proactivo(p_secreto text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare hoy date := (now() at time zone 'America/Santiago')::date;
        r jsonb;
begin
  if not dir.secreto_ok(p_secreto) then raise exception 'No autorizado'; end if;
  perform dir.como_dueno();
  r := jsonb_build_object(
    'resumen', public.app_director_resumen(),
    'agenda_core', public.app_agenda(hoy, hoy + 1),
    'bandeja', (select coalesce(jsonb_agg(x), '[]') from (select x from jsonb_array_elements(public.app_bandeja('todas')) x limit 15) t),
    'cola_blackgps', public.app_director_cola('blackgps', 5),
    'ya_dicho_hoy', coalesce((select jsonb_agg(jsonb_build_object('hora', to_char(creado_en at time zone 'America/Santiago', 'HH24:MI'), 'momento', dispositivo, 'texto', texto) order by id)
                       from dir.director_chat where rol = 'director' and (creado_en at time zone 'America/Santiago')::date = hoy), '[]'),
    'felipe_hoy', coalesce((select jsonb_agg(jsonb_build_object('hora', to_char(creado_en at time zone 'America/Santiago', 'HH24:MI'), 'texto', texto) order by id)
                       from dir.director_chat where rol = 'felipe' and (creado_en at time zone 'America/Santiago')::date = hoy), '[]')
  );
  return r;
end $$;

-- Guarda el mensaje proactivo en la conversación y avisa por push
create or replace function public.app_director_proactivo_guardar(p_secreto text, p_momento text, p_titulo text, p_texto text, p_costo numeric default null)
returns bigint language plpgsql security definer set search_path to '' as $$
declare v bigint; hoy date := (now() at time zone 'America/Santiago')::date;
begin
  if not dir.secreto_ok(p_secreto) then raise exception 'No autorizado'; end if;
  if coalesce(btrim(p_texto), '') = '' then return null; end if;
  insert into dir.director_chat (rol, texto, costo_usd, dispositivo)
  values ('director', left(p_texto, 4000), p_costo, 'proactivo:' || p_momento) returning id into v;
  perform core.push(coalesce(nullif(p_titulo, ''), 'Tu Director'), left(p_texto, 180), '#/director', 'director:' || p_momento || ':' || hoy);
  return v;
end $$;

-- Marca un momento como revisado sin mensaje (para no repetirlo)
create or replace function public.app_director_proactivo_silencio(p_secreto text, p_momento text, p_costo numeric default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not dir.secreto_ok(p_secreto) then raise exception 'No autorizado'; end if;
  insert into core.push_log (clave, titulo) values ('director:' || p_momento || ':' || (now() at time zone 'America/Santiago')::date, 'silencio')
  on conflict (clave) do nothing;
end $$;

revoke all on function public.app_director_ctx_proactivo(text), public.app_director_proactivo_guardar(text, text, text, text, numeric),
  public.app_director_proactivo_silencio(text, text, numeric) from public;
grant execute on function public.app_director_ctx_proactivo(text), public.app_director_proactivo_guardar(text, text, text, text, numeric),
  public.app_director_proactivo_silencio(text, text, numeric) to anon, authenticated;

-- Reloj del Director: cada 15 minutos
create or replace function dir.director_tick()
returns void language plpgsql security definer set search_path to '' as $$
declare cfg jsonb := (select valor from core.parametros where clave = 'director.proactivo');
        ahora timestamp := now() at time zone 'America/Santiago';
        hoy date := ahora::date;
        dow int := extract(isodow from ahora)::int;
        m jsonb; h time; dias jsonb; v_clave text; a record;
        anon text := 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR2anB3d3ducGNoZWNvbGNzbnhwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk0OTQyMDYsImV4cCI6MjA5NTA3MDIwNn0.gfWj_wTqv8rb07nlp6jhp4q1LzZfWypEC2SAVrPyGgY';
begin
  if cfg is null or not coalesce((cfg->>'activo')::boolean, false) then return; end if;

  -- Momentos programados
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

  -- Alertas altas nuevas: aviso inmediato (sin IA), entre 07:30 y 21:30
  if coalesce((cfg->>'alertas_altas_push')::boolean, true) and ahora::time between '07:30' and '21:30' then
    for a in select id, titulo, unidad from dir.alertas where estado = 'abierta' and prioridad = 'alta' and creado_en > now() - interval '1 day' loop
      perform core.push('Alerta alta · ' || coalesce(a.unidad, 'grupo'), a.titulo, '#/directorio?t=alertas', 'dir-alerta:' || a.id);
    end loop;
  end if;
exception when others then
  raise warning 'dir.director_tick: %', sqlerrm;
end $$;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'director_tick') then perform cron.unschedule('director_tick'); end if;
  perform cron.schedule('director_tick', '*/15 * * * *', 'select dir.director_tick()');
end $$;

insert into dir.rutinas (area, agente, nombre, cuando, entrega, estado, necesita_pc)
values ('direccion', 'director', 'Director proactivo en Core', 'Lun–vie 08:00, 11:30, 15:30, 18:30; viernes 17:00 revisión semanal',
        'Mensaje en Dirección → Director y aviso push al teléfono; los pulsos solo si hay algo que hacer', 'activa', false)
on conflict (nombre) do update set cuando = excluded.cuando, entrega = excluded.entrega, estado = 'activa';
