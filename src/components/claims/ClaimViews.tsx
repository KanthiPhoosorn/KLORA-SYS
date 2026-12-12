import Link from "next/link";
import { ChevronLeft, FileDown } from "lucide-react";
import { DateFieldInput } from "@/components/DateField";
import type { ClaimRow } from "@/lib/claims";
import type { Batch } from "@/lib/types";
import type { CaseView } from "@/lib/claim-case";
import { CLAIM_STATUS_TH, causeLabel, isOpenStatus, outcomeLabel, type ClaimStatus } from "@/lib/claims-meta";
import { packTime } from "@/lib/pack-photo";
import { bangkokDate } from "@/lib/evidence";
import { PackPhotoBadge } from "@/components/PackPhotos";
import ClaimActions from "./ClaimActions";
import ClaimOutcome from "./ClaimOutcome";

const STATUS_TONE: Record<ClaimStatus, string> = {
  received: "bg-sky-50 text-sky-700", reviewing: "bg-amber-50 text-amber-700", need_info: "bg-violet-50 text-violet-700", closed: "bg-slate-100 text-slate-600",
};
export const StatusPill = ({ s }: { s: string }) => <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${STATUS_TONE[s as ClaimStatus] ?? STATUS_TONE.closed}`}>{CLAIM_STATUS_TH[s as ClaimStatus] ?? s}</span>;

const SOURCE_TONE: Record<string, string> = {
  "ผู้ผลิตแจ้ง": "bg-emerald-50 text-emerald-700", "บันทึกโดยผู้ขนส่ง": "bg-blue-50 text-blue-700", "เวลาจากระบบ": "bg-slate-100 text-slate-600", "ผู้แจ้งเคลม": "bg-rose-50 text-rose-700",
};

/** รายการเคลม: the cases this account may see, with status and date filters (plain GET form). */
export function ClaimListView({ base, rows, status, from, to, showFarm }: { base: string; rows: { claim: ClaimRow; lot: Batch | null; farm?: string }[]; status: string; from: string; to: string; showFarm: boolean }) {
  const shown = rows.filter(({ claim }) => {
    if (status === "open" ? !isOpenStatus(claim.status) : status && status !== "all" && claim.status !== status) return false;
    const d = bangkokDate(claim.createdAt);
    return (!from || d >= from) && (!to || d <= to);
  });
  const field = "h-10 rounded-[10px] border border-slate-300 bg-white px-2.5 text-[14px] text-slate-800";
  return (
    <div className="space-y-4">
      <h1 className="text-[22px] font-bold text-slate-900">รายการเคลม</h1>
      <form method="get" className="flex flex-wrap items-end gap-2.5 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-100">
        <label className="text-[12px] text-slate-500">สถานะ
          <select name="status" defaultValue={status || "all"} className={`${field} mt-1 block`}>
            <option value="all">ทั้งหมด</option><option value="open">ยังไม่ปิด</option>
            {(Object.keys(CLAIM_STATUS_TH) as ClaimStatus[]).map((s) => <option key={s} value={s}>{CLAIM_STATUS_TH[s]}</option>)}
          </select>
        </label>
        <div className="text-[12px] text-slate-500">ตั้งแต่วันที่<span className="mt-1 block w-[170px]"><DateFieldInput name="from" defaultValue={from} className={`${field} w-full leading-[38px]`} /></span></div>
        <div className="text-[12px] text-slate-500">ถึงวันที่<span className="mt-1 block w-[170px]"><DateFieldInput name="to" defaultValue={to} className={`${field} w-full leading-[38px]`} /></span></div>
        <button type="submit" className="h-10 rounded-[10px] bg-slate-800 px-4 text-[14px] font-semibold text-white">กรอง</button>
      </form>
      {shown.length ? (
        <ul className="space-y-2.5">
          {shown.map(({ claim, lot, farm }) => (
            <li key={claim.id}>
              <Link href={`${base}/${claim.id}`} className="block rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100 hover:ring-slate-300">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[15px] font-bold text-slate-900">{claim.id}</span><StatusPill s={claim.status} />
                </div>
                <p className="mt-1 text-[13px] text-slate-600">{lot ? `${lot.variety || lot.productType || "สินค้า"} · ${lot.id}` : claim.batchId}{showFarm && farm ? ` · ${farm}` : ""}</p>
                <p className="mt-0.5 text-[13px] text-slate-600">{causeLabel(claim.cause)}</p>
                <p className="mt-1 text-[12px] text-slate-400">แจ้งเมื่อ {packTime(claim.createdAt)}</p>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="rounded-2xl bg-white p-6 text-center text-[14px] text-slate-500 shadow-sm ring-1 ring-slate-100">ไม่มีเคสตามเงื่อนไขนี้</p>}
    </div>
  );
}

/** Case page body: header, plain facts box, one timeline with a source on every item, actions, edit history. */
export function ClaimCaseBody({ view, base, isKyn, accent, canOutcome }: { view: CaseView; base: string; isKyn: boolean; accent: string; canOutcome: boolean }) {
  const { claim, lot, items, history, facts } = view;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href={base} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-slate-500"><ChevronLeft size={15} /> รายการเคลม</Link>
      <div>
        <div className="flex flex-wrap items-center gap-2"><h1 className="text-[22px] font-bold text-slate-900">{claim.id}</h1><StatusPill s={claim.status} /></div>
        <p className="mt-0.5 text-[13px] text-slate-500">{view.product} · {lot.id} · {view.farmName}</p>
        <a href={`/print/claim/${claim.id}`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-[13px] font-semibold text-slate-700"><FileDown size={15} /> ดาวน์โหลด PDF</a>
      </div>

      <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <h2 className="text-[15px] font-bold text-slate-800">ก่อนหรือหลังขนส่งรับของ</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
          <dt className="text-slate-500">ผู้ขนส่งรับของ</dt><dd className="text-slate-800">{facts.receivedAt ? packTime(facts.receivedAt) : "ยังไม่มีบันทึกรับของ"}</dd>
          {facts.condition ? (<><dt className="text-slate-500">สภาพตอนรับ</dt><dd className="text-slate-800">{facts.condition}{facts.note ? ` · ${facts.note}` : ""}</dd></>) : null}
          <dt className="text-slate-500">แจ้งเคลมเมื่อ</dt><dd className="text-slate-800">{packTime(facts.claimAt)}</dd>
          {facts.gap ? (<><dt className="text-slate-500">ห่างกัน</dt><dd className="text-slate-800">{facts.gap}</dd></>) : null}
        </dl>
      </section>

      <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <h2 className="mb-3 text-[15px] font-bold text-slate-800">ลำดับเหตุการณ์</h2>
        <ol className="space-y-4 border-l-2 border-slate-100 pl-4">
          {items.map((it) => (
            <li key={it.key} className="relative">
              <span className="absolute -left-[22px] top-1.5 size-2.5 rounded-full bg-slate-300" />
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[12px] text-slate-400">{packTime(it.at)}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${SOURCE_TONE[it.source]}`}>{it.source}</span>
              </div>
              <p className="mt-0.5 text-[14px] font-semibold text-slate-800">{it.title}</p>
              {it.lines.filter(Boolean).map((l, i) => <p key={i} className="text-[13px] leading-relaxed text-slate-600 break-words">{l}</p>)}
              {it.photos.length ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {it.photos.map((p) => (
                    <figure key={p.id} className="w-[88px] space-y-1">
                      <a href={p.url} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.url} alt={p.label} className="size-[88px] rounded-[10px] border border-slate-200 object-cover" />
                      </a>
                      {p.badge ? <PackPhotoBadge p={{ id: p.id, url: p.url, uploadedAt: "", takenSrc: "none", stage: "pack", verified: p.badge === "verified", reused: p.badge === "reused" }} /> : null}
                      {p.similarLots?.length ? <span className="block text-[10.5px] leading-tight text-amber-700">รูปคล้ายกับล็อต {p.similarLots.join(", ")}</span> : null}
                      {p.reusedIn?.length ? <span className="block text-[10.5px] leading-tight text-amber-700">ซ้ำกับล็อต {p.reusedIn.join(", ")}</span> : null}
                    </figure>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </section>

      {canOutcome ? <ClaimOutcome id={claim.id} value={{ sentTo: claim.sentTo, sentAt: claim.sentAt, outcome: claim.outcome, outcomeAmount: claim.outcomeAmount, outcomeNote: claim.outcomeNote }} accent={accent} /> : (
        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <h2 className="text-[15px] font-bold text-slate-800">ผลการเคลม</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            <dt className="text-slate-500">ส่งเรื่องให้</dt><dd className="text-slate-800">{claim.sentTo || "-"}</dd>
            <dt className="text-slate-500">วันที่ส่ง</dt><dd className="text-slate-800">{claim.sentAt || "-"}</dd>
            <dt className="text-slate-500">ผล</dt><dd className="text-slate-800">{outcomeLabel(claim.outcome) || "-"}</dd>
            <dt className="text-slate-500">จำนวนเงิน</dt><dd className="text-slate-800">{claim.outcomeAmount == null ? "-" : `${claim.outcomeAmount.toLocaleString("th-TH")} บาท`}</dd>
            <dt className="text-slate-500">หมายเหตุ</dt><dd className="break-words text-slate-800">{claim.outcomeNote || "-"}</dd>
          </dl>
        </section>
      )}

      <ClaimActions id={claim.id} status={claim.status as ClaimStatus} isKyn={isKyn} accent={accent} />

      <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <h2 className="mb-2 text-[15px] font-bold text-slate-800">ประวัติการแก้ไข</h2>
        <ul className="divide-y divide-slate-100">
          {[...history].reverse().map((h) => (
            <li key={h.id} className="py-2 text-[13px] text-slate-700">
              <span className="text-[12px] text-slate-400">{packTime(h.at)}</span> · {h.who} ({h.role})
              <p className="break-words text-slate-600">{h.what}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
