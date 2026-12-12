"use client";

import { useState } from "react";
import DateField from "@/components/DateField";

const todayTH = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { CLAIM_SENT_TO, CLAIM_OUTCOMES, MAX_CLAIM_NOTE, splitSentTo } from "@/lib/claims-meta";

// ผลการเคลม: where the case was sent, when, the answer, the amount (baht) and a note. KYN and the lot's carrier edit it;
// the farm sees the same block read-only. The claimant sees only the answer.
const box = "w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-[14px] text-slate-800 outline-none focus:border-slate-500";
export interface OutcomeProps { sentTo: string | null; sentAt: string | null; outcome: string | null; outcomeAmount: number | null; outcomeNote: string | null }

export default function ClaimOutcome({ id, value, accent }: { id: string; value: OutcomeProps; accent: string }) {
  const router = useRouter();
  const s0 = splitSentTo(value.sentTo);
  const [kind, setKind] = useState<string>(s0.kind);
  const [other, setOther] = useState(s0.text);
  const [sentAt, setSentAt] = useState(value.sentAt ?? "");
  const [outcome, setOutcome] = useState(value.outcome ?? "");
  const [amount, setAmount] = useState(value.outcomeAmount == null ? "" : String(value.outcomeAmount));
  const [note, setNote] = useState(value.outcomeNote ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(`/api/claims/${id}/outcome`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sentTo: kind, sentToText: other, sentAt, outcome, outcomeAmount: amount, outcomeNote: note }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "บันทึกไม่สำเร็จ");
      setMsg({ ok: true, text: d.changed ? "บันทึกแล้ว" : "ไม่มีอะไรเปลี่ยน" });
      router.refresh();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  }
  const lbl = "mb-1 block text-[13px] text-slate-600";
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
      <h2 className="text-[15px] font-bold text-slate-800">ผลการเคลม</h2>
      <div>
        <span className={lbl}>ส่งเรื่องให้</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ส่งเรื่องให้">
          {CLAIM_SENT_TO.map((o) => (
            <button key={o.v} type="button" role="radio" aria-checked={kind === o.v} onClick={() => setKind(kind === o.v ? "" : o.v)}
              className={`rounded-full border px-3.5 py-1.5 text-[13px] ${kind === o.v ? "border-transparent text-white" : "border-slate-300 text-slate-700"}`} style={kind === o.v ? { background: accent } : undefined}>{o.label}</button>
          ))}
        </div>
        {kind === "other" ? <input value={other} maxLength={60} onChange={(e) => setOther(e.target.value)} placeholder="ระบุผู้ที่ส่งเรื่องให้" className={`${box} mt-2`} /> : null}
      </div>
      <div><span className={lbl}>วันที่ส่ง</span><DateField value={sentAt} onChange={setSentAt} className={box} quick={["today", "yesterday"]} max={todayTH()} /></div>
      <div>
        <span className={lbl}>ผล</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ผล">
          {CLAIM_OUTCOMES.map((o) => (
            <button key={o.v} type="button" role="radio" aria-checked={outcome === o.v} onClick={() => setOutcome(outcome === o.v ? "" : o.v)}
              className={`rounded-full border px-3.5 py-1.5 text-[13px] ${outcome === o.v ? "border-transparent text-white" : "border-slate-300 text-slate-700"}`} style={outcome === o.v ? { background: accent } : undefined}>{o.label}</button>
          ))}
        </div>
      </div>
      <label className="block"><span className={lbl}>จำนวนเงิน (บาท)</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="ไม่บังคับ" className={box} /></label>
      <label className="block"><span className={lbl}>หมายเหตุ</span><textarea rows={2} maxLength={MAX_CLAIM_NOTE} value={note} onChange={(e) => setNote(e.target.value)} className={box} /></label>
      {msg ? <p className={`rounded-[10px] px-3 py-2 text-[13px] ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-[#ee443f]"}`}>{msg.text}</p> : null}
      <button type="button" disabled={busy} onClick={save} className="inline-flex h-10 items-center gap-2 rounded-[10px] px-4 text-[14px] font-semibold text-white disabled:opacity-60" style={{ background: accent }}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : null} บันทึกผล
      </button>
    </section>
  );
}
