import { NextResponse } from "next/server";
import { getPrints, addPrint, getBatch, addBatchEvent, getSupplier, activePrintOf } from "@/lib/store";
import { guard } from "@/lib/api-guard";
import { lotRefusal, logisticWriteRefusal, myLots } from "@/lib/logistic-org";

// Print logs are an operator concern (logistic / KYN) — never public.
export async function GET() {
  const g = await guard(["logistic", "kyn"]);
  if (g.deny) return g.deny;
  const prints = await getPrints();
  if (g.user.role !== "logistic") return NextResponse.json(prints);
  const mine = new Set((await myLots(g.user)).map((b) => b.id));
  // a label printed without a lot belongs to the company that printed it
  return NextResponse.json(prints.filter((p) => (p.batchId ? mine.has(p.batchId) : p.orgCode === g.user.orgCode)));
}

// POST /api/prints — Thai Post logs a QR label print (feeds the KYN Shipment/QR log).
// A farm may print its own QR only when its bound carrier switched "สิทธิ์พิมพ์ QR ของสวน" on (suppliers.can_print):
// its own lot, not cancelled, not printed yet. That print is stored with printed_role "supplier" and the farm's carrier
// org, so the transport rating still finds the carrier, and it does NOT count as a handover (see isOverdue). Cancelling
// a print stays with the carrier / KYN (PATCH /api/prints/[id]).
export async function POST(req: Request) {
  const g = await guard(["logistic", "kyn", "supplier"]);
  if (g.deny) return g.deny;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  }

  if (g.user.role === "supplier") return farmPrint(g.user, body);

  const supplierId = String(body.supplierId ?? "").trim();
  if (!supplierId) {
    return NextResponse.json({ error: "ต้องระบุ supplierId" }, { status: 400 });
  }

  const asked = body.batchId ? String(body.batchId) : undefined;
  let destination = body.destination ? String(body.destination) : undefined;
  const lot = asked ? await getBatch(asked) : null;
  if (asked && !lot) return NextResponse.json({ error: "ไม่พบล็อตนี้" }, { status: 404 });
  const refused = (await logisticWriteRefusal(g.user)) ?? (await lotRefusal(g.user, lot));
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  // store the current LOT code even when an old BAT id was sent — print lookups and the history key on it
  const batchId = lot?.id;
  if (lot?.cancelledAt) return NextResponse.json({ error: `${lot.id} ถูกยกเลิกโดยฟาร์มแล้ว พิมพ์ฉลากไม่ได้` }, { status: 409 });
  if (!destination && lot) destination = lot.destination;

  const log = await addPrint({
    supplierId,
    batchId,
    destination,
    printedBy: body.printedBy ? String(body.printedBy) : "Thaipost",
    orgCode: g.user.orgCode, // the carrier handling this lot (its การขนส่ง rating)
    sortingPoint: body.sortingPoint ? String(body.sortingPoint) : undefined,
  });
  if (log.batchId) await addBatchEvent({ batchId: log.batchId, actorId: g.user.id, actorName: g.user.username, action: "print" });
  return NextResponse.json(log, { status: 201 });
}

async function farmPrint(user: { id: string; username: string; supplierId?: string }, body: Record<string, unknown>) {
  const farm = user.supplierId ? await getSupplier(user.supplierId) : null;
  if (!farm) return NextResponse.json({ error: "ไม่พบฟาร์มของบัญชีนี้" }, { status: 404 });
  if (!farm.canPrint || !farm.carrierOrg) return NextResponse.json({ error: "ผู้ขนส่งยังไม่ได้เปิดสิทธิ์พิมพ์ QR ให้ฟาร์มนี้" }, { status: 403 });
  const lot = body.batchId ? await getBatch(String(body.batchId)) : null;
  if (!lot) return NextResponse.json({ error: "ไม่พบล็อตนี้" }, { status: 404 });
  if (lot.supplierId !== farm.id) return NextResponse.json({ error: "ไม่มีสิทธิ์ดำเนินการนี้" }, { status: 403 });
  if (lot.cancelledAt) return NextResponse.json({ error: `${lot.id} ถูกยกเลิกแล้ว พิมพ์ฉลากไม่ได้` }, { status: 409 });
  if (await activePrintOf(lot.id)) return NextResponse.json({ error: "ล็อตนี้พิมพ์ QR แล้ว" }, { status: 409 });
  const log = await addPrint({
    supplierId: farm.id, batchId: lot.id, destination: lot.destination, printedBy: farm.farmName,
    orgCode: farm.carrierOrg, printedRole: "supplier",
  });
  await addBatchEvent({ batchId: lot.id, actorId: user.id, actorName: user.username, action: "print", detail: { by: "supplier" } });
  return NextResponse.json(log, { status: 201 });
}
