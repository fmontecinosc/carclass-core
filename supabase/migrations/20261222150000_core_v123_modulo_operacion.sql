-- core_v123 · Módulo Operación BlackGPS (Felipe 22-dic)
-- Sección propia en el menú de BlackGPS, sobre las mismas ops.tareas (op_tipo), sin duplicar datos.
-- Flujo: por_agendar → por_confirmar (fecha propuesta) → agendada (equipo y cliente confirman) → realizada → verificada.
-- Confirmaciones (equipo, stock, cliente), solicitudes pendientes con terceros, referencia Asisma y enlace a Calendar.

alter table ops.tareas drop constraint if exists tareas_op_estado_check;
alter table ops.tareas add constraint tareas_op_estado_check check (op_estado is null or op_estado = any (array[
  'por_agendar','por_confirmar','agendada','confirmada','en_curso','realizada','verificada','con_problema','cancelada']));

alter table ops.tareas
  add column if not exists conf_equipo timestamptz,
  add column if not exists conf_stock timestamptz,
  add column if not exists conf_cliente timestamptz,
  add column if not exists solicitud text,
  add column if not exists solicitud_a text,
  add column if not exists solicitud_desde date,
  add column if not exists asisma_ref text;

create index if not exists tareas_asisma_ref_idx on ops.tareas (asisma_ref) where asisma_ref is not null;

-- Trigger de estado: fecha propuesta sin confirmar = por_confirmar; con equipo y cliente = agendada.
create or replace function ops.tarea_op_antes()
 returns trigger language plpgsql as $function$
begin
  if new.op_tipo is null then return new; end if;
  if new.op_estado is null then new.op_estado := 'por_agendar'; end if;
  if tg_op = 'INSERT' and new.numero is null then
    new.numero := 'OT-'||to_char(coalesce(new.inicio, now()) at time zone 'America/Santiago','YYMM')||'-'||lpad(nextval('ops.ot_seq')::text,3,'0');
    new.titulo := new.numero||' · '||new.titulo;
  end if;
  if tg_op = 'UPDATE' and new.estado is distinct from old.estado and new.op_estado is not distinct from old.op_estado then
    new.op_estado := case new.estado when 'hecha' then 'realizada' when 'descartada' then 'cancelada'
                      when 'en_curso' then 'en_curso'
                      else case when old.op_estado in ('realizada','verificada','cancelada') then 'agendada' else old.op_estado end end;
  end if;
  if new.inicio is not null and new.op_estado = 'por_agendar' then
    new.op_estado := case when new.conf_equipo is not null and new.conf_cliente is not null then 'agendada' else 'por_confirmar' end;
  end if;
  if new.op_estado = 'por_confirmar' and new.conf_equipo is not null and new.conf_cliente is not null then new.op_estado := 'agendada'; end if;
  if new.inicio is null and new.op_estado in ('por_confirmar','agendada','confirmada') then new.op_estado := 'por_agendar'; end if;
  new.estado := case new.op_estado when 'realizada' then 'hecha' when 'verificada' then 'hecha' when 'cancelada' then 'descartada'
                  when 'en_curso' then 'en_curso' else 'pendiente' end;
  if new.inicio is not null then new.vence := (new.inicio at time zone 'America/Santiago')::date; end if;
  if new.vence is null then new.vence := (now() at time zone 'America/Santiago')::date; end if;
  if new.op_estado in ('realizada','verificada','cancelada') then new.cerrado_en := coalesce(new.cerrado_en, now()); else new.cerrado_en := null; end if;
  if new.op_estado = 'con_problema' then new.prioridad := 'alta'; end if;
  if new.responsable is null then new.responsable := 'Tamara Cisterna'; end if;
  if new.solicitud is not null and new.solicitud_desde is null then new.solicitud_desde := (now() at time zone 'America/Santiago')::date; end if;
  if new.solicitud is null then new.solicitud_a := null; new.solicitud_desde := null; end if;
  return new;
end $function$;

-- Semáforo: verificada también es cerrada
create or replace view ops.v_operacion_bgps as
 select t.id, t.numero, t.op_tipo as tipo, t.op_estado as estado, t.titulo, coalesce(e.nombre, '') as empresa,
    t.inicio, t.fin, t.direccion, t.tecnico, t.contacto_nombre, t.contacto_telefono, t.facturable, t.cobro_uf, t.factura_ref,
    t.calendar_event_id, t.descripcion as notas,
    (select count(*) from ops.ot_vehiculos v where v.tarea_id = t.id) as vehiculos,
    (select count(*) from ops.ot_vehiculos v where v.tarea_id = t.id and v.estado = any (array['instalado','desinstalado'])) as vehiculos_listos,
    (select string_agg(v.patente, ', ' order by v.patente) from ops.ot_vehiculos v where v.tarea_id = t.id) as patentes,
    case
      when t.op_estado = any (array['realizada','verificada','cancelada']) then 'cerrada'
      when t.op_estado = 'con_problema' then 'problema'
      when t.inicio is null and t.creado_en < now() - interval '3 days' then 'sin_agenda_3d'
      when t.inicio is null then 'por_agendar'
      when t.fin < now() or (t.fin is null and t.inicio < now() - interval '4 hours') then 'vencida_sin_cierre'
      when (t.inicio at time zone 'America/Santiago')::date = (now() at time zone 'America/Santiago')::date then 'hoy'
      when t.inicio < now() + interval '7 days' then 'esta_semana'
      else 'futura'
    end as semaforo,
    t.creado_en, t.cerrado_en
   from ops.tareas t left join crm.empresas e on e.id = t.empresa_id
  where t.unidad = 'blackgps' and t.op_tipo is not null;

-- Fila de una orden para la app
create or replace function ops.orden_json(t ops.tareas)
 returns jsonb language sql stable set search_path to '' as $f$
  select jsonb_build_object('id',t.id,'numero',t.numero,'tipo',t.op_tipo,'estado',t.op_estado,
    'titulo',regexp_replace(t.titulo, '^OT-\d{4}-\d{3} · ', ''),'empresa_id',t.empresa_id,
    'empresa',(select e.nombre from crm.empresas e where e.id=t.empresa_id),'oportunidad_id',t.oportunidad_id,
    'inicio',t.inicio,'fin',t.fin,'vence',t.vence,'responsable',t.responsable,'tecnico',t.tecnico,'cantidad',t.cantidad,
    'direccion',t.direccion,'contacto_nombre',t.contacto_nombre,'contacto_telefono',t.contacto_telefono,
    'facturable',t.facturable,'cobro_uf',t.cobro_uf,'factura_ref',t.factura_ref,'descripcion',t.descripcion,
    'calendar_event_id',t.calendar_event_id,'conf_equipo',t.conf_equipo,'conf_stock',t.conf_stock,'conf_cliente',t.conf_cliente,
    'solicitud',t.solicitud,'solicitud_a',t.solicitud_a,'solicitud_desde',t.solicitud_desde,'asisma_ref',t.asisma_ref,
    'prioridad',t.prioridad,'creado_en',t.creado_en,'cerrado_en',t.cerrado_en,
    'vehiculos',(select count(*) from ops.ot_vehiculos v where v.tarea_id=t.id),
    'patentes',(select string_agg(v.patente, ', ' order by v.patente) from ops.ot_vehiculos v where v.tarea_id=t.id),
    'atrasada', t.op_estado not in ('realizada','verificada','cancelada') and t.vence < (now() at time zone 'America/Santiago')::date)
$f$;

-- Tablero: órdenes abiertas + realizadas del mes, indicadores, alertas, solicitudes y onboarding
create or replace function public.app_operacion()
 returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare hoy date := (now() at time zone 'America/Santiago')::date; r jsonb;
begin
  if not core.puede('blackgps') then raise exception 'Sin acceso a BlackGPS'; end if;
  with o as (
    select t.* from ops.tareas t where t.unidad='blackgps' and t.op_tipo is not null
      and (t.op_estado not in ('realizada','verificada','cancelada') or t.cerrado_en >= date_trunc('month', now()) - interval '15 days')
  )
  select jsonb_build_object(
    'hoy', hoy,
    'ordenes', coalesce((select jsonb_agg(ops.orden_json(o) order by o.vence, o.inicio nulls last, o.numero) from o), '[]'),
    'kpis', jsonb_build_object(
      'por_agendar', (select count(*) from o where op_estado='por_agendar'),
      'por_agendar_vencidas', (select count(*) from o where op_estado='por_agendar' and vence < hoy),
      'por_confirmar', (select count(*) from o where op_estado='por_confirmar'),
      'agendadas', (select count(*) from o where op_estado in ('agendada','confirmada')),
      'agendadas_hoy', (select count(*) from o where op_estado in ('agendada','confirmada','por_confirmar') and (inicio at time zone 'America/Santiago')::date = hoy),
      'agendadas_con_calendar', (select count(*) from o where op_estado in ('agendada','confirmada') and calendar_event_id is not null),
      'en_curso', (select count(*) from o where op_estado in ('en_curso','con_problema')),
      'realizadas_mes', (select count(*) from o where op_estado in ('realizada','verificada') and cerrado_en >= date_trunc('month', now()))),
    'onboarding', coalesce((select jsonb_agg(x order by x->>'empresa') from (
        select jsonb_build_object('empresa_id', t.empresa_id, 'empresa', max(e.nombre),
          'pasos', count(*), 'hechos', count(*) filter (where t.op_estado in ('realizada','verificada')),
          'siguiente', (select regexp_replace(s.titulo, '^OT-\d{4}-\d{3} · ', '') from ops.tareas s where s.empresa_id=t.empresa_id and s.op_tipo in ('alta_plataforma','instalacion','configuracion','reunion_onboarding','revision_30d') and s.op_estado not in ('realizada','verificada','cancelada') order by s.vence, s.numero limit 1)) x
        from ops.tareas t join crm.empresas e on e.id=t.empresa_id
        where t.unidad='blackgps' and t.op_tipo in ('alta_plataforma','configuracion','reunion_onboarding','revision_30d')
        group by t.empresa_id
        having count(*) filter (where t.op_estado not in ('realizada','verificada','cancelada')) > 0) q), '[]')
  ) into r;
  return r;
end $f$;

-- Detalle de una orden con vehículos, plan del cliente e historial
create or replace function public.app_operacion_orden(p_id uuid)
 returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare t ops.tareas;
begin
  if not core.puede('blackgps') then raise exception 'Sin acceso a BlackGPS'; end if;
  select * into t from ops.tareas where id = p_id and op_tipo is not null;
  if not found then raise exception 'Orden no encontrada'; end if;
  return ops.orden_json(t) || jsonb_build_object(
    'vehiculos_det', coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'patente',v.patente,'marca',v.marca,'modelo',v.modelo,'anio',v.anio,'equipo',v.equipo,'imei',v.imei,'estado',v.estado,'notas',v.notas) order by v.patente) from ops.ot_vehiculos v where v.tarea_id=t.id), '[]'),
    'plan', case when t.empresa_id is null then '[]'::jsonb else coalesce((select jsonb_agg(ops.orden_json(s) order by coalesce(s.inicio, s.vence::timestamptz), s.numero) from ops.tareas s where s.empresa_id=t.empresa_id and s.op_tipo is not null and (s.op_estado not in ('cancelada') ) and s.creado_en > now() - interval '120 days'), '[]') end,
    'historial', coalesce((select jsonb_agg(jsonb_build_object('en',ev.en,'accion',ev.accion,'autor',ev.autor,'cambio',ev.cambio) order by ev.en desc) from (select * from core.eventos e2 where e2.tabla in ('tareas','ops.tareas') and e2.registro_id = t.id order by e2.en desc limit 30) ev), '[]'));
end $f$;

-- Crear o editar una orden (campos permitidos), confirmaciones y estado
create or replace function public.app_operacion_guardar(p jsonb)
 returns uuid language plpgsql security definer set search_path to '' as $f$
declare v_id uuid := nullif(p->>'id','')::uuid;
begin
  if not core.puede('blackgps') then raise exception 'Sin acceso a BlackGPS'; end if;
  if v_id is null then
    if coalesce(p->>'titulo','') = '' then raise exception 'Escribe qué hay que hacer'; end if;
    insert into ops.tareas (titulo, unidad, op_tipo, empresa_id, responsable, origen, creado_por, prioridad)
    values (p->>'titulo', 'blackgps', coalesce(nullif(p->>'tipo',''),'instalacion'), nullif(p->>'empresa_id','')::uuid,
            coalesce(nullif(p->>'responsable',''),'Tamara Cisterna'), 'operacion:app', coalesce(core.autor(),'app'), 'media')
    returning id into v_id;
  end if;
  update ops.tareas t set
    titulo = case when p ? 'titulo' and coalesce(p->>'titulo','') <> '' then coalesce(t.numero||' · ','')||(p->>'titulo') else t.titulo end,
    op_tipo = case when p ? 'tipo' then coalesce(nullif(p->>'tipo',''), t.op_tipo) else t.op_tipo end,
    empresa_id = case when p ? 'empresa_id' then nullif(p->>'empresa_id','')::uuid else t.empresa_id end,
    inicio = case when p ? 'inicio' then nullif(p->>'inicio','')::timestamptz else t.inicio end,
    fin = case when p ? 'fin' then nullif(p->>'fin','')::timestamptz else t.fin end,
    responsable = case when p ? 'responsable' then nullif(p->>'responsable','') else t.responsable end,
    tecnico = case when p ? 'tecnico' then nullif(p->>'tecnico','') else t.tecnico end,
    cantidad = case when p ? 'cantidad' then nullif(p->>'cantidad','')::int else t.cantidad end,
    direccion = case when p ? 'direccion' then nullif(p->>'direccion','') else t.direccion end,
    contacto_nombre = case when p ? 'contacto_nombre' then nullif(p->>'contacto_nombre','') else t.contacto_nombre end,
    contacto_telefono = case when p ? 'contacto_telefono' then nullif(p->>'contacto_telefono','') else t.contacto_telefono end,
    descripcion = case when p ? 'descripcion' then nullif(p->>'descripcion','') else t.descripcion end,
    solicitud = case when p ? 'solicitud' then nullif(p->>'solicitud','') else t.solicitud end,
    solicitud_a = case when p ? 'solicitud_a' then nullif(p->>'solicitud_a','') else t.solicitud_a end,
    calendar_event_id = case when p ? 'calendar_event_id' then nullif(p->>'calendar_event_id','') else t.calendar_event_id end,
    calendar_id = case when p ? 'calendar_event_id' and nullif(p->>'calendar_event_id','') is not null then coalesce(t.calendar_id,'felipe.montecinos@blackgps.cl') else t.calendar_id end,
    actualizado_en = now()
  where t.id = v_id and t.unidad = 'blackgps' and t.op_tipo is not null;
  return v_id;
end $f$;

create or replace function public.app_operacion_confirmar(p_id uuid, p_que text, p_valor boolean default true)
 returns void language plpgsql security definer set search_path to '' as $f$
begin
  if not core.puede('blackgps') then raise exception 'Sin acceso a BlackGPS'; end if;
  if p_que not in ('equipo','stock','cliente') then raise exception 'Confirmación no válida'; end if;
  update ops.tareas set
    conf_equipo = case when p_que='equipo' then case when p_valor then now() end else conf_equipo end,
    conf_stock = case when p_que='stock' then case when p_valor then now() end else conf_stock end,
    conf_cliente = case when p_que='cliente' then case when p_valor then now() end else conf_cliente end,
    actualizado_en = now()
  where id = p_id and unidad='blackgps' and op_tipo is not null;
end $f$;

create or replace function public.app_operacion_estado(p_id uuid, p_estado text)
 returns void language plpgsql security definer set search_path to '' as $f$
begin
  if not core.puede('blackgps') then raise exception 'Sin acceso a BlackGPS'; end if;
  if p_estado not in ('por_agendar','por_confirmar','agendada','en_curso','realizada','verificada','con_problema','cancelada') then raise exception 'Estado no válido'; end if;
  update ops.tareas set op_estado = p_estado, actualizado_en = now() where id = p_id and unidad='blackgps' and op_tipo is not null;
end $f$;

create or replace function public.app_operacion_vehiculo(p jsonb)
 returns void language plpgsql security definer set search_path to '' as $f$
begin
  if not core.puede('blackgps') then raise exception 'Sin acceso a BlackGPS'; end if;
  if nullif(p->>'id','') is null then
    insert into ops.ot_vehiculos (tarea_id, patente, marca, modelo, equipo, imei, estado)
    values ((p->>'tarea_id')::uuid, upper(replace(p->>'patente',' ','')), nullif(p->>'marca',''), nullif(p->>'modelo',''), nullif(p->>'equipo',''), nullif(p->>'imei',''), coalesce(nullif(p->>'estado',''),'pendiente'));
  else
    update ops.ot_vehiculos set imei = coalesce(nullif(p->>'imei',''), imei), estado = coalesce(nullif(p->>'estado',''), estado), actualizado_en = now()
    where id = (p->>'id')::uuid;
  end if;
end $f$;

grant execute on function public.app_operacion(), public.app_operacion_orden(uuid), public.app_operacion_guardar(jsonb),
  public.app_operacion_confirmar(uuid, text, boolean), public.app_operacion_estado(uuid, text), public.app_operacion_vehiculo(jsonb) to authenticated;
revoke execute on function public.app_operacion(), public.app_operacion_orden(uuid), public.app_operacion_guardar(jsonb),
  public.app_operacion_confirmar(uuid, text, boolean), public.app_operacion_estado(uuid, text), public.app_operacion_vehiculo(jsonb) from anon, public;

-- Alerta del tablero: suma propuestas sin respuesta del cliente > 48 h y agendadas sin evento en Calendar
create or replace function ops.alerta_operacion()
 returns void language plpgsql security definer set search_path to '' as $function$
declare n int; det text; tit constant text := 'Operación BlackGPS con órdenes atrasadas (detección automática)';
begin
  select count(*), string_agg(x, ' · ') into n, det from (
    select numero||' '||titulo||' ('||semaforo||')' x from ops.v_operacion_bgps where semaforo in ('sin_agenda_3d','vencida_sin_cierre','problema')
    union all
    select t.numero||' esperando confirmación hace más de 48 h' from ops.tareas t where t.unidad='blackgps' and t.op_estado='por_confirmar' and t.actualizado_en < now() - interval '48 hours'
    union all
    select t.numero||' agendada sin evento en Calendar' from ops.tareas t where t.unidad='blackgps' and t.op_estado in ('agendada','confirmada') and t.calendar_event_id is null and t.inicio > now()
  ) q;
  if n > 0 then
    if exists (select 1 from dir.alertas where estado='abierta' and titulo=tit) then
      update dir.alertas set detalle = left(n||' órdenes: '||det, 900) where estado='abierta' and titulo=tit;
    else
      insert into dir.alertas(unidad, agente, prioridad, titulo, detalle) values ('blackgps','operaciones','media',tit,left(n||' órdenes: '||det, 900));
    end if;
  else
    update dir.alertas set estado='resuelta', resuelta_en=now() where estado='abierta' and titulo=tit;
  end if;
end $function$;
