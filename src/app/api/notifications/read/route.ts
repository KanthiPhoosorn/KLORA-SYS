import { NextResponse } from "next/server";
import { guard } from "@/lib/api-guard";
import { logisticAccess } from "@/lib/logistic-org";
import { markNotificationsRead, markOrgNotificationsRead, markKynNotificationsRead } from "@/lib/store";

// POST /api/notifications/read — marks the caller's OWN bell as read: a farm its supplier rows, a carrier account its
// company's rows (org_code), KYN the KYN rows. Nothing is taken from the request, so nobody can touch another bell.
export async function POST() {
  const g = await guard(["supplier", "logistic", "kyn"]);
  if (g.deny) return g.deny;
  if (g.user.role === "supplier") { if (g.user.supplierId) await markNotificationsRead(g.user.supplierId); }
  else if (g.user.role === "logistic") { if (g.user.orgCode) await markOrgNotificationsRead(g.user.orgCode, { hq: (await logisticAccess(g.user)).hq, branchId: g.user.branchId }); }
  else await markKynNotificationsRead();
  return NextResponse.json({ ok: true });
}
