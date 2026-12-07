import { NextResponse } from "next/server";
import { guard } from "@/lib/api-guard";
import { getCurrentUser } from "@/lib/auth";
import { getPackPhotoFile, deletePendingPackPhoto, getBatch } from "@/lib/store";
import { lotScope } from "@/lib/logistic-org";

// GET /api/pack-photos/[id] — a packing or harvest photo. Once on a saved lot it is public (the QR page shows it);
// before that only the farm that took it can open it.
// Label (box with its label) and receipt (carrier took the parcel) photos are never public: only the farm of the lot,
// a carrier with the lot in its scope, or KYN can open them, and the person who took one before it is attached.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = /^PP-[A-Z0-9]{8,20}$/.test(id) ? await getPackPhotoFile(id) : null;
  if (!p) return new Response("not found", { status: 404 });
  const headers = (cache: string) => ({ "Content-Type": p.mime, "Cache-Control": cache, "X-Content-Type-Options": "nosniff" });
  if (p.stage === "label" || p.stage === "receipt") {
    const u = await getCurrentUser();
    if (!u) return new Response("not found", { status: 404 });
    let ok = p.createdBy === u.id;
    if (!ok && p.batchId) {
      const lot = await getBatch(p.batchId);
      if (lot) ok = u.role === "kyn" || (u.role === "supplier" && u.supplierId === lot.supplierId) || (u.role === "logistic" && (await lotScope(u))(lot));
    } else if (!ok) ok = u.role === "supplier" && u.supplierId === p.supplierId && p.stage === "label";
    if (!ok) return new Response("not found", { status: 404 });
    return new Response(Buffer.from(p.data, "base64"), { headers: headers("private, no-store") });
  }
  if (!p.batchId) {
    const u = await getCurrentUser();
    if (u?.supplierId !== p.supplierId) return new Response("not found", { status: 404 });
  }
  return new Response(Buffer.from(p.data, "base64"), { headers: headers(p.batchId ? "public, max-age=86400" : "private, no-store") });
}

// DELETE — the farm removes a photo it has not saved with a round yet (saved ones change through the edit).
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(["supplier"]);
  if (g.deny) return g.deny;
  const { id } = await params;
  const ok = g.user.supplierId ? await deletePendingPackPhoto(id, g.user.supplierId) : false;
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "ลบรูปนี้ไม่ได้" }, { status: 404 });
}
