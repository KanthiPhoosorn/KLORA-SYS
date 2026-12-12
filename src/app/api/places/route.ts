import { NextResponse } from "next/server";
import { provincesByRegion, districtsOf, subdistrictsOf, nearestPlace } from "@/lib/places";
import { lookupTambon } from "@/lib/tambon";

// GET /api/places                          → { regions: [{ name, provinces }] }
// GET /api/places?province=P               → { districts: [...] }
// GET /api/places?province=P&district=D    → { subdistricts: [{ name, postcode, lat, lng }] }
// GET /api/places?near=LAT,LNG             → { near: { label, km } | null }   the ตำบล closest to a map pin
// GET /api/places?address=TEXT             → { point: { lat, lng, precision, label } | null }   where to open the map
// Public (the sign-up forms use it), offline data only (no outside service is asked), the same for everyone, so cached.
const CACHE = { "Cache-Control": "public, max-age=86400, s-maxage=604800" };

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const near = (q.get("near") ?? "").trim();
  if (near) {
    const [lat, lng] = near.split(",").map((x) => Number(x.trim()));
    return NextResponse.json({ near: nearestPlace(lat, lng) }, { headers: CACHE });
  }
  const address = (q.get("address") ?? "").trim().slice(0, 300);
  if (q.has("address")) {
    return NextResponse.json({ point: address.length >= 4 ? lookupTambon(address) : null }, { headers: CACHE });
  }
  const province = (q.get("province") ?? "").trim();
  const district = (q.get("district") ?? "").trim();
  const body = !province ? { regions: provincesByRegion() } : !district ? { districts: districtsOf(province) } : { subdistricts: subdistrictsOf(province, district) };
  return NextResponse.json(body, { headers: CACHE });
}
