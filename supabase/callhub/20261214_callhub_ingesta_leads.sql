-- Proyecto CallHub (jacsosgucokqwmwqqjij), no Core.
-- Ingesta de leads BlackGPS desde Carclass Core: Core llama a esta RPC (pg_net) al llegar un lead.
-- La protege un token cuyo hash vive en callhub_private.config (el token en claro solo está en el Vault de Core).

create schema if not exists callhub_private;
revoke all on schema callhub_private from public, anon, authenticated;

create table if not exists callhub_private.config (
  clave text primary key,
  valor text not null
);
revoke all on callhub_private.config from public, anon, authenticated;

create or replace function public.callhub_ingest_lead(p_token text, p_company jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_hash text;
  v_owner uuid;
  v_payload jsonb;
  v_companies jsonb;
  v_opp text := p_company->>'coreOppId';
  v_tel text := right(regexp_replace(coalesce(p_company#>>'{contacts,0,phone}',''),'\D','','g'),9);
  v_idx int;
  v_existe jsonb;
  v_version bigint;
begin
  select valor into v_hash from callhub_private.config where clave = 'ingesta_token_sha256';
  if v_hash is null or p_token is null
     or encode(extensions.digest(p_token, 'sha256'), 'hex') <> v_hash then
    raise exception 'callhub_token_invalido' using errcode = '28000';
  end if;
  if p_company is null or jsonb_typeof(p_company) <> 'object' or coalesce(p_company->>'id','') = '' or coalesce(p_company->>'name','') = '' then
    raise exception 'callhub_lead_invalido' using errcode = '22023';
  end if;

  select owner_id, payload into v_owner, v_payload
  from public.callhub_workspaces
  where owner_id = (select valor::uuid from callhub_private.config where clave = 'owner_id')
  for update;
  if v_owner is null then
    raise exception 'callhub_sin_base' using errcode = 'P0002';
  end if;
  v_companies := coalesce(v_payload->'companies', '[]'::jsonb);

  -- 1) Ya está por oportunidad de Core o por id: no se duplica.
  select (o - 1)::int, x into v_idx, v_existe
  from jsonb_array_elements(v_companies) with ordinality t(x, o)
  where (v_opp is not null and x->>'coreOppId' = v_opp) or x->>'id' = p_company->>'id'
  limit 1;
  if v_idx is not null then
    return jsonb_build_object('ok', true, 'accion', 'existe', 'id', v_existe->>'id');
  end if;

  -- 2) Misma persona/empresa cargada a mano (mismo teléfono, sin oportunidad): se liga a Core.
  if length(v_tel) = 9 then
    select (o - 1)::int, x into v_idx, v_existe
    from jsonb_array_elements(v_companies) with ordinality t(x, o)
    where coalesce(x->>'coreOppId', '') = ''
      and exists (select 1 from jsonb_array_elements(coalesce(x->'contacts', '[]'::jsonb)) k
                  where right(regexp_replace(coalesce(k->>'phone', ''), '\D', '', 'g'), 9) = v_tel)
    limit 1;
    if v_idx is not null then
      v_companies := jsonb_set(v_companies, array[v_idx::text],
        v_existe || jsonb_strip_nulls(jsonb_build_object('coreOppId', v_opp, 'coreEmpresaId', p_company->>'coreEmpresaId')));
      update public.callhub_workspaces
        set payload = jsonb_set(v_payload, '{companies}', v_companies), version = version + 1, updated_at = now()
        where owner_id = v_owner returning version into v_version;
      return jsonb_build_object('ok', true, 'accion', 'ligada', 'id', v_existe->>'id', 'version', v_version);
    end if;
  end if;

  -- 3) Nueva.
  update public.callhub_workspaces
    set payload = jsonb_set(v_payload, '{companies}', v_companies || jsonb_build_array(p_company)),
        version = version + 1, updated_at = now()
    where owner_id = v_owner returning version into v_version;
  return jsonb_build_object('ok', true, 'accion', 'creada', 'id', p_company->>'id', 'version', v_version);
end;
$$;

revoke all on function public.callhub_ingest_lead(text, jsonb) from public;
grant execute on function public.callhub_ingest_lead(text, jsonb) to anon, authenticated;

-- Valores (se cargan aparte, fuera del repo):
-- insert into callhub_private.config values ('ingesta_token_sha256', '<sha256 hex del token>'), ('owner_id', '<uuid del usuario CallHub>')
--   on conflict (clave) do update set valor = excluded.valor;
