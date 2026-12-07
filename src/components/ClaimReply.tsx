"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2, X } from "lucide-react";
import { exifTakenAt } from "@/lib/exif";
import { shrinkImage } from "@/lib/image-shrink";
import { MAX_CLAIM_NOTE, MAX_REPLY_PHOTOS } from "@/lib/claims-meta";

// The claimant's answer to a "ขอข้อมูลเพิ่ม" request on their private page: text, up to 3 photos and a fresh code sent
// to the email (or phone) saved with the case. Photos upload first (unattached) and are linked when the reply is sent.
const RED = "#EE2C34";
const inputCls = "w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-[14px] text-slate-800 outline-none focus:border-[#EE2C34]";
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");

export default function ClaimReply({ claimId, batchId, token, mode, target }: { claimId: string; batchId: string; token: string; mode: "email" | "sms"; target: string }) {
  const router = useRouter();
  const [uploadKey] = useState(newKey);
  const [shots, setShots] = useState<{ id: string; preview: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [text, setText] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  async function addPhoto(file?: File | null) {
    if (!file) return;
    setErr(null);
    if (!file.type.startsWith("image/")) { setErr("กรุณาเลือกไฟล์รูปภาพ"); return; }
    setUploading(true);
    try {
      const exif = file.type === "image/jpeg" ? exifTakenAt(await file.slice(0, 256 * 1024).arrayBuffer()) : undefined;
      const takenAt = exif ?? (file.lastModified ? new Date(file.lastModified).toISOString() : undefined);
      const blob = await shrinkImage(file, 1280, 0.82);
      const fd = new FormData();
      fd.append("file", blob, "claim.jpg"); fd.append("batchId", batchId); fd.append("kind", "product"); fd.append("upload_key", uploadKey);
      if (takenAt) { fd.append("takenAt", takenAt); fd.append("takenSrc", exif ? "exif" : "file"); }
      const r = await fetch("/api/claims/photos", { method: "POST", body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "อัปโหลดรูปไม่สำเร็จ");
      setShots((s) => [...s, { id: d.id, preview: URL.createObjectURL(blob) }]);
    } catch (e) { setErr((e as Error).message); }
    setUploading(false);
  }
  function removePhoto(id: string) {
    setShots((x) => x.filter((p) => p.id !== id));
    fetch(`/api/claims/photos/${id}?key=${uploadKey}`, { method: "DELETE" }).catch(() => undefined);
  }
  async function sendCode() {
    setErr(null); setSending(true);
    try {
      const r = await fetch(`/api/claims/${claimId}/reply-otp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ k: token }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "ส่งรหัสไม่สำเร็จ");
      setCodeSent(true);
    } catch (e) { setErr((e as Error).message); }
    setSending(false);
  }
  async function submit() {
    setErr(null);
    if (!text.trim()) { setErr("กรุณาพิมพ์ข้อความ"); return; }
    if (!codeSent || code.length !== 6) { setErr("กรุณาขอรหัสยืนยันและกรอกรหัส 6 หลัก"); return; }
    setBusy(true);
    try {
      const r = await fetch(`/api/claims/${claimId}/reply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ k: token, uploadKey, text, code }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "ส่งไม่สำเร็จ");
      router.refresh();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-[#EE2C34]/30">
      <h2 className="text-[15px] font-bold text-slate-800">ส่งข้อมูลเพิ่ม</h2>
      <label className="block"><span className="mb-1 block text-[13px] text-slate-600">ข้อความ <span className="text-slate-400">({text.length}/{MAX_CLAIM_NOTE})</span></span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value.slice(0, MAX_CLAIM_NOTE))} className={inputCls} />
      </label>
      <div>
        <p className="mb-1.5 text-[13px] text-slate-600">รูปเพิ่มเติม (ไม่เกิน {MAX_REPLY_PHOTOS} รูป)</p>
        <div className="flex flex-wrap gap-2">
          {shots.map((s) => (
            <div key={s.id} className="relative size-[84px] overflow-hidden rounded-[10px] border border-slate-200">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.preview} alt="รูปเพิ่มเติม" className="size-full object-cover" />
              <button type="button" onClick={() => removePhoto(s.id)} aria-label="ลบรูปนี้" className="absolute right-0.5 top-0.5 grid size-6 place-items-center rounded-full bg-black/55 text-white"><X size={13} /></button>
            </div>
          ))}
          {shots.length < MAX_REPLY_PHOTOS ? (
            <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="flex size-[84px] flex-col items-center justify-center gap-1 rounded-[10px] border-2 border-dashed border-slate-300 text-[11px] text-slate-500 disabled:opacity-60">
              {uploading ? <Loader2 size={18} className="animate-spin" /> : <Camera size={18} />}{uploading ? "กำลังส่ง…" : "ถ่ายรูป"}
            </button>
          ) : null}
        </div>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" aria-label="เลือกรูป" onChange={(e) => { void addPhoto(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <button type="button" onClick={sendCode} disabled={sending} className="inline-flex h-[42px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#EE2C34] text-[14px] font-semibold text-[#EE2C34] disabled:opacity-60">
        {sending ? <Loader2 size={16} className="animate-spin" /> : null}{codeSent ? "ส่งรหัสอีกครั้ง" : "ส่งรหัสยืนยัน"}
      </button>
      <p className="text-[12px] text-slate-500">รหัส 6 หลักจะส่ง{mode === "email" ? "ไปที่อีเมล" : "ทาง SMS ไปที่"} {target}</p>
      {codeSent ? (
        <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" aria-label="รหัสยืนยัน 6 หลัก" className={`${inputCls} text-center text-[20px] font-semibold tracking-[6px]`} />
      ) : null}
      {err ? <p className="rounded-[10px] bg-red-50 px-3 py-2.5 text-[13px] text-[#ee443f]">{err}</p> : null}
      <button type="button" onClick={submit} disabled={busy || uploading} className="inline-flex h-[46px] w-full items-center justify-center gap-2 rounded-[12px] text-[15px] font-semibold text-white disabled:opacity-60" style={{ background: RED }}>
        {busy ? <Loader2 size={17} className="animate-spin" /> : null} ส่งข้อมูล
      </button>
    </section>
  );
}
