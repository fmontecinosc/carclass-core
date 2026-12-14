/* Marketing · contenido programado y campañas (App 2.24.0, core_v110).
   Lee public.app_mkt(unidad, periodo). Datos: Metricool (publicaciones programadas de las 4 marcas y Meta Ads de la cuenta CarClass Chile)
   y Meta (anuncios), cargados en el esquema mkt; leads, contactados y resultados de negocio salen del embudo de Core.
   Solo lectura: se programa en Metricool y se cambia la pauta en Ads Manager, siempre con aprobación de Felipe. */
const MKT_TABS = [["contenido", "Contenido programado"], ["campanas", "Campañas"]];
const MKT_REDES = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook", gmb: "Google Business", tiktok: "TikTok", youtube: "YouTube" };
const MKT_METRICOOL = "https://app.metricool.com/planner";
const MKT_ADS = "https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=401943873241004";

async function viewMarketing(tab = "contenido", params) {
  const { rpc, ico, esc, setActive, empty } = window.CORE;
  const UNI = window.CORE.UNI || null;
  const $ = (s) => document.querySelector(s);
  const clp = (n) => n == null || n === "" || isNaN(n) ? "—" : "$" + Math.round(Number(n)).toLocaleString("es-CL");
  const num = (n) => n == null || n === "" ? "—" : Number(n).toLocaleString("es-CL", { maximumFractionDigits: 0 });
  const dia = (s) => new Date(s).toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Santiago" });
  const fechaCorta = (s) => new Date(s).toLocaleDateString("es-CL", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Santiago" }).replace(".", "");
  const hora = (s) => new Date(s).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", timeZone: "America/Santiago" });
  const hace = (s) => { if (!s) return "nunca"; const m = Math.round((Date.now() - new Date(s)) / 6e4); return m < 1 ? "recién" : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`; };
  const kpi = (l, v, s = "", cls = "") => `<div class="kpi"><span class="l">${l}</span><span class="v ${cls}">${v}</span>${s ? `<span class="s">${s}</span>` : ""}</div>`;
  const C = { ok: "var(--ok, #1a7f4b)", warn: "var(--warn, #b7791f)", bad: "var(--bad, #c0392b)", mut: "var(--muted)" };
  const pill = (t, c) => `<span class="pill" style="${c ? `background:color-mix(in srgb, ${c} 14%, transparent);color:${c}` : ""}">${esc(t)}</span>`;
  const UN = { blackgps: "BlackGPS", carclass: "Carclass", nom: "NOM", carwash: "Carwash.hf" };
  const periodo = params?.get("p") === "7d" ? "7d" : "mes";

  if (!MKT_TABS.find(([k]) => k === tab)) tab = "contenido";
  setActive("marketing/" + tab);
  const P = $("#page");
  P.innerHTML = `<div class="page-head"><div><h1>Marketing · ${esc(MKT_TABS.find(([k]) => k === tab)[1])}</h1>
      <p>${UNI ? esc(UN[UNI] || UNI) : "Todo el grupo"}. ${tab === "contenido" ? "Lo que está programado en Metricool y cuándo hay que preparar el próximo lote." : "Gasto y resultados de Meta cruzados con lo que pasó con cada lead en Core."}</p></div>
    <div class="actions"><a class="btn" href="${tab === "contenido" ? MKT_METRICOOL : MKT_ADS}" target="_blank" rel="noopener">${ico("link", 16)} ${tab === "contenido" ? "Abrir Metricool" : "Abrir Ads Manager"}</a></div></div>
    <div class="tabs">${MKT_TABS.map(([k, t]) => `<a href="#/marketing/${k}" class="${k === tab ? "on" : ""}">${t}</a>`).join("")}</div>
    <div id="mk"><div class="card card-b"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div></div>`;
  const B = $("#mk");

  let d;
  try { d = await rpc("app_mkt", { p_unidad: UNI, p_periodo: periodo }); }
  catch (e) { B.innerHTML = `<div class="card empty"><span class="ic">${ico("alert")}</span><b>No se pudo cargar</b>${esc(e.message)}</div>`; return; }

  if (tab === "contenido") {
    const ahora = Date.now();
    const canales = (d.canales || []).map((c) => {
      const fin = c.ultima_programada ? new Date(c.ultima_programada).getTime() : null;
      const dias = fin ? (fin - ahora) / 864e5 : 0;
      const estado = !c.activo ? "pausa" : !fin ? "vacio" : dias < c.aviso_dias ? "aviso" : "ok";
      return { ...c, dias, estado };
    });
    const activos = canales.filter((c) => c.activo), urgentes = activos.filter((c) => c.estado !== "ok");
    const totalProx = (d.proximas || []).length;
    const metaSem = activos.reduce((a, c) => a + (c.meta_semanal || 0), 0), prox7 = activos.reduce((a, c) => a + Number(c.prox_7d || 0), 0);
    const tarjeta = (c) => {
      const color = { ok: C.ok, aviso: C.warn, vacio: C.bad, pausa: C.mut }[c.estado];
      const titulo = { ok: `Cubierto hasta ${fechaCorta(c.ultima_programada)}`, aviso: `Se acaba ${fechaCorta(c.ultima_programada)}`, vacio: "Sin nada programado", pausa: "En pausa" }[c.estado];
      const accion = c.estado === "vacio" ? "Preparar y programar hoy" : c.estado === "aviso" ? `Programar antes del ${fechaCorta(c.ultima_programada)}` : c.estado === "ok" ? `Próximo lote antes del ${fechaCorta(new Date(new Date(c.ultima_programada).getTime() - c.aviso_dias * 864e5))}` : esc(c.nota || "");
      return `<section class="card" style="border-left:4px solid ${color}"><div class="card-b" style="display:grid;gap:6px">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>${esc(c.marca)} · ${esc(MKT_REDES[c.red] || c.red)}</b>${pill(titulo, color)}</div>
        <div class="faint" style="font-size:12px">${esc(UN[c.unidad] || c.unidad)}${c.nota && c.estado !== "pausa" ? " · " + esc(c.nota) : ""}</div>
        ${c.activo ? `<div style="font-size:13px">Próximos 7 días: <b>${num(c.prox_7d)}</b> de ${num(c.meta_semanal)} por semana · ${num(c.programadas)} programadas en total</div>` : ""}
        <div style="font-size:13px;color:${color}"><b>${accion}</b></div></div></section>`;
    };
    const porDia = {};
    (d.proximas || []).forEach((p) => { const k = new Date(p.fecha).toLocaleDateString("sv-SE", { timeZone: "America/Santiago" }); (porDia[k] = porDia[k] || []).push(p); });
    B.innerHTML = `${urgentes.length ? `<div class="alert">${ico("alert", 18)}<div><b>${urgentes.length} de ${activos.length} canales necesitan contenido.</b> ${urgentes.filter((c) => c.estado === "vacio").length} no tienen nada programado y ${urgentes.filter((c) => c.estado === "aviso").length} se acaban en menos de ${activos[0]?.aviso_dias || 3} días. Prepara el lote y prográmalo en Metricool.</div></div>` : ""}
      <div class="kpis">${kpi("Publicaciones programadas", num(totalProx), "desde hoy")}${kpi("Próximos 7 días", `${num(prox7)} / ${num(metaSem)}`, "programadas vs meta semanal", prox7 < metaSem ? "warn" : "")}${kpi("Canales al día", `${activos.length - urgentes.length} / ${activos.length}`, "con más de 3 días cubiertos", urgentes.length ? "bad" : "")}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-bottom:16px">${canales.map(tarjeta).join("")}</div>
      <section class="card"><div class="card-h"><h3>Calendario de lo programado</h3><span class="r faint" style="font-size:12px">Metricool · actualizado ${hace(d.sync?.contenido)}</span></div>
        <div class="card-b">${Object.keys(porDia).length ? Object.entries(porDia).map(([k, ps]) => `<div style="margin-bottom:14px"><div class="faint" style="font-size:12px;text-transform:capitalize;margin-bottom:6px">${dia(ps[0].fecha)}</div>
          ${ps.map((p) => `<div style="display:flex;gap:12px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line, #eee)">
            ${p.media ? `<img src="${esc(p.media)}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;flex:none" loading="lazy">` : ""}
            <div style="min-width:0"><div><b>${hora(p.fecha)}</b> · ${esc(p.marca)} · ${esc(MKT_REDES[p.red] || p.red)} ${pill(UN[p.unidad] || p.unidad || "—")}</div>
            <div class="muted" style="font-size:13px;white-space:pre-line;max-height:4.5em;overflow:hidden">${esc(p.texto || "")}</div></div></div>`).join("")}</div>`).join("")
          : empty("cal", "No hay publicaciones programadas", "Todo lo que se programe en Metricool aparece aquí.")}</div></section>
      <p class="faint" style="font-size:12px">La meta semanal y los días de aviso de cada canal se ajustan en mkt.canales. Carwash.hf y LinkedIn de Carclass están en pausa y no generan avisos.</p>`;
    return;
  }

  // ---------- campañas ----------
  const camps = d.campanas || [];
  const res = (c) => c.leads != null ? [c.leads, "leads"] : c.conversaciones != null ? [c.conversaciones, "conversaciones"] : c.resultados != null ? [c.resultados, /landing/i.test(c.resultado_tipo || "") ? "visitas a la landing" : "resultados"] : [null, ""];
  const semaforo = (c) => {
    const gasto = Number(c.gasto) || 0, [r] = res(c), leads = c.leads != null ? Number(c.leads) : null, rn = Number(c.resultados_negocio) || 0;
    if (c.estado !== "ACTIVE") return ["Pausada", C.mut, ""];
    if (c.unidad === "blackgps") {
      const cpl = leads ? gasto / leads : null;
      if (rn >= 2 && cpl != null && cpl <= (c.costo_lead_max || Infinity)) return ["Escalar", C.ok, "Cumple la regla para subir inversión."];
      if (cpl != null && c.costo_lead_max && cpl > c.costo_lead_max) return ["Sobre el umbral", C.warn, `Costo por lead ${clp(cpl)} sobre ${clp(c.costo_lead_max)}.`];
      if (!rn && Number(c.leads_core) > 0) return ["Mantener", C.warn, "Hay leads, falta convertirlos en reuniones."];
      return ["Mantener", C.ok, ""];
    }
    if (c.unidad === "carclass") {
      if (rn > 0) return ["Rinde", C.ok, `${rn} ${rn === 1 ? "lead llegó" : "leads llegaron"} a cotización o más.`];
      if (Number(c.leads_core) >= 10) return ["Revisar atención", C.warn, "Muchas conversaciones y ninguna cotización."];
      if (!Number(c.leads_core) && gasto > 0) return ["Sin leads en Core", C.bad, "Gasta, pero ningún lead quedó ligado a esta campaña."];
      return ["Mantener", C.ok, ""];
    }
    return ["Mantener", C.ok, ""];
  };
  const act = camps.filter((c) => c.estado === "ACTIVE");
  const tot = (k, xs = camps) => xs.reduce((a, c) => a + (Number(c[k]) || 0), 0);
  const gasto = tot("gasto"), rn = tot("resultados_negocio"), lc = tot("leads_core");
  const rango = camps[0] ? `${new Date(camps[0].desde + "T12:00:00").toLocaleDateString("es-CL", { day: "numeric", month: "short" })} al ${new Date(camps[0].hasta + "T12:00:00").toLocaleDateString("es-CL", { day: "numeric", month: "short" })}` : "";
  const fila = (c) => {
    const [r, rl] = res(c), [st, col, por] = semaforo(c), g = Number(c.gasto) || 0, n = Number(c.resultados_negocio) || 0;
    const ads = (c.anuncios || []);
    return `<section class="card" style="border-left:4px solid ${col}"><div class="card-h"><h3 style="font-size:15px">${esc(c.nombre)}</h3><span class="r" style="display:flex;gap:6px;align-items:center">${pill(UN[c.unidad] || c.unidad || "—")}${pill(st, col)}</span></div>
      <div class="card-b" style="padding-top:0">
        <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">
          ${kpi("Inversión", clp(g))}${kpi(rl ? rl.charAt(0).toUpperCase() + rl.slice(1) + " (Meta)" : "Resultado (Meta)", num(r), r ? "costo " + clp(g / r) : "")}
          ${kpi("Leads en Core", num(c.leads_core), `${num(c.contactados)} contactados${c.min_respuesta != null ? ` · ${num(c.min_respuesta)} min promedio` : ""}`, c.min_respuesta > 10 ? "warn" : "")}
          ${kpi(esc(c.resultado_negocio || "Resultado"), num(n), n ? "costo " + clp(g / n) : "aún ninguno", n ? "" : "warn")}
          ${kpi("Impresiones · clics", num(c.impresiones), `${num(c.clics_enlace)} clics al enlace`)}
        </div>
        ${por ? `<div style="font-size:13px;color:${col};margin:6px 0"><b>${esc(por)}</b>${c.nota_regla ? ` <span class="faint">Regla: ${esc(c.nota_regla)}</span>` : ""}</div>` : ""}
        ${ads.length ? `<details style="margin-top:6px"><summary class="faint" style="cursor:pointer;font-size:13px">Anuncios (${ads.length})</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Anuncio</th><th>Estado</th><th class="num">Leads en Core</th><th class="num">Contactados</th><th class="num">${esc(c.resultado_negocio || "Resultado")}</th></tr></thead><tbody>
          ${ads.map((a) => `<tr><td>${esc(a.nombre)}<div class="faint" style="font-size:11px">${esc(a.conjunto || "")}</div></td><td>${pill(a.estado === "ACTIVE" ? "Activo" : "Pausado", a.estado === "ACTIVE" ? C.ok : C.mut)}</td><td class="num">${num(a.leads_core)}</td><td class="num">${num(a.contactados)}</td><td class="num">${num(a.resultados_negocio)}</td></tr>`).join("")}</tbody></table></div>
          <p class="faint" style="font-size:12px">Por anuncio: leads que entraron a Core con ese anuncio. El gasto por anuncio llega en la próxima versión.</p></details>` : ""}
      </div></section>`;
  };
  B.innerHTML = `<div class="filters"><div class="chips"><a class="chip ${periodo === "mes" ? "on" : ""}" href="#/marketing/campanas">Este mes</a><a class="chip ${periodo === "7d" ? "on" : ""}" href="#/marketing/campanas?p=7d">Últimos 7 días</a></div>
      <span class="faint" style="font-size:12px">${rango} · Meta vía Metricool, actualizado ${hace(d.sync?.campanas)}</span></div>
    ${camps.length ? `<div class="kpis">${kpi("Inversión", clp(gasto), `${act.length} campañas activas`)}${kpi("Leads en Core", num(lc), "llegados por anuncios")}${kpi("Resultados de negocio", num(rn), "reuniones, cotizaciones o revisiones")}${kpi("Costo por resultado", rn ? clp(gasto / rn) : "—", rn ? "" : "aún sin resultados", rn ? "" : "warn")}</div>
      ${camps.map(fila).join("")}
      <p class="faint" style="font-size:12px">Inversión, impresiones, clics y resultados de Meta: Metricool (cuenta CarClass Chile). Leads, contactados y resultados de negocio: embudo de Core según el anuncio de origen. Resultado de negocio: BlackGPS = reunión agendada o más; Carclass = cotizado o más; NOM = revisión agendada o más.</p>`
    : `<div class="card">${empty("chart", "Sin campañas con gasto en el periodo", "Cuando Metricool entregue gasto de Meta para esta línea, aparece aquí.")}</div>`}`;
}
