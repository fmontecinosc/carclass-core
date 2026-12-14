-- core_v110 · Área de Marketing (Felipe 14-dic): contenido programado en Metricool con aviso de cuándo falta,
-- y resultados de campañas activas de Meta cruzados con el embudo de Core.
-- Fuente de datos: Metricool (publicaciones programadas de las 4 marcas + Meta Ads conectado en la marca Carclass)
-- y Meta (lista de anuncios). Se cargan con mkt.cargar_* (agente o función programada). Core no publica nada por sí solo.

create schema if not exists mkt;
-- schema mkt sin usage para anon/authenticated (no se expone en la API)

-- Canales de contenido: qué marca/red se mide, de qué unidad es, cuántas piezas por semana y con cuántos días de aviso
create table if not exists mkt.canales (
  marca_id bigint not null, marca text not null, red text not null, unidad text not null,
  meta_semanal int not null default 3, cobertura_dias int not null default 7, aviso_dias int not null default 3,
  activo boolean not null default true, nota text,
  primary key (marca_id, red));

insert into mkt.canales (marca_id, marca, red, unidad, meta_semanal, activo, nota) values
  (7934979, 'Felipe Montecinos', 'linkedin', 'blackgps', 3, true, 'BlackGPS: caso, problema con costo, capacidad (mar-jue 7:30-9:30)'),
  (7934979, 'Felipe Montecinos', 'instagram', 'blackgps', 4, true, 'Grilla 4 BG : 2 CC : 2 NOM por cada 8'),
  (7935073, 'Carclass', 'instagram', 'carclass', 3, true, null),
  (7935073, 'Carclass', 'facebook', 'carclass', 3, true, null),
  (7935073, 'Carclass', 'linkedin', 'carclass', 1, false, 'Página de empresa: sin meta por ahora'),
  (7935073, 'Carclass', 'gmb', 'carclass', 1, true, 'Google Business Profile'),
  (7935104, 'NOM', 'gmb', 'nom', 1, true, 'Google Business Profile'),
  (7952095, 'carwash.hf', 'instagram', 'carwash', 2, false, 'En pausa hasta tener lavador')
on conflict do nothing;

-- Publicaciones (programadas y ya salidas) tal como las entrega Metricool, una fila por post y red
create table if not exists mkt.publicaciones (
  id text primary key,                       -- <id metricool>:<red>
  metricool_id bigint not null, marca_id bigint not null, red text not null, unidad text,
  fecha timestamptz not null, estado text not null default 'programada' check (estado in ('programada','publicada','cancelada','error','borrador')),
  texto text, media jsonb, primer_comentario text, cargado_en timestamptz not null default now());
create index if not exists publicaciones_marca_fecha on mkt.publicaciones (marca_id, red, fecha);

create table if not exists mkt.campanas (
  id text primary key, cuenta_id text, nombre text not null, unidad text, estado text, objetivo text,
  actualizado_en timestamptz not null default now());
create table if not exists mkt.anuncios (
  id text primary key, campana_id text, nombre text, conjunto text, unidad text, estado text,
  actualizado_en timestamptz not null default now());
create table if not exists mkt.metricas_campana (
  campana_id text not null, periodo text not null, desde date not null, hasta date not null,
  gasto numeric, impresiones bigint, clics_enlace bigint, leads bigint, conversaciones bigint, resultados numeric, resultado_tipo text,
  cargado_en timestamptz not null default now(), primary key (campana_id, periodo));

-- Reglas del semáforo (Felipe 13-dic): BlackGPS sube inversión solo con >=2 reuniones y costo por lead <= $7.339
create table if not exists mkt.reglas (
  unidad text primary key, resultado text not null, costo_lead_max numeric, costo_resultado_max numeric, nota text);
insert into mkt.reglas values
  ('blackgps', 'Reunión', 7339, null, 'Subir de $7.000 a $10.000/día solo con >=2 reuniones de leads y costo por lead <= $7.339'),
  ('carclass', 'Cotización', null, null, 'PPF sube solo si una conversación llega a cotización'),
  ('nom', 'Revisión agendada', null, null, null),
  ('carwash', 'Atendido', null, null, 'Sin pauta hasta operar sin Felipe')
on conflict do nothing;

create table if not exists mkt.sync_log (id bigserial primary key, fuente text not null, detalle jsonb, creado_en timestamptz not null default now());

alter table mkt.canales enable row level security; alter table mkt.publicaciones enable row level security;
alter table mkt.campanas enable row level security; alter table mkt.anuncios enable row level security;
alter table mkt.metricas_campana enable row level security; alter table mkt.reglas enable row level security; alter table mkt.sync_log enable row level security;

-- Unidad según el nombre (convención BG · / CC · / NOM · / HF ·, y nombres actuales)
create or replace function mkt.unidad_de(p_nombre text) returns text language sql immutable as $$
  select case
    when p_nombre ~* '^\s*(BG\M|BlackGPS)' then 'blackgps'
    when p_nombre ~* '^\s*(CC\M|Carclass)' then 'carclass'
    when p_nombre ~* '^\s*NOM\M' then 'nom'
    when p_nombre ~* '^\s*(HF\M|carwash)' then 'carwash'
    when p_nombre ~* 'ppf|cer[aá]mic|l[aá]mina' then 'carclass'
    when p_nombre ~* 'flota|gps' then 'blackgps' end $$;

-- Etapa que cuenta como resultado de negocio por unidad
create or replace function mkt.es_resultado(p_unidad text, p_etapa text) returns boolean language sql immutable as $$
  select case p_unidad
    when 'blackgps' then p_etapa in ('reunion_agendada','en_asisma','onboarding','ganada')
    when 'carclass' then p_etapa in ('cotizado','agendado','en_taller','entregado','ganada')
    when 'nom' then p_etapa in ('revision_agendada','consignado','publicado','vendido','ganada')
    when 'carwash' then p_etapa in ('atendido','ganada')
    else false end $$;

-- Carga de programadas de una marca (array "data" de getScheduledPosts de Metricool). Reemplaza el set futuro de esa marca.
create or replace function mkt.cargar_programadas(p_marca bigint, p_posts jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare n int := 0; ids text[] := '{}'; p jsonb; pr jsonb; v_id text; v_red text;
begin
  for p in select * from jsonb_array_elements(coalesce(p_posts, '[]')) loop
    for pr in select * from jsonb_array_elements(coalesce(p->'providers', '[]')) loop
      v_red := lower(pr->>'network'); v_id := (p->>'id') || ':' || v_red;
      insert into mkt.publicaciones (id, metricool_id, marca_id, red, unidad, fecha, estado, texto, media, primer_comentario, cargado_en)
      values (v_id, (p->>'id')::bigint, p_marca, v_red,
        (select c.unidad from mkt.canales c where c.marca_id = p_marca and c.red = v_red),
        ((p->'publicationDate'->>'dateTime') || ' ' || coalesce(p->'publicationDate'->>'timezone', 'America/Santiago'))::timestamptz,
        case when (p->>'draft')::boolean then 'borrador' when upper(pr->>'status') in ('ERROR','FAILED') then 'error'
             when upper(pr->>'status') in ('PUBLISHED','SUCCESS') then 'publicada' else 'programada' end,
        p->>'text', p->'media', p->>'firstCommentText', now())
      on conflict (id) do update set fecha = excluded.fecha, estado = excluded.estado, texto = excluded.texto,
        media = excluded.media, primer_comentario = excluded.primer_comentario, cargado_en = now();
      ids := ids || v_id; n := n + 1;
    end loop;
  end loop;
  -- lo que estaba programado y ya no viene: si su fecha pasó, salió; si es futuro, se retiró de Metricool
  update mkt.publicaciones set estado = case when fecha < now() then 'publicada' else 'cancelada' end, cargado_en = now()
   where marca_id = p_marca and estado in ('programada','borrador') and not (id = any(ids));
  insert into mkt.sync_log (fuente, detalle) values ('metricool_programadas', jsonb_build_object('marca', p_marca, 'posts', n));
  return jsonb_build_object('marca', p_marca, 'cargadas', n);
end $$;

-- Carga de anuncios (salida de Meta ads_get_ad_entities nivel ad: id, name, campaign_id, adset_name, effective_status)
create or replace function mkt.cargar_anuncios(p_cuenta text, p_rows jsonb) returns int
language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  insert into mkt.anuncios (id, campana_id, nombre, conjunto, unidad, estado, actualizado_en)
  select r->>'id', r->>'campaign_id', r->>'name', r->>'adset_name', mkt.unidad_de(coalesce(r->>'name','') || ' ' || coalesce(r->>'adset_name','')), r->>'effective_status', now()
    from jsonb_array_elements(p_rows) r
  on conflict (id) do update set campana_id = excluded.campana_id, nombre = excluded.nombre, conjunto = excluded.conjunto,
    unidad = coalesce(mkt.anuncios.unidad, excluded.unidad), estado = excluded.estado, actualizado_en = now();
  get diagnostics n = row_count;
  insert into mkt.sync_log (fuente, detalle) values ('meta_anuncios', jsonb_build_object('cuenta', p_cuenta, 'filas', n));
  return n;
end $$;

-- Carga de métricas por campaña (filas de Metricool Meta Ads campaigns:
-- [nombre, id, gasto, impresiones, clics_enlace, leads, conversaciones, resultados, tipo_resultado]) para un periodo ('mes' o '7d')
create or replace function mkt.cargar_campanas(p_cuenta text, p_periodo text, p_desde date, p_hasta date, p_rows jsonb, p_activas text[] default null) returns int
language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  insert into mkt.campanas (id, cuenta_id, nombre, unidad, estado, actualizado_en)
  select r->>1, p_cuenta, r->>0, mkt.unidad_de(r->>0),
         case when p_activas is null then null when (r->>1) = any(p_activas) then 'ACTIVE' else 'PAUSED' end, now()
    from jsonb_array_elements(p_rows) r
  on conflict (id) do update set nombre = excluded.nombre, unidad = coalesce(mkt.campanas.unidad, excluded.unidad),
    estado = coalesce(excluded.estado, mkt.campanas.estado), actualizado_en = now();
  insert into mkt.metricas_campana (campana_id, periodo, desde, hasta, gasto, impresiones, clics_enlace, leads, conversaciones, resultados, resultado_tipo)
  select r->>1, p_periodo, p_desde, p_hasta, nullif(r->>2,'')::numeric, round(nullif(r->>3,'')::numeric), round(nullif(r->>4,'')::numeric),
         round(nullif(r->>5,'')::numeric), round(nullif(r->>6,'')::numeric), nullif(r->>7,'')::numeric, nullif(r->>8,'')
    from jsonb_array_elements(p_rows) r
  on conflict (campana_id, periodo) do update set desde = excluded.desde, hasta = excluded.hasta, gasto = excluded.gasto, impresiones = excluded.impresiones,
    clics_enlace = excluded.clics_enlace, leads = excluded.leads, conversaciones = excluded.conversaciones, resultados = excluded.resultados,
    resultado_tipo = excluded.resultado_tipo, cargado_en = now();
  get diagnostics n = row_count;
  -- estado por anuncio: una campaña con algún anuncio activo está activa
  update mkt.campanas c set estado = 'ACTIVE' where p_activas is null and exists (select 1 from mkt.anuncios a where a.campana_id = c.id and a.estado = 'ACTIVE');
  insert into mkt.sync_log (fuente, detalle) values ('metricool_meta_ads', jsonb_build_object('cuenta', p_cuenta, 'periodo', p_periodo, 'filas', n));
  return n;
end $$;

-- Cobertura de contenido por canal
create or replace view mkt.v_cobertura as
select c.marca_id, c.marca, c.red, c.unidad, c.meta_semanal, c.cobertura_dias, c.aviso_dias, c.activo, c.nota,
  (select max(p.fecha) from mkt.publicaciones p where p.marca_id = c.marca_id and p.red = c.red and p.estado = 'programada' and p.fecha > now()) as ultima_programada,
  (select count(*) from mkt.publicaciones p where p.marca_id = c.marca_id and p.red = c.red and p.estado = 'programada' and p.fecha between now() and now() + interval '7 days') as prox_7d,
  (select count(*) from mkt.publicaciones p where p.marca_id = c.marca_id and p.red = c.red and p.estado = 'programada' and p.fecha > now()) as programadas,
  (select max(p.fecha) from mkt.publicaciones p where p.marca_id = c.marca_id and p.red = c.red and p.estado = 'publicada') as ultima_publicada
from mkt.canales c;

-- Avisos al tablero del Directorio: canal activo con menos días programados que su aviso
create or replace function mkt.revisar_alertas() returns int
language plpgsql security definer set search_path to '' as $$
declare r record; n int := 0; v_dias numeric; v_tit text;
begin
  for r in select * from mkt.v_cobertura where activo loop
    v_dias := case when r.ultima_programada is null then 0 else extract(epoch from (r.ultima_programada - now())) / 86400 end;
    v_tit := 'Falta contenido programado · ' || r.marca || ' · ' || r.red;
    if v_dias < r.aviso_dias then
      if not exists (select 1 from dir.alertas a where a.titulo = v_tit and a.estado = 'abierta') then
        insert into dir.alertas (unidad, agente, prioridad, titulo, detalle, estado)
        values (r.unidad, 'marketing', case when v_dias < 1 then 'alta' else 'media' end, v_tit,
          case when r.ultima_programada is null then 'No hay nada programado en Metricool.'
               else 'Lo programado se acaba el ' || to_char(r.ultima_programada at time zone 'America/Santiago', 'DD-MM HH24:MI') end
          || ' Meta: ' || r.meta_semanal || ' por semana. Generar y programar el próximo lote.', 'abierta');
        n := n + 1;
      end if;
    else
      update dir.alertas set estado = 'resuelta', resuelta_en = now() where titulo = v_tit and estado = 'abierta';
    end if;
  end loop;
  return n;
end $$;

-- Datos para la app: contenido + campañas, por unidad (null = grupo)
create or replace function public.app_mkt(p_unidad text default null, p_periodo text default 'mes')
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare r jsonb; us text[];
begin
  perform core.exigir_usuario();
  if p_unidad is not null and not (core.es_dueno() or core.puede(p_unidad)) then raise exception 'Sin acceso a esa línea'; end if;
  if p_unidad is null and not core.es_dueno() then
    select array_agg(u) into us from unnest(array['blackgps','carclass','nom','carwash']) u where core.puede(u);
  else us := case when p_unidad is null then array['blackgps','carclass','nom','carwash'] else array[p_unidad] end; end if;

  with camp as (
    select c.id, c.nombre, c.unidad, c.estado, m.gasto, m.impresiones, m.clics_enlace, m.leads, m.conversaciones, m.resultados, m.resultado_tipo, m.desde, m.hasta
      from mkt.campanas c join mkt.metricas_campana m on m.campana_id = c.id and m.periodo = p_periodo
     where c.unidad = any(us)),
  ops as (
    select o.id, o.unidad, o.etapa, o.primera_respuesta_en, o.creado_en, coalesce(a.campana_id, c2.id) as campana_id, o.anuncio
      from crm.oportunidades o
      left join mkt.anuncios a on a.id = o.anuncio
      left join mkt.campanas c2 on a.id is null and c2.nombre = o.campana
     where o.unidad = any(us) and (o.anuncio is not null or o.campana is not null)),
  emb as (
    select ops.campana_id, count(*) leads_core, count(*) filter (where primera_respuesta_en is not null) contactados,
      count(*) filter (where mkt.es_resultado(ops.unidad, ops.etapa)) resultados_negocio,
      coalesce(sum((select sum(v.monto) from fin.ventas v where v.oportunidad_id = ops.id)), 0) ventas,
      round(avg(extract(epoch from (primera_respuesta_en - creado_en)) / 60) filter (where primera_respuesta_en is not null)) min_respuesta
      from ops join camp on camp.id = ops.campana_id and ops.creado_en::date between camp.desde and camp.hasta
     group by ops.campana_id),
  embad as (
    select ops.anuncio, count(*) leads_core, count(*) filter (where mkt.es_resultado(ops.unidad, ops.etapa)) resultados_negocio,
      count(*) filter (where primera_respuesta_en is not null) contactados
      from ops join camp on camp.id = ops.campana_id and ops.creado_en::date between camp.desde and camp.hasta
     where ops.anuncio is not null group by ops.anuncio)
  select jsonb_build_object(
    'periodo', p_periodo,
    'canales', (select coalesce(jsonb_agg(to_jsonb(v) order by v.activo desc, v.ultima_programada nulls first), '[]') from mkt.v_cobertura v where v.unidad = any(us)),
    'proximas', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'marca', c.marca, 'red', p.red, 'unidad', p.unidad, 'fecha', p.fecha,
                   'texto', left(p.texto, 400), 'media', p.media->>0) order by p.fecha), '[]')
                   from mkt.publicaciones p join mkt.canales c on c.marca_id = p.marca_id and c.red = p.red
                  where p.estado = 'programada' and p.fecha > now() and p.unidad = any(us)),
    'recientes', (select coalesce(jsonb_agg(jsonb_build_object('marca', c.marca, 'red', p.red, 'fecha', p.fecha, 'texto', left(p.texto, 200)) order by p.fecha desc), '[]')
                   from (select * from mkt.publicaciones where estado = 'publicada' and unidad = any(us) order by fecha desc limit 10) p
                   join mkt.canales c on c.marca_id = p.marca_id and c.red = p.red),
    'campanas', (select coalesce(jsonb_agg(to_jsonb(camp) || jsonb_build_object(
                   'leads_core', coalesce(e.leads_core, 0), 'contactados', coalesce(e.contactados, 0), 'resultados_negocio', coalesce(e.resultados_negocio, 0),
                   'ventas', coalesce(e.ventas, 0), 'min_respuesta', e.min_respuesta,
                   'resultado_negocio', rg.resultado, 'costo_lead_max', rg.costo_lead_max, 'nota_regla', rg.nota,
                   'anuncios', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nombre', a.nombre, 'conjunto', a.conjunto, 'estado', a.estado,
                        'leads_core', coalesce(x.leads_core, 0), 'contactados', coalesce(x.contactados, 0), 'resultados_negocio', coalesce(x.resultados_negocio, 0))
                        order by (a.estado = 'ACTIVE') desc, coalesce(x.leads_core, 0) desc), '[]')
                      from mkt.anuncios a left join embad x on x.anuncio = a.id where a.campana_id = camp.id and (a.estado = 'ACTIVE' or x.leads_core > 0)))
                   order by (camp.estado = 'ACTIVE') desc nulls last, camp.gasto desc nulls last), '[]')
                   from camp left join emb e on e.campana_id = camp.id left join mkt.reglas rg on rg.unidad = camp.unidad),
    'sync', jsonb_build_object(
       'contenido', (select max(creado_en) from mkt.sync_log where fuente = 'metricool_programadas'),
       'campanas', (select max(creado_en) from mkt.sync_log where fuente = 'metricool_meta_ads'))
  ) into r;
  return r;
end $$;

grant execute on function public.app_mkt(text, text) to authenticated;
-- funciones mkt.cargar_* y revisar_alertas: solo service role / agentes (schema mkt sin usage para la API)
