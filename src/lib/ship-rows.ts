// Batches + print log → the rows of the farm's shipments table (overview + ประวัติการส่งออก).
import type { Batch, PrintLog } from "./types";
import type { ShipRow } from "@/components/ShipmentsTable";
import type { PackPhoto } from "./pack-photo";
import { thaiDateShort } from "./format";
import { quantityLabel, categoryOf } from "./produce";

export function toShipRows(batches: Batch[], prints: PrintLog[], labelPhotos: Record<string, PackPhoto[]> = {}): ShipRow[] {
  const printed = new Set(prints.filter((p) => !p.cancelled && p.batchId).map((p) => p.batchId!));
  const byFarm = new Set(prints.filter((p) => !p.cancelled && p.batchId && p.printedRole === "supplier").map((p) => p.batchId!));
  return [...batches]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((b) => ({
      id: b.id,
      shipDateIso: b.shipDate ?? b.entryDate,
      shipDate: thaiDateShort(b.shipDate ?? b.entryDate),
      cutDate: thaiDateShort(b.cutDate),
      quantity: quantityLabel(b),
      category: categoryOf(b),
      destination: b.destination ?? "",
      address: b.destinationAddress,
      carrier: b.carrier ?? "",
      provider: b.provider, // DHL Express / FedEx / UPS → their own tracking page
      trackingNo: b.trackingNo,
      trackingBy: b.trackingBy,
      awbNo: b.awbNo,
      weightKg: b.shippedWeightKg,
      status: b.cancelledAt ? "cancelled" : printed.has(b.id) ? "printed" : "wait",
      cancelReason: b.cancelReason,
      printedByFarm: byFarm.has(b.id),
      labelPhotos: labelPhotos[b.id],
    }));
}

/** Lots that count in totals (a cancelled lot is history only). */
export const activeLots = (batches: Batch[]) => batches.filter((b) => !b.cancelledAt);
