// Kapso (proxy de la Cloud API de Meta): enviar texto y documentos, descargar media.
// Docs: https://docs.kapso.ai — base https://api.kapso.ai/meta/whatsapp, Graph v24.0, cabecera X-API-Key.
const BASE = "https://api.kapso.ai/meta/whatsapp/v24.0";

function clave(): string {
  const k = Deno.env.get("KAPSO_API_KEY");
  if (!k) throw new Error("Falta el secreto KAPSO_API_KEY");
  return k.trim();
}

export async function enviarTexto(phoneNumberId: string, para: string, texto: string): Promise<{ wamid: string | null }> {
  const r = await fetch(`${BASE}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { "X-API-Key": clave(), "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: para.replace(/^\+/, ""), type: "text", text: { body: texto, preview_url: false } }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Kapso ${r.status}: ${JSON.stringify(j?.error ?? j).slice(0, 300)}`);
  return { wamid: j?.messages?.[0]?.id ?? null };
}

// Envía un documento (PDF) por link público, con nombre de archivo y texto opcional
export async function enviarDocumento(phoneNumberId: string, para: string, link: string, nombre: string, caption?: string): Promise<{ wamid: string | null }> {
  const r = await fetch(`${BASE}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { "X-API-Key": clave(), "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: para.replace(/^\+/, ""), type: "document", document: { link, filename: nombre, ...(caption ? { caption } : {}) } }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Kapso ${r.status}: ${JSON.stringify(j?.error ?? j).slice(0, 300)}`);
  return { wamid: j?.messages?.[0]?.id ?? null };
}

// Descarga un archivo recibido (id de media de Meta). Devuelve base64 y tipo, o null si no se pudo.
export async function descargarMedia(mediaId: string): Promise<{ base64: string; mime: string } | null> {
  try {
    const meta = await fetch(`${BASE}/${mediaId}`, { headers: { "X-API-Key": clave() } });
    if (!meta.ok) return null;
    const info: any = await meta.json();
    if (!info?.url) return null;
    const bin = await fetch(info.url, { headers: { "X-API-Key": clave() } });
    if (!bin.ok) return null;
    const buf = new Uint8Array(await bin.arrayBuffer());
    if (buf.byteLength > 4_500_000) return null; // límite razonable para la API
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { base64: btoa(s), mime: String(info.mime_type ?? bin.headers.get("content-type") ?? "application/octet-stream").split(";")[0] };
  } catch {
    return null;
  }
}

export const pausa = (min = 2000, max = 4000) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

// Plantilla de seguimiento: única forma de escribir por la API cuando pasaron más de 24 h desde el último mensaje del cliente.
// Meta la revisa antes de poder usarla. El cuerpo aprobado y el que se registra en Core salen de aquí.
export const PLANTILLA_SEGUIMIENTO = {
  name: "seguimiento_cotizacion",
  language: "es_CL",
  category: "MARKETING",
  cuerpo: "Hola {{1}}, te escribimos de Carclass por la cotización de tu {{2}}. {{3}} Si prefieres dejarlo para más adelante, nos dices y no te insistimos.",
  ejemplo: ["Camila", "Mazda CX-5", "Tenemos agenda desde el lunes 4 de enero y el día se reserva con $50.000. ¿Te guardamos uno o te quedó alguna duda?"],
};

export const textoPlantilla = (valores: string[]) =>
  PLANTILLA_SEGUIMIENTO.cuerpo.replace(/\{\{(\d)\}\}/g, (_, n) => valores[Number(n) - 1] ?? "");

export async function enviarPlantilla(phoneNumberId: string, para: string, valores: string[]): Promise<{ wamid: string | null }> {
  const r = await fetch(`${BASE}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { "X-API-Key": clave(), "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", to: para.replace(/^\+/, ""), type: "template",
      template: {
        name: PLANTILLA_SEGUIMIENTO.name, language: { code: PLANTILLA_SEGUIMIENTO.language },
        components: [{ type: "body", parameters: valores.map((text) => ({ type: "text", text })) }],
      },
    }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Kapso ${r.status}: ${JSON.stringify(j?.error ?? j).slice(0, 300)}`);
  return { wamid: j?.messages?.[0]?.id ?? null };
}

// GET lista las plantillas de la cuenta con su estado; POST envía la de seguimiento a revisión de Meta
export async function plantillas(wabaId: string, crear: boolean): Promise<{ status: number; body: unknown }> {
  const url = `${BASE}/${wabaId}/message_templates`;
  const p = PLANTILLA_SEGUIMIENTO;
  const r = crear
    ? await fetch(url, {
        method: "POST",
        headers: { "X-API-Key": clave(), "Content-Type": "application/json" },
        body: JSON.stringify({ name: p.name, language: p.language, category: p.category, components: [{ type: "BODY", text: p.cuerpo, example: { body_text: [p.ejemplo] } }] }),
      })
    : await fetch(`${url}?fields=name,status,category,language,rejected_reason&limit=100`, { headers: { "X-API-Key": clave() } });
  return { status: r.status, body: await r.json().catch(() => null) };
}
