-- core_v98 · BlackGPS: planillas del Drive dentro de Core (App 2.22.0, Felipe 13-dic)
-- Felipe quiere ver en Core lo que hoy vive en el Drive del Directorio: dashboard gerencial, facturación mensual,
-- clientes, contratos, cobranza, movimientos de equipos con IMEI y la planilla «STOCK FELIPE MONTECINOS».
--
-- Diseño: la planilla sigue siendo la fuente (la llenan Finanzas y operaciones). Core guarda una copia fiel de
-- cada hoja (bgps.hojas, matriz de textos tal como se ven) y la tipa con vistas. Así un cambio de columnas en la
-- planilla no rompe la carga: solo hay que ajustar la vista.
-- Carga: Apps Script en la planilla (integraciones/bgps-sync-apps-script.gs) llama cada 10 min a
-- public.bgps_sync con una clave propia (hash en bgps.config, nunca en el repo).

create schema if not exists bgps;
revoke all on schema bgps from public, anon, authenticated;

create table if not exists bgps.config (clave text primary key, valor text not null, actualizado_en timestamptz not null default now());
create table if not exists bgps.hojas (
  archivo text not null,               -- 'control' (Control Facturacion BlackGPS Global) · 'stock_felipe'
  hoja text not null,
  filas jsonb not null,                -- matriz [[celda, ...], ...] con los valores mostrados
  n int not null default 0,
  origen text not null default 'apps_script',
  actualizado_en timestamptz not null default now(),
  primary key (archivo, hoja)
);
create table if not exists bgps.sync_log (id bigint generated always as identity primary key, en timestamptz not null default now(), archivo text, hojas text[], filas int, origen text);
alter table bgps.config enable row level security;
alter table bgps.hojas enable row level security;
alter table bgps.sync_log enable row level security;

-- ---------- utilidades de lectura ----------
create or replace function bgps.num(t text) returns numeric language sql immutable as $$
  select case when nullif(regexp_replace(coalesce(t, ''), '[^0-9.\-]', '', 'g'), '') ~ '^-?[0-9]*\.?[0-9]+$'
              then regexp_replace(t, '[^0-9.\-]', '', 'g')::numeric end $$;
create or replace function bgps.fecha(t text) returns date language sql immutable as $$
  select case when trim(t) ~ '^\d{2}-\d{2}-\d{4}$' then to_date(trim(t), 'DD-MM-YYYY')
              when trim(t) ~ '^\d{4}-\d{2}-\d{2}$' then trim(t)::date
              when trim(t) ~ '^''?\d{4}-\d{2}$' then (replace(trim(t), '''', '') || '-01')::date
              when trim(t) ~ '^\d{5}$' then date '1899-12-30' + trim(t)::int end $$;
create or replace function bgps.rut(t text) returns text language sql immutable as $$
  select nullif(regexp_replace(upper(coalesce(t, '')), '[^0-9K]', '', 'g'), '') $$;

-- Filas de una hoja como objetos {encabezado: valor}. p_enc = número de la fila de encabezados (1 = primera).
create or replace function bgps.tabla(p_archivo text, p_hoja text, p_enc int default 1)
returns table(fila int, d jsonb) language sql stable as $$
  with h as (select filas from bgps.hojas where archivo = p_archivo and hoja = p_hoja),
  e0 as (select e.ord::int ord, nullif(trim(e.val), '') col from h, jsonb_array_elements_text(h.filas -> (p_enc - 1)) with ordinality e(val, ord)),
  enc as (select ord, case when col is null then 'c' || ord when count(*) over (partition by col) > 1 and row_number() over (partition by col order by ord) > 1 then col || ' ' || ord else col end col from e0)
  select r.i::int, jsonb_object_agg(enc.col, trim(coalesce(r.f ->> (enc.ord - 1), '')))
  from h cross join lateral jsonb_array_elements(h.filas) with ordinality r(f, i) cross join enc
  where r.i > p_enc and exists (select 1 from jsonb_array_elements_text(r.f) x where trim(x) <> '')
  group by r.i order by r.i $$;

-- ---------- vistas tipadas (planilla Control Facturacion) ----------
create or replace view bgps.v_facturas as
  select 'mes_en_curso'::text hoja, t.fila, bgps.fecha(d->>'Mes') mes, d->>'Empresa' empresa, bgps.rut(d->>'RUT') rut, d->>'Servicio' servicio,
    bgps.num(d->>'Cantidad Dispositivos') dispositivos, bgps.num(d->>'Valor UF') valor_uf, bgps.num(d->>'Total UF Mensual') total_uf,
    bgps.num(d->>'Total Neto $') neto, bgps.num(d->>'Total Facturado $') total_calc, bgps.num(d->>'Costo Mensual CLP') costo, bgps.num(d->>'Utilidad') utilidad,
    nullif(d->>'N° Factura', '') folio, nullif(d->>'Estado', '') estado, bgps.num(d->>'Monto real facturado $') monto_real, nullif(d->>'Nota validación', '') nota
  from bgps.tabla('control', 'FACTURACION_MENSUAL', 1) t where nullif(d->>'Empresa', '') is not null
  union all
  select 'historico', t.fila, bgps.fecha(d->>'Mes'), d->>'Empresa', bgps.rut(d->>'RUT'), d->>'Servicio',
    bgps.num(d->>'Cantidad Dispositivos'), bgps.num(d->>'Valor UF'), bgps.num(d->>'Total UF Mensual'),
    bgps.num(d->>'Total Neto $'), bgps.num(d->>'Total Facturado $'), bgps.num(d->>'Costo Mensual CLP'), bgps.num(d->>'Utilidad'),
    nullif(d->>'N° Factura', ''), nullif(d->>'Estado', ''), bgps.num(d->>'Total Facturado $'), null
  from bgps.tabla('control', 'HISTORICO_FACTURAS_MRR', 1) t where nullif(d->>'Empresa', '') is not null;

create or replace view bgps.v_ventas_unicas as
  select t.fila, bgps.fecha(d->>'Fecha Venta') fecha, d->>'Empresa' empresa, bgps.rut(d->>'RUT') rut, d->>'Producto' producto, bgps.num(d->>'Cantidad') cantidad,
    bgps.num(d->>'Total UF') total_uf, bgps.num(d->>'Total Neto $') neto, bgps.num(d->>'Total Factura $') total, nullif(d->>'N° Factura', '') folio,
    nullif(d->>'Estado', '') estado, bgps.num(d->>'Costo') costo, bgps.num(d->>'Utilidad') utilidad
  from bgps.tabla('control', 'VENTAS_UNICAS', 1) t where nullif(d->>'Empresa', '') is not null;

create or replace view bgps.v_cobranza as
  select t.fila, bgps.fecha(d->>'Mes') mes, d->>'Empresa' empresa, nullif(d->>'N° Factura', '') folio, bgps.num(d->>'Total') total, d->>'Estado' estado,
    greatest(bgps.num(d->>'Días'), 0) dias, d->>'Tramo' tramo
  from bgps.tabla('control', 'COBRANZA', 4) t where nullif(d->>'Empresa', '') is not null;

create or replace view bgps.v_resumen as
  select bgps.fecha(d->>'Mes') mes, bgps.num(d->>'MRR facturado') mrr, bgps.num(d->>'N° facturas MRR') n_mrr, bgps.num(d->>'Ventas únicas') unicas,
    bgps.num(d->>'Total facturado') total, bgps.num(d->>'Pagado') pagado, bgps.num(d->>'Por cobrar') por_cobrar,
    bgps.num(d->>'Clientes facturados') clientes, bgps.num(d->>'Ticket promedio MRR') ticket
  from bgps.tabla('control', 'RESUMEN_MENSUAL', 2) t where bgps.fecha(d->>'Mes') is not null;

create or replace view bgps.v_contratos as
  select t.fila, d->>'Cliente' cliente, bgps.rut(d->>'RUT') rut, d->>'Industria' industria, d->>'Plan' plan, bgps.num(d->>'Equipos contratados') equipos,
    bgps.num(d->>'UF unitario') uf_unitario, bgps.num(d->>'MRR UF') mrr_uf, bgps.num(d->>'MRR CLP (UF vigente)') mrr_clp, bgps.num(d->>'Duración (meses)') duracion,
    bgps.fecha(d->>'Inicio contrato') inicio, bgps.fecha(d->>'Término contrato') termino, d->>'Renovación automática' renovacion, d->>'Estado' estado, d->>'Observaciones' obs
  from bgps.tabla('control', 'CONTRATOS', 1) t where nullif(d->>'Cliente', '') is not null and d->>'Cliente' not in ('Total cartera', 'UF usada');

create or replace view bgps.v_empresas as
  select t.fila, d->>'i' empresa, bgps.rut(d->>'Rut') rut, d->>'Rut' rut_txt, d->>'Representante Legal' rep_legal, d->>'Rut RRLL' rut_rep,
    d->>'Contacto Operativo' contacto, nullif(d->>'Celular 8', '') celular_contacto, nullif(d->>'Mail 9', '') mail_contacto,
    d->>'Contrato Firmado' contrato, d->>'Observación' obs, d->>'Contacto Facturación' contacto_fact, d->>'Mail Facturación' mail_fact,
    case when d->>'Observación' ilike '%NO FACTURABLE%' then 'no_facturable' when d->>'Observación' ilike '%BLOQUEADO%' then 'bloqueado'
         when d->>'Observación' ilike '%BAJA%' then 'baja' when d->>'Observación' ilike '%ACTIVO%' then 'activo' else 'otro' end estado,
    bgps.num(substring(d->>'Observación' from '(\d+) equipos')) equipos_plataforma,
    to_date(substring(d->>'Observación' from 'Cliente desde (\d{2}-\d{2}-\d{4})'), 'DD-MM-YYYY') cliente_desde
  from bgps.tabla('control', 'EMPRESAS', 1) t where nullif(d->>'i', '') is not null;

create or replace view bgps.v_movimientos as
  select t.fila, bgps.fecha(d->>'Fecha') fecha, d->>'Empresa' empresa, d->>'Movimiento' movimiento, d->>'Móvil / Patente' patente,
    nullif(regexp_replace(d->>'IMEI', '\D', '', 'g'), '') imei, d->>'Servicio' servicio, d->>'Cobro' cobro, nullif(d->>'N° Factura', '') folio, d->>'Estado' estado, d->>'Nota' nota
  from bgps.tabla('control', 'MOVIMIENTOS_EQUIPOS', 1) t where nullif(d->>'Empresa', '') is not null;

-- ---------- carga desde la planilla ----------
create or replace function public.bgps_sync(p_secreto text, p_archivo text, p_hojas jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare k text; v jsonb; n int := 0; hs text[] := '{}';
begin
  if p_archivo not in ('control', 'stock_felipe') then raise exception 'Archivo no reconocido'; end if;
  if coalesce(encode(extensions.digest(coalesce(p_secreto, ''), 'sha256'), 'hex'), '') <> coalesce((select valor from bgps.config where clave = 'sync_hash'), '-') then
    raise exception 'Clave inválida';
  end if;
  if jsonb_typeof(p_hojas) <> 'object' then raise exception 'p_hojas debe ser un objeto {hoja: matriz}'; end if;
  for k, v in select * from jsonb_each(p_hojas) loop
    if jsonb_typeof(v) <> 'array' then continue; end if;
    insert into bgps.hojas (archivo, hoja, filas, n, origen, actualizado_en) values (p_archivo, k, v, jsonb_array_length(v), 'apps_script', now())
    on conflict (archivo, hoja) do update set filas = excluded.filas, n = excluded.n, origen = excluded.origen, actualizado_en = now();
    n := n + jsonb_array_length(v); hs := hs || k;
  end loop;
  insert into bgps.sync_log (archivo, hojas, filas, origen) values (p_archivo, hs, n, 'apps_script');
  delete from bgps.sync_log where en < now() - interval '30 days';
  return jsonb_build_object('ok', true, 'hojas', hs, 'filas', n);
end $$;
revoke all on function public.bgps_sync(text, text, jsonb) from public;
grant execute on function public.bgps_sync(text, text, jsonb) to anon, authenticated;

-- ---------- lectura para la app ----------
-- Secciones: panel · facturacion · clientes · cobranza · equipos · stock · hoja (cualquier hoja, p_hoja = 'archivo/HOJA')
create or replace function public.app_bgps(p_seccion text default 'panel', p_hoja text default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare r jsonb; mes_actual date; sync jsonb;
begin
  perform core.exigir_usuario();
  if not (core.es_dueno() or core.puede('blackgps')) then raise exception 'Sin acceso a BlackGPS'; end if;
  if p_seccion in ('panel', 'facturacion', 'cobranza') then perform core.exigir_finanzas_unidad('blackgps'); end if;
  select coalesce(jsonb_object_agg(archivo || '/' || hoja, actualizado_en), '{}') into sync from bgps.hojas;
  select max(mes) into mes_actual from bgps.v_facturas where hoja = 'mes_en_curso';

  if p_seccion = 'panel' then
    with dg as (select filas from bgps.hojas where archivo = 'control' and hoja = 'DASHBOARD_GERENCIAL'),
    cel as (select (dg.filas -> (f - 1) ->> (c - 1)) v, f, c from dg, (values (3,2),(4,2),(5,2),(6,2),(7,2),(8,2),(4,5),(7,5),(8,5)) x(f, c))
    select jsonb_build_object(
      'mes', mes_actual,
      'indicadores', jsonb_build_object(
        'unicas_mes', (select bgps.num(v) from cel where f = 3 and c = 2), 'mrr_mes', (select bgps.num(v) from cel where f = 4 and c = 2),
        'mrr_neto', (select bgps.num(v) from cel where f = 5 and c = 2), 'run_rate', (select bgps.num(v) from cel where f = 6 and c = 2),
        'pagado_mes', (select bgps.num(v) from cel where f = 7 and c = 2), 'por_cobrar', (select bgps.num(v) from cel where f = 8 and c = 2),
        'mrr_uf', (select bgps.num(v) from cel where f = 4 and c = 5), 'clientes', (select bgps.num(v) from cel where f = 7 and c = 5),
        'margen_mrr', (select bgps.num(v) from cel where f = 8 and c = 5)),
      'resumen', (select coalesce(jsonb_agg(to_jsonb(x) order by x.mes), '[]') from bgps.v_resumen x),
      'servicios', (select coalesce(jsonb_agg(s order by (s->>'neto')::numeric desc), '[]') from (
          select jsonb_build_object('servicio', servicio, 'dispositivos', sum(dispositivos), 'uf', sum(total_uf), 'neto', sum(neto), 'costo', sum(costo), 'utilidad', sum(utilidad)) s
          from bgps.v_facturas where hoja = 'mes_en_curso' group by servicio) z),
      'clientes_mes', (select coalesce(jsonb_agg(s order by (s->>'neto')::numeric desc), '[]') from (
          select jsonb_build_object('empresa', empresa, 'rut', rut, 'uf', sum(total_uf), 'neto', sum(neto), 'utilidad', sum(utilidad),
            'empresa_id', (select e.id from crm.empresas e where bgps.rut(e.rut) = f.rut limit 1)) s
          from bgps.v_facturas f where hoja = 'mes_en_curso' group by empresa, rut) z),
      'cobranza_tramos', (select coalesce(jsonb_object_agg(tramo, t), '{}') from (select tramo, sum(total) t from bgps.v_cobranza group by tramo) z),
      'unicas_recientes', (select coalesce(jsonb_agg(to_jsonb(u) order by u.fecha desc nulls last), '[]') from (select * from bgps.v_ventas_unicas order by fecha desc nulls last limit 12) u),
      'core_vs_planilla', (select jsonb_build_object(
          'planilla', (select coalesce(sum(coalesce(monto_real, 0)), 0) from bgps.v_facturas where hoja = 'mes_en_curso'),
          'core', (select coalesce(sum(monto), 0) from fin.ventas where unidad = 'blackgps' and modalidad in ('licencia', 'mensualidad') and date_trunc('month', fecha) = mes_actual))),
      'sync', sync) into r;

  elsif p_seccion = 'facturacion' then
    select jsonb_build_object('mes', mes_actual,
      'facturas', (select coalesce(jsonb_agg(to_jsonb(f) order by f.mes desc, f.empresa, f.fila), '[]') from bgps.v_facturas f),
      'unicas', (select coalesce(jsonb_agg(to_jsonb(u) order by u.fecha desc nulls last, u.fila), '[]') from bgps.v_ventas_unicas u),
      'sync', sync) into r;

  elsif p_seccion = 'cobranza' then
    select jsonb_build_object(
      'facturas', (select coalesce(jsonb_agg(to_jsonb(c) order by c.dias desc nulls last), '[]') from bgps.v_cobranza c),
      'por_cliente', (select coalesce(jsonb_agg(s order by (s->>'total')::numeric desc), '[]') from (
          select jsonb_build_object('empresa', empresa, 'total', sum(total), 'n', count(*), 'max_dias', max(dias)) s from bgps.v_cobranza group by empresa) z),
      'sync', sync) into r;

  elsif p_seccion = 'clientes' then
    select jsonb_build_object(
      'clientes', (select coalesce(jsonb_agg(x order by x->>'empresa'), '[]') from (
          select to_jsonb(e) || jsonb_build_object(
            'empresa_id', (select ce.id from crm.empresas ce where bgps.rut(ce.rut) = e.rut limit 1),
            'contrato_planilla', (select to_jsonb(c) from bgps.v_contratos c where c.rut = e.rut limit 1),
            'mrr_mes', (select sum(neto) from bgps.v_facturas f where f.hoja = 'mes_en_curso' and f.rut = e.rut),
            'deuda', (select sum(c.total) from bgps.v_cobranza c where c.folio in (select f.folio from bgps.v_facturas f where f.rut = e.rut union select u.folio from bgps.v_ventas_unicas u where u.rut = e.rut)),
            'folios_12m', (select count(distinct folio) from bgps.v_facturas f where f.rut = e.rut and f.mes >= (current_date - interval '12 months'))) x
          from bgps.v_empresas e) z),
      'contratos', (select coalesce(jsonb_agg(to_jsonb(c) order by c.cliente), '[]') from bgps.v_contratos c),
      'sync', sync) into r;

  elsif p_seccion = 'equipos' then
    select jsonb_build_object(
      'movimientos', (select coalesce(jsonb_agg(to_jsonb(m) order by m.fecha desc nulls last, m.fila desc), '[]') from bgps.v_movimientos m),
      'stock_felipe', (select coalesce(jsonb_agg(jsonb_build_object('hoja', h.hoja, 'n', h.n, 'actualizado_en', h.actualizado_en)), '[]') from bgps.hojas h where h.archivo = 'stock_felipe'),
      'sync', sync) into r;

  elsif p_seccion = 'stock' then
    select jsonb_build_object(
      'saldos', (select coalesce(jsonb_agg(t.d order by t.fila), '[]') from bgps.tabla('control', 'STOCK_Y_SALDOS', 1) t),
      'hojas', (select coalesce(jsonb_agg(jsonb_build_object('hoja', h.hoja, 'n', h.n) order by h.hoja), '[]') from bgps.hojas h where h.archivo = 'stock_felipe'),
      'sync', sync) into r;

  elsif p_seccion = 'hoja' then
    -- vista cruda de cualquier hoja cargada: p_hoja = 'archivo/HOJA'
    select jsonb_build_object('hoja', p_hoja, 'filas', h.filas, 'actualizado_en', h.actualizado_en) into r
    from bgps.hojas h where h.archivo || '/' || h.hoja = p_hoja
      and (h.archivo = 'stock_felipe' or h.hoja in ('STOCK_Y_SALDOS', 'MOVIMIENTOS_EQUIPOS', 'EMPRESAS', 'CONTRATOS') or core.ve_finanzas());
  else
    raise exception 'Sección no reconocida';
  end if;
  return r;
end $$;
revoke all on function public.app_bgps(text, text) from public, anon;
grant execute on function public.app_bgps(text, text) to authenticated;

-- ---------- registro de la clave del Apps Script ----------
-- El script genera su propia clave (queda en las propiedades del script, nadie la ve) y registra solo el hash,
-- y únicamente mientras la ventana de registro esté abierta (la abre el dueño: bgps.config 'registro_hasta').
create or replace function public.bgps_registrar(p_hash text)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if p_hash !~ '^[0-9a-f]{64}$' then raise exception 'Hash inválido'; end if;
  if coalesce((select valor::timestamptz from bgps.config where clave = 'registro_hasta'), '-infinity') < now() then
    raise exception 'Registro cerrado: pide a Core que abra la ventana de registro';
  end if;
  insert into bgps.config (clave, valor) values ('sync_hash', p_hash) on conflict (clave) do update set valor = excluded.valor, actualizado_en = now();
  delete from bgps.config where clave = 'registro_hasta';
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.bgps_registrar(text) from public;
grant execute on function public.bgps_registrar(text) to anon, authenticated;
