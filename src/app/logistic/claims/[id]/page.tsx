import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { getClaim, canSeeClaim } from "@/lib/claims";
import { buildCase } from "@/lib/claim-case";
import { getBatch } from "@/lib/store";
import { ClaimCaseBody } from "@/components/claims/ClaimViews";

export const dynamic = "force-dynamic";
export const metadata = { title: "เคลม · Corta" };

// Case page. A case outside this account's scope is a plain 404.
export default async function ClaimCasePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRole("logistic");
  const claim = await getClaim((await params).id);
  if (!claim || !(await canSeeClaim(user, claim, await getBatch(claim.batchId)))) notFound();
  const view = await buildCase(claim);
  if (!view) notFound();
  return <ClaimCaseBody view={view} base="/logistic/claims" isKyn={false} canOutcome={true} accent="#2563eb" />;
}
