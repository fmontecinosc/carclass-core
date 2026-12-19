-- Felipe 19-dic-2026: la cotización del asesor sale por WhatsApp y por correo. Registro de cada correo
-- (enviado por Resend o dejado en tarea para Felipe) para no repetirlo y para verlo en la ficha.
create table if not exists wa.correos (
  id uuid primary key default gen_random_uuid(),
  conversacion_id uuid references wa.conversaciones(id) on delete cascade,
  para text not null,
  asunto text,
  documento_url text,
  estado text not null check (estado in ('enviado', 'tarea', 'error')),
  proveedor_id text,
  creado_en timestamptz not null default now()
);
create index if not exists correos_conv_idx on wa.correos (conversacion_id, creado_en desc);
alter table wa.correos enable row level security;
