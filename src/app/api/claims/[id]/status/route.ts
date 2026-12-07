import { NextResponse } from "next/server";
import { claimGate } from "@/lib/claims-gate";
import { changeClaimStatus } from "@/lib/claims";

// POST /api/claims/[id]/status { to, note?, visible? } — the farm, the lot's carrier or KYN moves the case along.
// A note is required for need_info and closed; the need_info text is always shown to the claimant.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await claimGate((await params).id);
  if (!g.ok) return g.res;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const r = await changeClaimStatus(g.claim, g.actor, String(body.to ?? ""), body.note, body.visible);
  return r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true });
}
