-- core_v95 · Finanzas por línea de negocio y roles por usuario (App 2.20.0, Felipe 10-dic)
-- 1) Quien ve finanzas sin ser dueño solo ve las líneas que tiene asignadas (no el grupo completo,
--    salvo que tenga 'grupo' en sus unidades).
-- 2) app_flujo acepta p_unidad: cobros, pagos y movimientos de esa línea, sin saldo bancario
--    (las cuentas son del grupo).
-- 3) app_usuario_guardar: el dueño asigna rol, líneas, acceso a finanzas y estado a cada usuario.

create or replace function core.exigir_finanzas_unidad(p_unidad text)
returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if not core.ve_finanzas() then raise exception 'Sin acceso a finanzas'; end if;
  if core.es_dueno() then return; end if;
  if exists (select 1 from core.usuarios u where u.user_id = auth.uid() and u.activo
             and ('grupo' = any(u.unidades) or (p_unidad is not null and p_unidad = any(u.unidades)))) then return; end if;
  raise exception 'Sin acceso a las finanzas de esta línea';
end $$;

create or replace function public.app_eerr(p_desde date, p_hasta date, p_periodo text default 'mes', p_unidad text default null, p_neto boolean default true)
returns jsonb language plpgsql stable set search_path to '' as $function$
begin
  perform core.exigir_finanzas_unidad(p_unidad);
  return jsonb_build_object(
    'periodos', (select coalesce(jsonb_agg(distinct core.periodo(g::date, p_periodo) order by core.periodo(g::date, p_periodo)), '[]')
                 from generate_series(p_desde, p_hasta, interval '1 day') g),
    'filas', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('seccion','ingresos','unidad',unidad,'concepto',core.modalidad_txt(modalidad),'periodo',core.periodo(fecha,p_periodo),
             'monto', sum(case when p_neto then monto_neto else monto end), 'n', count(*)) x
      from fin.ventas where fecha between p_desde and p_hasta and (p_unidad is null or unidad = p_unidad) group by unidad, core.modalidad_txt(modalidad), core.periodo(fecha,p_periodo)
      union all
      select jsonb_build_object('seccion', case when tipo = 'directo' then 'costos' else 'gastos' end,'unidad',unidad,'concepto',initcap(replace(coalesce(categoria,'otros'),'_',' ')),
             'periodo',core.periodo(fecha,p_periodo),'monto', sum(case when p_neto then monto_neto else monto end), 'n', count(*))
      from fin.costos where fecha between p_desde and p_hasta and (p_unidad is null or unidad = p_unidad)
      group by case when tipo = 'directo' then 'costos' else 'gastos' end, unidad, initcap(replace(coalesce(categoria,'otros'),'_',' ')), core.periodo(fecha,p_periodo)) s));
end $function$;

create or replace function public.app_fin_registros(p_tabla text, p_desde date, p_hasta date, p_unidad text default null)
returns jsonb language plpgsql stable set search_path to '' as $function$
begin
  perform core.exigir_finanzas_unidad(p_unidad);
  if p_tabla = 'ventas' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'fecha',v.fecha,'unidad',v.unidad,'cliente',coalesce(e.nombre,v.cliente_txt),'empresa_id',v.empresa_id,'documento',v.documento,
      'descripcion',v.descripcion,'modalidad',v.modalidad,'monto',v.monto,'monto_neto',v.monto_neto,'afecto_iva',v.afecto_iva,'estado_cobro',v.estado_cobro,'fecha_cobro',v.fecha_cobro,'origen',v.origen,
      'costos',(select coalesce(sum(c.monto),0) from fin.costos c where c.venta_id = v.id)) order by v.fecha desc, v.creado_en desc), '[]')
      from fin.ventas v left join crm.empresas e on e.id = v.empresa_id where v.fecha between p_desde and p_hasta and (p_unidad is null or v.unidad = p_unidad));
  elsif p_tabla = 'costos' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'fecha',c.fecha,'unidad',c.unidad,'tipo',c.tipo,'categoria',c.categoria,'proveedor',c.proveedor,'documento',c.documento,
      'descripcion',c.descripcion,'monto',c.monto,'monto_neto',c.monto_neto,'afecto_iva',c.afecto_iva,'estado_pago',c.estado_pago,'fecha_pago',c.fecha_pago,'venta_id',c.venta_id,'origen',c.origen) order by c.fecha desc, c.creado_en desc), '[]')
      from fin.costos c where c.fecha between p_desde and p_hasta and (p_unidad is null or c.unidad = p_unidad));
  elsif p_tabla = 'movimientos' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'fecha',m.fecha,'unidad',m.unidad,'tipo',m.tipo,'categoria',m.categoria,'descripcion',m.descripcion,'monto',m.monto,
      'documento',m.documento,'cuenta',k.nombre,'cuenta_id',m.cuenta_id) order by m.fecha desc), '[]')
      from fin.movimientos m left join fin.cuentas k on k.id = m.cuenta_id where m.fecha between p_desde and p_hasta and (p_unidad is null or m.unidad = p_unidad));
  end if;
  raise exception 'Tabla inválida';
end $function$;

drop function if exists public.app_flujo(date, date, text);
create or replace function public.app_flujo(p_desde date, p_hasta date, p_periodo text default 'mes', p_unidad text default null)
returns jsonb language plpgsql stable set search_path to '' as $function$
declare v_base date; v_saldo numeric; v_prev numeric;
begin
  perform core.exigir_finanzas_unidad(p_unidad);
  if p_unidad is null then
    select min(fecha_saldo), coalesce(sum(saldo_inicial),0) into v_base, v_saldo from fin.cuentas where activa;
    v_prev := case when v_base is null or v_base >= p_desde then 0 else
        (select coalesce(sum(monto),0) from fin.ventas where estado_cobro='cobrado' and coalesce(fecha_cobro,fecha) >= v_base and coalesce(fecha_cobro,fecha) < p_desde)
      - (select coalesce(sum(monto),0) from fin.costos where estado_pago='pagado' and coalesce(fecha_pago,fecha) >= v_base and coalesce(fecha_pago,fecha) < p_desde)
      + (select coalesce(sum(case when tipo='ingreso' then monto else -monto end),0) from fin.movimientos where fecha >= v_base and fecha < p_desde) end;
  else
    v_saldo := 0; v_prev := 0; -- las cuentas bancarias son del grupo: por línea se ve solo lo que entró y salió
  end if;
  return jsonb_build_object(
    'por_linea', p_unidad is not null,
    'saldo_inicial', v_saldo + v_prev,
    'cuentas', case when p_unidad is null then (select coalesce(jsonb_agg(to_jsonb(c) order by c.nombre), '[]') from fin.cuentas c where c.activa) else '[]'::jsonb end,
    'periodos', (select coalesce(jsonb_agg(distinct core.periodo(g::date, p_periodo) order by core.periodo(g::date, p_periodo)), '[]') from generate_series(p_desde, p_hasta, interval '1 day') g),
    'filas', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('seccion','cobros','concepto',unidad,'periodo',core.periodo(coalesce(fecha_cobro,fecha),p_periodo),'monto',sum(monto)) x
        from fin.ventas where estado_cobro='cobrado' and coalesce(fecha_cobro,fecha) between p_desde and p_hasta and (p_unidad is null or unidad = p_unidad)
        group by unidad, core.periodo(coalesce(fecha_cobro,fecha),p_periodo)
      union all
      select jsonb_build_object('seccion', case when tipo='directo' then 'pagos_costos' else 'pagos_gastos' end,'concepto',initcap(replace(coalesce(categoria,'otros'),'_',' ')),
             'periodo',core.periodo(coalesce(fecha_pago,fecha),p_periodo),'monto',sum(monto))
        from fin.costos where estado_pago='pagado' and coalesce(fecha_pago,fecha) between p_desde and p_hasta and (p_unidad is null or unidad = p_unidad)
        group by case when tipo='directo' then 'pagos_costos' else 'pagos_gastos' end, initcap(replace(coalesce(categoria,'otros'),'_',' ')), core.periodo(coalesce(fecha_pago,fecha),p_periodo)
      union all
      select jsonb_build_object('seccion', case when tipo='ingreso' then 'otros_ingresos' else 'otros_egresos' end,'concepto',initcap(replace(categoria,'_',' ')),'periodo',core.periodo(fecha,p_periodo),'monto',sum(monto))
        from fin.movimientos where fecha between p_desde and p_hasta and (p_unidad is null or unidad = p_unidad) group by tipo, categoria, core.periodo(fecha,p_periodo)) s),
    'por_cobrar', (select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'fecha',v.fecha,'unidad',v.unidad,'cliente',coalesce(e.nombre,v.cliente_txt),'documento',v.documento,
                   'descripcion',v.descripcion,'monto',v.monto,'dias',current_date - v.fecha) order by v.fecha), '[]')
                   from fin.ventas v left join crm.empresas e on e.id = v.empresa_id where v.estado_cobro <> 'cobrado' and (p_unidad is null or v.unidad = p_unidad)),
    'por_pagar', (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'fecha',c.fecha,'unidad',c.unidad,'proveedor',c.proveedor,'documento',c.documento,'descripcion',c.descripcion,
                   'monto',c.monto,'dias',current_date - c.fecha) order by c.fecha), '[]') from fin.costos c where c.estado_pago <> 'pagado' and (p_unidad is null or c.unidad = p_unidad)));
end $function$;
grant execute on function public.app_flujo(date, date, text, text) to authenticated;

-- Roles por usuario: el dueño asigna rol, líneas, finanzas y estado. No crea cuentas (eso sigue siendo una invitación aparte).
create or replace function public.app_usuario_guardar(p jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v_uid uuid; v_rol text := p->>'rol'; v_un text[];
begin
  if not core.es_dueno() then raise exception 'Solo el dueño administra el equipo'; end if;
  select a.id into v_uid from auth.users a where lower(a.email) = lower(p->>'email');
  if v_uid is null then raise exception 'No existe un usuario con ese correo'; end if;
  if v_uid = auth.uid() then raise exception 'No puedes cambiar tu propio rol desde aquí'; end if;
  if v_rol not in ('operador','ejecutivo') then raise exception 'Rol inválido (operador o ejecutivo)'; end if;
  select coalesce(array_agg(x), '{}') into v_un from jsonb_array_elements_text(coalesce(p->'unidades','[]')) x
    where x in ('blackgps','somosb2b','carclass','nom','carwash','grupo');
  if cardinality(v_un) = 0 then raise exception 'Asigna al menos una línea'; end if;
  -- BlackGPS y somosB2B van juntas
  if 'blackgps' = any(v_un) and not 'somosb2b' = any(v_un) then v_un := v_un || 'somosb2b'; end if;
  update core.usuarios set rol = v_rol, unidades = v_un, ve_finanzas = coalesce((p->>'ve_finanzas')::boolean, false),
         activo = coalesce((p->>'activo')::boolean, true), nombre = coalesce(nullif(p->>'nombre',''), nombre)
   where user_id = v_uid;
  if not found then raise exception 'Ese correo no está habilitado en Core'; end if;
  insert into core.eventos (tabla, registro_id, accion, cambio, autor)
    values ('core.usuarios', v_uid, 'roles', jsonb_build_object('rol', v_rol, 'unidades', v_un, 've_finanzas', p->'ve_finanzas'), core.autor());
  return public.app_equipo();
end $function$;
revoke all on function public.app_usuario_guardar(jsonb) from public, anon;
grant execute on function public.app_usuario_guardar(jsonb) to authenticated;
