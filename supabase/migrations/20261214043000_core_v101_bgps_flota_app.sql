-- core_v101 · app_bgps('equipos') suma la flota de la plataforma BlackGPS (bgps.plataforma_equipos), App 2.23.1
do $d$ begin
  execute replace(pg_get_functiondef('public.app_bgps'::regproc),
    $x$      'movimientos', (select coalesce(jsonb_agg(to_jsonb(m) order by m.fecha desc nulls last, m.fila desc), '[]') from bgps.v_movimientos m),$x$,
    $x$      'movimientos', (select coalesce(jsonb_agg(to_jsonb(m) order by m.fecha desc nulls last, m.fila desc), '[]') from bgps.v_movimientos m),
      'flota', (select coalesce(jsonb_agg(to_jsonb(q) || jsonb_build_object('cliente', pc.nombre, 'estado_cliente', pc.estado) order by pc.nombre, q.patente), '[]')
          from bgps.plataforma_equipos q join bgps.plataforma_clientes pc on pc.id = q.cliente_id where pc.nombre !~* 'cuenta master'),$x$);
end $d$;
