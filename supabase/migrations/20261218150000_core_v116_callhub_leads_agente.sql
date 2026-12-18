-- core_v116 · leads creados por un agente entran al CallHub al quedar «por contactar» (18-dic-2026)
-- Antes: origen 'claude' y canal 'gpt' quedaban siempre fuera del alta (caso MasterTrans).
-- Ahora: siguen fuera mientras estén en pre_revision u otra etapa, pero entran cuando
-- la oportunidad está (o pasa a) 'por_contactar'. Las demás exclusiones no cambian.

create or replace function core.callhub_es_lead(p_opp uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with p as (select valor v from core.parametros where clave = 'callhub.ingesta')
  select coalesce((
    select o.unidad = 'blackgps' and o.estado = 'abierta'
       and coalesce(e.nombre, '') not ilike '<test lead%'
       and not exists (select 1 from jsonb_array_elements_text(p.v->'excluir_origen_like') l where coalesce(o.origen, '') ilike l)
       and (
         -- lead de agente (Claude / GPT): solo cuando ya está aprobado para llamar
         (o.etapa = 'por_contactar' and (coalesce(o.origen, '') = 'claude' or coalesce(o.canal, '') = 'gpt')
            and not (coalesce(o.origen, '') in (select jsonb_array_elements_text(p.v->'excluir_origen')) and coalesce(o.origen, '') <> 'claude')
            and not (coalesce(o.canal, '') in (select jsonb_array_elements_text(p.v->'excluir_canal')) and coalesce(o.canal, '') <> 'gpt'))
         or
         (not (coalesce(o.origen, '') in (select jsonb_array_elements_text(p.v->'excluir_origen')))
            and not (coalesce(o.canal, '') in (select jsonb_array_elements_text(p.v->'excluir_canal'))))
       )
    from crm.oportunidades o left join crm.empresas e on e.id = o.empresa_id, p
    where o.id = p_opp), false)
$$;

-- Al pasar a 'por_contactar' se intenta el alta (si ya existe en el CallHub, no se duplica).
create or replace function crm.t_callhub_novedad_opp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.etapa = 'por_contactar' and old.etapa is distinct from new.etapa then
    perform core.callhub_enviar(new.id);
  end if;
  if exists (select 1 from crm.actividades a
             where a.oportunidad_id = new.id and a.fecha = now() and a.nota like '%[callhub:%') then
    return null;
  end if;
  perform core.callhub_novedad_enviar(new.id);
  return null;
end $$;
