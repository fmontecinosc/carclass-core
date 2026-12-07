/* NOM · Contrato de consignación (v1, 7-dic-2026)
 * Texto: plantilla maestra de Drive «NOM · Plantilla contrato de consignación (Core · eSignature)» (1-dic)
 * más dos cláusulas del contrato de mayo (N° 2026-4711): documentación requerida y gastos notariales a cargo
 * del Consignante (Felipe, 7-dic). Sin multa por romper la exclusividad (Felipe 7-dic: muy leonina).
 * Diseño: el del contrato de mayo (encabezado NOM, ficha del auto en grilla, firmas al pie).
 *
 * NOMContrato.html(c, opts) recibe el contrato ya armado por la base (app_nom_contrato) y devuelve el HTML A4.
 * Los textos de condiciones (modalidad, momento del fee, días de cola, canales) vienen en c.condiciones,
 * que la base llena desde core.parametros['nom.contrato']. Nada de montos ni plazos escritos aquí.
 */
(function (root) {
  "use strict";
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const rut = (r) => { const x = String(r ?? "").toUpperCase().replace(/[^0-9K]/g, ""); if (x.length < 2) return r || null; return x.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "-" + x.slice(-1); };
  const clp = (n) => (n == null || n === "" ? null : "$" + Math.round(Number(n)).toLocaleString("es-CL"));
  const TZ = "America/Santiago";
  const fechaLarga = (s) => (s ? new Date(String(s).length === 10 ? s + "T12:00:00" : s).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric", timeZone: TZ }) : null);
  // Campo: valor o línea en blanco para completar a mano (y marca de faltante en la vista previa).
  const f = (v, w = 38) => (v == null || String(v).trim() === "" ? `<span class="nomc-falta" style="min-width:${w}mm"></span>` : `<b>${esc(v)}</b>`);
  const ORD = ["Primera", "Segunda", "Tercera", "Cuarta", "Quinta", "Sexta", "Séptima", "Octava", "Novena", "Décima", "Undécima", "Duodécima", "Decimotercera", "Decimocuarta", "Decimoquinta", "Decimosexta", "Decimoséptima", "Decimoctava"];

  const FONTS = (base = "") => [400, 700, 900].map((w) => `@font-face{font-family:Lato;font-style:normal;font-weight:${w};font-display:swap;src:url(${base}fonts/lato-latin-${w}-normal.woff2) format("woff2")}`).join("");
  // Identidad del informe de tasación NOM (informe-tasacion.js): banda negra con logo y folio, sobretítulo
  // champagne, títulos serif, ficha en grilla, tarjetas grises y pie en versalitas.
  const CSS = `
  .nomc{--k:#101111;--ink:#1a1b1b;--mut:#6b6e6d;--line:#e3e4e2;--card:#f6f7f6;--gold:#b49c5e;--green:#154a3a;
    font-family:Lato,"Helvetica Neue",Arial,sans-serif;color:var(--ink);font-size:9.6pt;line-height:1.5;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .nomc *{box-sizing:border-box}
  .nomc-doc{width:210mm;min-height:297mm;background:#fff;margin:0 auto 18px;box-shadow:0 4px 24px rgba(0,0,0,.12);padding-bottom:10mm}
  .nomc-band{background:var(--k);height:25mm;display:flex;align-items:center;justify-content:space-between;padding:0 11mm 0 11.5mm}
  .nomc-band img{height:15mm;width:auto;display:block}
  .nomc-band .lg-ph{color:#fff;font-weight:900;letter-spacing:.14em;font-size:13pt}
  .nomc-folio{text-align:right;color:#fff;font-size:8.2pt;letter-spacing:.04em;line-height:1.7}
  .nomc-folio small{display:block;color:#9a9c9b;font-size:7.6pt;letter-spacing:.06em}
  .nomc-body{padding:9.5mm 15mm 0 15mm}
  .nomc-over{color:var(--gold);font-weight:700;font-size:8pt;letter-spacing:.06em;text-transform:uppercase;margin:0 0 3.5mm}
  .nomc-t1{font-family:"Times New Roman","Liberation Serif",Georgia,serif;font-weight:400;font-size:25.5pt;line-height:1.08;margin:0}
  .nomc-t2{font-family:"Times New Roman","Liberation Serif",Georgia,serif;font-size:15.5pt;font-weight:400;line-height:1.2;margin:.6mm 0 1.8mm}
  .nomc-sub{color:var(--mut);font-size:8.2pt;margin:0}
  .nomc-h{font-weight:700;font-size:8.4pt;letter-spacing:.03em;text-transform:uppercase;margin:6mm 0 2.6mm;padding-bottom:2.2mm;border-bottom:1px solid var(--line);break-after:avoid}
  .nomc-ficha{display:grid;grid-template-columns:1fr 1fr;column-gap:12mm}
  .nomc-ficha div{padding:3.2mm 0 2.4mm;border-bottom:1px solid var(--line)}
  .nomc-ficha span{display:block;color:var(--mut);font-size:7.2pt;letter-spacing:.04em;text-transform:uppercase;margin-bottom:1mm}
  .nomc-ficha b{font-size:10pt}
  .nomc-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin-top:4mm;break-inside:avoid}
  .nomc-card{background:var(--card);border:1px solid var(--line);border-radius:2mm;padding:3.4mm 4mm 4mm}
  .nomc-card span{display:block;color:var(--mut);font-size:7pt;letter-spacing:.04em;text-transform:uppercase;margin-bottom:2.2mm}
  .nomc-card b{font-size:13pt;font-weight:700;letter-spacing:-.01em}
  .nomc-card.g span{color:var(--gold)}
  .nomc-partes{display:grid;grid-template-columns:1fr 1fr;gap:3mm;break-inside:avoid}
  .nomc-parte{border:1.2px solid var(--k);border-radius:2.4mm;padding:3.6mm 4.5mm}
  .nomc-parte .k{color:var(--gold);font-size:7.4pt;letter-spacing:.05em;text-transform:uppercase;font-weight:700;margin-bottom:1.4mm}
  .nomc-parte p{margin:0;font-size:8.8pt;text-align:left}
  .nomc p{margin:0 0 2.4mm;text-align:justify}
  .nomc ul{margin:0 0 2.4mm 5mm;padding:0}
  .nomc li{margin:0 0 .8mm}
  .nomc-cl{break-inside:avoid}
  .nomc-cl .n{color:var(--gold);font-weight:700;letter-spacing:.04em;text-transform:uppercase;font-size:8pt}
  .nomc-falta{display:inline-block;border-bottom:1px solid #9a9c9b;height:1.1em;vertical-align:baseline;background:rgba(255,214,102,.3)}
  .nomc-borr{margin:0 0 4mm;border:1px solid #d8c79a;background:#fbf7ec;color:#6d5413;border-radius:2mm;padding:2.6mm 4mm;font-size:8pt}
  .nomc-firmas{display:grid;grid-template-columns:1fr 1fr;gap:16mm;margin-top:20mm;break-inside:avoid}
  .nomc-firmas div{border-top:1.4px solid var(--k);padding-top:2.4mm;text-align:center;font-size:8.6pt;line-height:1.45}
  .nomc-firmas small{color:var(--mut);font-size:7.4pt;letter-spacing:.04em;text-transform:uppercase}
  .nomc-anexo,.nomc-clausulas{break-before:page}
  @media print{.nomc-clausulas{margin-top:0}}
  .nomc-tabla{width:100%;border-collapse:collapse;font-size:9pt}
  .nomc-tabla td{border-bottom:1px solid var(--line);padding:2.6mm 1mm;vertical-align:top}
  .nomc-tabla td:first-child{color:var(--mut);width:42mm;font-size:7.4pt;text-transform:uppercase;letter-spacing:.04em}
  .nomc-foot{margin:10mm 15mm 0;padding:3.2mm 0 0;border-top:1px solid var(--line);display:flex;justify-content:space-between;font-size:7pt;color:#4b4e4d;letter-spacing:.04em;text-transform:uppercase}
  .nomc-foot b{color:var(--ink)}
  @media screen and (max-width:820px){.nomc-doc{zoom:.46}}
  @page{size:A4;margin:14mm 0 14mm}
  @page:first{margin-top:0}
  @media print{.nomc-doc{box-shadow:none;margin:0;min-height:0;padding-bottom:0}.nomc-falta{background:none}.nomc-borr{display:none}}
  `;

  function html(c, opts = {}) {
    const k = { ...(c.consignante || {}) }; if (k.rut) k.rut = rut(k.rut);
    const v = c.vehiculo || {};
    const n = c.nom || {};
    const cond = c.condiciones || {};
    const firma = fechaLarga(c.fecha_firma);
    const vence = fechaLarga(c.fecha_vencimiento);
    const ciudad = esc(n.ciudad || "Colina");
    let i = 0;
    const cl = (titulo, cuerpo) => `<div class="nomc-cl"><p><span class="n">${ORD[i++]}</span> · <b>${esc(titulo)}.</b> ${cuerpo}</p></div>`;
    const clLista = (titulo, intro, items) => `<div class="nomc-cl"><p><span class="n">${ORD[i++]}</span> · <b>${esc(titulo)}.</b>${intro ? " " + intro : ""}</p><ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul></div>`;
    const limit = v.limitaciones ? esc(v.limitaciones) : "ninguna";
    const ficha = [
      ["Marca / modelo", [v.marca, v.modelo].filter(Boolean).join(" · ")], ["Versión", v.version],
      ["Año / color", [v.anio, v.color].filter(Boolean).join(" · ")], ["Kilometraje", v.km != null && v.km !== "" ? Number(v.km).toLocaleString("es-CL") + " km" : null],
      ["Patente", v.patente], ["N° de motor / VIN", v.vin],
    ].map(([a, b]) => `<div><span>${a}</span>${f(b, 40)}</div>`).join("");

    const cuerpo = [
      cl("Objeto", `El Consignante encarga a NOM la venta del vehículo de la cláusula segunda, y NOM actúa como mandatario comercial e intermediario. NOM no adquiere el vehículo. La transferencia se hace directamente del Consignante al comprador.`),
      cl("Vehículo", `El vehículo es el individualizado en la ficha de este contrato, con ${f(v.km != null && v.km !== "" ? Number(v.km).toLocaleString("es-CL") : null, 18)} km al momento de la inspección. El Consignante declara ser su único dueño inscrito, o actuar con poder suficiente, y que el vehículo no tiene prendas, embargos, prohibiciones ni otras limitaciones de dominio, salvo: ${limit}. El estado del vehículo consta en el informe de inspección folio ${f(c.folio_inspeccion, 26)}, que se adjunta como anexo.`),
      cl("Modalidad", esc(cond.modalidad || "")),
      cl("Precio", `Las partes fijan un precio de publicación de ${f(clp(c.precio_publicacion), 26)} y un precio mínimo de venta de ${f(clp(c.precio_minimo), 26)}. NOM no puede aceptar ofertas bajo el precio mínimo sin autorización escrita del Consignante; sirve un mensaje de WhatsApp desde el teléfono registrado. Toda oferta bajo el precio mínimo se informa al Consignante de inmediato. Cualquier cambio de precio se acuerda por escrito.${c.folio_tasacion ? ` La tasación folio <b>${esc(c.folio_tasacion)}</b> es una referencia de mercado y no garantiza el precio ni el plazo de venta.` : ""}`),
      cl("Comisión", `Si el vehículo se vende, NOM cobra una comisión, IVA incluido, calculada sobre el precio de venta efectivo: ${esc(cond.comision_texto || "")} Para este vehículo, al precio de publicación, la comisión sería de ${f(clp(c.comision_estimada), 24)}. La comisión se calcula sobre el precio de venta final y se paga al cierre, contra la factura de NOM.`),
      cl("Fee de entrada", `El Consignante paga a NOM ${f(clp(c.fee_monto), 20)}, IVA incluido, ${esc(cond.fee_momento || "")}. El fee cubre la inspección, las fotografías y la preparación de la publicación. No se devuelve. Si el vehículo se vende durante la vigencia del contrato, se descuenta de la comisión.`),
      cl("Exclusividad y plazo", `El contrato dura ${esc(c.plazo_dias)} días corridos desde la firma, con exclusividad para NOM, y vence el ${f(vence, 34)}. Si nadie avisa por escrito su término con ${esc(cond.aviso_dias)} días de anticipación, se renueva por períodos iguales. Al vencimiento, el Consignante puede retirar el vehículo sin costo. Durante la exclusividad, el Consignante no puede publicar ni ofrecer el vehículo por otro canal, corredor, portal o intermediario sin autorización escrita de NOM. Si el Consignante vende directamente a un comprador presentado por NOM, dentro de la vigencia o hasta ${esc(cond.dias_cola)} días después de terminada, igual debe la comisión.`),
      clLista("Obligaciones de NOM", "", [
        `Publicar el vehículo en los canales acordados: ${esc(cond.canales || "")}.`,
        "Filtrar a los interesados y coordinar las visitas.",
        "Informar al Consignante de las consultas, visitas y ofertas, al menos una vez por semana.",
        "Presentar todas las ofertas recibidas.",
        "Verificar el medio de pago del comprador antes de entregar el vehículo o firmar la transferencia.",
      ]),
      clLista("Obligaciones del Consignante", "", [
        "Entregar información veraz sobre el vehículo: siniestros, reparaciones, mantenciones y multas.",
        "Mantener al día el permiso de circulación, la revisión técnica y el SOAP.",
        "Presentar el vehículo a la inspección lavado por fuera, limpio por dentro y sin objetos personales, en condiciones de ser fotografiado para la publicación. Si no llega así, NOM puede reagendar las fotos o cotizar la preparación según la cláusula duodécima.",
        "Firmar la transferencia cuando se concrete una venta dentro de las condiciones pactadas.",
        "Avisar de inmediato cualquier cambio en el estado del vehículo, su kilometraje o su situación legal.",
      ]),
      cl("Documentación", `Al firmar este contrato, el Consignante entrega a NOM copia de su cédula de identidad vigente, el padrón del vehículo, la revisión técnica y el SOAP vigentes, y declara que el vehículo no registra prendas, multas ni gravámenes pendientes, salvo los indicados en la cláusula segunda. NOM puede verificar esa información en el Registro Civil y el SII.`),
      cl("Venta y liquidación", `El comprador paga directamente al Consignante, o a NOM por mandato expreso. En ese segundo caso, NOM entrega al Consignante el precio menos la comisión y el saldo del fee, dentro de 3 días hábiles contados desde que los fondos estén disponibles, por transferencia a la cuenta que el Consignante designe. La transferencia de dominio se hace ante notario o por el procedimiento electrónico del Registro Civil. Los gastos notariales y de transferencia son de cargo del Consignante, salvo que acuerde otra cosa con el comprador. Los pagos a NOM (fee de entrada y comisión) se hacen por transferencia a la cuenta de ${esc(n.razon_social)}, RUT ${esc(n.rut)}, cuyos datos NOM informa por escrito.`),
      cl("Gastos de preparación", `Los gastos de preparación adicionales, como lavado de detalle o reparaciones menores, solo se hacen con aprobación escrita del Consignante y con un presupuesto previo. Los paga el Consignante, o se descuentan de la liquidación.`),
      cl("Término anticipado", `El Consignante puede poner término al contrato antes del vencimiento avisando por escrito. En ese caso el fee de entrada no se devuelve y se mantiene lo dispuesto en la cláusula séptima para las ventas a compradores presentados por NOM. NOM puede terminar el contrato si la información entregada no es veraz o si aparece una limitación de dominio.`),
      cl("Responsabilidad", `NOM no responde de los vicios ocultos del vehículo, que el Consignante garantiza ante el comprador conforme a la ley. Mientras el vehículo esté en manos del Consignante, el seguro y los riesgos son suyos. Si el vehículo queda en custodia de NOM para exhibición o entrega, NOM responde por los daños causados durante esa custodia.`),
      cl("Datos personales", `El Consignante autoriza a NOM a tratar sus datos solo para gestionar esta consignación, conforme a la Ley 19.628 y sus modificaciones. También autoriza la publicación de fotos del vehículo, sin mostrar la patente ni documentos. Puede pedir que se eliminen sus datos al terminar la relación comercial.`),
      cl("Comunicaciones y firma electrónica", `Las comunicaciones se hacen al teléfono y al correo indicados en la comparecencia. Las partes firman este contrato electrónicamente mediante la firma electrónica de Google Workspace, enviada al correo del Consignante, y aceptan que esa firma tiene el mismo valor que la firma manuscrita conforme a la Ley 19.799. Hace fe el registro de auditoría que emite la plataforma: fecha, hora, correo y datos ingresados por quien firma.`),
      cl("Domicilio", `Para todos los efectos legales, las partes fijan domicilio en la comuna de ${ciudad} y se someten a sus tribunales.`),
    ].join("");

    const anexo = [
      ["Inspección", c.folio_inspeccion ? `Folio ${esc(c.folio_inspeccion)}${c.resultado_inspeccion ? ", resultado " + esc(c.resultado_inspeccion) : ""}` : ""],
      ["Kilometraje", v.km != null && v.km !== "" ? Number(v.km).toLocaleString("es-CL") + " km" : ""],
      ["Llaves entregadas", esc(c.llaves || "")],
      ["Documentos", "Padrón, permiso de circulación, revisión técnica, SOAP" + (c.documentos ? ": " + esc(c.documentos) : "")],
      ["Observaciones", esc(c.observaciones || "")],
    ].map(([a, b]) => `<tr><td>${a}</td><td>${b || '<span class="nomc-falta" style="min-width:60mm"></span>'}</td></tr>`).join("");

    const borrador = c.estado && c.estado !== "firmado" && !opts.sinAviso
      ? `<div class="nomc-borr">Borrador · ${c.faltantes && c.faltantes.length ? "Falta: " + c.faltantes.map(esc).join(", ") + ". " : ""}Este aviso no se imprime.</div>` : "";

    const logo = opts.logo ? `<img src="${esc(opts.logo)}" alt="NOM · Nor-Oriente Motors">` : `<span class="lg-ph">NOM</span>`;
    const autoTitulo = [v.marca, v.modelo, v.version, v.anio].filter(Boolean).map(esc).join(" ");
    const card = (k2, val, g) => `<div class="nomc-card${g ? " g" : ""}"><span>${k2}</span>${f(val, 24)}</div>`;
    return `<style>${opts.fonts !== false ? FONTS(opts.base || "") : ""}${CSS}</style><div class="nomc"><article class="nomc-doc">
      <header class="nomc-band">${logo}<div class="nomc-folio">${c.folio ? esc(c.folio) : "N° por asignar"}<small>CONTRATO DE CONSIGNACIÓN</small></div></header>
      <div class="nomc-body">
      ${borrador}
      <p class="nomc-over">Nor-Oriente Motors · Contrato de consignación</p>
      <h1 class="nomc-t1">Contrato de consignación</h1>
      <h2 class="nomc-t2">${autoTitulo || f(null, 60)}</h2>
      <p class="nomc-sub">${ciudad} &nbsp;·&nbsp; ${firma ? esc(firma) : "fecha de firma por definir"} &nbsp;·&nbsp; Exclusividad ${esc(c.plazo_dias)} días</p>
      <div class="nomc-h">Comparecientes</div>
      <p>En ${ciudad}, a ${f(firma, 30)}, comparecen:</p>
      <div class="nomc-partes">
        <div class="nomc-parte"><div class="k">NOM</div><p><b>${esc(n.razon_social)}</b>, RUT ${esc(n.rut)}, nombre de fantasía «Nor-Oriente Motors», representada por don ${esc(n.representante)}, cédula de identidad ${esc(n.rut_representante)}, ambos con domicilio en ${esc(n.domicilio)}.</p></div>
        <div class="nomc-parte"><div class="k">El Consignante</div><p>${f(k.nombre, 50)}, cédula de identidad ${f(k.rut, 26)}, con domicilio en ${f(k.domicilio, 40)}, comuna de ${f(k.comuna, 26)}, teléfono ${f(k.telefono, 28)} y correo ${f(k.email, 40)}.</p></div>
      </div>
      <p style="margin-top:3mm">Los comparecientes son mayores de edad y acuerdan el siguiente contrato de consignación para la venta del vehículo que se individualiza.</p>
      <div class="nomc-h">Antecedentes del vehículo</div>
      <div class="nomc-ficha">${ficha}</div>
      <div class="nomc-grid" style="margin-top:5mm">
        ${card("Precio de publicación", clp(c.precio_publicacion), true)}
        ${card("Precio mínimo de venta", clp(c.precio_minimo))}
        ${card("Comisión estimada", clp(c.comision_estimada))}
        ${card("Vigencia hasta", vence)}
      </div>
      <div class="nomc-h nomc-clausulas">Cláusulas</div>
      ${cuerpo}
      <p style="margin-top:6mm;font-size:8.6pt;color:#3c3f3e">Las partes declaran haber leído íntegramente el presente contrato, estar de acuerdo con su contenido y firmarlo en señal de conformidad.</p>
      <div class="nomc-firmas">
        <div><b>${f(k.nombre, 40)}</b><br>RUT: ${f(k.rut, 22)}<br><small>El Consignante</small></div>
        <div><b>${esc(n.representante)}</b><br>RUT: ${esc(n.rut_representante)}<br><small>p.p. ${esc(n.razon_social)}<br>RUT ${esc(n.rut)}</small></div>
      </div>
      <div class="nomc-h nomc-anexo">Anexo · Acta de estado y entrega</div>
      <table class="nomc-tabla">${anexo}</table>
      </div>
      <footer class="nomc-foot"><span><b>NOM</b> | Nor-Oriente Motors &nbsp;·&nbsp; ${esc(n.razon_social)}</span><span>Más confianza. Mejor decisión.</span></footer>
    </article></div>`;
  }

  const api = { html, CSS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NOMContrato = api;
})(typeof window !== "undefined" ? window : globalThis);
