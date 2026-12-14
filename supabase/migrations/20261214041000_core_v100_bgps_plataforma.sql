-- core_v100 · Equipos de la plataforma BlackGPS (gps.blackgps.com/partner) en Core (Felipe 14-dic)
-- Foto de clientes y equipos (IMEI, patente, SIM, estado) leída del panel de partner con la sesión de Felipe.
create table if not exists bgps.plataforma_clientes (
  id text primary key,              -- id de cliente en la plataforma
  nombre text not null,
  estado text,                      -- CLIENTE, BLOQUEADO, PRUEBA
  equipos int,
  info jsonb not null default '{}', -- datos de la empresa en la plataforma (RUT, contacto) si los hay
  cargado_en timestamptz not null default now()
);
create table if not exists bgps.plataforma_equipos (
  imei text primary key,
  cliente_id text references bgps.plataforma_clientes(id) ,
  hw text, marca text, modelo text, patente text, estado text, ultimo_dato text, instalado text, firmware text, sim text,
  cargado_en timestamptz not null default now()
);
alter table bgps.plataforma_clientes enable row level security;
alter table bgps.plataforma_equipos enable row level security;

-- Carga desde el navegador (anon) solo mientras bgps.config 'plataforma_hasta' esté vigente; actualiza por id/IMEI (cargado_en marca la última foto).
create or replace function public.bgps_plataforma_cargar(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare h timestamptz; nc int; ne int;
begin
  select valor::timestamptz into h from bgps.config where clave = 'plataforma_hasta';
  if h is null or h < now() then raise exception 'Carga cerrada'; end if;
  if jsonb_typeof(p) <> 'array' or pg_column_size(p) > 2000000 then raise exception 'Datos inválidos'; end if;
  insert into bgps.plataforma_clientes as t (id, nombre, estado, equipos, info)
  select c->>'id', c->>'cliente', c->>'estado', (c->>'total')::int, coalesce(c->'info', '{}') from jsonb_array_elements(p) c
  on conflict (id) do update set nombre = excluded.nombre, estado = excluded.estado, equipos = excluded.equipos, info = excluded.info, cargado_en = now();
  insert into bgps.plataforma_equipos (imei, cliente_id, hw, marca, modelo, patente, estado, ultimo_dato, instalado, firmware, sim)
  select distinct on (e->>'imei') e->>'imei', c->>'id', e->>'hw', e->>'marca', e->>'modelo', nullif(e->>'patente',''), e->>'estado', e->>'ultimo', e->>'instalado', e->>'fw', e->>'sim'
  from jsonb_array_elements(p) c, jsonb_array_elements(c->'equipos') e where e->>'imei' is not null
  on conflict (imei) do update set cliente_id = excluded.cliente_id, hw = excluded.hw, marca = excluded.marca, modelo = excluded.modelo, patente = excluded.patente,
    estado = excluded.estado, ultimo_dato = excluded.ultimo_dato, instalado = excluded.instalado, firmware = excluded.firmware, sim = excluded.sim, cargado_en = now();
  get diagnostics ne = row_count;
  select count(*) into nc from bgps.plataforma_clientes;
  update bgps.config set valor = '-infinity' where clave = 'plataforma_hasta';
  return jsonb_build_object('clientes', nc, 'equipos', ne);
end $$;
grant execute on function public.bgps_plataforma_cargar(jsonb) to anon, authenticated;

insert into bgps.config (clave, valor) values ('plataforma_hasta', (now() + interval '2 hours')::text)
on conflict (clave) do update set valor = excluded.valor;
