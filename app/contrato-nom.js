/* NOM · Contrato de consignación (v1, 7-dic-2026)
 * Texto: plantilla maestra de Drive «NOM · Plantilla contrato de consignación (Core · eSignature)» (1-dic)
 * más tres cláusulas del contrato de mayo (N° 2026-4711): multa del 50% por romper la exclusividad,
 * documentación requerida y gastos notariales a cargo del Consignante (Felipe, 7-dic).
 * Diseño: el del contrato de mayo (encabezado NOM, ficha del auto en grilla, firmas al pie).
 *
 * NOMContrato.html(c, opts) recibe el contrato ya armado por la base (app_nom_contrato) y devuelve el HTML A4.
 * Los textos de condiciones (modalidad, momento del fee, días de cola, canales) vienen en c.condiciones,
 * que la base llena desde core.parametros['nom.contrato']. Nada de montos ni plazos escritos aquí.
 */
(function (root) {
  "use strict";
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clp = (n) => (n == null || n === "" ? null : "$" + Math.round(Number(n)).toLocaleString("es-CL"));
  const TZ = "America/Santiago";
  const fechaLarga = (s) => (s ? new Date(String(s).length === 10 ? s + "T12:00:00" : s).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric", timeZone: TZ }) : null);
  // Campo: valor o línea en blanco para completar a mano (y marca de faltante en la vista previa).
  const f = (v, w = 38) => (v == null || String(v).trim() === "" ? `<span class="nomc-falta" style="min-width:${w}mm"></span>` : `<b>${esc(v)}</b>`);
  const ORD = ["Primera", "Segunda", "Tercera", "Cuarta", "Quinta", "Sexta", "Séptima", "Octava", "Novena", "Décima", "Undécima", "Duodécima", "Decimotercera", "Decimocuarta", "Decimoquinta", "Decimosexta", "Decimoséptima", "Decimoctava"];

  const CSS = `
  .nomc{--k:#101111;--ink:#1a1b1b;--mut:#6b6e6d;--line:#d9dad8;--gold:#b49c5e;font-family:Lato,"Helvetica Neue",Arial,sans-serif;color:var(--ink);font-size:10pt;line-height:1.5;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .nomc *{box-sizing:border-box}
  .nomc-doc{width:210mm;min-height:297mm;background:#fff;margin:0 auto 18px;padding:16mm 17mm 14mm;box-shadow:0 4px 24px rgba(0,0,0,.12)}
  .nomc-head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid var(--k);padding-bottom:4mm}
  .nomc-marca{display:flex;align-items:baseline;gap:4mm}
  .nomc-marca small{color:var(--mut);font-weight:700;font-size:8pt;letter-spacing:.12em}
  .nomc-marca b{font-family:"Times New Roman","Liberation Serif",Georgia,serif;font-size:17pt}
  .nomc-marca span{display:block;color:var(--mut);font-size:7.4pt;letter-spacing:.08em;text-transform:uppercase}
  .nomc-folio{text-align:right;font-size:8.4pt;color:#3c3f3e;line-height:1.5}
  .nomc-folio .k{letter-spacing:.06em;text-transform:uppercase}
  .nomc-t{font-family:"Times New Roman","Liberation Serif",Georgia,serif;text-align:center;font-size:15pt;font-weight:700;letter-spacing:.02em;margin:9mm 0 1mm;text-transform:uppercase}
  .nomc-lema{text-align:center;color:var(--mut);font-size:8.4pt;margin:0 0 6mm}
  .nomc-borr{border:1px dashed var(--gold);color:#7a6a3c;background:#fbf8f0;font-size:8pt;padding:2mm 3mm;margin:0 0 5mm;border-radius:1.5mm}
  .nomc-h{font-weight:700;font-size:7.8pt;letter-spacing:.1em;text-transform:uppercase;color:#3c3f3e;border-bottom:1px solid var(--line);padding-bottom:1.6mm;margin:6mm 0 3mm}
  .nomc p{margin:0 0 2.6mm;text-align:justify}
  .nomc ul{margin:0 0 2.6mm 5mm;padding:0}
  .nomc li{margin:0 0 1mm}
  .nomc-ficha{display:grid;grid-template-columns:repeat(3,1fr);gap:3.4mm 6mm;padding:2mm 6mm 1mm}
  .nomc-ficha span{display:block;color:var(--mut);font-size:7pt;letter-spacing:.06em;text-transform:uppercase}
  .nomc-ficha b{font-size:10.4pt}
  .nomc-ficha .w{grid-column:span 3}
  .nomc-cl{break-inside:avoid}
  .nomc-falta{display:inline-block;border-bottom:1px solid #9a9c9b;height:1.1em;vertical-align:baseline;background:rgba(255,214,102,.25)}
  .nomc-firmas{display:grid;grid-template-columns:1fr 1fr;gap:16mm;margin-top:22mm;break-inside:avoid}
  .nomc-firmas div{border-top:1.4px solid var(--k);padding-top:2.4mm;text-align:center;font-size:8.6pt;line-height:1.45}
  .nomc-firmas small{color:var(--mut);font-size:7.6pt}
  .nomc-anexo{break-before:page;margin-top:0}
  .nomc-tabla{width:100%;border-collapse:collapse;font-size:9pt}
  .nomc-tabla td{border-bottom:1px solid var(--line);padding:2mm 1mm;vertical-align:top}
  .nomc-tabla td:first-child{color:var(--mut);width:42mm;font-size:8pt;text-transform:uppercase;letter-spacing:.04em}
  .nomc-foot{display:flex;justify-content:space-between;border-top:1px solid var(--line);margin-top:10mm;padding-top:2.4mm;font-size:7pt;color:#4b4e4d;letter-spacing:.04em}
  .nomc-foot span:last-child{text-transform:uppercase}
  @media screen and (max-width:820px){.nomc-doc{zoom:.46}}
  @page{size:A4;margin:14mm 0 12mm}
  @media print{.nomc-doc{box-shadow:none;margin:0;padding-top:2mm;min-height:0}.nomc-falta{background:none}.nomc-borr{display:none}}
  `;

  function html(c, opts = {}) {
    const k = c.consignante || {};
    const v = c.vehiculo || {};
    const n = c.nom || {};
    const cond = c.condiciones || {};
    const firma = fechaLarga(c.fecha_firma);
    const vence = fechaLarga(c.fecha_vencimiento);
    const ciudad = esc(n.ciudad || "Colina");
    let i = 0;
    const cl = (titulo, cuerpo) => `<div class="nomc-cl"><p><b>${ORD[i++]} · ${esc(titulo)}.</b> ${cuerpo}</p></div>`;
    const clLista = (titulo, intro, items) => `<div class="nomc-cl"><p><b>${ORD[i++]} · ${esc(titulo)}.</b>${intro ? " " + intro : ""}</p><ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul></div>`;
    const limit = v.limitaciones ? esc(v.limitaciones) : "ninguna";
    const ficha = [
      ["Marca", v.marca], ["Modelo", [v.modelo, v.version].filter(Boolean).join(" ")], ["Año", v.anio],
      ["Color", v.color], ["Kilometraje", v.km != null && v.km !== "" ? Number(v.km).toLocaleString("es-CL") + " km" : null], ["Patente", v.patente],
    ].map(([a, b]) => `<div><span>${a}</span>${f(b, 30)}</div>`).join("") + `<div class="w"><span>N° de motor / VIN</span>${f(v.vin, 60)}</div>`;

    const cuerpo = [
      cl("Objeto", `El Consignante encarga a NOM la venta del vehículo de la cláusula segunda, y NOM actúa como mandatario comercial e intermediario. NOM no adquiere el vehículo. La transferencia se hace directamente del Consignante al comprador.`),
      cl("Vehículo", `El vehículo es el individualizado en la ficha de este contrato, con ${f(v.km != null && v.km !== "" ? Number(v.km).toLocaleString("es-CL") : null, 18)} km al momento de la inspección. El Consignante declara ser su único dueño inscrito, o actuar con poder suficiente, y que el vehículo no tiene prendas, embargos, prohibiciones ni otras limitaciones de dominio, salvo: ${limit}. El estado del vehículo consta en el informe de inspección folio ${f(c.folio_inspeccion, 26)}, que se adjunta como anexo.`),
      cl("Modalidad", esc(cond.modalidad || "")),
      cl("Precio", `Las partes fijan un precio de publicación de ${f(clp(c.precio_publicacion), 26)} y un precio mínimo de venta de ${f(clp(c.precio_minimo), 26)}. NOM no puede aceptar ofertas bajo el precio mínimo sin autorización escrita del Consignante; sirve un mensaje de WhatsApp desde el teléfono registrado. Toda oferta bajo el precio mínimo se informa al Consignante de inmediato. Cualquier cambio de precio se acuerda por escrito.${c.folio_tasacion ? ` La tasación folio <b>${esc(c.folio_tasacion)}</b> es una referencia de mercado y no garantiza el precio ni el plazo de venta.` : ""}`),
      cl("Comisión", `Si el vehículo se vende, NOM cobra una comisión, IVA incluido, calculada sobre el precio de venta efectivo: ${esc(cond.comision_texto || "")} Para este vehículo, al precio de publicación, la comisión sería de ${f(clp(c.comision_estimada), 24)}. La comisión se calcula sobre el precio de venta final y se paga al cierre, contra la factura de NOM.`),
      cl("Fee de entrada", `El Consignante paga a NOM ${f(clp(c.fee_monto), 20)}, IVA incluido, ${esc(cond.fee_momento || "")}. El fee cubre la inspección, las fotografías y la preparación de la publicación. No se devuelve. Si el vehículo se vende durante la vigencia del contrato, se descuenta de la comisión.`),
      cl("Exclusividad y plazo", `El contrato dura ${esc(c.plazo_dias)} días corridos desde la firma, con exclusividad para NOM, y vence el ${f(vence, 34)}. Si nadie avisa por escrito su término con ${esc(cond.aviso_dias)} días de anticipación, se renueva por períodos iguales. Al vencimiento, el Consignante puede retirar el vehículo sin costo. Durante la exclusividad, el Consignante no puede publicar ni ofrecer el vehículo por otro canal, corredor, portal o intermediario sin autorización escrita de NOM; si lo hace, NOM puede cobrar el ${esc(cond.multa_exclusividad_pct)}% de la comisión pactada como compensación por los gastos incurridos. Si el Consignante vende directamente a un comprador presentado por NOM, dentro de la vigencia o hasta ${esc(cond.dias_cola)} días después de terminada, igual debe la comisión.`),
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
      cl("Término anticipado", `Si el Consignante retira el vehículo o pone término al contrato antes del vencimiento, sin causa imputable a NOM, se aplica la compensación de la cláusula séptima. NOM puede terminar el contrato si la información entregada no es veraz o si aparece una limitación de dominio.`),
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

    return `<style>${CSS}</style><div class="nomc"><article class="nomc-doc">
      <header class="nomc-head">
        <div class="nomc-marca"><small>NOM</small><div><b>Nor-Oriente Motors</b><span>${esc(n.razon_social)}</span></div></div>
        <div class="nomc-folio"><div class="k">Contrato de consignación</div><div>N° ${f(c.folio, 24)}</div><div>${f(firma, 30)}</div></div>
      </header>
      <h1 class="nomc-t">Contrato de consignación vehicular</h1>
      <p class="nomc-lema">Nor-Oriente Motors · «Más confianza. Mejor decisión.»</p>
      ${borrador}
      <div class="nomc-h">Comparecientes</div>
      <p>En ${ciudad}, a ${f(firma, 30)}, comparecen:</p>
      <p><b>NOM:</b> ${esc(n.razon_social)}, RUT ${esc(n.rut)}, nombre de fantasía «Nor-Oriente Motors» o «NOM», representada por don ${esc(n.representante)}, cédula de identidad ${esc(n.rut_representante)}, ambos con domicilio en ${esc(n.domicilio)}. En adelante, <b>«NOM»</b>.</p>
      <p><b>El Consignante:</b> ${f(k.nombre, 50)}, cédula de identidad ${f(k.rut, 26)}, con domicilio en ${f(k.domicilio, 50)}, comuna de ${f(k.comuna, 26)}, teléfono ${f(k.telefono, 28)} y correo ${f(k.email, 40)}. En adelante, <b>«el Consignante»</b>.</p>
      <p>Los comparecientes son mayores de edad y acuerdan el siguiente contrato de consignación para la venta de un vehículo.</p>
      <div class="nomc-h">Individualización del vehículo</div>
      <div class="nomc-ficha">${ficha}</div>
      <div class="nomc-h">Cláusulas</div>
      ${cuerpo}
      <p style="margin-top:6mm;font-size:8.6pt;color:#3c3f3e">Las partes declaran haber leído íntegramente el presente contrato, estar de acuerdo con su contenido y firmarlo en señal de conformidad.</p>
      <div class="nomc-firmas">
        <div><b>${f(k.nombre, 40)}</b><br>RUT: ${f(k.rut, 22)}<br><small>El Consignante</small></div>
        <div><b>${esc(n.representante)}</b><br>RUT: ${esc(n.rut_representante)}<br><small>p.p. ${esc(n.razon_social)}<br>RUT ${esc(n.rut)}</small></div>
      </div>
      <div class="nomc-h nomc-anexo">Anexo · Acta de estado y entrega</div>
      <table class="nomc-tabla">${anexo}</table>
      <footer class="nomc-foot"><span>Nor-Oriente Motors · ${esc(n.razon_social)}</span><span>Más confianza. Mejor decisión.</span></footer>
    </article></div>`;
  }

  const api = { html, CSS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NOMContrato = api;
})(typeof window !== "undefined" ? window : globalThis);
