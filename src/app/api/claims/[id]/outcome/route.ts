import { NextResponse } from "next/server";
import { claimGate } from "@/lib/claims-gate";
import { saveClaimOutcome } from "@/lib/claims";

// POST /api/claims/[id]/outcome { sentTo, sentToText?, sentAt, outcome, outcomeAmount, outcomeNote } — KYN and the lot's
// carrier record where the case was sent and the answer; the farm gets 403 (it reads the block). One history row per save.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await claimGate((await params).id);
  if (!g.ok) return g.res;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const r = await saveClaimOutcome(g.claim, g.actor, body);
  return "error" in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true, changed: r.changed });
}
