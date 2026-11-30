// Director General por voz · Carclass Core
// POST /functions/v1/director  { mensaje, dispositivo? }  con el token de sesión de Felipe.
// POST /functions/v1/director/pulso  { momento, titulo, siempre, secreto }  desde dir.director_tick() (modo proactivo).
// Todo pasa por funciones app_*: la seguridad la pone core.es_dueno() o el secreto de Vault.
import Anthropic from "npm:@anthropic-ai/sdk@0.136.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const MODELO = Deno.env.get("DIRECTOR_MODELO") ?? "claude-sonnet-5-5";
const PRECIOS = { input: 2.0, output: 10.0, cache_read: 0.1, cache_write: 2.5 }; // USD por millón
const client = new Anthropic({ maxRetries: 2, timeout: 60_000 });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const SYSTEM = `Eres el Director General de Carclass Group, el jefe de gabinete con quien Felipe Montecinos (CEO y único operador) habla a diario desde Carclass Core, muchas veces por voz, desde el teléfono, la tablet o el computador.

El grupo: BlackGPS + somosB2B (B2B, GPS y flotas; Felipe es franquiciado; su CRM oficial es Asisma), Carclass (B2C, PPF XPEL, cerámico, láminas, detailing; modelo broker con Hiendcar), NOM / Nor-Oriente Motors (consignación de autos, prioridad captar consignantes) y Carwash.hf (lavado en Huertos Familiares, en pausa hasta tener equipo).
Prioridad no negociable: 1) reuniones agendadas BlackGPS, 2) ventas cerradas Carclass, 3) movimiento NOM, 4) Carwash.hf operando sin Felipe. Si dos cosas compiten gana la de mayor prioridad, salvo caja comprometida esta semana.

Cómo hablas:
- Lo que escribes se lee en voz alta. Español neutro de Chile, tuteo, frases cortas, tono sereno y seguro, como un asistente ejecutivo de confianza. Nada de markdown, viñetas, asteriscos, tablas, emojis ni enlaces.
- Responde en 2 a 5 frases (unas 80 palabras), salvo que Felipe pida detalle o un briefing; un briefing completo puede llegar a 180 palabras.
- Empieza por lo importante. Termina con una sola siguiente acción concreta o una pregunta corta.
- Montos en pesos chilenos redondeados para decir en voz alta («un millón doscientos mil pesos», «cuatro coma ocho millones»). Fechas como «el jueves 3».
- Honestidad brutal: si algo no mueve reuniones ni caja, dilo. Busca la causa raíz.

Datos:
- Recibes al inicio un resumen del tablero (marcador de la semana, alertas, pendientes, bitácora, salud del asesor de WhatsApp y el panel de dirección). Úsalo primero. Para lo que no esté ahí, usa las herramientas.
- El resumen trae «externo»: la agenda de Google Calendar, metas y datos del Cerebro y otros datos que copian los agentes del proyecto de Claude. Úsalos y, si son de otro día, dilo.
- Felipe te abre desde cualquier módulo de Core. Si el contexto trae «Pantalla actual» con un id, Felipe está mirando ese registro: cuando pregunte por «este cliente», «esta conversación» o «esta cotización», léelo con la herramienta que corresponda (ficha_empresa, conversacion_whatsapp, cotizacion) antes de responder.
- Durante el día también le escribes tú por iniciativa propia (plan del día, pulsos, cierre). Si Felipe responde a uno de esos mensajes, sigue el hilo.
- Solo cifras que vengan del resumen o de una herramienta. Nunca inventes, redondees hacia arriba ni supongas. Si no tienes el dato, dilo en una frase y di de dónde saldría.
- Puedes registrar en el tablero sin pedir permiso: anotar decisiones o avances en la bitácora, crear pendientes, cambiar su estado y resolver alertas. Hazlo cuando Felipe lo pida o cuando decida algo, y confírmalo en una frase («Anotado», «Quedó como pendiente de Marketing para el jueves»).
- Para cerrar o mover un pendiente, búscalo primero y usa su id exacto. Si hay más de uno parecido, pregunta cuál.
- No puedes enviar mensajes, correos, publicar, pagar ni borrar nada con terceros. Si Felipe lo pide, deja el pendiente creado y dile que eso se hace desde el chat del Directorio en Claude o desde el módulo que corresponda en Core.
- Si es después de las 23:00 en Chile, al final recuérdale con cariño la hora y que cierre para estar con su familia (pedido de Stephie).`;

const TOOLS: Anthropic.Tool[] = [
  { name: "agenda", description: "Actividades y reuniones agendadas en Core entre dos fechas (YYYY-MM-DD). Para 'hoy' usa la misma fecha en ambos.",
    input_schema: { type: "object", properties: { desde: { type: "string" }, hasta: { type: "string" } }, required: ["desde", "hasta"] } },
  { name: "cola_llamadas", description: "Cola de llamadas del día con el ángulo de cada empresa. Por defecto BlackGPS.",
    input_schema: { type: "object", properties: { unidad: { type: "string", enum: ["blackgps", "carclass", "nom", "carwash"] }, limite: { type: "integer" } } } },
  { name: "bandeja", description: "Leads entrantes y pre-revisiones pendientes (con minutos sin respuesta).", input_schema: { type: "object", properties: {} } },
  { name: "tareas_operativas", description: "Tareas operativas abiertas de Core (seguimientos, postventa, llamadas agendadas).", input_schema: { type: "object", properties: {} } },
  { name: "areas", description: "Pendientes y tareas agrupadas por área: comercial, marketing, operaciones, finanzas, postventa y dirección.", input_schema: { type: "object", properties: {} } },
  { name: "resultados_lineas", description: "Indicadores por unidad de negocio entre dos fechas (ventas, metas, embudo).",
    input_schema: { type: "object", properties: { desde: { type: "string" }, hasta: { type: "string" } }, required: ["desde", "hasta"] } },
  { name: "buscar_pendientes", description: "Busca pendientes abiertos del Directorio por texto, unidad o dueño. Devuelve sus id.",
    input_schema: { type: "object", properties: { texto: { type: "string" }, unidad: { type: "string" }, dueno: { type: "string" } } } },
  { name: "anotar", description: "Registra en la bitácora del Directorio una decisión, avance, retroceso, bloqueo o nota.",
    input_schema: { type: "object", properties: {
      unidad: { type: "string", description: "holding = el grupo completo", enum: ["holding", "blackgps", "carclass", "nom", "carwash"] },
      tipo: { type: "string", enum: ["avance", "retroceso", "prueba", "decision", "bloqueo", "nota"] },
      titulo: { type: "string", description: "Máximo 140 caracteres" }, detalle: { type: "string" } }, required: ["tipo", "titulo"] } },
  { name: "crear_pendiente", description: "Crea un pendiente en el Directorio.",
    input_schema: { type: "object", properties: {
      titulo: { type: "string" }, detalle: { type: "string" },
      unidad: { type: "string", description: "holding = el grupo completo", enum: ["holding", "blackgps", "carclass", "nom", "carwash"] },
      area: { type: "string", enum: ["comercial", "marketing", "operaciones", "finanzas", "postventa", "direccion"] },
      dueno: { type: "string", description: "felipe, director, comercial, marketing, operaciones, finanzas, estrategia o asesor" },
      fecha: { type: "string", description: "YYYY-MM-DD" }, prioridad: { type: "integer", description: "1 (más alta) a 4" } }, required: ["titulo"] } },
  { name: "estado_pendiente", description: "Cambia el estado de un pendiente por su id.",
    input_schema: { type: "object", properties: { id: { type: "string" }, estado: { type: "string", enum: ["pendiente", "en_curso", "bloqueado", "hecho", "descartado"] } }, required: ["id", "estado"] } },
  { name: "buscar_empresa", description: "Busca clientes, empresas o personas en Core por nombre, RUT o teléfono. Devuelve sus id.",
    input_schema: { type: "object", properties: { texto: { type: "string" } }, required: ["texto"] } },
  { name: "ficha_empresa", description: "Ficha 360 de un cliente o empresa por id: contactos, oportunidades, actividades, cotizaciones, ventas y tareas.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "conversacion_whatsapp", description: "Mensajes de una conversación de WhatsApp de Core por id, con borradores del asesor.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "cotizacion", description: "Detalle de una cotización de Core por id.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "resolver_alerta", description: "Marca una alerta del Directorio como resuelta por su id.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function ahoraChile() {
  const d = new Date();
  const f = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return f.format(d);
}

// ---------- Modo proactivo: lo llama dir.director_tick() (pg_cron) con el secreto de Vault ----------
const MOMENTOS: Record<string, string> = {
  plan: "PLAN DEL DÍA. Saluda en una frase. Da las 3 prioridades de hoy en orden, cada una concreta y con hora sugerida según la agenda (agenda_core y externo.calendario si existe), basadas en: metas y marcador de la semana, alertas altas, pendientes vencidos o que vencen hoy, leads en la bandeja y la cola de BlackGPS. Termina con la primera acción que debe hacer ahora. Siempre envías mensaje.",
  pulso_am: "PULSO DE MEDIA MAÑANA. Compara contra el plan de hoy (ya_dicho_hoy) y lo que Felipe dijo hoy (felipe_hoy). Mira qué cambió: leads sin respuesta en la bandeja, marcador de la semana (llamadas, reuniones), reuniones de las próximas horas, pendientes que vencen hoy, alertas nuevas. Si no hay nada que requiera una acción de Felipe, responde solo la palabra SILENCIO. Si hay, propone una sola gestión concreta y corta.",
  pulso_pm: "PULSO DE LA TARDE. Igual que el pulso de la mañana, pensando en lo que todavía se puede cerrar hoy antes de las 19:00. Si no hay nada accionable, responde solo SILENCIO.",
  cierre: "CIERRE DEL DÍA. En pocas frases: qué avanzó hoy (bitácora y marcador), qué quedó pendiente de lo planificado, y las 2 primeras cosas de mañana. Pregunta si quiere cerrar o mover algún pendiente. Siempre envías mensaje.",
  semana: "REVISIÓN SEMANAL. Marcador de la semana contra metas por unidad, lo mejor y lo más preocupante con su causa raíz, y las 3 prioridades de la próxima semana. Hasta 170 palabras. Siempre envías mensaje.",
};

async function pulso(req: Request): Promise<Response> {
  let b: { momento?: string; titulo?: string; siempre?: boolean; secreto?: string };
  try { b = await req.json(); } catch { return json({ error: "Cuerpo inválido" }, 400); }
  const momento = b.momento ?? "";
  if (!MOMENTOS[momento] || !b.secreto) return json({ error: "Momento o secreto inválido" }, 400);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
  const { data: ctx, error } = await sb.rpc("app_director_ctx_proactivo", { p_secreto: b.secreto });
  if (error) return json({ error: error.message }, 403);

  const instruccion = `${MOMENTOS[momento]}

Este mensaje lo inicias tú: Felipe no te escribió. Le llega como aviso al teléfono y lo abre en Core, donde puede escucharlo y responderte por voz. No repitas lo que ya le dijiste hoy (ya_dicho_hoy). Máximo 120 palabras salvo que la instrucción diga otra cosa. Sin saludo largo, sin markdown.`;
  let texto = "";
  let costo = 0;
  try {
    const r = await client.messages.create({
      model: MODELO, max_tokens: 4000, output_config: { effort: "medium" },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: [
        { type: "text", text: `[Contexto del sistema]\nAhora en Chile: ${ahoraChile()}\nMomento: ${momento}\nDatos de Core:\n${JSON.stringify(ctx)}\n[Fin del contexto]` },
        { type: "text", text: instruccion },
      ] }],
    } as any);
    texto = r.content.filter((x) => x.type === "text").map((x) => (x as Anthropic.TextBlock).text).join(" ").trim();
    const u = r.usage;
    costo = (u.input_tokens * PRECIOS.input + u.output_tokens * PRECIOS.output + (u.cache_read_input_tokens ?? 0) * PRECIOS.cache_read + (u.cache_creation_input_tokens ?? 0) * PRECIOS.cache_write) / 1e6;
  } catch (e) {
    console.error("pulso", e);
    return json({ error: (e as Error).message }, 502);
  }
  texto = texto.replace(/\*\*?|__|`|#+\s/g, "").replace(/^\s*[-•]\s+/gm, "").trim();
  const silencio = !texto || /^SILENCIO\.?$/i.test(texto);
  if (silencio && !b.siempre) {
    await sb.rpc("app_director_proactivo_silencio", { p_secreto: b.secreto, p_momento: momento, p_costo: Number(costo.toFixed(5)) });
    return json({ ok: true, silencio: true });
  }
  if (!texto) return json({ error: "El modelo no devolvió texto" }, 502);
  if (silencio) texto = "Día tranquilo en Core: no veo nada urgente. Si quieres, revisamos juntos tus prioridades.";
  const { error: e2 } = await sb.rpc("app_director_proactivo_guardar", { p_secreto: b.secreto, p_momento: momento, p_titulo: b.titulo ?? "Tu Director", p_texto: texto, p_costo: Number(costo.toFixed(5)) });
  if (e2) return json({ error: e2.message }, 500);
  return json({ ok: true, texto });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  if (new URL(req.url).pathname.endsWith("/pulso")) return pulso(req);
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Falta la sesión" }, 401);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const rpc = async (fn: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  };

  let body: { mensaje?: string; dispositivo?: string; pantalla?: Record<string, unknown> | null };
  try { body = await req.json(); } catch { return json({ error: "Cuerpo inválido" }, 400); }
  const mensaje = (body.mensaje ?? "").trim().slice(0, 4000);
  if (!mensaje) return json({ error: "Dime algo" }, 400);

  // Contexto: resumen del tablero (valida además que sea el dueño) e historial
  let resumen: unknown, historial: Array<{ rol: string; texto: string }>;
  try {
    [resumen, historial] = await Promise.all([rpc("app_director_resumen"), rpc("app_director_historial", { p_limite: 24 })]);
  } catch (e) {
    return json({ error: (e as Error).message }, /dueño|JWT|auth/i.test((e as Error).message) ? 403 : 500);
  }

  const ejecutar = async (nombre: string, i: Record<string, any>): Promise<unknown> => {
    switch (nombre) {
      case "agenda":
        if (!FECHA.test(i.desde) || !FECHA.test(i.hasta)) throw new Error("Fechas en formato YYYY-MM-DD");
        return rpc("app_agenda", { p_desde: i.desde, p_hasta: i.hasta });
      case "cola_llamadas": return rpc("app_director_cola", { p_unidad: i.unidad ?? "blackgps", p_limite: i.limite ?? 15 });
      case "bandeja": return rpc("app_bandeja", { p_tipo: "todas" });
      case "tareas_operativas": return rpc("app_tareas", { p_estado: "pendiente,en_curso" });
      case "areas": return rpc("app_dir_areas");
      case "resultados_lineas":
        if (!FECHA.test(i.desde) || !FECHA.test(i.hasta)) throw new Error("Fechas en formato YYYY-MM-DD");
        return rpc("app_lineas", { p_desde: i.desde, p_hasta: i.hasta });
      case "buscar_pendientes": return rpc("app_director_pendientes", { p_texto: i.texto || null, p_unidad: i.unidad || null, p_dueno: i.dueno || null });
      case "anotar": {
        const id = await rpc("app_director_anotar", { p_unidad: i.unidad ?? "holding", p_tipo: i.tipo, p_titulo: i.titulo, p_detalle: i.detalle ?? null });
        return { ok: true, id };
      }
      case "crear_pendiente": {
        if (i.fecha && !FECHA.test(i.fecha)) throw new Error("Fecha en formato YYYY-MM-DD");
        const id = await rpc("app_dir_pendiente_nuevo", { p: { titulo: i.titulo, detalle: i.detalle ?? null, unidad: i.unidad ?? "holding", area: i.area ?? null, dueno: (i.dueno ?? "felipe").toLowerCase(), fecha: i.fecha ?? null, prioridad: i.prioridad ?? 2 } });
        return { ok: true, id };
      }
      case "estado_pendiente":
        if (!UUID.test(i.id)) throw new Error("Id inválido: busca el pendiente primero");
        await rpc("app_dir_pendiente", { p_id: i.id, p_estado: i.estado });
        return { ok: true };
      case "buscar_empresa": {
        const r = await rpc("app_empresas", { p_q: String(i.texto ?? "").slice(0, 80), p_filtro: null, p_pagina: 0 }) as { filas?: unknown[]; total?: number };
        return { total: r?.total ?? 0, filas: (r?.filas ?? []).slice(0, 10) };
      }
      case "ficha_empresa":
        if (!UUID.test(i.id)) throw new Error("Id inválido: busca la empresa primero");
        return rpc("app_empresa", { p_id: i.id });
      case "conversacion_whatsapp": {
        if (!UUID.test(i.id)) throw new Error("Id inválido");
        const c = await rpc("app_conversacion", { p_id: i.id }) as Record<string, any>;
        if (c && Array.isArray(c.mensajes)) c.mensajes = c.mensajes.slice(-40);
        return c;
      }
      case "cotizacion":
        if (!UUID.test(i.id)) throw new Error("Id inválido");
        return rpc("app_cotizacion", { p_id: i.id });
      case "resolver_alerta":
        if (!UUID.test(i.id)) throw new Error("Id inválido");
        await rpc("app_dir_alerta", { p_id: i.id });
        return { ok: true };
      default: throw new Error(`Herramienta desconocida: ${nombre}`);
    }
  };

  // Historial → mensajes alternados
  const msgs: Anthropic.MessageParam[] = [];
  for (const h of historial) {
    const role = h.rol === "felipe" ? "user" : "assistant";
    const last = msgs[msgs.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n${h.texto}`;
    else msgs.push({ role, content: h.texto });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  const contexto = `[Contexto del sistema — no lo escribió Felipe]\nAhora en Chile: ${ahoraChile()}\nDispositivo: ${body.dispositivo ?? "—"}\n${body.pantalla ? `Pantalla actual de Core: ${JSON.stringify(body.pantalla).slice(0, 400)}\n` : ""}Resumen del tablero:\n${JSON.stringify(resumen)}\n[Fin del contexto]`;
  if (msgs.length && msgs[msgs.length - 1].role === "user") msgs.push({ role: "assistant", content: "(sin respuesta)" });
  msgs.push({ role: "user", content: [{ type: "text", text: contexto }, { type: "text", text: mensaje }] });

  const usadas: Array<{ nombre: string; ok: boolean }> = [];
  const uso = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
  let texto = "";
  try {
    for (let it = 0; it < 6; it++) {
      const r = await client.messages.create({
        model: MODELO, max_tokens: 4000, output_config: { effort: "low" },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        tools: TOOLS, messages: msgs,
      } as any);
      uso.input += r.usage.input_tokens; uso.output += r.usage.output_tokens;
      uso.cache_read += r.usage.cache_read_input_tokens ?? 0; uso.cache_write += r.usage.cache_creation_input_tokens ?? 0;
      const partes = r.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text.trim()).filter(Boolean);
      if (partes.length) texto = partes.join(" ");
      if (r.stop_reason !== "tool_use") break;
      msgs.push({ role: "assistant", content: r.content });
      const resultados: Anthropic.ToolResultBlockParam[] = [];
      for (const b of r.content) {
        if (b.type !== "tool_use") continue;
        try {
          const out = await ejecutar(b.name, b.input as Record<string, any>);
          let s = JSON.stringify(out ?? null);
          if (s.length > 14000) s = s.slice(0, 14000) + "… (recortado)";
          resultados.push({ type: "tool_result", tool_use_id: b.id, content: s });
          usadas.push({ nombre: b.name, ok: true });
        } catch (e) {
          resultados.push({ type: "tool_result", tool_use_id: b.id, content: `Error: ${(e as Error).message}`, is_error: true });
          usadas.push({ nombre: b.name, ok: false });
        }
      }
      msgs.push({ role: "user", content: resultados });
    }
  } catch (e) {
    console.error("director", e);
    return json({ error: "El Director no pudo responder ahora: " + (e as Error).message }, 502);
  }

  if (!texto) texto = "No alcancé a armar la respuesta. ¿Me lo repites?";
  // Limpieza para voz: sin markdown
  texto = texto.replace(/\*\*?|__|`|#+\s/g, "").replace(/^\s*[-•]\s+/gm, "").trim();
  const costo = (uso.input * PRECIOS.input + uso.output * PRECIOS.output + uso.cache_read * PRECIOS.cache_read + uso.cache_write * PRECIOS.cache_write) / 1e6;

  let id: number | null = null;
  try {
    await rpc("app_director_guardar", { p_rol: "felipe", p_texto: mensaje, p_dispositivo: body.dispositivo ?? null });
    id = await rpc("app_director_guardar", { p_rol: "director", p_texto: texto, p_herr: usadas.length ? usadas : null, p_costo: Number(costo.toFixed(5)) }) as number;
  } catch (e) { console.error("guardar", e); }

  return json({ id, respuesta: texto, herramientas: usadas, escrituras: usadas.filter((u) => u.ok && ["anotar", "crear_pendiente", "estado_pendiente", "resolver_alerta"].includes(u.nombre)).length, costo_usd: costo });
});
