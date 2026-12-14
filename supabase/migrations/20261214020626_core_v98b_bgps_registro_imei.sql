-- core_v98b · BlackGPS: registro de la clave del Apps Script y equipos por IMEI (App 2.22.0)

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

-- ---------- equipos por IMEI ----------
-- Une la planilla «STOCK FELIPE MONTECINOS» (COMPRAS = equipos comprados a la franquicia con su estado y cliente;
-- DESINSTALACIONES = equipos retirados y su reemplazo) con MOVIMIENTOS_EQUIPOS de la planilla de control.
create or replace view bgps.v_equipos as
  select 'compras'::text fuente, t.fila, nullif(regexp_replace(d->>'IMEI', '\D', '', 'g'), '') imei, d->>'MODELO' modelo, upper(nullif(d->>'ESTADO ACTUAL', '')) estado,
    nullif(d->>'CLIENTE FINAL', '') cliente, nullif(d->>'FECHA INSTALACIÓN', '') fecha_txt, null::text fecha_baja_txt, nullif(d->>'PEDIDO', '') pedido,
    null::text imei_reemplazo, nullif(d->>'OBSERVACIONES', '') nota
  from bgps.tabla('stock_felipe', 'COMPRAS', 1) t where coalesce(nullif(d->>'IMEI', ''), nullif(d->>'MODELO', '')) is not null
  union all
  select 'desinstalaciones', t.fila, nullif(regexp_replace(d->>'IMEI', '\D', '', 'g'), ''), d->>'MODELO', upper(nullif(d->>'ESTADO ACTUAL', '')),
    nullif(d->>'CLIENTE', ''), nullif(d->>'FECHA INSTALACIÓN', ''), nullif(d->>'FECHA DESINSTALACIÓN', ''), null,
    nullif(regexp_replace(d->>'IMEI NUEVO', '\D', '', 'g'), ''), concat_ws(' · ', nullif('Nuevo cliente: ' || nullif(d->>'CLIENTE NUEVO', ''), ''), nullif(d->>'OBSERVACIONES', ''))
  from bgps.tabla('stock_felipe', 'DESINSTALACIONES', 1) t where nullif(d->>'IMEI', '') is not null;

-- ---------- lectura para la app (reemplaza la de core_v98: suma equipos por IMEI) ----------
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
      'equipos', (select coalesce(jsonb_agg(to_jsonb(q) order by q.cliente nulls last, q.fuente, q.fila), '[]') from bgps.v_equipos q),
      'por_estado', (select coalesce(jsonb_object_agg(coalesce(estado, 'SIN ESTADO'), n), '{}') from (select estado, count(*) n from bgps.v_equipos where fuente = 'compras' group by estado) z),
      'movimientos', (select coalesce(jsonb_agg(to_jsonb(m) order by m.fecha desc nulls last, m.fila desc), '[]') from bgps.v_movimientos m),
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


-- ---------- Libro BlackGPS (SomosB2B) como base de conocimiento ----------
-- Manual de la plataforma con asistente (https://libro-blackgps-somosb2b.netlify.app). Felipe tiene autorización de
-- SomosB2B para usar su contenido (13-dic). Se guarda tal cual (una fila por bloque del libro) y se lee con vistas.
-- Carga: desde el navegador, una sola vez por ventana abierta (bgps.config 'libro_hasta'). No va al repo (es público).
create table if not exists bgps.libro (clave text primary key, datos jsonb not null, actualizado_en timestamptz not null default now());
alter table bgps.libro enable row level security;

create or replace function public.bgps_libro_cargar(p_datos jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare k text; v jsonb; n int := 0;
begin
  if coalesce((select valor::timestamptz from bgps.config where clave = 'libro_hasta'), '-infinity') < now() then raise exception 'Carga cerrada'; end if;
  if jsonb_typeof(p_datos) <> 'object' or pg_column_size(p_datos) > 3000000 then raise exception 'Datos inválidos'; end if;
  for k, v in select * from jsonb_each(p_datos) loop
    if k !~ '^[A-Z_]{2,12}$' then continue; end if;
    insert into bgps.libro (clave, datos) values (k, v) on conflict (clave) do update set datos = excluded.datos, actualizado_en = now();
    n := n + 1;
  end loop;
  delete from bgps.config where clave = 'libro_hasta';
  return jsonb_build_object('ok', true, 'bloques', n);
end $$;
revoke all on function public.bgps_libro_cargar(jsonb) from public;
grant execute on function public.bgps_libro_cargar(jsonb) to anon, authenticated;

create or replace function bgps.lb(k text) returns jsonb language sql stable as $$ select datos from bgps.libro where clave = k $$;

-- Informes de la plataforma (57): qué responde, columnas, para qué sirve, pasos y ruta en gps.blackgps.com
create or replace view bgps.v_libro_informes as
  select e.key id, e.value->>'n' nombre, e.value->>'q' pregunta, e.value->>'s' para_que, e.value->'c' columnas,
    bgps.lb('CRUMB')->>('r:' || e.key) menu, bgps.lb('STEPS')->('r:' || e.key) pasos, bgps.lb('WHY')->>('r:' || e.key) por_que,
    (bgps.lb('BASEURL') #>> '{}') || (bgps.lb('REPURL')->>e.key) url
  from jsonb_each(bgps.lb('CREP')) e;
-- Alertas (41)
create or replace view bgps.v_libro_alertas as
  select e.key nombre, e.value->>'g' grupo, e.value->>'d' descripcion, e.value->'q' areas, bgps.lb('ALSIRVE')->>e.key sirve_para,
    bgps.lb('STEPS')->('a:' || e.key) pasos
  from jsonb_each(bgps.lb('ALERT')) e;
-- Menú de la plataforma (30 secciones)
create or replace view bgps.v_libro_menu as
  select e.key id, e.value->>'n' nombre, e.value->>'grp' grupo, e.value->>'q' pregunta, e.value->'c' contenido,
    (bgps.lb('BASEURL') #>> '{}') || (bgps.lb('SECURL')->>e.key) url
  from jsonb_each(bgps.lb('CSEC')) e;
-- Qué necesita el cliente → informes, alertas y qué decirle (combinaciones)
create or replace view bgps.v_libro_necesidades as
  select x->>'id' id, x->>'t' necesidad, x->>'s' senal, x->'i' informes, x->'a' alertas, x->>'say' que_decir
  from jsonb_array_elements(bgps.lb('NEEDS')) x;
-- Rubros (sectores) → informes, alertas y dolor principal
create or replace view bgps.v_libro_rubros as
  select x->>'id' id, x->>'t' rubro, x->'i' informes, x->'a' alertas, x->>'say' dolor
  from jsonb_array_elements(bgps.lb('RUBROS')) x;
-- Áreas de la empresa cliente (gerencia, operaciones...) → informes y alertas
create or replace view bgps.v_libro_areas as
  select e.key area, e.value->>'t' que_ve, e.value->'r' informes, e.value->'a' alertas from jsonb_each(bgps.lb('AREAINFO')) e;
-- Objeciones y respuesta sugerida
create or replace view bgps.v_libro_objeciones as
  select o.i::int n, o.x->>'d' objecion, o.x->>'r' respuesta from jsonb_array_elements(bgps.lb('OBJ')) with ordinality o(x, i);
-- Preguntas antes de la visita
create or replace view bgps.v_libro_visita as
  select o.i::int n, o.x->>0 pregunta, o.x->>1 por_que from jsonb_array_elements(bgps.lb('VISITA')) with ordinality o(x, i);
-- Equipos y accesorios: informes y alertas que habilita, frase para el cliente y combos sugeridos
create or replace view bgps.v_libro_equipos as
  select e.key id, e.value->>'l' nombre, e.value->>'g' tipo, e.value->>'h' que_entrega, e.value->'r' informes, e.value->'a' alertas,
    bgps.lb('CINTRO')->>e.key frase_cliente, bgps.lb('FEES')->e.key fees_libro
  from jsonb_each(bgps.lb('COMP')) e;
create or replace view bgps.v_libro_combos as
  select o.i::int n, o.x->>'n' combo, o.x->'k' componentes from jsonb_array_elements(bgps.lb('PRESETS')) with ordinality o(x, i);

-- Lectura para la app y los agentes (usuarios de BlackGPS)
create or replace function public.app_bgps_libro()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform core.exigir_usuario();
  if not (core.es_dueno() or core.puede('blackgps')) then raise exception 'Sin acceso a BlackGPS'; end if;
  return jsonb_build_object(
    'cargado', (select max(actualizado_en) from bgps.libro),
    'necesidades', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from bgps.v_libro_necesidades x),
    'rubros', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from bgps.v_libro_rubros x),
    'objeciones', (select coalesce(jsonb_agg(to_jsonb(x) order by x.n), '[]') from bgps.v_libro_objeciones x),
    'visita', (select coalesce(jsonb_agg(to_jsonb(x) order by x.n), '[]') from bgps.v_libro_visita x),
    'combos', (select coalesce(jsonb_agg(to_jsonb(x) order by x.n), '[]') from bgps.v_libro_combos x),
    'informes', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'pregunta', pregunta, 'para_que', para_que, 'menu', menu, 'url', url) order by nombre), '[]') from bgps.v_libro_informes),
    'alertas', (select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'grupo', grupo, 'descripcion', descripcion, 'sirve_para', sirve_para) order by grupo, nombre), '[]') from bgps.v_libro_alertas));
end $$;
revoke all on function public.app_bgps_libro() from public, anon;
grant execute on function public.app_bgps_libro() to authenticated;

-- Ventanas de carga abiertas por 3 horas al aplicar esta migración (se cierran solas al primer uso)
insert into bgps.config (clave, valor) values ('registro_hasta', (now() + interval '3 hours')::text), ('libro_hasta', (now() + interval '3 hours')::text)
on conflict (clave) do update set valor = excluded.valor, actualizado_en = now();
delete from bgps.config where clave = 'sync_hash';
