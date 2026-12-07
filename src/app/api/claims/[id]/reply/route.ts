import { NextResponse } from "next/server";
import { getClaimByToken, addClaimantReply, validUploadKey } from "@/lib/claims";
import { clientIp, rateLimit, tooMany } from "@/lib/rate-limit";
import { keyOf, checkClaimCode, type VerifyMode } from "@/lib/verify";

// POST /api/claims/[id]/reply { k, uploadKey, text, code } — the claimant answers a need_info request: text, up to 3
// photos (uploaded first with POST /api/claims/photos under uploadKey) and a fresh code. The case goes back to reviewing.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const claim = await getClaimByToken((await params).id, String(body.k ?? ""));
  if (!claim) return NextResponse.json({ error: "ไม่พบเคสนี้" }, { status: 404 });
  if (claim.status !== "need_info") return NextResponse.json({ error: "เคสนี้ไม่ได้รอข้อมูลเพิ่ม" }, { status: 409 });
  if (!validUploadKey(body.uploadKey)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const mode: VerifyMode = claim.verifiedVia === "sms" ? "sms" : "email";
  const key = keyOf(mode, claim.claimantPhone, claim.claimantEmail);
  if (!key) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const byKey = await rateLimit(`claim-submit:key:${key}`, 5, 86400_000);
  if (!byKey.allowed) return tooMany(byKey.retryAfter);
  const byIp = await rateLimit(`claim-submit:ip:${clientIp(req)}`, 20, 86400_000);
  if (!byIp.allowed) return tooMany(byIp.retryAfter);
  if (!String(body.text ?? "").trim()) return NextResponse.json({ error: "กรุณาพิมพ์ข้อความ" }, { status: 400 });
  const code = await checkClaimCode(key, String(body.code ?? "").trim());
  if (!code.ok) return NextResponse.json({ error: code.error }, { status: code.status });
  const r = await addClaimantReply(claim, body.uploadKey, body.text);
  return "error" in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true, photos: r.photos });
}
