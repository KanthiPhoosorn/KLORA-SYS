import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getBatch } from "@/lib/store";
import { unitOf, UNIT_LABEL } from "@/lib/produce";
import { verifyMode } from "@/lib/verify";
import ClaimForm from "@/components/ClaimForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "แจ้งปัญหาสินค้า · Corta", robots: { index: false } };

// แจ้งปัญหาสินค้า: public, reached from the QR page. Reads only the lot (never the claims tables).
export default async function ClaimPage({ params }: { params: Promise<{ batchId: string }> }) {
  const { batchId } = await params;
  const batch = await getBatch(batchId);
  if (!batch) notFound();
  if (batch.id !== batchId) redirect(`/t/${batch.id}/claim`);
  const product = batch.variety || batch.productType || "สินค้า";
  return (
    <div className="min-h-screen bg-[#f7f7f9]">
      <div className="mx-auto max-w-md space-y-4 px-4 pb-10 pt-5">
        <div className="flex items-center justify-between">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/corta-logo.png" alt="Corta" className="h-7 w-auto" />
          <Link href={`/t/${batch.id}`} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-slate-500"><ChevronLeft size={15} /> กลับ</Link>
        </div>
        <div>
          <h1 className="text-[22px] font-bold text-slate-900">แจ้งปัญหาสินค้า</h1>
          <p className="mt-0.5 text-[13px] text-slate-500">{product} · {batch.id}</p>
        </div>
        <ClaimForm batchId={batch.id} product={product} defaultUnit={UNIT_LABEL[unitOf(batch)]} mode={verifyMode()} />
      </div>
    </div>
  );
}
