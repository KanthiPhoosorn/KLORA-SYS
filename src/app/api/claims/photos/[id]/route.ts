import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getBatch } from "@/lib/store";
import { lotScope } from "@/lib/logistic-org";
import { getClaimPhotoFile, getClaimByToken, deletePendingClaimPhoto, validUploadKey } from "@/lib/claims";

// GET /api/claims/photos/[id] — a claim photo. Never public: the claimant opens it with the case's private token
// (?claim=CLM-…&k=…), the farm of the lot, a carrier with the lot in scope, and KYN with their login.
// DELETE ?key=<upload_key> — the claimant takes back a photo that is not submitted yet.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = /^CP-[A-Z0-9]{8,20}$/.test(id) ? await getClaimPhotoFile(id) : null;
  const gone = new Response("not found", { status: 404 });
  if (!p) return gone;
  const url = new URL(req.url);
  let ok = false;
  const claimId = url.searchParams.get("claim"); const k = url.searchParams.get("k");
  if (claimId && k && p.claimId === claimId) ok = !!(await getClaimByToken(claimId, k));
  if (!ok) {
    const u = await getCurrentUser();
    const lot = u ? await getBatch(p.batchId) : null;
    if (u && lot) ok = u.role === "kyn" || (u.role === "supplier" && u.supplierId === lot.supplierId) || (u.role === "logistic" && (await lotScope(u))(lot));
  }
  if (!ok) return gone;
  return new Response(Buffer.from(p.data, "base64"), { headers: { "Content-Type": p.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const key = new URL(req.url).searchParams.get("key");
  const ok = validUploadKey(key) ? await deletePendingClaimPhoto(id, key) : false;
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "ลบรูปนี้ไม่ได้" }, { status: 404 });
}
