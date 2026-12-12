"use client";

import { useRef, useState } from "react";
import { Calendar } from "lucide-react";

// ISO (yyyy-mm-dd) → Thai display "วว/ดด/ปปปป" with a Buddhist-era year (พ.ศ. = ค.ศ. + 543).
export function formatThaiDate(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return "";
  return `${m[3]}/${m[2]}/${Number(m[1]) + 543}`;
}

export const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const TH_MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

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

// The field shows the date in Thai ("12 ธ.ค. 2569"); a click opens the phone's or browser's own calendar
// (showPicker, so a computer opens it too instead of waiting for typing in a hidden mm/dd/yyyy box).
// `quick` adds one-tap buttons (วันนี้ / เมื่อวาน) for the dates people enter every day.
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
  /** yyyy-mm-dd limits for the picker */
  min?: string;
  max?: string;
  /** one-tap buttons under the field; a day outside min/max is left out */
  quick?: QuickDay[];
  /** for a plain GET form: submits the yyyy-mm-dd value */
  name?: string;
  placeholder?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const open = () => {
    const el = ref.current;
    if (!el) return;
    try { el.showPicker(); } catch { el.focus(); }
  };
  const chips = (quick ?? [])
    .map((k) => ({ k, label: QUICK[k].label, iso: bangkokDay(QUICK[k].days) }))
    .filter((c) => (!min || c.iso >= min) && (!max || c.iso <= max));

  return (
    <div>
      <div className="relative [&:focus-within>div]:border-blue-500">
        {/* a picture of the value, not an input: a <label> around the field must reach the real date input */}
        <div aria-hidden className={`${className} truncate whitespace-nowrap pr-10 ${invalid ? "border-[#ee443f]" : ""}`}>
          {value ? formatThaiDateLong(value) : <span className="text-slate-400">{placeholder}</span>}
        </div>
        <Calendar size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          ref={ref}
          type="date"
          name={name}
          value={value}
          min={min}
          max={max}
          onChange={(e) => onChange(e.target.value)}
          onClick={open}
          // typing would go into the browser's hidden mm/dd/yyyy box: Enter or Space opens the calendar, Backspace clears
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
            else if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); onChange(""); }
            else if (e.key !== "Tab" && e.key !== "Escape") e.preventDefault();
          }}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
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
