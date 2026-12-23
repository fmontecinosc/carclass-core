-- core_v124 · Cuadre de equipos BlackGPS (Felipe 22-12)
-- Dos medidas con nombre claro:
--   * Equipos facturados del mes: líneas de FACTURACION_MENSUAL (copia en bgps.hojas), sin Anulada, Excepción ni Por confirmar.
--     GPS (GPS y GPS + CC), cámaras (video telemática) y suspendidos, por cliente (RUT).
--   * Equipos en plataforma: última foto del panel de partner (bgps.plataforma_clientes / plataforma_equipos), por RUT.
-- La diferencia por cliente lleva un motivo legible. Cada sincronización de la planilla guarda la foto del mes
-- en bgps.equipos_mes, así queda la historia «facturados del mes» frente a «en plataforma» mes a mes.
-- La tarjeta BlackGPS del Grupo (app_lineas) y core.v_mrr_blackgps dejan de leer ops.contratos_gps (congelado
-- desde el 29-oct) y pasan a la planilla.

create or replace view bgps.v_equipos_cuadre as
with f as (
  select rut, max(empresa) empresa, min(mes) mes,
    coalesce(sum(dispositivos) filter (where servicio in ('GPS', 'GPS + CC')), 0)::int facturados,
    coalesce(sum(dispositivos) filter (where servicio ilike 'VIDEO%'), 0)::int camaras,
    coalesce(sum(dispositivos) filter (where servicio = 'EQUIPOS SUSPENDIDOS'), 0)::int suspendidos,
    coalesce(sum(monto_real), 0)::bigint mrr
  from bgps.v_facturas
  where hoja = 'mes_en_curso' and rut is not null
    and coalesce(estado, '') not in ('Anulada', 'Excepción', 'Por confirmar')
  group by rut
), p as (
  select c.id, c.nombre, c.estado, bgps.rut(c.info ->> 'reg_nr') rut, c.cargado_en,
    count(e.imei)::int total,
    (count(e.imei) filter (where e.estado = 'on'))::int activos,
    (count(e.imei) filter (where e.estado is distinct from 'on'))::int sin_datos
  from bgps.plataforma_clientes c
  left join bgps.plataforma_equipos e on e.cliente_id = c.id
  where c.nombre !~* 'cuenta master'
  group by c.id, c.nombre, c.estado, c.info, c.cargado_en
)
select
  coalesce(f.rut, p.rut) rut,
  coalesce(f.empresa, p.nombre) empresa,
  f.mes,
  p.id plataforma_id, p.nombre plataforma_nombre, p.estado plataforma_estado,
  coalesce(f.facturados, 0) facturados,
  coalesce(f.camaras, 0) camaras,
  coalesce(f.suspendidos, 0) suspendidos,
  coalesce(f.facturados, 0) + coalesce(f.camaras, 0) + coalesce(f.suspendidos, 0) facturados_total,
  coalesce(f.mrr, 0) mrr,
  coalesce(p.total, 0) plataforma_total,
  coalesce(p.activos, 0) plataforma_activos,
  coalesce(p.sin_datos, 0) plataforma_sin_datos,
  coalesce(p.total, 0) - (coalesce(f.facturados, 0) + coalesce(f.camaras, 0) + coalesce(f.suspendidos, 0)) diferencia,
  case
    when p.id is null then 'Facturado, sin cuenta en la plataforma'
    when p.estado = 'BLOQUEADO' then 'Cuenta bloqueada (baja o no pago)'
    when p.estado = 'PRUEBA' then 'Cuenta de prueba'
    when p.rut = '768986991' then 'Cuenta propia (Carclass)'
    when f.rut is null and bgps.num(left(p.rut, length(p.rut) - 1)) < 50000000 then 'Particular sin factura (PAC Mercado Pago)'
    when f.rut is null then 'En plataforma sin factura del mes'
    when coalesce(p.total, 0) > coalesce(f.facturados, 0) + coalesce(f.camaras, 0) + coalesce(f.suspendidos, 0) then 'Más equipos en plataforma que facturados'
    when coalesce(p.total, 0) < coalesce(f.facturados, 0) + coalesce(f.camaras, 0) + coalesce(f.suspendidos, 0) then 'Más facturados que en plataforma'
    else 'Cuadra'
  end motivo,
  p.cargado_en plataforma_foto
from f
full join p on p.rut = f.rut;

create table if not exists bgps.equipos_mes (
  mes date not null,
  clave text not null,
  rut text,
  empresa text,
  plataforma_id text,
  facturados int not null default 0,
  camaras int not null default 0,
  suspendidos int not null default 0,
  facturados_total int not null default 0,
  mrr bigint not null default 0,
  plataforma_total int not null default 0,
  plataforma_activos int not null default 0,
  diferencia int not null default 0,
  motivo text,
  plataforma_foto timestamptz,
  actualizado_en timestamptz not null default now(),
  primary key (mes, clave)
);
alter table bgps.equipos_mes enable row level security;
comment on table bgps.equipos_mes is 'Foto mensual del cuadre de equipos BlackGPS: facturados del mes (planilla) frente a equipos en la plataforma. Se actualiza en cada sincronización mientras el mes está en FACTURACION_MENSUAL; al pasar al mes siguiente queda congelada.';

create or replace function bgps.equipos_foto()
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare v_mes date; n int;
begin
  select max(mes) into v_mes from bgps.v_facturas where hoja = 'mes_en_curso';
  if v_mes is null then return 0; end if;
  insert into bgps.equipos_mes (mes, clave, rut, empresa, plataforma_id, facturados, camaras, suspendidos, facturados_total, mrr,
                                plataforma_total, plataforma_activos, diferencia, motivo, plataforma_foto, actualizado_en)
  select v_mes, coalesce(q.rut, 'pl:' || q.plataforma_id), q.rut, q.empresa, q.plataforma_id, q.facturados, q.camaras, q.suspendidos,
         q.facturados_total, q.mrr, q.plataforma_total, q.plataforma_activos, q.diferencia, q.motivo, q.plataforma_foto, now()
  from bgps.v_equipos_cuadre q
  where coalesce(q.rut, q.plataforma_id) is not null
  on conflict (mes, clave) do update set
    rut = excluded.rut, empresa = excluded.empresa, plataforma_id = excluded.plataforma_id,
    facturados = excluded.facturados, camaras = excluded.camaras, suspendidos = excluded.suspendidos,
    facturados_total = excluded.facturados_total, mrr = excluded.mrr,
    plataforma_total = excluded.plataforma_total, plataforma_activos = excluded.plataforma_activos,
    diferencia = excluded.diferencia, motivo = excluded.motivo, plataforma_foto = excluded.plataforma_foto,
    actualizado_en = now();
  get diagnostics n = row_count;
  return n;
end $$;

-- Cada sincronización de la planilla (bgps_sync escribe bgps.hojas) refresca la foto del mes.
-- Si la foto falla, la sincronización sigue.
create or replace function bgps.t_hojas_equipos_foto()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  begin
    perform bgps.equipos_foto();
  exception when others then
    raise warning 'bgps.equipos_foto falló: %', sqlerrm;
  end;
  return null;
end $$;

create trigger t_hojas_equipos_foto after insert or update on bgps.hojas
  for each statement execute function bgps.t_hojas_equipos_foto();

-- RPC para la app (Gestión BlackGPS → Equipos)
create or replace function public.app_bgps_equipos()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare fin boolean := core.ve_finanzas();
begin
  perform core.exigir_usuario();
  if not core.puede('blackgps') then raise exception 'Sin acceso a BlackGPS'; end if;
  return jsonb_build_object(
    'mes', (select max(mes) from bgps.v_facturas where hoja = 'mes_en_curso'),
    'plataforma_foto', (select max(cargado_en) from bgps.plataforma_clientes),
    'totales', (select jsonb_build_object(
        'facturados', sum(facturados), 'camaras', sum(camaras), 'suspendidos', sum(suspendidos),
        'facturados_total', sum(facturados_total), 'plataforma_total', sum(plataforma_total),
        'plataforma_activos', sum(plataforma_activos), 'plataforma_sin_datos', sum(plataforma_sin_datos),
        'diferencia', sum(diferencia),
        'clientes_facturados', count(*) filter (where facturados_total > 0))
      from bgps.v_equipos_cuadre),
    'filas', (select coalesce(jsonb_agg(jsonb_build_object(
        'empresa', q.empresa, 'rut', q.rut, 'plataforma', q.plataforma_nombre, 'estado_plataforma', q.plataforma_estado,
        'facturados', q.facturados, 'camaras', q.camaras, 'suspendidos', q.suspendidos, 'facturados_total', q.facturados_total,
        'plataforma_total', q.plataforma_total, 'plataforma_activos', q.plataforma_activos, 'plataforma_sin_datos', q.plataforma_sin_datos,
        'diferencia', q.diferencia, 'motivo', q.motivo, 'mrr', case when fin then q.mrr end,
        'empresa_id', (select e.id from crm.empresas e where bgps.rut(e.rut) = q.rut limit 1))
        order by (q.diferencia <> 0) desc, abs(q.diferencia) desc, q.facturados_total desc), '[]')
      from bgps.v_equipos_cuadre q),
    'historia', (select coalesce(jsonb_agg(h order by h.mes), '[]') from (
        select mes, sum(facturados) facturados, sum(camaras) camaras, sum(suspendidos) suspendidos,
               sum(facturados_total) facturados_total, sum(plataforma_total) plataforma_total, max(actualizado_en) actualizado_en
        from bgps.equipos_mes group by mes) h)
  );
end $$;
revoke all on function public.app_bgps_equipos() from public, anon;
grant execute on function public.app_bgps_equipos() to authenticated;

-- Indicador consolidado BlackGPS desde la planilla (reemplaza ops.contratos_gps, congelado desde el 29-oct).
create or replace view core.v_mrr_blackgps as
select
  (select count(*) from bgps.v_equipos_cuadre where facturados_total > 0)::bigint as clientes_activos,
  (select coalesce(sum(facturados + camaras), 0) from bgps.v_equipos_cuadre)::bigint as equipos_activos,
  (select coalesce(sum(coalesce(monto_real, 0)), 0) from bgps.v_facturas where hoja = 'mes_en_curso')::numeric as mrr,
  (select row_to_json(x.*) from (select mes, equipos_alta, clientes_activos, mrr from ops.cierres_mensuales
     where unidad = 'blackgps' order by mes desc limit 1) x) as ultimo_cierre;

-- Resumen BlackGPS para la tarjeta del Grupo. security definer: authenticated no tiene uso del esquema bgps.
create or replace function core.bgps_resumen_equipos()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  with q as (select * from bgps.v_equipos_cuadre), t as (select coalesce(sum(mrr), 0) mrr from q)
  select jsonb_build_object(
    'equipos', (select coalesce(sum(facturados + camaras), 0) from q),
    'equipos_suspendidos', (select coalesce(sum(suspendidos), 0) from q),
    'equipos_plataforma', (select coalesce(sum(plataforma_total), 0) from q),
    'equipos_mes', (select max(mes) from bgps.v_facturas where hoja = 'mes_en_curso'),
    'plataforma_foto', (select max(cargado_en) from bgps.plataforma_clientes),
    'clientes', (select count(*) from q where facturados_total > 0),
    'mrr', (select mrr from t),
    'top', (select coalesce(jsonb_agg(x.j order by x.m desc), '[]') from (
        select q.mrr m, jsonb_build_object('empresa', q.empresa, 'empresa_id', (select e.id from crm.empresas e where bgps.rut(e.rut) = q.rut limit 1),
          'equipos', q.facturados + q.camaras, 'valor', q.mrr, 'pct', round(100.0 * q.mrr / nullif((select mrr from t), 0), 1)) j
        from q where q.mrr > 0 order by q.mrr desc limit 5) x));
$$;
revoke all on function core.bgps_resumen_equipos() from public, anon;
grant execute on function core.bgps_resumen_equipos() to authenticated;

-- Tarjeta BlackGPS del Grupo: equipos, clientes, MRR y concentración desde la planilla del mes.
CREATE OR REPLACE FUNCTION public.app_lineas(p_desde date, p_hasta date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare r jsonb; fin boolean := core.ve_finanzas(); mes0 date := date_trunc('month', current_date)::date; eq jsonb;
begin
  perform core.exigir_usuario();
  r := jsonb_build_object('metas', (select coalesce(jsonb_object_agg(unidad || '.' || kpi, jsonb_build_object('meta',meta,'etiqueta',etiqueta,'vence',vence,'periodo',periodo)), '{}') from core.metas));
  r := r || jsonb_build_object('comun', (select coalesce(jsonb_object_agg(u, x), '{}') from (
    select u, jsonb_build_object(
      'leads', (select count(*) from crm.oportunidades o where o.unidad = any(us) and o.creado_en >= p_desde and o.creado_en < p_hasta + 1 and coalesce(o.canal,'') <> 'prospeccion_blackgps'),
      'ganadas', (select count(*) from crm.oportunidades o where o.unidad = any(us) and o.estado = 'ganada' and o.cerrado_en >= p_desde and o.cerrado_en < p_hasta + 1),
      'abiertas', (select count(*) from crm.oportunidades o where o.unidad = any(us) and o.estado = 'abierta'),
      'vencidas', (select count(*) from crm.oportunidades o where o.unidad = any(us) and o.estado = 'abierta' and o.proxima_fecha < current_date),
      'bandeja', (select count(*) from crm.oportunidades o where o.unidad = any(us) and o.estado = 'abierta' and o.primera_respuesta_en is null and (o.etapa in ('nuevo','pre_revision') or o.canal in ('web','whatsapp','meta','google','landing'))),
      'por_etapa', (select coalesce(jsonb_agg(jsonb_build_object('etapa',z.etapa,'flujo',z.flujo,'n',z.n)), '[]') from (select o.etapa, o.flujo, count(*) n from crm.oportunidades o where o.unidad = any(us) and o.estado='abierta' group by 1,2) z)
    ) x from (select u, case when u = 'blackgps' then array['blackgps','somosb2b'] else array[u] end us from unnest(array['blackgps','carclass','nom','carwash']) u) uu where core.puede(u)) s));

  if core.puede('blackgps') then
    eq := core.bgps_resumen_equipos();
    r := r || jsonb_build_object('blackgps', jsonb_build_object(
      'equipos', eq->'equipos', 'equipos_suspendidos', eq->'equipos_suspendidos', 'equipos_plataforma', eq->'equipos_plataforma',
      'equipos_mes', eq->'equipos_mes', 'plataforma_foto', eq->'plataforma_foto', 'clientes', eq->'clientes',
      'mrr', case when fin then eq->'mrr' end,
      'riesgo', (select coalesce(jsonb_agg(jsonb_build_object('empresa',e.nombre,'empresa_id',e.id,'riesgo',g.riesgo_churn,'equipos',g.equipos,'valor', case when fin then g.valor_mensual end)
                   order by (g.riesgo_churn='alto') desc, g.valor_mensual desc), '[]')
                 from ops.contratos_gps g join crm.empresas e on e.id = g.empresa_id where g.estado='activo' and g.riesgo_churn in ('alto','medio')),
      'top', case when fin then eq->'top' end,
      'llamadas_hoy', (select count(*) from crm.actividades a join crm.oportunidades o on o.id = a.oportunidad_id where o.unidad in ('blackgps','somosb2b') and a.tipo='llamada' and a.fecha >= current_date),
      'llamadas_7d', (select count(*) from crm.actividades a join crm.oportunidades o on o.id = a.oportunidad_id where o.unidad in ('blackgps','somosb2b') and a.tipo='llamada' and a.fecha >= current_date - 6),
      'reuniones_hoy', (select count(*) from crm.actividades a join crm.oportunidades o on o.id = a.oportunidad_id where o.unidad in ('blackgps','somosb2b') and a.resultado in ('reunion','reunion_agendada') and a.fecha >= current_date),
      'reuniones_7d', (select count(*) from crm.actividades a join crm.oportunidades o on o.id = a.oportunidad_id where o.unidad in ('blackgps','somosb2b') and a.resultado in ('reunion','reunion_agendada') and a.fecha >= current_date - 6),
      'cuentas_clave', (select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'empresa',e.nombre,'empresa_id',e.id,'etapa',o.etapa,'flota',e.tamano_flota,'proxima_fecha',o.proxima_fecha,'proxima_accion',o.proxima_accion)
                   order by e.tamano_flota desc nulls last), '[]')
                 from crm.oportunidades o join crm.empresas e on e.id = o.empresa_id
                 where o.unidad in ('blackgps','somosb2b') and o.estado='abierta' and o.etapa in ('reunion_por_agendar','en_asisma','onboarding') and coalesce(e.tamano_flota,0) >= 50)
    ));
  end if;

  if core.puede('carclass') then
    r := r || jsonb_build_object('carclass', jsonb_build_object(
      'cotizadas', (select count(*) from crm.oportunidades where unidad='carclass' and estado='abierta' and etapa in ('cotizado','negociando')),
      'sin_seguimiento', (select count(*) from crm.oportunidades o where o.unidad='carclass' and o.estado='abierta' and o.etapa in ('cotizado','negociando')
                          and coalesce((select max(a.fecha) from crm.actividades a where a.oportunidad_id=o.id and a.tipo<>'sistema'), o.actualizado_en) < now() - interval '48 hours'),
      'agendados', (select count(*) from crm.oportunidades where unidad='carclass' and estado='abierta' and etapa = 'agendado'),
      'en_taller', (select count(*) from crm.oportunidades where unidad='carclass' and estado='abierta' and etapa = 'en_taller'),
      'cot_vistas', (select count(*) from crm.cotizaciones where unidad='carclass' and estado='vista'),
      'cot_pendientes', (select count(*) from crm.cotizaciones where unidad='carclass' and estado in ('enviada','vista'))
    ) || case when fin then jsonb_build_object(
      'venta_mes', (select coalesce(sum(monto),0) from fin.ventas where unidad='carclass' and fecha >= mes0),
      'costo_mes', (select coalesce(sum(c.monto),0) from fin.costos c join fin.ventas v on v.id = c.venta_id where v.unidad='carclass' and v.fecha >= mes0),
      'n_mes', (select count(*) from fin.ventas where unidad='carclass' and fecha >= mes0),
      'ultima_venta', (select max(fecha) from fin.ventas where unidad='carclass'),
      'ticket_12m', (select round(avg(monto)) from fin.ventas where unidad='carclass' and fecha >= current_date - 365),
      'mezcla', (select coalesce(jsonb_agg(jsonb_build_object('tipo',m.t,'venta',m.venta,'margen',m.venta - m.costo,'n',m.n) order by m.venta desc), '[]') from (
          select core.tipo_servicio(v.descripcion) t, sum(v.monto) venta, sum((select coalesce(sum(c.monto),0) from fin.costos c where c.venta_id=v.id)) costo, count(*) n
          from fin.ventas v where v.unidad='carclass' and v.fecha >= current_date - 365 group by 1) m),
      'meses', (select coalesce(jsonb_agg(jsonb_build_object('mes',to_char(gs,'YYYY-MM'),'venta',(select coalesce(sum(v.monto),0) from fin.ventas v where v.unidad='carclass' and date_trunc('month',v.fecha)=gs)) order by gs), '[]')
          from generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month') gs)
    ) else '{}'::jsonb end);
  end if;

  if core.puede('nom') then
    r := r || jsonb_build_object('nom', jsonb_build_object(
      'stock', (select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'patente',v.patente,'auto',concat_ws(' ',v.marca,v.modelo,v.anio),'km',v.km,'modalidad',v.modalidad,
                 'precio',v.precio_publicado,'dias',current_date - v.fecha_ingreso,'inspeccion',core.nom_inspeccion(v.patente)) order by v.fecha_ingreso), '[]')
                 from ops.vehiculos v where v.modalidad in ('consignacion','compra_directa') and v.estado in ('disponible','publicado','reservado','evaluacion')),
      'consignantes', (select count(*) from crm.oportunidades where unidad='nom' and flujo='consignante' and estado='abierta'),
      'compradores', (select count(*) from crm.oportunidades where unidad='nom' and flujo='comprador' and estado='abierta'),
      'revisiones', (select count(*) from crm.oportunidades where unidad='nom' and estado='abierta' and etapa='revision_agendada'),
      'visitas', (select count(*) from crm.oportunidades where unidad='nom' and estado='abierta' and etapa='visita_agendada'),
      'ventas_mes', (select count(*) from crm.oportunidades where unidad='nom' and estado='ganada' and cerrado_en >= mes0)
    ) || case when fin then jsonb_build_object(
      'ingreso_mes', (select coalesce(sum(monto),0) from fin.ventas where unidad='nom' and fecha >= mes0),
      'ventas_fin_mes', (select count(*) from fin.ventas where unidad='nom' and fecha >= mes0),
      'ultima_venta', (select max(fecha) from fin.ventas where unidad='nom')) else '{}'::jsonb end);
  end if;

  if core.puede('carwash') then
    r := r || jsonb_build_object('carwash', jsonb_build_object(
      'agenda_7d', (select coalesce(jsonb_agg(jsonb_build_object('fecha', d.d::date, 'n', (select count(*) from crm.oportunidades o where o.unidad='carwash' and o.estado='abierta' and o.etapa='agendado' and o.proxima_fecha = d.d::date)) order by d.d), '[]')
                    from generate_series(current_date, current_date + 6, interval '1 day') d(d)),
      'atendidos_30d', (select count(*) from crm.oportunidades where unidad='carwash' and estado='ganada' and cerrado_en >= current_date - 30),
      'recompra', (select count(*) from crm.oportunidades o where o.unidad='carwash' and o.estado='ganada' and o.cerrado_en < now() - interval '30 days'
                   and not exists (select 1 from crm.oportunidades x where x.empresa_id=o.empresa_id and x.unidad='carwash' and x.creado_en > o.cerrado_en))
    ) || case when fin then jsonb_build_object('venta_mes', (select coalesce(sum(monto),0) from fin.ventas where unidad='carwash' and fecha >= mes0)) else '{}'::jsonb end);
  end if;
  return r;
end $function$;

select bgps.equipos_foto();
