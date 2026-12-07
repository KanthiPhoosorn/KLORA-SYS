import { NextResponse } from "next/server";
import { getClaimByToken } from "@/lib/claims";
import { clientIp, tooMany } from "@/lib/rate-limit";
import { keyOf, sendClaimCode, type VerifyMode } from "@/lib/verify";

// POST /api/claims/[id]/reply-otp { k } — the claimant (private token) asks for a fresh code, sent to the email or
// phone saved with the case, to answer a need_info request. Same code rules and limits as the first report.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const claim = await getClaimByToken((await params).id, String(body.k ?? ""));
  if (!claim) return NextResponse.json({ error: "ไม่พบเคสนี้" }, { status: 404 });
  if (claim.status !== "need_info") return NextResponse.json({ error: "เคสนี้ไม่ได้รอข้อมูลเพิ่ม" }, { status: 409 });
  const mode: VerifyMode = claim.verifiedVia === "sms" ? "sms" : "email";
  const key = keyOf(mode, claim.claimantPhone, claim.claimantEmail);
  if (!key) return NextResponse.json({ error: "ส่งรหัสยืนยันไม่ได้" }, { status: 400 });
  const r = await sendClaimCode(mode, key, { phone: claim.claimantPhone, email: claim.claimantEmail }, clientIp(req));
  if (!r.ok) return r.status === 429 ? tooMany(r.retryAfter ?? 60) : NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, mode });
}
