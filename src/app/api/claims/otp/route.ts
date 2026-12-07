import { NextResponse } from "next/server";
import { getBatch } from "@/lib/store";
import { clientIp, tooMany } from "@/lib/rate-limit";
import { verifyMode, keyOf, normalizeEmail, normalizePhone, sendClaimCode } from "@/lib/verify";

// POST /api/claims/otp { batchId, phone, email? } — public: sends the 6-digit code that proves who reports a claim.
// Email mode (default): the code goes to the email. SMS mode (SMS_PROVIDER set): to the phone.
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const mode = verifyMode();
  const phone = normalizePhone(String(body.phone ?? ""));
  const email = normalizeEmail(String(body.email ?? ""));
  if (!phone) return NextResponse.json({ error: "เบอร์โทรไม่ถูกต้อง" }, { status: 400 });
  if (mode === "email" && !email) return NextResponse.json({ error: "กรุณากรอกอีเมลสำหรับรับรหัสยืนยัน" }, { status: 400 });
  const key = keyOf(mode, phone, email);
  if (!key) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const lot = await getBatch(String(body.batchId ?? ""));
  if (!lot) return NextResponse.json({ error: "ไม่พบรหัสสินค้านี้" }, { status: 404 });
  if (lot.cancelledAt) return NextResponse.json({ error: "รายการนี้ถูกยกเลิกแล้ว" }, { status: 409 });
  const r = await sendClaimCode(mode, key, { phone, email }, clientIp(req));
  if (!r.ok) return r.status === 429 ? tooMany(r.retryAfter ?? 60) : NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, mode });
}
