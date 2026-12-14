-- core_v97 · Cotizador BlackGPS dentro de Core (Felipe 14-dic-2026)
-- El cotizador de Felipe (cotizador-black.netlify.app) pasa a /cotizador-black/ en app.carclass.cl.
-- Catálogo y condiciones viven en core.parametros (regla: ningún precio en el código de la app).
-- Las cotizaciones se guardan en crm.cotizaciones (unidad blackgps), ligadas a empresa y oportunidad.

insert into core.parametros (clave, valor, notas) values
('blackgps.catalogo', $j${
  "mensual": [
    {"id":"lic_base","group":"Plataforma base","name":"Licencia BlackGPS (GPS + Corta Corriente + Plataforma)","uf":0.4},
    {"id":"video1","group":"Video y seguridad","name":"Video Telemática — 1 cámara (ADAS)","uf":0.5},
    {"id":"video24","group":"Video y seguridad","name":"Video Telemática — 2 a 4 cámaras (ADAS+DMS)","uf":0.7},
    {"id":"rutas","group":"Control y reportabilidad","name":"Optimizador de Rutas","uf":0.2},
    {"id":"reserva","group":"Control y reportabilidad","name":"Reserva de Vehículos","uf":0.15},
    {"id":"tiempo","group":"Control y reportabilidad","name":"Control de Tiempo de Trabajo","uf":0.1},
    {"id":"tag","group":"Control y reportabilidad","name":"Smart Report — TAG","uf":0.068},
    {"id":"multas","group":"Control y reportabilidad","name":"Smart Report — Multas","uf":0.026},
    {"id":"canbus","group":"Sensores y accesorios","name":"Lectura CAN BUS (LVCAN / ECAN)","uf":0.15},
    {"id":"allcan","group":"Sensores y accesorios","name":"Lectura ALLCAN 300","uf":0.15},
    {"id":"rfid","group":"Sensores y accesorios","name":"Módulo RFID — identificación de conductor","uf":0.15},
    {"id":"sos","group":"Sensores y accesorios","name":"Botón de Pánico (SOS)","uf":0.05},
    {"id":"temp","group":"Sensores y accesorios","name":"Sensor BLE Temperatura","uf":0.1},
    {"id":"puertas","group":"Sensores y accesorios","name":"Sensor BLE Puertas","uf":0.1}
  ],
  "impl": [
    {"id":"instal","group":"Instalación / mano de obra","name":"Instalación de dispositivo GPS (por vehículo)","uf":1.5},
    {"id":"desinstal","group":"Instalación / mano de obra","name":"Desinstalación de dispositivo (por vehículo)","uf":1},
    {"id":"fmc920","group":"Equipos GPS","name":"Equipo FMC 920","uf":1},
    {"id":"fmc130","group":"Equipos GPS","name":"Equipo FMC 130","uf":1},
    {"id":"fmc150","group":"Equipos GPS","name":"Equipo FMC 150","uf":1},
    {"id":"onne100","group":"Equipos GPS","name":"Equipo ONNE 100","uf":1},
    {"id":"onnea200","group":"Equipos GPS","name":"Equipo ONNE A200","uf":2},
    {"id":"solar","group":"Equipos GPS","name":"GPS Solar LL303","uf":4},
    {"id":"lvcan200","group":"Lectura CAN BUS","name":"LV CAN 200","uf":1},
    {"id":"ecan02","group":"Lectura CAN BUS","name":"ECAN 02","uf":1},
    {"id":"allcan300","group":"Lectura CAN BUS","name":"ALLCAN 300","uf":3.5},
    {"id":"adas","group":"Video / ADAS-DMS","name":"Cámara ADAS JC261","uf":5},
    {"id":"adasdms","group":"Video / ADAS-DMS","name":"Cámara ADAS + DMS JC170","uf":10},
    {"id":"dvr4","group":"Video / ADAS-DMS","name":"DVR 4 canales","uf":14.5},
    {"id":"dvr8","group":"Video / ADAS-DMS","name":"DVR 8 canales","uf":19},
    {"id":"camint","group":"Video / ADAS-DMS","name":"Cámara interior y exterior","uf":1.7},
    {"id":"monitor","group":"Video / ADAS-DMS","name":"Monitor DVR","uf":1.8},
    {"id":"retroceso","group":"Video / ADAS-DMS","name":"Cámara de retroceso","uf":3},
    {"id":"temp_eq","group":"Sensores y accesorios","name":"Sensor BLE Temperatura (equipo)","uf":1},
    {"id":"puertas_eq","group":"Sensores y accesorios","name":"Sensor BLE Puertas (equipo)","uf":1},
    {"id":"rfid_eq","group":"Sensores y accesorios","name":"Lector RFID (incluye 2 tarjetas)","uf":1.5},
    {"id":"rfid_card","group":"Sensores y accesorios","name":"Tarjeta RFID adicional","uf":0.06},
    {"id":"sos_eq","group":"Sensores y accesorios","name":"Botón SOS (equipo)","uf":0.5},
    {"id":"buzzer","group":"Sensores y accesorios","name":"Buzzer","uf":0.5},
    {"id":"antijammer","group":"Sensores y accesorios","name":"Antijammer","uf":8.87},
    {"id":"chapa","group":"Sensores y accesorios","name":"Chapa Randómica","uf":9},
    {"id":"smartsetup","group":"Sensores y accesorios","name":"Smart Report (Setup)","uf":3}
  ]
}$j$::jsonb, 'Catálogo del cotizador BlackGPS en UF neto. Cámara ADAS+DMS 10 UF y lector RFID 1,5 UF según los valores finales de Felipe (Adicast, 11-dic-2026).'),
('blackgps.cotizacion', $j${
  "vendedor": "Felipe Montecinos",
  "iva_pct": 19,
  "vigencia_dias": 15,
  "condiciones": "Cotización válida por 15 días desde su emisión. Fee mensual se factura a partir de la activación del dispositivo. Contrato de prestación de servicios sujeto a permanencia según condiciones comerciales vigentes. Valores no incluyen despacho fuera de Región Metropolitana salvo indicación expresa.",
  "seguimiento_dias": 2
}$j$::jsonb, 'Datos por defecto de la cotización BlackGPS (cotizador de Core).')
on conflict (clave) do update set valor = excluded.valor, notas = excluded.notas, actualizado_en = now();

-- Oportunidades BlackGPS para ligar la cotización (abiertas primero; búsqueda por empresa, RUT o contacto)
create or replace function public.app_bgps_oportunidades(p_q text default null)
returns jsonb language sql stable set search_path to '' as $$
  select coalesce(jsonb_agg(x order by x->>'abierta' desc, x->>'act' desc), '[]') from (
    select jsonb_build_object('id', o.id, 'titulo', o.titulo, 'etapa', o.etapa, 'estado', o.estado,
      'abierta', (o.estado = 'abierta')::int, 'act', o.actualizado_en,
      'empresa_id', e.id, 'empresa', e.nombre, 'rut', e.rut, 'flota', e.tamano_flota,
      'contacto', c.nombre, 'telefono', coalesce(c.telefono, e.telefono), 'email', coalesce(c.email, e.email)) x
    from crm.oportunidades o
    join crm.empresas e on e.id = o.empresa_id
    left join crm.contactos c on c.id = o.contacto_id
    where o.unidad = 'blackgps' and core.puede('blackgps')
      and (coalesce(trim(p_q), '') = '' or core.norm_txt(e.nombre || ' ' || coalesce(e.rut,'') || ' ' || coalesce(c.nombre,'') || ' ' || coalesce(o.titulo,''))
           like '%' || core.norm_txt(p_q) || '%')
    order by (o.estado = 'abierta') desc, o.actualizado_en desc
    limit 25
  ) s
$$;

-- Lista y detalle de cotizaciones BlackGPS (con el contenido para reabrirlas en el cotizador)
create or replace function public.app_bgps_cotizaciones(p_id uuid default null)
returns jsonb language sql stable set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'numero', q.numero, 'fecha', q.fecha, 'vigencia', q.vigencia, 'estado', q.estado,
      'neto', q.neto, 'total', q.total, 'enviada_en', q.enviada_en, 'notas', q.notas,
      'oportunidad_id', q.oportunidad_id, 'empresa_id', q.empresa_id,
      'cliente', coalesce(e.nombre, q.items->'form'->>'f_empresa', q.legacy->>'empresa'),
      'mensual_total', coalesce((q.items->'mensual'->>'total')::bigint, (q.items->>'mensual_total')::bigint),
      'impl_total', coalesce((q.items->'impl'->>'total')::bigint, (q.items->>'impl_total')::bigint, (q.legacy->>'total_impl_clp')::bigint),
      'items', case when p_id is not null then q.items end, 'legacy', case when p_id is not null then q.legacy end)
    order by q.fecha desc, q.creado_en desc), '[]')
  from crm.cotizaciones q left join crm.empresas e on e.id = q.empresa_id
  where q.unidad = 'blackgps' and core.puede('blackgps') and (p_id is null or q.id = p_id)
$$;

-- Guardar (crear o actualizar por id o por número). p = {id?, numero, fecha, estado, oportunidad_id?, empresa_id?, items{...}, notas?}
create or replace function public.app_bgps_cotizacion_guardar(p jsonb)
returns jsonb language plpgsql set search_path to '' as $$
declare
  v_id uuid := nullif(p->>'id','')::uuid;
  v_num text := nullif(trim(p->>'numero'),'');
  v_fecha date := coalesce(nullif(p->>'fecha','')::date, current_date);
  v_estado text := coalesce(nullif(p->>'estado',''), 'borrador');
  v_items jsonb := coalesce(p->'items', '{}'::jsonb);
  v_op uuid := nullif(p->>'oportunidad_id','')::uuid;
  v_emp uuid := nullif(p->>'empresa_id','')::uuid;
  v_par jsonb := (select valor from core.parametros where clave = 'blackgps.cotizacion');
  v_neto bigint; v_total bigint; o crm.oportunidades; r crm.cotizaciones; v_nuevo boolean := false;
begin
  perform core.exigir_usuario();
  if not core.puede('blackgps') then raise exception 'Sin permiso para BlackGPS'; end if;
  perform set_config('core.autor', core.autor(), true);
  if v_estado not in ('borrador','enviada','aceptada','rechazada','vencida') then raise exception 'Estado inválido'; end if;
  if v_num is null then raise exception 'Falta el número de cotización'; end if;
  v_neto := coalesce((v_items->'mensual'->>'neto')::numeric, 0) + coalesce((v_items->'impl'->>'neto')::numeric, 0);
  v_total := coalesce((v_items->'mensual'->>'total')::numeric, 0) + coalesce((v_items->'impl'->>'total')::numeric, 0);
  if v_total <= 0 then raise exception 'Agrega al menos un ítem'; end if;

  if v_op is not null then
    select * into o from crm.oportunidades where id = v_op and unidad = 'blackgps';
    if o.id is null then raise exception 'Oportunidad BlackGPS no encontrada'; end if;
    v_emp := coalesce(v_emp, o.empresa_id);
  end if;
  -- Sin empresa elegida: calza por RUT o por nombre exacto (no crea fichas nuevas)
  if v_emp is null then
    select e.id into v_emp from crm.empresas e
    where (nullif(core.norm_rut(v_items->'form'->>'f_rut'),'') is not null and core.norm_rut(e.rut) = core.norm_rut(v_items->'form'->>'f_rut'))
       or (nullif(trim(v_items->'form'->>'f_empresa'),'') is not null and e.nombre_norm = core.norm_txt(v_items->'form'->>'f_empresa'))
    order by (core.norm_rut(e.rut) = core.norm_rut(v_items->'form'->>'f_rut')) desc nulls last limit 1;
  end if;

  if v_id is null then
    select id into v_id from crm.cotizaciones where unidad = 'blackgps' and numero = v_num limit 1;
  end if;

  if v_id is null then
    v_nuevo := true;
    insert into crm.cotizaciones (oportunidad_id, empresa_id, unidad, numero, fecha, vigencia, items, neto, total, estado, notas, enviada_en)
    values (v_op, v_emp, 'blackgps', v_num, v_fecha, v_fecha + coalesce((v_par->>'vigencia_dias')::int, 15), v_items, v_neto, v_total, v_estado,
            nullif(p->>'notas',''), case when v_estado = 'enviada' then now() end)
    returning * into r;
  else
    update crm.cotizaciones set
      oportunidad_id = coalesce(v_op, oportunidad_id), empresa_id = coalesce(v_emp, empresa_id), numero = v_num, fecha = v_fecha,
      vigencia = v_fecha + coalesce((v_par->>'vigencia_dias')::int, 15), items = v_items, neto = v_neto, total = v_total,
      estado = case when v_estado = 'borrador' and estado <> 'borrador' then estado else v_estado end,
      notas = coalesce(nullif(p->>'notas',''), notas),
      enviada_en = case when v_estado = 'enviada' then coalesce(enviada_en, now()) else enviada_en end
    where id = v_id and unidad = 'blackgps' returning * into r;
    if r.id is null then raise exception 'Cotización no encontrada'; end if;
  end if;

  if r.oportunidad_id is not null then
    update crm.oportunidades set
      mrr_estimado = coalesce((v_items->'mensual'->>'total')::bigint, mrr_estimado),
      monto_estimado = coalesce((v_items->'impl'->>'total')::bigint, monto_estimado),
      proxima_accion = case when v_estado = 'enviada' then 'Seguimiento de cotización ' || r.numero else proxima_accion end,
      proxima_fecha = case when v_estado = 'enviada' then current_date + coalesce((v_par->>'seguimiento_dias')::int, 2) else coalesce(proxima_fecha, current_date + 1) end
    where id = r.oportunidad_id;
    if v_nuevo or v_estado = 'enviada' then
      insert into crm.actividades (oportunidad_id, empresa_id, tipo, nota)
      values (r.oportunidad_id, r.empresa_id, 'sistema', format('Cotización BlackGPS %s %s · mensual $%s · implementación $%s', r.numero,
        case when v_estado = 'enviada' then 'enviada' else 'guardada' end,
        to_char(coalesce((v_items->'mensual'->>'total')::bigint,0), 'FM999G999G999'), to_char(coalesce((v_items->'impl'->>'total')::bigint,0), 'FM999G999G999')));
    end if;
  end if;
  return jsonb_build_object('ok', true, 'id', r.id, 'numero', r.numero, 'estado', r.estado, 'empresa_id', r.empresa_id, 'oportunidad_id', r.oportunidad_id);
end $$;

revoke all on function public.app_bgps_oportunidades(text), public.app_bgps_cotizaciones(uuid), public.app_bgps_cotizacion_guardar(jsonb) from public, anon;
grant execute on function public.app_bgps_oportunidades(text), public.app_bgps_cotizaciones(uuid), public.app_bgps_cotizacion_guardar(jsonb) to authenticated;
