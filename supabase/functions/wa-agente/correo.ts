// Correo con la cotización (Felipe 19-dic-2026): toda cotización que sale por WhatsApp sale también por correo,
// salvo que el cliente prefiera no darlo (ficha.sin_correo). Se envía con Resend si la función tiene RESEND_API_KEY
// y wa.config.correo_remitente (dominio verificado). Sin eso, queda una tarea y un aviso para que Felipe lo envíe.
type Sql = any;

export interface DocCorreo { url: string; nombre: string; numero?: string | null }

const valido = (e: unknown) => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

export function correoCliente(ficha: Record<string, unknown> | null | undefined): string | null {
  const e = ficha?.email ?? (ficha as any)?.correo;
  return valido(e) ? String(e).trim() : null;
}

function cuerpo(nombre: string, asunto: string, vehiculo: string, firma: string) {
  const hola = nombre ? `Hola ${nombre.split(/\s+/)[0]}:` : "Hola:";
  const txt = [
    hola, "",
    `Te adjunto la cotización${vehiculo ? ` para tu ${vehiculo}` : ""}, tal como conversamos por WhatsApp. Ahí está la opción que te recomiendo y las alternativas, con valores con IVA e instalación incluidos y vigencia de 7 días.`, "",
    "Si tienes cualquier duda, respóndeme este correo o escríbeme por WhatsApp al +56 9 8670 4745.", "",
    "Saludos,", ...firma.split("\n"),
  ].join("\n");
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">${txt.split("\n").map((l) => l ? `<div>${esc(l)}</div>` : "<br>").join("")}</div>`;
  return { asunto, txt, html };
}

// Envía (o deja en tarea) el correo con el PDF. Nunca lanza: un fallo de correo no debe repetir el turno de WhatsApp.
export async function enviarCorreoCotizacion(sql: Sql, o: {
  conv: { id: string; nombre?: string | null; telefono_norm?: string | null; unidad?: string | null; oportunidad_id?: string | null; empresa_id?: string | null; ficha?: Record<string, unknown> };
  doc: DocCorreo; vehiculo?: string; autor?: string;
}): Promise<{ estado: "enviado" | "tarea" | "sin_correo" | "error"; detalle?: string }> {
  const ficha = o.conv.ficha ?? {};
  const para = correoCliente(ficha);
  if (!para) return { estado: "sin_correo" };
  const nombre = String((ficha as any).nombre ?? o.conv.nombre ?? "").trim();
  try {
    const ya = await sql`select 1 from wa.correos where conversacion_id = ${o.conv.id}::uuid and documento_url = ${o.doc.url} and estado = 'enviado' limit 1`.catch(() => []);
    if (ya.length) return { estado: "enviado", detalle: "ya enviado" };
    const cfg = Object.fromEntries((await sql`select clave, valor from wa.config where clave in ('correo_remitente','correo_responder_a','correo_firma','correo_copia')`).map((r: any) => [r.clave, r.valor]));
    const asunto = `Cotización ${o.doc.numero ?? ""}${o.vehiculo ? ` · ${o.vehiculo}` : ""} · Carclass`.replace(/\s+/g, " ");
    const c = cuerpo(nombre, asunto, o.vehiculo ?? "", cfg.correo_firma || "Felipe Montecinos\nCarclass · Dealer oficial Hiendcar");
    const key = Deno.env.get("RESEND_API_KEY");
    if (key && cfg.correo_remitente) {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: cfg.correo_remitente, to: [para], subject: c.asunto, text: c.txt, html: c.html,
          ...(cfg.correo_responder_a ? { reply_to: cfg.correo_responder_a } : {}),
          ...(cfg.correo_copia ? { bcc: [cfg.correo_copia] } : {}),
          attachments: [{ path: o.doc.url, filename: o.doc.nombre.endsWith(".pdf") ? o.doc.nombre : `${o.doc.nombre}.pdf` }],
        }),
      });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`Resend ${r.status}: ${String(j?.message ?? "").slice(0, 160)}`);
      await sql`insert into wa.correos (conversacion_id, para, asunto, documento_url, estado, proveedor_id)
                values (${o.conv.id}::uuid, ${para}, ${c.asunto}, ${o.doc.url}, 'enviado', ${j?.id ?? null})`.catch(() => {});
      if (o.conv.oportunidad_id) {
        await sql`select core.api_registrar_actividad(${sql.json({ oportunidad_id: o.conv.oportunidad_id, tipo: "correo", resultado: "enviado", nota: `${c.asunto} → ${para}` } as any)}, ${o.autor ?? "Agente IA"})`.catch(() => {});
      }
      return { estado: "enviado" };
    }
    // Sin proveedor de correo configurado: tarea con todo listo para enviarlo a mano
    const titulo = `[Correo] Enviar ${o.doc.numero ?? "cotización"} a ${nombre || para}`;
    const hay = await sql`select 1 from ops.tareas where titulo = ${titulo} and estado in ('pendiente','en_curso') limit 1`.catch(() => []);
    if (!hay.length) {
      await sql`select core.api_crear_tarea(${sql.json({
        titulo, descripcion: `Para: ${para}\nAsunto: ${c.asunto}\nAdjunto: ${o.doc.url}\n\n${c.txt}`,
        unidad: o.conv.unidad ?? "carclass", responsable: "Felipe", prioridad: "alta",
        oportunidad_id: o.conv.oportunidad_id ?? null, empresa_id: o.conv.empresa_id ?? null,
      } as any)}, ${o.autor ?? "Agente IA"})`;
    }
    await sql`insert into wa.correos (conversacion_id, para, asunto, documento_url, estado) values (${o.conv.id}::uuid, ${para}, ${c.asunto}, ${o.doc.url}, 'tarea')`.catch(() => {});
    return { estado: "tarea" };
  } catch (e) {
    const msg = String((e as any)?.message ?? e).slice(0, 200);
    await sql`select core.api_crear_tarea(${sql.json({
      titulo: `[Correo] No salió ${o.doc.numero ?? "la cotización"} a ${nombre || para}`,
      descripcion: `Envíala a mano a ${para}: ${o.doc.url} · Error: ${msg}`,
      unidad: o.conv.unidad ?? "carclass", responsable: "Felipe", prioridad: "alta",
      oportunidad_id: o.conv.oportunidad_id ?? null, empresa_id: o.conv.empresa_id ?? null,
    } as any)}, ${o.autor ?? "Agente IA"})`.catch(() => {});
    return { estado: "error", detalle: msg };
  }
}
