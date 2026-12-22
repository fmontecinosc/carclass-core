/* Operación BlackGPS (App 2.25.0, core_v123, Felipe 22-dic).
   Sección propia del menú de BlackGPS sobre las mismas tareas de Core (ops.tareas con op_tipo): nada se carga dos veces.
   Flujo de cada orden: por agendar → esperando confirmación (fecha propuesta) → agendada (equipo y cliente confirman, evento en Calendar)
   → realizada → verificada. Calendario, invitados y equipo viven en core.parametros['blackgps.operacion']. */
(function () {
const OP_TIPO = {
  instalacion: "Instalación", desinstalacion: "Desinstalación", reinstalacion: "Reinstalación", revision_tecnica: "Visita técnica",
  homologacion: "Homologación", alta_plataforma: "Alta en plataforma", configuracion: "Configuración", capacitacion: "Capacitación",
  reunion_onboarding: "Reunión de onboarding", revision_30d: "Revisión a 30 días", postventa: "Postventa", reunion: "Visita o reunión",
};
const OP_GRUPOS = [
  ["todas", "Todas", null], ["inst", "Instalaciones", ["instalacion"]], ["desi", "Desinstalaciones", ["desinstalacion"]],
  ["tec", "Reinstalación y técnica", ["reinstalacion", "revision_tecnica", "homologacion", "reunion"]], ["post", "Postventa", ["postventa"]],
  ["onb", "Onboarding", ["alta_plataforma", "configuracion", "capacitacion", "reunion_onboarding", "revision_30d"]],
];
const OP_ESTADO = {
  por_agendar: ["Por agendar", "warn"], por_confirmar: ["Esperando confirmación", "gold"], agendada: ["Agendada", "info"], confirmada: ["Agendada", "info"],
  en_curso: ["En curso", "info"], con_problema: ["Con problema", "bad"], realizada: ["Realizada", "ok"], verificada: ["Verificada", "ok"], cancelada: ["Cancelada", ""],
};
const COLS = [
  ["por_agendar", "Por agendar", ["por_agendar"]], ["por_confirmar", "Esperando confirmación", ["por_confirmar"]],
  ["agendada", "Agendada", ["agendada", "confirmada", "en_curso", "con_problema"]], ["realizada", "Realizada", ["realizada", "verificada"]],
];
let cacheBadge = { t: 0, n: null };

window.opsBadge = async (el) => {
  const { rpc } = window.CORE;
  try {
    if (Date.now() - cacheBadge.t > 5 * 6e4) { const d = await rpc("app_operacion"); cacheBadge = { t: Date.now(), n: (d.ordenes || []).filter((o) => o.atrasada).length }; }
    el.textContent = cacheBadge.n || ""; el.className = "badge" + (cacheBadge.n ? " bad" : "");
  } catch { /* sin acceso a BlackGPS: sin badge */ }
};

window.viewOperacion = async function (tab = "tablero", arg, params) {
  const C = window.CORE, { rpc, ico, esc, toast, setActive, empty, modal } = C;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const P = $("#page");
  const cfg = (C.PARAM || {})["blackgps.operacion"] || {};
  const equipo = cfg.equipo || [];
  const tz = "America/Santiago";
  const fDia = (s) => s ? new Date(s.length === 10 ? s + "T12:00:00" : s).toLocaleDateString("es-CL", { weekday: "short", day: "numeric", month: "short", timeZone: tz }).replace(".", "") : "—";
  const fHora = (s) => s ? new Date(s).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }) : "";
  const hoyISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: tz });
  const diaISO = (s) => s ? new Date(s).toLocaleDateString("sv-SE", { timeZone: tz }) : null;
  const pill = (e) => { const [t, c] = OP_ESTADO[e] || [e, ""]; return `<span class="pill ${c}">${esc(t)}</span>`; };
  const cuando = (o) => {
    if (o.inicio) { const d = diaISO(o.inicio), h = hoyISO(); return `${d === h ? "hoy" : fDia(o.inicio)} · ${fHora(o.inicio)}`; }
    return o.atrasada ? `vence ${fDia(o.vence)}` : "sin fecha";
  };
  const local = (s) => s ? new Date(s).toLocaleString("sv-SE", { timeZone: tz }).slice(0, 16).replace(" ", "T") : "";
  const cargando = () => { P.innerHTML = `<div class="card card-b" style="display:grid;gap:12px"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>`; };
  const cabecera = (titulo, sub, acciones = "") => `<div class="page-head"><div><h1>${esc(titulo)}</h1>${sub ? `<p>${sub}</p>` : ""}</div><div class="actions">${acciones}</div></div>`;
  const fallo = (e) => { P.innerHTML = `<div class="card">${empty("alert", "No se pudo cargar", esc(e.message))}</div>`; };

  if (tab === "orden" && arg) return verOrden(arg);
  if (tab === "onboarding") return arg ? verOnboarding(arg) : listaOnboarding();
  if (tab === "agenda") return verAgenda();
  return tablero();

  /* ---------- tablero ---------- */
  async function tablero() {
    setActive("operacion"); cargando();
    let d; try { d = await rpc("app_operacion"); } catch (e) { return fallo(e); }
    cacheBadge = { t: Date.now(), n: d.ordenes.filter((o) => o.atrasada).length };
    const k = d.kpis, hoy = d.hoy;
    const grupo = params?.get("g") || "todas", vista = params?.get("v") || "flujo";
    const tipos = (OP_GRUPOS.find(([g]) => g === grupo) || OP_GRUPOS[0])[2];
    const ords = d.ordenes.filter((o) => !tipos || tipos.includes(o.tipo));
    const abiertas = d.ordenes.filter((o) => !["realizada", "verificada", "cancelada"].includes(o.estado));
    // alertas
    const al = [];
    const venc = abiertas.filter((o) => o.estado === "por_agendar" && o.atrasada);
    if (venc.length) al.push(["bad", "Atrasadas", `${venc.length} ${venc.length === 1 ? "orden por agendar vencida" : "órdenes por agendar con fecha vencida"}`, "#/operacion?g=todas"]);
    const sinCal = abiertas.filter((o) => ["agendada", "confirmada"].includes(o.estado) && !o.calendar_event_id && o.inicio && diaISO(o.inicio) >= hoy);
    if (sinCal.length) al.push(["warn", "Sin Calendar", `${sinCal.length} agendada${sinCal.length > 1 ? "s" : ""} sin evento: ${sinCal.slice(0, 3).map((o) => esc(o.empresa || o.titulo)).join(", ")}`, "#/operacion/orden/" + sinCal[0].id]);
    const espera = abiertas.filter((o) => o.estado === "por_confirmar" && (Date.now() - new Date(o.creado_en)) > 0 && !o.conf_cliente);
    if (espera.length) al.push(["warn", "Sin respuesta", `${espera.length} propuesta${espera.length > 1 ? "s" : ""} esperando que confirme el cliente`, "#/operacion/orden/" + espera[0].id]);
    const porDia = {}; abiertas.filter((o) => o.inicio).forEach((o) => { const key = o.inicio; (porDia[key] = porDia[key] || []).push(o); });
    Object.values(porDia).filter((l) => l.length > 1 && diaISO(l[0].inicio) >= hoy).forEach((l) => al.push(["warn", "Choque de agenda", `${l.map((o) => esc(o.empresa || o.titulo)).join(" y ")}, ${fDia(l[0].inicio)} a las ${fHora(l[0].inicio)}`, "#/operacion/agenda"]));
    const prob = abiertas.filter((o) => o.estado === "con_problema");
    if (prob.length) al.push(["bad", "Con problema", prob.map((o) => esc(o.numero + " " + (o.empresa || ""))).join(" · "), "#/operacion/orden/" + prob[0].id]);
    const alertas = al.length ? `<section class="card"><div class="card-h"><span style="color:var(--bad)">${ico("alert")}</span><h3>Necesita atención</h3><div class="r"><span class="pill bad">${al.length} ${al.length === 1 ? "alerta" : "alertas"}</span></div></div>
      <div class="card-b" style="display:grid;gap:10px;font-size:13.5px">${al.map(([c, t, x, h]) => `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="pill ${c}">${t}</span><span>${x}</span><a href="${h}" style="margin-left:auto;font-weight:600">Ver</a></div>`).join("")}</div></section>` : "";
    const kpi = (l, v, s, i, cls = "", gold = false) => `<div class="kpi"><div class="top-row"><span class="l">${l}</span><span class="ki ${gold ? "gold" : ""}">${ico(i)}</span></div><div class="v ${cls}">${v}</div><div class="s">${s}</div></div>`;
    const cuenta = (tps) => d.ordenes.filter((o) => (!tps || tps.includes(o.tipo)) && !["realizada", "verificada", "cancelada"].includes(o.estado)).length;
    const qs = (g, v) => `#/operacion?g=${g}&v=${v}`;
    const card = (o) => `<a class="kcard" href="#/operacion/orden/${o.id}" style="text-decoration:none;color:inherit;cursor:pointer">
      <div class="meta"><span>${esc(o.numero)} · ${esc(OP_TIPO[o.tipo] || o.tipo)}</span><span class="pill ${o.atrasada ? "bad" : o.inicio && diaISO(o.inicio) === hoy ? "info" : ["realizada", "verificada"].includes(o.estado) ? "ok" : ""}">${esc(["realizada", "verificada"].includes(o.estado) ? fDia(o.cerrado_en) : cuando(o))}</span></div>
      <b>${esc(o.empresa ? `${o.empresa.replace(/\s+(SpA|SPA|Ltda\.?|EIRL|S\.A\.)$/i, "")} · ` : "")}${esc(o.titulo.replace(/\s·\s[^·]+$/, "") || o.titulo)}</b>
      <div class="meta"><span>${esc(o.responsable || "Sin responsable")}${o.cantidad ? ` · ${o.cantidad} equipo${o.cantidad > 1 ? "s" : ""}` : ""}</span>${o.estado === "con_problema" ? pill(o.estado) : ""}</div>
      ${["agendada", "confirmada"].includes(o.estado) ? `<div class="next"><span style="color:var(${o.calendar_event_id ? "--ok" : "--warn"})">${ico(o.calendar_event_id ? "cal" : "alert", 14)}</span><span>${o.calendar_event_id ? "En Calendar" : "Sin evento en Calendar"}</span></div>` : ""}
      ${o.estado === "por_confirmar" ? `<div class="next"><span>Equipo ${o.conf_equipo ? "✓" : "…"} · Cliente ${o.conf_cliente ? "✓" : "…"}</span></div>` : ""}
      ${o.solicitud ? `<div class="next"><span style="color:var(--warn)">${ico("clock", 14)}</span><span>${esc(o.solicitud)}</span></div>` : ""}</a>`;
    const flujo = `<div class="kanban" style="grid-auto-columns:minmax(230px,1fr)">${COLS.map(([key, t, est]) => {
      let xs = ords.filter((o) => est.includes(o.estado));
      const tot = xs.length, max = key === "realizada" ? 6 : 30; xs = xs.slice(0, max);
      const vacio = key === "por_confirmar" ? `<div class="empty" style="padding:22px 10px"><b>Sin órdenes</b><span style="font-size:12.5px">Con fecha propuesta, esperan el OK del equipo y del cliente. Con los dos, se agendan y se crea el evento en Calendar.</span></div>` : `<div class="col-more">Sin órdenes</div>`;
      return `<div class="col" style="max-height:none"><div class="col-h"><b>${t}</b><span class="m">${tot}</span></div><div class="col-b">${xs.map(card).join("") || vacio}${tot > max ? `<div class="col-more">y ${tot - max} más</div>` : ""}</div></div>`;
    }).join("")}</div>`;
    const lista = `<section class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Orden</th><th>Cliente y trabajo</th><th>Estado</th><th>Cuándo</th><th>Responsable</th></tr></thead><tbody>
      ${ords.map((o) => `<tr class="click" data-go="${o.id}"><td class="name">${esc(o.numero)}<div class="sub">${esc(OP_TIPO[o.tipo] || o.tipo)}</div></td><td>${esc(o.empresa || "—")}<div class="sub">${esc(o.titulo)}</div></td><td>${pill(o.estado)}</td><td class="${o.atrasada ? "" : "muted"}" style="${o.atrasada ? "color:var(--bad);font-weight:600" : ""}">${esc(cuando(o))}</td><td>${esc(o.responsable || "—")}</td></tr>`).join("") || `<tr><td colspan="5" class="faint">Sin órdenes</td></tr>`}</tbody></table></div></section>`;
    const sols = abiertas.filter((o) => o.solicitud);
    const solicitudes = `<section class="card"><div class="card-h"><h3>Solicitudes pendientes con terceros</h3><div class="r"><span class="pill">${sols.length} abiertas</span></div></div>
      ${sols.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Orden</th><th>Qué falta</th><th>A quién</th><th>Desde</th></tr></thead><tbody>
      ${sols.map((o) => `<tr class="click" data-go="${o.id}"><td class="name">${esc(o.numero)}<div class="sub">${esc(o.empresa || "")}</div></td><td>${esc(o.solicitud)}</td><td>${esc(o.solicitud_a || "—")}</td><td>${esc(fDia(o.solicitud_desde))}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="card-b muted" style="font-size:13px">Nada pendiente con clientes, OWL, bodega u otros. Se anota desde cada orden («Solicitud pendiente»).</div>`}</section>`;
    P.innerHTML = cabecera("Tablero de operación", "Instalaciones, desinstalaciones, visitas técnicas, postventa y onboarding de BlackGPS. Usa las mismas tareas de Core: nada se carga dos veces.",
      `<a class="btn" href="#/operacion/agenda">${ico("cal", 16)} Agenda</a><button class="btn primary" id="op-new">${ico("plus", 16)} Nueva solicitud</button>`) +
      alertas +
      `<div class="kpis">${kpi("Por agendar", k.por_agendar, k.por_agendar_vencidas ? `${k.por_agendar_vencidas} vencidas` : "al día", "clock", k.por_agendar_vencidas ? "bad" : "")}
        ${kpi("Esperando confirmación", k.por_confirmar, "equipo o cliente", "users", "", true)}
        ${kpi("Agendadas", k.agendadas, `${k.agendadas_hoy} hoy · ${k.agendadas_con_calendar} con evento en Calendar`, "cal")}
        ${kpi("Realizadas este mes", k.realizadas_mes, k.en_curso ? `${k.en_curso} en curso` : "postventa a 7 días automática", "check")}</div>` +
      `<div class="filters"><div class="chips">${OP_GRUPOS.map(([g, t, tps]) => `<a class="chip ${g === grupo ? "on" : ""}" href="${qs(g, vista)}">${t} · ${cuenta(tps)}</a>`).join("")}</div>
        <div class="seg" style="margin-left:auto"><a class="btn ghost sm ${vista === "flujo" ? "on" : ""}" href="${qs(grupo, "flujo")}" style="${vista === "flujo" ? "background:var(--surface);color:var(--brand)" : ""}">Flujo</a><a class="btn ghost sm" href="${qs(grupo, "lista")}" style="${vista === "lista" ? "background:var(--surface);color:var(--brand)" : ""}">Lista</a></div></div>` +
      (vista === "lista" ? lista : flujo) + solicitudes;
    $$("[data-go]").forEach((tr) => tr.onclick = () => { location.hash = "#/operacion/orden/" + tr.dataset.go; });
    $("#op-new").onclick = () => nuevaOrden();
  }

  /* ---------- nueva solicitud ---------- */
  function nuevaOrden() {
    const r = modal("Nueva solicitud de operación", `
      <div class="row"><div class="field"><label for="n-tipo">Tipo</label><select class="input" id="n-tipo">${Object.entries(OP_TIPO).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></div>
      <div class="field"><label for="n-cant">Equipos</label><input class="input" id="n-cant" type="number" min="0" placeholder="0"></div></div>
      <div class="field"><label for="n-tit">Qué hay que hacer</label><input class="input" id="n-tit" placeholder="Ej.: Instalar 4 GPS con corta corriente"></div>
      <div class="field"><label for="n-emp">Cliente</label><input class="input" id="n-emp" placeholder="Escribe para buscar" autocomplete="off"><input type="hidden" id="n-emp-id"><div id="n-emp-r" style="display:grid;gap:4px"></div></div>
      <div class="field"><label for="n-resp">Responsable</label><select class="input" id="n-resp">${equipo.map((p) => `<option>${esc(p.nombre)}</option>`).join("")}</select></div>
      <div class="field"><label for="n-sol">Solicitud pendiente (opcional)</label><input class="input" id="n-sol" placeholder="Ej.: dirección exacta, stock, planilla del cliente"></div>`,
      async () => {
        const tit = $("#n-tit").value.trim(); if (!tit) throw new Error("Escribe qué hay que hacer.");
        const id = await rpc("app_operacion_guardar", { p: { titulo: tit, tipo: $("#n-tipo").value, empresa_id: $("#n-emp-id").value, responsable: $("#n-resp").value, cantidad: $("#n-cant").value, solicitud: $("#n-sol").value.trim() } });
        cacheBadge.t = 0; toast("Solicitud creada"); location.hash = "#/operacion/orden/" + id;
      }, "Crear");
    let tq; $("#n-emp", r).oninput = (e) => { clearTimeout(tq); const q = e.target.value.trim(); $("#n-emp-id").value = ""; if (q.length < 2) { $("#n-emp-r").innerHTML = ""; return; }
      tq = setTimeout(async () => { try { const res = await rpc("app_empresas", { p_q: q, p_filtro: null, p_pagina: 0 }); const em = (res?.filas || []).slice(0, 6);
        $("#n-emp-r").innerHTML = em.map((x) => `<button type="button" class="btn sm ghost" style="justify-content:flex-start" data-e="${x.id}" data-n="${esc(x.nombre || "")}">${esc(x.nombre || "")}</button>`).join("") || `<span class="faint" style="font-size:12px">Sin resultados</span>`;
        $$("[data-e]", r).forEach((b) => b.onclick = () => { $("#n-emp-id").value = b.dataset.e; $("#n-emp").value = b.dataset.n; $("#n-emp-r").innerHTML = ""; });
      } catch { $("#n-emp-r").innerHTML = ""; } }, 250); };
  }

  /* ---------- detalle: confirmar y agendar ---------- */
  async function verOrden(id) {
    setActive("operacion"); cargando();
    let o; try { o = await rpc("app_operacion_orden", { p_id: id }); } catch (e) { return fallo(e); }
    const cerrada = ["realizada", "verificada", "cancelada"].includes(o.estado);
    const paso = o.estado === "por_agendar" ? 0 : o.estado === "por_confirmar" ? (o.conf_equipo ? 2 : 1) : cerrada ? 4 : (o.calendar_event_id ? 4 : 3);
    const pasos = ["Proponer fecha", "Confirma el equipo", "Confirma el cliente", "Evento en Calendar"];
    const conf = (k, t, quien) => { const v = o["conf_" + k]; return `<div class="lead" style="grid-template-columns:auto minmax(0,1fr) auto"><span class="pill ${v ? "ok" : "warn"}">${v ? ico("check", 12) + " Sí" : "Pendiente"}</span>
      <div><div class="t" style="font-size:13.5px">${t}</div><div class="meta">${esc(quien)}${v ? ` · ${fDia(v)} ${fHora(v)}` : ""}</div></div>
      <div class="acts">${k === "cliente" && !v ? `<button type="button" class="btn sm" id="op-wa">${ico("copy", 14)} Copiar WhatsApp</button>` : ""}<button type="button" class="btn sm ${v ? "" : "primary"}" data-conf="${k}" data-v="${v ? "0" : "1"}" ${cerrada ? "disabled" : ""}>${v ? "Deshacer" : "Marcar confirmado"}</button></div></div>`; };
    const titCal = `${OP_TIPO[o.tipo] || "Visita"} BlackGPS · ${o.empresa || o.titulo}${o.cantidad ? ` · ${o.cantidad} equipo${o.cantidad > 1 ? "s" : ""}` : ""}`;
    const invitados = [...(cfg.invitados_ops || [])];
    const calUrl = () => {
      if (!o.inicio) return null;
      const z = (s) => new Date(s).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
      const fin = o.fin || new Date(new Date(o.inicio).getTime() + 2 * 3600e3).toISOString();
      const det = [`Orden ${o.numero} (Core).`, o.contacto_nombre ? `Contacto en terreno: ${o.contacto_nombre}${o.contacto_telefono ? " " + o.contacto_telefono : ""}.` : "", o.patentes ? `Patentes: ${o.patentes}.` : "", o.descripcion || ""].filter(Boolean).join("\n");
      const u = new URLSearchParams({ action: "TEMPLATE", text: titCal, dates: `${z(o.inicio)}/${z(fin)}`, details: det, location: o.direccion || "" });
      invitados.forEach((m) => u.append("add", m));
      if (cfg.calendario) u.set("authuser", cfg.calendario);
      return "https://calendar.google.com/calendar/render?" + u.toString();
    };
    const waTxt = `Hola${o.contacto_nombre ? " " + o.contacto_nombre.split(" ")[0] : ""}, te escribo de BlackGPS. Para ${(OP_TIPO[o.tipo] || "la visita").toLowerCase()}${o.cantidad ? ` de ${o.cantidad} equipo${o.cantidad > 1 ? "s" : ""}` : ""} te proponemos el ${o.inicio ? fDia(o.inicio) + " a las " + fHora(o.inicio) : "[fecha]"}${o.direccion ? " en " + o.direccion : ""}. ¿Nos confirmas fecha, dirección y quién recibe al técnico?`;
    const veh = o.vehiculos_det || [];
    const plan = (o.plan || []).filter((x) => x.id !== o.id);
    const hist = (o.historial || []).slice(0, 12);
    P.innerHTML = cabecera(`${o.empresa ? o.empresa + " · " : ""}${o.titulo}`, `${esc(o.numero)} · ${esc(OP_TIPO[o.tipo] || o.tipo)} · responsable ${esc(o.responsable || "sin asignar")}${o.asisma_ref ? ` · Asisma ${esc(o.asisma_ref)}` : ""}`,
      `${pill(o.estado)}<a class="btn" href="#/operacion">${ico("left", 16)} Tablero</a>${o.empresa_id ? `<a class="btn" href="#/cliente/${o.empresa_id}">Ficha del cliente</a>` : ""}`) +
      `<section class="card"><div class="card-b" style="display:grid;gap:10px"><div class="steps">${pasos.map((_, i) => `<i class="${i < paso ? "done" : ""}" ${i === paso && !cerrada ? 'style="background:var(--warn)"' : ""}></i>`).join("")}</div>
        <div class="steps-lab">${pasos.map((t, i) => `<span>${i + 1} · ${t}</span>`).join("")}</div></div></section>
      <div class="grid-main"><div class="stack">
        <section class="card"><div class="card-h"><h3>Datos de la visita</h3></div><form class="card-b" id="op-f" style="display:grid;gap:14px" novalidate>
          <div class="field"><label for="o-tit">Trabajo</label><input class="input" id="o-tit" value="${esc(o.titulo)}"></div>
          <div class="row"><div class="field"><label for="o-ini">Fecha y hora propuesta</label><input class="input" id="o-ini" type="datetime-local" value="${local(o.inicio)}"></div>
            <div class="field"><label for="o-fin">Termina</label><input class="input" id="o-fin" type="datetime-local" value="${local(o.fin)}"></div></div>
          <div class="row"><div class="field"><label for="o-resp">Responsable</label><select class="input" id="o-resp">${[...new Set([o.responsable, ...equipo.map((p) => p.nombre)].filter(Boolean))].map((n) => `<option ${n === o.responsable ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></div>
            <div class="field"><label for="o-tec">Técnico</label><input class="input" id="o-tec" value="${esc(o.tecnico || "")}" placeholder="Quién va a terreno"></div></div>
          <div class="row"><div class="field"><label for="o-dir">Dirección</label><input class="input" id="o-dir" value="${esc(o.direccion || "")}" placeholder="Dirección exacta"></div>
            <div class="field" style="flex:0 1 120px"><label for="o-cant">Equipos</label><input class="input" id="o-cant" type="number" min="0" value="${o.cantidad ?? ""}"></div></div>
          <div class="row"><div class="field"><label for="o-cn">Contacto en terreno</label><input class="input" id="o-cn" value="${esc(o.contacto_nombre || "")}"></div>
            <div class="field"><label for="o-ct">Teléfono</label><input class="input" id="o-ct" value="${esc(o.contacto_telefono || "")}"></div></div>
          <div class="field"><label for="o-desc">Notas</label><textarea class="input" id="o-desc">${esc(o.descripcion || "")}</textarea></div>
          <div class="row"><div class="field"><label for="o-sol">Solicitud pendiente</label><input class="input" id="o-sol" value="${esc(o.solicitud || "")}" placeholder="Qué falta para avanzar"></div>
            <div class="field"><label for="o-sola">A quién</label><input class="input" id="o-sola" value="${esc(o.solicitud_a || "")}" placeholder="Cliente, OWL, bodega…"></div></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" id="o-save">Guardar</button><span class="faint" style="font-size:12.5px;align-self:center">Al poner fecha, la orden pasa a «Esperando confirmación».</span></div>
        </form></section>
        <section class="card"><div class="card-h"><h3>Confirmaciones</h3></div>
          ${conf("equipo", "Técnico disponible", o.responsable || "Operaciones")}${conf("stock", "Stock reservado", "Bodega")}${conf("cliente", "Cliente acepta fecha y dirección", o.contacto_nombre || o.empresa || "Cliente")}
          <div class="pager"><span>${o.calendar_event_id ? "Evento creado en Calendar." : o.inicio ? (o.conf_equipo && o.conf_cliente ? "Listo para crear el evento." : "El evento se crea cuando confirman el equipo y el cliente.") : "Primero propón una fecha."}</span>
            ${o.calendar_event_id ? `<button type="button" class="btn sm" id="op-cal-off">Quitar marca</button>` : `<a class="btn primary ${o.inicio && o.conf_equipo && o.conf_cliente ? "" : "disabled"}" id="op-cal" ${o.inicio && o.conf_equipo && o.conf_cliente ? `href="${esc(calUrl())}" target="_blank" rel="noopener"` : 'aria-disabled="true" style="opacity:.55;pointer-events:none"'}>${ico("cal", 16)} Crear evento en Calendar</a>`}</div>
        </section>
        <section class="card"><div class="card-h"><h3>Vehículos</h3><div class="r"><span class="pill">${veh.filter((v) => ["instalado", "desinstalado"].includes(v.estado)).length} de ${veh.length} listos</span><button type="button" class="btn sm" id="op-veh">${ico("plus", 14)} Patente</button></div></div>
          ${veh.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Patente</th><th>Vehículo</th><th>Equipo</th><th>IMEI</th><th>Estado</th></tr></thead><tbody>
          ${veh.map((v) => `<tr><td class="name">${esc(v.patente)}</td><td>${esc([v.marca, v.modelo, v.anio].filter(Boolean).join(" ") || "—")}</td><td>${esc(v.equipo || "—")}</td>
            <td><input class="input" data-imei="${v.id}" value="${esc(v.imei || "")}" placeholder="por cargar" style="height:32px;min-width:150px"></td>
            <td><select class="input" data-vest="${v.id}" style="height:32px">${["pendiente", "instalado", "desinstalado", "con_problema", "no_llego"].map((e) => `<option value="${e}" ${e === v.estado ? "selected" : ""}>${e.replace("_", " ")}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>`
          : `<div class="card-b muted" style="font-size:13px">Sin patentes cargadas.</div>`}
        </section>
      </div><div class="stack">
        <section class="card"><div class="card-h"><h3>Estado</h3></div><div class="card-b" style="display:flex;gap:8px;flex-wrap:wrap">
          ${!cerrada ? `<button type="button" class="btn primary" data-est="realizada">${ico("check", 16)} Marcar realizada</button><button type="button" class="btn" data-est="con_problema">Con problema</button><button type="button" class="btn ghost" data-est="cancelada">Cancelar</button>` : ""}
          ${o.estado === "realizada" ? `<button type="button" class="btn primary" data-est="verificada">${ico("check", 16)} Verificada en plataforma</button>` : ""}
          ${cerrada ? `<button type="button" class="btn ghost" data-est="agendada">Reabrir</button>` : ""}
          <p class="faint" style="margin:4px 0 0;font-size:12.5px;width:100%">Al marcar realizada una instalación, Core crea la postventa a 7 días para Zorannys.</p></div></section>
        <section class="card"><div class="card-h"><h3>Invitación de Calendar</h3></div><div class="card-b" style="display:grid;gap:12px">
          <div style="font-weight:700">${esc(titCal)}</div>
          <dl class="kv"><dt>Desde</dt><dd>${esc(cfg.calendario || "Calendario BlackGPS")}</dd><dt>Cuándo</dt><dd>${o.inicio ? `${fDia(o.inicio)} · ${fHora(o.inicio)}${o.fin ? " a " + fHora(o.fin) : ""}` : "Sin fecha"}</dd><dt>Dónde</dt><dd>${esc(o.direccion || "Falta la dirección")}</dd>
            <dt>Invitados</dt><dd>${invitados.map(esc).join("<br>") || "—"}<br><span class="faint">Agrega el correo del cliente al crear el evento.</span></dd></dl>
          ${!o.calendar_event_id && o.inicio ? `<button type="button" class="btn sm" id="op-cal-mark">Ya creé el evento</button>` : ""}</div></section>
        <section class="card"><div class="card-h"><h3>WhatsApp de propuesta</h3><div class="r"><button type="button" class="btn sm" id="op-wa2">${ico("copy", 14)} Copiar</button></div></div><div class="card-b"><div class="lead" style="padding:0;display:block"><div class="msg" style="margin:0">${esc(waTxt)}</div></div></div></section>
        ${plan.length ? `<section class="card"><div class="card-h"><h3>Otras órdenes del cliente</h3></div><div class="card-b" style="display:grid;gap:8px">${plan.map((x) => `<a href="#/operacion/orden/${x.id}" style="display:flex;gap:8px;align-items:center;color:inherit"><span style="flex:1;min-width:0;font-size:13px">${esc(x.numero)} · ${esc(OP_TIPO[x.tipo] || x.tipo)}<div class="faint" style="font-size:12px">${esc(x.responsable || "")}${x.inicio ? " · " + fDia(x.inicio) : ""}</div></span>${pill(x.estado)}</a>`).join("")}</div></section>` : ""}
        ${hist.length ? `<section class="card"><div class="card-h"><h3>Historial</h3></div><div class="card-b"><div class="timeline">${hist.map((h) => `<div class="tl sys"><span class="ic">${ico("dot", 16)}</span><div><div class="t">${esc(h.accion === "insert" ? "Orden creada" : h.accion === "update" ? "Orden actualizada" : h.accion)}</div><div class="d">${fDia(h.en)} ${fHora(h.en)} · ${esc(h.autor || "sistema")}</div></div></div>`).join("")}</div></div></section>` : ""}
      </div></div>`;
    const recargar = () => { cacheBadge.t = 0; verOrden(id); };
    const iso = (v) => v ? new Date(v).toISOString() : "";
    $("#op-f").onsubmit = async (e) => {
      e.preventDefault(); const b = $("#o-save"); b.disabled = true;
      try {
        await rpc("app_operacion_guardar", { p: { id, titulo: $("#o-tit").value.trim(), inicio: iso($("#o-ini").value), fin: iso($("#o-fin").value), responsable: $("#o-resp").value, tecnico: $("#o-tec").value.trim(),
          direccion: $("#o-dir").value.trim(), cantidad: $("#o-cant").value, contacto_nombre: $("#o-cn").value.trim(), contacto_telefono: $("#o-ct").value.trim(), descripcion: $("#o-desc").value.trim(), solicitud: $("#o-sol").value.trim(), solicitud_a: $("#o-sola").value.trim() } });
        toast("Orden guardada"); recargar();
      } catch (err) { toast(err.message, true); b.disabled = false; }
    };
    $$("[data-conf]").forEach((b) => b.onclick = async () => { b.disabled = true; try { await rpc("app_operacion_confirmar", { p_id: id, p_que: b.dataset.conf, p_valor: b.dataset.v === "1" }); recargar(); } catch (err) { toast(err.message, true); b.disabled = false; } });
    $$("[data-est]").forEach((b) => b.onclick = async () => { b.disabled = true; try { await rpc("app_operacion_estado", { p_id: id, p_estado: b.dataset.est }); toast("Estado actualizado"); recargar(); } catch (err) { toast(err.message, true); b.disabled = false; } });
    const copiar = async () => { try { await navigator.clipboard.writeText(waTxt); toast("Mensaje copiado"); } catch { toast("No se pudo copiar", true); } };
    [$("#op-wa"), $("#op-wa2")].forEach((b) => b && (b.onclick = copiar));
    const marcar = async (v) => { try { await rpc("app_operacion_guardar", { p: { id, calendar_event_id: v } }); recargar(); } catch (err) { toast(err.message, true); } };
    if ($("#op-cal")) $("#op-cal").addEventListener("click", () => setTimeout(() => marcar("manual:" + new Date().toISOString()), 800));
    if ($("#op-cal-mark")) $("#op-cal-mark").onclick = () => marcar("manual:" + new Date().toISOString());
    if ($("#op-cal-off")) $("#op-cal-off").onclick = () => marcar("");
    $$("[data-imei]").forEach((i) => i.onchange = async () => { try { await rpc("app_operacion_vehiculo", { p: { id: i.dataset.imei, imei: i.value.trim() } }); toast("IMEI guardado"); } catch (err) { toast(err.message, true); } });
    $$("[data-vest]").forEach((s) => s.onchange = async () => { try { await rpc("app_operacion_vehiculo", { p: { id: s.dataset.vest, estado: s.value } }); toast("Estado del vehículo guardado"); } catch (err) { toast(err.message, true); } });
    $("#op-veh").onclick = () => modal("Agregar patente", `<div class="row"><div class="field"><label for="v-pat">Patente</label><input class="input" id="v-pat" placeholder="ABCD12"></div><div class="field"><label for="v-eq">Equipo</label><input class="input" id="v-eq" placeholder="FMC920"></div></div>
      <div class="row"><div class="field"><label for="v-ma">Marca</label><input class="input" id="v-ma"></div><div class="field"><label for="v-mo">Modelo</label><input class="input" id="v-mo"></div></div><div class="field"><label for="v-imei">IMEI</label><input class="input" id="v-imei"></div>`,
      async () => { const pat = $("#v-pat").value.trim(); if (!pat) throw new Error("Escribe la patente.");
        await rpc("app_operacion_vehiculo", { p: { tarea_id: id, patente: pat, equipo: $("#v-eq").value.trim(), marca: $("#v-ma").value.trim(), modelo: $("#v-mo").value.trim(), imei: $("#v-imei").value.trim() } }); recargar(); }, "Agregar");
  }

  /* ---------- onboarding ---------- */
  async function listaOnboarding() {
    setActive("operacion/onboarding"); cargando();
    let d; try { d = await rpc("app_operacion"); } catch (e) { return fallo(e); }
    const xs = d.onboarding || [];
    P.innerHTML = cabecera("Onboarding de clientes", "Clientes nuevos con su plan: instalación, alta en plataforma, mapping, reunión de onboarding y revisión a 30 días. Se crea solo al ganar una venta BlackGPS.") +
      (xs.length ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px">${xs.map((x) => `<a class="card" href="#/operacion/onboarding/${x.empresa_id}" style="color:inherit;text-decoration:none"><div class="card-b" style="display:grid;gap:10px">
          <b style="font-size:15px">${esc(x.empresa)}</b><div class="steps">${Array.from({ length: x.pasos }, (_, i) => `<i class="${i < x.hechos ? "done" : ""}"></i>`).join("")}</div>
          <div class="muted" style="font-size:12.5px">${x.hechos} de ${x.pasos} pasos${x.siguiente ? ` · sigue: ${esc(x.siguiente.replace(/\s·\s[^·]+$/, ""))}` : ""}</div></div></a>`).join("")}</div>`
        : `<div class="card">${empty("users", "Sin clientes en onboarding", "Cuando ganes una venta BlackGPS, su plan aparece aquí.")}</div>`);
  }
  async function verOnboarding(empresaId) {
    setActive("operacion/onboarding"); cargando();
    let d; try { d = await rpc("app_operacion"); } catch (e) { return fallo(e); }
    const una = d.ordenes.find((o) => o.empresa_id === empresaId);
    if (!una) { P.innerHTML = cabecera("Onboarding", "") + `<div class="card">${empty("users", "Sin órdenes abiertas para este cliente")}</div>`; return; }
    let o; try { o = await rpc("app_operacion_orden", { p_id: una.id }); } catch (e) { return fallo(e); }
    const plan = (o.plan || []).filter((x) => x.estado !== "cancelada");
    const hechos = plan.filter((x) => ["realizada", "verificada"].includes(x.estado)).length;
    const inst = plan.find((x) => ["instalacion", "reinstalacion"].includes(x.tipo) && !["realizada", "verificada"].includes(x.estado)) || plan.find((x) => x.tipo === "instalacion");
    let veh = [];
    if (inst) { try { veh = (await rpc("app_operacion_orden", { p_id: inst.id })).vehiculos_det || []; } catch { veh = []; } }
    const sols = plan.filter((x) => x.solicitud);
    P.innerHTML = `<div class="ficha-head"><div class="av">${esc((o.empresa || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase())}</div><div class="info"><h1>${esc(o.empresa || "Cliente")}</h1>
        <div class="facts"><span><span class="pill u" style="--c:var(--u-blackgps)">BlackGPS</span></span><span>Onboarding · ${hechos} de ${plan.length} pasos</span>${o.contacto_nombre ? `<span>Contacto: ${esc(o.contacto_nombre)}</span>` : ""}</div></div>
        <div class="actions" style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn" href="#/cliente/${empresaId}">Ficha del cliente</a></div></div>
      <section class="card"><div class="card-h"><h3>Plan de onboarding</h3></div><div class="card-b" style="display:grid;gap:14px">
        <div class="steps">${plan.map((x) => `<i class="${["realizada", "verificada"].includes(x.estado) ? "done" : ""}"></i>`).join("")}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px">${plan.map((x) => `<a class="opp" href="#/operacion/orden/${x.id}" style="gap:6px;color:inherit;text-decoration:none"><div class="opp-top">${pill(x.estado)}</div><b style="font-size:13px">${esc(OP_TIPO[x.tipo] || x.tipo)}</b><span class="muted" style="font-size:12px">${esc(x.responsable || "")} · ${esc(x.numero)}${x.inicio ? " · " + fDia(x.inicio) + " " + fHora(x.inicio) : ""}</span></a>`).join("")}</div></div></section>
      <div class="grid-main"><div class="stack">
        <section class="card"><div class="card-h"><h3>Vehículos</h3><div class="r"><span class="pill">${veh.filter((v) => v.imei).length} de ${veh.length} con IMEI</span></div></div>
          ${veh.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Patente</th><th>Vehículo</th><th>Equipo</th><th>IMEI</th><th>Estado</th></tr></thead><tbody>${veh.map((v) => `<tr><td class="name">${esc(v.patente)}</td><td>${esc([v.marca, v.modelo].filter(Boolean).join(" ") || "—")}</td><td>${esc(v.equipo || "—")}</td><td class="${v.imei ? "" : "muted"}">${esc(v.imei || "por cargar")}</td><td><span class="pill ${["instalado", "desinstalado"].includes(v.estado) ? "ok" : v.estado === "pendiente" ? "info" : "bad"}">${esc(v.estado.replace("_", " "))}</span></td></tr>`).join("")}</tbody></table></div>`
            : `<div class="card-b muted" style="font-size:13px">Sin patentes cargadas en la instalación${inst ? ` (<a href="#/operacion/orden/${inst.id}">agregar</a>)` : ""}.</div>`}</section>
      </div><div class="stack">
        <section class="card"><div class="card-h"><h3>Solicitudes abiertas</h3><div class="r"><span class="badge ${sols.length ? "bad" : ""}">${sols.length || ""}</span></div></div><div class="card-b" style="display:grid;gap:10px;font-size:13px">
          ${sols.map((x) => `<div>${esc(x.solicitud)}<div class="muted" style="font-size:12px">${esc(x.solicitud_a || "")}${x.solicitud_desde ? " · desde " + fDia(x.solicitud_desde) : ""} · ${esc(x.numero)}</div></div>`).join("") || `<span class="muted">Nada pendiente.</span>`}</div></section>
        <section class="card"><div class="card-h"><h3>Equipo</h3></div><div class="card-b"><dl class="kv">${equipo.filter((p) => !/Felipe/.test(p.nombre)).map((p) => `<dt>${esc(p.rol)}</dt><dd>${esc(p.nombre)}</dd>`).join("")}</dl></div></section>
      </div></div>`;
  }

  /* ---------- agenda ---------- */
  async function verAgenda() {
    setActive("operacion/agenda"); cargando();
    let d; try { d = await rpc("app_operacion"); } catch (e) { return fallo(e); }
    const hoy = d.hoy;
    const con = d.ordenes.filter((o) => o.inicio && !["cancelada"].includes(o.estado) && diaISO(o.inicio) >= hoy).sort((a, b) => a.inicio.localeCompare(b.inicio));
    const sin = d.ordenes.filter((o) => !o.inicio && !["realizada", "verificada", "cancelada"].includes(o.estado));
    const dias = {}; con.forEach((o) => { const k = diaISO(o.inicio); (dias[k] = dias[k] || []).push(o); });
    P.innerHTML = cabecera("Agenda de instalaciones", "Lo que viene, por día. Las instalaciones las hacen técnicos y operaciones: pueden coincidir con otras reuniones de Felipe.", `<a class="btn" href="#/operacion">${ico("left", 16)} Tablero</a>`) +
      (Object.keys(dias).length ? Object.entries(dias).map(([k, xs]) => {
        const choque = xs.length > 1 && new Set(xs.map((x) => x.inicio)).size < xs.length;
        return `<section class="card"><div class="card-h"><h3>${k === hoy ? "Hoy · " : ""}${fDia(k + "T12:00:00")}</h3><div class="r">${choque ? `<span class="pill warn">Choque de horario</span>` : ""}<span class="pill">${xs.length}</span></div></div>
          ${xs.map((o) => `<a class="lead" href="#/operacion/orden/${o.id}" style="color:inherit;text-decoration:none"><div class="clock ${o.calendar_event_id ? "" : "warn"}"><b>${fHora(o.inicio)}</b><small>${o.calendar_event_id ? "Calendar" : "sin evento"}</small></div>
            <div><div class="t">${esc(o.empresa || "")}${o.empresa ? " · " : ""}${esc(o.titulo)}</div><div class="meta"><span>${esc(o.numero)} · ${esc(OP_TIPO[o.tipo] || o.tipo)}</span><span>${esc(o.responsable || "")}</span>${o.direccion ? `<span>${esc(o.direccion)}</span>` : `<span style="color:var(--warn)">falta dirección</span>`}</div></div>
            <div class="acts">${pill(o.estado)}</div></a>`).join("")}</section>`;
      }).join("") : `<div class="card">${empty("cal", "Nada agendado", "Propón fechas desde el tablero.")}</div>`) +
      (sin.length ? `<section class="card"><div class="card-h"><h3>Sin fecha</h3><div class="r"><span class="pill warn">${sin.length}</span></div></div><div class="card-b" style="display:flex;flex-wrap:wrap;gap:6px">${sin.map((o) => `<a class="chip" href="#/operacion/orden/${o.id}">${esc(o.numero)} · ${esc((o.empresa || o.titulo).slice(0, 34))}</a>`).join("")}</div></section>` : "");
  }
};
})();
