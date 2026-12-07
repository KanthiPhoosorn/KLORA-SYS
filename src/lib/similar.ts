// Similar-photo check (flag only). A 64-bit difference hash (9x8 greyscale, left pixel brighter than its right
// neighbour) of the photo as uploaded, compared with the hashes of photos that belong to OTHER lots. Staff-only: the
// result is shown on the claim case page and its printed report, never on the QR pages or to the claimant, and it never
// blocks an upload. The hash is taken from the uploaded bytes, before the lot stamp, and the stamp code never recomputes it.
import sharp from "sharp";
import { and, eq, inArray, isNotNull, ne, or } from "drizzle-orm";
import { db } from "./db";
import { packPhotos, claimPhotos } from "./db/schema";

export const SIMILAR_MAX_DISTANCE = 10;
export const SIMILAR_MAX_MATCHES = 3;

let warned = 0;
const warn = (e: unknown) => { if (Date.now() - warned > 60_000) { warned = Date.now(); console.warn("[similar] skipped:", String((e as Error)?.message ?? e).slice(0, 160)); } };

/** 16 hex chars, or null when the image cannot be read. */
export async function dhashOf(input: Buffer): Promise<string | null> {
  try {
    const px = await sharp(input, { failOn: "none" }).rotate().resize(9, 8, { fit: "fill" }).greyscale().raw().toBuffer();
    if (px.length < 72) return null;
    let bits = 0n;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
    return bits.toString(16).padStart(16, "0");
  } catch (e) { warn(e); return null; }
}

export function hamming(a: string, b: string): number {
  let x = BigInt("0x" + a) ^ BigInt("0x" + b), n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/** Ids (at most 3, closest first) of photos on OTHER lots whose hash is within 10 bits. `lotId` is the lot the new photo
 *  belongs to when it is already known; a pack or harvest photo is not attached yet, so it is compared with every
 *  attached photo and a same-lot match is filtered out when the case page reads it. Never throws. */
export async function findSimilar(hash: string | null, lotId?: string | null): Promise<string | null> {
  if (!hash) return null;
  try {
    const packs = await db.select({ id: packPhotos.id, h: packPhotos.dhash }).from(packPhotos).where(and(isNotNull(packPhotos.dhash), isNotNull(packPhotos.batchId), lotId ? ne(packPhotos.batchId, lotId) : undefined));
    const claims = await db.select({ id: claimPhotos.id, h: claimPhotos.dhash }).from(claimPhotos).where(and(isNotNull(claimPhotos.dhash), lotId ? ne(claimPhotos.batchId, lotId) : undefined));
    const hit = [...packs, ...claims]
      .map((r) => ({ id: r.id, d: hamming(hash, r.h!) }))
      .filter((r) => r.d <= SIMILAR_MAX_DISTANCE)
      .sort((a, b) => a.d - b.d).slice(0, SIMILAR_MAX_MATCHES);
    return hit.length ? hit.map((r) => r.id).join(",") : null;
  } catch (e) { warn(e); return null; }
}

/** The hash and the matches for a new upload: `{ dhash, similarTo }`, both null on any failure. */
export async function similarFields(data: Buffer, lotId?: string | null): Promise<{ dhash: string | null; similarTo: string | null }> {
  const dhash = await dhashOf(data);
  return { dhash, similarTo: await findSimilar(dhash, lotId) };
}

/** Staff view: for each photo id, the OTHER lots its similar_to matches belong to. Empty when none. */
export async function similarLotsOf(photoIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!photoIds.length) return out;
  try {
    const own = [
      ...(await db.select({ id: packPhotos.id, lot: packPhotos.batchId, s: packPhotos.similarTo }).from(packPhotos).where(and(inArray(packPhotos.id, photoIds), isNotNull(packPhotos.similarTo)))),
      ...(await db.select({ id: claimPhotos.id, lot: claimPhotos.batchId, s: claimPhotos.similarTo }).from(claimPhotos).where(and(inArray(claimPhotos.id, photoIds), isNotNull(claimPhotos.similarTo)))),
    ];
    if (!own.length) return out;
    const matchIds = [...new Set(own.flatMap((r) => r.s!.split(",")))];
    const lots = new Map<string, string>();
    for (const r of await db.select({ id: packPhotos.id, lot: packPhotos.batchId }).from(packPhotos).where(inArray(packPhotos.id, matchIds))) if (r.lot) lots.set(r.id, r.lot);
    for (const r of await db.select({ id: claimPhotos.id, lot: claimPhotos.batchId }).from(claimPhotos).where(inArray(claimPhotos.id, matchIds))) lots.set(r.id, r.lot);
    for (const r of own) {
      const l = [...new Set(r.s!.split(",").map((m) => lots.get(m)).filter((x): x is string => !!x && x !== r.lot))];
      if (l.length) out.set(r.id, l);
    }
  } catch (e) { warn(e); }
  return out;
}
