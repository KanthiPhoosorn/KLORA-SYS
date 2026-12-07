import { NextResponse } from "next/server";
import { guard } from "@/lib/api-guard";
import { getPackPhotoFile, getBatch, deleteLotPhoto } from "@/lib/store";
import { lotRefusal } from "@/lib/logistic-org";

// DELETE /api/lot-photos/[id] — removes a label or receipt photo: a receipt photo that is not attached yet (only by who
// took it), or a label photo (the farm of the lot, or a carrier with the lot in its scope).
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(["supplier", "logistic"]);
  if (g.deny) return g.deny;
  const { id } = await params;
  const p = /^PP-[A-Z0-9]{8,20}$/.test(id) ? await getPackPhotoFile(id) : null;
  const gone = NextResponse.json({ error: "ลบรูปนี้ไม่ได้" }, { status: 404 });
  if (!p || (p.stage !== "label" && p.stage !== "receipt")) return gone;
  if (p.stage === "receipt") {
    if (p.batchId || p.createdBy !== g.user.id) return gone;
  } else {
    const lot = p.batchId ? await getBatch(p.batchId) : null;
    if (!lot) return gone;
    if (g.user.role === "supplier" ? lot.supplierId !== g.user.supplierId : !!(await lotRefusal(g.user, lot))) return gone;
  }
  await deleteLotPhoto(id);
  return NextResponse.json({ ok: true });
}
