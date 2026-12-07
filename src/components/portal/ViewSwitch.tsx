"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Check, Loader2 } from "lucide-react";
import type { ViewEntry } from "@/lib/accounts";

// One login, several roles: switches the session to another role row of the same account (POST /api/auth/switch).
// Shown only when the account has more than one row. Entries are named by what the user sees (the farm, the company
// and branch), never by portal names. A dot marks a role with unread notifications (each bell shows only its own role).
export default function ViewSwitch({ entries }: { entries: ViewEntry[] }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  if (entries.length < 2) return null;
  const current = entries.find((e) => e.current);
  const otherUnread = entries.some((e) => !e.current && e.unread);

  async function go(e: ViewEntry) {
    if (e.current || e.blocked) return;
    setBusy(e.id); setErr("");
    try {
      const r = await fetch("/api/auth/switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: e.id }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "สลับมุมมองไม่ได้");
      window.location.href = d.redirect;
    } catch (x) { setErr((x as Error).message); setBusy(""); }
  }

  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label="สลับมุมมอง"
        className="relative inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
        <ArrowLeftRight size={18} />
        <span className="hidden max-w-[11rem] truncate text-[13px] font-medium md:inline">{current?.label}</span>
        {otherUnread ? <span className="absolute right-1 top-1 size-2 rounded-full bg-[#ee443f] ring-2 ring-white" aria-label="มีแจ้งเตือนใหม่ในอีกมุมมอง" /> : null}
      </button>
      {open ? (
        <div role="menu" className="fixed inset-x-3 top-16 z-50 mx-auto w-auto max-w-[19rem] md:absolute md:inset-x-auto md:right-0 md:top-11 md:mx-0 md:w-[19rem] rounded-2xl bg-white p-2 shadow-lg ring-1 ring-slate-200">
          <p className="px-2 pb-1 pt-0.5 text-[12px] text-slate-500">สลับมุมมอง (ใช้บัญชีเดียวกัน)</p>
          {entries.map((e) => (
            <button key={e.id} type="button" role="menuitem" disabled={e.current || e.blocked || !!busy} onClick={() => go(e)}
              className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left ${e.current ? "bg-slate-50" : "hover:bg-slate-50"} ${e.blocked ? "opacity-50" : ""}`}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-800">
                  {e.label}
                  {e.unread && !e.current ? <span className="size-2 rounded-full bg-[#ee443f]" aria-label="มีแจ้งเตือนใหม่" /> : null}
                </span>
                <span className="block break-words text-[12.5px] leading-snug text-slate-500">{e.sub}</span>
                {e.blocked ? <span className="block text-[11.5px] text-amber-700">ใช้งานไม่ได้ในตอนนี้</span> : null}
              </span>
              {busy === e.id ? <Loader2 size={16} className="mt-0.5 animate-spin text-slate-400" /> : e.current ? <Check size={16} className="mt-0.5 text-emerald-600" /> : null}
            </button>
          ))}
          {err ? <p className="px-2 pt-1 text-[12.5px] text-[#ee443f]">{err}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
