// Gate for the staff APIs of a case: signed in (401), the case exists (404), the account is allowed on it (403: farm of
// the lot, carrier with the lot in scope and a working account, any KYN). Server only.
import { NextResponse } from "next/server";
import { getCurrentUser } from "./auth";
import { getBatch } from "./store";
import { lotRefusal } from "./logistic-org";
import { getClaim, canSeeClaim, type Actor, type ClaimRow } from "./claims";

export async function claimGate(id: string): Promise<{ ok: true; claim: ClaimRow; actor: Actor } | { ok: false; res: NextResponse }> {
  const fail = (error: string, status: number) => ({ ok: false as const, res: NextResponse.json({ error }, { status }) });
  const user = await getCurrentUser();
  if (!user || (user.role !== "supplier" && user.role !== "logistic" && user.role !== "kyn")) return fail("กรุณาเข้าสู่ระบบ", 401);
  const claim = await getClaim(id);
  if (!claim) return fail("ไม่พบเคสนี้", 404);
  const lot = await getBatch(claim.batchId);
  if (!(await canSeeClaim(user, claim, lot))) return fail("ไม่มีสิทธิ์ใช้งานเคสนี้", 403);
  if (user.role === "logistic") {
    const refusal = await lotRefusal(user, lot);
    if (refusal) return fail(refusal, 403);
  }
  return { ok: true, claim, actor: { id: user.id, name: user.username, role: user.role } };
}
