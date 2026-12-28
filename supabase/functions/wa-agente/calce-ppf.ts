// Calce del auto que pide el cliente con el nombre de la planilla o del catálogo XPEL. Funciones puras (sin red ni base).

const CARROCERIA = /^(sedan|hatchback|hatch|hb|coupe|sportback|cabrio|cabriolet|convertible|roadster|spyder|spider|touring|suv|puertas|ptas|\dp|\d)$/;
// Un año de fabricación, salvo que la marca use ese número como modelo (Peugeot 2008, 3008, 5008)
const esAnio = (w: string, anio?: number | null) => /^(19[5-9]\d|20[0-4]\d)$/.test(w) && (!anio || Number(w) === anio || w !== "2008");
// Versión o motor: no define el modelo (S60 «B4», X5 «xdrive», 5008 «allure», Spark «lt 1 0»). Una letra suelta NO
// entra: en «Model S», «Model Y L» o «X5 M» cambia el auto.
const VERSION = /^([a-z]\d{1,2}|\d{1,3}[a-z]{0,2}|\d{4}cc|4x[24]|awd|fwd|rwd|4wd|2wd|at|mt|cvt|tsi|tfsi|tdi|gdi|crdi|hdi|bluehdi|puretech|hev|phev|mhev|hybrid|hibrido|turbo|xdrive|sdrive|quattro|4matic|lt|ls|ltz|ex|lx|sx|gls|gl|glx|allure|active|premier|exclusive|advance|sense|limited|inscription|momentum|pop|plus|full)$/;

/** Marca + modelo sin carrocería, año ni versión. null si no queda nada del modelo (jamás se busca solo por la marca). */
export function baseModelo(marca: string[], modelo: string[], anio?: number | null): string[] | null {
  const [primera, ...resto] = modelo;
  if (!primera) return null;
  const cola = resto.filter((w) => !CARROCERIA.test(w) && !esAnio(w, anio) && !VERSION.test(w));
  const base = [primera, ...cola];
  return base.length < modelo.length ? [...marca, ...base] : null;
}

const pegar = (t: string) => t.replace(/\s+/g, "");

/** De los modelos del catálogo, el más específico con que parte lo que pidió el cliente («s60 b4» → «S60», «5008» → «5008 SUV»). */
export function modeloCatalogo<T extends { name: string }>(pedido: string, modelos: T[], norm: (t: string) => string): T[] {
  const p = norm(pedido).split(" ").filter(Boolean);
  const prefijos = new Set(p.map((_, i) => p.slice(0, i + 1).join("")));
  // «Elantra (US)» y «Elantra (Canada)» son el mismo auto en el catálogo: se devuelven todos los que empatan
  let largo = 0, mejores: T[] = [];
  for (const m of modelos) {
    const n = pegar(norm(m.name.replace(/\(.*?\)/g, " ")).replace(/ (suv|sedan)$/, ""));
    if (!prefijos.has(n) || n.length < largo) continue;
    if (n.length > largo) { largo = n.length; mejores = []; }
    mejores.push(m);
  }
  if (!largo) return [];
  // Lo que sobra debe ser versión o carrocería: «Q3 Sportback» sí es Q3; «Corolla Cross» no es Corolla
  const usado = p.findIndex((_, i) => p.slice(0, i + 1).join("").length === largo);
  const sobra = p.slice(usado + 1);
  return sobra.every((w) => CARROCERIA.test(w) || VERSION.test(w) || esAnio(w)) ? mejores : [];
}

export type PiezaCatalogo = { contentsDescription?: string; specialNote?: string | null; footNote?: string | null; price?: number };
export type PreciosCatalogo = { reducido: number | null; frontal: number | null; completo: number | null; piezas: [string, number, number][] };

const mil = (n: number) => Math.round(n / 1000) * 1000;

/** Kits desde las piezas del catálogo. Precio web = XPEL Gloss; Ultimate = Gloss / 0,7. Entre variantes de una pieza, la más cara. */
export function kitsDesdePiezas(ps: PiezaCatalogo[]): PreciosCatalogo {
  const max: Record<string, number> = {};
  const poner = (k: string, v: number) => { max[k] = Math.max(max[k] ?? 0, v); };
  for (const p of ps) {
    const d = String(p.contentsDescription ?? "").toLowerCase();
    const nota = `${p.specialNote ?? ""} ${p.footNote ?? ""}`.toLowerCase();
    const v = Number(p.price);
    if (!(v > 0) || /tint|windshield|interior|wear|tail ?light|tail ?lamp|display|grille/.test(d) || /mini kit/.test(nota)) continue;
    if (/head ?(lamp|light)/.test(d)) poner("focos", v);
    else if (/bumper/.test(d)) poner(/rear/.test(d) ? "parachoques_tras" : "parachoques", v);
    else if (/full hood/.test(d) && /fender/.test(d) && /mirror/.test(d)) poner("capo_full", v);
    else if (/hood/.test(d) && /fender/.test(d) && /mirror/.test(d)) poner("capo_reducido", v);
    else if (/door/.test(d)) poner(/left/.test(nota) ? "lado_izq" : /right/.test(nota) ? "lado_der" : "lados", v);
    else if (/tailgate|trunk|hatch|liftgate|decklid/.test(d)) poner("portalon", v);
    else if (/rocker/.test(d)) poner("zocalos", v);
    else if (/a-pillar/.test(d)) poner("pilares_a", v);
    else if (/pillar/.test(d)) poner("pilares_bc", v);
    else if (/roof/.test(d)) poner("techo", v);
  }
  const s = (...k: string[]) => k.every((x) => max[x]) ? k.reduce((t, x) => t + max[x], 0) : null;
  const frontal = s("capo_full", "parachoques", "focos");
  const reducido = s("capo_reducido", "parachoques", "focos");
  const lados = max.lados ?? s("lado_izq", "lado_der");
  // El auto completo solo vale si el catálogo trae TODA la carrocería; si falta algo queda «a confirmar»
  const completo = frontal && lados && max.portalon && max.parachoques_tras && max.techo
    ? frontal + lados + max.portalon + max.parachoques_tras + max.techo + (max.zocalos ?? 0) + (max.pilares_a ?? 0) + (max.pilares_bc ?? 0) : null;
  const NOMBRES: [string, string][] = [["capo_reducido", "Capó, guardabarros y espejos (reducido)"], ["capo_full", "Capó, guardabarros y espejos"], ["parachoques", "Parachoques frontal"],
    ["focos", "Focos frontales"], ["lados", "Puertas y costados traseros"], ["lado_izq", "Puertas y costado trasero, lado izquierdo"], ["lado_der", "Puertas y costado trasero, lado derecho"],
    ["pilares_a", "Pilares A y borde de techo"], ["pilares_bc", "Pilares B y C"], ["techo", "Techo"], ["portalon", "Portalón o maletero"], ["parachoques_tras", "Parachoques trasero"], ["zocalos", "Zócalos laterales"]];
  return { reducido: reducido && mil(reducido), frontal: frontal && mil(frontal), completo: completo && mil(completo),
    piezas: NOMBRES.filter(([k]) => max[k]).map(([k, n]) => [n, mil(max[k]), mil(max[k] / 0.7)]) };
}
