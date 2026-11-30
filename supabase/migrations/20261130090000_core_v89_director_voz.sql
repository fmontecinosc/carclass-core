-- core_v89 · Director por voz dentro de Core
-- Memoria de la conversación con el Director (compartida entre teléfono, tablet y computador)
-- y funciones que usa la Edge Function «director» con el token de Felipe (todas exigen core.es_dueno()).

create table if not exists dir.director_chat (
  id          bigserial primary key,
  creado_en   timestamptz not null default now(),
  rol         text not null check (rol in ('felipe', 'director')),
  texto       text not null,
  herramientas jsonb,
  costo_usd   numeric(10, 5),
  dispositivo text
);
create index if not exists director_chat_creado_idx on dir.director_chat (creado_en desc);
alter table dir.director_chat enable row level security;
revoke all on dir.director_chat from anon, authenticated;

-- Historial (más antiguo primero)
create or replace function public.app_director_historial(p_limite int default 40)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'en', creado_en, 'rol', rol, 'texto', texto, 'herramientas', herramientas) order by id)
    from (select * from dir.director_chat order by id desc limit greatest(1, least(coalesce(p_limite, 40), 200))) x
  ), '[]'::jsonb);
end $$;

create or replace function public.app_director_guardar(p_rol text, p_texto text, p_herr jsonb default null, p_costo numeric default null, p_dispositivo text default null)
returns bigint language plpgsql security definer set search_path to '' as $$
declare v bigint;
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  if coalesce(btrim(p_texto), '') = '' then return null; end if;
  insert into dir.director_chat (rol, texto, herramientas, costo_usd, dispositivo)
  values (p_rol, left(p_texto, 8000), p_herr, p_costo, left(p_dispositivo, 40)) returning id into v;
  return v;
end $$;

create or replace function public.app_director_borrar_historial()
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  delete from dir.director_chat;
end $$;

-- Resumen compacto para el Director (lo que necesita para hablar, sin el tablero completo)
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
    'direccion', public.app_dir_dashboard()
  );
end $$;

-- Pendientes con filtros (para buscar uno por nombre antes de cerrarlo)
create or replace function public.app_director_pendientes(p_texto text default null, p_unidad text default null, p_dueno text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'unidad', unidad, 'area', area, 'titulo', titulo, 'detalle', left(detalle, 200), 'dueno', dueno, 'fecha', fecha_compromiso, 'estado', estado, 'prioridad', prioridad))
    from (select * from dir.pendientes
          where estado in ('pendiente', 'en_curso', 'bloqueado')
            and (p_texto is null or titulo ilike '%' || p_texto || '%' or detalle ilike '%' || p_texto || '%')
            and (p_unidad is null or unidad = p_unidad)
            and (p_dueno is null or dueno = lower(p_dueno))
          order by prioridad, fecha_compromiso nulls last limit 40) p), '[]');
end $$;

-- Cola de llamadas del día (envuelve core.api_cola)
create or replace function public.app_director_cola(p_unidad text default 'blackgps', p_limite int default 15)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  return core.api_cola(coalesce(p_unidad, 'blackgps'), least(coalesce(p_limite, 15), 40));
end $$;

-- Registro del Director en la bitácora
create or replace function public.app_director_anotar(p_unidad text, p_tipo text, p_titulo text, p_detalle text default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v uuid;
begin
  if not core.es_dueno() then raise exception 'El Director es solo para el dueño'; end if;
  if coalesce(btrim(p_titulo), '') = '' then raise exception 'Falta el título'; end if;
  insert into dir.bitacora (agente, unidad, tipo, titulo, detalle, fuente)
  values ('director', nullif(p_unidad, ''), coalesce(nullif(p_tipo, ''), 'nota'), left(btrim(p_titulo), 140), nullif(btrim(p_detalle), ''), 'Director · voz en Core')
  returning id into v;
  return v;
end $$;

grant execute on function public.app_director_historial(int), public.app_director_guardar(text, text, jsonb, numeric, text),
  public.app_director_borrar_historial(), public.app_director_resumen(), public.app_director_pendientes(text, text, text),
  public.app_director_cola(text, int), public.app_director_anotar(text, text, text, text) to authenticated;
revoke execute on function public.app_director_historial(int), public.app_director_guardar(text, text, jsonb, numeric, text),
  public.app_director_borrar_historial(), public.app_director_resumen(), public.app_director_pendientes(text, text, text),
  public.app_director_cola(text, int), public.app_director_anotar(text, text, text, text) from anon;
