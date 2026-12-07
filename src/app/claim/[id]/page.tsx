import { notFound } from "next/navigation";
import { CheckCircle2, Clock } from "lucide-react";
import { getBatch } from "@/lib/store";
import { getClaimByToken, getClaimPhotoMeta, getClaimEvents } from "@/lib/claims";
import { CLAIM_STATUS_TH, CLAIM_PHOTO_KINDS, causeLabel, outcomeLabel, maskEmail, type ClaimStatus } from "@/lib/claims-meta";
import { packTime } from "@/lib/pack-photo";
import ClaimReply from "@/components/ClaimReply";

export const dynamic = "force-dynamic";
export const metadata = { title: "ติดตามเคส · Corta", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

const STEPS: ClaimStatus[] = ["received", "reviewing", "need_info", "closed"];

// ติดตามเคส: the claimant's private page (/claim/CLM-…?k=<token>). A wrong or missing token is a plain 404, so a case
// number alone reveals nothing. Read-only for now: status, what they sent, and the status changes meant for them.
export default async function ClaimFollowUp({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string }> }) {
  const { id } = await params;
  const { k } = await searchParams;
  const claim = k ? await getClaimByToken(id, k) : null;
  if (!claim || !k) notFound();
  const [photos, events, lot] = await Promise.all([getClaimPhotoMeta(claim.id), getClaimEvents(claim.id), getBatch(claim.batchId)]);
  const status = claim.status as ClaimStatus;
  const at = STEPS.indexOf(status);
  // only what is safe for the claimant: their own submission and replies, status changes, and staff text marked "visible"
  // (the need_info request is always visible). Staff notes, staff-only messages and who acted are never sent to this page.
  type D = { to?: ClaimStatus; note?: string; visible?: boolean; text?: string };
  const timeline = events.flatMap((e) => {
    const d = (e.detail ?? {}) as D;
    if (e.action === "created") return [{ id: e.id, at: e.at, text: "ส่งเรื่องแล้ว", extra: "" }];
    if (e.action === "status") return [{ id: e.id, at: e.at, text: `สถานะเปลี่ยนเป็น ${CLAIM_STATUS_TH[d.to ?? status] ?? ""}`, extra: d.visible && d.note ? d.note : "" }];
    if (e.action === "message" && d.visible) return [{ id: e.id, at: e.at, text: "ข้อความจากทีมที่ดูแลเคส", extra: d.text ?? "" }];
    if (e.action === "reply") return [{ id: e.id, at: e.at, text: "คุณส่งข้อมูลเพิ่ม", extra: d.text ?? "" }];
    return [];
  });
  const ask = status === "need_info" ? events.filter((e) => e.action === "status" && (e.detail as D | null)?.to === "need_info").sort((a, b) => b.at.localeCompare(a.at))[0] : null;
  const request = ((ask?.detail ?? {}) as D).note ?? "";
  const mode = claim.verifiedVia === "sms" ? "sms" : "email";
  const target = mode === "email" ? maskEmail(claim.claimantEmail) : `${(claim.claimantPhone ?? "").slice(0, 3)}****${(claim.claimantPhone ?? "").slice(-2)}`;
  return (
    <div className="min-h-screen bg-[#f7f7f9]">
      <div className="mx-auto max-w-md space-y-4 px-4 pb-10 pt-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/corta-logo.png" alt="Corta" className="h-7 w-auto" />
        <div>
          <p className="text-[12px] text-slate-500">เลขที่เคส</p>
          <h1 className="text-[24px] font-bold tracking-wide text-[#EE2C34]">{claim.id}</h1>
          <p className="mt-0.5 text-[13px] text-slate-500">{lot ? `${lot.variety || lot.productType || "สินค้า"} · ${lot.id}` : claim.batchId}</p>
        </div>

        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <h2 className="text-[15px] font-bold text-slate-800">สถานะ</h2>
          <ol className="space-y-2">
            {STEPS.map((s, i) => (
              <li key={s} className={`flex items-center gap-2.5 text-[14px] ${i <= at ? "font-semibold text-slate-900" : "text-slate-400"}`}>
                {i < at || (i === at && s === "closed") ? <CheckCircle2 size={18} className="text-emerald-600" /> : i === at ? <Clock size={18} className="text-[#EE2C34]" /> : <span className="size-[18px] rounded-full border border-slate-300" />}
                {CLAIM_STATUS_TH[s]}{i === at ? <span className="rounded-full bg-[#FDECEC] px-2 py-0.5 text-[11px] font-semibold text-[#EE2C34]">ตอนนี้</span> : null}
              </li>
            ))}
          </ol>
        </section>

        {status === "need_info" ? (
          <>
            <section className="space-y-1.5 rounded-2xl bg-[#FDECEC] p-4">
              <h2 className="text-[15px] font-bold text-slate-800">ทีมที่ดูแลเคสขอข้อมูลเพิ่ม</h2>
              <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-slate-700">{request || "กรุณาส่งข้อมูลหรือรูปเพิ่มเติม"}</p>
            </section>
            <ClaimReply claimId={claim.id} batchId={claim.batchId} token={k} mode={mode} target={target} />
          </>
        ) : null}

        {claim.outcome ? (
          <section className="space-y-1 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
            <h2 className="text-[15px] font-bold text-slate-800">ผลการเคลม</h2>
            <p className="text-[16px] font-semibold text-[#EE2C34]">{outcomeLabel(claim.outcome)}</p>
          </section>
        ) : null}

        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <h2 className="text-[15px] font-bold text-slate-800">เรื่องที่แจ้ง</h2>
          <p className="text-[14px] text-slate-800">{causeLabel(claim.cause)}</p>
          {claim.damagedQty != null ? <p className="text-[13px] text-slate-600">จำนวนที่เสียหาย {claim.damagedQty.toLocaleString("th-TH")} {claim.damagedUnit ?? ""}</p> : null}
          {claim.description ? <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-slate-600">{claim.description}</p> : null}
          <p className="text-[12px] text-slate-400">แจ้งเมื่อ {packTime(claim.createdAt)}</p>
        </section>

        {photos.length ? (
          <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
            <h2 className="text-[15px] font-bold text-slate-800">รูปที่คุณส่ง</h2>
            <div className="grid grid-cols-3 gap-2">
              {photos.map((p) => (
                <figure key={p.id} className="space-y-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/claims/photos/${p.id}?claim=${claim.id}&k=${encodeURIComponent(k)}`} alt={`รูป${CLAIM_PHOTO_KINDS.find((x) => x.v === p.kind)?.label ?? ""}`} className="aspect-square w-full rounded-[10px] object-cover" />
                  <figcaption className="text-[11px] text-slate-500">{CLAIM_PHOTO_KINDS.find((x) => x.v === p.kind)?.label}</figcaption>
                </figure>
              ))}
            </div>
          </section>
        ) : null}

        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <h2 className="text-[15px] font-bold text-slate-800">ความคืบหน้า</h2>
          <ul className="space-y-1.5">
            {timeline.map((e) => (
              <li key={e.id} className="text-[13px] text-slate-600">
                <span className="text-slate-400">{packTime(e.at)}</span> · {e.text}
                {e.extra ? <p className="mt-0.5 whitespace-pre-wrap rounded-[10px] bg-slate-50 px-3 py-2 text-slate-700">{e.extra}</p> : null}
              </li>
            ))}
          </ul>
        </section>
        <p className="text-center text-[11px] text-slate-400">ลิงก์นี้เป็นของคุณคนเดียว อย่าส่งต่อให้ผู้อื่น</p>
      </div>
    </div>
  );
}
