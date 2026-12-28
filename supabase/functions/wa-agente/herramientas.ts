// Herramientas del asesor: definiciones (para Claude) e implementación contra Carclass Core.
// En modo simulación (eval) las de solo lectura consultan la base real y las de escritura no tocan nada.
import type Anthropic from "npm:@anthropic-ai/sdk@0.136.0";
import type postgres from "npm:postgres@3.4.4";
import { HERRAMIENTAS_NOM, NOM_SOLO_LECTURA, crearNom } from "./nom.ts";
import { correoCliente, enviarCorreoCotizacion } from "./correo.ts";
import { baseModelo } from "./calce-ppf.ts";
import { buscarCatalogo } from "./catalogo-xpel.ts";
import { pdfCotizacion, pdfPpfOficial, extrasPlanilla, subirDocumento, nombreDoc, modeloCorto, clienteCorto, servicioCorto } from "./documentos.ts";

type Sql = ReturnType<typeof postgres>;
export type Resultado = { ok: boolean; data?: unknown; error?: string };
export type Accion = { herramienta: string; input: unknown; resultado: Resultado };

export interface Conversacion {
  id: string;
  estado: string;
  unidad: string | null;
  flujo: string | null;
  oportunidad_id: string | null;
  empresa_id: string | null;
  nombre: string | null;
  telefono_norm: string | null;
  ficha: Record<string, unknown>;
  // traspasar_humano la marca; index.ts pone la pausa de 12 h después de enviar el último mensaje del asesor
  traspasada?: boolean;
}

export interface OpcionesEjecutor {
  sql: Sql;
  conv: Conversacion;
  modo: string;            // observar | borrador | activo
  simular?: boolean;       // eval: no escribe nada
  ahora?: Date;
}

const AUTOR = "Agente IA";
const INSTR_TRASPASO = "Dile al cliente, en el mismo mensaje y en una línea, que Felipe revisa su caso y le escribe por aquí. No prometas plazos («hoy mismo», «en una hora») ni escribas frases como «listo, ya lo dejé en revisión». Termina con una pregunta útil o un siguiente paso.";
const TZ = "America/Santiago";

// ---------------------------------------------------------------------------------------------
// Definiciones (orden fijo: forma parte del prefijo cacheado)
// ---------------------------------------------------------------------------------------------
export const HERRAMIENTAS: Anthropic.Tool[] = [
  {
    name: "asignar_unidad",
    description: "Asigna la unidad de negocio a la conversación y crea el lead en Carclass Core. Úsala apenas sepas la unidad si aún no está asignada.",
    input_schema: {
      type: "object",
      properties: {
        unidad: { type: "string", enum: ["carclass", "nom", "blackgps", "carwash"] },
        flujo: { type: "string", enum: ["consignante", "comprador", "compra_directa"], description: "Solo para NOM. compra_directa: quiere vender ya (oferta de compra) o dejar su auto en parte de pago." },
      },
      required: ["unidad"],
      additionalProperties: false,
    },
  },
  {
    name: "actualizar_ficha",
    description: "Guarda datos que dio el cliente (nombre, correo, marca, modelo, anio, patente, servicio_interes, comuna, uso, urgencia, notas). Llámala cada vez que aparezca un dato nuevo.",
    input_schema: {
      type: "object",
      properties: {
        campos: {
          type: "object",
          description: "Pares campo → valor. Campos sugeridos: nombre, email, marca, modelo, anio, patente, servicio_interes, comuna, uso, urgencia, notas.",
          additionalProperties: { type: ["string", "number", "boolean"] },
        },
      },
      required: ["campos"],
      additionalProperties: false,
    },
  },
  {
    name: "consultar_catalogo",
    description: "Catálogo vigente con precios con IVA. Devuelve si el precio es aproximado y si requiere validación humana. Úsala antes de mencionar cualquier precio que no sea PPF por modelo.",
    input_schema: {
      type: "object",
      properties: {
        unidad: { type: "string", enum: ["carclass", "nom", "carwash"] },
        codigo: { type: "string", description: "Opcional: código exacto (ej. protect_plus, ceramico_4, laminas_8)." },
      },
      required: ["unidad"],
      additionalProperties: false,
    },
  },
  {
    name: "consultar_ppf_modelo",
    description: "Precio público XPEL por modelo de auto (planillas del taller): kits de PPF en Gloss y Ultimate/Stealth, y los paquetes Shield y Protection Pack ya calculados. Úsala antes de dar cualquier precio de PPF o de esos paquetes.",
    input_schema: {
      type: "object",
      properties: {
        marca: { type: "string" },
        modelo: { type: "string" },
        anio: { type: "integer" },
      },
      required: ["marca", "modelo"],
      additionalProperties: false,
    },
  },
  {
    name: "enviar_cotizacion_ppf",
    description: "Arma y envía al cliente el PDF oficial de cotización PPF de Carclass (formato aprobado por Felipe): foto del auto, datos del cliente, tu recomendación destacada con su motivo, otras alternativas, tabla de kits en XPEL Gloss y Ultimate Plus (kit frontal + cerámico 4 años, kit frontal, kit reducido, PPF Full) y precios por pieza. Úsala apenas sepas el auto y qué le preocupa al cliente, y SIEMPRE que el cliente pida el valor: el precio de PPF nunca va solo en el texto, va con este documento en el mismo turno. No esperes el correo ni el apellido: se envía por WhatsApp y el correo lo pides en el mismo mensaje. El documento se envía solo después de tu mensaje.",
    input_schema: {
      type: "object",
      properties: {
        marca: { type: "string" },
        modelo: { type: "string" },
        anio: { type: "integer" },
        version: { type: "string", description: "Versión o carrocería como la dio el cliente (ej. «A250 Sedán AMG Line»), para la ficha del PDF." },
        recomendado: { type: "string", enum: ["frontal_ceramico", "frontal", "full", "reducido"], description: "La opción que recomiendas según lo que dijo el cliente. Por defecto, frontal_ceramico." },
        motivo: { type: "string", description: "Una o dos frases para el cuadro «Recomendado», en segunda persona y conectadas con lo que le preocupa al cliente (ej. «Para mantenerlo como nuevo: …»)." },
        incluir_reducido: { type: "boolean", description: "Obsoleto: el kit reducido siempre va en la tabla." },
        sin_correo: { type: "boolean", description: "true si el cliente dijo que prefiere no dar correo: la cotización sale solo por WhatsApp." },
      },
      required: ["marca", "modelo"],
      additionalProperties: false,
    },
  },
  {
    name: "consultar_stock_nom",
    description: "Autos disponibles en NOM (marca, modelo, año, km, precio publicado). Nunca menciones autos que no salgan de aquí.",
    input_schema: {
      type: "object",
      properties: {
        busqueda: { type: "string", description: "Texto libre: marca, modelo o tipo." },
        precio_max: { type: "integer" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "crear_cotizacion",
    description: "Crea (o actualiza, si ya hay una abierta en esta conversación) la cotización de Carclass en Core con los ítems y precios que ya obtuviste de las herramientas. Genera el PDF de la cotización, que se envía al cliente por WhatsApp después de tu mensaje. Devuelve número y vigencia. Si algún ítem no está en el catálogo (precio dado por Felipe en la ficha) o la ficha pide aprobación de Felipe, la cotización queda «por aprobar»: no se envía hasta que Felipe la apruebe. Exige nombre y apellido del cliente, marca y modelo, y año: si falta alguno, devuelve qué falta y no cotiza; pídelo al cliente en un solo mensaje.",
    input_schema: {
      type: "object",
      properties: {
        cliente_nombre: { type: "string", description: "Nombre y apellido del cliente, tal como lo dio." },
        email: { type: "string", description: "Correo del cliente, si lo dio (opcional)." },
        vehiculo: { type: "string", description: "Marca y modelo (ej. Suzuki Swift GL)." },
        anio: { type: "integer", description: "Año del vehículo." },
        color: { type: "string", description: "Color, si lo dio." },
        patente: { type: "string", description: "Patente, si la dio." },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              codigo: { type: "string" },
              descripcion: { type: "string" },
              precio: { type: "integer", description: "CLP con IVA." },
              cantidad: { type: "integer" },
              opcional: { type: "boolean", description: "Mejora o adicional a elección del cliente: se muestra con su precio pero no suma al total." },
            },
            required: ["descripcion", "precio"],
            additionalProperties: false,
          },
        },
        notas: { type: "string" },
        sin_correo: { type: "boolean", description: "true si el cliente dijo que prefiere no dar correo: la cotización sale solo por WhatsApp." },
        requiere_aprobacion: { type: "boolean", description: "true si Felipe pidió aprobar esta cotización antes de enviarla. También queda por aprobar sola si algún ítem no tiene código del catálogo." },
      },
      required: ["items", "cliente_nombre", "vehiculo", "anio"],
      additionalProperties: false,
    },
  },
  {
    name: "proponer_horarios",
    description: "Devuelve 2 horarios con cupo para recibir el auto, los lugares de recepción, plazos aproximados, política de retiro, condiciones de pago y datos de transferencia. Úsala antes de ofrecer fechas o explicar el pago.",
    input_schema: {
      type: "object",
      properties: {
        servicio: { type: "string", enum: ["ceramico", "ppf_frontal", "laminas", "ppf_total", "otro"] },
        lugar: { type: "string", enum: ["taller", "chicureo"], description: "Por defecto taller." },
        desde: { type: "string", description: "Opcional: fecha mínima YYYY-MM-DD que pidió el cliente." },
      },
      required: ["servicio"],
      additionalProperties: false,
    },
  },
  {
    name: "reservar_cita",
    description: "Reserva el horario elegido (uno de los que entregó proponer_horarios) después de recibir el comprobante de la reserva.",
    input_schema: {
      type: "object",
      properties: {
        inicio: { type: "string", description: "Fecha y hora local de Chile, formato YYYY-MM-DDTHH:MM." },
        servicio: { type: "string", enum: ["ceramico", "ppf_frontal", "laminas", "ppf_total", "otro"] },
        lugar: { type: "string", enum: ["taller", "chicureo", "retiro"] },
        email_cliente: { type: "string" },
      },
      required: ["inicio", "servicio", "lugar"],
      additionalProperties: false,
    },
  },
  {
    name: "registrar_comprobante",
    description: "Registra que llegó un comprobante de transferencia (queda pendiente de validación por Felipe).",
    input_schema: {
      type: "object",
      properties: { monto: { type: "integer" }, nota: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "programar_seguimiento",
    description: "Programa los seguimientos según el plan de la unidad (Carclass: 23 h, día 3, día 7, día 10 se marca perdida; BlackGPS: día 1, 4, 10 y 21). Úsala al enviar una cotización, cuando el cliente pide tiempo o, en BlackGPS, cuando la conversación queda en pausa.",
    input_schema: {
      type: "object",
      properties: { idea: { type: "string", description: "Qué aporte nuevo conviene en el seguimiento." } },
      required: ["idea"],
      additionalProperties: false,
    },
  },
  {
    name: "traspasar_humano",
    description: "Pasa el caso a Felipe: crea una tarea con la nota y pausa al agente 12 h en esta conversación.",
    input_schema: {
      type: "object",
      properties: {
        motivo: { type: "string" },
        nota: { type: "string", description: "[Lead caliente] Nombre · auto · qué quiere · qué ofrecí · qué falta para cerrar" },
        prioridad: { type: "string", enum: ["alta", "media", "baja"] },
      },
      required: ["motivo", "nota"],
      additionalProperties: false,
    },
  },
  {
    name: "marcar_personal",
    description: "El chat es personal (no de negocio): se marca como personal, se borra el contenido guardado y no se responde.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "descartar",
    description: "Cierra el lead como perdido con un motivo de la lista fija.",
    input_schema: {
      type: "object",
      properties: {
        motivo_codigo: { type: "string", enum: ["precio", "competencia", "sin_respuesta", "fuera_zona", "no_califica", "desistio", "datos_erroneos", "duplicado", "otro"] },
        nota: { type: "string" },
      },
      required: ["motivo_codigo"],
      additionalProperties: false,
    },
  },
  // NOM consignante (Fase 2): tasación, visita en Chicureo y fee
  ...HERRAMIENTAS_NOM,
];

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------
const norm = (t: string) =>
  t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

// Normaliza nombres de modelo como en crm.ppf_modelos.modelo_norm (marcas abreviadas como en las planillas)
const ALIAS: Record<string, string> = { mercedes: "mb", benz: "", volkswagen: "vw", chevrolet: "chevy" };
export function normModelo(t: string) {
  return norm(t.replace(/mercedes[- ]benz/gi, "mercedes"))
    .split(" ").map((w) => (w in ALIAS ? ALIAS[w] : w)).filter(Boolean).join(" ");
}

async function parametro(sql: Sql, clave: string): Promise<any> {
  const r = await sql`select valor from core.parametros where clave = ${clave}`;
  return r[0]?.valor ?? null;
}

const redondearMil = (n: number) => Math.round(n / 1000) * 1000;

// Fecha local de Chile (YYYY-MM-DD, día de semana 0=domingo) para un instante
function partesChile(d: Date) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { fecha: `${p.year}-${p.month}-${p.day}`, dow: dias[p.weekday as string], hora: Number(p.hour) };
}

// Instante UTC para una hora local de Chile (maneja horario de verano consultando el offset real)
function instanteChile(fecha: string, hhmm: string): Date {
  const guess = new Date(`${fecha}T${hhmm}:00Z`);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "shortOffset" })
    .formatToParts(guess).find((x) => x.type === "timeZoneName")?.value ?? "GMT-3";
  const m = off.match(/GMT([+-]\d+)(?::(\d+))?/);
  const horas = m ? Number(m[1]) : -3;
  const mins = m && m[2] ? Number(m[2]) * Math.sign(horas) : 0;
  return new Date(guess.getTime() - (horas * 60 + mins) * 60_000);
}

function sumarDias(fecha: string, n: number) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function textoFecha(d: Date) {
  return new Intl.DateTimeFormat("es-CL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(d);
}

// ---------------------------------------------------------------------------------------------
// Cotización Carclass: guardar en Core y generar el PDF (la usan el asesor y el chat de instrucciones de Felipe)
// ---------------------------------------------------------------------------------------------
export interface LineaIn { codigo?: string | null; descripcion: string; detalle?: string | null; precio: number; cantidad?: number; opcional?: boolean }
export interface DatosCotIn { cliente_nombre: string; email?: string | null; vehiculo: string; anio: number; color?: string | null; patente?: string | null; items: LineaIn[]; notas?: string | null }
export interface CotGuardada { id: string; numero: string; total: number; vigencia: string; url: string; archivo: string; actualizada: boolean; lineas: any[] }

// estado «enviada»: sale con el mensaje del asesor. «borrador» + aprobacion «pendiente»: espera el «aprobada» de Felipe.
export async function guardarCotizacion(sql: Sql, conv: Conversacion, i: DatosCotIn,
  op: { estado: "borrador" | "enviada"; aprobacion?: "pendiente" | null; autor: string; ahora?: Date;
        nueva?: boolean; cotizacionId?: string | null }): Promise<CotGuardada> {
  const ahora = op.ahora ?? new Date();
  const hoy = partesChile(ahora).fecha;
  const items = i.items.map((x) => ({ ...x, cantidad: Number(x.cantidad ?? 1), precio: Number(x.precio) }));
  const total = items.filter((x) => !x.opcional).reduce((s, x) => s + x.precio * x.cantidad, 0);
  const vigencia = sumarDias(hoy, 7);
  const cods = items.map((x) => x.codigo).filter(Boolean) as string[];
  const cat = cods.length ? await sql`select codigo, nombre from crm.catalogo where unidad = 'carclass' and codigo = any(${cods})` : [];
  const lineas = items.map((x) => {
    const c: any = cat.find((k: any) => k.codigo === x.codigo);
    return { codigo: x.codigo ?? null, nombre: c?.nombre ?? x.descripcion, descripcion: c ? (x.detalle ?? x.descripcion) : (x.detalle ?? null),
             cantidad: x.cantidad, precio: x.precio, ...(x.opcional ? { opcional: true } : {}) };
  });
  const datosCli = { nombre: i.cliente_nombre, email: i.email ?? null, anio: String(i.anio), color: i.color ?? null, patente: i.patente ?? null };
  const itemsJson: Record<string, unknown> = { v: 2, lineas, auto: `${i.vehiculo} ${i.anio}`, cliente: datosCli, origen: "asesor" };
  if (op.aprobacion) itemsJson.aprobacion = op.aprobacion;
  conv.ficha = { ...conv.ficha, nombre: i.cliente_nombre, anio: i.anio, ...(datosCli.email ? { email: datosCli.email } : {}),
                 ...(datosCli.color ? { color: datosCli.color } : {}), ...(datosCli.patente ? { patente: datosCli.patente } : {}) };
  await sql`update wa.conversaciones set ficha = ${sql.json(conv.ficha as any)}, actualizado_en = now() where id = ${conv.id}::uuid`;
  // Si en esta conversación ya hay una cotización abierta de los últimos 7 días, se actualiza (mismo número).
  // nueva = otra cotización alternativa (p. ej. 4 y 8 micras por separado); cotizacionId = editar esa en concreto.
  const abierta = op.cotizacionId ? await sql`
    select id, numero, token from crm.cotizaciones where id = ${op.cotizacionId}::uuid and estado in ('borrador','enviada','vista')`
    : op.nueva ? [] : conv.oportunidad_id ? await sql`
    select id, numero, token from crm.cotizaciones
    where oportunidad_id = ${conv.oportunidad_id}::uuid and unidad = 'carclass' and estado in ('borrador','enviada','vista')
      and fecha >= ${hoy}::date - 7
    order by creado_en desc limit 1` : [];
  let id: string, numero: string;
  if (abierta.length) {
    ({ id, numero } = abierta[0] as any);
    await sql`update crm.cotizaciones set items = ${sql.json(itemsJson as any)}, total = ${total}, neto = ${Math.round(total / 1.19)},
                vigencia = ${vigencia}::date, notas = ${i.notas ?? null}, token = coalesce(token, ${crypto.randomUUID().replace(/-/g, "")}),
                estado = case when estado = 'vista' and ${op.estado} = 'enviada' then 'vista' else ${op.estado} end,
                enviada_en = case when ${op.estado} = 'enviada' then coalesce(enviada_en, now()) else enviada_en end
              where id = ${id}::uuid`;
  } else {
    const yymm = hoy.slice(2, 7).replace("-", "");
    // El mayor número del mes + 1 (contar filas repetía números: CC-2612-005 a 007 existen solo como PDF)
    const n = await sql`select coalesce(max(substring(numero from '^CC-[0-9]{4}-([0-9]{3})')::int), 0) + 1 n from crm.cotizaciones where numero like ${`CC-${yymm}-%`}`;
    numero = `CC-${yymm}-${String(n[0].n).padStart(3, "0")}`;
    const r = await sql`
      insert into crm.cotizaciones (oportunidad_id, empresa_id, unidad, numero, fecha, vigencia, items, total, neto, estado, token, creado_por, notas, enviada_en)
      values (${conv.oportunidad_id}::uuid, ${conv.empresa_id}::uuid, 'carclass', ${numero}, ${hoy}::date, ${vigencia}::date,
              ${sql.json(itemsJson as any)}, ${total}, ${Math.round(total / 1.19)}, ${op.estado}, ${crypto.randomUUID().replace(/-/g, "")}, ${op.autor}, ${i.notas ?? null},
              ${op.estado === "enviada" ? sql`now()` : null})
      returning id`;
    id = r[0].id;
  }
  if (op.estado === "enviada" && conv.oportunidad_id) await moverACotizado(sql, conv.oportunidad_id, numero, total, op.autor, ahora);
  // PDF (Felipe 21-nov-2026: al cliente PDF, no links)
  const larga = (f: string) => new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${f}T12:00:00Z`));
  const bytes = await pdfCotizacion({
    numero, fecha: larga(hoy), vigencia: larga(vigencia), cliente: i.cliente_nombre,
    email: datosCli.email, telefono: conv.telefono_norm ? `+56 ${conv.telefono_norm.slice(0, 1)} ${conv.telefono_norm.slice(1, 5)} ${conv.telefono_norm.slice(5)}` : null,
    vehiculo: i.vehiculo, anio: datosCli.anio, color: datosCli.color, patente: datosCli.patente,
    lineas: lineas.map((l: any) => ({ nombre: l.nombre, descripcion: l.descripcion, cantidad: l.cantidad, precio: l.precio, opcional: !!l.opcional })), total, notas: i.notas ?? null,
  });
  const archivo = nombreDoc(servicioCorto(lineas.filter((l: any) => !l.opcional).map((l: any) => l.nombre)), modeloCorto(i.vehiculo), clienteCorto(i.cliente_nombre), numero);
  const url = await subirDocumento(archivo, bytes, "cotizaciones");
  await sql`update crm.cotizaciones set pdf_url = ${url} where id = ${id}::uuid`;
  return { id, numero, total, vigencia, url, archivo, actualizada: abierta.length > 0, lineas };
}

export async function moverACotizado(sql: Sql, oportunidadId: string, numero: string, total: number, autor: string, ahora = new Date()) {
  const prox = sumarDias(partesChile(ahora).fecha, 1);
  await sql`select core.api_mover_etapa(${sql.json({ oportunidad_id: oportunidadId, etapa: "cotizado", proxima_fecha: prox, monto_estimado: total, proxima_accion: `Seguimiento de cotización ${numero}` } as any)}, ${autor})`;
}

// ---------------------------------------------------------------------------------------------
// Ejecutor
// ---------------------------------------------------------------------------------------------
export function crearEjecutor(o: OpcionesEjecutor) {
  const { sql, conv } = o;
  const simular = !!o.simular;
  const ahora = o.ahora ?? new Date();
  const escribir = !simular;

  async function moverEtapa(etapa: string, extra: Record<string, unknown> = {}) {
    if (!escribir || !conv.oportunidad_id) return;
    const prox = sumarDias(partesChile(ahora).fecha, 1);
    await sql`select core.api_mover_etapa(${sql.json({ oportunidad_id: conv.oportunidad_id, etapa, proxima_fecha: prox, ...extra } as any)}, ${AUTOR})`;
  }

  const impl: Record<string, (i: any) => Promise<Resultado>> = {
    async asignar_unidad(i) {
      if (conv.unidad && conv.oportunidad_id) return { ok: true, data: { ya_asignada: conv.unidad } };
      if (!escribir) { conv.unidad = i.unidad; return { ok: true, data: { simulado: true, unidad: i.unidad } }; }
      const r = await sql`select wa.asignar_unidad(${conv.id}::uuid, ${i.unidad}, ${i.flujo ?? null}, ${AUTOR}) as r`;
      const res = r[0].r;
      conv.unidad = i.unidad; conv.flujo = i.flujo ?? null;
      conv.oportunidad_id = res?.oportunidad_id ?? conv.oportunidad_id;
      conv.empresa_id = res?.cliente_id ?? conv.empresa_id;
      return { ok: true, data: { unidad: i.unidad, lead_creado: true } };
    },

    async actualizar_ficha(i) {
      const campos = (i.campos ?? {}) as Record<string, unknown>;
      conv.ficha = { ...conv.ficha, ...campos };
      if (!escribir) return { ok: true, data: { simulado: true } };
      await sql`update wa.conversaciones set ficha = ficha || ${sql.json(campos as any)},
                  nombre = coalesce(nombre, ${(campos.nombre as string) ?? null}), actualizado_en = now()
                where id = ${conv.id}::uuid`;
      if (conv.empresa_id && typeof campos.email === "string") {
        await sql`update crm.empresas set email = coalesce(email, ${campos.email}) where id = ${conv.empresa_id}::uuid`;
      }
      // Felipe 20-dic: si el correo llega después de la cotización, se le envía la misma cotización por correo
      let correoInfo: string | null = null;
      if (correoCliente(campos as any) && conv.oportunidad_id) {
        const q: any = (await sql`select numero, pdf_url, items->>'auto' auto from crm.cotizaciones
                                  where oportunidad_id = ${conv.oportunidad_id}::uuid and estado in ('enviada','vista') and pdf_url is not null
                                    and coalesce(enviada_en, creado_en) > now() - interval '14 days'
                                  order by coalesce(enviada_en, creado_en) desc limit 1`)[0];
        if (q) {
          const r = await enviarCorreoCotizacion(sql, { conv: conv as any, doc: { url: q.pdf_url, nombre: decodeURIComponent(String(q.pdf_url).split("/").pop() ?? `Cotizacion ${q.numero}.pdf`), numero: q.numero }, vehiculo: q.auto ?? undefined });
          correoInfo = r.estado === "enviado" ? `La cotización ${q.numero} ya se envió a su correo: díselo en una línea.`
            : r.estado === "tarea" ? `La cotización ${q.numero} se le enviará a su correo en breve: díselo en una línea.` : null;
        }
      }
      if (conv.empresa_id && typeof campos.comuna === "string") {
        await sql`update crm.empresas set comuna = coalesce(comuna, ${campos.comuna}) where id = ${conv.empresa_id}::uuid`;
      }
      if (conv.oportunidad_id) {
        const op = await sql`select etapa from crm.oportunidades where id = ${conv.oportunidad_id}::uuid`;
        if (op[0]?.etapa === "nuevo") await moverEtapa("calificando", { proxima_accion: "Calificar y recomendar" });
      }
      return { ok: true, ...(correoInfo ? { data: { instruccion: correoInfo } } : {}) };
    },

    async consultar_catalogo(i) {
      const filas = await sql`
        select codigo, nombre, tipo, descripcion, precio, aproximado, requiere_humano
        from crm.catalogo
        where activo and unidad = ${i.unidad} and (${i.codigo ?? null}::text is null or codigo = ${i.codigo ?? null})
        order by orden`;
      // Página web del servicio (carclass.enlaces): para compartirla una vez si el cliente no llegó desde ahí
      const enlaces = await parametro(sql, "carclass.enlaces");
      const items = filas.map((f: any) => ({ ...f, enlace: enlaces?.por_codigo?.[f.codigo] ?? null }));
      // Colega de confianza para lavado a domicilio (no hacemos lavados): se recomienda con su nombre y web
      const lavado = i.unidad === "carclass" ? await parametro(sql, "carclass.lavado_recomendado") : null;
      return { ok: true, data: { moneda: "CLP con IVA", items, lavado_recomendado: lavado ? { nombre: lavado.nombre, web: lavado.web, telefono: lavado.telefono ?? null, como_decirlo: lavado.como_decirlo ?? null } : null } };
    },

    async consultar_ppf_modelo(i) {
      // "CX-5" → "cx5", "Mazda 3" → "mazda3": se une letra+número y se compara contra el nombre sin espacios
      const crudas = normModelo(`${i.marca} ${i.modelo}`).split(" ").filter((w) => w.length > 0);
      const palabras: string[] = [];
      for (const w of crudas) {
        const prev = palabras[palabras.length - 1];
        if (prev && /^\d{1,3}[a-z]?$/.test(w) && /[a-z]$/.test(prev)) palabras[palabras.length - 1] = prev + w;
        else palabras.push(w);
      }
      const buscar = (ws: string[]) => sql`
        select modelo, modelo_norm, fecha_planilla, material, kit, precio_publico, drive_file_id
        from crm.ppf_modelos
        where not es_pieza
          and not exists (select 1 from unnest(${ws}::text[]) w where position(w in replace(modelo_norm, ' ', '')) = 0)
        order by fecha_planilla desc nulls last`;
      // Calce por palabra completa: «x3» no debe calzar con «ix3» ni «cx3» con «cx30». Se aceptan palabras sueltas
      // o pares unidos del nombre de la planilla («cx 5» = «cx5»); si ninguna planilla calza así, se usa el calce amplio.
      const exactas = (fs: any[], ws: string[]) => fs.filter((f) => {
        const t = String(f.modelo_norm).split(" ");
        const set = new Set([...t, ...t.slice(1).map((x, k) => t[k] + x)]);
        return ws.every((w) => set.has(w));
      });
      const afinar = (fs: any[], ws: string[]) => { const e = exactas(fs, ws); return e.length ? e : fs; };
      let filas = afinar(await buscar(palabras), palabras);
      // Sin calce: se prueba sin la marca (las planillas a veces la abrevian)
      if (filas.length === 0 && palabras.length > 1) filas = afinar(await buscar(palabras.slice(1)), palabras.slice(1));
      // Felipe 18-dic: sin planilla exacta, la de otra carrocería del mismo modelo (ej. la hatchback para un sedán) sirve
      // como valor aproximado. Se quitan carrocería, puertas y año, y se prueba de nuevo (con y sin marca).
      let aproximado = false;
      if (filas.length === 0) {
        // Se separan marca y modelo («mazda3» lleva los dos). Nunca se busca solo por la marca: el 28-dic un Peugeot
        // 5008 calzó con la planilla del 3008 porque «5008» se quitaba como si fuera un año.
        const nM = normModelo(String(i.marca ?? "")).split(" ").filter(Boolean).length;
        const pegado = nM > 0 && palabras[nM - 1] !== crudas[nM - 1];
        const limpias = palabras.map((w) => w.replace(/^(jcw|cooper)\d$/, "$1"));
        const base = baseModelo(limpias.slice(0, pegado ? nM - 1 : nM), limpias.slice(pegado ? nM - 1 : nM), Number(i.anio) || null);
        if (base) {
          filas = afinar(await buscar(base), base);
          aproximado = filas.length > 0;
        }
      }
      // Felipe 19-dic: equivalencias de carrocería o versión que el nombre no revela (ej. Mercedes A200/A250 = planilla A35, W177).
      // core.parametros['carclass.ppf_equivalencias'] = [{ "palabras": ["a250"], "planilla": "<drive_id>" }, ...]
      if (filas.length === 0) {
        const eq = await parametro(sql, "carclass.ppf_equivalencias").catch(() => null);
        const lista: any[] = Array.isArray(eq) ? eq : [];
        const hit = lista.find((e) => Array.isArray(e?.palabras) && e.palabras.length && e.palabras.every((w: string) => palabras.includes(normModelo(String(w)).replace(/\s/g, ""))));
        if (hit?.planilla) {
          filas = await sql`select modelo, modelo_norm, fecha_planilla, material, kit, precio_publico, drive_file_id
                            from crm.ppf_modelos where not es_pieza and drive_file_id = ${hit.planilla}`;
          aproximado = filas.length > 0;
        }
      }
      const cat = await sql`select codigo, precio from crm.catalogo where activo and unidad = 'carclass' and codigo in ('ceramico_4','laminas','laminas_8','ppf_frontal','ppf_frontal_reducido','shield','protection_pack')`;
      const precio = (c: string) => Number(cat.find((x: any) => x.codigo === c)?.precio ?? 0);
      // Sin planilla exacta: precios por pieza del catálogo web XPEL de Hiendcar para ese modelo y año (Felipe 20-dic lo
      // autorizó como fuente). Vale más que la planilla de otra versión; de esa solo se usa la foto.
      if (filas.length === 0 || aproximado) {
        const cw = await buscarCatalogo(String(i.marca ?? ""), String(i.modelo ?? ""), Number(i.anio) || null, normModelo)
          .catch((e) => { console.error("catálogo XPEL:", String(e)); return null; });
        if (cw?.frontal) {
          const u = (n: number | null) => n ? redondearMil(n / 0.7) : null;
          const directo = (await parametro(sql, "carclass.ppf_catalogo_envio").catch(() => null)) === "directo";
          return {
            ok: true,
            data: {
              encontrado: true, aproximado: false, fuente: "catalogo_xpel", por_aprobar: !directo,
              instruccion: "Hay precio para este auto. Llama enviar_cotizacion_ppf en este mismo turno; no escribas valores en el texto antes de eso ni uses traspasar_humano por falta de planilla.",
              modelo_planilla: `catálogo XPEL ${cw.modelo}`, planilla_id: null, foto_planilla_id: filas[0]?.drive_file_id ?? null, foto_de: filas[0]?.modelo ?? null, piezas: cw.piezas,
              otros_modelos_parecidos: [], moneda: "CLP con IVA, instalación incluida",
              xpel_gloss: { kit_frontal_reducido: cw.reducido, kit_frontal_5_piezas: cw.frontal, completo_exterior_wpf: cw.completo },
              xpel_ultimate_o_stealth_solo_si_lo_pide: { kit_frontal_reducido: u(cw.reducido), kit_frontal_5_piezas: u(cw.frontal), completo_exterior_wpf: u(cw.completo) },
              ppf_total: cw.completo ? "El PPF total va en el PDF, sujeto a revisión del auto en la recepción." : "El catálogo no trae todas las piezas del auto completo: en el PDF va «a confirmar».",
            },
          };
        }
      }
      if (filas.length === 0) {
        // Estimado: mediana del kit frontal Gloss de la misma marca en planillas recientes; si no hay, el referencial del catálogo
        const marca = normModelo(String(i.marca ?? "")).split(" ")[0] ?? "";
        const med = marca ? await sql`
          select percentile_cont(0.5) within group (order by precio_publico)::int kit5, count(*)::int n
          from crm.ppf_modelos where not es_pieza and material = 'gloss' and kit = 'kit_frontal_5' and precio_publico > 0
            and split_part(modelo_norm, ' ', 1) = ${marca} and fecha_planilla >= current_date - interval '3 years'` : [];
        const kit5 = med[0]?.n >= 2 ? redondearMil(Number(med[0].kit5)) : precio("ppf_frontal");
        const cer4 = precio("ceramico_4"), lam4 = precio("laminas");
        const vehiculo = [i.marca, i.modelo, i.anio].filter(Boolean).join(" ");
        if (escribir) {
          const titulo = `[PPF] Pedir planilla a Hiendcar · ${vehiculo}`;
          const ya = await sql`select 1 from ops.tareas where titulo = ${titulo} and estado in ('pendiente','en_curso') limit 1`.catch(() => []);
          if (ya.length === 0) {
            await sql`select core.api_crear_tarea(${sql.json({
              titulo, descripcion: `El cliente ${conv.nombre ?? conv.telefono_norm ?? ""} pidió PPF para un ${vehiculo} y no hay planilla de ese modelo. El asesor NO dio precio: le dijo que tú le envías la cotización formal. Pide la planilla a Hiendcar (o usa una de tamaño similar como aproximada) y envíale el PDF. Referencia interna: kit frontal Gloss ≈ $${kit5.toLocaleString("es-CL")}.`,
              unidad: "carclass", responsable: "Felipe", vence: partesChile(ahora).fecha, prioridad: "alta",
              oportunidad_id: conv.oportunidad_id, empresa_id: conv.empresa_id,
            } as any)}, ${AUTOR})`;
          }
        }
        return {
          ok: true,
          data: {
            encontrado: false,
            // Felipe 20-dic (caso Groove): sin planilla NO se da ningún valor por escrito, ni «aproximado». El estimado
            // queda solo como referencia interna en la tarea de Felipe, que arma la cotización y la aprueba.
            instruccion: "No tenemos la planilla de este modelo ni de uno similar. NO des ningún valor, ni aproximado ni «desde»: el precio de PPF solo sale en la cotización en PDF. Di que, como no tenemos aún la medida exacta de su auto, Felipe le prepara la cotización formal con fotos y detalle y se la envía por aquí (no prometas plazos como «hoy»). En el mismo mensaje pide nombre y correo si faltan, y sigue asesorando sin precio. Ya quedó la tarea para Felipe.",
            estimado_interno_no_decir: {
              base: med[0]?.n >= 2 ? `mediana de ${med[0].n} planillas de la misma marca` : "valor referencial del catálogo",
              ppf_kit_frontal_gloss: kit5,
              carclass_shield: redondearMil((kit5 + cer4) * 0.95),
              carclass_protection_pack_laminas_4_micras: redondearMil((kit5 + cer4 + lam4) * 0.95),
            },
          },
        };
      }
      // Planillas distintas que calzan: se elige la que mejor calza con el año pedido
      const porArchivo = new Map<string, any[]>();
      for (const f of filas) { const k = f.drive_file_id as string; if (!porArchivo.has(k)) porArchivo.set(k, []); porArchivo.get(k)!.push(f); }
      const candidatos = [...porArchivo.values()];
      let elegido = candidatos[0];
      if (i.anio) {
        const conAnio = candidatos.find((c) => String(c[0].modelo).includes(String(i.anio)));
        if (conAnio) elegido = conAnio;
      }
      const kit = (mat: string, k: string) => Number(elegido.find((f: any) => f.material === mat && f.kit === k)?.precio_publico ?? 0) || null;
      const kit5g = kit("gloss", "kit_frontal_5");
      // Mismo corte que enviar_cotizacion_ppf: si la planilla no trae el auto completo, el asesor ni siquiera ve ese valor
      const fullG = kit("gloss", "completo_wpf");
      const fullOk = !!(fullG && kit5g && fullG >= 2 * kit5g);
      const desc = 0.95;
      const cer4 = precio("ceramico_4"), lam4 = precio("laminas");
      return {
        ok: true,
        data: {
          encontrado: true,
          aproximado,
          ...(aproximado ? { nota_aproximado: `No hay planilla exacta: estos valores son de ${elegido[0].modelo} (otra carrocería o versión). NO des ningún valor en el texto (ni aproximado): arma la cotización con enviar_cotizacion_ppf (no esperes apellido ni correo): queda como cotización aproximada por aprobar y Felipe la revisa antes de que salga. No uses traspasar_humano por esto.` } : {}),
          modelo_planilla: elegido[0].modelo,
          planilla_id: elegido[0].drive_file_id,
          otros_modelos_parecidos: candidatos.length > 1 ? candidatos.filter((c) => c !== elegido).map((c) => c[0].modelo).slice(0, 4) : [],
          moneda: "CLP con IVA, instalación incluida",
          xpel_gloss: { kit_frontal_reducido: kit("gloss", "kit_frontal_reducido"), kit_frontal_5_piezas: kit5g, completo_exterior_wpf: fullOk ? fullG : null },
          xpel_ultimate_o_stealth_solo_si_lo_pide: { kit_frontal_reducido: kit("ultimate_stealth", "kit_frontal_reducido"), kit_frontal_5_piezas: kit("ultimate_stealth", "kit_frontal_5"), completo_exterior_wpf: fullOk ? kit("ultimate_stealth", "completo_wpf") : null },
          paquetes: kit5g ? {
            carclass_shield: redondearMil((kit5g + cer4) * desc),
            carclass_protection_pack_laminas_4_micras: redondearMil((kit5g + cer4 + lam4) * desc),
            nota: "Paquetes con su descuento ya incluido. Sin descuentos adicionales.",
          } : null,
          ppf_total: !fullOk ? "Esta planilla solo trae la parte delantera: envía igual el PDF con el kit frontal (el Full sale «a confirmar») y, si pide el auto completo, di que Felipe le confirma ese valor. No des ninguna cifra del auto completo." : "El PPF total es el completo exterior de esta planilla (va en el PDF): da ese valor si lo piden, sujeto a revisión del auto en la recepción. No traspases por eso.",
        },
      };
    },

    async enviar_cotizacion_ppf(i) {
      // Formato oficial (Felipe 11-dic-2026): el de la cotización de Manuel Mondaca (pdfPpfOficial en documentos.ts)
      const r: any = await impl.consultar_ppf_modelo(i);
      const d = r?.data;
      if (!d?.encontrado) return { ok: false, error: "No hay planilla de este modelo: no des ningún valor; di que Felipe le prepara la cotización formal y se la envía por aquí." };
      const g = d.xpel_gloss, u = d.xpel_ultimate_o_stealth_solo_si_lo_pide;
      const cat = await sql`select codigo, precio from crm.catalogo where activo and unidad = 'carclass' and codigo = 'ceramico_4'`;
      const cer4 = Number(cat[0]?.precio ?? 450000);
      const k5g = Number(g.kit_frontal_5_piezas) || null, k5u = Number(u.kit_frontal_5_piezas) || null;
      // Regla 11-dic: un completo Gloss casi igual al kit frontal es una planilla incompleta: el Full queda «a confirmar».
      // 28-dic: el corte sube de 1,25 a 2 veces. Las planillas completas van de 2,1 veces hacia arriba; el Volvo S60 2019
      // (1,56) no trae puertas ni maletero y salía como auto completo a $1.785.000.
      const fullOk = !!(g.completo_exterior_wpf && k5g && g.completo_exterior_wpf >= 2 * k5g);
      let rec: string = i.recomendado ?? "frontal_ceramico";
      if (rec === "full" && !fullOk) return { ok: false, error: "El PPF Full de esta planilla no es confiable (casi igual al kit frontal).", instruccion: "No envíes PDF: di que confirmas el valor del PPF completo con el taller y traspasa a Felipe." };
      if (!k5g) rec = fullOk ? "full" : rec;
      const combo = { g: k5g ? redondearMil((k5g + cer4) * 0.95) : null, u: k5u ? redondearMil((k5u + cer4) * 0.95) : null };
      const opciones: Record<string, { nombre: string; corto: string; detalle: string; alt: string; gloss: number | null; ultimate: number | null; motivo: string }> = {
        frontal_ceramico: { nombre: "PPF kit frontal + cerámico 4 años", corto: "PPF frontal + cerámico 4 años", gloss: combo.g, ultimate: combo.u,
          detalle: "Kit frontal completo en PPF y sellado cerámico Fusion Plus 4 años con corrección de pintura en el resto del auto. 5% menos que por separado",
          alt: "Kit frontal en XPEL Gloss y sellado cerámico Fusion Plus 4 años en el resto del auto.",
          motivo: "Kit frontal completo en XPEL Gloss donde pegan las piedras, y sellado cerámico XPEL Fusion Plus de 4 años con corrección de pintura en el resto del auto." },
        frontal: { nombre: "Kit frontal completo", corto: "PPF kit frontal completo", gloss: k5g, ultimate: k5u,
          detalle: "Capó, guardabarros, espejos, parachoques y focos",
          alt: "Capó, guardabarros, espejos, parachoques y focos en XPEL Gloss, sin cerámico.",
          motivo: "Protege las zonas que más reciben piedras: capó, guardabarros, espejos, parachoques y focos, en XPEL Gloss." },
        reducido: { nombre: "Kit frontal reducido", corto: "PPF kit frontal reducido", gloss: Number(g.kit_frontal_reducido) || null, ultimate: Number(u.kit_frontal_reducido) || null,
          detalle: "Capó y guardabarros reducidos, espejos, parachoques y focos completos",
          alt: "Capó y guardabarros parciales; espejos, parachoques y focos completos.",
          motivo: "La opción de entrada: parachoques, focos y espejos completos, con capó y guardabarros parciales." },
        full: { nombre: "PPF Full · completo exterior", corto: "PPF Full · completo exterior", gloss: fullOk ? Number(g.completo_exterior_wpf) : null, ultimate: fullOk ? Number(u.completo_exterior_wpf) || null : null,
          detalle: "Todas las piezas pintadas del vehículo",
          alt: "Todas las piezas pintadas del auto en XPEL Gloss.",
          motivo: "Toda la pintura cubierta contra piquetes, rayas y desgaste, con garantía XPEL y acta de entrega." },
      };
      const elegida = opciones[rec] ?? opciones.frontal_ceramico;
      const ordenTabla = ["frontal_ceramico", "frontal", "reducido", "full"];
      const kits = ordenTabla.map((k) => ({ nombre: opciones[k].nombre, detalle: opciones[k].detalle, gloss: opciones[k].gloss, ultimate: opciones[k].ultimate, destacado: k === rec }))
        .filter((k) => k.gloss || k.ultimate || k.nombre.startsWith("PPF Full"));
      const clp = (n: number | null) => n ? "$" + Math.round(n).toLocaleString("es-CL").replace(/,/g, ".") : "a confirmar";
      const alternativas = ["frontal_ceramico", "frontal", "full"].filter((k) => k !== rec).slice(0, 2)
        .map((k) => ({ nombre: opciones[k].corto, precio: clp(opciones[k].gloss), detalle: opciones[k].alt }));

      const vehiculo = [i.marca, i.version || i.modelo, i.anio].filter(Boolean).join(" ");
      // Un solo PDF por auto y conversación (en el mismo turno o en los últimos 7 días)
      const modeloC = modeloCorto(vehiculo, i.modelo);
      const nombreCli = String((conv.ficha?.nombre as string) ?? conv.nombre ?? "").trim();
      const archivo = nombreDoc("PPF", modeloC, clienteCorto(nombreCli));
      const clave = `PPF ${modeloC}`;
      const enviados: Set<string> = ((conv as any).ppf_enviados ??= new Set<string>());
      const yaEnviado = enviados.has(clave) || (escribir && (await sql`
        select 1 from wa.mensajes where conversacion_id = ${conv.id}::uuid and tipo = 'document'
          and (texto like ${"[Documento] " + clave + "%"} or texto like ${"[Documento] Cotizacion-PPF-%" + modeloC + "%"})
          and enviado_en > now() - interval '7 days' limit 1`).length > 0);
      if (yaEnviado) return { ok: true, data: { ya_enviado: true, instruccion: "Este PDF ya se le envió al cliente: no lo menciones como nuevo ni lo reenvíes." } };
      // Felipe 20-dic (caso Rodrigo CX-5): el PDF NUNCA espera al correo. Sale por WhatsApp con el nombre de WhatsApp;
      // el correo se pide en el mismo mensaje y, cuando llega, la misma cotización se envía por correo (actualizar_ficha).
      if (i.sin_correo) {
        conv.ficha = { ...conv.ficha, sin_correo: true };
        if (escribir) await sql`update wa.conversaciones set ficha = ficha || '{"sin_correo": true}'::jsonb where id = ${conv.id}::uuid`;
      }
      const pedirCorreo = !correoCliente(conv.ficha) && !conv.ficha?.sin_correo;
      const EXTRA_CORREO = pedirCorreo ? " En el mismo mensaje pide su correo para enviarle también la cotización formal por correo (si prefiere no darlo, no insistas)." : " Menciona que también se la envías a su correo.";
      // Felipe 18-dic: la cotización sale SIEMPRE con foto y en el formato oficial. Si la planilla aún no tiene foto
      // cargada en el repo, no se envía PDF: se da el valor en el texto y se traspasa a Felipe para que la mande él.
      const catalogo = d.fuente === "catalogo_xpel";
      const ex = await extrasPlanilla(catalogo ? d.foto_planilla_id : d.planilla_id);
      if (catalogo) ex.piezas = d.piezas ?? [];
      if (!ex.foto && !catalogo) {
        if (escribir) {
          const titulo = `[PPF] Enviar cotización oficial · ${vehiculo}`;
          const ya = await sql`select 1 from ops.tareas where titulo = ${titulo} and estado in ('pendiente','en_curso') limit 1`.catch(() => []);
          if (ya.length === 0) {
            await sql`select core.api_crear_tarea(${sql.json({
              titulo, descripcion: `${nombreCli || conv.telefono_norm || "El cliente"} espera la cotización PPF de su ${vehiculo} (planilla «${d.modelo_planilla}», recomendado ${elegida.corto} ${clp(elegida.gloss)}). La planilla no tiene foto cargada: arma el PDF oficial y envíalo tú.`,
              unidad: "carclass", responsable: "Felipe", vence: partesChile(ahora).fecha, prioridad: "alta",
              oportunidad_id: conv.oportunidad_id, empresa_id: conv.empresa_id,
            } as any)}, ${AUTOR})`;
          }
        }
        return { ok: false, error: "Esta planilla aún no tiene la foto cargada: no se envía PDF.",
          instruccion: `No des ningún valor en el texto: el precio de PPF solo sale en la cotización en PDF. Recomienda ${elegida.corto} sin precio, di que Felipe le envía la cotización formal con todas las opciones por aquí (sin plazos) y usa traspasar_humano para que Felipe se la envíe.` };
      }
      enviados.add(clave);
      const hoy = partesChile(ahora).fecha, vig = sumarDias(hoy, 7);
      const larga = (f: string) => new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${f}T12:00:00Z`)).toUpperCase();
      const resumen = { vehiculo, modelo_planilla: d.modelo_planilla, recomendado: { opcion: elegida.corto, gloss: elegida.gloss }, alternativas };
      const INSTR = `El PDF se envía después de tu mensaje. En el texto da solo tu recomendación (${elegida.corto}, ${clp(elegida.gloss)} con IVA e instalación) y di que en el documento van las otras opciones; no copies la tabla.`;
      // Felipe 19-dic: si no tenemos la planilla exacta (se usa la de otra carrocería o versión), la cotización es
      // APROXIMADA y no sale sin su aprobación: queda «por aprobar» en Core con aviso al teléfono.
      const porAprobar = !!d.aproximado || !!d.por_aprobar;
      const INSTR_APROB = "La cotización quedó en revisión de Felipe (no tenemos la planilla del taller para este auto) y NO se envía todavía. Dile al cliente en una línea que le estás terminando de preparar la cotización con el detalle completo y se la envías en breve" +
        (correoCliente(conv.ficha) ? " por aquí y a su correo" : " por aquí (y pídele su correo para enviársela también por correo)") + ". No des todavía el total, el detalle ni plazos como «hoy mismo». Aprovecha de avanzar: comuna, si prefiere evaluar el auto en persona o cuándo le gustaría hacerlo.";
      if (!escribir) return { ok: true, data: { simulado: true, ...(porAprobar ? { por_aprobar: true, instruccion: INSTR_APROB } : { documento: archivo, resumen, instruccion: INSTR + (conv.ficha?.sin_correo ? "" : EXTRA_CORREO) }) } };

      const tel = String(conv.telefono_norm ?? "").replace(/\D/g, "");
      const telFmt = /^569\d{8}$/.test(tel) ? `+56 9 ${tel.slice(3, 7)} ${tel.slice(7)}` : (tel ? `+${tel}` : "");
      const cliente: [string, string][] = [["Nombre", nombreCli || "—"], ["Vehículo", vehiculo]];
      if (conv.ficha?.color) cliente.push(["Color", String(conv.ficha.color)]);
      if (telFmt) cliente.push(["Teléfono", telFmt]);
      // Si la planilla es de otro modelo o versión que el pedido, el PDF lo dice
      const planillaN = normModelo(String(d.modelo_planilla)).replace(/\s/g, "");
      const calza = normModelo(String(i.modelo)).split(" ").filter(Boolean).every((w) => planillaN.includes(w));
      const notaIzq = d.aproximado ? `Cotización aproximada: no tenemos aún la planilla XPEL exacta de tu ${vehiculo}; los valores son de ${d.modelo_planilla} y se confirman al revisar el auto en la recepción.`
        : catalogo ? `Valores según el ${d.modelo_planilla}; se confirman con la versión de tu auto en la recepción.`
        : calza ? "Precios sujetos a revisión del auto en la recepción."
        : `Precios según la planilla XPEL de ${d.modelo_planilla}; se confirman al revisar el auto en la recepción.`;
      // Número correlativo CC-AAMM-NNN (el mayor del mes + 1) y registro en Core
      const yymm = hoy.slice(2, 7).replace("-", "");
      const mx = await sql`select coalesce(max(substring(numero from '^CC-[0-9]{4}-([0-9]{3})')::int), 0) + 1 n from crm.cotizaciones where numero like ${`CC-${yymm}-%`}`;
      const numero = `CC-${yymm}-${String(mx[0].n).padStart(3, "0")}`;
      const bytes = await pdfPpfOficial({
        titulo_pdf: `Cotización PPF ${vehiculo}${nombreCli ? ` · ${nombreCli}` : ""} · Carclass`, numero, fecha: larga(hoy), valida: larga(vig),
        foto: ex.foto, foto_credito: d.aproximado ? `Imagen referencial · ${d.modelo_planilla}` : catalogo && d.foto_de ? `Imagen referencial · ${d.foto_de}` : undefined, cliente, recomendado_titulo: `Recomendado: ${elegida.corto} · ${clp(elegida.gloss)}`,
        recomendado_texto: String(i.motivo ?? "").trim() || elegida.motivo, alternativas, nota_izq: notaIzq, kits, piezas: ex.piezas,
        ...(d.aproximado ? { etiqueta: "COTIZACIÓN APROXIMADA" } : {}),
      });
      const url = await subirDocumento(archivo, bytes);
      const estado = o.modo === "activo" && !porAprobar ? "enviada" : "borrador";
      const email = correoCliente(conv.ficha);
      const ins = await sql`
        insert into crm.cotizaciones (oportunidad_id, empresa_id, unidad, numero, fecha, vigencia, items, total, neto, estado, pdf_url, token, creado_por, enviada_en)
        values (${conv.oportunidad_id}::uuid, ${conv.empresa_id}::uuid, 'carclass', ${numero}, ${hoy}::date, ${vig}::date,
                ${sql.json({ v: 2, tipo: "ppf_oficial", auto: vehiculo, cliente: { nombre: nombreCli || null, email }, planilla: d.modelo_planilla,
                             recomendado: rec, kits, alternativas, origen: "asesor",
                             ...(porAprobar ? { aprobacion: "pendiente", motivo_aprobacion: catalogo ? `Sin planilla: precios del ${d.modelo_planilla}` : `Aproximada: planilla de ${d.modelo_planilla}` } : {}) } as any)},
                ${elegida.gloss ?? 0}, ${Math.round((elegida.gloss ?? 0) / 1.19)}, ${estado}, ${url}, ${crypto.randomUUID().replace(/-/g, "")}, ${AUTOR},
                ${estado === "enviada" ? sql`now()` : null})
        returning id`;
      if (porAprobar) {
        await sql`select core.push(${`Cotización PPF por aprobar · ${clienteCorto(nombreCli)}`},
                                   ${`${numero} · ${vehiculo} con ${catalogo ? "" : "planilla de "}${d.modelo_planilla} · ${clp(elegida.gloss)}. Revísala y apruébala en Conversaciones → Instrucciones.`},
                                   ${`#/conversaciones/${conv.id}`}, ${`cot_aprobar:${ins[0].id}`})`;
        if (conv.oportunidad_id) {
          await sql`insert into crm.actividades (oportunidad_id, empresa_id, tipo, resultado, nota, autor)
                    values (${conv.oportunidad_id}::uuid, ${conv.empresa_id}::uuid, 'sistema', 'por_aprobar', ${`Cotización PPF aproximada ${numero} (${vehiculo}, planilla «${d.modelo_planilla}») esperando aprobación de Felipe: ${url}`}, ${AUTOR})`;
        }
        return { ok: true, data: { por_aprobar: true, numero, instruccion: INSTR_APROB } };
      }
      if (conv.oportunidad_id) {
        await sql`insert into crm.actividades (oportunidad_id, empresa_id, tipo, resultado, nota, autor)
                  values (${conv.oportunidad_id}::uuid, ${conv.empresa_id}::uuid, 'whatsapp', 'enviado', ${`Cotización PPF ${numero} (${vehiculo}, planilla «${d.modelo_planilla}», recomendado ${elegida.corto} ${clp(elegida.gloss)}): ${url}`}, ${AUTOR})`;
      }
      return { ok: true, data: { documento: { url, nombre: archivo, numero, vehiculo }, resumen, instruccion: INSTR + (email ? " Menciona que también se la envías a su correo." : conv.ficha?.sin_correo ? "" : EXTRA_CORREO) } };
    },

    async consultar_stock_nom(i) {
      // Presupuesto con holgura del 10%: el precio publicado es conversable y un comprador cerca del precio es un buen lead.
      // Nunca se entrega el precio mínimo; los autos sobre el presupuesto van marcados.
      const max = i.precio_max ? Number(i.precio_max) : null;
      const tope = max ? Math.round(max * 1.10) : null;
      const consulta = (b: string | null) => sql`
        select marca, modelo, version, anio, km, precio_publicado,
               (${max}::bigint is not null and precio_publicado > ${max}::bigint) as sobre_presupuesto
        from ops.vehiculos
        where estado = 'disponible' and coalesce(precio_publicado, 0) > 0
          and (${b}::text is null or lower(marca || ' ' || modelo || ' ' || coalesce(version, '')) like ${b})
          and (${tope}::bigint is null or precio_publicado <= ${tope}::bigint)
        order by precio_publicado`;
      const b = i.busqueda ? `%${norm(String(i.busqueda))}%` : null;
      let filas = await consulta(b);
      // El stock no guarda el tipo (SUV, sedán, camioneta): si el texto no calza, se devuelve todo lo que entra en el presupuesto
      const notas: string[] = [];
      if (filas.length === 0 && b) {
        filas = await consulta(null);
        notas.push("La búsqueda por texto no calzó; estos son todos los autos disponibles dentro del presupuesto. Revisa tú cuáles corresponden a lo que pide (por ejemplo, Corolla Cross y Outlander son SUV).");
      }
      if (filas.some((f: any) => f.sobre_presupuesto)) {
        notas.push("Los autos con sobre_presupuesto = true pasan hasta un 10% el presupuesto del cliente. Puedes mostrarlos con su precio publicado y decir que el precio es conversable en la visita; nunca des un precio mínimo ni ofrezcas un descuento.");
      }
      return { ok: true, data: { autos: filas, ...(notas.length ? { nota: notas.join(" ") } : {}) } };
    },

    async crear_cotizacion(i) {
      const items = (i.items ?? []).map((x: any) => ({ ...x, cantidad: x.cantidad ?? 1 }));
      if (items.length === 0) return { ok: false, error: "Sin ítems" };
      // Felipe 22-nov: primero los datos del cliente y del vehículo, después la cotización
      const ficha: any = conv.ficha ?? {};
      const nombreCli = String(i.cliente_nombre ?? ficha.nombre ?? "").trim();
      const auto = String(i.vehiculo ?? [ficha.marca, ficha.modelo].filter(Boolean).join(" ")).trim();
      const anio = Number(i.anio ?? ficha.anio ?? 0);
      const faltan: string[] = [];
      if (nombreCli.split(/\s+/).filter((w) => w.length > 1).length < 2) faltan.push("nombre y apellido");
      if (auto.split(/\s+/).filter(Boolean).length < 2) faltan.push("marca y modelo");
      if (!(anio >= 1950 && anio <= 2100)) faltan.push("año");
      // Felipe 19-dic: correo + WhatsApp. Si el cliente no ha dado correo ni dijo que prefiere no darlo, se pide antes.
      if (i.email && correoCliente({ email: i.email })) conv.ficha = { ...conv.ficha, email: i.email };
      if (i.sin_correo) conv.ficha = { ...conv.ficha, sin_correo: true };
      if (faltan.length) {
        return { ok: false, error: `Faltan datos para cotizar: ${faltan.join(", ")}.`,
          instruccion: "No envíes la cotización todavía. Pide en un solo mensaje lo que falta (y, si no los tienes, el color y la patente, aclarando que estos son opcionales). No repitas lo que el cliente ya dio." };
      }
      const total = items.filter((x: any) => !x.opcional).reduce((s: number, x: any) => s + Number(x.precio) * Number(x.cantidad), 0);
      // Felipe 1-dic: ítems fuera del catálogo (sin código), o una instrucción de Felipe en la ficha que pide aprobar,
      // dejan la cotización en borrador «por aprobar»: no se envía al cliente hasta que Felipe la apruebe.
      const codigos = new Set((await sql`select codigo from crm.catalogo where unidad = 'carclass' and activo`).map((r: any) => r.codigo));
      const fueraCatalogo = items.filter((x: any) => !x.codigo || !codigos.has(x.codigo)).map((x: any) => x.descripcion);
      const porAprobar = !!i.requiere_aprobacion || fueraCatalogo.length > 0 || /aprob/i.test(String(ficha.instruccion_felipe ?? ""));
      const INSTR = porAprobar
        ? "La cotización quedó en revisión de Felipe y NO se envía todavía. Dile al cliente en una línea que la estás terminando de revisar y se la envías por aquí en cuanto esté lista. No des el total, el detalle ni plazos como «hoy mismo»."
        : "El PDF de la cotización se envía solo, después de tu mensaje. Di en una línea que le envías la cotización con el total y la vigencia de 7 días; nunca pegues links ni copies el detalle completo.";
      if (!escribir) return { ok: true, data: { simulado: true, numero: "CC-2611-SIM", total, por_aprobar: porAprobar, fuera_catalogo: fueraCatalogo, instruccion: INSTR } };
      const estado = porAprobar || o.modo !== "activo" ? "borrador" : "enviada";
      const g = await guardarCotizacion(sql, conv, {
        cliente_nombre: nombreCli, email: i.email ?? ficha.email ?? null, vehiculo: auto, anio, color: i.color ?? ficha.color ?? null,
        patente: i.patente ?? ficha.patente ?? null, items: items.map((x: any) => ({ codigo: x.codigo ?? null, descripcion: x.descripcion, precio: Number(x.precio), cantidad: Number(x.cantidad), opcional: !!x.opcional })),
        notas: i.notas ?? null,
      }, { estado, aprobacion: porAprobar ? "pendiente" : null, autor: AUTOR, ahora });
      if (porAprobar) {
        const quien = clienteCorto(nombreCli);
        await sql`select core.push(${`Cotización por aprobar · ${quien}`}, ${`${g.numero} · $${g.total.toLocaleString("es-CL")} · ${auto}. Revísala y apruébala en Instrucciones al asesor.`},
                                   ${`#/conversaciones/${conv.id}`}, ${`cot_aprobar:${g.id}:${g.total}`})`;
        return { ok: true, data: { numero: g.numero, total: g.total, por_aprobar: true, fuera_catalogo: fueraCatalogo, instruccion: INSTR } };
      }
      if (estado === "borrador" && conv.oportunidad_id) await moverACotizado(sql, conv.oportunidad_id, g.numero, g.total, AUTOR, ahora);
      return {
        ok: true,
        data: { numero: g.numero, total: g.total, vigencia: g.vigencia, cotizacion_id: g.id, actualizada: g.actualizada, documento: { url: g.url, nombre: g.archivo, numero: g.numero, vehiculo: auto }, instruccion: INSTR + (correoCliente(conv.ficha) ? " Menciona que también se la envías a su correo." : conv.ficha?.sin_correo ? "" : " En el mismo mensaje pide su correo para enviarle también la cotización por correo (si prefiere no darlo, no insistas).") },
      };
    },

    async proponer_horarios(i) {
      const [recepcion, cupos, plazos, retiro, transferencia] = await Promise.all([
        parametro(sql, "carclass.recepcion"), parametro(sql, "carclass.cupos"), parametro(sql, "carclass.plazos"),
        parametro(sql, "carclass.retiro"), parametro(sql, "carclass.transferencia"),
      ]);
      const servicio = i.servicio as string;
      const hoy = partesChile(ahora);
      // Hiendcar pide unos 3 días de anticipación (16-nov-2026); configurable en carclass.cupos.anticipacion_dias
      const anticipacion = Number(cupos?.anticipacion_dias ?? 3);
      let fecha = sumarDias(hoy.fecha, anticipacion + (hoy.hora >= 16 ? 1 : 0));
      if (i.desde && /^\d{4}-\d{2}-\d{2}$/.test(i.desde) && i.desde > fecha) fecha = i.desde;
      const citas = await sql`select inicio, servicio from wa.citas where estado in ('reservada','confirmada') and inicio >= now() - interval '7 days' and inicio < now() + interval '40 days'`;
      const semanaDe = (f: string) => { const d = new Date(`${f}T12:00:00Z`); const dow = (d.getUTCDay() + 6) % 7; return sumarDias(f, -dow); };
      const usadosSemana = (f: string, s: string) => citas.filter((c: any) => c.servicio === s && semanaDe(partesChile(new Date(c.inicio)).fecha) === semanaDe(f)).length;
      const usadosDia = (f: string, s: string) => citas.filter((c: any) => c.servicio === s && partesChile(new Date(c.inicio)).fecha === f).length;
      const tope = (s: string, f: string) => {
        if (s === "ceramico") return usadosSemana(f, "ceramico") < Number(cupos?.ceramico_semana ?? 2);
        if (s === "ppf_frontal") return usadosSemana(f, "ppf_frontal") < Number(cupos?.ppf_frontal_semana ?? 2);
        if (s === "laminas") return usadosDia(f, "laminas") < Number(cupos?.laminas_dia ?? 1);
        return true;
      };
      const opciones: { inicio_local: string; texto: string }[] = [];
      for (let k = 0; k < 30 && opciones.length < 2; k++) {
        const f = sumarDias(fecha, k);
        const dow = new Date(`${f}T12:00:00Z`).getUTCDay();
        if (dow === 0 || dow === 6) continue;
        if (!tope(servicio, f)) continue;
        const horas = dow === 5 ? ["10:00", "14:00"] : ["10:00", "15:00"];
        for (const h of horas) {
          if (opciones.length >= 2) break;
          const inst = instanteChile(f, h);
          if (citas.some((c: any) => Math.abs(new Date(c.inicio).getTime() - inst.getTime()) < 60 * 60_000)) continue;
          // Dos opciones en días distintos cuando se puede
          if (opciones.length === 1 && opciones[0].inicio_local.startsWith(f)) continue;
          opciones.push({ inicio_local: `${f}T${h}`, texto: textoFecha(inst) });
        }
      }
      const lugares = (recepcion?.lugares ?? []).map((l: any) => ({ codigo: l.codigo, como_decirlo: l.como_decirlo ?? `${l.nombre}, ${l.direccion}`, direccion: l.direccion, nota: l.nota }));
      const datos = transferencia ? {
        titular: transferencia.titular, rut: transferencia.rut, banco: transferencia.banco, tipo_cuenta: transferencia.tipo_cuenta,
        numero_cuenta: transferencia.numero_cuenta, correo_comprobante: transferencia.correo_comprobante,
      } : null;
      return {
        ok: true,
        data: {
          opciones,
          sin_cupo_cercano: opciones.length === 0,
          lugar_preferido: recepcion?.preferido ?? "taller",
          lugares,
          horario_recepcion: recepcion?.horario,
          plazos_aproximados_dias: plazos ? { ceramico: plazos.ceramico, ppf_frontal: plazos.ppf_frontal, ppf_total: plazos.ppf_total, laminas: plazos.laminas, nota: "aproximados, según el vehículo" } : null,
          // La condición de costo del retiro es interna: el asesor la aplica, pero nunca la menciona al cliente
          retiro: retiro ? { zonas: retiro.zonas ?? retiro.comunas_sin_costo, regla_interna: retiro.regla_agente, como_decirlo: retiro.como_decirlo ?? null } : null,
          pago: transferencia?.pago ?? null,
          datos_transferencia: datos,
          regla: recepcion?.regla_cliente ?? "Con clientes de Carclass nunca menciones NOM: di «nuestra oficina».",
        },
      };
    },

    async reservar_cita(i) {
      const m = String(i.inicio).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
      if (!m) return { ok: false, error: "Formato de inicio inválido (YYYY-MM-DDTHH:MM)" };
      const inst = instanteChile(m[1], m[2]);
      if (inst.getTime() < ahora.getTime()) return { ok: false, error: "La fecha ya pasó" };
      const recepcion = await parametro(sql, "carclass.recepcion");
      const lugar = (recepcion?.lugares ?? []).find((l: any) => l.codigo === i.lugar);
      if (!escribir) return { ok: true, data: { simulado: true, inicio: textoFecha(inst), lugar: lugar?.como_decirlo ?? i.lugar, estado: "reservada, pendiente de validar la transferencia" } };
      const choque = await sql`select 1 from wa.citas where estado in ('reservada','confirmada') and abs(extract(epoch from (inicio - ${inst}))) < 3600`;
      if (choque.length) return { ok: false, error: "Ese horario ya no está disponible: vuelve a llamar a proponer_horarios." };
      await sql`insert into wa.citas (conversacion_id, oportunidad_id, unidad, tipo, servicio, inicio, lugar, email_cliente)
                values (${conv.id}::uuid, ${conv.oportunidad_id}::uuid, 'carclass', ${i.lugar === "retiro" ? "retiro" : "recepcion"}, ${i.servicio},
                        ${inst}, ${lugar?.direccion ?? i.lugar}, ${i.email_cliente ?? null})`;
      await sql`select core.api_crear_tarea(${sql.json({
        titulo: `[WhatsApp] Cita ${textoFecha(inst)} · ${conv.nombre ?? conv.telefono_norm ?? ""}`,
        descripcion: `Servicio: ${i.servicio} · Lugar: ${lugar?.direccion ?? i.lugar} · Correo: ${i.email_cliente ?? "—"}. Crear el evento en el calendario e invitar al cliente; confirmar con Hiendcar.`,
        unidad: "carclass", responsable: "Felipe", vence: partesChile(ahora).fecha, prioridad: "alta", oportunidad_id: conv.oportunidad_id, empresa_id: conv.empresa_id,
      } as any)}, ${AUTOR})`;
      await moverEtapa("agendado", { proxima_accion: "Recepción del vehículo", proxima_fecha: m[1] });
      return { ok: true, data: { inicio: textoFecha(inst), lugar: lugar?.como_decirlo ?? i.lugar, estado: "reservada, pendiente de validar la transferencia" } };
    },

    async registrar_comprobante(i) {
      if (!escribir) return { ok: true, data: { simulado: true, estado: "pendiente de validación" } };
      const media = await sql`select id, tipo from wa.mensajes where conversacion_id = ${conv.id}::uuid and direccion = 'entrante' and tipo in ('image','document') order by enviado_en desc limit 1`;
      await sql`select core.api_crear_tarea(${sql.json({
        titulo: `[WhatsApp] Validar reserva ${i.monto ? "$" + Number(i.monto).toLocaleString("es-CL") : "$50.000"} · ${conv.nombre ?? conv.telefono_norm ?? ""}`,
        descripcion: `Comprobante recibido por WhatsApp (mensaje ${media[0]?.id ?? "?"}). ${i.nota ?? ""}`.trim(),
        unidad: "carclass", responsable: "Felipe", vence: partesChile(ahora).fecha, prioridad: "alta", oportunidad_id: conv.oportunidad_id, empresa_id: conv.empresa_id,
      } as any)}, ${AUTOR})`;
      if (conv.oportunidad_id) {
        await sql`insert into crm.actividades (oportunidad_id, empresa_id, tipo, resultado, nota, autor)
                  values (${conv.oportunidad_id}::uuid, ${conv.empresa_id}::uuid, 'whatsapp', 'comprobante', 'Comprobante de reserva recibido (pendiente de validación)', ${AUTOR})`;
      }
      return { ok: true, data: { estado: "pendiente de validación" } };
    },

    async programar_seguimiento(i) {
      // Plan por unidad (carclass.seguimiento, blackgps.seguimiento…); si la unidad no tiene, el de Carclass
      const plan = (await parametro(sql, `${conv.unidad ?? "carclass"}.seguimiento`)) ?? (await parametro(sql, "carclass.seguimiento"));
      const pasos = (plan?.pasos ?? []) as any[];
      if (!escribir) return { ok: true, data: { simulado: true, pasos: pasos.length } };
      await sql`update wa.seguimientos set estado = 'cancelado' where conversacion_id = ${conv.id}::uuid and estado = 'pendiente'`;
      for (const p of pasos) {
        const n = parseInt(String(p.a));
        const ms = String(p.a).endsWith("h") ? n * 3600_000 : n * 86_400_000;
        const canal = p.accion === "marcar_perdida" ? "marcar_perdida" : p.canal;
        await sql`insert into wa.seguimientos (conversacion_id, cuando, canal, plantilla, idea)
                  values (${conv.id}::uuid, ${new Date(ahora.getTime() + ms)}, ${canal}, ${p.plantilla ?? null}, ${i.idea})`;
      }
      return { ok: true, data: { programados: pasos.map((p) => p.a) } };
    },

    async traspasar_humano(i) {
      if (!escribir) return { ok: true, data: { simulado: true, instruccion: INSTR_TRASPASO } };
      await sql`select core.api_crear_tarea(${sql.json({
        titulo: `[WhatsApp] ${i.motivo} · ${conv.nombre ?? conv.telefono_norm ?? ""}`,
        descripcion: i.nota, unidad: conv.unidad ?? "grupo", responsable: "Felipe",
        vence: partesChile(ahora).fecha, prioridad: i.prioridad ?? "alta", oportunidad_id: conv.oportunidad_id, empresa_id: conv.empresa_id,
      } as any)}, ${AUTOR})`;
      // La pausa no se pone aquí: bloqueaba la propia despedida del asesor (caso Elantra 23-dic)
      conv.traspasada = true;
      if (conv.oportunidad_id) {
        await sql`insert into crm.actividades (oportunidad_id, empresa_id, tipo, resultado, nota, autor)
                  values (${conv.oportunidad_id}::uuid, ${conv.empresa_id}::uuid, 'nota', 'traspaso', ${`${i.motivo}: ${i.nota}`}, ${AUTOR})`;
      }
      return { ok: true, data: { traspasado: true, agente_pausado_horas: 12, instruccion: INSTR_TRASPASO } };
    },

    async marcar_personal() {
      if (!escribir) return { ok: true, data: { simulado: true } };
      await sql`update wa.conversaciones set estado = 'personal', ficha = '{}'::jsonb, actualizado_en = now() where id = ${conv.id}::uuid`;
      await sql`delete from wa.mensajes where conversacion_id = ${conv.id}::uuid`;
      await sql`delete from wa.borradores where conversacion_id = ${conv.id}::uuid`;
      if (conv.telefono_norm) {
        await sql`insert into wa.contactos_personales (telefono_norm, nombre, origen, tipo) values (${conv.telefono_norm}, ${conv.nombre}, 'manual', 'personal')
                  on conflict (telefono_norm) do nothing`;
      }
      return { ok: true, data: { personal: true } };
    },

    async descartar(i) {
      if (!escribir || o.modo !== "activo") return { ok: true, data: { diferido: !simular, simulado: simular, nota: "Se aplica cuando Felipe aprueba." } };
      if (!conv.oportunidad_id) return { ok: false, error: "Sin oportunidad" };
      await sql`select core.api_mover_etapa(${sql.json({ oportunidad_id: conv.oportunidad_id, estado: "perdida", motivo_codigo: i.motivo_codigo, motivo: i.nota ?? i.motivo_codigo } as any)}, ${AUTOR})`;
      return { ok: true };
    },
  };

  Object.assign(impl, crearNom(sql, conv, escribir));

  return async function ejecutar(nombre: string, input: unknown): Promise<Resultado> {
    const f = impl[nombre];
    if (!f) return { ok: false, error: `Herramienta desconocida: ${nombre}` };
    if (o.modo === "observar" && !simular && !["asignar_unidad", "actualizar_ficha", "consultar_catalogo", "consultar_ppf_modelo", "consultar_stock_nom", "traspasar_humano", "marcar_personal", ...NOM_SOLO_LECTURA].includes(nombre)) {
      return { ok: false, error: "Modo observar: esta acción no está habilitada; traspasa a Felipe." };
    }
    try {
      return await f((input ?? {}) as any);
    } catch (e) {
      return { ok: false, error: String((e as any)?.message ?? e).slice(0, 300) };
    }
  };
}

// Herramientas que delatan que el agente no debe enviar nada al cliente
export const SILENCIOSAS = new Set(["marcar_personal"]);
