/* Carclass Core · Director General (solo dueño)
   Disponible en todos los módulos: botón flotante (o Ctrl/⌘ + J) que abre el panel del Director sin salir de la pantalla,
   y la página completa en Dirección → Director. Sabe en qué pantalla estás (cliente, conversación, cotización, tasación…)
   y lo usa como contexto. Escucha con el reconocimiento de voz del navegador, piensa en la función «director»
   (Claude + datos de Core) y responde con la voz del dispositivo (masculina, español latino si existe).
   La conversación vive en dir.director_chat (core_v89): es la misma en teléfono, tablet y computador,
   e incluye los mensajes proactivos (plan, pulsos, cierre) que llegan por aviso push (core_v90).
   Usa el puente window.CORE que expone app.js (que vive encapsulado). */

/* Puente a Core: app.js vive encapsulado y expone lo necesario en window.CORE */
const _C = () => window.CORE || {};
const rpc = (f, a) => _C().rpc(f, a);
const ico = (k, n) => (_C().ico ? _C().ico(k, n) : "");
const esc = (x) => (_C().esc ? _C().esc(x) : String(x ?? ""));
const toast = (m, b) => _C().toast && _C().toast(m, b);
const setActive = (r, t) => _C().setActive && _C().setActive(r, t);
const empty = (...a) => (_C().empty ? _C().empty(...a) : "");

const DV = {
  rec: null, escuchando: false, pensando: false, hablando: false, cola: [], voz: null, ultimoId: 0, montado: null,
  get conVoz() { try { return localStorage.getItem("cc_dir_voz") !== "0"; } catch { return true; } },
  set conVoz(v) { try { localStorage.setItem("cc_dir_voz", v ? "1" : "0"); } catch {} },
  get manos() { try { return localStorage.getItem("cc_dir_manos") === "1"; } catch { return false; } },
  set manos(v) { try { localStorage.setItem("cc_dir_manos", v ? "1" : "0"); } catch {} },
  get visto() { try { return +(localStorage.getItem("cc_dir_visto") || 0); } catch { return 0; } },
  set visto(v) { try { localStorage.setItem("cc_dir_visto", String(v)); } catch {} },
};
const DV_SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const DV_TTS = "speechSynthesis" in window;
const DV_CHIPS = [
  ["Briefing de hoy", "Dame el briefing de hoy: qué está en rojo, qué es lo más importante y qué hago primero."],
  ["¿Cómo vamos?", "¿Cómo vamos esta semana contra las metas de cada unidad?"],
  ["¿Qué está en rojo?", "¿Qué está en rojo y qué necesita mi decisión hoy?"],
  ["Mi agenda", "¿Qué tengo agendado hoy y mañana?"],
  ["Cola de llamadas", "Dame las cinco primeras llamadas de BlackGPS de hoy con el ángulo de cada una."],
  ["Mis pendientes", "¿Qué pendientes tengo a mi nombre y cuáles están vencidos?"],
];
// Atajos según la pantalla en que estás (se suman a los generales en el panel)
const DV_CHIPS_PANTALLA = {
  cliente: [["¿Qué hago con este cliente?", "Revisa la ficha de este cliente y dime la siguiente acción concreta para avanzar o cobrar."]],
  conversaciones: [["¿Cómo respondo?", "Revisa esta conversación de WhatsApp y dime cómo responderle al cliente y qué paso sigue."]],
  cot: [["¿Cómo cierro esta cotización?", "Revisa esta cotización y dime cómo hacer el seguimiento para cerrarla."]],
  tasacion: [["¿Qué hago con esta tasación?", "Revisa esta tasación NOM y dime qué falta para aprobarla y enviarla."]],
  embudo: [["¿Qué está estancado?", "¿Qué oportunidades del embudo están estancadas y cuál muevo primero?"]],
  bandeja: [["¿A quién respondo primero?", "¿Qué leads de la bandeja respondo primero y qué les digo?"]],
  finanzas: [["¿Cómo vamos en caja?", "¿Cómo vamos en ventas, margen y por cobrar este mes?"]],
  agenda: [["Ordena mi día", "Ordena mi agenda de hoy por prioridad y dime qué mover."]],
};
const DV_ORIGEN = { "proactivo:plan": "Plan del día", "proactivo:pulso_am": "Pulso de la mañana", "proactivo:pulso_pm": "Pulso de la tarde", "proactivo:cierre": "Cierre del día", "proactivo:semana": "Revisión semanal" };

function dvDispositivo() {
  const u = navigator.userAgent;
  if (/iPad|Tablet/i.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return "tablet";
  if (/Mobi|Android|iPhone/i.test(u)) return "teléfono";
  return "computador";
}
const dvEsDueno = () => { const me = _C().ME; return !!me && me.rol === "dueno"; };
const dvRuta = () => (location.hash.replace(/^#\/?/, "").split("?")[0] || "dashboard");
// Pantalla actual para el Director: módulo, título visible e id del registro abierto
function dvPantalla() {
  const [mod, id] = dvRuta().split("/");
  const crumbs = document.getElementById("crumbs")?.innerText?.replace(/\s+/g, " ").trim() || document.title;
  const linea = (() => { try { return localStorage.getItem("cc_linea") || ""; } catch { return ""; } })();
  const p = { modulo: mod, titulo: crumbs, linea: linea || null };
  if (id && /^[0-9a-f-]{36}$/i.test(id)) p.id = id;
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  if (q.get("q")) p.busqueda = q.get("q");
  return p;
}

function dvEstilos() {
  if (document.getElementById("dv-css")) return;
  const s = document.createElement("style"); s.id = "dv-css";
  s.textContent = `
  .dv{display:grid;grid-template-rows:auto 1fr auto;gap:14px;height:calc(100dvh - 118px);min-height:460px;max-width:880px;margin:0 auto;width:100%}
  .dv.panel{height:100%;min-height:0;max-width:none;gap:10px}
  .dv-hero{position:relative;border-radius:22px;padding:18px 18px 16px;background:radial-gradient(120% 140% at 50% 0%,#0b4a33 0%,#062b1f 55%,#03170f 100%);color:#f3efe4;display:grid;grid-template-columns:auto 1fr auto;gap:16px;align-items:center;overflow:hidden;box-shadow:0 10px 30px rgba(0,40,26,.25)}
  .dv-hero:before{content:"";position:absolute;inset:0;background-image:linear-gradient(rgba(163,126,44,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(163,126,44,.07) 1px,transparent 1px);background-size:22px 22px;pointer-events:none}
  .dv.panel .dv-hero{grid-template-columns:auto 1fr;padding:12px 14px;gap:12px;border-radius:18px}
  .dv.panel .dv-tg{grid-column:1/-1;grid-auto-flow:column;justify-content:start;overflow-x:auto;scrollbar-width:none}
  .dv.panel .dv-orb{width:62px;height:62px}.dv.panel .dv-orb i:nth-child(2){inset:7px}.dv.panel .dv-orb i:nth-child(3){inset:13px}
  .dv.panel .dv-t h2{font-size:17px}
  .dv-orb{position:relative;width:92px;height:92px;border:0;padding:0;background:none;cursor:pointer;border-radius:50%;flex:none;-webkit-tap-highlight-color:transparent}
  .dv-orb i{position:absolute;inset:0;border-radius:50%;border:1.5px solid rgba(201,168,92,.55)}
  .dv-orb i:nth-child(2){inset:10px;border-color:rgba(201,168,92,.35);border-style:dashed}
  .dv-orb i:nth-child(3){inset:20px;border:0;background:radial-gradient(circle at 40% 35%,#f6e3a8 0%,#c9a85c 35%,#7a5c1c 75%,#3a2a08 100%);box-shadow:0 0 22px rgba(214,178,96,.55),inset 0 0 12px rgba(0,0,0,.35)}
  .dv-orb b{position:absolute;inset:0;display:grid;place-items:center;color:#062b1f}
  .dv-orb.listening i:nth-child(1){animation:dvPing 1.1s ease-out infinite;border-color:#e9cf87}
  .dv-orb.listening i:nth-child(3){box-shadow:0 0 34px rgba(233,207,135,.9),inset 0 0 12px rgba(0,0,0,.3)}
  .dv-orb.thinking i:nth-child(2){animation:dvSpin 1.4s linear infinite;border-color:#e9cf87}
  .dv-orb.speaking i:nth-child(3){animation:dvBeat .55s ease-in-out infinite alternate}
  .dv-orb.idle i:nth-child(3){animation:dvBreath 3.6s ease-in-out infinite}
  @keyframes dvPing{0%{transform:scale(.9);opacity:1}100%{transform:scale(1.35);opacity:0}}
  @keyframes dvSpin{to{transform:rotate(360deg)}}
  @keyframes dvBeat{from{transform:scale(.94)}to{transform:scale(1.06)}}
  @keyframes dvBreath{0%,100%{transform:scale(.97)}50%{transform:scale(1.02)}}
  .dv-t{position:relative;min-width:0}.dv-t small{display:block;letter-spacing:.18em;text-transform:uppercase;font-size:10.5px;color:#c9a85c}
  .dv-t h2{margin:2px 0 4px;font-size:21px;color:#fff;font-weight:700}.dv-t p{margin:0;font-size:13.5px;color:rgba(243,239,228,.78);min-height:19px}
  .dv-tg{position:relative;display:grid;gap:6px}
  .dv-tg button,.dv-tg a{background:rgba(255,255,255,.07);border:1px solid rgba(201,168,92,.35);color:#f3efe4;border-radius:999px;font:inherit;font-size:12px;padding:6px 10px;display:flex;gap:6px;align-items:center;cursor:pointer;white-space:nowrap;text-decoration:none}
  .dv-tg button.on{background:rgba(201,168,92,.22);border-color:#c9a85c}
  .dv-log{overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:4px 2px 8px;scroll-behavior:smooth;overscroll-behavior:contain;min-height:0}
  .dv-b{max-width:84%;padding:11px 14px;border-radius:18px;font-size:15px;line-height:1.5;white-space:pre-wrap;word-wrap:break-word}
  .dv-b.f{align-self:flex-end;background:var(--brand,#006039);color:#fff;border-bottom-right-radius:6px}
  .dv-b.d{align-self:flex-start;background:var(--card,#fff);border:1px solid var(--line,#e6e2d8);border-left:3px solid #c9a85c;border-bottom-left-radius:6px}
  .dv-b.d.pro{border-left-color:#006039;background:linear-gradient(180deg,rgba(0,96,57,.06),transparent 60%),var(--card,#fff)}
  .dv-b .o{display:block;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#8a6a22;font-weight:700;margin-bottom:4px}
  .dv-b .m{display:flex;gap:8px;align-items:center;margin-top:6px;font-size:11.5px;color:var(--faint,#8a877f);flex-wrap:wrap}
  .dv-b .m button{border:0;background:none;color:inherit;cursor:pointer;padding:0;display:flex;gap:4px;align-items:center;font:inherit}
  .dv-b .reg{color:#8a6a22;font-weight:600}
  .dv-dia{align-self:center;font-size:11.5px;color:var(--faint,#8a877f);padding:2px 10px}
  .dv-wait{align-self:flex-start;display:flex;gap:5px;padding:14px 16px;border-radius:18px;background:var(--card,#fff);border:1px solid var(--line,#e6e2d8)}
  .dv-wait i{width:7px;height:7px;border-radius:50%;background:#c9a85c;animation:dvDot 1s infinite}.dv-wait i:nth-child(2){animation-delay:.15s}.dv-wait i:nth-child(3){animation-delay:.3s}
  @keyframes dvDot{0%,100%{opacity:.3;transform:translateY(0)}50%{opacity:1;transform:translateY(-3px)}}
  .dv-chips{display:flex;gap:8px;overflow-x:auto;padding-bottom:2px;scrollbar-width:none}.dv-chips::-webkit-scrollbar{display:none}
  .dv-chips button{flex:none;border:1px solid var(--line,#e6e2d8);background:var(--card,#fff);color:inherit;border-radius:999px;padding:7px 12px;font:inherit;font-size:13px;cursor:pointer}
  .dv-chips button.ctx{border-color:#c9a85c;background:rgba(201,168,92,.12)}
  .dv-chips button:hover{border-color:#c9a85c}
  .dv-in{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:end;background:var(--card,#fff);border:1px solid var(--line,#e6e2d8);border-radius:24px;padding:6px}
  .dv-in textarea{border:0;outline:0;background:transparent;color:inherit;font:inherit;font-size:16px;resize:none;max-height:140px;min-height:40px;padding:9px 4px;line-height:1.4}
  .dv-mic,.dv-send{width:44px;height:44px;border-radius:50%;border:0;display:grid;place-items:center;cursor:pointer;flex:none}
  .dv-mic{background:linear-gradient(145deg,#c9a85c,#8a6a22);color:#fff;box-shadow:0 4px 14px rgba(163,126,44,.35)}
  .dv-mic.on{background:linear-gradient(145deg,#b3261e,#7a1610);animation:dvBeat .7s ease-in-out infinite alternate}
  .dv-send{background:var(--brand,#006039);color:#fff}.dv-send:disabled{opacity:.4;cursor:default}
  .dv-foot{display:grid;gap:8px}
  .dv-ctx{font-size:11.5px;color:var(--faint,#8a877f);display:flex;gap:6px;align-items:center;min-height:16px}
  .dv-ctx b{color:#8a6a22;font-weight:600}
  .dv-nota{font-size:12px;color:var(--faint,#8a877f);text-align:center;margin:0}
  /* Botón flotante y panel, en todos los módulos */
  .dv-fab{position:fixed;right:20px;bottom:calc(20px + env(safe-area-inset-bottom));z-index:900;width:60px;height:60px;border-radius:50%;border:0;cursor:pointer;padding:0;
    background:radial-gradient(circle at 40% 35%,#f6e3a8 0%,#c9a85c 38%,#7a5c1c 80%);color:#062b1f;display:grid;place-items:center;
    box-shadow:0 0 0 4px rgba(0,96,57,.9),0 0 0 6px rgba(201,168,92,.55),0 10px 26px rgba(0,40,26,.45);transition:transform .2s;-webkit-tap-highlight-color:transparent}
  .dv-fab:hover{transform:scale(1.06)}
  .dv-fab.nuevo:after{content:"";position:absolute;top:2px;right:2px;width:14px;height:14px;border-radius:50%;background:#b3261e;border:2px solid #fff}
  .dv-fab.nuevo{animation:dvBreath 2.4s ease-in-out infinite}
  .dv-fondo{position:fixed;inset:0;background:rgba(3,23,15,.45);z-index:940;opacity:0;transition:opacity .2s}
  .dv-fondo.on{opacity:1}
  .dv-panel{position:fixed;top:0;right:0;bottom:0;width:min(460px,100vw);z-index:950;background:var(--bg,#f4f2ec);box-shadow:-12px 0 40px rgba(0,0,0,.25);
    display:grid;grid-template-rows:auto 1fr;transform:translateX(105%);transition:transform .25s ease;padding:12px 12px calc(12px + env(safe-area-inset-bottom))}
  .dv-panel.on{transform:none}
  .dv-panel-h{display:flex;align-items:center;gap:8px;padding:0 2px 10px}
  .dv-panel-h b{flex:1;font-size:14px}
  .dv-panel-h a,.dv-panel-h button{border:1px solid var(--line,#e6e2d8);background:var(--card,#fff);color:inherit;border-radius:10px;height:34px;padding:0 10px;display:flex;align-items:center;gap:6px;font:inherit;font-size:12.5px;cursor:pointer;text-decoration:none}
  .dv-panel-b{min-height:0}
  @media (max-width:640px){.dv{height:calc(100dvh - 96px);gap:10px}.dv-hero{grid-template-columns:auto 1fr;padding:14px;gap:12px}.dv-orb{width:70px;height:70px}.dv-orb i:nth-child(2){inset:8px}.dv-orb i:nth-child(3){inset:15px}
    .dv-tg{grid-column:1/-1;grid-auto-flow:column;justify-content:start;overflow-x:auto}.dv-t h2{font-size:18px}.dv-b{max-width:90%;font-size:15.5px}
    .dv-panel{top:auto;height:94dvh;width:100vw;border-radius:22px 22px 0 0;transform:translateY(105%)}
    .dv-fab{width:54px;height:54px;right:14px;bottom:calc(14px + env(safe-area-inset-bottom))}}
  [data-theme="dark"] .dv-panel{background:#0c1512}
  [data-theme="dark"] .dv-b.d,[data-theme="dark"] .dv-panel-h a,[data-theme="dark"] .dv-panel-h button{background:#14201b;border-color:#24332c}
  [data-theme="dark"] .dv-in,[data-theme="dark"] .dv-chips button,[data-theme="dark"] .dv-wait{background:#14201b;border-color:#24332c}
  @media print{.dv-fab,.dv-panel,.dv-fondo{display:none!important}}`;
  document.head.appendChild(s);
}

function dvEstado(e, txt) {
  const o = document.getElementById("dv-orb"); if (o) o.className = "dv-orb " + e;
  const p = document.getElementById("dv-st"); if (p && txt != null) p.textContent = txt;
}
const DV_REPOSO = () => DV_SR ? "Toca el núcleo o el micrófono y habla." : "Escribe o usa el micrófono de tu teclado.";

/* ---------- voz de salida: masculina y en español latino primero ---------- */
const DV_MASC = /lorenzo|jorge|juan|diego|carlos|[aá]lvaro|gonzalo|pablo|enrique|andr[eé]s|tom[aá]s|ra[uú]l|alonso|dar[ií]o|gerardo|jos[eé]|manuel|sergio|male|hombre/i;
const dvLatino = (v) => /es[-_](CL|419|MX|US|AR|CO|PE|UY|VE|EC|BO|PY|CR|PA|DO|GT|HN|NI|SV|PR|CU)/i.test(v.lang) ? 1 : 0;
const dvVoces = () => DV_TTS ? speechSynthesis.getVoices().filter((v) => /^es/i.test(v.lang)) : [];
const dvVozGuardada = () => { try { return localStorage.getItem("cc_dir_voz_nombre") || ""; } catch { return ""; } };
function dvElegirVoz() {
  const vs = dvVoces();
  if (!vs.length) return null;
  const g = dvVozGuardada(); if (g) { const v = vs.find((x) => x.name === g); if (v) return v; }
  const calidad = (v) => /natural|neural|premium|enhanced|mejorad|online/i.test(v.name) ? 2 : /google/i.test(v.name) ? 1 : 0;
  return [...vs].sort((a, b) => (DV_MASC.test(b.name) - DV_MASC.test(a.name)) * 10 + (dvLatino(b) - dvLatino(a)) * 6 + (calidad(b) - calidad(a)))[0];
}
const DV_TONO = { pitch: 0.82, rate: 0.97 };
if (DV_TTS) { speechSynthesis.onvoiceschanged = () => { DV.voz = dvElegirVoz(); }; DV.voz = dvElegirVoz(); }

/* ---------- voz premium: Azure (función director-voz); si no hay clave o se agota, vuelve a la voz del teléfono ---------- */
const DV_PREMIUM = [["es-CL-LorenzoNeural", "Lorenzo", "Chile"], ["es-MX-JorgeNeural", "Jorge", "México"], ["es-US-AlonsoNeural", "Alonso", "Latino EE. UU."]];
const dvPremiumElegida = () => { try { return localStorage.getItem("cc_dir_voz_premium") || DV_PREMIUM[0][0]; } catch { return DV_PREMIUM[0][0]; } };
const dvEfecto = () => { try { return localStorage.getItem("cc_dir_efecto") !== "0"; } catch { return true; } };
// Efecto «asistente»: realce de presencia y un eco muy corto, sutil
function dvCadenaAudio(el) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    DV.ctx = DV.ctx || new AC();
    if (el._cadena) return;
    const ctx = DV.ctx, src = ctx.createMediaElementSource(el);
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 110;
    const pres = ctx.createBiquadFilter(); pres.type = "peaking"; pres.frequency.value = 2800; pres.Q.value = 0.9; pres.gain.value = 3;
    const seco = ctx.createGain(); seco.gain.value = 0.9;
    const eco = ctx.createDelay(0.2); eco.delayTime.value = 0.045;
    const ecoG = ctx.createGain(); ecoG.gain.value = 0;
    src.connect(hp); hp.connect(pres); pres.connect(seco); seco.connect(ctx.destination);
    pres.connect(eco); eco.connect(ecoG); ecoG.connect(ctx.destination);
    el._cadena = { ecoG };
  } catch {}
}
async function dvHablarPremium(texto, forzada) {
  const voz = forzada || dvPremiumElegida();
  if (voz === "off" || (DV.premium === false && !forzada)) return false;
  try {
    const C = _C();
    const { data: { session } } = await C.sb.auth.getSession();
    if (!session) return false;
    const r = await fetch(`${C.SB_URL}/functions/v1/director-voz`, { method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: C.SB_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ texto, voz }) });
    if (r.status === 503) { DV.premium = false; return false; }      // aún sin clave de Azure
    if (!r.ok) return false;                                           // límite del mes u otro error: voz del teléfono
    const url = URL.createObjectURL(await r.blob());
    if (!DV.hablando) { URL.revokeObjectURL(url); return true; }      // se canceló mientras llegaba
    DV.premium = true;
    const el = DV.audio || (DV.audio = new Audio());
    el.crossOrigin = "anonymous";
    dvCadenaAudio(el);
    if (el._cadena) el._cadena.ecoG.gain.value = dvEfecto() ? 0.16 : 0;
    if (DV.ctx?.state === "suspended") await DV.ctx.resume().catch(() => {});
    el.src = url;
    el.onended = () => { URL.revokeObjectURL(url); DV.hablando = false; dvTrasHablar(); };
    el.onerror = () => { URL.revokeObjectURL(url); DV.hablando = false; dvTrasHablar(); };
    await el.play();
    return true;
  } catch { return false; }
}

function dvDesbloquearVoz() { // iOS y Android exigen que el primer sonido nazca de un toque
  try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) { DV.ctx = DV.ctx || new AC(); if (DV.ctx.state === "suspended") DV.ctx.resume(); } } catch {}
  if (!DV.audio) { try { DV.audio = new Audio(); DV.audio.muted = true; DV.audio.play().catch(() => {}); DV.audio.muted = false; } catch {} }
  if (!DV_TTS || DV._desbloq) return;
  try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); DV._desbloq = true; } catch {}
}
function dvCallar() { if (DV_TTS) speechSynthesis.cancel(); try { DV.audio?.pause(); } catch {} DV.hablando = false; DV.cola = []; }
async function dvHablar(texto) {
  if (!DV.conVoz || !texto) { dvTrasHablar(); return; }
  dvCallar();
  DV.hablando = true; dvEstado("speaking", "Preparando la voz…");
  if (await dvHablarPremium(texto)) { if (DV.hablando) dvEstado("speaking", "Hablando… toca el núcleo para detener."); return; }
  if (!DV.hablando) return;
  if (!DV_TTS) { DV.hablando = false; dvTrasHablar(); return; }
  dvHablarDispositivo(texto);
}
function dvHablarDispositivo(texto) {
  if (DV_TTS) speechSynthesis.cancel();
  const partes = texto.replace(/\s+/g, " ").match(/[^.!?;:]+[.!?;:]?/g)?.reduce((a, s) => {
    const t = s.trim(); if (!t) return a;
    if (a.length && (a[a.length - 1] + " " + t).length < 180) a[a.length - 1] += " " + t; else a.push(t);
    return a;
  }, []) || [texto];
  DV.cola = partes; DV.hablando = true; dvEstado("speaking", "Hablando… toca el núcleo para detener.");
  const sig = () => {
    if (!DV.hablando) return;
    const t = DV.cola.shift();
    if (!t) { DV.hablando = false; dvTrasHablar(); return; }
    const u = new SpeechSynthesisUtterance(t);
    if (!DV.voz) DV.voz = dvElegirVoz();
    if (DV.voz) u.voice = DV.voz;
    u.lang = DV.voz?.lang || "es-419"; u.rate = DV_TONO.rate;
    // Bajar mucho el tono a una voz femenina la vuelve robótica: se baja solo un poco
    u.pitch = DV.voz && DV_MASC.test(DV.voz.name) ? DV_TONO.pitch : 0.9;
    u.onend = sig; u.onerror = () => { DV.hablando = false; dvTrasHablar(); };
    speechSynthesis.speak(u);
  };
  sig();
}
function dvTrasHablar() {
  if (DV.pensando) return;
  dvEstado("idle", DV_REPOSO());
  if (DV.manos && DV_SR && DV.montado && document.body.contains(DV.montado)) setTimeout(() => { if (!DV.escuchando && !DV.pensando && !DV.hablando) dvEscuchar(); }, 350);
}

/* ---------- voz de entrada ---------- */
function dvEscuchar() {
  const ta = document.getElementById("dv-ta");
  if (!DV_SR) { ta?.focus(); toast("Este navegador no reconoce voz: usa el micrófono del teclado."); return; }
  if (DV.escuchando) { try { DV.rec.stop(); } catch {} return; }
  dvCallar(); dvDesbloquearVoz();
  const rec = new DV_SR();
  rec.lang = "es-CL"; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
  let final = "";
  rec.onstart = () => { DV.escuchando = true; dvEstado("listening", "Te escucho…"); document.getElementById("dv-mic")?.classList.add("on"); };
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) final += r[0].transcript; else interim += r[0].transcript;
    }
    if (ta) { ta.value = (final + interim).trim(); dvAjustar(ta); }
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") toast("Permite el micrófono para hablar con el Director.", true);
    else if (e.error !== "no-speech" && e.error !== "aborted") toast("No te entendí: " + e.error, true);
  };
  rec.onend = () => {
    DV.escuchando = false; document.getElementById("dv-mic")?.classList.remove("on");
    const t = (ta?.value || final).trim();
    if (t) dvEnviar(t); else dvEstado("idle", DV_REPOSO());
  };
  DV.rec = rec;
  try { rec.start(); } catch { DV.escuchando = false; toast("No pude abrir el micrófono.", true); }
}

/* ---------- conversación ---------- */
function dvAjustar(ta) { ta.style.height = "auto"; ta.style.height = Math.min(140, ta.scrollHeight) + "px"; const s = document.getElementById("dv-send"); if (s) s.disabled = !ta.value.trim(); }
const dvHora = (iso) => new Date(iso).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });
const DV_ESCRIBE = { anotar: "Anotado en la bitácora", crear_pendiente: "Pendiente creado", estado_pendiente: "Pendiente actualizado", resolver_alerta: "Alerta resuelta" };
function dvBurbuja(rol, texto, en, herr, origen) {
  const log = document.getElementById("dv-log"); if (!log) return;
  const d = document.createElement("div"); d.className = "dv-b " + (rol === "felipe" ? "f" : "d") + (DV_ORIGEN[origen] ? " pro" : "");
  const regs = (herr || []).filter((h) => h.ok && DV_ESCRIBE[h.nombre]).map((h) => DV_ESCRIBE[h.nombre]);
  d.innerHTML = `${DV_ORIGEN[origen] ? `<span class="o">${esc(DV_ORIGEN[origen])}</span>` : ""}${esc(texto)}<div class="m"><span>${en ? dvHora(en) : ""}</span>${regs.length ? `<span class="reg">· ${esc([...new Set(regs)].join(" · "))}</span>` : ""}${rol !== "felipe" && DV_TTS ? `<button type="button" aria-label="Escuchar de nuevo">${ico("vol", 13)} Escuchar</button>` : ""}</div>`;
  if (rol !== "felipe" && DV_TTS) d.querySelector("button").onclick = () => { dvDesbloquearVoz(); const v = DV.conVoz; DV.conVoz = true; dvHablar(texto); DV.conVoz = v; };
  log.appendChild(d); log.scrollTop = log.scrollHeight;
}

async function dvEnviar(texto) {
  texto = (texto || "").trim(); if (!texto || DV.pensando) return;
  const ta = document.getElementById("dv-ta"); if (ta) { ta.value = ""; dvAjustar(ta); }
  dvCallar(); dvDesbloquearVoz();
  dvBurbuja("felipe", texto, new Date().toISOString());
  const log = document.getElementById("dv-log");
  const w = document.createElement("div"); w.className = "dv-wait"; w.innerHTML = "<i></i><i></i><i></i>"; log?.appendChild(w); if (log) log.scrollTop = log.scrollHeight;
  DV.pensando = true; dvEstado("thinking", "Revisando Core…");
  try {
    const C = _C();
    const { data: { session } } = await C.sb.auth.getSession();
    if (!session) throw new Error("Tu sesión expiró. Vuelve a entrar.");
    const r = await fetch(`${C.SB_URL}/functions/v1/director`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: C.SB_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ mensaje: texto, dispositivo: dvDispositivo(), pantalla: DV.montado?.classList.contains("panel") ? dvPantalla() : null }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    w.remove(); DV.pensando = false;
    dvBurbuja("director", j.respuesta, new Date().toISOString(), j.herramientas);
    if (j.id) DV.visto = Math.max(DV.visto, j.id);
    if (j.escrituras) _C().cargarAvisos?.();
    dvHablar(j.respuesta);
  } catch (e) {
    w.remove(); DV.pensando = false;
    dvBurbuja("director", "No pude responder: " + e.message, new Date().toISOString());
    dvEstado("idle", DV_REPOSO());
  }
}

// Monta la conversación en un contenedor: la página completa o el panel lateral
async function dvMontar(cont, panel) {
  dvEstilos();
  const pant = panel ? dvPantalla() : null;
  const extra = panel ? (DV_CHIPS_PANTALLA[pant.modulo] || []) : [];
  const chips = [...extra.map((c) => [...c, true]), ...DV_CHIPS];
  cont.innerHTML = `<div class="dv${panel ? " panel" : ""}">
    <section class="dv-hero">
      <button class="dv-orb idle" id="dv-orb" aria-label="Hablar con el Director"><i></i><i></i><i></i><b>${ico("mic", panel ? 18 : 22)}</b></button>
      <div class="dv-t"><small>Carclass Group · Dirección</small><h2>Director General</h2><p id="dv-st">${DV_REPOSO()}</p></div>
      <div class="dv-tg">
        <button type="button" id="dv-voz" class="${DV.conVoz ? "on" : ""}">${ico(DV.conVoz ? "vol" : "mute", 14)}<span>${DV.conVoz ? "Voz activa" : "Voz apagada"}</span></button>
        <button type="button" id="dv-elegir">${ico("spark", 14)}<span>Elegir voz</span></button>
        ${DV_SR ? `<button type="button" id="dv-manos" class="${DV.manos ? "on" : ""}">${ico("chat", 14)}<span>${DV.manos ? "Conversación continua" : "Un turno a la vez"}</span></button>` : ""}
      </div>
    </section>
    <div class="dv-log" id="dv-log" aria-live="polite"></div>
    <div class="dv-foot">
      ${panel ? `<div class="dv-ctx">${ico("eye", 13)}<span>Viendo: <b>${esc(pant.titulo.split("/").pop().trim() || pant.modulo)}</b></span></div>` : ""}
      <div class="dv-chips">${chips.map(([t, , c], i) => `<button type="button" data-q="${i}" class="${c ? "ctx" : ""}">${esc(t)}</button>`).join("")}</div>
      <form class="dv-in" id="dv-f">
        <button type="button" class="dv-mic" id="dv-mic" aria-label="Hablar">${ico("mic", 20)}</button>
        <textarea id="dv-ta" rows="1" placeholder="Pregúntale o pídele algo al Director…" aria-label="Mensaje al Director"></textarea>
        <button type="submit" class="dv-send" id="dv-send" disabled aria-label="Enviar">${ico("send", 18)}</button>
      </form>
      ${panel ? "" : `<p class="dv-nota">Lee el tablero, la agenda, la cola, la bandeja y las fichas de Core. Anota decisiones y crea o cierra pendientes; no envía nada a clientes. También te escribe solo durante el día.</p>`}
    </div></div>`;
  DV.montado = cont.firstElementChild;

  const ta = document.getElementById("dv-ta");
  ta.oninput = () => dvAjustar(ta);
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !/teléfono|tablet/.test(dvDispositivo())) { e.preventDefault(); dvEnviar(ta.value); } };
  document.getElementById("dv-f").onsubmit = (e) => { e.preventDefault(); dvEnviar(ta.value); };
  document.getElementById("dv-mic").onclick = dvEscuchar;
  document.getElementById("dv-orb").onclick = () => { if (DV.hablando) { dvCallar(); dvEstado("idle", DV_REPOSO()); } else dvEscuchar(); };
  document.getElementById("dv-voz").onclick = (e) => { DV.conVoz = !DV.conVoz; if (!DV.conVoz) dvCallar(); else dvDesbloquearVoz();
    const b = e.currentTarget; b.classList.toggle("on", DV.conVoz); b.innerHTML = `${ico(DV.conVoz ? "vol" : "mute", 14)}<span>${DV.conVoz ? "Voz activa" : "Voz apagada"}</span>`; };
  const be = document.getElementById("dv-elegir"); if (be) be.onclick = () => dvModalVoz();
  const bm = document.getElementById("dv-manos");
  if (bm) bm.onclick = () => { DV.manos = !DV.manos; bm.classList.toggle("on", DV.manos); bm.innerHTML = `${ico("chat", 14)}<span>${DV.manos ? "Conversación continua" : "Un turno a la vez"}</span>`;
    toast(DV.manos ? "Después de cada respuesta vuelvo a escucharte." : "Toca el micrófono cada vez que quieras hablar."); };
  cont.querySelectorAll(".dv-chips [data-q]").forEach((b) => b.onclick = () => dvEnviar(chips[+b.dataset.q][1]));

  // Historial compartido entre dispositivos (incluye los mensajes proactivos)
  try {
    const H = await rpc("app_director_historial", { p_limite: panel ? 20 : 40 });
    const log = document.getElementById("dv-log"); if (!log) return;
    let dia = "";
    if (!H.length) log.innerHTML = `<div class="dv-b d">Hola Felipe. Soy tu Director. Pregúntame cómo vamos, qué está en rojo o pídeme que anote una decisión. Puedes hablarme o escribirme.</div>`;
    H.forEach((m) => {
      const dd = new Date(m.en).toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long" });
      if (dd !== dia) { dia = dd; const s = document.createElement("div"); s.className = "dv-dia"; s.textContent = dd; log.appendChild(s); }
      dvBurbuja(m.rol, m.texto, m.en, m.herramientas, m.origen);
    });
    if (H.length) { DV.visto = Math.max(DV.visto, H[H.length - 1].id); document.getElementById("dv-fab")?.classList.remove("nuevo"); }
  } catch (e) { toast(e.message, true); }
}

async function viewDirector(params) {
  setActive("director");
  dvCerrarPanel();
  const P = document.getElementById("page");
  if (!dvEsDueno()) { P.innerHTML = `<div class="card">${empty("alert", "Solo para el dueño")}</div>`; return; }
  await dvMontar(P, false);
  if (params?.get("hablar") === "1" && DV_SR) setTimeout(() => { if (location.hash.startsWith("#/director")) dvEscuchar(); }, 300);
}

/* ---------- panel global: disponible en todos los módulos ---------- */
function dvAbrirPanel(hablar) {
  if (!dvEsDueno()) return;
  dvEstilos();
  if (dvRuta().startsWith("director")) { if (hablar) dvEscuchar(); return; }
  let p = document.getElementById("dv-panel");
  if (!p) {
    const f = document.createElement("div"); f.className = "dv-fondo"; f.id = "dv-fondo"; f.onclick = dvCerrarPanel; document.body.appendChild(f);
    p = document.createElement("aside"); p.className = "dv-panel"; p.id = "dv-panel"; p.setAttribute("aria-label", "Director General");
    p.innerHTML = `<div class="dv-panel-h"><b>Director</b><a href="#/director" id="dv-full">${ico("monitor", 14)} Pantalla completa</a><button type="button" id="dv-x" aria-label="Cerrar">${ico("x", 14)} Cerrar</button></div><div class="dv-panel-b" id="dv-panel-b"></div>`;
    document.body.appendChild(p);
    p.querySelector("#dv-x").onclick = dvCerrarPanel;
    p.querySelector("#dv-full").onclick = () => dvCerrarPanel();
  }
  dvMontar(p.querySelector("#dv-panel-b"), true).then(() => { if (hablar) dvEscuchar(); else if (dvDispositivo() === "computador") document.getElementById("dv-ta")?.focus(); });
  requestAnimationFrame(() => { p.classList.add("on"); document.getElementById("dv-fondo")?.classList.add("on"); });
  document.getElementById("dv-fab")?.classList.remove("nuevo");
}
function dvCerrarPanel() {
  const p = document.getElementById("dv-panel"); if (!p) return;
  dvCallar(); if (DV.escuchando) { try { DV.rec.abort(); } catch {} }
  p.classList.remove("on"); document.getElementById("dv-fondo")?.classList.remove("on");
  setTimeout(() => { document.getElementById("dv-fondo")?.remove(); p.remove(); if (DV.montado && !document.body.contains(DV.montado)) DV.montado = null; }, 260);
}

// Botón flotante: aparece en todos los módulos cuando el dueño tiene sesión
function dvGlobal() {
  const fab = document.getElementById("dv-fab");
  const mostrar = dvEsDueno() && document.querySelector(".shell") && !dvRuta().startsWith("director");
  if (!mostrar) { fab?.remove(); return; }
  if (fab) return;
  dvEstilos();
  const b = document.createElement("button");
  b.id = "dv-fab"; b.className = "dv-fab"; b.type = "button"; b.title = "Hablar con el Director (Ctrl + J)"; b.setAttribute("aria-label", "Hablar con el Director");
  b.innerHTML = ico("mic", 24);
  b.onclick = () => dvAbrirPanel(false);
  document.body.appendChild(b);
  dvRevisarNuevos();
}
// Punto rojo en el botón cuando el Director escribió algo que aún no viste (plan, pulso, cierre)
async function dvRevisarNuevos() {
  if (!dvEsDueno() || document.hidden) return;
  try {
    const H = await rpc("app_director_historial", { p_limite: 1 });
    const u = H?.[H.length - 1];
    if (u && u.rol === "director" && u.id > DV.visto && !document.getElementById("dv-panel")) document.getElementById("dv-fab")?.classList.add("nuevo");
  } catch {}
}

// Selector de voz: lista las voces en español de este dispositivo (masculinas y latinas primero) con prueba
function dvModalVoz() {
  dvDesbloquearVoz();
  const vs = dvVoces();
  const act = (DV.voz || dvElegirVoz())?.name, prem = dvPremiumElegida();
  const orden = [...vs].sort((a, b) => (DV_MASC.test(b.name) - DV_MASC.test(a.name)) * 2 + (dvLatino(b) - dvLatino(a)) || a.lang.localeCompare(b.lang));
  const fondo = document.createElement("div");
  fondo.style.cssText = "position:fixed;inset:0;background:rgba(3,23,15,.6);z-index:999;display:grid;place-items:center;padding:16px";
  fondo.innerHTML = `<div class="card" style="width:min(440px,100%);max-height:80dvh;display:grid;grid-template-rows:auto 1fr auto;overflow:hidden">
    <div class="card-h"><h3>Voz del Director</h3></div>
    <div style="overflow:auto;padding:8px 16px;display:grid;gap:6px">
    <small class="faint" style="font-weight:700;letter-spacing:.08em;text-transform:uppercase">Voz premium · Azure${DV.premium === false ? " (falta la clave)" : ""}</small>
    ${DV_PREMIUM.map(([id, n, pais]) => `<label style="display:flex;gap:10px;align-items:center;padding:8px;border:1px solid #c9a85c;border-radius:12px;cursor:pointer">
      <input type="radio" name="dvp" value="${id}" ${prem === id ? "checked" : ""}><span style="flex:1"><b style="font-size:14px">${n}</b><br><small class="faint">${pais} · masculina · natural</small></span>
      <button type="button" class="btn sm" data-pp="${id}">${ico("vol", 13)} Probar</button></label>`).join("")}
    <label style="display:flex;gap:10px;align-items:center;padding:8px;border:1px solid var(--line,#e6e2d8);border-radius:12px;cursor:pointer">
      <input type="radio" name="dvp" value="off" ${prem === "off" ? "checked" : ""}><span style="flex:1"><b style="font-size:14px">Usar la voz del teléfono</b><br><small class="faint">Elige abajo cuál</small></span></label>
    <label style="display:flex;gap:10px;align-items:center;padding:6px 8px;font-size:13px"><input type="checkbox" id="dvp-ef" ${dvEfecto() ? "checked" : ""}> Efecto asistente (presencia y eco corto)</label>
    <small class="faint" style="font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin-top:6px">Voces del teléfono · respaldo</small>
    ${vs.length ? "" : `<small class="faint">Este dispositivo no tiene voces en español.</small>`}
    ${orden.map((v, i) => `<label style="display:flex;gap:10px;align-items:center;padding:8px;border:1px solid var(--line,#e6e2d8);border-radius:12px;cursor:pointer">
      <input type="radio" name="dvv" value="${i}" ${v.name === act ? "checked" : ""}><span style="flex:1"><b style="font-size:14px">${esc(v.name.replace(/Microsoft |Google | Online \(Natural\)/g, ""))}</b><br><small class="faint">${esc(v.lang)}${dvLatino(v) ? " · latino" : ""}${DV_MASC.test(v.name) ? " · masculina" : ""}${/natural|neural|premium|enhanced|mejorad|online/i.test(v.name) ? " · alta calidad" : ""}</small></span>
      <button type="button" class="btn sm" data-p="${i}">${ico("vol", 13)} Probar</button></label>`).join("")}</div>
    <div class="card-b" style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" id="dvv-c">Cancelar</button><button class="btn primary" id="dvv-g">Usar esta voz</button></div></div>`;
  document.body.appendChild(fondo);
  const cerrar = () => { dvCallar(); fondo.remove(); };
  fondo.onclick = (e) => { if (e.target === fondo) cerrar(); };
  fondo.querySelector("#dvv-c").onclick = cerrar;
  fondo.querySelectorAll("[data-p]").forEach((b) => b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation(); dvCallar();
    const v = orden[+b.dataset.p], u = new SpeechSynthesisUtterance("Buenos días, Felipe. Todo en orden. Tienes dos alertas por revisar y la primera llamada es a las nueve.");
    u.voice = v; u.lang = v.lang; u.rate = DV_TONO.rate; u.pitch = DV_TONO.pitch; speechSynthesis.speak(u);
  });
  const MUESTRA = "Buenos días, Felipe. Todo en orden. Tienes dos alertas por revisar y la primera llamada es a las nueve.";
  fondo.querySelectorAll("[data-pp]").forEach((b) => b.onclick = async (e) => {
    e.preventDefault(); e.stopPropagation(); dvCallar(); dvDesbloquearVoz();
    try { localStorage.setItem("cc_dir_efecto", fondo.querySelector("#dvp-ef").checked ? "1" : "0"); } catch {}
    DV.hablando = true; b.disabled = true;
    const ok = await dvHablarPremium(MUESTRA, b.dataset.pp);
    b.disabled = false;
    if (!ok) { DV.hablando = false; toast(DV.premium === false ? "Falta cargar la clave de Azure en Core." : "La voz premium no respondió; prueba de nuevo.", true); }
  });
  fondo.querySelector("#dvv-g").onclick = () => {
    const sel = fondo.querySelector("input[name=dvv]:checked");
    if (sel) { const v = orden[+sel.value]; DV.voz = v; try { localStorage.setItem("cc_dir_voz_nombre", v.name); } catch {} }
    const p = fondo.querySelector("input[name=dvp]:checked");
    try { if (p) localStorage.setItem("cc_dir_voz_premium", p.value); localStorage.setItem("cc_dir_efecto", fondo.querySelector("#dvp-ef").checked ? "1" : "0"); } catch {}
    if (p && p.value !== "off") DV.premium = null; // vuelve a intentar la voz premium
    toast("Voz guardada en este dispositivo");
    cerrar();
  };
}

/* ---------- enganches globales ---------- */
window.addEventListener("hashchange", () => {
  if (!dvRuta().startsWith("director") && !document.getElementById("dv-panel")) { dvCallar(); if (DV.escuchando) { try { DV.rec.abort(); } catch {} } }
  if (dvRuta().startsWith("director")) dvCerrarPanel();
  setTimeout(dvGlobal, 50);
});
// El micrófono de la barra superior abre el panel y empieza a escuchar, sin salir del módulo
// «Hablar con el Director» del Directorio también abre el panel de Core (antes abría Claude)
document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const a = e.target.closest("a.dir-top");
  if (a && !dvRuta().startsWith("director")) { e.preventDefault(); dvAbrirPanel(true); return; }
  const c = e.target.closest('#page a[href*="claude.ai/project"]');
  if (c && dvEsDueno()) { e.preventDefault(); dvAbrirPanel(false); }
});
// Ctrl/⌘ + J abre o cierra el panel; Esc lo cierra
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === "j" || e.key === "J")) { e.preventDefault(); document.getElementById("dv-panel") ? dvCerrarPanel() : dvAbrirPanel(false); }
  else if (e.key === "Escape" && document.getElementById("dv-panel")) dvCerrarPanel();
});
// Al abrir un aviso del Director con la app ya abierta
document.addEventListener("visibilitychange", () => { if (!document.hidden) dvRevisarNuevos(); });
// App instalada: busca una versión nueva al abrir y al volver a la app; si llega, recarga una sola vez
if ("serviceWorker" in navigator) {
  const actualizar = () => navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
  let recargada = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (recargada) return; recargada = true; location.reload(); });
  actualizar();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) actualizar(); });
}
setInterval(dvGlobal, 1500);
setInterval(dvRevisarNuevos, 120000);
