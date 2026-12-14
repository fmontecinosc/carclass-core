-- core_v99 · Clientes BlackGPS activos según la planilla de control (Felipe 14-dic)
-- Un cliente BlackGPS es activo si factura en el mes en curso (FACTURACION_MENSUAL) o tiene contrato «Activo» (CONTRATOS).
-- Antes, Clientes solo marcaba «Cliente» con ops.contratos_gps (congelado desde el 29-oct) u oportunidad ganada,
-- y la línea BlackGPS solo mostraba fichas con oportunidad BlackGPS.

create or replace function core.bgps_ruts_activos()
returns setof text language sql stable security definer set search_path = '' as $$
  select distinct r from (
    select bgps.rut(rut) r from bgps.v_facturas where hoja = 'mes_en_curso' and rut is not null
    union select bgps.rut(rut) from bgps.v_contratos where estado ilike 'activo%' and rut is not null
  ) x where r is not null and core.puede('blackgps')
$$;
revoke all on function core.bgps_ruts_activos() from public, anon;
grant execute on function core.bgps_ruts_activos() to authenticated;

create or replace function public.app_empresas(p_q text default null, p_filtro text default null, p_pagina integer default 0)
returns jsonb language sql stable set search_path = '' as $function$
  with act as (select r from core.bgps_ruts_activos() r),
  f as (
    select e.*,
      (select string_agg(distinct u, ',') from (
         select o.unidad u from crm.oportunidades o where o.empresa_id = e.id
         union select 'blackgps' where e.rut in (select r from act)
            or exists (select 1 from ops.contratos_gps g where g.empresa_id = e.id)) uu) unidades,
      (select o.etapa from crm.oportunidades o where o.empresa_id = e.id and o.estado = 'abierta' order by o.actualizado_en desc limit 1) etapa,
      (e.rut in (select r from act) or exists (select 1 from ops.contratos_gps g where g.empresa_id = e.id and g.estado = 'activo')) cliente_gps,
      exists (select 1 from crm.oportunidades o where o.empresa_id = e.id and o.estado = 'ganada') ganada
    from crm.empresas e
    where (p_q is null or p_q = '' or e.rut = core.norm_rut(p_q) or e.nombre ilike '%'||p_q||'%' or e.nombre_norm like '%'||core.norm_txt(p_q)||'%' or e.comuna ilike '%'||p_q||'%' or e.rubro ilike '%'||p_q||'%'))
  select jsonb_build_object(
    'total', (select count(*) from f where p_filtro is null or (p_filtro='clientes' and (cliente_gps or ganada)) or (p_filtro='prospectos' and not (cliente_gps or ganada)) or (p_filtro='personas' and tipo='persona')),
    'filas', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nombre',nombre,'rut',rut,'tipo',tipo,'rubro',rubro,'flota',tamano_flota,'comuna',comuna,'region',region,
              'telefono',telefono,'email',email,'unidades',unidades,'etapa',etapa,'cliente',cliente_gps or ganada) order by nombre)
       from (select * from f where p_filtro is null or (p_filtro='clientes' and (cliente_gps or ganada)) or (p_filtro='prospectos' and not (cliente_gps or ganada)) or (p_filtro='personas' and tipo='persona')
             order by nombre offset greatest(p_pagina,0)*50 limit 50) x), '[]'))
$function$;

-- Lihuel factura desde diciembre y no tenía ficha
insert into crm.empresas (rut, nombre, tipo, origen)
select '771675433', 'Construcciones y Casas Lihuel SpA', 'empresa', 'factura_gps'
where not exists (select 1 from crm.empresas where rut = '771675433');
