-- CallHub (jacsosgucokqwmwqqjij) · novedades desde Core (18-dic-2026, Felipe)
-- Core llama a esta función cada vez que una oportunidad BlackGPS que ya está en
-- el CallHub cambia (actividad nueva fuera del CallHub, etapa, estado o próxima acción).
-- Idempotente: cada actividad de Core entra una sola vez como gestión 'core-<uuid>'.
-- No crea empresas: eso lo hace callhub_ingest_lead.

create or replace function public.callhub_core_novedad(p_token text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_owner uuid;
  v_payload jsonb;
  v_companies jsonb;
  v_calls jsonb;
  v_opp text := p_data->>'coreOppId';
  v_idx int;
  v_c jsonb;
  v_orig jsonb;
  v_a jsonb;
  v_res text;
  v_st text;
  v_fecha text;
  v_nuevas int := 0;
  v_ult_nota text;
  v_ult_ts text;
  v_ult_st text;
  v_last_call text;
  v_last_contact text;
  v_estado text := p_data->>'estado';
  v_etapa text := p_data->>'etapa';
  v_pf text := nullif(p_data->>'proximaFecha', '');
  v_version bigint;
  v_avanzado constant text[] := array['Reunión agendada','Propuesta enviada','Negociación','Evaluación técnica','Cierre acordado','Cliente activo','Ganado','Revisar CRM'];
begin
  select valor into v_hash from callhub_private.config where clave = 'ingesta_token_sha256';
  if v_hash is null or p_token is null
     or encode(extensions.digest(p_token, 'sha256'), 'hex') <> v_hash then
    raise exception 'callhub_token_invalido' using errcode = '28000';
  end if;
  if v_opp is null then
    raise exception 'callhub_novedad_invalida' using errcode = '22023';
  end if;

  select owner_id, payload into v_owner, v_payload
  from public.callhub_workspaces
  where owner_id = (select valor::uuid from callhub_private.config where clave = 'owner_id')
  for update;
  if v_owner is null then
    raise exception 'callhub_sin_base' using errcode = 'P0002';
  end if;
  v_companies := coalesce(v_payload->'companies', '[]'::jsonb);
  v_calls := coalesce(v_payload->'calls', '[]'::jsonb);

  select (o - 1)::int, x into v_idx, v_c
  from jsonb_array_elements(v_companies) with ordinality t(x, o)
  where x->>'coreOppId' = v_opp
  limit 1;
  if v_idx is null then
    return jsonb_build_object('ok', true, 'accion', 'sin_empresa');
  end if;
  v_orig := v_c;

  -- Última gestión hecha en el propio CallHub (para no pisar una nota más nueva).
  select max(coalesce(k->>'createdAt', k->>'date')) into v_last_call
  from jsonb_array_elements(v_calls) k
  where k->>'companyId' = v_c->>'id' and coalesce(k->>'channel', '') <> 'core';

  for v_a in select * from jsonb_array_elements(coalesce(p_data->'actividades', '[]'::jsonb)) loop
    continue when exists (select 1 from jsonb_array_elements(v_calls) k where k->>'id' = 'core-' || (v_a->>'id'));
    v_fecha := v_a->>'fecha';
    -- Una llamada que ya está registrada ese día en el CallHub es la misma gestión (la copió una rutina).
    continue when v_a->>'tipo' = 'llamada' and exists (
      select 1 from jsonb_array_elements(v_calls) k
      where k->>'companyId' = v_c->>'id' and k->>'date' = v_fecha and coalesce(k->>'channel', '') <> 'core');

    v_res := lower(replace(coalesce(v_a->>'resultado', ''), '_', ' '));
    v_st := case
      when v_res like 'reuni%agend%' then 'Reunión agendada'
      when v_res in ('no contesta', 'no respondio', 'no respondió', 'sin respuesta') then 'No respondió'
      when v_a->>'tipo' = 'reunion' then 'Reunión realizada'
      when v_res like 'cotiza%' then 'Cotización enviada'
      when v_res like '%cierre%' or v_res like 'ganad%' then 'Cierre'
      when v_res like 'sin inter%' or v_res like 'perdid%' or v_res like 'descart%' then 'Sin interés'
      when v_a->>'tipo' = 'llamada' then 'Llamada'
      when v_a->>'tipo' = 'correo' then 'Correo'
      when v_a->>'tipo' = 'whatsapp' then 'WhatsApp'
      else 'Nota' end;

    v_calls := v_calls || jsonb_build_array(jsonb_build_object(
      'id', 'core-' || (v_a->>'id'),
      'companyId', v_c->>'id',
      'date', v_fecha,
      -- «Core · …» para que no sume en los medidores de llamadas y reuniones del día del CallHub.
      'status', 'Core · ' || v_st,
      'channel', 'core',
      'interlocutor', '',
      'phone', '',
      'notes', coalesce(v_a->>'nota', ''),
      'reason', '',
      'nextAction', '',
      'nextDate', '',
      'source', 'Core · ' || coalesce(v_a->>'autor', ''),
      'createdAt', v_a->>'ts',
      'coreSynced', true));
    v_nuevas := v_nuevas + 1;

    if v_ult_ts is null or v_a->>'ts' > v_ult_ts then
      v_ult_ts := v_a->>'ts'; v_ult_nota := v_a->>'nota'; v_ult_st := v_st;
    end if;
    if v_a->>'tipo' in ('llamada', 'reunion', 'whatsapp', 'correo') and v_st <> 'No respondió'
       and (v_last_contact is null or v_fecha > v_last_contact) then
      v_last_contact := v_fecha;
    end if;
  end loop;

  -- Ficha de la empresa
  v_c := v_c || jsonb_build_object('coreSync', jsonb_strip_nulls(jsonb_build_object(
    'etapa', v_etapa, 'estado', v_estado, 'proximaAccion', p_data->>'proximaAccion',
    'proximaFecha', v_pf)));
  if v_ult_nota is not null and (v_last_call is null or v_ult_ts > v_last_call) then
    v_c := v_c || jsonb_build_object('notes', 'Core: ' || v_ult_nota);
  end if;
  if v_last_contact is not null and coalesce(v_c->>'lastCallDate', '') < v_last_contact then
    v_c := v_c || jsonb_build_object('lastCallDate', v_last_contact);
  end if;

  if v_estado = 'ganada' then
    v_c := v_c || jsonb_build_object('status', 'Cliente activo', 'stage', 'Cliente');
  elsif v_estado in ('perdida', 'descartada') then
    v_c := v_c || jsonb_build_object('status', 'Sin interés', 'stage', 'Descartado',
      'tags', (select jsonb_agg(distinct t) from jsonb_array_elements_text(coalesce(v_c->'tags', '[]'::jsonb) || '["descartada-en-core"]'::jsonb) t));
  elsif v_estado = 'abierta' then
    if v_etapa in ('en_asisma', 'onboarding') then
      v_c := v_c || jsonb_build_object('status', 'Revisar CRM', 'stage', 'Asisma');
    elsif v_ult_st = 'Reunión agendada' and not (coalesce(v_c->>'status', '') = any (v_avanzado)) then
      v_c := v_c || jsonb_build_object('status', 'Reunión agendada', 'stage', 'Reunión');
    end if;
    if v_pf is not null and coalesce(v_c->>'nextDate', '') <> v_pf then
      v_c := v_c || jsonb_build_object('nextDate', v_pf, 'nextTime', '');
    end if;
  end if;

  if v_nuevas = 0 and (v_c - 'coreSync') = (v_orig - 'coreSync')
     and v_c->'coreSync' = coalesce(v_orig->'coreSync', '{}'::jsonb) - 'at' then
    return jsonb_build_object('ok', true, 'accion', 'sin_cambios', 'id', v_c->>'id');
  end if;
  v_c := jsonb_set(v_c, '{coreSync,at}', to_jsonb(now()));
  v_companies := jsonb_set(v_companies, array[v_idx::text], v_c);
  update public.callhub_workspaces
    set payload = jsonb_set(jsonb_set(v_payload, '{companies}', v_companies), '{calls}', v_calls),
        version = version + 1, updated_at = now()
    where owner_id = v_owner
    returning version into v_version;
  return jsonb_build_object('ok', true, 'accion', 'actualizada', 'id', v_c->>'id', 'nuevas', v_nuevas, 'version', v_version);
end;
$$;

revoke all on function public.callhub_core_novedad(text, jsonb) from public;
grant execute on function public.callhub_core_novedad(text, jsonb) to anon, authenticated;
