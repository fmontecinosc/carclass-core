-- core_v114 · CallHub siempre al día con el embudo de Core (Felipe, 18-dic-2026)
-- Antes: Core solo enviaba el lead al CallHub al crearse (core_v111). Lo que pasaba
-- después en Core (llamada registrada en la ficha, reunión agendada, cambio de etapa,
-- cierre) no llegaba, y el CallHub volvía a poner en la cola a leads ya gestionados
-- (caso Transportes Sepúlveda, 18-dic).
-- Ahora: cada actividad nueva de una oportunidad BlackGPS (fuera del CallHub) y cada
-- cambio de etapa, estado o próxima acción se envía a callhub_core_novedad
-- (proyecto jacsosgucokqwmwqqjij), que la agrega al historial de esa empresa y ajusta
-- estado, última nota y próxima fecha. Lo que nace en el CallHub no se devuelve.

create or replace function core.callhub_novedad_json(p_opp uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'coreOppId', o.id,
    'etapa', o.etapa,
    'estado', o.estado,
    'proximaAccion', o.proxima_accion,
    'proximaFecha', o.proxima_fecha::text,
    'motivo', o.motivo_perdida,
    'actividades', coalesce((
      select jsonb_agg(x.j order by x.fecha)
      from (
        select a.fecha, jsonb_build_object(
          'id', a.id,
          'tipo', a.tipo,
          'resultado', a.resultado,
          'nota', left(a.nota, 1500),
          'fecha', (a.fecha at time zone 'America/Santiago')::date::text,
          'ts', to_char(a.fecha at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'autor', a.autor) j
        from crm.actividades a
        where a.oportunidad_id = o.id
          and a.tipo in ('llamada', 'nota', 'correo', 'reunion', 'whatsapp')
          and coalesce(a.nota, '') <> ''
          and a.nota not like '%[callhub:%'
          -- los mensajes sueltos de WhatsApp no: solo los resúmenes
          and not (a.tipo = 'whatsapp' and coalesce(a.resultado, '') in ('entrante', 'saliente'))
        order by a.fecha desc
        limit 40) x), '[]'::jsonb)))
  from crm.oportunidades o
  where o.id = p_opp and o.unidad = 'blackgps'
$$;

create or replace function core.callhub_novedad_enviar(p_opp uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_tok text; v_p jsonb; v_id bigint; v_data jsonb;
begin
  v_data := core.callhub_novedad_json(p_opp);
  if v_data is null then return null; end if;
  select valor into v_p from core.parametros where clave = 'callhub.ingesta';
  select decrypted_secret into v_tok from vault.decrypted_secrets where name = 'callhub_ingesta_token';
  if v_p is null or v_tok is null then return null; end if;
  select net.http_post(
    url := coalesce(v_p->>'url_novedad', replace(v_p->>'url', 'callhub_ingest_lead', 'callhub_core_novedad')),
    body := jsonb_build_object('p_token', v_tok, 'p_data', v_data),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', v_p->>'apikey', 'Authorization', 'Bearer ' || (v_p->>'apikey')),
    timeout_milliseconds := 10000) into v_id;
  return v_id;
exception when others then
  raise warning 'core.callhub_novedad_enviar: %', sqlerrm;
  return null;
end $$;

-- Actividad nueva en una oportunidad BlackGPS, registrada fuera del CallHub
create or replace function crm.t_callhub_novedad_act()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.oportunidad_id is not null
     and coalesce(new.nota, '') not like '%[callhub:%'
     and exists (select 1 from crm.oportunidades o where o.id = new.oportunidad_id and o.unidad = 'blackgps') then
    perform core.callhub_novedad_enviar(new.oportunidad_id);
  end if;
  return null;
end $$;

drop trigger if exists callhub_novedad_act on crm.actividades;
create constraint trigger callhub_novedad_act
  after insert on crm.actividades
  deferrable initially deferred
  for each row
  when (new.tipo in ('llamada', 'nota', 'correo', 'reunion', 'whatsapp'))
  execute function crm.t_callhub_novedad_act();

-- Cambio de etapa, estado o próxima acción hecho en Core
create or replace function crm.t_callhub_novedad_opp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Si el cambio lo provocó una gestión del CallHub (app_bgps_callhub_gestion), el CallHub ya lo sabe.
  if exists (select 1 from crm.actividades a
             where a.oportunidad_id = new.id and a.fecha = now() and a.nota like '%[callhub:%') then
    return null;
  end if;
  perform core.callhub_novedad_enviar(new.id);
  return null;
end $$;

drop trigger if exists callhub_novedad_opp on crm.oportunidades;
create constraint trigger callhub_novedad_opp
  after update of etapa, estado, proxima_accion, proxima_fecha on crm.oportunidades
  deferrable initially deferred
  for each row
  when (new.unidad = 'blackgps' and (
        old.etapa is distinct from new.etapa or old.estado is distinct from new.estado
     or old.proxima_accion is distinct from new.proxima_accion or old.proxima_fecha is distinct from new.proxima_fecha))
  execute function crm.t_callhub_novedad_opp();

revoke all on function core.callhub_novedad_json(uuid) from public, anon, authenticated;
revoke all on function core.callhub_novedad_enviar(uuid) from public, anon, authenticated;
