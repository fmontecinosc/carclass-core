// wa-agente — toma conversaciones de wa.cola_agente (debounce 25 s), arma contexto, llama a Claude con herramientas
// y, según el modo de la unidad, guarda un borrador (borrador), envía por Kapso (activo) o solo registra (observar).
// La invoca pg_cron cada 10 s con la cabecera x-agente-secret (= wa.config.agente_secret).
import Anthropic from "npm:@anthropic-ai/sdk@0.136.0";
import postgres from "npm:postgres@3.4.4";
import { pensar, MODELO_POR_DEFECTO, type Contexto } from "./cerebro.ts";
import { HERRAMIENTAS, crearEjecutor, type Conversacion } from "./herramientas.ts";
import { promptSistema } from "./prompt.ts";
import { enviarTexto, enviarDocumento, descargarMedia, pausa, plantillas } from "./kapso.ts";
import { procesarSeguimientos } from "./seguimientos.ts";
import { simular } from "./simular.ts";
import { supervisor } from "./supervisor.ts";
import { enviarCorreoCotizacion } from "./correo.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3, idle_timeout: 20 });
const client = new Anthropic({ maxRetries: 2, timeout: 90_000 });
const TZ = "America/Santiago";
const UNIDADES_AGENTE = new Set(["carclass", "nom", "blackgps", "carwash"]);
const MAX_INTENTOS = 3;

async function config(): Promise<Record<string, string>> {
  const rows = await sql`select clave, valor from wa.config`;
  return Object.fromEntries(rows.map((r: any) => [r.clave, r.valor]));
}

function seguroIgual(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Límite del plan de Kapso (402): se marca en wa.config por 24 h. Pasado ese plazo el asesor vuelve a intentar enviar;
// si Kapso sigue sin cupo, ese turno queda como borrador y se marca otras 24 h (un aviso por día). Si Felipe sube de plan,
// basta borrar la clave «kapso_limite_hasta» para volver a enviar de inmediato.
const esLimiteKapso = (e: unknown) => /Kapso 402/.test(String((e as any)?.message ?? e));
const kapsoBloqueado = (cfg: Record<string, string>) => !!cfg.kapso_limite_hasta && new Date(cfg.kapso_limite_hasta) > new Date();
async function marcarKapsoBloqueado() {
  const hasta = new Date(Date.now() + 24 * 3_600_000).toISOString();
  await sql`insert into wa.config (clave, valor) values ('kapso_limite_hasta', ${hasta})
            on conflict (clave) do update set valor = excluded.valor`;
  await sql`select core.push('WhatsApp sin cupo en Kapso',
    'Se agotó el plan de Kapso (2.000 mensajes/mes en el gratuito). El asesor deja borradores en Conversaciones para que los envíes desde tu teléfono.',
    '#/conversaciones', ${"kapso_limite:" + new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date())})`;
}

const ahoraChile = () =>
  new Intl.DateTimeFormat("es-CL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());

// Historial → mensajes para Claude (últimos 30). Imágenes y PDF del último turno del cliente van como bloques.
async function armarHistorial(convId: string): Promise<Anthropic.MessageParam[] | null> {
  const filas = await sql`
    select * from (
      select direccion, tipo, texto, media, enviado_en from wa.mensajes
      where conversacion_id = ${convId}::uuid order by enviado_en desc limit 30
    ) t order by enviado_en asc`;
  if (filas.length === 0 || filas[filas.length - 1].direccion !== "entrante") return null;

  // Índice desde donde empieza el último bloque de mensajes del cliente
  let inicioUltimo = filas.length - 1;
  while (inicioUltimo > 0 && filas[inicioUltimo - 1].direccion === "entrante") inicioUltimo--;

  const out: Anthropic.MessageParam[] = [];
  for (let i = 0; i < filas.length; i++) {
    const f: any = filas[i];
    const rol: "user" | "assistant" = f.direccion === "entrante" ? "user" : "assistant";
    const bloques: Anthropic.ContentBlockParam[] = [];
    if (rol === "assistant" && f.direccion === "saliente_app") bloques.push({ type: "text", text: "[Felipe respondió desde su celular]" });

    const esUltimo = i >= inicioUltimo;
    if (rol === "user" && esUltimo && f.media?.id && (f.tipo === "image" || (f.tipo === "document" && String(f.media?.mime_type ?? "").includes("pdf")))) {
      const m = await descargarMedia(String(f.media.id));
      if (m && f.tipo === "image" && /^image\/(jpeg|png|gif|webp)$/.test(m.mime)) {
        bloques.push({ type: "image", source: { type: "base64", media_type: m.mime as any, data: m.base64 } });
      } else if (m && m.mime === "application/pdf") {
        bloques.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: m.base64 } } as any);
      } else {
        bloques.push({ type: "text", text: `[${f.tipo} recibido: no se pudo abrir]` });
      }
    } else if (f.tipo && !["text", "button", "interactive"].includes(f.tipo) && !f.texto) {
      bloques.push({ type: "text", text: f.tipo === "audio" ? "[audio sin transcripción]" : `[${f.tipo}]` });
    }
    if (f.texto) bloques.push({ type: "text", text: String(f.texto) });
    if (bloques.length === 0) continue;

    const prev = out[out.length - 1];
    if (prev && prev.role === rol) (prev.content as Anthropic.ContentBlockParam[]).push(...bloques);
    else out.push({ role: rol, content: bloques });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out.length ? out : null;
}

// Justo antes de enviar (el modelo puede tardar un minuto): si Felipe tomó o respondió el chat mientras el asesor
// pensaba, no se envía nada (caso 14-dic: el asesor habló encima de Felipe). Si el cliente escribió de nuevo antes de
// la primera burbuja, se deja para el próximo turno, que responde con todo el contexto (salvo en un traspaso: queda en
// pausa y no hay próximo turno, así que la despedida sale igual).
async function puedeEnviar(convId: string, desde: Date, primera: boolean): Promise<string | null> {
  const r: any = (await sql`
    select c.agente_activo, c.agente_pausado_hasta,
      exists (select 1 from wa.mensajes m where m.conversacion_id = c.id and m.direccion = 'saliente_app'
              and m.enviado_en > (select max(e.enviado_en) from wa.mensajes e where e.conversacion_id = c.id and e.direccion = 'entrante')) as felipe,
      exists (select 1 from wa.cola_agente q where q.conversacion_id = c.id
              and abs(extract(epoch from (q.procesar_desde - ${desde}::timestamptz))) >= 0.002) as nuevo
    from wa.conversaciones c where c.id = ${convId}::uuid`)[0];
  if (!r) return "no existe";
  if (r.agente_activo === false) return "tomada por humano";
  if (r.agente_pausado_hasta && new Date(r.agente_pausado_hasta) > new Date()) return "Felipe respondió (pausado)";
  if (r.felipe) return "Felipe respondió desde su teléfono";
  if (primera && r.nuevo) return "mensaje nuevo del cliente";
  return null;
}

async function procesar(convId: string, desde: Date, cfg: Record<string, string>) {
  const t0 = Date.now();
  const filas = await sql`
    select c.*, o.etapa from wa.conversaciones c left join crm.oportunidades o on o.id = c.oportunidad_id
    where c.id = ${convId}::uuid`;
  const c: any = filas[0];
  // Solo se saca de la cola si no llegó un mensaje nuevo mientras se procesaba (ese reinicia procesar_desde)
  const quitar = async (motivo: string) => {
    await sql`delete from wa.cola_agente where conversacion_id = ${convId}::uuid
              and abs(extract(epoch from (procesar_desde - ${desde}::timestamptz))) < 0.002`;
    return motivo;
  };
  if (!c) return quitar("no existe");

  // Reglas de actuación
  if (!["sin_unidad", "lead"].includes(c.estado)) return quitar(`estado ${c.estado}`);
  if (c.unidad && !UNIDADES_AGENTE.has(c.unidad)) return quitar(`unidad ${c.unidad}`);
  // «Tomar conversación» en Core deja agente_activo = false: el asesor no responde aunque la pausa se borre o venza
  if (c.agente_activo === false) return quitar("tomada por humano");
  if (c.agente_pausado_hasta && new Date(c.agente_pausado_hasta) > new Date()) return quitar("pausado");
  if (!c.ventana_hasta || new Date(c.ventana_hasta) <= new Date()) return quitar("ventana de 24 h cerrada");
  let modo: string = (await sql`select wa.modo_agente(${c.unidad ?? "carclass"}) as m`)[0].m;
  if (modo === "apagado") return quitar("apagado");
  // Kapso sin cupo (plan agotado): mientras dure el bloqueo, «activo» trabaja como «borrador» (Felipe envía desde su teléfono)
  if (modo === "activo" && kapsoBloqueado(cfg)) modo = "borrador";

  const historial = await armarHistorial(convId);
  if (!historial) return quitar("nada que responder");

  const activas = ["carclass", "nom", "blackgps"].filter((u) => cfg[`agente_modo_${u}`] && cfg[`agente_modo_${u}`] !== "apagado" && cfg[`agente_modo_${u}`] !== "observar");
  const ref = c.referral ?? null;
  const contexto: Contexto = {
    ahora: ahoraChile(),
    modo,
    unidades_activas: activas,
    unidad: c.unidad,
    etapa: c.etapa ?? null,
    nombre: c.nombre,
    ficha: c.ficha ?? {},
    origen: ref ? `Anuncio clic a WhatsApp${ref.headline ? ` · «${ref.headline}»` : ""}${ref.body ? ` · ${String(ref.body).slice(0, 200)}` : ""}` : "WhatsApp directo",
    ventana_hasta: c.ventana_hasta ? new Date(c.ventana_hasta).toLocaleString("es-CL", { timeZone: TZ }) : null,
  };
  const conv: Conversacion = {
    id: c.id, estado: c.estado, unidad: c.unidad, flujo: c.flujo, oportunidad_id: c.oportunidad_id,
    empresa_id: c.empresa_id, nombre: c.nombre, telefono_norm: c.telefono_norm, ficha: c.ficha ?? {},
  };

  const salida = await pensar({
    client,
    modelo: cfg.agente_modelo || MODELO_POR_DEFECTO,
    system: await promptSistema(sql),
    herramientas: HERRAMIENTAS,
    historial,
    contexto,
    ejecutar: crearEjecutor({ sql, conv, modo }),
  });

  // Traspaso a Felipe: la pausa va después de enviar. Antes bloquea la despedida y, además, el disparador
  // wa.cerrar_tareas_al_responder tomaría ese mensaje como respuesta de Felipe y cerraría la tarea del traspaso.
  const pausarSiTraspaso = async () => {
    if (conv.traspasada) await sql`update wa.conversaciones set agente_pausado_hasta = now() + interval '12 hours' where id = ${convId}::uuid`;
  };

  // Cualquier borrador anterior de esta conversación queda reemplazado por el nuevo
  await sql`update wa.borradores set estado = 'vencido', resuelto_en = now(), resuelto_por = 'reemplazado'
            where conversacion_id = ${convId}::uuid and estado = 'pendiente'`;

  if (!salida.silencioso && salida.mensajes.length > 0) {
    if (modo === "activo") {
      const pnid = c.phone_number_id || cfg.phone_number_id;
      let corte: string | null = null;
      for (let i = 0; i < salida.mensajes.length; i++) {
        if (i > 0) await pausa();
        corte = await puedeEnviar(convId, desde, i === 0 && !conv.traspasada);
        if (corte) break;
        const texto = salida.mensajes[i];
        let wamid: string | null;
        try {
          ({ wamid } = await enviarTexto(pnid, c.wa_usuario, texto));
        } catch (e) {
          if (!esLimiteKapso(e)) {
            // Si ya salió una burbuja, el reintento no vuelve a responder: se deja la pausa puesta
            if (i > 0) await pausarSiTraspaso();
            throw e;
          }
          await pausarSiTraspaso();
          // Sin cupo en Kapso: lo que falta queda como borrador para enviarlo desde el teléfono, y se avisa una vez
          await sql`insert into wa.borradores (conversacion_id, mensajes, acciones)
                    values (${convId}::uuid, ${sql.json(salida.mensajes.slice(i) as any)}, ${sql.json(salida.acciones as any)})`;
          await marcarKapsoBloqueado();
          await quitar("kapso sin cupo: borrador");
          return "kapso sin cupo · borrador guardado";
        }
        await sql`insert into wa.mensajes (wamid, conversacion_id, direccion, tipo, texto, enviado_en)
                  values (${wamid}, ${convId}::uuid, 'saliente_api', 'text', ${texto}, now())`;
        if (c.oportunidad_id) {
          await sql`select core.api_registrar_actividad(${sql.json({ oportunidad_id: c.oportunidad_id, tipo: "whatsapp", resultado: "enviado", nota: texto } as any)}, 'Agente IA')`;
        }
      }
      if (corte) {
        await pausarSiTraspaso();
        await sql`insert into wa.agente_log (conversacion_id, modo, herramientas, error)
                  values (${convId}::uuid, ${modo}, ${salida.acciones.map((a) => a.herramienta)}, ${`no enviado: ${corte}`})`;
        if (corte === "mensaje nuevo del cliente") return "esperando mensaje nuevo";
        await quitar(corte);
        return `no enviado · ${corte}`;
      }
      // Documentos que armaron las herramientas (hoy: PDF de cotización PPF), después del texto
      const docs = new Map<string, any>();
      for (const a of salida.acciones) {
        const d = (a.resultado?.data as any)?.documento;
        if (a.resultado?.ok && d?.url) docs.set(d.nombre, d);
      }
      // La ficha pudo cambiar en este turno (correo recién dado)
      const fichaAhora = (await sql`select ficha from wa.conversaciones where id = ${convId}::uuid`)[0]?.ficha ?? c.ficha ?? {};
      for (const doc of docs.values()) {
        if (await puedeEnviar(convId, desde, false)) break;
        await pausa(1500, 2500);
        // Un fallo aquí no debe reintentar el turno (el texto ya salió): se deja tarea con el link para enviarlo a mano
        try {
          const { wamid } = await enviarDocumento(pnid, c.wa_usuario, doc.url, doc.nombre);
          await sql`insert into wa.mensajes (wamid, conversacion_id, direccion, tipo, texto, enviado_en)
                    values (${wamid}, ${convId}::uuid, 'saliente_api', 'document', ${`[Documento] ${doc.nombre} · ${doc.url}`}, now())`;
          // Felipe 19-dic: la misma cotización por correo (si el cliente lo dio)
          await enviarCorreoCotizacion(sql, { conv: { ...c, ficha: fichaAhora }, doc, vehiculo: doc.vehiculo });
        } catch (e) {
          await sql`select core.api_crear_tarea(${sql.json({
            titulo: `[WhatsApp] Enviar PDF a ${c.nombre ?? c.telefono_norm ?? ""}`,
            descripcion: `El asesor no pudo enviar ${doc.nombre}. Envíalo a mano: ${doc.url} · Error: ${String((e as any)?.message ?? e).slice(0, 200)}`,
            unidad: c.unidad ?? "carclass", responsable: "Felipe", prioridad: "alta", oportunidad_id: c.oportunidad_id ?? null, empresa_id: c.empresa_id ?? null,
          } as any)}, 'Agente IA')`;
        }
      }
      await sql`update wa.conversaciones set ultima_salida = now() where id = ${convId}::uuid`;
    } else if (modo === "borrador") {
      await sql`insert into wa.borradores (conversacion_id, mensajes, acciones)
                values (${convId}::uuid, ${sql.json(salida.mensajes as any)}, ${sql.json(salida.acciones as any)})`;
    }
    // observar: no se envía ni se guarda borrador
  }
  await pausarSiTraspaso();

  await sql`insert into wa.agente_log (conversacion_id, modelo, modo, tokens_in, tokens_out, cache_read, cache_write, costo_usd, latencia_ms, iteraciones, herramientas, stop_reason)
            values (${convId}::uuid, ${salida.modelo}, ${modo}, ${salida.uso.input}, ${salida.uso.output}, ${salida.uso.cache_read}, ${salida.uso.cache_write},
                    ${salida.uso.costo_usd}, ${Date.now() - t0}, ${salida.iteraciones}, ${salida.acciones.map((a) => a.herramienta)}, ${salida.stop_reason})`;
  await quitar("ok");
  return `ok · ${modo} · ${salida.mensajes.length} burbujas · ${salida.acciones.length} acciones`;
}

async function manejarError(convId: string, intentos: number, err: unknown) {
  const msg = String((err as any)?.message ?? err).slice(0, 500);
  await sql`insert into wa.agente_log (conversacion_id, error) values (${convId}::uuid, ${msg})`;
  if (intentos >= MAX_INTENTOS) {
    const c: any = (await sql`select nombre, telefono_norm, unidad, oportunidad_id, empresa_id from wa.conversaciones where id = ${convId}::uuid`)[0] ?? {};
    await sql`select core.api_crear_tarea(${sql.json({
      titulo: `[WhatsApp] Error de sistema · ${c.nombre ?? c.telefono_norm ?? convId}`,
      descripcion: `El agente falló ${intentos} veces y dejó de intentar. Responde tú esta conversación. Último error: ${msg}`,
      unidad: c.unidad ?? "grupo", responsable: "Felipe", prioridad: "alta", oportunidad_id: c.oportunidad_id ?? null, empresa_id: c.empresa_id ?? null,
    } as any)}, 'Agente IA')`;
    await sql`delete from wa.cola_agente where conversacion_id = ${convId}::uuid`;
  } else {
    // Reintento en 1 minuto
    await sql`update wa.cola_agente set bloqueado_hasta = now() + interval '1 minute', ultimo_error = ${msg} where conversacion_id = ${convId}::uuid`;
  }
}

Deno.serve(async (req) => {
  try {
    // Chat de Felipe con el asesor (Core → Conversaciones → Instrucciones): autentica con el JWT del dueño, no con el secreto
    if (new URL(req.url).pathname.endsWith("/supervisor")) return await supervisor(sql, client, req);
    if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });
    const cfg = await config();
    if (!seguroIgual(req.headers.get("x-agente-secret") ?? "", cfg.agente_secret ?? "")) return new Response("No autorizado", { status: 401 });
    // Simulador de conversaciones (reemplaza la función wa-simular)
    if (new URL(req.url).pathname.endsWith("/simular")) return await simular(sql, client, cfg, req);

    // Plantillas de WhatsApp: GET = estado en Meta, POST = enviar la de seguimiento a revisión
    if (new URL(req.url).pathname.endsWith("/plantillas")) {
      const p = await plantillas(cfg.waba_id, req.method === "POST");
      return new Response(JSON.stringify(p.body), { status: p.status, headers: { "content-type": "application/json" } });
    }

    const tomados = await sql`select * from wa.tomar_cola(3)`;
    const resultados: string[] = [];
    for (const t of tomados) {
      try {
        resultados.push(await procesar(t.conversacion_id, t.procesar_desde, cfg));
      } catch (e) {
        await manejarError(t.conversacion_id, t.intentos, e);
        resultados.push(`error`);
      }
    }
    // Seguimientos vencidos (23 h, día 3, día 7, día 10): ver seguimientos.ts
    let seguimientos: string[] = [];
    try { seguimientos = await procesarSeguimientos(sql, client, cfg, await promptSistema(sql)); }
    catch (e) { seguimientos = [`error: ${String((e as any)?.message ?? e).slice(0, 120)}`]; }
    return new Response(JSON.stringify({ ok: true, procesados: resultados, seguimientos }), { headers: { "content-type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { "content-type": "application/json" } });
  }
});
