// Thai administrative places for the address pickers (ภาค → จังหวัด → อำเภอ/เขต → ตำบล/แขวง → รหัสไปรษณีย์),
// from KYN's "รหัสไปรษณีย์ (แยกภาค)" sheet (data/master/postcodes, 18 Oct 2026) built into places-data.json by
// scripts/gen-places.mjs. Server only — the forms ask /api/places one level at a time.
import data from "./places-data.json";

type Compact = { r: [string, number[]][]; p: string[]; d: [string, number][]; s: [string, number, string, number | null, number | null][] };
const { r: REG, p: PROV, d: DIST, s: SUB } = data as unknown as Compact;
const th = (a: string, b: string) => a.localeCompare(b, "th");

/** The six regions (ภาค) as the sheet's tabs group them, provinces in Thai order */
export const REGIONS: { name: string; provinces: string[] }[] = REG.map(([name, ps]) => ({ name, provinces: ps.map((i) => PROV[i]) }));
export const provincesByRegion = () => REGIONS;

export function districtsOf(province: string): string[] {
  const pi = PROV.indexOf(province);
  if (pi < 0) return [];
  return DIST.filter((d) => d[1] === pi).map((d) => d[0]).sort(th);
}

/** A ตำบล with its postcode, and roughly where it is (for opening the map picker there) */
export interface SubdistrictPlace { name: string; postcode: string; lat: number | null; lng: number | null }
export function subdistrictsOf(province: string, district: string): SubdistrictPlace[] {
  const pi = PROV.indexOf(province);
  const di = DIST.findIndex((d) => d[1] === pi && d[0] === district);
  if (di < 0) return [];
  return SUB.filter((s) => s[1] === di).map(([name, , postcode, lat, lng]) => ({ name, postcode, lat, lng })).sort((a, b) => th(a.name, b.name));
}

/** A picked place, checked against the sheet — the server never trusts the form's postcode. */
export function placeOf(province?: string, district?: string, subdistrict?: string): SubdistrictPlace | null {
  if (!province || !district || !subdistrict) return null;
  return subdistrictsOf(province, district).find((s) => s.name === subdistrict) ?? null;
}

/** The ตำบล whose centre is closest to a point, to tell people in words where their pin is
 *  ("ใกล้ ต.ท่าสุด อ.เมืองเชียงราย จ.เชียงราย"). Centres only, so it is "near", not "inside". */
export function nearestPlace(lat: number, lng: number): { label: string; km: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const k = Math.cos((lat * Math.PI) / 180);
  let best = -1, bestD = Infinity;
  for (let i = 0; i < SUB.length; i++) {
    const la = SUB[i][3], ln = SUB[i][4];
    if (la == null || ln == null) continue;
    const dy = la - lat, dx = (ln - lng) * k;
    const d = dy * dy + dx * dx;
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best < 0) return null;
  const km = Math.sqrt(bestD) * 111.32;
  if (km > 30) return null; // the sea or another country: no Thai ตำบล nearby
  const [sub, di] = SUB[best];
  const [dist, pi] = DIST[di];
  const prov = PROV[pi];
  const bkk = prov === "กรุงเทพมหานคร";
  return { label: `${bkk ? "แขวง" : "ต."}${sub} ${bkk ? "เขต" : "อ."}${dist} ${bkk ? "" : "จ."}${prov}`.replace(/\s+/g, " ").trim(), km: Math.round(km * 10) / 10 };
}
