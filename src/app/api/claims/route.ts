import { NextResponse } from "next/server";
import { getBatch, activePrintOf } from "@/lib/store";
import { createClaim, pendingClaimPhotoIds, validUploadKey } from "@/lib/claims";
import { CLAIM_CAUSES, CONSENT_VERSION, MAX_CLAIM_DESCRIPTION } from "@/lib/claims-meta";
import { verifyMode, keyOf, normalizeEmail, normalizePhone, checkClaimCode } from "@/lib/verify";
import { clientIp, rateLimit, tooMany } from "@/lib/rate-limit";
import { unitOf, UNIT_LABEL } from "@/lib/produce";

// POST /api/claims — public: a buyer reports a problem with a lot from its QR page. No account: the buyer proves an
// email (or phone, in SMS mode) with a 6-digit code, ticks the consent and sends at least one photo. Answers with the
// case number and a private follow-up link (/claim/[id]?k=<token>); only sha256(token) is stored.
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

  const lot = await getBatch(String(body.batchId ?? ""));
  if (!lot) return bad("ไม่พบรหัสสินค้านี้", 404);
  if (lot.cancelledAt) return bad("รายการนี้ถูกยกเลิกแล้ว", 409);
  const uploadKey = body.uploadKey;
  if (!validUploadKey(uploadKey)) return bad("ข้อมูลไม่ถูกต้อง");
  if (body.consent !== true || body.consentVersion !== CONSENT_VERSION) return bad("กรุณายอมรับการใช้ข้อมูลก่อนส่งเรื่อง");
  const cause = String(body.cause ?? "");
  if (!CLAIM_CAUSES.some((c) => c.v === cause)) return bad("กรุณาเลือกสาเหตุ");
  const name = String(body.name ?? "").trim();
  if (!name || name.length > 80) return bad("กรุณากรอกชื่อผู้แจ้ง");
  const phone = normalizePhone(String(body.phone ?? ""));
  if (!phone) return bad("เบอร์โทรไม่ถูกต้อง");
  const mode = verifyMode();
  const email = normalizeEmail(String(body.email ?? ""));
  if (mode === "email" && !email) return bad("กรุณากรอกอีเมล");
  const description = String(body.description ?? "").trim();
  if (description.length > MAX_CLAIM_DESCRIPTION) return bad(`รายละเอียดยาวเกินไป (ไม่เกิน ${MAX_CLAIM_DESCRIPTION} ตัวอักษร)`);
  const qty = body.damagedQty === "" || body.damagedQty == null ? null : Number(body.damagedQty);
  if (qty != null && (!Number.isFinite(qty) || qty < 0 || qty > 1_000_000)) return bad("จำนวนที่เสียหายไม่ถูกต้อง");
  if (!(await pendingClaimPhotoIds(uploadKey, lot.id)).length) return bad("กรุณาแนบรูปอย่างน้อย 1 รูป");

  // limits: 5 a day per phone-or-email, 20 a day per IP
  const key = keyOf(mode, phone, email)!;
  const byKey = await rateLimit(`claim-submit:key:${key}`, 5, 86400_000);
  if (!byKey.allowed) return tooMany(byKey.retryAfter);
  const byIp = await rateLimit(`claim-submit:ip:${clientIp(req)}`, 20, 86400_000);
  if (!byIp.allowed) return tooMany(byIp.retryAfter);

  const code = await checkClaimCode(key, String(body.code ?? "").trim());
  if (!code.ok) return bad(code.error, code.status);

  const print = await activePrintOf(lot.id);
  const made = await createClaim({
    batch: lot, carrierOrg: lot.carrierOrg ?? print?.orgCode ?? null, uploadKey, cause,
    damagedQty: qty, damagedUnit: qty != null ? String(body.damagedUnit ?? UNIT_LABEL[unitOf(lot)]).slice(0, 12) : null,
    description: description || null, name, phone, email, verifiedVia: mode, consentVersion: CONSENT_VERSION,
  });
  return NextResponse.json({ id: made.id, link: `/claim/${made.id}?k=${made.token}` }, { status: 201 });
}
