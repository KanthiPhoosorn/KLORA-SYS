"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";

// ISO (yyyy-mm-dd) → Thai display "วว/ดด/ปปปป" with a Buddhist-era year (พ.ศ. = ค.ศ. + 543).
export function formatThaiDate(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return "";
  return `${m[3]}/${m[2]}/${Number(m[1]) + 543}`;
}

export const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const TH_MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const WEEKDAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

/** "12 ธ.ค. 2569": the month in words, so nobody wonders whether 03/04 is March or April */
export function formatThaiDateLong(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return "";
  return `${Number(m[3])} ${TH_MONTHS_SHORT[Number(m[2]) - 1]} ${Number(m[1]) + 543}`;
}

/** Today's date in Thailand, yyyy-mm-dd, moved by `days` */
function bangkokDay(days = 0): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
}
const QUICK = { today: { label: "วันนี้", days: 0 }, yesterday: { label: "เมื่อวาน", days: -1 }, tomorrow: { label: "พรุ่งนี้", days: 1 } } as const;
export type QuickDay = keyof typeof QUICK;

// Date maths on yyyy-mm-dd strings in UTC (never new Date("yyyy-mm-dd") in local time: a day off in some zones).
const pad = (n: number) => String(n).padStart(2, "0");
/** month 0-based; days or months past the end roll over */
const isoOf = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const partsOf = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null; };
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const shiftDays = (iso: string, n: number) => { const p = partsOf(iso)!; return isoOf(p.y, p.m, p.d + n); };
const shiftMonths = (iso: string, n: number) => { const p = partsOf(iso)!; const t = new Date(Date.UTC(p.y, p.m + n, 1)); return isoOf(t.getUTCFullYear(), t.getUTCMonth(), Math.min(p.d, daysIn(t.getUTCFullYear(), t.getUTCMonth()))); };
const thaiFull = (iso: string) => { const p = partsOf(iso); return p ? `${p.d} ${TH_MONTHS[p.m]} ${p.y + 543}` : ""; };

/** Our own Thai calendar: Thai months, พ.ศ. years, the same on every phone and computer (the browser's own
 *  calendar follows the device language, e.g. "December 2026" on an English computer). A popup under the field on
 *  a computer, a sheet from the bottom on a phone. */
function ThaiCalendar({ anchor, value, min, max, onPick, onClose }: {
  anchor: HTMLElement;
  value: string;
  min?: string;
  max?: string;
  onPick: (iso: string) => void;
  /** `refocus`: give the keyboard back to the field (not when the click went somewhere else) */
  onClose: (refocus: boolean) => void;
}) {
  const today = bangkokDay();
  const clamp = (iso: string) => (min && iso < min ? min : max && iso > max ? max : iso);
  const allowed = (iso: string) => (!min || iso >= min) && (!max || iso <= max);
  const [focus, setFocus] = useState(() => clamp(value || today));
  const [mode, setMode] = useState<"days" | "months">("days");
  const fp = partsOf(focus)!;
  const [yearView, setYearView] = useState(fp.y);
  const [sheet, setSheet] = useState(() => window.innerWidth < 640);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const wantFocus = useRef(true);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // a computer: under the field (above it when there is no room), following the page as it scrolls
  useLayoutEffect(() => {
    const place = () => {
      const small = window.innerWidth < 640;
      setSheet(small);
      if (small || !panel.current) return;
      const r = anchor.getBoundingClientRect();
      const w = panel.current.offsetWidth, h = panel.current.offsetHeight;
      const below = r.bottom + 6;
      const top = below + h > window.innerHeight - 8 && r.top - h - 6 >= 8 ? r.top - h - 6 : below;
      setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [anchor, sheet]);

  useEffect(() => {
    // Esc first in line (capture), so a window around the field stays open
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); closeRef.current(true); } };
    // a computer: a press anywhere else closes it (a phone uses the backdrop, so the tap can't fall through)
    const down = (e: PointerEvent) => {
      if (sheetRef.current) return;
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.contains(t)) return;
      closeRef.current(false);
    };
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", down, true);
    return () => { window.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", down, true); };
  }, [anchor]);

  useEffect(() => {
    if (!sheet) return;
    const o = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = o; };
  }, [sheet]);

  useEffect(() => {
    if (!wantFocus.current || mode !== "days") return;
    wantFocus.current = false;
    panel.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus({ preventScroll: true });
  }, [focus, mode]);

  function onGridKey(e: React.KeyboardEvent) {
    const step: Record<string, () => string> = {
      ArrowLeft: () => shiftDays(focus, -1), ArrowRight: () => shiftDays(focus, 1),
      ArrowUp: () => shiftDays(focus, -7), ArrowDown: () => shiftDays(focus, 7),
      PageUp: () => shiftMonths(focus, -1), PageDown: () => shiftMonths(focus, 1),
    };
    if (!step[e.key]) return;
    e.preventDefault();
    wantFocus.current = true;
    setFocus(clamp(step[e.key]()));
  }

  const prevOff = !!min && isoOf(fp.y, fp.m, 0) < min;
  const nextOff = !!max && isoOf(fp.y, fp.m + 1, 1) > max;
  const lo = min ? partsOf(min)!.y : partsOf(today)!.y - 10;
  const hi = max ? partsOf(max)!.y : partsOf(today)!.y + 10;
  const monthOff = (y: number, m: number) => (!!min && isoOf(y, m + 1, 0) < min) || (!!max && isoOf(y, m, 1) > max);
  const lead = new Date(Date.UTC(fp.y, fp.m, 1)).getUTCDay();
  const cells = Array.from({ length: 42 }, (_, i) => isoOf(fp.y, fp.m, 1 - lead + i));
  const cell = sheet ? "size-11 text-[15px]" : "size-9 text-[13.5px]";
  const arrow = "grid size-9 place-items-center rounded-full text-slate-600 hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-30";
  const vp = value ? partsOf(value) : null;
  const tp = partsOf(today)!;

  const body = (
    <div
      ref={panel}
      role="dialog"
      aria-label="เลือกวันที่"
      data-thai-calendar=""
      // clicks inside a portal still reach the field's React parents (a window's backdrop, a row's onClick)
      onClick={(e) => e.stopPropagation()}
      className={sheet
        ? "fixed inset-x-0 bottom-0 z-[76] rounded-t-2xl bg-white px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-2 shadow-2xl"
        : "fixed z-[76] w-[300px] rounded-2xl bg-white p-3 shadow-xl ring-1 ring-slate-200"}
      style={sheet ? undefined : pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: "hidden" }}
    >
      {sheet ? (
        <div className="mb-1 flex items-center justify-between">
          <span className="mx-auto mb-1 mt-1 block h-1 w-10 rounded-full bg-slate-200" aria-hidden />
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-1">
        {mode === "days" ? (
          <>
            <button type="button" aria-label="เดือนก่อนหน้า" disabled={prevOff} onClick={() => setFocus(clamp(shiftMonths(focus, -1)))} className={arrow}><ChevronLeft size={18} /></button>
            <button type="button" onClick={() => { setYearView(fp.y); setMode("months"); }} aria-label={`${TH_MONTHS[fp.m]} ${fp.y + 543} (กดเพื่อเลือกเดือนและปี)`}
              className="rounded-lg px-3 py-1.5 text-[15px] font-semibold text-slate-800 hover:bg-slate-100">
              {TH_MONTHS[fp.m]} {fp.y + 543}
            </button>
            <button type="button" aria-label="เดือนถัดไป" disabled={nextOff} onClick={() => setFocus(clamp(shiftMonths(focus, 1)))} className={arrow}><ChevronRight size={18} /></button>
          </>
        ) : (
          <>
            <button type="button" aria-label="ปีก่อนหน้า" disabled={yearView <= lo} onClick={() => setYearView((y) => y - 1)} className={arrow}><ChevronLeft size={18} /></button>
            <button type="button" onClick={() => setMode("days")} className="rounded-lg px-3 py-1.5 text-[15px] font-semibold text-slate-800 hover:bg-slate-100">พ.ศ. {yearView + 543}</button>
            <button type="button" aria-label="ปีถัดไป" disabled={yearView >= hi} onClick={() => setYearView((y) => y + 1)} className={arrow}><ChevronRight size={18} /></button>
          </>
        )}
        {sheet ? <button type="button" aria-label="ปิด" onClick={() => onClose(true)} className="ml-1 grid size-9 place-items-center rounded-full text-slate-500 hover:bg-slate-100"><X size={19} /></button> : null}
      </div>

      {mode === "days" ? (
        <div className="mt-2" onKeyDown={onGridKey}>
          <div className="grid grid-cols-7 text-center text-[12px] font-medium text-slate-400">
            {WEEKDAYS.map((w) => <span key={w} className="py-1">{w}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-y-0.5">
            {cells.map((iso) => {
              const p = partsOf(iso)!;
              const ok = allowed(iso);
              const picked = iso === value;
              const isToday = iso === today;
              const other = p.m !== fp.m;
              return (
                <button
                  key={iso}
                  type="button"
                  data-day={iso}
                  tabIndex={iso === focus ? 0 : -1}
                  aria-label={thaiFull(iso)}
                  aria-pressed={picked}
                  aria-current={isToday ? "date" : undefined}
                  aria-disabled={!ok || undefined}
                  onClick={() => { if (ok) onPick(iso); }}
                  className={`${cell} mx-auto grid place-items-center rounded-full tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                    picked ? "bg-blue-600 font-semibold text-white"
                    : !ok ? "cursor-not-allowed text-slate-300"
                    : isToday ? "font-semibold text-blue-700 ring-1 ring-blue-500 hover:bg-blue-50"
                    : other ? "text-slate-400 hover:bg-slate-100"
                    : "text-slate-800 hover:bg-slate-100"}`}
                >
                  {p.d}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {TH_MONTHS.map((name, m) => {
            const off = monthOff(yearView, m);
            const here = vp && vp.y === yearView && vp.m === m;
            const now = tp.y === yearView && tp.m === m;
            return (
              <button key={name} type="button" disabled={off}
                onClick={() => { wantFocus.current = true; setFocus(clamp(isoOf(yearView, m, Math.min(fp.d, daysIn(yearView, m))))); setMode("days"); }}
                className={`h-11 rounded-xl text-[13.5px] disabled:cursor-not-allowed disabled:text-slate-300 ${here ? "bg-blue-600 font-semibold text-white" : now ? "font-semibold text-blue-700 ring-1 ring-blue-500 hover:bg-blue-50" : "text-slate-700 hover:bg-slate-100"}`}>
                {name}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2">
        {allowed(today) ? (
          <button type="button" onClick={() => onPick(today)} className="rounded-lg px-3 py-2 text-[13.5px] font-medium text-blue-700 hover:bg-blue-50">วันนี้</button>
        ) : <span />}
        {value ? <button type="button" onClick={() => onPick("")} className="rounded-lg px-3 py-2 text-[13.5px] text-slate-500 hover:bg-slate-100">ล้างวันที่</button> : null}
      </div>
    </div>
  );

  return sheet ? (
    <>
      <div className="fixed inset-0 z-[75] bg-black/40" aria-hidden onClick={(e) => { e.stopPropagation(); onClose(false); }} />
      {body}
    </>
  ) : body;
}

// The field shows the date in Thai ("12 ธ.ค. 2569") and opens our Thai calendar. `quick` adds one-tap buttons
// (วันนี้ / เมื่อวาน) for the dates people enter every day. A hidden native date input carries `name` for plain
// GET forms (and lets scripts set a date).
export default function DateField({
  value,
  onChange,
  className = "",
  invalid = false,
  min,
  max,
  quick,
  name,
  placeholder = "เลือกวันที่",
}: {
  value: string;
  onChange: (iso: string) => void;
  className?: string;
  invalid?: boolean;
  /** yyyy-mm-dd limits for the calendar */
  min?: string;
  max?: string;
  /** one-tap buttons under the field; a day outside min/max is left out */
  quick?: QuickDay[];
  /** for a plain GET form: submits the yyyy-mm-dd value */
  name?: string;
  placeholder?: string;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus({ preventScroll: true }); };
  const chips = (quick ?? [])
    .map((k) => ({ k, label: QUICK[k].label, iso: bangkokDay(QUICK[k].days) }))
    .filter((c) => (!min || c.iso >= min) && (!max || c.iso <= max));

  return (
    <div>
      <div className="relative">
        <button
          ref={btn}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          onKeyDown={(e) => {
            if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); onChange(""); }
            else if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); }
          }}
          className={`${className} block w-full truncate whitespace-nowrap pr-10 text-left ${invalid ? "border-[#ee443f]" : ""} ${open ? "border-blue-500" : ""}`}
        >
          {value ? formatThaiDateLong(value) : <span className="text-slate-400">{placeholder}</span>}
        </button>
        <Calendar size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input type="date" name={name} value={value} min={min} max={max} onChange={(e) => onChange(e.target.value)} tabIndex={-1} aria-hidden className="sr-only" />
      </div>
      {chips.length ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <button key={c.k} type="button" onClick={() => onChange(c.iso)} aria-pressed={value === c.iso}
              className={`h-8 rounded-full border px-3 text-[12.5px] ${value === c.iso ? "border-blue-600 bg-blue-50 font-medium text-blue-700" : "border-slate-300 text-slate-600 hover:bg-slate-50"}`}>
              {c.label}
            </button>
          ))}
        </div>
      ) : null}
      {open && btn.current ? createPortal(
        <ThaiCalendar anchor={btn.current} value={value} min={min} max={max} onClose={close} onPick={(iso) => { onChange(iso); close(true); }} />,
        document.body,
      ) : null}
    </div>
  );
}

/** For server-rendered GET forms (filters): keeps its own value. */
export function DateFieldInput({ name, defaultValue = "", className, min, max }: { name: string; defaultValue?: string; className?: string; min?: string; max?: string }) {
  const [v, setV] = useState(defaultValue);
  return <DateField value={v} onChange={setV} name={name} className={className} min={min} max={max} />;
}

/** A month (yyyy-mm) as two lists: Thai month name and พ.ศ. year. `<input type="month">` is a bare text box on
 *  Safari and Firefox for computers. */
export function MonthField({ value, onChange, className = "", years = 4 }: { value: string; onChange: (ym: string) => void; className?: string; years?: number }) {
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  const y = m ? Number(m[1]) : Number(bangkokDay().slice(0, 4));
  const mo = m ? Number(m[2]) : 0;
  const thisYear = Number(bangkokDay().slice(0, 4));
  const yearList = Array.from({ length: years }, (_, i) => thisYear - i);
  if (!yearList.includes(y)) yearList.push(y);
  const set = (yy: number, mm: number) => onChange(mm ? `${yy}-${String(mm).padStart(2, "0")}` : "");
  return (
    <div className="flex gap-2">
      <select aria-label="เดือน" value={mo || ""} onChange={(e) => set(y, Number(e.target.value))} className={`${className} min-w-0 flex-[3] appearance-auto`}>
        <option value="">เดือน</option>
        {TH_MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
      </select>
      <select aria-label="ปี พ.ศ." value={y} onChange={(e) => set(Number(e.target.value), mo || 1)} className={`${className} min-w-0 flex-[2] appearance-auto`}>
        {yearList.sort((a, b) => b - a).map((yy) => <option key={yy} value={yy}>{yy + 543}</option>)}
      </select>
    </div>
  );
}
