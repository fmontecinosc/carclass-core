-- core_v115 · reintentos de las novedades al CallHub (18-dic-2026)
-- El CallHub guarda todo en una sola fila y su rol anon corta a los 3 s: si llegan
-- muchas novedades juntas, algunas fallan por espera de bloqueo. Cada envío queda
-- anotado y el cron callhub_reintentos reenvía hasta 5 por minuto lo que no volvió
-- con 200 (máximo 4 intentos por oportunidad en la última hora).

create table if not exists core.callhub_envios (
  id bigserial primary key,
  opp uuid not null,
  req_id bigint,
  intento int not null default 1,
  creado_en timestamptz not null default now()
);
create index if not exists callhub_envios_opp on core.callhub_envios (opp, id desc);
alter table core.callhub_envios enable row level security;
revoke all on core.callhub_envios from public, anon, authenticated;

create or replace function core.callhub_novedad_enviar(p_opp uuid, p_intento int)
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
  insert into core.callhub_envios (opp, req_id, intento) values (p_opp, v_id, p_intento);
  return v_id;
exception when others then
  raise warning 'core.callhub_novedad_enviar: %', sqlerrm;
  return null;
end $$;

create or replace function core.callhub_novedad_enviar(p_opp uuid)
returns bigint
language sql
security definer
set search_path = ''
as $$ select core.callhub_novedad_enviar(p_opp, 1) $$;

create or replace function core.callhub_reintentar()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare r record; n int := 0;
begin
  for r in
    select u.* from (
      select distinct on (e.opp) e.opp, e.req_id, e.intento, e.creado_en
      from core.callhub_envios e
      where e.creado_en > now() - interval '1 hour'
      order by e.opp, e.id desc) u
    left join net._http_response h on h.id = u.req_id
    where u.intento < 4
      and coalesce(h.status_code, 0) <> 200
      and (h.id is not null or u.creado_en < now() - interval '1 minute')
    order by u.creado_en
    limit 5
  loop
    perform core.callhub_novedad_enviar(r.opp, r.intento + 1);
    n := n + 1;
  end loop;
  delete from core.callhub_envios where creado_en < now() - interval '3 days';
  return n;
end $$;

revoke all on function core.callhub_novedad_enviar(uuid, int) from public, anon, authenticated;
revoke all on function core.callhub_novedad_enviar(uuid) from public, anon, authenticated;
revoke all on function core.callhub_reintentar() from public, anon, authenticated;

select cron.unschedule('callhub_reintentos') where exists (select 1 from cron.job where jobname = 'callhub_reintentos');
select cron.schedule('callhub_reintentos', '* * * * *', 'select core.callhub_reintentar()');
