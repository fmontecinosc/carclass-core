// Documentos que el asesor envía por WhatsApp: cotización de PPF por modelo (precios públicos de la planilla de
// Hiendcar en las dos calidades, sin columnas dealer ni costos) y cotización Carclass general.
// Estética de la marca Carclass, la misma del cotizador de Netlify (herramientas/cotizador-carclass): banda negra de
// 36 mm con los servicios en versalitas a la izquierda, logo blanco al centro y título y datos a la derecha; tabla con
// encabezados negros; totales en cajas gris/negro; pie con contacto y condiciones en mayúsculas.
// El PDF se arma con pdf-lib y se guarda en el bucket público «documentos» con una ruta no adivinable.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

const NEGRO = rgb(0, 0, 0);
const TINTA = rgb(0.1, 0.1, 0.1);
const GRIS_OSC = rgb(0.29, 0.29, 0.29);   // #4a4a4a
const GRIS = rgb(0.47, 0.47, 0.47);
const GRIS_CLARO = rgb(0.74, 0.74, 0.74); // #bdbdbd
const LINEA = rgb(0.88, 0.88, 0.88);
const FONDO = rgb(0.957, 0.957, 0.957);   // #f4f4f4
const BLANCO = rgb(1, 1, 1);
const DORADO = rgb(0.639, 0.494, 0.173);  // #A37E2C
const LOGO_BLANCO = "https://app.carclass.cl/img/logo-blanco.png";

const A4: [number, number] = [595.28, 841.89];
const MM = 2.8346;
const M = 14 * MM; // margen lateral del cotizador (14 mm)

export interface FilaPpf { nombre: string; detalle: string; gloss: number | null; ultimate: number | null }
export interface PaquetePpf { nombre: string; detalle: string; precio: number }
export interface DatosPpf {
  numero: string;
  fecha: string;          // «21 de noviembre de 2026»
  vigencia: string;       // «28 de noviembre de 2026»
  cliente: string | null;
  vehiculo: string;       // como lo escribió el cliente o el modelo de la planilla
  filas: FilaPpf[];
  paquetes: PaquetePpf[];
  estimado: boolean;      // sin planilla del modelo: valores referenciales «desde»
}

const clp = (n: number) => "$" + Math.round(n).toLocaleString("es-CL").replace(/,/g, ".");

// pdf-lib con fuentes estándar solo dibuja WinAnsi: se reemplazan los caracteres que no existen ahí
const limpiar = (t: string) => t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x20-\x7E -ÿ·—–•]/g, "");

function partir(texto: string, font: PDFFont, size: number, ancho: number): string[] {
  const out: string[] = [];
  for (const parrafo of limpiar(texto).split("\n")) {
    let linea = "";
    for (const w of parrafo.split(" ")) {
      const prueba = linea ? `${linea} ${w}` : w;
      if (font.widthOfTextAtSize(prueba, size) <= ancho) linea = prueba;
      else { if (linea) out.push(linea); linea = w; }
    }
    out.push(linea);
  }
  return out;
}

const cacheImg = new Map<string, Uint8Array>();
async function bajar(url: string): Promise<Uint8Array | null> {
  if (cacheImg.has(url)) return cacheImg.get(url)!;
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    cacheImg.set(url, b);
    return b;
  } catch { return null; }
}

// Contexto de dibujo de una página Carclass
interface Lienzo {
  doc: PDFDocument; page: PDFPage; reg: PDFFont; neg: PDFFont; W: number;
  txt: (t: string, x: number, y: number, size: number, font?: PDFFont, color?: ReturnType<typeof rgb>) => void;
  der: (t: string, xDer: number, y: number, size: number, font?: PDFFont, color?: ReturnType<typeof rgb>) => void;
}

// Banda negra superior como el cotizador: servicios | logo | título y datos. Devuelve la y bajo la banda.
async function lienzoCarclass(titulo: string, servicios: string[], campos: [string, string][], tituloDoc: string): Promise<{ lz: Lienzo; y: number }> {
  const doc = await PDFDocument.create();
  doc.setTitle(tituloDoc);
  doc.setAuthor("Carclass");
  const page = doc.addPage(A4);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const neg = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = A4[0] - 2 * M;
  const txt: Lienzo["txt"] = (t, x, y, size, font = reg, color = TINTA) => page.drawText(limpiar(t), { x, y, size, font, color });
  const der: Lienzo["der"] = (t, xDer, y, size, font = reg, color = TINTA) =>
    txt(t, xDer - font.widthOfTextAtSize(limpiar(t), size), y, size, font, color);
  const lz: Lienzo = { doc, page, reg, neg, W, txt, der };

  const alto = 36 * MM, top = A4[1];
  page.drawRectangle({ x: 0, y: top - alto, width: A4[0], height: alto, color: NEGRO });
  const cy = top - alto / 2;

  // Izquierda: hasta 4 servicios en versalitas
  const sv = servicios.slice(0, 4).map((s) => s.toUpperCase());
  const lh = 15;
  sv.forEach((s, i) => txt(s, M, cy + ((sv.length - 1) / 2 - i) * lh - 4.5, 12.5, neg, BLANCO));

  // Centro: logo blanco (si no carga, la palabra CARCLASS)
  let img: PDFImage | null = null;
  const lb = await bajar(LOGO_BLANCO);
  if (lb) { try { img = await doc.embedPng(lb); } catch { img = null; } }
  if (img) {
    const h = 24 * MM, w = h * (img.width / img.height);
    page.drawImage(img, { x: A4[0] / 2 - w / 2, y: cy - h / 2, width: w, height: h });
  } else {
    const t = "CARCLASS";
    txt(t, A4[0] / 2 - neg.widthOfTextAtSize(t, 20) / 2, cy - 7, 20, neg, BLANCO);
  }

  // Derecha: título y campos con subrayado gris como el cotizador
  const xD = A4[0] - M;
  const nC = campos.length;
  const bloque = 22 + nC * 14;
  let yy = cy + bloque / 2 - 16;
  der(titulo.toUpperCase(), xD, yy, 16, neg, BLANCO);
  yy -= 20;
  for (const [k, v] of campos) {
    const val = limpiar(v.toUpperCase());
    const wv = Math.max(neg.widthOfTextAtSize(val, 8), 100);
    der(val, xD, yy, 8, neg, BLANCO);
    page.drawLine({ start: { x: xD - wv, y: yy - 3 }, end: { x: xD, y: yy - 3 }, thickness: 0.6, color: rgb(0.33, 0.33, 0.33) });
    der(k.toUpperCase(), xD - wv - 6, yy, 8, reg, GRIS_CLARO);
    yy -= 14;
  }
  return { lz, y: top - alto - 10 * MM };
}

// Bloques de información a dos columnas (Cliente | Vehículo) con líneas punteadas, como .info-grid
function bloquesInfo(lz: Lienzo, y: number, izq: [string, [string, string][]], dch: [string, [string, string][]]): number {
  const { txt, der, neg, reg, page, W } = lz;
  const colW = (W - 22) / 2;
  let yMin = y;
  for (const [i, [titulo, filas]] of [izq, dch].entries()) {
    const x = M + i * (colW + 22);
    let yy = y;
    txt(titulo.toUpperCase(), x, yy, 7.5, neg, GRIS);
    yy -= 15;
    for (const [k, v] of filas) {
      txt(k, x, yy, 9.5, reg, GRIS);
      const vv = partir(v || "—", neg, 9.5, colW - reg.widthOfTextAtSize(k, 9.5) - 10)[0] ?? "—";
      der(vv, x + colW, yy, 9.5, neg, TINTA);
      for (let d = 0; d < colW; d += 3) page.drawLine({ start: { x: x + d, y: yy - 5 }, end: { x: x + d + 1, y: yy - 5 }, thickness: 0.5, color: LINEA });
      yy -= 17;
    }
    yMin = Math.min(yMin, yy);
  }
  return yMin - 10;
}

// Encabezado de tabla en celdas negras separadas (border-spacing 6px del cotizador)
function cabeceraTabla(lz: Lienzo, y: number, cols: { x: number; w: number; t: string; sub?: string; der?: boolean }[]): number {
  const alto = cols.some((c) => c.sub) ? 30 : 22;
  for (const c of cols) {
    lz.page.drawRectangle({ x: c.x, y: y - alto, width: c.w, height: alto, color: NEGRO });
    const yT = c.sub ? y - 12.5 : y - 14.5;
    if (c.der) lz.der(c.t, c.x + c.w - 9, yT, 8.5, lz.neg, BLANCO); else lz.txt(c.t, c.x + 9, yT, 8.5, lz.neg, BLANCO);
    if (c.sub) { if (c.der) lz.der(c.sub, c.x + c.w - 9, y - 24, 7, lz.reg, GRIS_CLARO); else lz.txt(c.sub, c.x + 9, y - 24, 7, lz.reg, GRIS_CLARO); }
  }
  return y - alto;
}

function tituloBloque(lz: Lienzo, y: number, t: string, color = GRIS_OSC): number {
  lz.page.drawLine({ start: { x: M, y: y + 12 }, end: { x: M + lz.W, y: y + 12 }, thickness: 0.6, color: LINEA });
  lz.txt(t.toUpperCase(), M, y - 2, 8.5, lz.neg, color);
  return y - 16;
}

// Caja de totales: etiqueta gris/negra a la izquierda, valor en caja blanca a la derecha
function filaTotal(lz: Lienzo, y: number, k: string, v: string, grande = false): number {
  const ancho = 270, x = M + lz.W - ancho, h = grande ? 30 : 25;
  lz.page.drawRectangle({ x, y: y - h, width: ancho / 2, height: h, color: grande ? NEGRO : GRIS_OSC });
  lz.page.drawRectangle({ x: x + ancho / 2, y: y - h, width: ancho / 2, height: h, color: BLANCO, borderColor: grande ? NEGRO : LINEA, borderWidth: 1.2 });
  lz.txt(k.toUpperCase(), x + 11, y - h / 2 - 3.5, 9, lz.neg, BLANCO);
  lz.der(v, x + ancho - 11, y - h / 2 - (grande ? 5.5 : 4.5), grande ? 15 : 12, lz.neg, TINTA);
  return y - h - 5;
}

// Pie del cotizador: contacto a la izquierda en mayúsculas, condiciones a la derecha
function pieCarclass(lz: Lienzo, yTope: number, condiciones: string[]) {
  const { txt, neg, reg, page, W } = lz;
  const colIzq = W * 0.4, xC = M + colIzq + 18, wC = W - colIzq - 18;
  const lineas = condiciones.map((c) => partir(c, reg, 7.8, wC - 10));
  const altoCond = 14 + lineas.reduce((s, l) => s + l.length * 10 + 4, 0);
  const contacto = ["+56 9 8670 4745", "carclass.cl · @carclass.cl", "76.898.699-1", "Protección y estética vehicular premium", "Oficina: Puerta Oriente 361, of. 409B, Chicureo", "Instalación: complejo Alto Portezuelo, Quilicura"];
  const alto = Math.max(altoCond, contacto.length * 11.5 + 4);
  const yBase = 14 * MM;
  let y = Math.min(yTope, yBase + alto);
  page.drawLine({ start: { x: M, y: y + 10 }, end: { x: M + W, y: y + 10 }, thickness: 0.6, color: LINEA });
  let yi = y - 4;
  for (const c of contacto) { txt(c.toUpperCase(), M, yi, 7.6, reg, TINTA); yi -= 11.5; }
  txt("CONDICIONES", xC, y - 4, 8.2, neg, TINTA);
  y -= 18;
  for (const ls of lineas) {
    page.drawCircle({ x: xC + 2.5, y: y + 2.6, size: 1.4, color: DORADO });
    ls.forEach((l, k) => txt(l, xC + 9, y - k * 10, 7.8, reg, rgb(0.2, 0.2, 0.2)));
    y -= ls.length * 10 + 4;
  }
}

const RECEPCION = "Recepción en el centro de instalación del complejo industrial Alto Portezuelo, en Quilicura, o en nuestra oficina en Puertas de Chicureo (Av. Puerta Oriente 361, oficina 409B), previa coordinación.";
const RESERVA = "Para reservar se abonan $50.000, que se descuentan del total. Al recibir el auto se completa el 50% y el saldo se paga a la entrega.";

export async function pdfPpf(d: DatosPpf): Promise<Uint8Array> {
  const servicios = ["PPF", ...(d.paquetes.length ? ["Sellado cerámico", "Láminas de seguridad"] : [])];
  const { lz, y: y0 } = await lienzoCarclass("Cotización PPF", servicios,
    [["N°", d.numero], ["Fecha", d.fecha], ["Válida hasta", d.vigencia]], `Cotización PPF ${d.vehiculo} · Carclass`);
  const { txt, der, reg, neg, page, W } = lz;
  let y = bloquesInfo(lz, y0, ["Cliente", [["Nombre", d.cliente || "—"]]], ["Vehículo", [["Modelo", d.vehiculo]]]);

  txt("Protección de pintura XPEL", M, y, 15, neg, TINTA);
  y -= 15;
  for (const l of partir("Film transparente que absorbe piedras, gravilla y rayas, y protege la pintura original. Valores con IVA e instalación incluidos, según la plantilla del fabricante para este modelo.", reg, 9.2, W)) { txt(l, M, y, 9.2, reg, GRIS); y -= 12.5; }
  y -= 8;

  const gap = 4.25, cW = W * 0.25;
  const x1 = M, w1 = W - 2 * cW - 2 * gap, xG = x1 + w1 + gap, xU = xG + cW + gap;
  y = cabeceraTabla(lz, y, [
    { x: x1, w: w1, t: "COBERTURA" },
    { x: xG, w: cW, t: "XPEL GLOSS", sub: "brillante · recomendada", der: true },
    { x: xU, w: cW, t: "XPEL ULTIMATE", sub: "Ultimate Plus 8 · línea superior", der: true },
  ]);
  for (const [i, f] of d.filas.entries()) {
    const det = partir(f.detalle, reg, 8.3, w1 - 20);
    const alto = 26 + det.length * 10.5;
    if (i % 2 === 1) page.drawRectangle({ x: M, y: y - alto, width: W, height: alto, color: FONDO });
    txt(f.nombre, x1 + 9, y - 15, 10.5, neg);
    det.forEach((l, k) => txt(l, x1 + 9, y - 27 - k * 10.5, 8.3, reg, GRIS));
    const pre = d.estimado ? "desde " : "";
    der(f.gloss ? pre + clp(f.gloss) : "a cotizar", xG + cW - 9, y - 16, 11, neg);
    der(f.ultimate ? pre + clp(f.ultimate) : "a cotizar", xU + cW - 9, y - 16, 11, neg);
    y -= alto;
    page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 0.6, color: LINEA });
  }
  y -= 26;

  if (d.paquetes.length) {
    y = tituloBloque(lz, y, "Paquetes Carclass con PPF XPEL Gloss", DORADO);
    for (const p of d.paquetes) {
      const det = partir(p.detalle, reg, 8.3, W - 150);
      const alto = 26 + det.length * 10.5;
      page.drawRectangle({ x: M, y: y - alto, width: 3, height: alto, color: DORADO });
      page.drawRectangle({ x: M + 3, y: y - alto, width: W - 3, height: alto, color: FONDO });
      txt(p.nombre, M + 13, y - 15, 10.5, neg);
      det.forEach((l, k) => txt(l, M + 13, y - 27 - k * 10.5, 8.3, reg, GRIS));
      der((d.estimado ? "desde " : "") + clp(p.precio), M + W - 11, y - 16, 12, neg);
      y -= alto + 6;
    }
    y -= 10;
  }

  pieCarclass(lz, y, [
    d.estimado
      ? "Valores referenciales: aún no tenemos la plantilla exacta de este modelo. Te confirmamos el valor final con el instalador antes de agendar."
      : "Valores con IVA incluido, sujetos a revisión del vehículo en la recepción.",
    RESERVA,
    RECEPCION,
    "Instalación por técnicos certificados XPEL, con control de calidad e informe fotográfico. Garantía según la línea elegida.",
  ]);
  return await lz.doc.save();
}

// Cotización Carclass (cerámico, láminas, paquetes, etc.): misma estética, con líneas, neto, IVA y total
export interface LineaCot { nombre: string; descripcion?: string | null; cantidad: number; precio: number; opcional?: boolean }
export interface DatosCot { numero: string; fecha: string; vigencia: string; cliente: string | null; vehiculo: string | null; lineas: LineaCot[]; total: number; notas?: string | null;
  email?: string | null; telefono?: string | null; anio?: string | null; color?: string | null; patente?: string | null }

// Servicios de la cabecera según lo cotizado (como headerLinesHtml del cotizador)
function serviciosDe(lineas: LineaCot[]): string[] {
  const s = new Set<string>();
  for (const l of lineas) {
    const n = l.nombre.toLowerCase(); // solo el nombre: la descripción menciona marcas e incluidos
    if (/protection pack/.test(n)) { s.add("PPF"); s.add("Sellado cerámico"); s.add("Láminas de seguridad"); continue; }
    if (/shield/.test(n)) { s.add("PPF"); s.add("Sellado cerámico"); continue; }
    if (/ppf|gloss|xtreme|ultimate|stealth|film/.test(n)) s.add("PPF");
    if (/cer[aá]mic/.test(n)) s.add("Sellado cerámico");
    if (/l[aá]min/.test(n)) s.add("Láminas de seguridad");
    if (/detail|pulid/.test(n) || (/interior/.test(n) && !/ppf|film/.test(n))) s.add("Detailing"); // «PPF interior» es PPF, no detailing
  }
  const orden = ["PPF", "Sellado cerámico", "Láminas de seguridad", "Detailing"];
  const r = orden.filter((o) => s.has(o));
  return r.length ? r : orden;
}

export async function pdfCotizacion(d: DatosCot): Promise<Uint8Array> {
  const { lz, y: y0 } = await lienzoCarclass("Cotización", serviciosDe(d.lineas),
    [["N°", d.numero], ["Fecha", d.fecha], ["Válida hasta", d.vigencia]], `Cotización ${d.numero} · Carclass`);
  const { txt, der, reg, neg, page, W } = lz;
  // Ficha del cliente y del auto (Felipe 22-nov: la cotización lleva los datos del cliente y del vehículo)
  const cli: [string, string][] = [["Nombre", d.cliente || "—"]];
  if (d.email) cli.push(["Correo", d.email]);
  if (d.telefono) cli.push(["Teléfono", d.telefono]);
  const veh: [string, string][] = [["Modelo", d.vehiculo || "—"]];
  if (d.anio) veh.push(["Año", d.anio]);
  if (d.color) veh.push(["Color", d.color]);
  if (d.patente) veh.push(["Patente", d.patente.toUpperCase()]);
  let y = bloquesInfo(lz, y0, ["Cliente", cli], ["Vehículo", veh]);

  const gap = 4.25, wC = 46, wP = 88, wT = 92;
  const wN = W - wC - wP - wT - 3 * gap;
  const xN = M, xC = xN + wN + gap, xP = xC + wC + gap, xT = xP + wP + gap;
  y = cabeceraTabla(lz, y, [
    { x: xN, w: wN, t: "SERVICIO" }, { x: xC, w: wC, t: "CANT.", der: true },
    { x: xP, w: wP, t: "PRECIO", der: true }, { x: xT, w: wT, t: "TOTAL", der: true },
  ]);
  for (const [i, l] of d.lineas.entries()) {
    // Línea opcional (mejora o adicional a elección del cliente): se muestra con su precio, pero no suma al total
    const textoDet = [l.opcional ? "Opcional, no incluido en el total." : null, l.descripcion ?? null].filter(Boolean).join(" ");
    const det = textoDet ? partir(textoDet, reg, 8.3, wN - 20).slice(0, 4) : [];
    // Nombre en hasta 2 líneas (los nombres largos se cortaban: «laterales y» sin «luneta»)
    const nom = partir(l.nombre, neg, 10.5, wN - 18).slice(0, 2);
    const extra = (Math.max(nom.length, 1) - 1) * 12.5;
    const alto = 26 + extra + det.length * 10.5;
    if (i % 2 === 1) page.drawRectangle({ x: M, y: y - alto, width: W, height: alto, color: FONDO });
    (nom.length ? nom : [l.nombre]).forEach((t, k) => txt(t, xN + 9, y - 15 - k * 12.5, 10.5, neg));
    det.forEach((t, k) => txt(t, xN + 9, y - 27 - extra - k * 10.5, 8.3, reg, GRIS));
    der(String(l.cantidad), xC + wC - 9, y - 15, 10, reg);
    der(clp(l.precio), xP + wP - 9, y - 15, 10, reg);
    if (l.opcional) der("Opcional", xT + wT - 9, y - 15, 9.5, reg, GRIS);
    else der(clp(l.precio * l.cantidad), xT + wT - 9, y - 15, 10.5, neg);
    y -= alto;
    page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 0.6, color: LINEA });
  }

  // Totales (montos con IVA incluido)
  const neto = Math.round(d.total / 1.19);
  y -= 18;
  y = filaTotal(lz, y, "Neto", clp(neto));
  y = filaTotal(lz, y, "IVA 19%", clp(d.total - neto));
  y = filaTotal(lz, y, "Total", clp(d.total), true);
  der("Valores en pesos chilenos con IVA incluido", M + W, y - 6, 7.8, reg, GRIS);
  y -= 30;

  pieCarclass(lz, y, [
    ...(d.notas ? [d.notas] : []),
    "Valores sujetos a revisión del vehículo en la recepción.",
    RESERVA,
    RECEPCION,
    "Instalación por técnicos certificados XPEL, con control de calidad e informe fotográfico.",
  ]);
  return await lz.doc.save();
}

// Sube el PDF al bucket público «documentos» y devuelve su URL. La ruta lleva un token aleatorio.
export async function subirDocumento(nombreArchivo: string, bytes: Uint8Array, carpeta = "ppf"): Promise<string> {
  const base = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const ruta = `${carpeta}/${crypto.randomUUID().replace(/-/g, "")}/${encodeURIComponent(nombreArchivo)}`;
  const r = await fetch(`${base}/storage/v1/object/documentos/${ruta}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, apikey: key, "Content-Type": "application/pdf", "x-upsert": "false" },
    body: new Blob([bytes as BlobPart], { type: "application/pdf" }),
  });
  if (!r.ok) throw new Error(`Storage ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return `${base}/storage/v1/object/public/documentos/${ruta}`;
}

// Nombre del PDF que ve el cliente (Felipe 22-nov): servicio corto + modelo + nombre e inicial del apellido + folio corto,
// unos 40 caracteres, sin marca, sin año, sin tildes. Ej.: «Ceramico Swift Claudio P CC2611-001.pdf», «PPF X3 Claudio P.pdf».
const limpio = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ñ/gi, "n").replace(/[^A-Za-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim();
const MARCAS_2 = ["mercedes benz", "land rover", "alfa romeo", "aston martin", "great wall", "rolls royce"];
export function modeloCorto(vehiculo: string | null | undefined, modelo?: string | null): string {
  if (modelo) return limpio(modelo).split(" ")[0] ?? "";
  const w = limpio(vehiculo ?? "").split(" ").filter((x) => !/^(19|20)\d\d$/.test(x));
  const salto = MARCAS_2.some((m) => w.slice(0, 2).join(" ").toLowerCase() === m) ? 2 : 1;
  return w[salto] ?? w[0] ?? "";
}
// Nombres compuestos frecuentes: en «María José Núñez» la inicial es la del apellido (N), no la de José
const SEGUNDOS = new Set(["jose", "pablo", "carlos", "ignacio", "ignacia", "paz", "jesus", "luis", "miguel", "antonio", "francisco", "javier", "javiera", "andres", "fernanda", "teresa", "elena", "isabel", "eugenia", "cristina", "angel", "de", "del"]);
export function clienteCorto(nombre: string | null | undefined): string {
  const w = limpio(nombre ?? "").split(" ").filter((x) => x.length > 0 && !/^\d+$/.test(x));
  if (!w.length) return "";
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
  let k = 1;
  while (k < w.length - 1 && SEGUNDOS.has(w[k].toLowerCase())) k++;
  const pila = cap(w[0]).slice(0, 10);
  return w.length > 1 ? `${pila} ${w[k].charAt(0).toUpperCase()}` : pila;
}
export function servicioCorto(nombres: string[]): string {
  const s = new Set<string>();
  for (const n0 of nombres) {
    const n = n0.toLowerCase();
    // «XPEL» aparece también en cerámicos y láminas: primero cerámico y láminas, y PPF sin «xpel»
    if (/protect|shield|pack/.test(n)) { s.add("Pack"); continue; }
    if (/cer[aá]mic/.test(n)) s.add("Ceramico");
    else if (/l[aá]min/.test(n)) s.add("Laminas");
    else if (/ppf|gloss|ultimate|stealth|kit frontal|completo exterior|film/.test(n)) s.add("PPF");
    else if (/wpf|parabrisas/.test(n)) s.add("WPF");
    else if (/llanta/.test(n)) s.add("Llantas");
    else if (/desabollad|pintura/.test(n)) s.add("Pintura");
    else if (/detail|pulid|interior/.test(n)) s.add("Detailing");
    else if (/retiro|despacho/.test(n)) continue;
    else s.add("Servicio");
  }
  return s.size === 1 ? [...s][0] : s.size > 1 ? "Pack" : "Cotizacion";
}
export function nombreDoc(servicio: string, modelo: string, cliente: string, folio?: string | null): string {
  const f = folio ? folio.replace(/^([A-Z]+)-/, "$1") : "";
  // ~40 caracteres: el modelo se corta a 12 y el nombre a 10 (clienteCorto); servicio y folio no se tocan
  return `${[limpio(servicio), limpio(modelo).slice(0, 12).trim(), limpio(cliente), f].filter(Boolean).join(" ")}.pdf`;
}

// =====================================================================================================
// Cotización PPF en el formato oficial (Felipe 11-dic-2026): el mismo de «Cotizacion PPF BMW 240 2027 Manuel Mondaca»
// (plantilla cotizacion_ppf.py). Carta, banda negra con logo, foto + cliente + recomendado + alternativas a la izquierda,
// tabla de kits Gloss / Ultimate Plus y precios por pieza a la derecha, logos Hiendcar y XPEL de respaldo y condiciones.
// Fuentes Carlito y logos desde assets/cotizacion-ppf del repo; foto y piezas por planilla desde assets/ppf-planillas.
// =====================================================================================================

// Mismo commit desde el que se cargó este módulo (wa-agente lo importa desde raw.githubusercontent.com); si no, main
const ASSETS_REF = Deno.env.get("CARCLASS_ASSETS_REF") ?? (import.meta.url.match(/carclass-core\/([^/]+)\/supabase\//)?.[1] ?? "main");
const RAW = "https://raw.githubusercontent.com/fmontecinosc/carclass-core";
const asset = (ruta: string, ref = ASSETS_REF) => `${RAW}/${ref}/assets/${ruta}`;

export interface KitOficial { nombre: string; detalle: string; gloss?: number | null; ultimate?: number | null; unico?: number | null; destacado?: boolean }
export interface AltOficial { nombre: string; precio: string; detalle: string; nota?: string }
export interface DatosPpfOficial {
  titulo_pdf: string; numero: string; fecha: string; valida: string;   // fecha y valida en mayúsculas: «18 DE DICIEMBRE DE 2026»
  foto: Uint8Array | null; foto_credito?: string;
  cliente: [string, string][];
  recomendado_titulo: string; recomendado_texto: string;
  alternativas: AltOficial[]; nota_izq?: string | null;
  kits: KitOficial[]; piezas: [string, number, number][];
  pie_izq?: string[]; condiciones?: string[];
  // Cotización sin PPF (sellado cerámico): banda superior, título de tabla, una sola columna de valor (kits con «unico») y bloques de texto
  encabezado?: [string, string]; tabla_titulo?: string; una_columna?: [string, string, string]; detalle_tabla?: [string, string[]][];
  etiqueta?: string;   // encabezado; por defecto «COTIZACIÓN» (ej. «COTIZACIÓN APROXIMADA»)
}

export const PIE_OFICIAL = ["+56 9 8670 4745 · @CARCLASS.CL", "PROTECCIÓN Y ESTÉTICA VEHICULAR PREMIUM", "DEALER OFICIAL HIENDCAR", "OFICINA: AV. PUERTA ORIENTE 361, OF. 409B, CHICUREO"];
export const CONDICIONES_OFICIAL = [
  "Valores con IVA e instalación incluidos, sujetos a revisión del vehículo en la recepción.",
  "Reserva de $50.000 que se descuenta del total; al ingresar se completa el 50% y el saldo se paga a la entrega.",
  "Recepción en el centro de instalación del complejo industrial Alto Portezuelo, en Quilicura, o en nuestra oficina en Puertas de Chicureo, previa coordinación.",
];

// Foto y precios por pieza de una planilla Hiendcar (si ya se cargaron en el repo)
export async function extrasPlanilla(driveId: string | null | undefined): Promise<{ foto: Uint8Array | null; piezas: [string, number, number][] }> {
  if (!driveId) return { foto: null, piezas: [] };
  const j = await bajar(asset(`ppf-planillas/${driveId}.json`));
  if (!j) return { foto: null, piezas: [] };
  try {
    const d = JSON.parse(new TextDecoder().decode(j));
    const foto = d.foto ? await bajar(asset(`ppf-planillas/${d.foto}`)) : null;
    return { foto, piezas: Array.isArray(d.piezas) ? d.piezas : [] };
  } catch { return { foto: null, piezas: [] }; }
}

export async function pdfPpfOficial(d: DatosPpfOficial): Promise<Uint8Array> {
  const W = 612, H = 792, Mg = 26;
  const doc = await PDFDocument.create();
  doc.setTitle(d.titulo_pdf); doc.setAuthor("Carclass");
  const page = doc.addPage([W, H]);
  let R: PDFFont, B: PDFFont, uni = true;
  try {
    doc.registerFontkit(fontkit);
    const [r, b] = await Promise.all([bajar(asset("cotizacion-ppf/Carlito-Regular.ttf")), bajar(asset("cotizacion-ppf/Carlito-Bold.ttf"))]);
    if (!r || !b) throw new Error("sin fuentes");
    R = await doc.embedFont(r, { subset: false, features: { liga: false, clig: false, dlig: false, calt: false } }); B = await doc.embedFont(b, { subset: false, features: { liga: false, clig: false, dlig: false, calt: false } });
  } catch {
    uni = false; R = await doc.embedFont(StandardFonts.Helvetica); B = await doc.embedFont(StandardFonts.HelveticaBold);
  }
  const T = (t: string) => uni ? t.replace(/[^\S ]/g, " ") : limpiar(t);
  const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const grey = hex("#666666"), light = hex("#DDDDDD"), band = hex("#EFEFEF"), g99 = hex("#999999"), gCC = hex("#CCCCCC");
  const money = (n: number) => "$" + Math.round(n).toLocaleString("es-CL").replace(/,/g, ".");
  const w = (t: string, f: PDFFont, s: number) => f.widthOfTextAtSize(T(t), s);
  const draw = (t: string, x: number, y: number, f: PDFFont, s: number, color = NEGRO) => page.drawText(T(t), { x, y, size: s, font: f, color });
  const drawR = (t: string, x: number, y: number, f: PDFFont, s: number, color = NEGRO) => draw(t, x - w(t, f, s), y, f, s, color);
  const drawC = (t: string, x: number, y: number, f: PDFFont, s: number, color = NEGRO) => draw(t, x - w(t, f, s) / 2, y, f, s, color);
  const wrap = (t: string, ancho: number, f: PDFFont, s: number) => {
    const out: string[] = []; let line = "";
    for (const wd of T(t).split(/\s+/).filter(Boolean)) {
      const p = (line + " " + wd).trim();
      if (w(p, f, s) > ancho && line) { out.push(line); line = wd; } else line = p;
    }
    out.push(line); return out;
  };
  const spaced = (x: number, y: number, t: string, f: PDFFont, s: number, sp = 0.8, align: "l" | "r" = "l", color = NEGRO) => {
    const chars = [...T(t)];
    const total = chars.reduce((a, ch) => a + f.widthOfTextAtSize(ch, s) + sp, 0) - sp;
    let xx = align === "r" ? x - total : x;
    for (const ch of chars) { page.drawText(ch, { x: xx, y, size: s, font: f, color }); xx += f.widthOfTextAtSize(ch, s) + sp; }
    return total;
  };
  const dash = (x1: number, x2: number, y: number) => { for (let x = x1; x < x2; x += 2.5) page.drawLine({ start: { x, y }, end: { x: Math.min(x + 1, x2), y }, thickness: 1, color: light }); };
  const hline = (x1: number, x2: number, y: number) => page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 1, color: light });
  const png = async (url: string) => { const b = await bajar(url); if (!b) return null; try { return await doc.embedPng(b); } catch { return null; } };

  // Banda superior
  const hh = 84;
  page.drawRectangle({ x: 0, y: H - hh, width: W, height: hh, color: NEGRO });
  const [enc1, enc2] = d.encabezado ?? ["PPF", "PROTECCIÓN DE PINTURA"];
  spaced(Mg, H - 37, enc1, B, 12.5, 0.6, "l", BLANCO); spaced(Mg, H - 54, enc2, B, 12.5, 0.6, "l", BLANCO);
  const logo = await png(asset("cotizacion-ppf/logo_carclass_blanco.png"));
  if (logo) page.drawImage(logo, { x: W / 2 - 29, y: H - hh + 13, width: 58, height: 58 });
  else drawC("CARCLASS", W / 2, H - hh / 2 - 6, B, 18, BLANCO);
  const etq = d.etiqueta || "COTIZACIÓN";
  spaced(W - Mg, H - 36, etq, B, etq.length > 12 ? 12.5 : 19, etq.length > 12 ? 0.6 : 0.8, "r", BLANCO);
  ([["FECHA", d.fecha], ["VÁLIDA HASTA", d.valida]] as [string, string][]).forEach(([k, v], i) => {
    const y = H - 54 - i * 11;
    const vw = spaced(W - Mg, y, v, B, 7.5, 0.5, "r", BLANCO);
    spaced(W - Mg - vw - 5, y, k, R, 7.5, 0.5, "r", gCC);
  });
  drawR("N° " + d.numero, W - Mg, H - hh + 8, R, 6.5, g99);

  // Columna izquierda
  const LX = Mg, LW = 240, top = H - hh - 17;
  let y = top;
  if (d.foto) {
    let img: PDFImage | null = null;
    try { img = await doc.embedJpg(d.foto); } catch { try { img = await doc.embedPng(d.foto); } catch { img = null; } }
    if (img) {
      const ph = LW * 2 / 3;
      page.drawImage(img, { x: LX, y: top - ph, width: LW, height: ph });
      draw(d.foto_credito ?? "Imagen referencial", LX, top - ph - 7, R, 5, g99);
      y = top - ph - 24;
    } else y = top - 6;
  } else y = top - 6;
  spaced(LX, y, "CLIENTE Y VEHÍCULO", B, 7.5, 0.6, "l", grey);
  for (const [k, v] of d.cliente) {
    y -= 18;
    draw(k, LX, y, R, 8, grey);
    const vv = wrap(v || "—", LW - w(k, R, 8) - 12, B, 8)[0];
    drawR(vv, LX + LW, y, B, 8);
    dash(LX, LX + LW, y - 6);
  }
  y -= 22;
  // Recomendado (caja con borde negro)
  {
    const ls = wrap(d.recomendado_texto, LW - 20, R, 8);
    const h = 20 + 12 * ls.length + 12;
    // Rectángulo de esquinas redondeadas (radio 4) como roundRect de la plantilla
    const r4 = 4, pth = `M ${r4} 0 H ${LW - r4} Q ${LW} 0 ${LW} ${r4} V ${h - r4} Q ${LW} ${h} ${LW - r4} ${h} H ${r4} Q 0 ${h} 0 ${h - r4} V ${r4} Q 0 0 ${r4} 0 Z`;
    page.drawSvgPath(pth, { x: LX, y, borderColor: NEGRO, borderWidth: 1.6 });
    let yy = y - 17;
    const tl = wrap(d.recomendado_titulo, LW - 20, B, 8);
    draw(tl[0], LX + 10, yy, B, 8); yy -= 12;
    for (const ln of ls) { draw(ln, LX + 10, yy, R, 8); yy -= 12; }
    y = y - h - 12;
  }
  if (d.alternativas.length) {
    spaced(LX, y - 4, "OTRAS ALTERNATIVAS", B, 7.5, 0.6, "l", grey); y -= 14;
    for (const a of d.alternativas) {
      const ls = wrap(a.detalle, LW - 95, R, 7);
      draw(a.nombre, LX, y - 6, B, 8); drawR(a.precio, LX + LW, y - 6, B, 8);
      let yy = y - 17;
      for (const ln of ls) { draw(ln, LX, yy, R, 7, grey); yy -= 9; }
      if (a.nota) drawR(a.nota, LX + LW, y - 16, R, 7, grey);
      y = yy - 4; hline(LX, LX + LW, y); y -= 6;
    }
  }
  if (d.nota_izq) for (const ln of wrap(d.nota_izq, LW, R, 6.8)) { y -= 9; draw(ln, LX, y, R, 6.8, grey); }

  // Tabla derecha
  const RX = LX + LW + 20, RW = W - Mg - RX, C1 = RX + RW - 80, C2 = RX + RW - 6;
  const th = 40;
  page.drawRectangle({ x: RX, y: top - th, width: RW, height: th, color: NEGRO });
  spaced(RX + 6, top - th / 2 - 3, d.tabla_titulo ?? "PROTECCIÓN DE PINTURA · PPF XPEL", B, 7, 0.6, "l", BLANCO);
  for (const [x, n1, n2, sub] of (d.una_columna ? [[C2, ...d.una_columna]] : [[C1, "XPEL", "GLOSS", "brillante 6,8 mil"], [C2, "XPEL ULTIMATE", "PLUS", "brillante 7,6 mil"]]) as [number, string, string, string][]) {
    spaced(x, top - 12, n1, B, 6.8, 0.6, "r", BLANCO); spaced(x, top - 21, n2, B, 6.8, 0.6, "r", BLANCO); drawR(sub, x, top - 32, R, 6, BLANCO);
  }
  let ty = top - th;
  for (const k of d.kits) {
    const ls = wrap(k.detalle, C1 - RX - 80, R, 6.3), h = 18 + 8 * ls.length;
    if (k.destacado) {
      page.drawRectangle({ x: RX, y: ty - h, width: RW, height: h, color: band });
      page.drawRectangle({ x: RX - 2, y: ty - h, width: 2.5, height: h, color: NEGRO });
    }
    draw(k.nombre, RX + 6, ty - 12, R, 9);
    let yy = ty - 21;
    for (const ln of ls) { draw(ln, RX + 6, yy, R, 6.3, grey); yy -= 8; }
    if (k.unico && d.una_columna) drawR(money(k.unico), C2, ty - h / 2 - 3, B, 9);
    else if (k.unico) drawC(money(k.unico), (C1 + C2) / 2 - 20, ty - h / 2 - 3, B, 9);
    else {
      drawR(k.gloss ? money(k.gloss) : "a confirmar", C1, ty - h / 2 - 3, B, 9);
      drawR(k.ultimate ? money(k.ultimate) : "a confirmar", C2, ty - h / 2 - 3, B, 9);
    }
    ty -= h; hline(RX, RX + RW, ty);
  }
  if (d.piezas.length) { ty -= 16; spaced(RX + 6, ty, "PRECIOS POR PIEZA INDIVIDUAL", B, 7, 0.6, "l", grey); ty -= 4; }
  for (const p of d.piezas) {
    ty -= 15.5;
    draw(p[0], RX + 6, ty + 4.5, R, 8);
    drawR(money(p[1]), C1, ty + 4.5, R, 8); drawR(money(p[2]), C2, ty + 4.5, R, 8, grey);
    hline(RX, RX + RW, ty);
  }
  for (const [titulo, filas] of d.detalle_tabla ?? []) {
    ty -= 16; spaced(RX + 6, ty, titulo, B, 7, 0.6, "l", grey); ty -= 4;
    for (const f of filas) for (const ln of wrap(f, RW - 12, R, 8)) { ty -= 13; draw(ln, RX + 6, ty + 2, R, 8); }
  }

  // Pie
  const fy = 96;
  hline(Mg, W - Mg, fy + 12);
  (d.pie_izq ?? PIE_OFICIAL).forEach((t, i) => spaced(Mg, fy - i * 10.5, t, R, 6.8, 0.3));
  spaced(RX, fy, "CONDICIONES", B, 7, 0.6);
  let cy = fy - 11;
  for (const t of d.condiciones ?? CONDICIONES_OFICIAL) {
    for (const ln of wrap(t.toUpperCase(), W - Mg - RX, R, 6)) { draw(ln, RX, cy, R, 6); cy -= 8.5; }
    cy -= 2;
  }
  // Logos de respaldo, más chicos que el de Carclass
  const lh = 14, ly = fy + 30; let lx = Mg;
  spaced(lx, ly + 3, "RESPALDO", B, 6.5, 0.6, "l", grey); lx += 52;
  for (const f of ["logo_hiendcar.png", "logo_xpel.png"]) {
    const im = await png(asset(`cotizacion-ppf/${f}`));
    if (!im) continue;
    const ww = lh * im.width / im.height;
    page.drawImage(im, { x: lx, y: ly, width: ww, height: lh }); lx += ww + 18;
  }
  return await doc.save();
}
