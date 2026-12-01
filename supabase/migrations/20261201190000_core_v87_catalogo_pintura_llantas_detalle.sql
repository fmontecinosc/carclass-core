-- core_v87 · Vuelven al catálogo Carclass los servicios de desabolladura, pintura y llantas por pieza (Felipe 1-dic).
-- Existían en el cotizador clásico original (Netlify) y se perdieron al pasar al catálogo de Core (cotizador v2),
-- que solo dejó los ítems globales «pdr» ($325.000) y «llantas» ($350.000). Valores del cotizador original, con IVA.
-- requiere_humano = true: el asesor de WhatsApp no los cotiza (pide fotos y traspasa); el cotizador y la app sí los usan.
insert into crm.catalogo (unidad, codigo, nombre, tipo, descripcion, precio, aproximado, requiere_humano, descuento_max_pct, orden, activo)
select 'carclass', v.codigo, v.nombre, 'servicio', v.descripcion, v.precio, true, true, 0, v.orden, true
from (values
  ('pdr_panel',        'Desabolladura sin pintura · PDR (por panel)', 'Por panel. Valor referencial: se confirma con fotos y el especialista.', 80000, 101),
  ('pintura_panel',    'Pintura de panel',                             'Por panel. Valor referencial: se confirma con fotos y el especialista.', 180000, 102),
  ('pulido_faros',     'Pulido de faros (par)',                        'Restauración y pulido de ambos faros delanteros.', 60000, 103),
  ('llanta_cosmetica', 'Reparación cosmética de llanta (c/u)',         'Por llanta: rayones y roces leves. Se confirma con fotos.', 45000, 106),
  ('llanta_pintura',   'Pintura de llanta (c/u)',                      'Por llanta. Se confirma con fotos.', 60000, 107)
) as v(codigo, nombre, descripcion, precio, orden)
where not exists (select 1 from crm.catalogo c where c.unidad = 'carclass' and c.codigo = v.codigo);
