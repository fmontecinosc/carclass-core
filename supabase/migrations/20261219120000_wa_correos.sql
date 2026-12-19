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

-- Felipe 19-dic: planillas PPF equivalentes cuando el nombre no lo revela (cotización aproximada, por aprobar)
insert into core.parametros (clave, valor, notas) values ('carclass.ppf_equivalencias', '[
  {"palabras": ["a250"], "planilla": "10Pmjx8b_kvLweIgxhavsR3fwHU-Fgfp0", "nota": "Mercedes Clase A (W177): planilla A35"},
  {"palabras": ["a200"], "planilla": "10Pmjx8b_kvLweIgxhavsR3fwHU-Fgfp0", "nota": "Mercedes Clase A (W177): planilla A35"},
  {"palabras": ["a180"], "planilla": "10Pmjx8b_kvLweIgxhavsR3fwHU-Fgfp0", "nota": "Mercedes Clase A (W177): planilla A35"},
  {"palabras": ["mx5"], "planilla": "17UhqZ10fWrzFytUGs6xmj7wst9JiYcQN", "nota": "Mazda MX-5 / Miata (la RF no trae techo rígido)"}
]'::jsonb, 'Asesor WhatsApp: planilla PPF a usar (como aproximada) cuando el modelo no calza por nombre')
on conflict (clave) do update set valor = excluded.valor, notas = excluded.notas, actualizado_en = now();
