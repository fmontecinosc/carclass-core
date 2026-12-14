-- core_v111 · Leads BlackGPS entran solos al CallHub y el CallHub escribe en la ficha del lead (Felipe 14-dic).
-- Core → CallHub: al crearse una oportunidad BlackGPS entrante (Meta, web, WhatsApp, referido…), pg_net llama a
--   callhub_ingest_lead en el proyecto CallHub (jacsosgucokqwmwqqjij). Token en Vault: 'callhub_ingesta_token'.
-- CallHub → Core: app_bgps_callhub_gestion registra cada llamada en la bitácora del lead y su próxima acción.

insert into core.parametros (clave, valor, notas)
values ('callhub.ingesta',
  jsonb_build_object(
    'url', 'https://jacsosgucokqwmwqqjij.supabase.co/rest/v1/rpc/callhub_ingest_lead',
    'apikey', 'sb_publishable_VnKb1ZyyP2Yk0DxTYCNSwA_gc1hVDrg',
    'excluir_origen', jsonb_build_array('claude', 'prospeccion_blackgps', 'asisma'),
    'excluir_origen_like', jsonb_build_array('Llamar/CallHub%', '%cargado en Llamar%', 'Carga masiva%', '%cartera del distribuidor%', 'Cartera BlackGPS%'),
    'excluir_canal', jsonb_build_array('gpt')),
  'Leads BlackGPS entrantes que Core envía al CallHub (core_v111). La clave publicable es pública; el token va en Vault.')
on conflict (clave) do update set valor = excluded.valor, notas = excluded.notas;

-- ¿Esta oportunidad es un lead entrante que debe ir al CallHub?
create or replace function core.callhub_es_lead(p_opp uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  with p as (select valor v from core.parametros where clave = 'callhub.ingesta')
  select coalesce((
    select o.unidad = 'blackgps' and o.estado = 'abierta'
       and not (coalesce(o.origen, '') in (select jsonb_array_elements_text(p.v->'excluir_origen')))
       and not exists (select 1 from jsonb_array_elements_text(p.v->'excluir_origen_like') l where coalesce(o.origen, '') ilike l)
       and not (coalesce(o.canal, '') in (select jsonb_array_elements_text(p.v->'excluir_canal')))
       and coalesce(e.nombre, '') not ilike '<test lead%'
    from crm.oportunidades o left join crm.empresas e on e.id = o.empresa_id, p
    where o.id = p_opp), false)
$$;

-- Ficha del CallHub armada desde Core.
create or replace function core.callhub_lead_json(p_opp uuid)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', 'core-' || left(o.id::text, 8),
    'name', coalesce(nullif(e.nombre, ''), c.nombre, 'Lead ' || to_char(o.creado_en, 'DD-MM')),
    'razonSocial', nullif(e.nombre, ''),
    'rut', e.rut,
    'coreOppId', o.id,
    'coreEmpresaId', e.id,
    'sector', coalesce(e.rubro, 'Por confirmar'),
    'location', coalesce(e.comuna, e.region, 'Por confirmar'),
    'fleet', case when e.tamano_flota is not null then e.tamano_flota::text end,
    'url', nullif(e.web, ''),
    'urlFuente', case when nullif(e.web, '') is not null then 'Core' end,
    'contacts', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'name', coalesce(c.nombre, 'Por identificar'),
        'role', replace(coalesce(c.cargo, ''), '_', ' '),
        'phone', coalesce(c.telefono, e.telefono),
        'email', coalesce(c.email, e.email),
        'source', 'Core · lead ' || coalesce(o.canal, 'entrante'),
        'confirmed', true))),
    'description', 'Lead entrante (' || coalesce(o.canal, 's/canal') || ')' || coalesce(' · ' || o.campana, '') || '.',
    'notes', (select string_agg(a.nota, E'\n' order by a.fecha) from crm.actividades a
              where a.oportunidad_id = o.id and a.tipo in ('nota', 'llamada', 'whatsapp', 'correo')),
    'goal', 'Calificar en la llamada: rubro, cuántos vehículos y de qué tipo, qué GPS usa hoy y agendar reunión de 20 minutos.',
    'source', 'Core · ' || coalesce(o.origen, o.canal, 'lead entrante'),
    'tags', jsonb_build_array('lead-entrante', coalesce(o.canal, 'core'), to_char(o.creado_en at time zone 'America/Santiago', 'DD-MM')),
    'bucket', 'lead',
    'status', 'Pendiente',
    'stage', 'Prospecto',
    'readiness', 'Llamada prioritaria',
    'priority', 'Alta',
    'owner', 'Felipe',
    'assigned', 'Felipe',
    'dataQuality', 'Lead entrante Core',
    'nextDate', coalesce(o.proxima_fecha, (now() at time zone 'America/Santiago')::date)::text,
    'createdAt', o.creado_en
  ))
  from crm.oportunidades o
  left join crm.empresas e on e.id = o.empresa_id
  left join crm.contactos c on c.id = coalesce(o.contacto_id,
      (select c2.id from crm.contactos c2 where c2.empresa_id = o.empresa_id order by c2.creado_en limit 1))
  where o.id = p_opp
$$;

-- Envía el lead al CallHub (asíncrono, pg_net). Devuelve el id de la petición o null si no corresponde.
create or replace function core.callhub_enviar(p_opp uuid, p_forzar boolean default false)
returns bigint
language plpgsql
security definer
set search_path to ''
as $$
declare v_tok text; v_p jsonb; v_id bigint;
begin
  if not p_forzar and not core.callhub_es_lead(p_opp) then return null; end if;
  select valor into v_p from core.parametros where clave = 'callhub.ingesta';
  select decrypted_secret into v_tok from vault.decrypted_secrets where name = 'callhub_ingesta_token';
  if v_p is null or v_tok is null then return null; end if;
  select net.http_post(
    url := v_p->>'url',
    body := jsonb_build_object('p_token', v_tok, 'p_company', core.callhub_lead_json(p_opp)),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', v_p->>'apikey', 'Authorization', 'Bearer ' || (v_p->>'apikey')),
    timeout_milliseconds := 10000) into v_id;
  return v_id;
exception when others then
  raise warning 'core.callhub_enviar: %', sqlerrm;
  return null;
end $$;
revoke all on function core.callhub_enviar(uuid, boolean) from public, anon, authenticated;

-- Al terminar la transacción que crea el lead (ya con empresa, contacto y notas), se envía.
create or replace function crm.t_callhub_lead()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform core.callhub_enviar(new.id);
  return null;
end $$;

drop trigger if exists callhub_lead on crm.oportunidades;
create constraint trigger callhub_lead
  after insert on crm.oportunidades
  deferrable initially deferred
  for each row when (new.unidad = 'blackgps')
  execute function crm.t_callhub_lead();

-- CallHub → ficha del lead en Core: bitácora, próxima acción y etapa (nunca retrocede ni cierra sola).
create or replace function public.app_bgps_callhub_gestion(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_opp crm.oportunidades%rowtype;
  v_res text := coalesce(nullif(p->>'resultado', ''), 'Gestión');
  v_kind text := coalesce(p->>'kind', '');
  v_et text[];
  v_dest text;
  v_acc text := nullif(p->>'proxima_accion', '');
  v_fecha date := nullif(p->>'proxima_fecha', '')::date;
  v_hora text := nullif(p->>'hora', '');
  v_act uuid;
begin
  perform core.exigir_usuario();
  select * into v_opp from crm.oportunidades where id = (p->>'oportunidad_id')::uuid;
  if v_opp.id is null then raise exception 'Oportunidad no encontrada'; end if;
  if not core.puede(v_opp.unidad) then raise exception 'Sin permiso'; end if;

  -- Una gestión no se registra dos veces (id de la llamada del CallHub).
  if p->>'call_id' is not null and exists (
      select 1 from crm.actividades where oportunidad_id = v_opp.id and nota like '%[callhub:' || (p->>'call_id') || ']%') then
    return jsonb_build_object('ok', true, 'duplicada', true);
  end if;

  insert into crm.actividades (oportunidad_id, empresa_id, tipo, resultado, nota, fecha, autor)
  values (v_opp.id, v_opp.empresa_id,
          case when coalesce(p->>'canal', '') in ('correo', 'linkedin') then 'correo' else 'llamada' end,
          v_res,
          concat_ws(' · ', v_res, nullif(p->>'interlocutor', ''), nullif(p->>'nota', ''),
                    case when v_fecha is not null then 'Próximo: ' || to_char(v_fecha, 'DD-MM') || coalesce(' ' || v_hora, '') end)
            || ' [callhub:' || coalesce(p->>'call_id', gen_random_uuid()::text) || ']',
          now(), core.autor())
  returning id into v_act;

  if v_opp.estado = 'abierta' then
    v_et := core.etapas('blackgps');
    v_dest := case
      when v_kind in ('meet', 'int') then 'reunion_por_agendar'
      when v_kind in ('nc', 'later', 'mail', 'bad', 'no', 'del') then 'en_prospeccion'
      else null end;
    if v_kind in ('no', 'del') then
      v_acc := 'Confirmar cierre como perdida (CallHub: ' || v_res || coalesce(', ' || nullif(p->>'motivo', ''), '') || ')';
      v_fecha := (now() at time zone 'America/Santiago')::date;
    elsif v_kind = 'meet' then
      v_acc := coalesce(v_acc, 'Reunión agendada') ;
    end if;
    update crm.oportunidades set
      etapa = case when v_dest is not null and array_position(v_et, v_dest) > coalesce(array_position(v_et, etapa), 0) then v_dest else etapa end,
      proxima_accion = coalesce(case when v_hora is not null and v_acc is not null then v_acc || ' (' || v_hora || ')' else v_acc end, proxima_accion,
                                'Seguimiento CallHub'),
      proxima_fecha = coalesce(v_fecha, proxima_fecha, (now() at time zone 'America/Santiago')::date),
      primera_respuesta_en = coalesce(primera_respuesta_en, case when v_kind <> '' then now() end)
    where id = v_opp.id;
  end if;

  return jsonb_build_object('ok', true, 'actividad_id', v_act);
end $$;
revoke all on function public.app_bgps_callhub_gestion(jsonb) from public, anon;
grant execute on function public.app_bgps_callhub_gestion(jsonb) to authenticated;
