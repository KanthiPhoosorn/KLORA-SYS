"use client";

import { useEffect, useState } from "react";
import LocationField from "@/components/LocationField";

// Address block of the logistic sign-up forms (doc "Logistic", 17 Oct 2026): street address, จังหวัด (by
// ภาค) → อำเภอ/เขต → ตำบล/แขวง → รหัสไปรษณีย์ shown by the system (KYN's รหัสไปรษณีย์ (แยกภาค) sheet), and พิกัดที่ตั้ง typed or picked on a map.
export interface AddressValue { address: string; province: string; district: string; subdistrict: string; postcode: string; gps: string }
export const EMPTY_ADDRESS: AddressValue = { address: "", province: "", district: "", subdistrict: "", postcode: "", gps: "" };
type Sub = { name: string; postcode: string; lat: number | null; lng: number | null };

export default function AddressFields({ value, onChange, errs, clearErr, addressLabel, addressPlaceholder = "บ้านเลขที่ หมู่ ซอย ถนน", gpsPlaceholder, gpsHint, inputCls, labelCls, req }: {
  value: AddressValue;
  onChange: (v: AddressValue) => void;
  errs: Record<string, string | undefined>;
  clearErr: (k: string) => void;
  addressLabel: string;
  addressPlaceholder?: string;
  gpsPlaceholder: string;
  gpsHint: string;
  inputCls: (bad: boolean) => string;
  labelCls: string;
  req: React.ReactNode;
}) {
  const [regions, setRegions] = useState<{ name: string; provinces: string[] }[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [subs, setSubs] = useState<Sub[]>([]);
  const set = (patch: Partial<AddressValue>) => onChange({ ...value, ...patch });

  useEffect(() => { fetch("/api/places").then((r) => r.json()).then((j) => setRegions(j.regions ?? [])).catch(() => setRegions([])); }, []);
  useEffect(() => {
    setDistricts([]);
    if (!value.province) return;
    let current = true;
    fetch(`/api/places?province=${encodeURIComponent(value.province)}`).then((r) => r.json()).then((j) => { if (current) setDistricts(j.districts ?? []); }).catch(() => {});
    return () => { current = false; };
  }, [value.province]);
  useEffect(() => {
    setSubs([]);
    if (!value.province || !value.district) return;
    let current = true;
    fetch(`/api/places?province=${encodeURIComponent(value.province)}&district=${encodeURIComponent(value.district)}`).then((r) => r.json()).then((j) => { if (current) setSubs(j.subdistricts ?? []); }).catch(() => {});
    return () => { current = false; };
  }, [value.province, value.district]);

  const sub = subs.find((s) => s.name === value.subdistrict);
  const selectCls = (bad: boolean) => `${inputCls(bad)} appearance-auto`;

  return (
    <>
      <div>
        <label className={labelCls}>{addressLabel}{req}</label>
        <input name="address" value={value.address} onChange={(e) => { set({ address: e.target.value }); clearErr("address"); }} placeholder={addressPlaceholder} className={inputCls(!!errs.address)} />
        <Err msg={errs.address} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls}>จังหวัด{req}</label>
          <select name="province" value={value.province} onChange={(e) => { set({ province: e.target.value, district: "", subdistrict: "", postcode: "" }); clearErr("province"); }} className={selectCls(!!errs.province)}>
            <option value="">กรุณาเลือกจังหวัด</option>
            {regions.map((r) => (
              <optgroup key={r.name} label={r.name}>
                {r.provinces.map((p) => <option key={p} value={p}>{p}</option>)}
              </optgroup>
            ))}
          </select>
          <Err msg={errs.province} />
        </div>
        <div>
          <label className={labelCls}>อำเภอ/เขต{req}</label>
          <select name="district" value={value.district} disabled={!value.province} onChange={(e) => { set({ district: e.target.value, subdistrict: "", postcode: "" }); clearErr("district"); }} className={selectCls(!!errs.district)}>
            <option value="">กรุณาเลือกอำเภอ/เขต</option>
            {districts.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <Err msg={errs.district} />
        </div>
        <div>
          <label className={labelCls}>ตำบล/แขวง{req}</label>
          <select name="subdistrict" value={value.subdistrict} disabled={!value.district} onChange={(e) => { const s = subs.find((x) => x.name === e.target.value); set({ subdistrict: e.target.value, postcode: s?.postcode ?? "" }); clearErr("subdistrict"); }} className={selectCls(!!errs.subdistrict)}>
            <option value="">กรุณาเลือกตำบล/แขวง</option>
            {subs.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
          </select>
          <Err msg={errs.subdistrict} />
        </div>
        <div>
          <label className={labelCls}>รหัสไปรษณีย์</label>
          <input name="postcode" value={value.postcode} readOnly tabIndex={-1} placeholder="ระบบแสดงอัตโนมัติ" className={`${inputCls(false)} cursor-default bg-slate-100 text-slate-700`} />
        </div>
      </div>
      <div>
        <span className={labelCls}>พิกัดที่ตั้ง{req}</span>
        <LocationField
          name="gps"
          value={value.gps}
          onChange={(v) => { set({ gps: v }); clearErr("gps"); }}
          required
          invalid={!!errs.gps}
          inputClassName={inputCls(!!errs.gps)}
          placeholder={gpsPlaceholder}
          hint={sub?.lat != null && sub.lng != null ? { lat: sub.lat, lng: sub.lng } : null}
          hintAddress={[value.subdistrict && `ต.${value.subdistrict}`, value.district && `อ.${value.district}`, value.province && `จ.${value.province}`].filter(Boolean).join(" ")}
          pickerTitle="ปักหมุดที่ตั้ง"
        />
        <p className="mt-1 text-[11px] text-slate-500">{gpsHint}</p>
        <Err msg={errs.gps} />
      </div>
    </>
  );
}

function Err({ msg }: { msg?: string }) {
  return msg ? <p className="mt-1 text-[12px] text-[#ee443f]">{msg}</p> : null;
}
