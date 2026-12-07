-- core_v93b · el documento expone tasacion_id y vehiculo_id para que la app los conserve al crear el contrato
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
    'id', c.id, 'folio', c.folio, 'tasacion_id', c.tasacion_id, 'vehiculo_id', c.vehiculo_id, 'estado', c.estado, 'oportunidad_id', c.oportunidad_id,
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
