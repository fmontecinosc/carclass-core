-- core_v94 · Menos ruido en avisos y tareas (Felipe 10-dic)
-- 1) Las tareas quedan ligadas a lo que las origina (conversación de WhatsApp, facturas) y se cierran solas.
-- 2) Crear una tarea que ya existe abierta devuelve la existente (sin duplicar ni volver a avisar).
-- 3) Acciones rápidas desde la app: hecha, mañana, +3 días, descartar (una o varias), y «atendido» desde el aviso.
-- 4) Archivo automático diario: lo vencido hace más de 14 días y sin movimiento sale de la vista y queda en la bitácora.
-- 5) El Director solo avisa al teléfono con el plan del día, el cierre y la revisión semanal; alertas altas máx. 2 por día.

-- ---------- 1. Enlaces de la tarea ----------
alter table ops.tareas
  add column if not exists conversacion_id uuid references wa.conversaciones(id) on delete set null,
  add column if not exists venta_ids uuid[],
  add column if not exists cierre text;  -- por qué se cerró sola (o se archivó)
comment on column ops.tareas.cierre is 'Motivo del cierre automático o del archivo; null si la cerró una persona';
create index if not exists tareas_abiertas_op_idx on ops.tareas (oportunidad_id) where estado in ('pendiente', 'en_curso');
create index if not exists tareas_abiertas_conv_idx on ops.tareas (conversacion_id) where estado in ('pendiente', 'en_curso');

-- Completa conversacion_id (tareas del asesor) y venta_ids (tareas «[Cobranza] … F123 …») a partir del título
create or replace function ops.tarea_enlazar() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_tel text; v_docs text[];
begin
  if new.conversacion_id is null and new.titulo ~ '^\[(WhatsApp|PPF|Seguimiento)\]' then
    if new.oportunidad_id is not null then
      select c.id into new.conversacion_id from wa.conversaciones c where c.oportunidad_id = new.oportunidad_id
      order by c.actualizado_en desc nulls last limit 1;
    end if;
    if new.conversacion_id is null then
      v_tel := right(substring(new.titulo from '(\d{8,12})\s*$'), 9);
      if v_tel is not null then
        select c.id into new.conversacion_id from wa.conversaciones c where right(c.telefono_norm, 9) = v_tel
        order by c.actualizado_en desc nulls last limit 1;
      end if;
    end if;
  end if;
  if new.venta_ids is null and new.titulo like '[Cobranza]%' then
    select array_agg(m[1]) into v_docs from regexp_matches(new.titulo, '\mF\s?(\d{2,7})\M', 'g') m;
    if v_docs is not null then
      select array_agg(v.id) into new.venta_ids from fin.ventas v
      where v.documento = any(v_docs) and (new.unidad is null or new.unidad = 'grupo' or v.unidad = new.unidad);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists t_tarea_enlazar on ops.tareas;
create trigger t_tarea_enlazar before insert or update of titulo on ops.tareas
  for each row execute function ops.tarea_enlazar();

-- Enlaza las tareas abiertas que ya existen (sin tocar actualizado_en, que mide la antigüedad para el archivo)
alter table ops.tareas disable trigger touch;
update ops.tareas set titulo = titulo where estado in ('pendiente', 'en_curso');
alter table ops.tareas enable trigger touch;

-- ---------- 2. Cierre automático ----------
-- a) Respondiste al cliente: mensaje desde la app de WhatsApp (saliente_app) o desde Core con el asesor en pausa
create or replace function wa.cerrar_tareas_al_responder() returns trigger language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  if new.tipo in ('reaction', 'revoke', 'edit') then return null; end if;
  select id, oportunidad_id, agente_pausado_hasta into c from wa.conversaciones where id = new.conversacion_id;
  if c.id is null then return null; end if;
  if new.direccion = 'saliente_app' or (new.direccion = 'saliente_api' and c.agente_pausado_hasta > now()) then
    update ops.tareas t set estado = 'hecha', cierre = 'Respondiste al cliente en WhatsApp'
    where t.estado in ('pendiente', 'en_curso')
      and (t.titulo like '[WhatsApp]%' or t.titulo like '[Seguimiento]%')
      and (t.conversacion_id = c.id or (c.oportunidad_id is not null and t.oportunidad_id = c.oportunidad_id))
      and t.creado_en < new.creado_en;
  end if;
  return null;
exception when others then
  raise warning 'wa.cerrar_tareas_al_responder: %', sqlerrm;  -- nunca bloquea la entrada de mensajes
  return null;
end $$;
drop trigger if exists t_cerrar_tareas on wa.mensajes;
create trigger t_cerrar_tareas after insert on wa.mensajes
  for each row when (new.direccion like 'saliente%') execute function wa.cerrar_tareas_al_responder();

-- b) Se envió una cotización de la oportunidad: cierra «[PPF] Pedir planilla…»
create or replace function crm.cerrar_tareas_ppf() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.oportunidad_id is not null and new.enviada_en is not null then
    update ops.tareas t set estado = 'hecha', cierre = 'Se envió la cotización ' || coalesce(new.numero, '')
    where t.estado in ('pendiente', 'en_curso') and t.titulo like '[PPF]%'
      and t.oportunidad_id = new.oportunidad_id and t.creado_en < new.creado_en;
  end if;
  return null;
exception when others then
  raise warning 'crm.cerrar_tareas_ppf: %', sqlerrm;
  return null;
end $$;
drop trigger if exists t_cerrar_tareas_ppf on crm.cotizaciones;
create trigger t_cerrar_tareas_ppf after insert or update of enviada_en on crm.cotizaciones
  for each row execute function crm.cerrar_tareas_ppf();

-- c) Facturas cobradas: cierra la tarea de cobranza cuando todas sus facturas figuran cobradas
create or replace function fin.cerrar_tareas_cobranza() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.estado_cobro = 'cobrado' then
    update ops.tareas t set estado = 'hecha', cierre = 'Factura cobrada en Core'
    where t.estado in ('pendiente', 'en_curso') and t.venta_ids @> array[new.id]
      and not exists (select 1 from fin.ventas v where v.id = any(t.venta_ids) and v.estado_cobro is distinct from 'cobrado');
  end if;
  return null;
exception when others then
  raise warning 'fin.cerrar_tareas_cobranza: %', sqlerrm;
  return null;
end $$;
drop trigger if exists t_cerrar_tareas_cobranza on fin.ventas;
create trigger t_cerrar_tareas_cobranza after update of estado_cobro on fin.ventas
  for each row execute function fin.cerrar_tareas_cobranza();

-- ---------- 3. Crear sin duplicar y cerrar desde la API ----------
create or replace function core.api_crear_tarea(p jsonb, p_autor text)
returns jsonb language plpgsql set search_path to '' as $$
declare v uuid; v_titulo text := btrim(p->>'titulo');
begin
  perform set_config('core.autor', p_autor, true);
  -- misma tarea abierta (mismo título y misma oportunidad o empresa): se devuelve la existente
  select t.id into v from ops.tareas t
  where t.estado in ('pendiente', 'en_curso') and lower(btrim(t.titulo)) = lower(v_titulo)
    and t.oportunidad_id is not distinct from nullif(p->>'oportunidad_id', '')::uuid
    and t.empresa_id is not distinct from nullif(p->>'empresa_id', '')::uuid
  limit 1;
  if v is not null then
    return jsonb_build_object('ok', true, 'tarea_id', v, 'duplicada', true);
  end if;
  insert into ops.tareas (titulo, descripcion, unidad, responsable, vence, prioridad, empresa_id, oportunidad_id, proyecto_id, conversacion_id, origen)
  values (v_titulo, p->>'descripcion', coalesce(nullif(p->>'unidad', ''), 'grupo'), coalesce(p->>'responsable', 'Felipe'),
          nullif(p->>'vence', '')::date, nullif(p->>'prioridad', ''), nullif(p->>'empresa_id', '')::uuid,
          nullif(p->>'oportunidad_id', '')::uuid, nullif(p->>'proyecto_id', '')::uuid, nullif(p->>'conversacion_id', '')::uuid, p_autor)
  returning id into v;
  return jsonb_build_object('ok', true, 'tarea_id', v);
end $$;

-- Cierra, descarta o mueve una tarea (para agentes): {tarea_id, accion: hecha|descartada|posponer, vence?, nota?}
create or replace function core.api_cerrar_tarea(p jsonb, p_autor text)
returns jsonb language plpgsql set search_path to '' as $$
declare v_acc text := coalesce(nullif(p->>'accion', ''), 'hecha'); r record;
begin
  perform set_config('core.autor', p_autor, true);
  if v_acc not in ('hecha', 'descartada', 'posponer') then raise exception 'accion debe ser hecha, descartada o posponer'; end if;
  update ops.tareas t set
    estado = case when v_acc = 'posponer' then t.estado else v_acc end,
    vence = case when v_acc = 'posponer' then coalesce(nullif(p->>'vence', '')::date, (now() at time zone 'America/Santiago')::date + 1) else t.vence end,
    cierre = case when v_acc = 'posponer' then t.cierre else coalesce(nullif(p->>'nota', ''), 'Cerrada por ' || p_autor) end
  where t.id = (p->>'tarea_id')::uuid
  returning t.id, t.titulo, t.estado, t.vence into r;
  if r.id is null then raise exception 'Tarea no encontrada'; end if;
  return jsonb_build_object('ok', true, 'tarea_id', r.id, 'titulo', r.titulo, 'estado', r.estado, 'vence', r.vence);
end $$;
revoke all on function core.api_cerrar_tarea(jsonb, text) from public, anon, authenticated;

create or replace function core.api_tareas(p_estado text default 'pendiente')
returns jsonb language sql stable set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'titulo', t.titulo, 'unidad', t.unidad, 'responsable', t.responsable, 'vence', t.vence,
         'prioridad', t.prioridad, 'estado', t.estado, 'origen', t.origen, 'oportunidad_id', t.oportunidad_id, 'cierre', t.cierre) order by t.vence nulls last), '[]'::jsonb)
  from ops.tareas t where t.estado = any(string_to_array(coalesce(p_estado, 'pendiente,en_curso'), ','))
$$;

-- ---------- 4. App: lista, acciones rápidas y «atendido» ----------
create or replace function public.app_tareas(p_estado text default 'pendiente,en_curso')
returns jsonb language sql stable set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'titulo', t.titulo, 'descripcion', t.descripcion, 'unidad', t.unidad, 'responsable', t.responsable, 'vence', t.vence,
         'prioridad', t.prioridad, 'estado', t.estado, 'empresa', e.nombre, 'empresa_id', t.empresa_id, 'origen', t.origen,
         'conversacion_id', t.conversacion_id, 'cierre', t.cierre, 'actualizado_en', t.actualizado_en)
         order by case when t.estado in ('hecha', 'descartada') then t.actualizado_en end desc nulls last,
                  (t.vence is null), t.vence, case t.prioridad when 'alta' then 0 when 'media' then 1 else 2 end), '[]')
  from ops.tareas t left join crm.empresas e on e.id = t.empresa_id
  where t.estado = any(string_to_array(p_estado, ','))
$$;

create or replace function public.app_tarea_estado(p_id uuid, p_estado text)
returns jsonb language sql set search_path to '' as $$
  update ops.tareas set estado = p_estado, cierre = null where id = p_id returning jsonb_build_object('ok', true, 'estado', estado)
$$;

-- Varias tareas a la vez: hecha | descartada | manana | mas3
create or replace function public.app_tareas_lote(p_ids uuid[], p_accion text)
returns jsonb language plpgsql set search_path to '' as $$
declare n int; hoy date := (now() at time zone 'America/Santiago')::date;
begin
  perform core.exigir_usuario();
  if p_accion not in ('hecha', 'descartada', 'manana', 'mas3') then raise exception 'Acción no válida'; end if;
  update ops.tareas t set
    estado = case when p_accion in ('hecha', 'descartada') then p_accion else t.estado end,
    vence = case p_accion when 'manana' then hoy + 1 when 'mas3' then hoy + 3 else t.vence end,
    cierre = case when p_accion in ('hecha', 'descartada') then null else t.cierre end
  where t.id = any(coalesce(p_ids, '{}')) and t.estado in ('pendiente', 'en_curso');
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- Desde el aviso «Cliente pide hablar contigo»: da por atendidas las tareas de esa conversación
create or replace function public.app_traspaso_atendido(p_conversacion uuid)
returns jsonb language plpgsql set search_path to '' as $$
declare n int; c record;
begin
  perform core.exigir_usuario();
  select id, oportunidad_id into c from wa.conversaciones where id = p_conversacion;
  if c.id is null then raise exception 'Conversación no encontrada'; end if;
  update ops.tareas t set estado = 'hecha', cierre = 'Marcada atendida desde Notificaciones'
  where t.estado in ('pendiente', 'en_curso') and (t.titulo like '[WhatsApp]%' or t.titulo like '[Seguimiento]%' or t.titulo like '[PPF]%')
    and (t.conversacion_id = c.id or (c.oportunidad_id is not null and t.oportunidad_id = c.oportunidad_id));
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

revoke all on function public.app_tareas_lote(uuid[], text), public.app_traspaso_atendido(uuid) from public, anon;
grant execute on function public.app_tareas_lote(uuid[], text), public.app_traspaso_atendido(uuid) to authenticated;

-- ---------- 5. Archivo automático (diario, 06:15 de Chile) ----------
create or replace function dir.archivar_viejos(p_dias int default 14)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare hoy date := (now() at time zone 'America/Santiago')::date;
        lt text[]; lp text[]; la text[]; v_det text;
begin
  with x as (
    update ops.tareas t set estado = 'descartada', cierre = 'Archivada: vencida hace más de ' || p_dias || ' días sin movimiento'
    where t.estado in ('pendiente', 'en_curso') and t.vence < hoy - p_dias and t.actualizado_en < now() - make_interval(days => p_dias)
      and coalesce(t.origen, '') <> 'postventa_auto'
    returning t.titulo)
  select array_agg(titulo) into lt from x;
  with x as (
    update dir.pendientes p set estado = 'descartado', actualizado_en = now(),
      detalle = coalesce(p.detalle || E'\n', '') || '[Archivado automático ' || to_char(hoy, 'DD-MM') || ': vencido hace más de ' || p_dias || ' días sin movimiento]'
    where p.estado in ('pendiente', 'en_curso') and p.fecha_compromiso < hoy - p_dias and p.actualizado_en < now() - make_interval(days => p_dias)
    returning p.titulo)
  select array_agg(titulo) into lp from x;
  with x as (
    update dir.alertas a set estado = 'descartada', resuelta_en = now()
    where a.estado = 'abierta' and a.prioridad <> 'alta' and a.creado_en < now() - make_interval(days => p_dias)
    returning a.titulo)
  select array_agg(titulo) into la from x;
  if coalesce(cardinality(lt), 0) + coalesce(cardinality(lp), 0) + coalesce(cardinality(la), 0) > 0 then
    v_det := concat_ws(E'\n',
      case when lt is not null then 'Tareas de Core (' || cardinality(lt) || '): ' || array_to_string(lt, ' · ') end,
      case when lp is not null then 'Pendientes del tablero (' || cardinality(lp) || '): ' || array_to_string(lp, ' · ') end,
      case when la is not null then 'Alertas media/baja (' || cardinality(la) || '): ' || array_to_string(la, ' · ') end);
    insert into dir.bitacora (fecha, agente, unidad, tipo, titulo, detalle, fuente, ref)
    values (hoy, 'director', 'holding', 'nota',
            'Archivo automático: ' || coalesce(cardinality(lt), 0) || ' tareas, ' || coalesce(cardinality(lp), 0) || ' pendientes, ' || coalesce(cardinality(la), 0) || ' alertas',
            left(v_det || E'\nRevisar en la revisión del viernes; se recuperan reabriéndolos.', 4000), 'Core · archivo automático', 'archivo:' || hoy)
    on conflict (ref) where ref is not null do nothing;
  end if;
  return jsonb_build_object('tareas', coalesce(cardinality(lt), 0), 'pendientes', coalesce(cardinality(lp), 0), 'alertas', coalesce(cardinality(la), 0));
end $$;
revoke all on function dir.archivar_viejos(int) from public, anon, authenticated;

select cron.unschedule('dir_archivar_viejos') where exists (select 1 from cron.job where jobname = 'dir_archivar_viejos');
select cron.schedule('dir_archivar_viejos', '15 9 * * *', 'select dir.archivar_viejos()');

-- Dueño escrito de una sola forma en el tablero
update dir.pendientes set dueno = 'felipe' where dueno = 'Felipe';

-- ---------- 6. Menos push del Director ----------
create or replace function public.app_director_proactivo_guardar(p_secreto text, p_momento text, p_titulo text, p_texto text, p_costo numeric default null)
returns bigint language plpgsql security definer set search_path to '' as $$
declare v bigint; hoy date := (now() at time zone 'America/Santiago')::date;
        v_push boolean := coalesce((select (m->>'push')::boolean from core.parametros p, jsonb_array_elements(p.valor->'momentos') m
                                    where p.clave = 'director.proactivo' and m->>'clave' = p_momento limit 1), true);
begin
  if not dir.secreto_ok(p_secreto) then raise exception 'No autorizado'; end if;
  if coalesce(btrim(p_texto), '') = '' then return null; end if;
  insert into dir.director_chat (rol, texto, costo_usd, dispositivo)
  values ('director', left(p_texto, 4000), p_costo, 'proactivo:' || p_momento) returning id into v;
  if v_push then
    perform core.push(coalesce(nullif(p_titulo, ''), 'Tu Director'), left(p_texto, 180), '#/director', 'director:' || p_momento || ':' || hoy);
  else  -- queda en la conversación del Director, sin sonar
    insert into core.push_log (clave, titulo) values ('director:' || p_momento || ':' || hoy, 'sin push') on conflict (clave) do nothing;
  end if;
  return v;
end $$;
revoke all on function public.app_director_proactivo_guardar(text, text, text, text, numeric) from public;

update core.parametros set valor = jsonb_set(
    jsonb_set(valor, '{momentos}', (select jsonb_agg(case when m->>'clave' in ('pulso_am', 'pulso_pm') then m || '{"push": false}'::jsonb else m end)
                                   from jsonb_array_elements(valor->'momentos') m)),
    '{alertas_altas_max_dia}', '2'::jsonb)
where clave = 'director.proactivo';
