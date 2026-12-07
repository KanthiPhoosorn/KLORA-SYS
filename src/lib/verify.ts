// Verifying who reports a claim (KYN doc row 7): a 6-digit code, 10 minutes, single use.
//   SMS_PROVIDER set  -> the code goes to the phone by SMS (the sender is a stub until a provider is chosen)
//   not set (default) -> the form asks for an email as well and the code goes there; the phone is stored, not verified
// Codes live in the existing otp table, keyed "tel:<digits>" or "mail:<email>".
import { randomInt } from "crypto";
import { setOtp, checkOtp, clearOtp } from "./store";
import { rateLimit } from "./rate-limit";
import { sendClaimOtpEmail } from "./email";

export type VerifyMode = "sms" | "email";
export const verifyMode = (): VerifyMode => (process.env.SMS_PROVIDER ? "sms" : "email");

export const phoneDigits = (s: string) => s.replace(/\D/g, "");
/** Thai mobile / landline: 9 or 10 digits, with or without +66 */
export function normalizePhone(s: string): string | null {
  let d = phoneDigits(s);
  if (d.startsWith("66") && d.length >= 11) d = "0" + d.slice(2);
  return d.length >= 9 && d.length <= 10 && d.startsWith("0") ? d : null;
}
export const normalizeEmail = (s: string): string | null => {
  const e = s.trim().toLowerCase();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : null;
};
export const keyOf = (mode: VerifyMode, phone: string | null, email: string | null): string | null =>
  mode === "sms" ? (phone ? `tel:${phone}` : null) : email ? `mail:${email}` : null;

/** Provider hook: replace the body when a provider is chosen (e.g. thaibulksms with its key env). */
async function sendSms(_phone: string, _code: string): Promise<void> {
  throw new Error("SMS provider not configured");
}

export type SendResult = { ok: true } | { ok: false; status: number; error: string; retryAfter?: number };

/** Makes a code and sends it. 3 per 10 minutes per phone-or-email and 10 per hour per IP. */
/** All claim codes together, per day: Resend's daily quota is shared with password-reset mail, so a flood of claim codes
 *  must not use it all. A fixed 24 h window from the first code. Addresses ending .test are never mailed, so they do not count. */
export const CLAIM_OTP_GLOBAL_MAX = 50;
let capLogged = 0;
export async function claimCodeCapReached(opts: { key?: string; max?: number } = {}): Promise<boolean> {
  const r = await rateLimit(opts.key ?? "claim-otp:global", opts.max ?? CLAIM_OTP_GLOBAL_MAX, 24 * 60 * 60 * 1000);
  if (!r.allowed && Date.now() - capLogged > 10 * 60_000) { capLogged = Date.now(); console.warn("[claims] daily cap of claim codes reached: refusing new codes"); }
  return !r.allowed;
}
export async function sendClaimCode(mode: VerifyMode, key: string, to: { phone: string | null; email: string | null }, ip: string): Promise<SendResult> {
  const byKey = await rateLimit(`claim-otp:key:${key}`, 3, 10 * 60 * 1000);
  if (!byKey.allowed) return { ok: false, status: 429, error: "ขอรหัสบ่อยเกินไป กรุณารอสักครู่", retryAfter: byKey.retryAfter };
  const byIp = await rateLimit(`claim-otp:ip:${ip}`, 10, 60 * 60 * 1000);
  if (!byIp.allowed) return { ok: false, status: 429, error: "ขอรหัสบ่อยเกินไป กรุณารอสักครู่", retryAfter: byIp.retryAfter };
  if (!/\.test$/i.test(to.email ?? "") && (await claimCodeCapReached())) return { ok: false, status: 503, error: "ส่งรหัสยืนยันไม่ได้ในตอนนี้ กรุณาลองใหม่ภายหลัง" };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  try {
    if (mode === "sms") await sendSms(to.phone!, code);
    else await sendClaimOtpEmail(to.email!, code);
  } catch {
    return { ok: false, status: 503, error: "ส่งรหัสยืนยันไม่ได้ในตอนนี้" };
  }
  await setOtp(key, code); // after a successful send, so a failed send leaves no code behind
  return { ok: true };
}

/** Checks a code: 5 tries per key per 10 minutes, then single use (cleared on success). */
export async function checkClaimCode(key: string, code: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const tries = await rateLimit(`claim-verify:${key}`, 5, 10 * 60 * 1000);
  if (!tries.allowed) return { ok: false, status: 429, error: "กรอกรหัสผิดหลายครั้ง กรุณาขอรหัสใหม่ภายหลัง" };
  if (!/^\d{6}$/.test(code) || !(await checkOtp(key, code))) return { ok: false, status: 400, error: "รหัสไม่ถูกต้องหรือหมดอายุ" };
  await clearOtp(key);
  return { ok: true };
}
