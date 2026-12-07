"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Camera, CheckCircle2, Copy, Loader2, X } from "lucide-react";
import { exifTakenAt } from "@/lib/exif";
import { shrinkImage } from "@/lib/image-shrink";
import { CLAIM_CAUSES, CLAIM_PHOTO_KINDS, CONSENT_TEXT, CONSENT_VERSION, MAX_CLAIM_DESCRIPTION, MAX_CLAIM_PHOTOS_PER_KIND, type ClaimPhotoKind } from "@/lib/claims-meta";

// แจ้งปัญหาสินค้า (public, from the QR page): photos -> cause -> amount and details -> who you are + a 6-digit code ->
// consent -> send. Photos go to /api/claims/photos with an upload_key kept in this page and stay unattached until the
// claim is sent. Nothing on this page is read from the claims tables.
interface Shot { id: string; kind: ClaimPhotoKind; preview: string }

const RED = "#EE2C34";
const inputCls = "w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-[14px] text-slate-800 outline-none focus:border-[#EE2C34]";
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");

async function hashFile(file: File): Promise<string | undefined> {
  try {
    if (!globalThis.crypto?.subtle) return undefined;
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return undefined; }
}

export default function ClaimForm({ batchId, product, defaultUnit, mode }: { batchId: string; product: string; defaultUnit: string; mode: "email" | "sms" }) {
  const [uploadKey] = useState(newKey);
  const [shots, setShots] = useState<Shot[]>([]);
  const [busyKind, setBusyKind] = useState<ClaimPhotoKind | null>(null);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const [cause, setCause] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState(defaultUnit);
  const [description, setDescription] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const pickKind = useRef<ClaimPhotoKind>("box");

  async function addPhoto(kind: ClaimPhotoKind, file?: File | null) {
    if (!file) return;
    setPhotoErr(null);
    if (!file.type.startsWith("image/")) { setPhotoErr("กรุณาเลือกไฟล์รูปภาพ"); return; }
    setBusyKind(kind);
    try {
      const exif = file.type === "image/jpeg" ? exifTakenAt(await file.slice(0, 256 * 1024).arrayBuffer()) : undefined;
      const fromFile = file.lastModified ? new Date(file.lastModified).toISOString() : undefined;
      const takenAt = exif ?? fromFile;
      const srcHash = await hashFile(file);
      const blob = await shrinkImage(file, 1280, 0.82);
      const fd = new FormData();
      fd.append("file", blob, "claim.jpg"); fd.append("batchId", batchId); fd.append("kind", kind); fd.append("upload_key", uploadKey);
      if (srcHash) fd.append("srcHash", srcHash);
      if (takenAt) { fd.append("takenAt", takenAt); fd.append("takenSrc", exif ? "exif" : "file"); }
      const r = await fetch("/api/claims/photos", { method: "POST", body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "อัปโหลดรูปไม่สำเร็จ");
      setShots((s) => [...s, { id: d.id, kind, preview: URL.createObjectURL(blob) }]);
    } catch (e) { setPhotoErr((e as Error).message); }
    setBusyKind(null);
  }
  function removePhoto(s: Shot) {
    setShots((x) => x.filter((p) => p.id !== s.id));
    fetch(`/api/claims/photos/${s.id}?key=${uploadKey}`, { method: "DELETE" }).catch(() => undefined);
  }

  async function sendCode() {
    setErr(null);
    if (!phone.trim()) { setErr("กรุณากรอกเบอร์โทร"); return; }
    if (mode === "email" && !email.trim()) { setErr("กรุณากรอกอีเมลสำหรับรับรหัสยืนยัน"); return; }
    setSending(true);
    try {
      const r = await fetch("/api/claims/otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, phone, email: email || undefined }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "ส่งรหัสไม่สำเร็จ");
      setCodeSent(true);
    } catch (e) { setErr((e as Error).message); }
    setSending(false);
  }

  async function submit() {
    setErr(null);
    if (!shots.length) { setErr("กรุณาแนบรูปอย่างน้อย 1 รูป"); return; }
    if (!cause) { setErr("กรุณาเลือกสาเหตุ"); return; }
    if (!name.trim()) { setErr("กรุณากรอกชื่อผู้แจ้ง"); return; }
    if (!codeSent || code.length !== 6) { setErr("กรุณาขอรหัสยืนยันและกรอกรหัส 6 หลัก"); return; }
    if (!consent) { setErr("กรุณายอมรับการใช้ข้อมูลก่อนส่งเรื่อง"); return; }
    setBusy(true);
    try {
      const r = await fetch("/api/claims", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId, uploadKey, cause, damagedQty: qty, damagedUnit: unit, description, name, phone, email: email || undefined, code, consent, consentVersion: CONSENT_VERSION }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "ส่งเรื่องไม่สำเร็จ");
      setDone({ id: d.id, link: d.link });
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  if (done) {
    const full = typeof window !== "undefined" ? `${window.location.origin}${done.link}` : done.link;
    return (
      <div className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
        <div className="flex items-center gap-2 text-emerald-700"><CheckCircle2 size={22} /><h2 className="text-[17px] font-bold">รับเรื่องแล้ว</h2></div>
        <div className="rounded-xl bg-[#FDECEC] px-4 py-3">
          <p className="text-[12px] text-slate-500">เลขที่เคส</p>
          <p className="text-[22px] font-bold tracking-wide" style={{ color: RED }}>{done.id}</p>
        </div>
        <p className="text-[13px] leading-relaxed text-slate-600">ทีมที่เกี่ยวข้องจะตรวจสอบและติดตามผลให้ ติดตามสถานะได้จากลิงก์ส่วนตัวด้านล่าง เก็บลิงก์นี้ไว้ และอย่าส่งต่อให้ผู้อื่น</p>
        <Link href={done.link} className="block break-all rounded-[10px] bg-slate-50 px-3 py-2.5 text-[12px] text-slate-600 ring-1 ring-slate-200">{full}</Link>
        <div className="flex gap-2">
          <button type="button" onClick={() => { navigator.clipboard?.writeText(full).then(() => setCopied(true)).catch(() => undefined); }} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-slate-300 py-2.5 text-[14px] font-medium text-slate-700"><Copy size={15} /> {copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}</button>
          <Link href={done.link} className="inline-flex flex-1 items-center justify-center rounded-[10px] py-2.5 text-[14px] font-semibold text-white" style={{ background: RED }}>ดูสถานะเคส</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div>
          <h2 className="text-[15px] font-bold text-slate-800">รูปถ่าย <span style={{ color: RED }}>*</span></h2>
          <p className="text-[12px] text-slate-500">แนบอย่างน้อย 1 รูป หมวดละไม่เกิน {MAX_CLAIM_PHOTOS_PER_KIND} รูป</p>
        </div>
        {CLAIM_PHOTO_KINDS.map((k) => {
          const mine = shots.filter((s) => s.kind === k.v);
          return (
            <div key={k.v}>
              <p className="mb-1.5 text-[13px] font-medium text-slate-700">{k.label}</p>
              <div className="flex flex-wrap gap-2">
                {mine.map((s) => (
                  <div key={s.id} className="relative size-[84px] overflow-hidden rounded-[10px] border border-slate-200">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.preview} alt={`รูป${k.label}`} className="size-full object-cover" />
                    <button type="button" onClick={() => removePhoto(s)} aria-label="ลบรูปนี้" className="absolute right-0.5 top-0.5 grid size-6 place-items-center rounded-full bg-black/55 text-white"><X size={13} /></button>
                  </div>
                ))}
                {mine.length < MAX_CLAIM_PHOTOS_PER_KIND ? (
                  <button type="button" disabled={busyKind !== null} onClick={() => { pickKind.current = k.v; fileRef.current?.click(); }}
                    className="flex size-[84px] flex-col items-center justify-center gap-1 rounded-[10px] border-2 border-dashed border-slate-300 text-[11px] text-slate-500 disabled:opacity-60">
                    {busyKind === k.v ? <Loader2 size={18} className="animate-spin" /> : <Camera size={18} />}
                    {busyKind === k.v ? "กำลังส่ง…" : `ถ่ายรูป${k.label}`}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" aria-label="เลือกรูป" onChange={(e) => { void addPhoto(pickKind.current, e.target.files?.[0]); e.target.value = ""; }} />
        {photoErr ? <p className="text-[12px] text-[#ee443f]">{photoErr}</p> : null}
      </section>

      <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <h2 className="text-[15px] font-bold text-slate-800">สาเหตุ <span style={{ color: RED }}>*</span></h2>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="สาเหตุ">
          {CLAIM_CAUSES.map((c) => (
            <button key={c.v} type="button" role="radio" aria-checked={cause === c.v} onClick={() => setCause(c.v)}
              className={`rounded-[10px] border px-3 py-2.5 text-left text-[13px] leading-snug ${cause === c.v ? "border-[#EE2C34] bg-[#FDECEC] font-semibold text-[#EE2C34]" : "border-slate-300 text-slate-700"}`}>{c.label}</button>
          ))}
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="block"><span className="mb-1 block text-[13px] text-slate-600">จำนวนที่เสียหาย</span>
            <input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="เช่น 5" className={inputCls} />
          </label>
          <label className="block"><span className="mb-1 block text-[13px] text-slate-600">หน่วย</span>
            <input value={unit} onChange={(e) => setUnit(e.target.value.slice(0, 12))} className={`${inputCls} w-24`} />
          </label>
        </div>
        <label className="block"><span className="mb-1 block text-[13px] text-slate-600">รายละเอียด <span className="text-slate-400">({description.length}/{MAX_CLAIM_DESCRIPTION})</span></span>
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value.slice(0, MAX_CLAIM_DESCRIPTION))} placeholder={`เล่าสิ่งที่พบกับ ${product}`} className={inputCls} />
        </label>
      </section>

      <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <h2 className="text-[15px] font-bold text-slate-800">ข้อมูลผู้แจ้ง <span style={{ color: RED }}>*</span></h2>
        <label className="block"><span className="mb-1 block text-[13px] text-slate-600">ชื่อผู้แจ้ง</span>
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} autoComplete="name" className={inputCls} />
        </label>
        <label className="block"><span className="mb-1 block text-[13px] text-slate-600">เบอร์โทร</span>
          <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="08x xxx xxxx" className={inputCls} />
        </label>
        {mode === "email" ? (
          <label className="block"><span className="mb-1 block text-[13px] text-slate-600">อีเมล (รับรหัสยืนยัน)</span>
            <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className={inputCls} />
          </label>
        ) : null}
        <button type="button" onClick={sendCode} disabled={sending}
          className="inline-flex h-[42px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#EE2C34] text-[14px] font-semibold text-[#EE2C34] disabled:opacity-60">
          {sending ? <Loader2 size={16} className="animate-spin" /> : null}{codeSent ? "ส่งรหัสอีกครั้ง" : "ส่งรหัสยืนยัน"}
        </button>
        {codeSent ? (
          <label className="block"><span className="mb-1 block text-[13px] text-slate-600">รหัสยืนยัน 6 หลัก{mode === "email" ? ` (ส่งไปที่ ${email.trim()})` : " (ส่งทาง SMS)"}</span>
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" className={`${inputCls} text-center text-[20px] font-semibold tracking-[6px]`} />
          </label>
        ) : null}
      </section>

      <label className="flex items-start gap-2.5 rounded-2xl bg-white p-4 text-[13px] leading-relaxed text-slate-700 shadow-sm ring-1 ring-slate-100">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 size-4 shrink-0 accent-[#EE2C34]" />
        <span>{CONSENT_TEXT} <span style={{ color: RED }}>*</span></span>
      </label>

      {err ? <p className="rounded-[10px] bg-red-50 px-3 py-2.5 text-[13px] text-[#ee443f]">{err}</p> : null}
      <button type="button" onClick={submit} disabled={busy || busyKind !== null}
        className="inline-flex h-[46px] w-full items-center justify-center gap-2 rounded-[12px] text-[15px] font-semibold text-white disabled:opacity-60" style={{ background: RED }}>
        {busy ? <Loader2 size={17} className="animate-spin" /> : null} ส่งเรื่อง
      </button>
    </div>
  );
}
