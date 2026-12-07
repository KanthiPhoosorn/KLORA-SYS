import { NextResponse } from "next/server";
import { getBatch } from "@/lib/store";
import { addClaimPhoto, countPendingClaimPhotos, claimPhotoIntakeFull, validUploadKey, MAX_PER_KIND } from "@/lib/claims";
import { CLAIM_PHOTO_KINDS, type ClaimPhotoKind } from "@/lib/claims-meta";
import { clientIp, rateLimit, tooMany } from "@/lib/rate-limit";

// POST /api/claims/photos (multipart: file, batchId, kind = box | waybill | product, upload_key, takenAt?, takenSrc?, srcHash?)
// Public. A photo sent with a claim stays unattached (no claim yet) and is linked when POST /api/claims runs with the
// same upload_key. 1.5 MB, JPG or PNG, at most 3 per kind per upload_key, 15 per hour per IP. The answer carries
// only the photo's own id and times, never anything about other claims.
const MAX = 1.5 * 1024 * 1024;
const isImage = (b: Uint8Array) =>
  (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47);

export async function POST(req: Request) {
  const lim = await rateLimit(`claim-photo:ip:${clientIp(req)}`, 15, 60 * 60 * 1000);
  if (!lim.allowed) return tooMany(lim.retryAfter);
  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const uploadKey = form.get("upload_key");
  const kind = String(form.get("kind") ?? "") as ClaimPhotoKind;
  if (!validUploadKey(uploadKey) || !CLAIM_PHOTO_KINDS.some((k) => k.v === kind)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const lot = await getBatch(String(form.get("batchId") ?? ""));
  if (!lot) return NextResponse.json({ error: "ไม่พบรหัสสินค้านี้" }, { status: 404 });
  if (lot.cancelledAt) return NextResponse.json({ error: "รายการนี้ถูกยกเลิกแล้ว" }, { status: 409 });
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "กรุณาถ่ายหรือเลือกรูป" }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: "รูปใหญ่เกินไป" }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isImage(bytes)) return NextResponse.json({ error: "รองรับเฉพาะรูป JPG หรือ PNG" }, { status: 400 });
  if ((await countPendingClaimPhotos(uploadKey, kind)) >= MAX_PER_KIND) return NextResponse.json({ error: `แนบได้ไม่เกิน ${MAX_PER_KIND} รูปต่อหมวด` }, { status: 400 });
  if (await claimPhotoIntakeFull()) return NextResponse.json({ error: "ระบบรับรูปไม่ได้ชั่วคราว กรุณาลองใหม่ภายหลัง" }, { status: 503 });
  const t = new Date(String(form.get("takenAt") ?? ""));
  const sane = !Number.isNaN(t.getTime()) && t.getTime() <= Date.now() + 10 * 60_000 && t.getTime() >= Date.now() - 366 * 86400_000;
  const src = form.get("takenSrc") === "exif" ? "exif" : form.get("takenSrc") === "file" ? "file" : "none";
  const photo = await addClaimPhoto({
    batchId: lot.id, uploadKey, kind, mime: bytes[0] === 0xff ? "image/jpeg" : "image/png", size: bytes.length,
    data: Buffer.from(bytes).toString("base64"), takenAt: sane ? t.toISOString() : undefined, takenSrc: sane ? src : "none",
    srcHash: /^[0-9a-f]{64}$/.test(String(form.get("srcHash") ?? "")) ? String(form.get("srcHash")) : null,
  });
  return NextResponse.json(photo, { status: 201 });
}
