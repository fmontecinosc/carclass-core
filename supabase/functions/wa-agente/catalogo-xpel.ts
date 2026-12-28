// Catálogo web XPEL de Hiendcar (el mismo del cotizador de hiendcar.cl): precios por pieza cuando no hay planilla.
// Los montos vienen en CLP aunque digan USD (Felipe 20-dic).
import { kitsDesdePiezas, modeloCatalogo, type PreciosCatalogo } from "./calce-ppf.ts";

const BASE = "https://api.xpel.com/api/v1/WebConnect";
// [región, tipo de auto]: EE. UU., Europa, Reino Unido, Asia, Australia, Latinoamérica
const REGIONES: [number, number][] = [[1, 1], [4, 1000013], [21, 1000012], [5, 1000020], [20, 1000028], [2, 1000025]];

async function pedir(ruta: string, q: Record<string, string | number>): Promise<any[]> {
  const u = `${BASE}/${ruta}/hiendcar.cl/?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`;
  let r: Response | null = null;
  // El catálogo corta las ráfagas: hasta 4 intentos con espera
  for (let n = 0; n < 4; n++) {
    if (n) await new Promise((ok) => setTimeout(ok, 700 * n + Math.random() * 500));
    r = await fetch(u, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (r?.ok) break;
  }
  if (!r?.ok) throw new Error(`catálogo XPEL ${r?.status ?? "sin respuesta"}`);
  const j = await r.json();
  return Array.isArray(j?.response) ? j.response : [];
}

export type AutoCatalogo = PreciosCatalogo & { modelo: string };

/** Solo devuelve algo si el catálogo trae el modelo y el año pedidos con el frente completo (capó, parachoques y focos). */
export async function buscarCatalogo(marca: string, modelo: string, anio: number | null | undefined, norm: (t: string) => string): Promise<AutoCatalogo | null> {
  if (!anio) return null;
  // Región por región, en orden de prioridad. Si una falla no se sigue con la siguiente: el precio podría ser otro.
  for (const [RegionId, AutoTypeId] of REGIONES) {
    const q = { RegionId, AutoTypeId, Year: anio };
    const mk = (await pedir("make", q)).find((m) => norm(m.name) === norm(marca));
    if (!mk) continue;
    const mds = modeloCatalogo(modelo, await pedir("model", { ...q, makeId: mk.id }), norm).slice(0, 3);
    const listas: any[][] = [];
    for (const md of mds) {
      const qm = { ...q, makeId: mk.id, modelId: md.id };
      const subs = (await pedir("submodel", qm)).slice(0, 12);
      for (let i = 0; i < subs.length; i += 4) {
        listas.push(...await Promise.all(subs.slice(i, i + 4).map((s) => pedir("SearchParts", { ...qm, subModelId: s.id }))));
      }
    }
    // Sin saber la versión, se cotiza la más cara de las que traen el frente completo
    const kits = listas.map((l) => kitsDesdePiezas(l)).filter((k) => k.frontal).sort((a, b) => b.frontal! - a.frontal!);
    if (kits.length) return { ...kits[0], modelo: `${mk.name} ${String(mds[0].name).replace(/\(.*?\)/g, "").trim()} ${anio}` };
  }
  return null;
}
