"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Printer } from "lucide-react";

export interface FarmPrintRow { id: string; code?: string; farmName: string; branch?: string; canPrint: boolean; mayEdit: boolean }

// สิทธิ์พิมพ์ QR ของสวน: one switch per farm bound to this company. The head office switches any farm; a branch only
// its own (the others are shown but locked). The farm is told through its bell.
export default function FarmPrintRights({ rows }: { rows: FarmPrintRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(rows.map((r) => [r.id, r.canPrint])));

  async function flip(r: FarmPrintRow) {
    const next = !on[r.id];
    setBusy(r.id); setErr(null);
    try {
      const res = await fetch("/api/logistic/farm-print", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supplierId: r.id, canPrint: next }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "บันทึกไม่สำเร็จ");
      setOn((m) => ({ ...m, [r.id]: next }));
      router.refresh();
    } catch (e) { setErr((e as Error).message); }
    setBusy(null);
  }

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600"><Printer size={20} /></span>
        <div>
          <h2 className="text-lg font-bold text-slate-900">สิทธิ์พิมพ์ QR ของสวน</h2>
          <p className="text-[13px] text-slate-500">เปิดให้สวนที่ผูกกับบริษัทพิมพ์ฉลาก QR ของล็อตตัวเองได้ การยกเลิกการพิมพ์ยังเป็นของผู้ขนส่ง และการพิมพ์โดยสวนไม่นับเป็นการส่งมอบของ</p>
        </div>
      </div>
      {rows.length === 0 ? <p className="rounded-[8px] bg-slate-50 px-3 py-4 text-center text-[13px] text-slate-400">ยังไม่มีสวนที่ผูกกับบริษัทนี้</p> : (
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate text-[14px] font-medium text-slate-800">{r.farmName}</p>
                <p className="truncate text-[12px] text-slate-400">{r.code ?? r.id}{r.branch ? ` · ${r.branch}` : ""}{!r.mayEdit ? " · ตั้งค่าได้เฉพาะสาขาที่ผูก" : ""}</p>
              </div>
              <button type="button" role="switch" aria-checked={!!on[r.id]} aria-label={`สิทธิ์พิมพ์ QR ของ ${r.farmName}`} disabled={!r.mayEdit || busy === r.id} onClick={() => flip(r)}
                className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${on[r.id] ? "bg-blue-600" : "bg-slate-300"}`}>
                <span className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition-all ${on[r.id] ? "left-[22px]" : "left-0.5"}`} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {err ? <p className="rounded-[8px] bg-red-50 px-3 py-2 text-[13px] text-red-600">{err}</p> : null}
    </section>
  );
}
