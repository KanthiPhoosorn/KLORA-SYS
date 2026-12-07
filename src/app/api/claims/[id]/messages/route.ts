import { NextResponse } from "next/server";
import { claimGate } from "@/lib/claims-gate";
import { addClaimMessage } from "@/lib/claims";

// POST /api/claims/[id]/messages { text, visible? } — a message on the case. `visible: true` lets the claimant read it
// on their private page; the default is staff only.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await claimGate((await params).id);
  if (!g.ok) return g.res;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const r = await addClaimMessage(g.claim, g.actor, body.text, body.visible);
  return r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true });
}
