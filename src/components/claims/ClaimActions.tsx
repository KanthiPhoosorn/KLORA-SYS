"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { CLAIM_STATUS_TH, MAX_CLAIM_NOTE, type ClaimStatus } from "@/lib/claims-meta";

// Status change and messages on a case (farm, carrier, KYN). A note is required for need_info and closed; the need_info
// text is shown to the claimant, and every other note or message is staff only unless "ให้ผู้แจ้งเห็น" is ticked.
const box = "w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-[14px] text-slate-800 outline-none focus:border-slate-500";

export default function ClaimActions({ id, status, isKyn, accent }: { id: string; status: ClaimStatus; isKyn: boolean; accent: string }) {
  const router = useRouter();
  const options = (["reviewing", "need_info", "closed"] as ClaimStatus[]).filter((s) => s !== status).filter(() => status !== "closed" || isKyn).filter((s) => status !== "closed" || s === "reviewing");
  const [to, setTo] = useState<string>("");
  const [note, setNote] = useState("");
  const [visible, setVisible] = useState(false);
  const [msg, setMsg] = useState(""); const [msgVisible, setMsgVisible] = useState(false);
  const [busy, setBusy] = useState<"status" | "msg" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function post(path: string, body: unknown, kind: "status" | "msg") {
    setErr(null); setBusy(kind);
    try {
      const r = await fetch(`/api/claims/${id}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "บันทึกไม่สำเร็จ");
      setNote(""); setMsg(""); setTo(""); setVisible(false); setMsgVisible(false);
      router.refresh();
    } catch (e) { setErr((e as Error).message); }
    setBusy(null);
  }
  const needNote = to === "need_info" || to === "closed";
  return (
    <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
      <h2 className="text-[15px] font-bold text-slate-800">ดำเนินการ</h2>
      {options.length ? (
        <div className="space-y-2">
          <p className="text-[13px] font-medium text-slate-600">เปลี่ยนสถานะ</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="สถานะใหม่">
            {options.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={to === s} onClick={() => setTo(s)}
                className={`rounded-full border px-3.5 py-1.5 text-[13px] ${to === s ? "border-transparent text-white" : "border-slate-300 text-slate-700"}`} style={to === s ? { background: accent } : undefined}>
                {status === "closed" ? "เปิดเคสใหม่ (กำลังตรวจ)" : CLAIM_STATUS_TH[s]}
              </button>
            ))}
          </div>
          {to ? (
            <>
              <textarea rows={3} maxLength={MAX_CLAIM_NOTE} value={note} onChange={(e) => setNote(e.target.value)} className={box}
                placeholder={to === "need_info" ? "ข้อมูลที่ต้องการให้ผู้แจ้งเพิ่ม (ผู้แจ้งจะเห็นข้อความนี้)" : to === "closed" ? "เหตุผลที่ปิดเคส" : "หมายเหตุ (ไม่บังคับ)"} />
              {to !== "need_info" ? (
                <label className="flex items-center gap-2 text-[13px] text-slate-600"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} className="size-4" /> ให้ผู้แจ้งเห็นหมายเหตุนี้</label>
              ) : null}
              <button type="button" disabled={busy !== null || (needNote && !note.trim())} onClick={() => post("status", { to, note, visible }, "status")}
                className="inline-flex h-10 items-center gap-2 rounded-[10px] px-4 text-[14px] font-semibold text-white disabled:opacity-50" style={{ background: accent }}>
                {busy === "status" ? <Loader2 size={15} className="animate-spin" /> : null} บันทึกสถานะ
              </button>
            </>
          ) : null}
        </div>
      ) : <p className="text-[13px] text-slate-500">เคสที่ปิดแล้วเปิดใหม่ได้เฉพาะ KYN</p>}
      <div className="space-y-2 border-t border-slate-100 pt-4">
        <p className="text-[13px] font-medium text-slate-600">เพิ่มข้อความ</p>
        <textarea rows={2} maxLength={MAX_CLAIM_NOTE} value={msg} onChange={(e) => setMsg(e.target.value)} className={box} placeholder="ข้อความถึงผู้เกี่ยวข้องกับเคสนี้" />
        <label className="flex items-center gap-2 text-[13px] text-slate-600"><input type="checkbox" checked={msgVisible} onChange={(e) => setMsgVisible(e.target.checked)} className="size-4" /> ให้ผู้แจ้งเห็นข้อความนี้</label>
        <button type="button" disabled={busy !== null || !msg.trim()} onClick={() => post("messages", { text: msg, visible: msgVisible }, "msg")}
          className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-slate-300 px-4 text-[14px] font-semibold text-slate-700 disabled:opacity-50">
          {busy === "msg" ? <Loader2 size={15} className="animate-spin" /> : null} ส่งข้อความ
        </button>
      </div>
      {err ? <p className="rounded-[10px] bg-red-50 px-3 py-2 text-[13px] text-[#ee443f]">{err}</p> : null}
    </section>
  );
}
