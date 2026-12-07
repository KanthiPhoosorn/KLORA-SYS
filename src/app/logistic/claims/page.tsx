import { requireRole } from "@/lib/auth";
import { listClaimsFor } from "@/lib/claims";
import { getSuppliersByIds } from "@/lib/store";
import { ClaimListView } from "@/components/claims/ClaimViews";

export const dynamic = "force-dynamic";
export const metadata = { title: "รายการเคลม · Corta" };

// รายการเคลม: only the cases this account may see (see listClaimsFor).
export default async function ClaimsPage({ searchParams }: { searchParams: Promise<{ status?: string; from?: string; to?: string }> }) {
  const user = await requireRole("logistic");
  const q = await searchParams;
  const rows = await listClaimsFor(user);
  const farms = new Map((await getSuppliersByIds(rows.map((r) => r.claim.supplierId))).map((s) => [s.id, s.farmName]));
  return <ClaimListView base="/logistic/claims" rows={rows.map((r) => ({ ...r, farm: farms.get(r.claim.supplierId) }))} status={q.status ?? "all"} from={q.from ?? ""} to={q.to ?? ""} showFarm={true} />;
}
