// Voz del Director · Carclass Core
// POST /functions/v1/director-voz  { texto, voz? }  con el token de sesión del dueño → audio/mpeg (Azure Speech, voz neural).
// La clave y la región de Azure viven en Vault (azure_speech_key, azure_speech_region) y se leen con public.director_voz_config()
// usando la service role de la función. Sin clave responde 503 y la app usa la voz del teléfono.
// Prueba interna: cabecera x-director-secret con el secreto de Vault 'director_secreto' en vez de la sesión del dueño.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-director-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

// Voces masculinas en español latino (Azure, neurales)
const VOCES: Record<string, { tono: string; velocidad: string }> = {
  "es-CL-LorenzoNeural": { tono: "-4%", velocidad: "-4%" },
  "es-MX-JorgeNeural": { tono: "-4%", velocidad: "-4%" },
  "es-US-AlonsoNeural": { tono: "-4%", velocidad: "-4%" },
};
const VOZ_DEFECTO = "es-CL-LorenzoNeural";
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
let cache: { clave: string; region: string; hasta: number } | null = null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Falta la sesión" }, 401);

  // Configuración desde Vault (se guarda 10 minutos en memoria)
  const secreto = req.headers.get("x-director-secret");
  let secretoOk = false;
  if (!cache || cache.hasta < Date.now() || secreto) {
    const { data, error } = await admin.rpc("director_voz_config", { p_secreto: secreto });
    if (error) { console.error("config", error.message); return json({ error: "config" }, 500); }
    const c = data as { clave?: string; region?: string; secreto_ok?: boolean };
    secretoOk = !!c.secreto_ok;
    cache = c.clave ? { clave: c.clave, region: c.region || "eastus", hasta: Date.now() + 600_000 } : null;
  }
  if (!cache) return json({ error: "sin_clave" }, 503);

  // Solo el dueño (la función del historial exige core.es_dueno()) o la prueba interna con el secreto
  if (!secretoOk) {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { error: eAuth } = await sb.rpc("app_director_historial", { p_limite: 1 });
    if (eAuth) return json({ error: "Solo para el dueño" }, 403);
  }

  let b: { texto?: string; voz?: string };
  try { b = await req.json(); } catch { return json({ error: "Cuerpo inválido" }, 400); }
  const texto = (b.texto ?? "").replace(/\s+/g, " ").trim().slice(0, 2500);
  if (!texto) return json({ error: "Sin texto" }, 400);
  const voz = b.voz && VOCES[b.voz] ? b.voz : VOZ_DEFECTO;
  const { tono, velocidad } = VOCES[voz];

  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voz.slice(0, 5)}"><voice name="${voz}"><prosody rate="${velocidad}" pitch="${tono}">${xml(texto)}</prosody></voice></speak>`;
  const r = await fetch(`https://${cache.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": cache.clave,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      "User-Agent": "carclass-core-director",
    },
    body: ssml,
  });
  if (!r.ok) {
    const detalle = await r.text().catch(() => "");
    console.error("azure", r.status, detalle.slice(0, 300));
    if (r.status === 401) cache = null;
    // 429 = se agotó el tramo gratuito del mes o hay demasiadas solicitudes: la app vuelve a la voz del teléfono
    return json({ error: r.status === 429 ? "limite" : "azure_" + r.status }, r.status === 429 ? 429 : 502);
  }
  return new Response(r.body, { headers: { ...CORS, "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
});
