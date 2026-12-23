/* BlackGPS · planillas del Drive dentro de Core (App 2.22.0, core_v98).
   Lee public.app_bgps(seccion): copia de «Control Facturacion BlackGPS Global» y «STOCK FELIPE MONTECINOS»,
   sincronizada cada 10 min por Apps Script (integraciones/bgps-sync-apps-script.gs). Solo lectura: la planilla sigue siendo la fuente. */
const BGPS_TABS = [
  ["panel", "Dashboard gerencial", true], ["facturacion", "Facturación", true], ["cobranza", "Cobranza", true],
  ["clientes", "Clientes y contratos"], ["equipos", "Equipos"], ["stock", "Stock y saldos"], ["libro", "Libro BlackGPS"],
];
const BGPS_LIBRO = "https://libro-blackgps-somosb2b.netlify.app/";
const BGPS_PLANILLA = "https://docs.google.com/spreadsheets/d/10RZOjN8JcKU5nbLjUqh2cHxvTnLQoFZzpwhlBcOP0No/edit";
const BGPS_STOCK = "https://docs.google.com/spreadsheets/d/1-8teXeJxr4KW_qTPlFj-lTbIlfNwCVIUEbKNtcNpWCY/edit";

async function viewBgps(tab = "panel", params) {
  const { ME, rpc, ico, esc, setActive, empty } = window.CORE;
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const clp = (n) => n == null || n === "" ? "—" : (Number(n) < 0 ? "-$" : "$") + Math.abs(Math.round(Number(n))).toLocaleString("es-CL");
  const clpM = (n) => n == null ? "—" : Math.abs(n) >= 1e6 ? (n < 0 ? "-$" : "$") + (Math.abs(n) / 1e6).toLocaleString("es-CL", { maximumFractionDigits: 1 }) + " MM" : clp(n);
  const num = (n, d = 0) => n == null || n === "" ? "—" : Number(n).toLocaleString("es-CL", { maximumFractionDigits: d });
  const mesTxt = (m) => m ? new Date(m + "T12:00:00").toLocaleDateString("es-CL", { month: "short", year: "2-digit" }).replace(".", "") : "—";
  const fec = (f) => f ? new Date(f + "T12:00:00").toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "2-digit" }) : "—";
  const hace = (s) => { if (!s) return "nunca"; const m = Math.round((Date.now() - new Date(s)) / 6e4); return m < 1 ? "recién" : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`; };
  const kpi = (l, v, s = "", cls = "") => `<div class="kpi"><span class="l">${l}</span><span class="v ${cls}">${v}</span>${s ? `<span class="s">${s}</span>` : ""}</div>`;
  const pill = (t, c) => `<span class="pill" style="${c ? `background:color-mix(in srgb, ${c} 14%, transparent);color:${c}` : ""}">${esc(t)}</span>`;
  const estadoColor = (e) => /pagad|cobrad|activo|instalad|reinstalad/i.test(e || "") ? "var(--ok, #1a7f4b)" : /pend|parcial|notific|bodega|por /i.test(e || "") ? "var(--warn, #b7791f)" : /venc|bloque|baja|excep|anul/i.test(e || "") ? "var(--bad, #c0392b)" : "var(--muted)";
  const fin = ME.ve_finanzas;
  const tabs = BGPS_TABS.filter(([, , f]) => !f || fin);
  if (!tabs.find(([k]) => k === tab)) tab = tabs[0][0];
  setActive("bgps/" + tab);
  const P = $("#page");
  P.innerHTML = `<div class="page-head"><div><h1>BlackGPS · ${esc(tabs.find(([k]) => k === tab)[1])}</h1><p>Datos de la planilla de facturación y de Stock Felipe, copiados a Core cada 10 minutos. Para corregir un dato, edítalo en la planilla.</p></div>
    <div class="actions"><a class="btn" href="${BGPS_PLANILLA}" target="_blank" rel="noopener">${ico("link", 16)} Planilla de facturación</a></div></div>
    <div class="tabs">${tabs.map(([k, t]) => `<a href="#/bgps/${k}" class="${k === tab ? "on" : ""}">${t}</a>`).join("")}</div><div id="bg"><div class="card card-b"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div></div>`;
  const B = $("#bg");

  // tabla con buscador y CSV
  const tabla = (id, cols, rows, opts = {}) => {
    const head = `<thead><tr>${cols.map((c) => `<th class="${c.n ? "num" : ""}">${esc(c.t)}</th>`).join("")}</tr></thead>`;
    const body = (rs) => rs.length ? rs.map((r) => `<tr>${cols.map((c) => `<td class="${c.n ? "num" : ""}">${c.f ? c.f(r) : esc(r[c.k] ?? "")}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${cols.length}" class="faint">Sin filas</td></tr>`;
    setTimeout(() => {
      const q = document.getElementById(id + "-q"), tb = document.querySelector(`#${id} tbody`);
      if (q) q.oninput = () => { const s = q.value.trim().toLowerCase(); tb.innerHTML = body(s ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(s)) : rows); };
      const cs = document.getElementById(id + "-csv");
      if (cs) cs.onclick = () => { const csv = "﻿" + [cols.map((c) => c.t).join(";"), ...rows.map((r) => cols.map((c) => String(r[c.k] ?? "").replace(/;/g, ",")).join(";"))].join("\n");
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `${id}.csv`; a.click(); };
    });
    return `<section class="card"><div class="card-h"><h3>${opts.titulo || ""}</h3><span class="r" style="display:flex;gap:8px;align-items:center"><input class="input" id="${id}-q" placeholder="Buscar" style="height:34px;width:180px"><button class="btn sm" id="${id}-csv">${ico("dl", 14)} CSV</button></span></div>
      ${opts.sub ? `<div class="card-b faint" style="padding-top:0;font-size:12px">${opts.sub}</div>` : ""}<div class="tbl-wrap"><table class="tbl" id="${id}">${head}<tbody>${body(rows)}</tbody></table></div></section>`;
  };
  if (tab === "libro") {
    B.innerHTML = `<section class="card"><div class="card-h"><h3>Libro BlackGPS · SomosB2B</h3><a class="r btn sm primary" href="${BGPS_LIBRO}" target="_blank" rel="noopener">${ico("link", 14)} Abrir en otra pestaña</a></div>
      <div class="card-b" style="padding:0"><iframe src="${BGPS_LIBRO}" title="Libro BlackGPS" style="width:100%;height:calc(100vh - 260px);min-height:520px;border:0;border-radius:0 0 16px 16px" loading="lazy" referrerpolicy="no-referrer"></iframe></div></section>
      <p class="faint" style="font-size:12px">Manual de la plataforma con asistente, compartido por SomosB2B. Si no carga aquí, ábrelo con el botón.</p><div id="bg-kb"></div>`;
    try {
      const k = await rpc("app_bgps_libro");
      if (!k || !k.cargado) return;
      const lista = (t, xs, f) => xs.length ? `<section class="card"><div class="card-h"><h3>${t}</h3></div><div class="card-b" style="display:grid;gap:10px">${xs.map(f).join("")}</div></section>` : "";
      const chips = (a) => (a || []).map((x) => `<span class="pill">${esc(x)}</span>`).join(" ");
      $("#bg-kb").innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:16px">
        ${lista("Objeciones y cómo responder", k.objeciones, (o) => `<div><b>${esc(o.objecion)}</b><div class="muted" style="font-size:13px">${esc(o.respuesta)}</div></div>`)}
        ${lista("Qué preguntar antes de la visita", k.visita, (v) => `<div><b>${esc(v.pregunta)}</b><div class="muted" style="font-size:13px">${esc(v.por_que)}</div></div>`)}
        ${lista("Qué necesita el cliente", k.necesidades, (n) => `<div><b>${esc(n.necesidad)}</b> <span class="faint" style="font-size:12px">${esc(n.senal)}</span><div class="muted" style="font-size:13px">${esc(n.que_decir)}</div><div style="margin-top:4px">${chips(n.alertas)}</div></div>`)}
        ${lista("Por rubro", k.rubros, (r) => `<div><b>${esc(r.rubro)}</b><div class="muted" style="font-size:13px">${esc(r.dolor)}</div><div style="margin-top:4px">${chips(r.alertas)}</div></div>`)}
      </div>
      ${tabla("bg-inf", [{ t: "Informe", k: "nombre", f: (r) => r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.nombre)}</a>` : esc(r.nombre) }, { t: "Responde", k: "pregunta" }, { t: "Dónde", k: "menu", f: (r) => `<span class="faint" style="font-size:12px">${esc(r.menu || "")}</span>` }], k.informes, { titulo: `Informes de la plataforma (${k.informes.length})` })}
      ${tabla("bg-ale", [{ t: "Alerta", k: "nombre" }, { t: "Grupo", k: "grupo" }, { t: "Qué hace", k: "descripcion" }, { t: "Sirve para", k: "sirve_para" }], k.alertas, { titulo: `Alertas (${k.alertas.length})` })}`;
    } catch { /* sin base de conocimiento cargada: queda solo el libro */ }
    return;
  }

  const syncTxt = (s, clave) => { const t = s && s[clave]; return `<span class="faint" style="font-size:12px">Copia de la planilla: ${t ? hace(t) : "aún no sincronizada"}</span>`; };
  const ficha = (r) => r.empresa_id ? `<a href="#/cliente/${r.empresa_id}">${esc(r.empresa)}</a>` : esc(r.empresa);

  try {
    const d = await rpc("app_bgps", { p_seccion: tab });
    if (!d || !Object.keys(d.sync || {}).length) {
      B.innerHTML = `<div class="card">${empty("link", "La planilla aún no se copia a Core", "Falta instalar la sincronización (Apps Script) en la planilla de facturación. Ver integraciones/bgps-sync-apps-script.gs.")}</div>`; return;
    }

    if (tab === "panel") {
      const I = d.indicadores || {}, R = d.resumen || [], T = d.cobranza_tramos || {}, cv = d.core_vs_planilla || {};
      const max = Math.max(1, ...R.map((x) => Math.max(Number(x.total) || 0, (Number(x.mrr) || 0) + (Number(x.unicas) || 0))));
      const dif = Math.round((cv.core || 0) - (cv.planilla || 0));
      B.innerHTML = `<div class="kpis">
          ${kpi("MRR del mes (con IVA)", clpM(I.mrr_mes), `${num(I.mrr_uf, 2)} UF validadas · ${mesTxt(d.mes)}`)}
          ${kpi("Run-rate anual neto", clpM(I.run_rate), `MRR neto ${clpM(I.mrr_neto)}`)}
          ${kpi("Clientes validados", num(I.clientes), `margen MRR ${num(I.margen_mrr)}%`)}
          ${kpi("Por cobrar (facturas abiertas)", clpM(I.por_cobrar), `pagado este mes ${clpM(I.pagado_mes)}`, I.por_cobrar > 0 ? "warn" : "")}
          ${kpi("Ventas únicas del mes", clpM(I.unicas_mes), "instalaciones, equipos y otros")}
        </div>
        ${dif ? `<div class="alert">${ico("alert", 18)}<div>Mensualidades de ${mesTxt(d.mes)}: la planilla suma ${clp(cv.planilla)} en montos reales facturados y Core (Finanzas) tiene ${clp(cv.core)}. Diferencia ${clp(dif)}: falta registrar o validar facturas en una de las dos.</div></div>` : ""}
        <div class="grid2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px">
          <section class="card"><div class="card-h"><h3>Facturación 2026 por mes</h3>${syncTxt(d.sync, "control/RESUMEN_MENSUAL")}</div><div class="card-b bars">
            ${R.map((x) => `<div class="bar-row" title="MRR ${clp(x.mrr)} · únicas ${clp(x.unicas)} · pagado ${clp(x.pagado)}"><span class="lab" style="text-transform:capitalize">${mesTxt(x.mes)}</span><span class="bar-track" style="display:flex"><i style="width:${Math.max(0, ((Number(x.mrr) || 0) / max) * 100)}%;background:var(--u-blackgps);border-radius:0;min-width:0"></i><i style="width:${Math.max(0, ((Number(x.unicas) || 0) / max) * 100)}%;background:var(--gold, #A37E2C);border-radius:0;min-width:0"></i></span><span class="n">${clpM(x.total)}</span></div>`).join("")}
            <div class="faint" style="font-size:12px;margin-top:6px"><span class="ldot" style="--c:var(--u-blackgps)"></span> MRR &nbsp; <span class="ldot" style="--c:var(--gold, #A37E2C)"></span> Ventas únicas</div></div></section>
          <section class="card"><div class="card-h"><h3>Cobranza por antigüedad</h3><a class="r faint" href="#/bgps/cobranza" style="font-size:12px">Ver facturas</a></div><div class="card-b">
            <div class="kpis" style="grid-template-columns:repeat(2,1fr)">${["0-30", "31-60", "61-90", "+90"].map((t) => kpi(t === "+90" ? "Más de 90 días" : t + " días", clp(T[t] || 0), "", t === "+90" && T[t] ? "bad" : "")).join("")}</div></div></section>
        </div>
        ${tabla("bg-serv", [{ t: "Servicio", k: "servicio" }, { t: "Dispositivos", k: "dispositivos", n: 1, f: (r) => num(r.dispositivos) }, { t: "UF", k: "uf", n: 1, f: (r) => num(r.uf, 2) }, { t: "Neto", k: "neto", n: 1, f: (r) => clp(r.neto) }, { t: "Costo", k: "costo", n: 1, f: (r) => clp(r.costo) }, { t: "Utilidad", k: "utilidad", n: 1, f: (r) => clp(r.utilidad) }, { t: "Margen", k: "m", n: 1, f: (r) => r.neto ? Math.round((r.utilidad / r.neto) * 100) + "%" : "—" }], d.servicios || [], { titulo: `Recurrente por servicio · ${mesTxt(d.mes)}`, sub: "Todas las líneas del mes en curso, incluidas Excepción y Por confirmar." })}
        ${tabla("bg-cli", [{ t: "Cliente", k: "empresa", f: ficha }, { t: "UF", k: "uf", n: 1, f: (r) => num(r.uf, 2) }, { t: "Neto", k: "neto", n: 1, f: (r) => clp(r.neto) }, { t: "Utilidad", k: "utilidad", n: 1, f: (r) => clp(r.utilidad) }], d.clientes_mes || [], { titulo: `Recurrente por cliente · ${mesTxt(d.mes)}` })}
        ${tabla("bg-uni", [{ t: "Fecha", k: "fecha", f: (r) => fec(r.fecha) }, { t: "Cliente", k: "empresa" }, { t: "Producto", k: "producto" }, { t: "Folio", k: "folio" }, { t: "Total", k: "total", n: 1, f: (r) => clp(r.total) }, { t: "Utilidad", k: "utilidad", n: 1, f: (r) => clp(r.utilidad) }, { t: "Estado", k: "estado", f: (r) => pill(r.estado || "—", estadoColor(r.estado)) }], d.unicas_recientes || [], { titulo: "Últimas ventas únicas" })}`;
    }

    if (tab === "facturacion") {
      const F = d.facturas || [], meses = [...new Set(F.map((f) => f.mes).filter(Boolean))].sort().reverse();
      const sel = params?.get("mes") || d.mes || meses[0];
      const Fm = F.filter((f) => f.mes === sel);
      const folios = [...new Set(Fm.map((f) => f.folio).filter(Boolean))];
      const real = Fm.reduce((a, f) => a + (Number(f.monto_real) || 0), 0), neto = Fm.reduce((a, f) => a + (Number(f.neto) || 0), 0);
      const U = (d.unicas || []).filter((u) => u.fecha && u.fecha.slice(0, 7) === String(sel).slice(0, 7));
      B.innerHTML = `<div class="filters"><div class="chips">${meses.slice(0, 12).map((m) => `<a class="chip ${m === sel ? "on" : ""}" href="#/bgps/facturacion?mes=${m}" style="text-transform:capitalize">${mesTxt(m)}</a>`).join("")}</div>${syncTxt(d.sync, "control/FACTURACION_MENSUAL")}</div>
        <div class="kpis">${kpi("Facturado MRR (montos reales)", clpM(real), `${folios.length} folios · ${mesTxt(sel)}`)}${kpi("Neto calculado (UF del día)", clpM(neto), "referencia, no es lo facturado")}${kpi("Líneas", num(Fm.length), `${Fm.filter((f) => /excep|confirmar/i.test(f.estado || "")).length} en excepción o por confirmar`)}${kpi("Ventas únicas", clpM(U.reduce((a, u) => a + (Number(u.total) || 0), 0)), `${U.length} facturas`)}</div>
        ${tabla("bg-fm", [{ t: "Cliente", k: "empresa" }, { t: "Servicio", k: "servicio" }, { t: "Disp.", k: "dispositivos", n: 1, f: (r) => num(r.dispositivos) }, { t: "UF", k: "total_uf", n: 1, f: (r) => num(r.total_uf, 2) }, { t: "Neto", k: "neto", n: 1, f: (r) => clp(r.neto) }, { t: "Monto real", k: "monto_real", n: 1, f: (r) => clp(r.monto_real) }, { t: "Folio", k: "folio" }, { t: "Estado", k: "estado", f: (r) => pill(r.estado || "—", estadoColor(r.estado)) }, { t: "Nota", k: "nota", f: (r) => `<span class="faint" style="font-size:12px">${esc(r.nota || "")}</span>` }], Fm, { titulo: `Mensualidades · ${mesTxt(sel)}`, sub: sel === d.mes ? "Mes en curso (hoja FACTURACION_MENSUAL). El monto real va en la primera línea de cada factura." : "Mes cerrado (hoja HISTORICO_FACTURAS_MRR)." })}
        ${tabla("bg-vu", [{ t: "Fecha", k: "fecha", f: (r) => fec(r.fecha) }, { t: "Cliente", k: "empresa" }, { t: "Producto", k: "producto" }, { t: "Cant.", k: "cantidad", n: 1, f: (r) => num(r.cantidad) }, { t: "Neto", k: "neto", n: 1, f: (r) => clp(r.neto) }, { t: "Total", k: "total", n: 1, f: (r) => clp(r.total) }, { t: "Costo", k: "costo", n: 1, f: (r) => clp(r.costo) }, { t: "Folio", k: "folio" }, { t: "Estado", k: "estado", f: (r) => pill(r.estado || "—", estadoColor(r.estado)) }], d.unicas || [], { titulo: "Ventas únicas 2026 (todas)" })}`;
    }

    if (tab === "cobranza") {
      const C = d.facturas || [], tot = C.reduce((a, c) => a + (Number(c.total) || 0), 0);
      const t90 = C.filter((c) => c.tramo === "+90").reduce((a, c) => a + (Number(c.total) || 0), 0);
      B.innerHTML = `<div class="filters">${syncTxt(d.sync, "control/COBRANZA")}</div>
        <div class="kpis">${kpi("Por cobrar", clpM(tot), `${C.length} facturas`, tot ? "warn" : "")}${kpi("Más de 90 días", clpM(t90), `${C.filter((c) => c.tramo === "+90").length} facturas`, t90 ? "bad" : "")}${kpi("Clientes con deuda", num((d.por_cliente || []).length))}</div>
        ${tabla("bg-cc", [{ t: "Cliente", k: "empresa" }, { t: "Facturas", k: "n", n: 1 }, { t: "Total", k: "total", n: 1, f: (r) => clp(r.total) }, { t: "Más antigua", k: "max_dias", n: 1, f: (r) => r.max_dias != null ? num(r.max_dias) + " días" : "—" }], d.por_cliente || [], { titulo: "Deuda por cliente" })}
        ${tabla("bg-cf", [{ t: "Mes", k: "mes", f: (r) => mesTxt(r.mes) }, { t: "Cliente", k: "empresa" }, { t: "Folio", k: "folio" }, { t: "Total", k: "total", n: 1, f: (r) => clp(r.total) }, { t: "Estado", k: "estado", f: (r) => pill(r.estado || "—", estadoColor(r.estado)) }, { t: "Días", k: "dias", n: 1, f: (r) => num(r.dias) }, { t: "Tramo", k: "tramo" }], C, { titulo: "Facturas abiertas", sub: "Pendientes o con pago parcial en la planilla. Para marcar un pago, cámbialo en la planilla (columna Estado) o pídeselo a Finanzas." })}`;
    }

    if (tab === "clientes") {
      const L = d.clientes || [], act = L.filter((c) => c.estado === "activo");
      const est = { activo: "Activo", bloqueado: "Bloqueado", baja: "Baja", no_facturable: "No facturable", otro: "Otro" };
      B.innerHTML = `<div class="filters">${syncTxt(d.sync, "control/EMPRESAS")}</div>
        <div class="kpis">${kpi("Clientes activos", num(act.length), `${L.filter((c) => c.estado === "bloqueado").length} bloqueados por no pago`)}${kpi("Equipos en plataforma", num(act.reduce((a, c) => a + (Number(c.equipos_plataforma) || 0), 0)), "según la ficha de cada cliente")}${kpi("Contratos firmados", num(L.filter((c) => /^Sí/i.test(c.contrato || "")).length), `${L.filter((c) => /confirmar|borrador|enviado/i.test(c.contrato || "")).length} por confirmar firma`)}${fin ? kpi("Deuda total", clpM(L.reduce((a, c) => a + (Number(c.deuda) || 0), 0))) : ""}</div>
        ${tabla("bg-emp", [{ t: "Cliente", k: "empresa", f: (r) => `${ficha(r)}<div class="faint" style="font-size:11px">${esc(r.rut_txt || "")}</div>` }, { t: "Estado", k: "estado", f: (r) => pill(est[r.estado] || r.estado, estadoColor(est[r.estado])) },
          { t: "Equipos", k: "equipos_plataforma", n: 1, f: (r) => num(r.equipos_plataforma) }, { t: "Plan (contrato)", k: "plan", f: (r) => esc(r.contrato_planilla?.plan || "—") },
          { t: "MRR UF", k: "mrr_uf", n: 1, f: (r) => num(r.contrato_planilla?.mrr_uf, 2) }, ...(fin ? [{ t: "MRR mes neto", k: "mrr_mes", n: 1, f: (r) => clp(r.mrr_mes) }, { t: "Deuda", k: "deuda", n: 1, f: (r) => r.deuda ? `<b style="color:var(--bad,#c0392b)">${clp(r.deuda)}</b>` : "—" }] : []),
          { t: "Contrato", k: "contrato", f: (r) => `<span style="font-size:12px">${esc(r.contrato || "—")}</span>` }, { t: "Desde", k: "cliente_desde", f: (r) => fec(r.cliente_desde) },
          { t: "Contacto", k: "contacto", f: (r) => `<span style="font-size:12px">${esc([r.contacto, r.mail_contacto].filter(Boolean).join(" · ") || "—")}</span>` }, { t: "Facturación", k: "mail_fact", f: (r) => `<span style="font-size:12px">${esc(r.mail_fact || "—")}</span>` }], L, { titulo: "Base de clientes", sub: "Hoja EMPRESAS + CONTRATOS. El nombre enlaza a la ficha de Core cuando el RUT coincide." })}
        ${tabla("bg-con", [{ t: "Cliente", k: "cliente" }, { t: "Industria", k: "industria" }, { t: "Plan", k: "plan" }, { t: "Equipos", k: "equipos", n: 1, f: (r) => num(r.equipos) }, { t: "UF unit.", k: "uf_unitario", n: 1, f: (r) => num(r.uf_unitario, 3) }, { t: "MRR UF", k: "mrr_uf", n: 1, f: (r) => num(r.mrr_uf, 2) }, { t: "MRR CLP", k: "mrr_clp", n: 1, f: (r) => clp(r.mrr_clp) }, { t: "Estado", k: "estado", f: (r) => pill(r.estado || "—", estadoColor(r.estado)) }, { t: "Observaciones", k: "obs", f: (r) => `<span class="faint" style="font-size:12px">${esc(r.obs || "")}</span>` }], d.contratos || [], { titulo: "Contratos (equipos × UF)" })}`;
    }

    if (tab === "equipos") {
      const E = d.equipos || [], est = d.por_estado || {}, F = d.flota || [];
      const fl = F.filter((r) => r.estado_cliente === "CLIENTE"), sinSenal = fl.filter((r) => r.estado !== "on");
      B.innerHTML = `<div id="bg-cuadre"></div><div class="filters">${syncTxt(d.sync, "stock_felipe/COMPRAS")}<a class="btn sm" href="${BGPS_STOCK}" target="_blank" rel="noopener">${ico("link", 14)} Stock Felipe</a><a class="btn sm" href="https://gps.blackgps.com/partner/" target="_blank" rel="noopener">${ico("link", 14)} Plataforma</a></div>
        <div class="kpis">${kpi("Equipos en plataforma", num(fl.length), "clientes activos")}${kpi("Sin señal", num(sinSenal.length), "nodata o sin GPS en la última foto")}${kpi("En clientes bloqueados", num(F.filter((r) => r.estado_cliente === "BLOQUEADO").length))}${Object.entries(est).map(([k, v]) => kpi(k.charAt(0) + k.slice(1).toLowerCase(), num(v), "equipos comprados")).join("")}</div>
        ${tabla("bg-flota", [{ t: "Cliente", k: "cliente" }, { t: "Patente / móvil", k: "patente" }, { t: "IMEI", k: "imei", f: (r) => `<code>${esc(r.imei)}</code>` }, { t: "Vehículo", k: "marca", f: (r) => esc([r.marca, r.modelo].filter(Boolean).join(" ")) }, { t: "Instalado", k: "instalado" }, { t: "Señal", k: "estado", f: (r) => pill(r.estado || "—", r.estado === "on" ? "ok" : "warn") }, { t: "Último dato", k: "ultimo_dato" }, { t: "SIM", k: "sim" }, { t: "Cuenta", k: "estado_cliente", f: (r) => pill(r.estado_cliente || "—", estadoColor(r.estado_cliente)) }], F, { titulo: "Flota en plataforma BlackGPS", sub: F.length ? `Foto del panel de partner (${esc(String(F[0].cargado_en || "").slice(0, 10))}).` : "Aún no hay foto de la plataforma." })}
        ${tabla("bg-imei", [{ t: "IMEI", k: "imei", f: (r) => `<code>${esc(r.imei || "—")}</code>` }, { t: "Modelo", k: "modelo" }, { t: "Estado", k: "estado", f: (r) => pill(r.estado || "—", estadoColor(r.estado)) }, { t: "Cliente", k: "cliente" }, { t: "Instalación", k: "fecha_txt" }, { t: "Desinstalación", k: "fecha_baja_txt" }, { t: "Reemplazo", k: "imei_reemplazo", f: (r) => r.imei_reemplazo ? `<code>${esc(r.imei_reemplazo)}</code>` : "" }, { t: "Origen", k: "fuente", f: (r) => r.fuente === "compras" ? `Pedido ${esc(r.pedido || "—")}` : "Desinstalación" }, { t: "Nota", k: "nota", f: (r) => `<span class="faint" style="font-size:12px">${esc(r.nota || "")}</span>` }], E, { titulo: "Equipos por IMEI", sub: "Planilla «STOCK FELIPE MONTECINOS» (compras a la franquicia y desinstalaciones), compartida con operaciones BlackGPS." })}
        ${tabla("bg-mov", [{ t: "Fecha", k: "fecha", f: (r) => fec(r.fecha) }, { t: "Cliente", k: "empresa" }, { t: "Movimiento", k: "movimiento" }, { t: "Patente / móvil", k: "patente" }, { t: "IMEI", k: "imei", f: (r) => r.imei ? `<code>${esc(r.imei)}</code>` : "—" }, { t: "Servicio", k: "servicio" }, { t: "Cobro", k: "cobro" }, { t: "Folio", k: "folio" }, { t: "Estado", k: "estado", f: (r) => `<span style="font-size:12px">${esc(r.estado || "")}</span>` }], d.movimientos || [], { titulo: "Movimientos de equipos", sub: "Hoja MOVIMIENTOS_EQUIPOS de la planilla de facturación." })}`;
      // Cuadre: equipos facturados del mes (planilla) frente a equipos en la plataforma (core_v124)
      try {
        const q = await rpc("app_bgps_equipos"), t = q.totales || {}, fotoTxt = q.plataforma_foto ? new Date(q.plataforma_foto).toLocaleDateString("es-CL", { day: "numeric", month: "short" }) : "sin foto";
        const difCol = (r) => r.diferencia === 0 ? '<span class="faint">0</span>' : `<b style="color:${r.diferencia > 0 ? "var(--warn, #b7791f)" : "var(--bad, #c0392b)"}">${r.diferencia > 0 ? "+" : ""}${num(r.diferencia)}</b>`;
        $("#bg-cuadre").innerHTML = `<div class="kpis">
            ${kpi(`Facturados en ${mesTxt(q.mes)}`, num((t.facturados || 0) + (t.camaras || 0)), `${num(t.facturados)} GPS + ${num(t.camaras)} cámaras · ${num(t.clientes_facturados)} clientes`)}
            ${kpi("Suspendidos facturados", num(t.suspendidos), "cobro reducido, equipo instalado")}
            ${kpi("En la plataforma", num(t.plataforma_total), `foto del ${fotoTxt} · ${num(t.plataforma_activos)} con señal`)}
            ${kpi("Diferencia", (t.diferencia > 0 ? "+" : "") + num(t.diferencia), "plataforma − (facturados + suspendidos)", t.diferencia ? "warn" : "")}</div>
          ${tabla("bg-cuadre-t", [{ t: "Cliente", k: "empresa", f: ficha }, { t: "GPS", k: "facturados", n: 1, f: (r) => num(r.facturados) }, { t: "Cámaras", k: "camaras", n: 1, f: (r) => num(r.camaras) },
            { t: "Suspendidos", k: "suspendidos", n: 1, f: (r) => num(r.suspendidos) }, { t: "En plataforma", k: "plataforma_total", n: 1, f: (r) => `${num(r.plataforma_total)}${r.plataforma_sin_datos ? ` <span class="faint">(${num(r.plataforma_sin_datos)} sin señal)</span>` : ""}` },
            { t: "Diferencia", k: "diferencia", n: 1, f: difCol }, { t: "Motivo", k: "motivo", f: (r) => r.diferencia === 0 ? '<span class="faint">Cuadra</span>' : esc(r.motivo) }], q.filas || [],
            { titulo: "Equipos facturados del mes frente a equipos en la plataforma", sub: `Facturados = líneas del mes en FACTURACION_MENSUAL (sin anuladas, excepciones ni por confirmar). Plataforma = última foto del panel de partner (${fotoTxt}); se actualiza al recargarla desde Chrome. Cada mes queda guardado en Core.` })}`;
      } catch { /* sin cuadre: queda el resto de la pestaña */ }
    }

    if (tab === "stock") {
      const S = d.saldos || [], cols = S.length ? Object.keys(S[0]) : [];
      B.innerHTML = `<div class="filters">${syncTxt(d.sync, "control/STOCK_Y_SALDOS")}</div>
        ${tabla("bg-st", cols.map((c) => ({ t: c, k: c })), S, { titulo: "Stock, equipos pendientes y saldos a favor", sub: "Hoja STOCK_Y_SALDOS de la planilla de facturación." })}`;
    }
  } catch (e) {
    B.innerHTML = `<div class="card empty"><span class="ic">${ico("alert")}</span><b>No se pudo cargar</b>${esc(e.message)}</div>`;
  }
}
