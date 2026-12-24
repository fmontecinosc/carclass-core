// Seguimientos del asesor (wa.seguimientos): los programa la herramienta programar_seguimiento (23 h, día 3, día 7,
// día 10 = perdida) o Felipe a mano. Cada vez que corre wa-agente se procesan los vencidos:
//  - Si el cliente respondió después de programarlos, se cancelan todos (la conversación siguió sola).
//  - Si la conversación está pausada, se corren al fin de la pausa. Si la tomó un humano o se cerró, se cancelan.
//  - texto_libre / plantilla: Claude escribe UN mensaje que aporte algo nuevo. Con la ventana de 24 h abierta y la unidad
//    en «activo» se envía; en «borrador» queda como borrador; si no se puede enviar, queda como tarea con el texto listo.
//    Con wa.config.plantilla_seguimiento = activa, la ventana cerrada se resuelve con la plantilla aprobada por Meta.
//  - marcar_perdida: la oportunidad pasa a perdida (sin_respuesta) si la unidad está en «activo»; si no, tarea.
import type Anthropic from "npm:@anthropic-ai/sdk@0.136.0";
import type postgres from "npm:postgres@3.4.4";
import { pensar } from "./cerebro.ts";
import { enviarTexto, enviarDocumento, enviarPlantilla, textoPlantilla, pausa } from "./kapso.ts";
import { HERRAMIENTAS, crearEjecutor, type Conversacion } from "./herramientas.ts";
import { enviarCorreoCotizacion } from "./correo.ts";

// Felipe 20-dic (caso Rodrigo CX-5): si en el chat se dio un valor de PPF y nunca salió el documento, el seguimiento
// no puede ser solo texto: lleva la cotización en PDF. Solo estas herramientas se habilitan en un seguimiento.
const HERR_SEGUIMIENTO = new Set(["consultar_ppf_modelo", "enviar_cotizacion_ppf"]);
async function cotizacionPendiente(sql: Sql, c: any): Promise<boolean> {
  if ((c.unidad ?? "carclass") !== "carclass") return false;
  const r: any = (await sql`
    select exists(select 1 from wa.mensajes where conversacion_id = ${c.id}::uuid and direccion like 'saliente%'
                  and texto ~* '\$ ?[0-9]{1,3}(\.[0-9]{3})+' and texto ~* '(ppf|kit|frontal|full|completo|xpel|gloss|ultimate)') as precio,
           exists(select 1 from wa.mensajes where conversacion_id = ${c.id}::uuid and direccion like 'saliente%' and tipo = 'document') as doc`)[0];
  return !!r?.precio && !r?.doc;
}

type Sql = ReturnType<typeof postgres>;
const AUTOR = "Agente IA";
const TZ = "America/Santiago";

const fechaChile = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
const ahoraChile = () =>
  new Intl.DateTimeFormat("es-CL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());

// Historial de texto completo (puede terminar en un mensaje nuestro): base para escribir el seguimiento
async function historialTexto(sql: Sql, convId: string): Promise<Anthropic.MessageParam[]> {
  const filas = await sql`
    select * from (select direccion, tipo, texto, enviado_en from wa.mensajes
                   where conversacion_id = ${convId}::uuid order by enviado_en desc limit 30) t
    order by enviado_en asc`;
  const out: Anthropic.MessageParam[] = [];
  for (const f of filas as any[]) {
    const rol: "user" | "assistant" = f.direccion === "entrante" ? "user" : "assistant";
    const texto = f.texto ? String(f.texto) : `[${f.tipo}]`;
    const prev = out[out.length - 1];
    if (prev && prev.role === rol) (prev.content as Anthropic.ContentBlockParam[]).push({ type: "text", text: texto });
    else out.push({ role: rol, content: [{ type: "text", text: texto }] });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

// Datos de la plantilla de seguimiento (wa.config.plantilla_seguimiento = 'activa' cuando Meta la aprueba). Sin nombre o
// sin auto no se usa: el seguimiento queda como tarea, igual que antes.
function datosPlantilla(c: any): { nombre: string; auto: string } | null {
  const f = c.ficha ?? {};
  const nombre = (String(f.nombre ?? c.nombre ?? "").match(/\p{L}+/u) ?? [""])[0];
  const auto = [f.marca, f.modelo].filter(Boolean).join(" ").trim();
  return nombre.length > 1 && auto && (c.unidad ?? "carclass") === "carclass" ? { nombre, auto } : null;
}
// Una plantilla llega sin que el cliente haya escrito: solo de lunes a sábado entre 9:00 y 20:00 de Chile
function horarioPlantilla(): boolean {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return v("weekday") !== "Sun" && Number(v("hour")) >= 9 && Number(v("hour")) < 20;
}
const APROBADO = /^Texto aprobado por Felipe:\s*/;

function instruccion(s: any, horas: number, conPdf = false, plantilla = false): string {
  if (conPdf) return [
    "[Instrucción interna de seguimiento — no la escribió el cliente]",
    `El cliente no ha respondido desde nuestro último mensaje (hace unas ${horas} horas).`,
    "En esta conversación diste un valor de PPF por escrito pero NUNCA se envió la cotización en PDF. Eso es un error que hay que corregir ahora:",
    "1) Llama enviar_cotizacion_ppf con el auto que ya conoces (si hace falta, primero consultar_ppf_modelo). Usa el nombre que tengas; no pidas apellido ni correo antes.",
    "2) Escribe UN mensaje breve (1 a 3 líneas) que acompañe el documento: le envías la cotización formal con fotos y detalle, recomiendas una opción y cierras con una pregunta simple. Si no tienes su correo, pídelo en el mismo mensaje para enviársela también por correo.",
    "Si la herramienta responde que la cotización queda por aprobar o falla, escribe un seguimiento normal sin prometer plazos. Si el cliente dijo que no le interesa, responde exactamente: OMITIR",
  ].join("\n");
  return [
    "[Instrucción interna de seguimiento — no la escribió el cliente]",
    `El cliente no ha respondido desde nuestro último mensaje (hace unas ${horas} horas).`,
    "Escribe UN mensaje breve de seguimiento (1 a 3 líneas, una sola burbuja), cálido y sin presión, que aporte algo nuevo.",
    s.idea ? `Idea para aportar: ${s.idea}` : "",
    "Nunca preguntes «¿viste la cotización?» ni repitas la cotización completa. No prometas enviar fotos ni nada que no puedas mandar ahora mismo; si aún no compartiste la página web del servicio, puedes compartirla.",
    plantilla ? "El mensaje va dentro de una plantilla que ya saluda por su nombre, menciona la cotización de su auto y cierra ofreciendo dejarlo para más adelante: escribe SOLO la parte del medio, sin saludo ni despedida, en una línea de máximo 250 caracteres." : "",
    "No uses herramientas. Si ya no corresponde escribir (por ejemplo, el cliente dijo que no le interesa o pidió que no lo contacten), responde exactamente: OMITIR",
  ].filter(Boolean).join("\n");
}

async function tarea(sql: Sql, c: any, titulo: string, descripcion: string) {
  await sql`select core.api_crear_tarea(${sql.json({
    titulo, descripcion, unidad: c.unidad ?? "carclass", responsable: "Felipe", prioridad: "media",
    vence: fechaChile(new Date()), oportunidad_id: c.oportunidad_id ?? null, empresa_id: c.empresa_id ?? null,
  } as any)}, ${AUTOR})`;
}

export async function procesarSeguimientos(sql: Sql, client: Anthropic, cfg: Record<string, string>, system: string): Promise<string[]> {
  // Se toman hasta 3 vencidos y se corren 10 minutos (reintento natural si algo falla a mitad de camino)
  const lote = await sql`
    update wa.seguimientos s set cuando = now() + interval '10 minutes'
    where s.id in (select id from wa.seguimientos where estado = 'pendiente' and cuando <= now()
                   order by cuando limit 3 for update skip locked)
    returning s.*`;
  const out: string[] = [];
  for (const s of lote as any[]) {
    try { out.push(await uno(sql, client, cfg, system, s)); }
    catch (e) { out.push(`seguimiento error: ${String((e as any)?.message ?? e).slice(0, 120)}`); }
  }
  return out;
}

async function uno(sql: Sql, client: Anthropic, cfg: Record<string, string>, system: string, s: any): Promise<string> {
  const fin = (estado: string) => sql`update wa.seguimientos set estado = ${estado} where id = ${s.id}`;
  const c: any = (await sql`
    select c.*, o.etapa, o.estado as op_estado from wa.conversaciones c
    left join crm.oportunidades o on o.id = c.oportunidad_id where c.id = ${s.conversacion_id}::uuid`)[0];
  if (!c || !["lead", "sin_unidad"].includes(c.estado)) { await fin("cancelado"); return "cancelado: conversación cerrada"; }
  if (c.agente_activo === false) { await fin("cancelado"); return "cancelado: tomada por humano"; }
  if (c.op_estado && c.op_estado !== "abierta") { await fin("cancelado"); return `cancelado: oportunidad ${c.op_estado}`; }

  // ¿El cliente escribió después de programar el seguimiento? Entonces la conversación siguió: se cancelan todos.
  const respondio = await sql`select 1 from wa.mensajes where conversacion_id = ${c.id}::uuid and direccion = 'entrante' and enviado_en > ${s.creado_en} limit 1`;
  if (respondio.length) {
    await sql`update wa.seguimientos set estado = 'cancelado' where conversacion_id = ${c.id}::uuid and estado = 'pendiente'`;
    await fin("cancelado");
    return "cancelado: el cliente respondió";
  }
  // Un mensaje que Felipe ordena desde «Instrucciones al asesor» no espera la pausa (caso Cristian 2-dic: quedaba para el día siguiente)
  const deFelipe = /^Pedido de Felipe/.test(String(s.idea ?? ""));
  if (!deFelipe && c.agente_pausado_hasta && new Date(c.agente_pausado_hasta) > new Date()) {
    await sql`update wa.seguimientos set cuando = ${new Date(new Date(c.agente_pausado_hasta).getTime() + 5 * 60_000)} where id = ${s.id}`;
    return "pospuesto: pausa";
  }
  let modo: string = (await sql`select wa.modo_agente(${c.unidad ?? "carclass"}) as m`)[0].m;
  if (modo === "apagado") { await fin("cancelado"); return "cancelado: asesor apagado"; }
  // Kapso sin cupo (ver index.ts): el seguimiento queda como borrador para enviarlo desde el teléfono
  if (modo === "activo" && cfg.kapso_limite_hasta && new Date(cfg.kapso_limite_hasta) > new Date()) modo = "borrador";
  const nombre = c.nombre ?? c.telefono_norm ?? "cliente";

  if (s.canal === "marcar_perdida") {
    if (modo === "activo" && c.oportunidad_id) {
      await sql`select core.api_mover_etapa(${sql.json({ oportunidad_id: c.oportunidad_id, estado: "perdida", motivo_codigo: "sin_respuesta", motivo: "Sin respuesta tras los seguimientos" } as any)}, ${AUTOR})`;
      await fin("enviado");
      return "perdida: sin respuesta";
    }
    await tarea(sql, c, `[Seguimiento] Cerrar como perdida · ${nombre}`, "No respondió después de los seguimientos. Si corresponde, márcala como perdida (sin respuesta).");
    await fin("omitido");
    return "tarea: cerrar perdida";
  }

  // Ventana de 24 h cerrada: se envía con la plantilla aprobada por Meta, si está activa y hay datos para llenarla
  const abierta = c.ventana_hasta && new Date(c.ventana_hasta).getTime() > Date.now() + 60_000;
  const tpl = !abierta && modo === "activo" && cfg.plantilla_seguimiento === "activa" ? datosPlantilla(c) : null;
  if (tpl && !horarioPlantilla()) {
    await sql`update wa.seguimientos set cuando = now() + interval '1 hour' where id = ${s.id}`;
    return "pospuesto: fuera de horario";
  }

  // Escribir el seguimiento
  const hist = await historialTexto(sql, c.id);
  const ultSalida = c.ultima_salida ? new Date(c.ultima_salida) : new Date(s.creado_en);
  const horas = Math.max(1, Math.round((Date.now() - ultSalida.getTime()) / 3_600_000));
  const conPdf = await cotizacionPendiente(sql, c);
  const instr: Anthropic.ContentBlockParam = { type: "text", text: instruccion(s, horas, conPdf && !tpl, !!tpl) };
  const ult = hist[hist.length - 1];
  if (ult && ult.role === "user") (ult.content as Anthropic.ContentBlockParam[]).push(instr);
  else hist.push({ role: "user", content: [instr] });

  const activas = ["carclass", "nom", "blackgps"].filter((u) => cfg[`agente_modo_${u}`] && !["apagado", "observar"].includes(cfg[`agente_modo_${u}`]));
  const conv: Conversacion = {
    id: c.id, estado: c.estado, unidad: c.unidad, flujo: c.flujo, oportunidad_id: c.oportunidad_id,
    empresa_id: c.empresa_id, nombre: c.nombre, telefono_norm: c.telefono_norm, ficha: c.ficha ?? {},
  };
  // El PDF solo se arma si después se puede enviar (activo con ventana abierta)
  const ventanaYa = c.ventana_hasta && new Date(c.ventana_hasta).getTime() > Date.now() + 60_000;
  const usarPdf = conPdf && modo === "activo" && ventanaYa;
  const ejec = crearEjecutor({ sql, conv, modo });
  // Un texto que Felipe ya aprobó sale tal cual, sin pasar por el modelo
  const aprobado = APROBADO.test(String(s.idea ?? "")) ? String(s.idea).replace(APROBADO, "").trim() : null;
  const salida: any = aprobado ? null : await pensar({
    client, modelo: cfg.agente_modelo || undefined, system,
    herramientas: usarPdf ? HERRAMIENTAS.filter((h) => HERR_SEGUIMIENTO.has(h.name)) : [], historial: hist,
    contexto: {
      ahora: ahoraChile(), modo, unidades_activas: activas, unidad: c.unidad, etapa: c.etapa ?? null, nombre: c.nombre,
      ficha: c.ficha ?? {}, origen: "Seguimiento programado",
      ventana_hasta: c.ventana_hasta ? new Date(c.ventana_hasta).toLocaleString("es-CL", { timeZone: TZ }) : null,
    },
    ejecutar: usarPdf
      ? (async (nombreH: string, input: unknown) => HERR_SEGUIMIENTO.has(nombreH) ? (ejec as any)(nombreH, input) : { ok: false, error: "Herramienta no disponible en un seguimiento" }) as any
      : async () => ({ ok: false, error: "Sin herramientas en un seguimiento" }),
    maxIteraciones: usarPdf ? 4 : 2,
  });
  if (salida) await sql`insert into wa.agente_log (conversacion_id, modelo, modo, tokens_in, tokens_out, cache_read, cache_write, costo_usd, iteraciones, herramientas, stop_reason)
            values (${c.id}::uuid, ${salida.modelo}, ${"seguimiento:" + modo}, ${salida.uso.input}, ${salida.uso.output}, ${salida.uso.cache_read},
                    ${salida.uso.cache_write}, ${salida.uso.costo_usd}, ${salida.iteraciones}, ${(salida.acciones ?? []).map((a: any) => a.herramienta)}, ${salida.stop_reason})`;
  let mensajes: string[] = aprobado ? [aprobado] : salida.mensajes.filter((m: string) => m.trim().toUpperCase() !== "OMITIR");
  if (mensajes.length === 0) { await fin("omitido"); return "omitido por el asesor"; }

  const ventanaAbierta = c.ventana_hasta && new Date(c.ventana_hasta).getTime() > Date.now() + 60_000;
  // Meta no acepta saltos de línea en las variables de una plantilla
  const valores = tpl && mensajes.length ? [tpl.nombre, tpl.auto, mensajes.join(" ").replace(/\s+/g, " ").trim()] : null;
  if (valores) mensajes = [textoPlantilla(valores)];
  if (modo === "activo" && (ventanaAbierta || valores)) {
    const pnid = c.phone_number_id || cfg.phone_number_id;
    for (let i = 0; i < mensajes.length; i++) {
      if (i > 0) await pausa();
      let wamid: string | null;
      try {
        ({ wamid } = valores ? await enviarPlantilla(pnid, c.wa_usuario, valores) : await enviarTexto(pnid, c.wa_usuario, mensajes[i]));
      } catch (e) {
        // Un envío fallido no puede quedar en silencio (antes se reintentaba cada 10 min sin aviso): se registra el error
        // y el texto queda como borrador para que Felipe lo envíe desde su WhatsApp, con aviso.
        const msg = String((e as any)?.message ?? e).slice(0, 500);
        await sql`insert into wa.agente_log (conversacion_id, modo, error) values (${c.id}::uuid, ${"seguimiento:" + modo}, ${msg})`;
        if (/Kapso 402/.test(msg)) {
          await sql`insert into wa.config (clave, valor) values ('kapso_limite_hasta', ${new Date(Date.now() + 24 * 3_600_000).toISOString()})
                    on conflict (clave) do update set valor = excluded.valor`;
        }
        await sql`update wa.borradores set estado = 'vencido', resuelto_en = now(), resuelto_por = 'reemplazado'
                  where conversacion_id = ${c.id}::uuid and estado = 'pendiente'`;
        await sql`insert into wa.borradores (conversacion_id, mensajes, acciones)
                  values (${c.id}::uuid, ${sql.json(mensajes.slice(i) as any)}, ${sql.json([{ herramienta: "seguimiento", input: { paso: s.canal, idea: s.idea, error_envio: msg }, resultado: { ok: false } }] as any)})`;
        await sql`select core.push(${"Seguimiento sin enviar"}, ${nombre + " · WhatsApp rechazó el envío; revisa y envía desde Conversaciones"}, ${"#/conversaciones/" + c.id}, ${"wa_seg_err:" + s.id})`;
        await fin("omitido");
        return `seguimiento no enviado: ${msg.slice(0, 80)}`;
      }
      await sql`insert into wa.mensajes (wamid, conversacion_id, direccion, tipo, texto, enviado_en)
                values (${wamid}, ${c.id}::uuid, 'saliente_api', ${valores ? "template" : "text"}, ${mensajes[i]}, now())`;
      if (c.oportunidad_id) {
        await sql`select core.api_registrar_actividad(${sql.json({ oportunidad_id: c.oportunidad_id, tipo: "whatsapp", resultado: "seguimiento", nota: mensajes[i] } as any)}, ${AUTOR})`;
      }
    }
    // Documento de cotización armado en el seguimiento (después del texto) + correo si lo tenemos
    let docs = 0;
    for (const a of (salida?.acciones ?? []) as any[]) {
      const d = a.resultado?.ok ? a.resultado?.data?.documento : null;
      if (!d?.url) continue;
      await pausa(1500, 2500);
      try {
        const { wamid } = await enviarDocumento(pnid, c.wa_usuario, d.url, d.nombre);
        await sql`insert into wa.mensajes (wamid, conversacion_id, direccion, tipo, texto, enviado_en)
                  values (${wamid}, ${c.id}::uuid, 'saliente_api', 'document', ${`[Documento] ${d.nombre} · ${d.url}`}, now())`;
        const fichaAhora = (await sql`select ficha from wa.conversaciones where id = ${c.id}::uuid`)[0]?.ficha ?? c.ficha ?? {};
        await enviarCorreoCotizacion(sql, { conv: { ...c, ficha: fichaAhora }, doc: d, vehiculo: d.vehiculo });
        docs++;
      } catch (e) {
        await tarea(sql, c, `[WhatsApp] Enviar PDF a ${nombre}`, `El seguimiento no pudo enviar ${d.nombre}. Envíalo a mano: ${d.url} · Error: ${String((e as any)?.message ?? e).slice(0, 200)}`);
      }
    }
    await sql`update wa.conversaciones set ultima_salida = now() where id = ${c.id}::uuid`;
    await fin("enviado");
    return docs ? "seguimiento enviado con PDF" : "seguimiento enviado";
  }
  // En borrador Felipe lo envía desde su WhatsApp (coexistencia): ahí no rige la ventana de 24 h de la API
  if (modo === "borrador") {
    await sql`update wa.borradores set estado = 'vencido', resuelto_en = now(), resuelto_por = 'reemplazado'
              where conversacion_id = ${c.id}::uuid and estado = 'pendiente'`;
    await sql`insert into wa.borradores (conversacion_id, mensajes, acciones)
              values (${c.id}::uuid, ${sql.json(mensajes as any)}, ${sql.json([{ herramienta: "seguimiento", input: { paso: s.canal, idea: s.idea }, resultado: { ok: true } }] as any)})`;
    await sql`select core.push(${"Seguimiento propuesto"}, ${nombre + " · revisa y envía desde Conversaciones"}, ${"#/conversaciones/" + c.id}, ${"wa_seg:" + s.id})`;
    await fin("enviado");
    return "seguimiento en borrador";
  }
  // Ventana cerrada (sin plantilla aprobada) o unidad en observar: queda como tarea con el texto listo
  await tarea(sql, c, `[Seguimiento] Escribir a ${nombre}`,
    `${ventanaAbierta ? "El asesor no está en modo activo para esta unidad." : "Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no deja escribirle sin plantilla aprobada."} Texto sugerido:\n\n${mensajes.join("\n\n")}`);
  await sql`select core.push(${"Seguimiento por enviar"}, ${nombre + " · texto listo en Tareas"}, '#/tareas', ${"wa_seg:" + s.id})`;
  await fin("omitido");
  return "tarea: seguimiento a mano";
}
