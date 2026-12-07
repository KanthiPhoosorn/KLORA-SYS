import { NextResponse } from "next/server";
import { guard } from "@/lib/api-guard";
import { getSupplier, updateSupplier, addNotification } from "@/lib/store";
import { logisticAccess, logisticWriteRefusal } from "@/lib/logistic-org";

// PATCH /api/logistic/farm-print { supplierId, canPrint } — a carrier lets one of its bound farms print its own QR
// labels (or takes it back). Only the head office, or the branch the farm is bound to, may switch it. The farm gets a
// bell notification either way.
export async function PATCH(req: Request) {
  const g = await guard(["logistic"]);
  if (g.deny) return g.deny;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  if (typeof body.canPrint !== "boolean") return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const refused = await logisticWriteRefusal(g.user);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const farm = await getSupplier(String(body.supplierId ?? ""));
  const a = await logisticAccess(g.user);
  if (!farm || !a.org || farm.carrierOrg !== a.org.orgCode) return NextResponse.json({ error: "ไม่พบฟาร์มนี้ในรายชื่อของคุณ" }, { status: 404 });
  if (!a.hq && (!a.branch || farm.carrierBranchId !== a.branch.id)) return NextResponse.json({ error: "ฟาร์มนี้ผูกกับสาขาอื่น ให้สำนักงานใหญ่หรือสาขานั้นเป็นผู้ตั้งค่า" }, { status: 403 });
  if (!!farm.canPrint === body.canPrint) return NextResponse.json({ ok: true, canPrint: body.canPrint });
  await updateSupplier(farm.id, { canPrint: body.canPrint });
  await addNotification({
    supplierId: farm.id, kind: body.canPrint ? "success" : "info",
    title: body.canPrint ? "ผู้ขนส่งเปิดสิทธิ์พิมพ์ QR ให้แล้ว" : "ผู้ขนส่งปิดสิทธิ์พิมพ์ QR แล้ว",
    body: body.canPrint ? "พิมพ์ฉลาก QR ของล็อตตัวเองได้จากเมนูจัดการรายการ" : "ฟาร์มพิมพ์ฉลาก QR เองไม่ได้แล้ว ให้ผู้ขนส่งเป็นผู้พิมพ์",
  });
  return NextResponse.json({ ok: true, canPrint: body.canPrint });
}
