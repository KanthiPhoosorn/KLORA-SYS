import { NextResponse } from "next/server";
import { stampLater } from "@/lib/stamp";
import { guard, forbidden } from "@/lib/api-guard";
import { addPackPhoto, getBatch, activePrintOf, countLotPhotos } from "@/lib/store";
import { lotRefusal } from "@/lib/logistic-org";
import { MAX_PACK_PHOTOS } from "@/lib/pack-photo";
import { rateLimit, tooMany } from "@/lib/rate-limit";

// POST /api/lot-photos (multipart: file, batchId, stage = "label" | "receipt", takenAt?, takenSrc?, srcHash?)
// Photos of a lot taken by someone other than the author of the round (Ploy doc 5 Dec 2026):
//   label   = the box with its QR label, before it ships. The farm that owns the lot, or a carrier with the lot in
//             its scope. Attached to the lot at once.
//   receipt = the box when the carrier takes it. Carrier only. Stays unattached until the receive PATCH sends its id
//             (photoIds); unattached ones older than a day are removed by the next upload (addPackPhoto).
// The farm is always the lot's farm (not the uploader's). Neither stage is ever shown on /t, /trace or /api/trace.
// Same size and type checks as /api/pack-photos.
const MAX = 1.5 * 1024 * 1024;
const isImage = (b: Uint8Array) =>
  (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47);

export async function POST(req: Request) {
  const g = await guard(["supplier", "logistic"]);
  if (g.deny) return g.deny;
  const user = g.user;
  const lim = await rateLimit(`lot-photos:user:${user.id}`, 60, 60 * 60 * 1000);
  if (!lim.allowed) return tooMany(lim.retryAfter);
  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const stage = form.get("stage");
  if (stage !== "label" && stage !== "receipt") return NextResponse.json({ error: "ประเภทรูปไม่ถูกต้อง" }, { status: 400 });
  const lot = await getBatch(String(form.get("batchId") ?? ""));
  if (!lot) return NextResponse.json({ error: "ไม่พบล็อตนี้" }, { status: 404 });

  // who may add which photo
  if (stage === "receipt" && user.role !== "logistic") return forbidden();
  if (user.role === "supplier" && lot.supplierId !== user.supplierId) return forbidden();
  const refused = await lotRefusal(user, lot); // a carrier: company and branch active, lot in its scope
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  if (lot.cancelledAt) return NextResponse.json({ error: "รายการนี้ถูกยกเลิกแล้ว" }, { status: 409 });
  if (!(await activePrintOf(lot.id))) return NextResponse.json({ error: stage === "receipt" ? "ต้องพิมพ์ฉลาก QR ก่อนรับของ" : "ต้องพิมพ์ฉลาก QR ก่อนถ่ายรูปกล่อง" }, { status: 409 });
  if (stage === "receipt" && lot.receivedAt) return NextResponse.json({ error: "รับของล็อตนี้แล้ว" }, { status: 409 });
  if ((await countLotPhotos(stage, lot, user.id)) >= MAX_PACK_PHOTOS) return NextResponse.json({ error: `ถ่ายได้ไม่เกิน ${MAX_PACK_PHOTOS} รูป` }, { status: 400 });

  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "กรุณาถ่ายหรือเลือกรูป" }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: "รูปใหญ่เกินไป" }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isImage(bytes)) return NextResponse.json({ error: "รองรับเฉพาะรูป JPG หรือ PNG" }, { status: 400 });
  // the capture time is what the phone says: kept only if it is a sane date (not in the future, at most 1 year old)
  const t = new Date(String(form.get("takenAt") ?? ""));
  const sane = !Number.isNaN(t.getTime()) && t.getTime() <= Date.now() + 10 * 60_000 && t.getTime() >= Date.now() - 366 * 86400_000;
  const src = form.get("takenSrc") === "exif" ? "exif" : form.get("takenSrc") === "file" ? "file" : "none";
  const photo = await addPackPhoto({
    supplierId: lot.supplierId, mime: bytes[0] === 0xff ? "image/jpeg" : "image/png", size: bytes.length,
    data: Buffer.from(bytes).toString("base64"), takenAt: sane ? t.toISOString() : undefined, takenSrc: sane ? src : "none", createdBy: user.id,
    stage, batchId: stage === "label" ? lot.id : null,
    srcHash: /^[0-9a-f]{64}$/.test(String(form.get("srcHash") ?? "")) ? String(form.get("srcHash")) : null,
  });
  if (stage === "label") stampLater(lot.id); // a receipt photo is stamped when it is attached to the lot on receive
  return NextResponse.json(photo, { status: 201 });
}
