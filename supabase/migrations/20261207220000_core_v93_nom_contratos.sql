-- core_v93 · Contrato de consignación NOM en Core (Felipe, 7-dic-2026)
-- Texto y diseño: app/contrato-nom.js (plantilla Drive 1-dic + documentación y gastos notariales del contrato de mayo,
-- sin multa por exclusividad). Firma: Google eSignature sobre el PDF que genera Core (fuera de Core).
-- Flujo: borrador → enviado (a firma) → firmado → vendido | terminado | vencido.
-- Al firmar: oportunidad a «contrato_firmado», el auto entra a ops.vehiculos (consignación, disponible) y quedan
-- dos tareas: aviso de término (vence − aviso_dias) y vencimiento.

insert into core.parametros (clave, valor, notas) values ('nom.contrato', jsonb_build_object(
  'plazo_dias', 45,
  'aviso_dias', 5,
  'dias_cola', 60,
  'ciudad', 'Colina',
  'domicilio_nom', 'Avenida Puerta Oriente 361, oficina 409B, Chicureo, comuna de Colina, Región Metropolitana',
  'modalidad', 'El vehículo permanece en poder del Consignante durante la consignación. NOM coordina con él las visitas y pruebas de manejo de compradores calificados.',
  'fee_momento', 'al momento de la visita de inspección, por transferencia',
  'canales', 'Chileautos, Yapo, Facebook Marketplace, Instagram y la web de NOM',
  'comision_texto', 'si es menor a $20.000.000, el 5% de ese precio, con un mínimo de $500.000; si es igual o mayor a $20.000.000, el mayor valor entre $1.000.000 y el 3,5% de ese precio.'
), 'Felipe 7-dic-2026: condiciones del contrato de consignación NOM (sin multa por exclusividad). El texto vive en app/contrato-nom.js.')
on conflict (clave) do update set valor = excluded.valor, notas = excluded.notas, actualizado_en = now();

create table if not exists nom.contratos (
  id uuid primary key default gen_random_uuid(),
  folio text unique,
  oportunidad_id uuid not null references crm.oportunidades(id) on delete cascade,
  empresa_id uuid references crm.empresas(id) on delete set null,
  vehiculo_id uuid references ops.vehiculos(id) on delete set null,
  tasacion_id uuid references nom.tasaciones(id) on delete set null,
  estado text not null default 'borrador' check (estado in ('borrador', 'enviado', 'firmado', 'vendido', 'terminado', 'vencido')),
  consignante jsonb not null default '{}'::jsonb,   -- nombre, rut, domicilio, comuna, telefono, email
  vehiculo jsonb not null default '{}'::jsonb,      -- marca, modelo, version, anio, color, km, patente, vin, limitaciones
  acta jsonb not null default '{}'::jsonb,          -- folio_inspeccion, resultado_inspeccion, llaves, documentos, observaciones
  precio_publicacion bigint,
  precio_minimo bigint,
  fee_monto bigint,
  plazo_dias int not null default 45,
  fecha_firma date,
  fecha_vencimiento date,
  enviado_en timestamptz,
  firmado_en timestamptz,
  cerrado_en timestamptz,
  pdf_firmado_url text,
  notas text,
  creado_por text default core.autor(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index if not exists contratos_oportunidad_idx on nom.contratos (oportunidad_id);
create index if not exists contratos_vence_idx on nom.contratos (fecha_vencimiento) where estado = 'firmado';
alter table nom.contratos enable row level security;  -- solo por funciones app_* (security definer)
create trigger auditar after insert or update or delete on nom.contratos for each row execute function core.auditar();
create trigger touch before update on nom.contratos for each row execute function core.touch();

-- RUT con puntos y guion: 78417752-1 → 78.417.752-1
create or replace function nom.fmt_rut(r text) returns text language sql immutable set search_path = '' as $$
  select case when r is null then null else
    regexp_replace(regexp_replace(upper(regexp_replace(r, '[^0-9kK]', '', 'g')), '^(\d+)([0-9K])$', '\1-\2'), '(\d)(?=(\d{3})+-)', '\1.', 'g') end;
$$;

-- Folio NOM-CON-AAMM-NNN
create or replace function nom.folio_contrato() returns text language sql volatile set search_path = '' as $$
  select 'NOM-CON-' || to_char(now() at time zone 'America/Santiago', 'YYMM') || '-' ||
    lpad((coalesce(max(nullif(split_part(folio, '-', 4), '')::int), 0) + 1)::text, 3, '0')
  from nom.contratos where folio like 'NOM-CON-' || to_char(now() at time zone 'America/Santiago', 'YYMM') || '-%';
$$;

-- Arma el documento completo (lo que dibuja contrato-nom.js) desde la fila y los parámetros.
create or replace function nom.contrato_doc(c nom.contratos) returns jsonb language plpgsql stable set search_path = '' as $$
declare p jsonb := (select valor from core.parametros where clave = 'nom.contrato');
        e jsonb := (select valor from core.parametros where clave = 'nom.empresa');
        com jsonb := (select valor from core.parametros where clave = 'nom.comision');
        falt text[] := '{}';
        k text;
begin
  foreach k in array array['nombre', 'rut', 'domicilio', 'comuna', 'telefono', 'email'] loop
    if nullif(trim(c.consignante->>k), '') is null then falt := falt || ('consignante: ' || k); end if;
  end loop;
  foreach k in array array['marca', 'modelo', 'anio', 'color', 'km', 'patente', 'vin'] loop
    if nullif(trim(c.vehiculo->>k), '') is null then falt := falt || ('vehículo: ' || k); end if;
  end loop;
  if c.precio_publicacion is null then falt := falt || 'precio de publicación'::text; end if;
  if c.precio_minimo is null then falt := falt || 'precio mínimo'::text; end if;
  if nullif(c.acta->>'folio_inspeccion', '') is null then falt := falt || 'folio de inspección'::text; end if;
  return jsonb_build_object(
    'id', c.id, 'folio', c.folio, 'estado', c.estado, 'oportunidad_id', c.oportunidad_id,
    'fecha_firma', c.fecha_firma, 'fecha_vencimiento', c.fecha_vencimiento, 'plazo_dias', c.plazo_dias,
    'precio_publicacion', c.precio_publicacion, 'precio_minimo', c.precio_minimo,
    'comision_estimada', case when c.precio_publicacion is not null then nom.comision(c.precio_publicacion) end,
    'fee_monto', coalesce(c.fee_monto, (com->>'fee_entrada_clp')::bigint, 50000),
    'folio_tasacion', (select folio from nom.tasaciones where id = c.tasacion_id),
    'folio_inspeccion', c.acta->>'folio_inspeccion', 'resultado_inspeccion', c.acta->>'resultado_inspeccion',
    'llaves', c.acta->>'llaves', 'documentos', c.acta->>'documentos', 'observaciones', c.acta->>'observaciones',
    'consignante', c.consignante, 'vehiculo', c.vehiculo,
    'pdf_firmado_url', c.pdf_firmado_url, 'enviado_en', c.enviado_en, 'firmado_en', c.firmado_en, 'notas', c.notas,
    'nom', jsonb_build_object(
      'razon_social', 'Servicios e Inversiones Nor-Oriente SpA',
      'rut', nom.fmt_rut(coalesce(e->>'rut', '78417752-1')),
      'representante', e->>'representante_legal', 'rut_representante', nom.fmt_rut(e->>'representante_rut'),
      'domicilio', p->>'domicilio_nom', 'ciudad', p->>'ciudad'),
    'condiciones', jsonb_build_object(
      'modalidad', p->>'modalidad', 'fee_momento', p->>'fee_momento', 'canales', p->>'canales',
      'comision_texto', p->>'comision_texto', 'aviso_dias', (p->>'aviso_dias')::int, 'dias_cola', (p->>'dias_cola')::int),
    'faltantes', to_jsonb(falt));
end $$;

-- Contrato vigente de una oportunidad, o un borrador prellenado (sin guardar) con ficha, tasación, visita e inspección.
create or replace function public.app_nom_contrato(p_oportunidad uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o crm.oportunidades; c nom.contratos; e crm.empresas; ct crm.contactos; t nom.tasaciones; v ops.vehiculos;
        vi nom.visitas; ins record; p jsonb := (select valor from core.parametros where clave = 'nom.contrato');
begin
  perform core.exigir_usuario();
  if not core.es_dueno() then raise exception 'Solo el dueño puede preparar contratos NOM'; end if;
  select * into o from crm.oportunidades where id = p_oportunidad;
  if o.id is null or o.unidad <> 'nom' or o.flujo is distinct from 'consignante' then raise exception 'La oportunidad no es una consignación NOM'; end if;
  select * into c from nom.contratos where oportunidad_id = o.id and estado not in ('terminado', 'vencido') order by creado_en desc limit 1;
  if c.id is not null then return nom.contrato_doc(c) || jsonb_build_object('guardado', true); end if;

  select * into e from crm.empresas where id = o.empresa_id;
  select * into ct from crm.contactos where id = o.contacto_id;
  if ct.id is null then select * into ct from crm.contactos where empresa_id = o.empresa_id order by decisor desc nulls last, creado_en limit 1; end if;
  select * into t from nom.tasaciones where oportunidad_id = o.id and estado in ('aprobada', 'enviada') order by creado_en desc limit 1;
  if t.id is null then select * into t from nom.tasaciones where oportunidad_id = o.id and estado <> 'anulada' order by creado_en desc limit 1; end if;
  select * into v from ops.vehiculos where id = coalesce(o.vehiculo_id, t.vehiculo_id);
  select * into vi from nom.visitas where oportunidad_id = o.id and estado is distinct from 'cancelada' order by inicio desc limit 1;
  select i.folio, i.veredicto, i.vin, i.km into ins from public.nom_inspecciones i
   where upper(regexp_replace(i.patente, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(coalesce(v.patente, t.patente, '-'), '[^A-Za-z0-9]', '', 'g'))
   order by i.fecha desc nulls last limit 1;

  c.id := null; c.oportunidad_id := o.id; c.empresa_id := o.empresa_id; c.vehiculo_id := v.id; c.tasacion_id := t.id;
  c.estado := 'borrador'; c.plazo_dias := coalesce((p->>'plazo_dias')::int, 45);
  c.consignante := jsonb_strip_nulls(jsonb_build_object('nombre', coalesce(ct.nombre, e.nombre), 'rut', e.rut, 'domicilio', e.direccion,
    'comuna', e.comuna, 'telefono', coalesce(ct.telefono, e.telefono), 'email', coalesce(ct.email, e.email)));
  c.vehiculo := jsonb_strip_nulls(jsonb_build_object('marca', coalesce(v.marca, t.marca), 'modelo', coalesce(v.modelo, t.modelo),
    'version', coalesce(v.version, t.version), 'anio', coalesce(v.anio, t.anio), 'color', coalesce(v.color, t.color),
    'km', coalesce(ins.km::int, t.km, v.km), 'patente', coalesce(v.patente, t.patente), 'vin', coalesce(t.vin, ins.vin)));
  c.acta := jsonb_strip_nulls(jsonb_build_object('folio_inspeccion', coalesce(ins.folio, t.inspeccion_folio), 'resultado_inspeccion', ins.veredicto,
    'llaves', t.llaves::text));
  c.precio_publicacion := coalesce(v.precio_publicado, t.precio_publicacion);
  c.precio_minimo := coalesce(v.precio_minimo, t.cierre_min);
  c.fee_monto := vi.fee_monto;
  return nom.contrato_doc(c) || jsonb_build_object('guardado', false);
end $$;

-- Guarda o actualiza el borrador (solo mientras no esté firmado). Asigna folio al primer guardado.
create or replace function public.app_nom_contrato_guardar(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c nom.contratos; o crm.oportunidades;
        num bigint;
begin
  perform core.exigir_usuario(); perform set_config('core.autor', core.autor(), true);
  if not core.es_dueno() then raise exception 'Solo el dueño puede editar contratos NOM'; end if;
  if nullif(p->>'id', '') is not null then
    select * into c from nom.contratos where id = (p->>'id')::uuid;
    if c.id is null then raise exception 'Contrato no encontrado'; end if;
    if c.estado not in ('borrador', 'enviado') then raise exception 'Un contrato % ya no se edita', c.estado; end if;
  else
    select * into o from crm.oportunidades where id = (p->>'oportunidad_id')::uuid;
    if o.id is null or o.unidad <> 'nom' or o.flujo is distinct from 'consignante' then raise exception 'La oportunidad no es una consignación NOM'; end if;
    if exists (select 1 from nom.contratos where oportunidad_id = o.id and estado not in ('terminado', 'vencido')) then
      raise exception 'Esta oportunidad ya tiene un contrato vigente'; end if;
    insert into nom.contratos (folio, oportunidad_id, empresa_id, vehiculo_id, tasacion_id, plazo_dias)
    values (nom.folio_contrato(), o.id, o.empresa_id, nullif(p->>'vehiculo_id', '')::uuid, nullif(p->>'tasacion_id', '')::uuid,
            coalesce((select (valor->>'plazo_dias')::int from core.parametros where clave = 'nom.contrato'), 45))
    returning * into c;
  end if;
  update nom.contratos set
    consignante = coalesce(p->'consignante', consignante),
    vehiculo = coalesce(p->'vehiculo', vehiculo),
    acta = coalesce(p->'acta', acta),
    precio_publicacion = nullif(regexp_replace(coalesce(p->>'precio_publicacion', ''), '[^0-9]', '', 'g'), '')::bigint,
    precio_minimo = nullif(regexp_replace(coalesce(p->>'precio_minimo', ''), '[^0-9]', '', 'g'), '')::bigint,
    fee_monto = coalesce(nullif(regexp_replace(coalesce(p->>'fee_monto', ''), '[^0-9]', '', 'g'), '')::bigint, fee_monto),
    fecha_firma = coalesce(nullif(p->>'fecha_firma', '')::date, fecha_firma),
    notas = coalesce(nullif(p->>'notas', ''), notas)
  where id = c.id returning * into c;
  if c.precio_minimo is not null and c.precio_publicacion is not null and c.precio_minimo > c.precio_publicacion then
    raise exception 'El precio mínimo no puede superar el de publicación'; end if;
  return nom.contrato_doc(c) || jsonb_build_object('guardado', true);
end $$;

-- Cambia el estado. Firmar exige los datos completos y dispara el ingreso a stock y las tareas de vencimiento.
create or replace function public.app_nom_contrato_estado(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c nom.contratos; nuevo text := p->>'estado'; vid uuid; aviso int; d jsonb;
begin
  perform core.exigir_usuario(); perform set_config('core.autor', core.autor(), true);
  if not core.es_dueno() then raise exception 'Solo el dueño puede cambiar contratos NOM'; end if;
  select * into c from nom.contratos where id = (p->>'id')::uuid;
  if c.id is null then raise exception 'Contrato no encontrado'; end if;
  aviso := coalesce((select (valor->>'aviso_dias')::int from core.parametros where clave = 'nom.contrato'), 5);

  if nuevo = 'enviado' then
    if c.estado <> 'borrador' then raise exception 'Solo un borrador pasa a «enviado a firma»'; end if;
    update nom.contratos set estado = 'enviado', enviado_en = now() where id = c.id;
  elsif nuevo = 'firmado' then
    if c.estado not in ('borrador', 'enviado') then raise exception 'El contrato ya está %', c.estado; end if;
    d := nom.contrato_doc(c);
    if jsonb_array_length(d->'faltantes') > 0 then
      raise exception 'Faltan datos para firmar: %', (select string_agg(x, ', ') from jsonb_array_elements_text(d->'faltantes') x); end if;
    c.fecha_firma := coalesce(nullif(p->>'fecha_firma', '')::date, c.fecha_firma, (now() at time zone 'America/Santiago')::date);
    -- el auto entra a stock (consignación, disponible), sin duplicar por patente
    select id into vid from ops.vehiculos where upper(regexp_replace(patente, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(c.vehiculo->>'patente', '[^A-Za-z0-9]', '', 'g'));
    if vid is null then
      insert into ops.vehiculos (patente, marca, modelo, version, anio, km, color, modalidad, consignante_id, estado, precio_publicado, precio_minimo, fecha_ingreso)
      values (upper(c.vehiculo->>'patente'), c.vehiculo->>'marca', c.vehiculo->>'modelo', c.vehiculo->>'version', (c.vehiculo->>'anio')::int,
              (c.vehiculo->>'km')::int, c.vehiculo->>'color', 'consignacion', c.empresa_id, 'disponible', c.precio_publicacion, c.precio_minimo, c.fecha_firma)
      returning id into vid;
    else
      update ops.vehiculos set modalidad = 'consignacion', consignante_id = coalesce(c.empresa_id, consignante_id), estado = 'disponible',
             precio_publicado = c.precio_publicacion, precio_minimo = c.precio_minimo, fecha_ingreso = c.fecha_firma,
             km = coalesce((c.vehiculo->>'km')::int, km)
       where id = vid;
    end if;
    update nom.contratos set estado = 'firmado', firmado_en = now(), fecha_firma = c.fecha_firma,
           fecha_vencimiento = c.fecha_firma + c.plazo_dias, vehiculo_id = vid,
           pdf_firmado_url = coalesce(nullif(p->>'pdf_firmado_url', ''), pdf_firmado_url)
     where id = c.id returning * into c;
    update crm.oportunidades set etapa = 'contrato_firmado', vehiculo_id = vid, proxima_accion = 'Publicar el auto en los canales del contrato',
           proxima_fecha = greatest(c.fecha_firma, (now() at time zone 'America/Santiago')::date) + 1
     where id = c.oportunidad_id and estado = 'abierta';
    insert into ops.tareas (titulo, descripcion, unidad, responsable, vence, estado, prioridad, empresa_id, oportunidad_id, origen) values
      ('[NOM] Aviso de término · contrato ' || c.folio, 'Hoy es el último día para avisar por escrito si no se renueva. Si no se avisa, se renueva por ' || c.plazo_dias || ' días. Revisa precio y rotación con el consignante.',
       'nom', 'Felipe', c.fecha_vencimiento - aviso, 'pendiente', 'alta', c.empresa_id, c.oportunidad_id, 'contrato_nom'),
      ('[NOM] Vence contrato ' || c.folio, 'Vence la exclusividad. Si no hubo aviso de término, el contrato se renueva solo: registra la renovación en Core.',
       'nom', 'Felipe', c.fecha_vencimiento, 'pendiente', 'media', c.empresa_id, c.oportunidad_id, 'contrato_nom');
  elsif nuevo in ('terminado', 'vendido') then
    if c.estado not in ('firmado', 'enviado', 'borrador') then raise exception 'El contrato ya está %', c.estado; end if;
    update nom.contratos set estado = nuevo, cerrado_en = now(), notas = coalesce(nullif(p->>'notas', ''), notas) where id = c.id;
    update ops.tareas set estado = 'descartada' where oportunidad_id = c.oportunidad_id and origen = 'contrato_nom' and estado = 'pendiente';
    if nuevo = 'terminado' and c.vehiculo_id is not null then
      update ops.vehiculos set estado = 'retirado' where id = c.vehiculo_id and estado in ('disponible', 'reservado');
    end if;
  elsif nuevo = 'renovar' then
    if c.estado <> 'firmado' then raise exception 'Solo se renueva un contrato firmado'; end if;
    update nom.contratos set fecha_vencimiento = fecha_vencimiento + plazo_dias where id = c.id returning * into c;
    update ops.tareas set estado = 'hecha' where oportunidad_id = c.oportunidad_id and origen = 'contrato_nom' and estado = 'pendiente';
    insert into ops.tareas (titulo, descripcion, unidad, responsable, vence, estado, prioridad, empresa_id, oportunidad_id, origen) values
      ('[NOM] Aviso de término · contrato ' || c.folio, 'Contrato renovado. Último día para avisar por escrito si no se renueva otra vez.', 'nom', 'Felipe', c.fecha_vencimiento - aviso, 'pendiente', 'alta', c.empresa_id, c.oportunidad_id, 'contrato_nom'),
      ('[NOM] Vence contrato ' || c.folio, 'Vence el período renovado.', 'nom', 'Felipe', c.fecha_vencimiento, 'pendiente', 'media', c.empresa_id, c.oportunidad_id, 'contrato_nom');
  elsif nuevo = 'pdf' then
    update nom.contratos set pdf_firmado_url = nullif(p->>'pdf_firmado_url', '') where id = c.id;
  else
    raise exception 'Estado no válido: %', nuevo;
  end if;
  select * into c from nom.contratos where id = c.id;
  return nom.contrato_doc(c) || jsonb_build_object('guardado', true);
end $$;

-- Lista para la app (Vehículos / Directorio): contratos vigentes y por vencer.
create or replace function public.app_nom_contratos() returns jsonb
language plpgsql security definer stable set search_path = '' as $$
begin
  perform core.exigir_usuario();
  if not core.es_dueno() then raise exception 'Solo el dueño ve los contratos NOM'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'folio', c.folio, 'estado', c.estado, 'oportunidad_id', c.oportunidad_id,
      'empresa_id', c.empresa_id, 'consignante', c.consignante->>'nombre',
      'auto', concat_ws(' ', c.vehiculo->>'marca', c.vehiculo->>'modelo', c.vehiculo->>'anio'), 'patente', c.vehiculo->>'patente',
      'precio_publicacion', c.precio_publicacion, 'fecha_firma', c.fecha_firma, 'fecha_vencimiento', c.fecha_vencimiento,
      'dias_para_vencer', c.fecha_vencimiento - (now() at time zone 'America/Santiago')::date) order by c.fecha_vencimiento nulls last, c.creado_en desc)
    from nom.contratos c where c.estado in ('borrador', 'enviado', 'firmado')), '[]'::jsonb);
end $$;

revoke all on function public.app_nom_contrato(uuid), public.app_nom_contrato_guardar(jsonb), public.app_nom_contrato_estado(jsonb), public.app_nom_contratos() from public, anon;
grant execute on function public.app_nom_contrato(uuid), public.app_nom_contrato_guardar(jsonb), public.app_nom_contrato_estado(jsonb), public.app_nom_contratos() to authenticated;
